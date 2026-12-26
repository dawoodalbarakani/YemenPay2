export type CurrencyCode = "YER" | "SAR" | "USD";
export type CheckoutMode = "hosted" | "embedded";
export type ProviderInteractionMode = "redirect" | "direct_api";
export type PaymentStatus =
  | "requires_payment"
  | "processing"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "expired"
  | "unknown";
export type RoutingMode =
  "hybrid" | "automatic" | "merchant_only" | "customer_only";
export type RoutingPriority = "success";

export interface CreatePaymentIntentCommand {
  merchantId: string;
  amount: bigint;
  currency: CurrencyCode;
  paymentMethodCode: string;
  checkoutMode: CheckoutMode;
  interactionMode: ProviderInteractionMode;
  customerSelectedProviderId?: string;
  merchantSelectedProviderId?: string;
}

export interface RoutingDecisionSnapshot {
  decisionId: string;
  paymentIntentId: string;
  selectedProviderId: string;
  selectionSource: "customer" | "merchant" | "automatic";
  score?: number;
  decidedAt: string;
}
