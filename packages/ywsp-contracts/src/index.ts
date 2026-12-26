export type YwspCurrency = "YER" | "SAR" | "USD";
export type YwspPaymentStatus =
  "pending" | "succeeded" | "failed" | "unknown" | "cancelled" | "reversed";
export type YwspScenario =
  | "success"
  | "insufficient_funds"
  | "declined"
  | "timeout_before_acceptance"
  | "timeout_after_acceptance"
  | "pending"
  | "duplicate_webhook"
  | "delayed_webhook"
  | "provider_unavailable";
export interface YwspCreatePaymentRequest {
  merchant_id: string;
  wallet_id: string;
  client_reference: string;
  amount: string;
  currency: YwspCurrency;
  description?: string;
}
export interface YwspPayment {
  id: string;
  client_reference: string;
  status: YwspPaymentStatus;
  amount: string;
  currency: YwspCurrency;
  created_at: string;
}
export interface YwspWebhookEvent<T = Record<string, unknown>> {
  event_id: string;
  event_type: string;
  created_at: string;
  data: T;
}
export interface YwspError {
  code: string;
  message: string;
  request_id: string;
}
