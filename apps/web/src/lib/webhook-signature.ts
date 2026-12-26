export function buildWebhookSigningInput(
  timestampSec: number,
  rawJsonBody: string,
): string {
  return `${Math.trunc(timestampSec)}.${rawJsonBody}`;
}

export function buildSampleWebhookPayload(params: {
  eventType: string;
  merchantId: string;
  intentId?: string;
  timestampIso?: string;
}): string {
  const intentId = params.intentId?.trim() || "pi_sbx_example01";
  const createdAt = params.timestampIso ?? new Date().toISOString();
  return JSON.stringify(
    {
      id: `evt_sbx_${params.eventType.replace(/[^a-z0-9]/gi, "_")}`,
      type: params.eventType,
      createdAt,
      merchantId: params.merchantId,
      data: {
        paymentIntentId: intentId,
        amountMinor: 250000,
        currency: "YER",
        providerCode: "kuraimi_sandbox",
        status: params.eventType.endsWith("failed") ? "failed" : "succeeded",
      },
    },
    null,
    2,
  );
}

export function isValidSignatureHeaderFormat(header: string): boolean {
  return /^sha256=[a-f0-9]{64}$/i.test(header.trim());
}
