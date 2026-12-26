import { RoutingEngine } from "./routing-engine.service";
import {
  ProviderCandidate,
  RoutingPolicy,
  RoutingRequest,
} from "./routing.types";

describe("RoutingEngine", () => {
  const engine = new RoutingEngine();
  const request: RoutingRequest = {
    merchantId: "merchant-1",
    interactionMode: "direct_api",
  };
  const policy: RoutingPolicy = {
    mode: "hybrid",
    priority: "success",
    fallbackEnabled: false,
    version: 3,
  };
  const candidates: ProviderCandidate[] = [
    {
      providerAccountId: "account-a",
      providerId: "provider-a",
      providerCode: "wallet_a",
      providerStatus: "active",
      accountStatus: "active",
      supportsRedirect: true,
      supportsDirectApi: true,
      priority: 100,
      totalAttempts: 100,
      successfulAttempts: 90,
      averageLatencyMs: 1200,
    },
    {
      providerAccountId: "account-b",
      providerId: "provider-b",
      providerCode: "wallet_b",
      providerStatus: "active",
      accountStatus: "active",
      supportsRedirect: false,
      supportsDirectApi: true,
      priority: 90,
      totalAttempts: 100,
      successfulAttempts: 97,
      averageLatencyMs: 800,
    },
  ];

  it("selects the provider with the highest success rate", () => {
    const result = engine.decide(request, policy, candidates);
    expect(result).toMatchObject({
      outcome: "selected",
      reasonCode: "BEST_SUCCESS_RATE",
      selectedProviderAccountId: "account-b",
    });
  });

  it("rejects an explicitly requested ineligible provider without silent replacement", () => {
    const result = engine.decide(
      { ...request, requestedProviderAccountId: "account-not-enabled" },
      policy,
      candidates,
    );
    expect(result).toMatchObject({
      outcome: "rejected",
      reasonCode: "REQUESTED_PROVIDER_INELIGIBLE",
      selectedProviderAccountId: null,
    });
  });

  it("does not let an explicit request override automatic-only policy", () => {
    const result = engine.decide(
      { ...request, requestedProviderAccountId: "account-a" },
      { ...policy, mode: "automatic" },
      candidates,
    );
    expect(result).toMatchObject({
      outcome: "rejected",
      reasonCode: "REQUESTED_PROVIDER_NOT_ALLOWED",
    });
  });

  it("does not let an explicit request override a merchant-mandated account", () => {
    const result = engine.decide(
      { ...request, requestedProviderAccountId: "account-a" },
      { ...policy, mode: "merchant", preferredProviderAccountId: "account-b" },
      candidates,
    );
    expect(result).toMatchObject({
      outcome: "rejected",
      reasonCode: "REQUESTED_PROVIDER_NOT_ALLOWED",
    });
  });

  it("does not select an inactive provider", () => {
    const result = engine.decide(request, policy, [
      { ...candidates[0], providerStatus: "inactive" },
    ]);
    expect(result).toMatchObject({
      outcome: "rejected",
      reasonCode: "NO_ELIGIBLE_PROVIDER",
    });
  });

  it("honors a merchant-mandated provider and rejects if it is unavailable", () => {
    const merchantPolicy: RoutingPolicy = {
      ...policy,
      mode: "merchant",
      preferredProviderAccountId: "account-not-enabled",
    };
    const result = engine.decide(request, merchantPolicy, candidates);
    expect(result).toMatchObject({
      outcome: "rejected",
      reasonCode: "PREFERRED_PROVIDER_INELIGIBLE",
    });
  });

  it("ranks by latency when requested by policy", () => {
    const result = engine.decide(
      request,
      { ...policy, priority: "latency" },
      candidates,
    );
    expect(result.selectedProviderAccountId).toBe("account-b");
    expect(result.reasonCode).toBe("LOWEST_LATENCY");
  });
});
