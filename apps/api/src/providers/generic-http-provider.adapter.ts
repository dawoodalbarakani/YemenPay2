import { createHmac, timingSafeEqual } from "node:crypto";
import {
  NormalizedProviderWebhook,
  ProviderAdapter,
  ProviderInteractionMode,
  ProviderPaymentRequest,
  ProviderPaymentResult,
} from "./provider-adapter.interface";

export interface GenericProviderConfig {
  code: string;
  baseUrl: string;
  createPath: string;
  queryPath?: string;
  apiKey: string;
  webhookSecret?: string;
  interactionMode: ProviderInteractionMode;
  timeoutMs?: number;
}

export class GenericHttpProviderAdapter implements ProviderAdapter {
  readonly code: string;
  readonly interactionMode: ProviderInteractionMode;
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;

  constructor(private readonly config: GenericProviderConfig) {
    const code = config.code.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,47}$/.test(code))
      throw new Error("Provider code must be a stable lowercase identifier");
    if (!["redirect", "direct_api", "both"].includes(config.interactionMode))
      throw new Error(`Provider ${code} has an invalid interaction mode`);

    this.code = code;
    this.interactionMode = config.interactionMode;
    this.baseUrl = new URL(config.baseUrl);
    if (
      this.baseUrl.username ||
      this.baseUrl.password ||
      this.baseUrl.search ||
      this.baseUrl.hash
    )
      throw new Error(
        `Provider ${code} base URL must not contain credentials, query, or fragment`,
      );
    const localHttp =
      this.baseUrl.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1"].includes(this.baseUrl.hostname) &&
      process.env.NODE_ENV !== "production";
    if (this.baseUrl.protocol !== "https:" && !localHttp)
      throw new Error(
        `Provider ${code} must use HTTPS except local development loopback`,
      );
    if (!config.apiKey?.trim())
      throw new Error(`Provider ${code} API key is required`);
    this.timeoutMs = config.timeoutMs ?? 15_000;
    if (
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1_000 ||
      this.timeoutMs > 60_000
    )
      throw new Error(
        `Provider ${code} timeout must be an integer from 1000 to 60000 ms`,
      );
    this.endpoint(config.createPath);
    if (config.queryPath) this.endpoint(config.queryPath);
  }

  async createPayment(
    request: ProviderPaymentRequest,
  ): Promise<ProviderPaymentResult> {
    const response = await fetch(this.endpoint(this.config.createPath), {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": request.idempotencyKey,
      },
      body: JSON.stringify({
        payment_intent_id: request.paymentIntentId,
        merchant_id: request.merchantId,
        amount: request.amountMinor,
        currency: request.currency,
        description: request.description,
        return_url: request.returnUrl,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "manual",
    });
    if (!response.ok)
      throw new Error(`Provider ${this.code} HTTP ${response.status}`);
    return this.normalize(await response.json());
  }

  async queryPayment(
    providerReference: string,
  ): Promise<ProviderPaymentResult> {
    if (!this.config.queryPath)
      throw new Error(`Provider ${this.code} does not configure payment query`);
    const path = this.config.queryPath.replace(
      "{reference}",
      encodeURIComponent(providerReference),
    );
    const response = await fetch(this.endpoint(path), {
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "manual",
    });
    if (!response.ok)
      throw new Error(`Provider ${this.code} query HTTP ${response.status}`);
    return this.normalize(await response.json());
  }

  async verifyWebhook(
    headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<boolean> {
    if (!this.config.webhookSecret) return false;
    const supplied =
      headers["x-provider-signature"] ?? headers["X-Provider-Signature"];
    if (!supplied) return false;
    const signature = supplied.startsWith("sha256=")
      ? supplied.slice(7)
      : supplied;
    const expected = createHmac("sha256", this.config.webhookSecret)
      .update(rawBody)
      .digest("hex");
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const a = Buffer.from(signature, "hex");
    const b = Buffer.from(expected, "hex");
    return timingSafeEqual(a, b);
  }

  async parseWebhook(
    _headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<NormalizedProviderWebhook> {
    const payload = JSON.parse(rawBody.toString("utf8")) as Record<
      string,
      unknown
    >;
    const status = this.status(payload.status);
    return {
      eventId: String(payload.event_id ?? payload.id ?? ""),
      eventType: String(
        payload.type ?? payload.event_type ?? "payment.updated",
      ),
      attemptId:
        typeof payload.attempt_id === "string" ? payload.attempt_id : undefined,
      providerReference:
        typeof (payload.provider_reference ?? payload.reference) === "string"
          ? String(payload.provider_reference ?? payload.reference)
          : undefined,
      status,
      failureCode:
        typeof payload.error_code === "string" ? payload.error_code : undefined,
      failureMessage:
        typeof payload.error_message === "string"
          ? payload.error_message
          : undefined,
      rawPayload: payload,
    };
  }

  private endpoint(path: string): URL {
    if (
      !path ||
      path.trim() !== path ||
      path.startsWith("//") ||
      /^[a-z][a-z0-9+.-]*:/i.test(path) ||
      path.includes("\\") ||
      path.includes("?") ||
      path.includes("#")
    )
      throw new Error(
        `Provider ${this.code} endpoint must be a relative path without query or fragment`,
      );
    const endpoint = new URL(path, this.baseUrl);
    if (endpoint.origin !== this.baseUrl.origin)
      throw new Error(
        `Provider ${this.code} endpoint must remain on its configured origin`,
      );
    return endpoint;
  }

  private normalize(value: unknown): ProviderPaymentResult {
    if (!value || typeof value !== "object")
      throw new Error(`Provider ${this.code} returned a non-object response`);
    const payload = value as Record<string, unknown>;
    const status = this.status(payload.status);
    if (!status || status === "unknown")
      throw new Error(
        `Provider ${this.code} returned an unsupported payment status`,
      );
    return {
      status,
      providerReference:
        typeof (payload.provider_reference ?? payload.reference) === "string"
          ? String(payload.provider_reference ?? payload.reference)
          : undefined,
      redirectUrl:
        typeof (payload.redirect_url ?? payload.checkout_url) === "string"
          ? String(payload.redirect_url ?? payload.checkout_url)
          : undefined,
      rawStatus:
        typeof payload.status === "string" ? payload.status : undefined,
    };
  }

  private status(
    value: unknown,
  ): "succeeded" | "failed" | "pending" | "unknown" {
    switch (String(value ?? "").toLowerCase()) {
      case "success":
      case "succeeded":
      case "paid":
      case "completed":
        return "succeeded";
      case "failed":
      case "declined":
      case "rejected":
        return "failed";
      case "pending":
      case "processing":
      case "requires_action":
        return "pending";
      default:
        return "unknown";
    }
  }
}
