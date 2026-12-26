import { createHmac, timingSafeEqual } from "node:crypto";
import {
  NormalizedProviderWebhook,
  ProviderAdapter,
  ProviderPaymentRequest,
  ProviderPaymentResult,
} from "./provider-adapter.interface";

interface YwspConfig {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  walletId: string;
  timeoutMs?: number;
}

export class YwspSandboxProviderAdapter implements ProviderAdapter {
  readonly code = "ywsp_sandbox";
  readonly interactionMode = "direct_api" as const;
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;

  constructor(private readonly config: YwspConfig) {
    this.baseUrl = new URL(config.baseUrl);
    if (
      !["127.0.0.1", "localhost", "::1"].includes(this.baseUrl.hostname) ||
      !["http:", "https:"].includes(this.baseUrl.protocol) ||
      this.baseUrl.username ||
      this.baseUrl.password ||
      this.baseUrl.search ||
      this.baseUrl.hash
    ) {
      throw new Error("YWSP adapter must target a local loopback sandbox URL");
    }
    if (
      !config.apiKey.trim() ||
      !config.apiSecret.trim() ||
      !config.walletId.trim()
    ) {
      throw new Error("YWSP sandbox credentials and wallet ID are required");
    }
    this.timeoutMs = config.timeoutMs ?? 5000;
    if (
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1000 ||
      this.timeoutMs > 30000
    ) {
      throw new Error("YWSP timeout must be 1000..30000 ms");
    }
  }

  async createPayment(
    request: ProviderPaymentRequest,
  ): Promise<ProviderPaymentResult> {
    const body = JSON.stringify({
      merchant_id: request.merchantId,
      wallet_id: this.config.walletId,
      client_reference: request.idempotencyKey,
      amount: request.amountMinor,
      currency: request.currency,
      description: request.description,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.sign(timestamp, body);
    const response = await fetch(new URL("/v1/payments", this.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": request.idempotencyKey,
        "x-ywsp-timestamp": timestamp,
        "x-ywsp-signature": signature,
      },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "manual",
    });
    if (!response.ok) throw new Error(`YWSP sandbox HTTP ${response.status}`);
    const payload = (await response.json()) as Record<string, unknown>;
    return this.normalize(payload);
  }

  initialQueryReference(idempotencyKey: string): string {
    return idempotencyKey;
  }

  async queryPayment(reference: string): Promise<ProviderPaymentResult> {
    const response = await fetch(
      new URL(
        `/v1/payments/by-reference/${encodeURIComponent(reference)}`,
        this.baseUrl,
      ),
      {
        headers: { "x-ywsp-api-key": this.config.apiKey },
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "manual",
      },
    );
    if (!response.ok)
      throw new Error(`YWSP sandbox query HTTP ${response.status}`);
    return this.normalize((await response.json()) as Record<string, unknown>);
  }

  async verifyWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<boolean> {
    const timestamp =
      headers["x-ywsp-timestamp"] ?? headers["X-YWSP-Timestamp"];
    const supplied = headers["x-ywsp-signature"] ?? headers["X-YWSP-Signature"];
    if (
      !timestamp ||
      !supplied ||
      !/^\d{10}$/.test(timestamp) ||
      !/^[a-f0-9]{64}$/i.test(supplied)
    )
      return false;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
    const expected = Buffer.from(
      this.sign(timestamp, rawBody.toString("utf8")),
      "hex",
    );
    const actual = Buffer.from(supplied, "hex");
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  async parseWebhook(
    _headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<NormalizedProviderWebhook> {
    const payload = JSON.parse(rawBody.toString("utf8")) as Record<
      string,
      unknown
    >;
    const data = (payload.data ?? {}) as Record<string, unknown>;
    const status = this.status(data.status);
    return {
      eventId: String(payload.event_id ?? ""),
      eventType: String(payload.event_type ?? "payment.updated"),
      attemptId:
        typeof data.client_reference === "string"
          ? data.client_reference
          : undefined,
      providerReference:
        typeof data.payment_id === "string" ? data.payment_id : undefined,
      status,
      rawPayload: payload,
    };
  }

  private sign(timestamp: string, raw: string): string {
    return createHmac("sha256", this.config.apiSecret)
      .update(timestamp + "." + raw)
      .digest("hex");
  }

  private normalize(payload: Record<string, unknown>): ProviderPaymentResult {
    const status = this.status(payload.status);
    return {
      status:
        status === "succeeded" || status === "failed" ? status : "pending",
      providerReference:
        typeof payload.id === "string" ? payload.id : undefined,
      rawStatus:
        typeof payload.status === "string" ? payload.status : undefined,
    };
  }

  private status(
    value: unknown,
  ): "succeeded" | "failed" | "pending" | "unknown" {
    if (
      value === "succeeded" ||
      value === "failed" ||
      value === "pending" ||
      value === "unknown"
    )
      return value;
    return "unknown";
  }
}
