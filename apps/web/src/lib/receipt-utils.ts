export interface ReceiptInput {
  intentId: string;
  merchantName: string;
  merchantCity?: string | null;
  providerDisplayName: string;
  providerReference?: string | null;
  amountFormatted: string;
  currency: string;
  description?: string | null;
  payerRef?: string | null;
  timestampIso?: string | null;
}

export interface ReceiptSummary {
  receiptNumber: string;
  intentId: string;
  merchantName: string;
  merchantCity: string | null;
  providerDisplayName: string;
  providerReference: string;
  amountFormatted: string;
  currency: string;
  description: string | null;
  maskedPayerRef: string | null;
  timestampDisplay: string;
}

export function deriveReceiptNumber(intentId: string): string {
  const cleaned = intentId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const suffix = cleaned.slice(-8) || "SANDBOX";
  return `RCPT-${suffix}`;
}

export function maskPayerRef(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return trimmed;
  return `•••• ${trimmed.slice(-4)}`;
}

export function buildReceiptSummary(input: ReceiptInput): ReceiptSummary {
  return {
    receiptNumber: deriveReceiptNumber(input.intentId),
    intentId: input.intentId,
    merchantName: input.merchantName,
    merchantCity: input.merchantCity?.trim() || null,
    providerDisplayName: input.providerDisplayName,
    providerReference: input.providerReference?.trim() || "—",
    amountFormatted: input.amountFormatted,
    currency: input.currency,
    description: input.description?.trim() || null,
    maskedPayerRef: maskPayerRef(input.payerRef),
    timestampDisplay: input.timestampIso?.trim() || new Date().toISOString(),
  };
}

export function formatReceiptText(summary: ReceiptSummary): string {
  const lines = [
    "YemenPay Sandbox Receipt",
    `Receipt: ${summary.receiptNumber}`,
    `Merchant: ${summary.merchantName}${summary.merchantCity ? ` (${summary.merchantCity})` : ""}`,
    `Amount: ${summary.amountFormatted}`,
    `Wallet: ${summary.providerDisplayName}`,
    `Intent: ${summary.intentId}`,
    `Reference: ${summary.providerReference}`,
  ];
  if (summary.maskedPayerRef) {
    lines.push(`Payer: ${summary.maskedPayerRef}`);
  }
  if (summary.description) {
    lines.push(`Memo: ${summary.description}`);
  }
  lines.push(`Timestamp: ${summary.timestampDisplay}`);
  return lines.join("\n");
}
