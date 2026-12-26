import { Injectable } from "@nestjs/common";
import {
  ProviderCandidate,
  RoutingDecision,
  RoutingPolicy,
  RoutingRequest,
} from "./routing.types";

@Injectable()
export class RoutingEngine {
  decide(
    request: RoutingRequest,
    policy: RoutingPolicy,
    candidates: readonly ProviderCandidate[],
  ): RoutingDecision {
    const eligible = candidates.filter((candidate) =>
      this.isEligible(candidate, request.interactionMode),
    );

    const snapshot = {
      merchantId: request.merchantId,
      interactionMode: request.interactionMode,
      requestedProviderAccountId: request.requestedProviderAccountId ?? null,
      policy: {
        mode: policy.mode,
        priority: policy.priority,
        fallbackEnabled: policy.fallbackEnabled,
        version: policy.version,
      },
      eligibleCandidates: eligible.map((candidate) => ({
        providerAccountId: candidate.providerAccountId,
        providerCode: candidate.providerCode,
        successRate: this.successRate(candidate),
        totalAttempts: candidate.totalAttempts,
        averageLatencyMs: candidate.averageLatencyMs,
        priority: candidate.priority,
      })),
    };

    if (request.requestedProviderAccountId) {
      if (
        policy.mode === "automatic" ||
        (policy.mode === "merchant" &&
          request.requestedProviderAccountId !==
            policy.preferredProviderAccountId)
      ) {
        return this.rejected(
          "REQUESTED_PROVIDER_NOT_ALLOWED",
          policy.version,
          snapshot,
        );
      }
      const explicitlyRequested = eligible.find(
        (candidate) =>
          candidate.providerAccountId === request.requestedProviderAccountId,
      );
      if (!explicitlyRequested) {
        return this.rejected(
          "REQUESTED_PROVIDER_INELIGIBLE",
          policy.version,
          snapshot,
        );
      }
      return this.selected(
        explicitlyRequested.providerAccountId,
        "EXPLICIT_PROVIDER_SELECTED",
        policy.version,
        snapshot,
      );
    }

    if (policy.mode === "merchant") {
      if (!policy.preferredProviderAccountId) {
        return this.rejected(
          "PREFERRED_PROVIDER_INELIGIBLE",
          policy.version,
          snapshot,
        );
      }
      const preferred = eligible.find(
        (candidate) =>
          candidate.providerAccountId === policy.preferredProviderAccountId,
      );
      return preferred
        ? this.selected(
            preferred.providerAccountId,
            "PREFERRED_PROVIDER_SELECTED",
            policy.version,
            snapshot,
          )
        : this.rejected(
            "PREFERRED_PROVIDER_INELIGIBLE",
            policy.version,
            snapshot,
          );
    }

    if (policy.mode === "hybrid" && policy.preferredProviderAccountId) {
      const preferred = eligible.find(
        (candidate) =>
          candidate.providerAccountId === policy.preferredProviderAccountId,
      );
      if (preferred) {
        return this.selected(
          preferred.providerAccountId,
          "PREFERRED_PROVIDER_SELECTED",
          policy.version,
          snapshot,
        );
      }
    }

    if (!eligible.length) {
      return this.rejected("NO_ELIGIBLE_PROVIDER", policy.version, snapshot);
    }

    const ranked = [...eligible].sort((a, b) => {
      if (policy.priority === "latency") {
        return (
          (a.averageLatencyMs ?? Number.MAX_SAFE_INTEGER) -
            (b.averageLatencyMs ?? Number.MAX_SAFE_INTEGER) ||
          b.priority - a.priority
        );
      }
      return (
        this.successRate(b) - this.successRate(a) ||
        b.priority - a.priority ||
        a.providerCode.localeCompare(b.providerCode)
      );
    });

    const winner = ranked[0];
    const reason =
      policy.priority === "latency" ? "LOWEST_LATENCY" : "BEST_SUCCESS_RATE";
    return this.selected(
      winner.providerAccountId,
      reason,
      policy.version,
      snapshot,
    );
  }

  private isEligible(
    candidate: ProviderCandidate,
    interactionMode: RoutingRequest["interactionMode"],
  ): boolean {
    if (
      candidate.providerStatus !== "active" ||
      candidate.accountStatus !== "active"
    ) {
      return false;
    }
    return interactionMode === "redirect"
      ? candidate.supportsRedirect
      : candidate.supportsDirectApi;
  }

  private successRate(candidate: ProviderCandidate): number {
    return candidate.totalAttempts > 0
      ? candidate.successfulAttempts / candidate.totalAttempts
      : 0;
  }

  private selected(
    accountId: string,
    reasonCode: RoutingDecision["reasonCode"],
    policyVersion: number,
    snapshot: Readonly<Record<string, unknown>>,
  ): RoutingDecision {
    return {
      outcome: "selected",
      reasonCode,
      selectedProviderAccountId: accountId,
      policyVersion,
      snapshot,
    };
  }

  private rejected(
    reasonCode: RoutingDecision["reasonCode"],
    policyVersion: number,
    snapshot: Readonly<Record<string, unknown>>,
  ): RoutingDecision {
    return {
      outcome: "rejected",
      reasonCode,
      selectedProviderAccountId: null,
      policyVersion,
      snapshot,
    };
  }
}
