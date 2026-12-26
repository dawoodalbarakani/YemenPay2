export type ProviderInteractionMode = "redirect" | "direct_api" | "both";

export interface ProviderPaymentRequest {
  readonly paymentIntentId: string;
  readonly merchantId: string;
  readonly amountMinor: string;
  readonly currency: string;
  readonly description?: string;
  readonly returnUrl?: string;
  readonly idempotencyKey: string;
}

export interface ProviderPaymentResult {
  readonly status: "succeeded" | "failed" | "pending";
  readonly providerReference?: string;
  readonly redirectUrl?: string;
  readonly rawStatus?: string;
}

export interface NormalizedProviderWebhook {
  eventId: string;
  eventType: string;
  attemptId?: string;
  providerReference?: string;
  status?: "succeeded" | "failed" | "pending" | "unknown";
  failureCode?: string;
  failureMessage?: string;
  rawPayload: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly code: string;
  readonly interactionMode: ProviderInteractionMode;
  createPayment(
    request: ProviderPaymentRequest,
  ): Promise<ProviderPaymentResult>;
  verifyWebhook?(
    headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<boolean>;
  queryPayment?(providerReference: string): Promise<ProviderPaymentResult>;
  initialQueryReference?(idempotencyKey: string): string;
  parseWebhook?(
    headers: Record<string, string>,
    rawBody: Buffer,
  ): Promise<NormalizedProviderWebhook>;
}
