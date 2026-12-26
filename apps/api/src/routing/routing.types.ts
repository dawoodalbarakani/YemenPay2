export type RoutingMode = "hybrid" | "merchant" | "automatic";
export type RoutingPriority = "success" | "latency";
export type InteractionMode = "redirect" | "direct_api";

export interface RoutingPolicy {
  readonly mode: RoutingMode;
  readonly priority: RoutingPriority;
  readonly fallbackEnabled: false;
  readonly version: number;
  readonly preferredProviderAccountId?: string | null;
}

export interface ProviderCandidate {
  readonly providerAccountId: string;
  readonly providerId: string;
  readonly providerCode: string;
  readonly providerStatus: string;
  readonly accountStatus: string;
  readonly supportsRedirect: boolean;
  readonly supportsDirectApi: boolean;
  readonly priority: number;
  readonly totalAttempts: number;
  readonly successfulAttempts: number;
  readonly averageLatencyMs: number | null;
}

export interface RoutingRequest {
  readonly merchantId: string;
  readonly paymentIntentId?: string;
  readonly interactionMode: InteractionMode;
  readonly requestedProviderAccountId?: string;
}

export type RoutingReason =
  | "EXPLICIT_PROVIDER_SELECTED"
  | "PREFERRED_PROVIDER_SELECTED"
  | "BEST_SUCCESS_RATE"
  | "LOWEST_LATENCY"
  | "LOWEST_COST"
  | "NO_ELIGIBLE_PROVIDER"
  | "REQUESTED_PROVIDER_INELIGIBLE"
  | "REQUESTED_PROVIDER_NOT_ALLOWED"
  | "PREFERRED_PROVIDER_INELIGIBLE";

export interface RoutingDecision {
  readonly outcome: "selected" | "rejected";
  readonly reasonCode: RoutingReason;
  readonly selectedProviderAccountId: string | null;
  readonly policyVersion: number;
  readonly snapshot: Readonly<Record<string, unknown>>;
}
