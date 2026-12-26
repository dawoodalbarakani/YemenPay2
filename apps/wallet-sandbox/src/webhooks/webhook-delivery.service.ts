import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { Database } from "../database";

const MAX_ATTEMPTS = 8;
const LEASE_MS = 30_000;
const BATCH_SIZE = 10;

@Injectable()
export class WebhookDeliveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDeliveryService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    if (!process.env.YWSP_DATABASE_URL) {
      this.logger.warn(
        "[AI Studio] Webhook delivery polling paused — YWSP_DATABASE_URL is not configured",
      );
      return;
    }
    this.validateWebhookTarget();
    this.timer = setInterval(() => void this.dispatch(), 1_000);
    this.timer.unref();
    void this.dispatch();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async list(status?: string, limit = 50) {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit || 50)));
    const params: unknown[] = [];
    let where = "";
    if (status) {
      if (!["pending", "processing", "delivered", "dead"].includes(status))
        throw new Error("Invalid webhook delivery status");
      params.push(status);
      where = "WHERE d.status=$1";
    }
    params.push(safeLimit);
    return (
      await this.db.query(
        `SELECT d.id,d.event_id,d.delivery_index,d.status,d.attempts,d.next_attempt_at,d.lease_until,d.last_http_status,d.last_error,d.delivered_at,d.created_at,e.event_type,
         e.payload->'data'->>'client_reference' AS client_reference,
         e.event_sequence
         FROM ywsp_webhook_deliveries d JOIN ywsp_webhook_events e USING(event_id)
         ${where} ORDER BY d.created_at DESC,d.id DESC LIMIT $${params.length}`,
        params,
      )
    ).rows;
  }

  async retry(id: number, rationale: string) {
    if (!Number.isSafeInteger(id) || id <= 0 || rationale.trim().length < 10)
      throw new Error(
        "A valid delivery ID and rationale (10+ chars) are required",
      );
    return this.db.transaction(async (tx: PoolClient) => {
      const row = await tx.query(
        "SELECT id,status FROM ywsp_webhook_deliveries WHERE id=$1 FOR UPDATE",
        [id],
      );
      if (!row.rowCount) throw new Error("Webhook delivery not found");
      if (!["dead", "pending"].includes(row.rows[0].status))
        throw new Error(
          "Only dead or pending deliveries can be manually replayed",
        );
      const updated = await tx.query(
        "UPDATE ywsp_webhook_deliveries SET status='pending',attempts=0,next_attempt_at=now(),lease_until=NULL,last_error=NULL,updated_at=now() WHERE id=$1 RETURNING id,status,attempts",
        [id],
      );
      await tx.query(
        "INSERT INTO ywsp_webhook_admin_actions(delivery_id,action,rationale) VALUES($1,'replay',$2)",
        [id, rationale.trim()],
      );
      return updated.rows[0];
    });
  }

  async dispatch() {
    if (
      this.running ||
      !process.env.YWSP_WEBHOOK_URL ||
      !process.env.YWSP_WEBHOOK_SECRET
    )
      return;
    this.running = true;
    try {
      for (let i = 0; i < BATCH_SIZE; i++) {
        const delivery = await this.claim();
        if (!delivery) break;
        await this.deliver(delivery);
      }
    } catch (error) {
      this.logger.error(
        "Webhook dispatch cycle failed",
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }

  private validateWebhookTarget() {
    const raw = process.env.YWSP_WEBHOOK_URL;
    if (!raw) return;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("YWSP_WEBHOOK_URL must be a valid absolute URL");
    }
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        "YWSP webhook target must use HTTPS (or local loopback HTTP) without credentials, query, or fragment",
      );
    }
  }

  private async claim() {
    return this.db.transaction(async (tx: PoolClient) => {
      await tx.query(
        "UPDATE ywsp_webhook_deliveries SET status='dead',lease_until=NULL,last_error='Worker lease expired at maximum attempts',updated_at=now() WHERE status='processing' AND lease_until<now() AND attempts >= $1",
        [MAX_ATTEMPTS],
      );
      const result = await tx.query(
        `WITH candidate AS (
           SELECT id FROM ywsp_webhook_deliveries
           WHERE ((status='pending' AND next_attempt_at<=now())
             OR (status='processing' AND lease_until<now()))
             AND attempts < $2
           ORDER BY next_attempt_at,created_at,id
           LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE ywsp_webhook_deliveries d
         SET status='processing',lease_until=now()+($1 * interval '1 millisecond'),
             attempts=attempts+1,updated_at=now()
         FROM candidate c WHERE d.id=c.id
         RETURNING d.*`,
        [LEASE_MS, MAX_ATTEMPTS],
      );
      if (!result.rowCount) return null;
      const event = await tx.query(
        "SELECT event_id,event_type,payload FROM ywsp_webhook_events WHERE event_id=$1",
        [result.rows[0].event_id],
      );
      return { ...result.rows[0], event: event.rows[0] };
    });
  }

  private async deliver(item: Record<string, any>) {
    const url = process.env.YWSP_WEBHOOK_URL!;
    const secret = process.env.YWSP_WEBHOOK_SECRET!;
    let status: number | null = null;
    let errorText: string | null = null;
    try {
      const raw = JSON.stringify(item.event.payload);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = createHmac("sha256", secret)
        .update(timestamp + "." + raw)
        .digest("hex");
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ywsp-event-id": item.event.event_id,
          "x-ywsp-timestamp": timestamp,
          "x-ywsp-signature": signature,
          "x-ywsp-delivery-id": String(item.id),
          "x-ywsp-delivery-attempt": String(item.attempts),
        },
        body: raw,
        signal: AbortSignal.timeout(5_000),
        redirect: "manual",
      });
      status = response.status;
      if (!response.ok) errorText = `Webhook endpoint returned HTTP ${status}`;
    } catch (error) {
      errorText =
        error instanceof Error
          ? error.message.slice(0, 500)
          : "Unknown delivery error";
    }

    if (status !== null && status >= 200 && status < 300) {
      await this.db.query(
        "UPDATE ywsp_webhook_deliveries SET status='delivered',last_http_status=$2,last_error=NULL,delivered_at=now(),lease_until=NULL,updated_at=now() WHERE id=$1 AND status='processing'",
        [item.id, status],
      );
      return;
    }

    const dead = Number(item.attempts) >= MAX_ATTEMPTS;
    const delaySeconds = Math.min(
      3600,
      5 * 2 ** Math.min(Number(item.attempts) - 1, 10),
    );
    await this.db.query(
      "UPDATE ywsp_webhook_deliveries SET status=$2,next_attempt_at=now()+($3 * interval '1 second'),lease_until=NULL,last_http_status=$4,last_error=$5,updated_at=now() WHERE id=$1 AND status='processing'",
      [item.id, dead ? "dead" : "pending", delaySeconds, status, errorText],
    );
  }
}
