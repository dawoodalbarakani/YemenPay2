import { Injectable, Inject, Logger } from "@nestjs/common";
import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { and, eq, inArray, lte, or, lt, sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import { webhookDeliveries, webhookEndpoints } from "../database/schema";
import { WebhookEndpointService } from "./webhook-endpoint.service";
import { isPublicAddress } from "../common/public-address";

@Injectable()
export class WebhookDeliveryService {
  private readonly logger = new Logger(WebhookDeliveryService.name);
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
    private readonly endpoints: WebhookEndpointService,
  ) {}

  async dispatchBatch() {
    const deliveries = await this.db.transaction(async (tx) => {
      const now = new Date();
      const stale = new Date(now.getTime() - 120_000);
      const rows = await tx
        .select()
        .from(webhookDeliveries)
        .where(
          and(
            lte(webhookDeliveries.availableAt, now),
            or(
              eq(webhookDeliveries.status, "pending"),
              and(
                eq(webhookDeliveries.status, "processing"),
                lt(webhookDeliveries.lockedAt, stale),
              ),
            ),
          ),
        )
        .orderBy(webhookDeliveries.createdAt)
        .limit(10)
        .for("update", { skipLocked: true });
      if (rows.length)
        await tx
          .update(webhookDeliveries)
          .set({
            status: "processing",
            lockedAt: now,
            attempts: sql.raw("attempts + 1"),
          })
          .where(
            inArray(
              webhookDeliveries.id,
              rows.map((row) => row.id),
            ),
          );
      return rows;
    });
    for (const delivery of deliveries) await this.deliver(delivery);
  }

  private async deliver(delivery: typeof webhookDeliveries.$inferSelect) {
    const [endpoint] = await this.db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, delivery.endpointId))
      .limit(1);
    if (!endpoint || endpoint.status !== "active") {
      await this.finish(delivery.id, "Webhook endpoint is unavailable");
      return;
    }
    try {
      const url = new URL(endpoint.url);
      const addresses = await lookup(url.hostname, { all: true });
      if (
        !addresses.length ||
        addresses.some((item) => !isPublicAddress(item.address))
      )
        throw new Error("Webhook DNS resolved to a non-public address");
      const body = Buffer.from(JSON.stringify(delivery.payload));
      const secret = this.endpoints.decryptSecret(endpoint);
      const signature = createHmac("sha256", secret).update(body).digest("hex");
      const statusCode = await new Promise<number>((resolve, reject) => {
        const req = httpsRequest(
          {
            protocol: "https:",
            hostname: addresses[0].address,
            port: 443,
            servername: url.hostname,
            method: "POST",
            path: url.pathname + url.search,
            headers: {
              host: url.host,
              "content-type": "application/json",
              "content-length": String(body.length),
              "x-yemenpay-event": String(
                delivery.payload.type ?? "payment.updated",
              ),
              "x-yemenpay-delivery": delivery.id,
              "x-yemenpay-signature": "sha256=" + signature,
            },
            timeout: 10_000,
          },
          (response) => {
            response.resume();
            response.on("end", () => resolve(response.statusCode ?? 0));
          },
        );
        req.on("timeout", () =>
          req.destroy(new Error("Webhook request timed out")),
        );
        req.on("error", reject);
        req.end(body);
      });
      if (statusCode >= 200 && statusCode < 300) {
        await this.db
          .update(webhookDeliveries)
          .set({
            status: "delivered",
            deliveredAt: new Date(),
            lockedAt: null,
            lastStatusCode: statusCode,
            lastError: null,
          })
          .where(eq(webhookDeliveries.id, delivery.id));
      } else {
        await this.retry(
          delivery,
          "Webhook endpoint returned HTTP " + statusCode,
          statusCode,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        "Webhook delivery " + delivery.id + " failed: " + message,
      );
      await this.retry(delivery, message, null);
    }
  }

  private async retry(
    delivery: typeof webhookDeliveries.$inferSelect,
    reason: string,
    statusCode: number | null,
  ) {
    const attempts = delivery.attempts + 1;
    const delay = Math.min(3600, 2 ** Math.min(attempts, 11));
    await this.db
      .update(webhookDeliveries)
      .set({
        status: attempts >= 12 ? "dead" : "pending",
        attempts,
        availableAt: new Date(Date.now() + delay * 1000),
        lockedAt: null,
        lastStatusCode: statusCode,
        lastError: reason.slice(0, 1000),
      })
      .where(eq(webhookDeliveries.id, delivery.id));
  }

  private async finish(id: string, reason: string) {
    await this.db
      .update(webhookDeliveries)
      .set({ status: "dead", lockedAt: null, lastError: reason })
      .where(eq(webhookDeliveries.id, id));
  }
}
