import {
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { and, eq, gte, sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  merchantProviderAccounts,
  merchantRoutingPolicies,
  paymentProviders,
  providerHealthMetrics,
  routingDecisions,
} from "../database/schema";
import { RoutingEngine } from "./routing-engine.service";
import { RoutingPolicy, RoutingRequest } from "./routing.types";

@Injectable()
export class RoutingService {
  constructor(
    @Inject(DATABASE)
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly engine: RoutingEngine,
  ) {}

  async decide(request: RoutingRequest) {
    const [policyRow] = await this.db
      .select()
      .from(merchantRoutingPolicies)
      .where(eq(merchantRoutingPolicies.merchantId, request.merchantId))
      .limit(1);

    if (!policyRow)
      throw new NotFoundException("Merchant routing policy not found");

    if (policyRow.fallbackEnabled) {
      throw new InternalServerErrorException(
        "Fallback is disabled by the active YemenPay routing policy",
      );
    }
    if (!["hybrid", "merchant", "automatic"].includes(policyRow.routingMode)) {
      throw new InternalServerErrorException(
        "Unsupported routing mode in merchant policy",
      );
    }
    if (!["success", "latency"].includes(policyRow.priority)) {
      throw new InternalServerErrorException(
        "Unsupported routing priority in merchant policy",
      );
    }

    const since = new Date(Date.now() - 15 * 60 * 1000);
    const rows = await this.db
      .select({
        providerAccountId: merchantProviderAccounts.id,
        providerId: paymentProviders.id,
        providerCode: paymentProviders.code,
        providerStatus: paymentProviders.status,
        accountStatus: merchantProviderAccounts.status,
        supportsRedirect: merchantProviderAccounts.supportsRedirect,
        supportsDirectApi: merchantProviderAccounts.supportsDirectApi,
        priority: merchantProviderAccounts.priority,
        totalAttempts:
          sql<number>`coalesce(sum(${providerHealthMetrics.totalAttempts}), 0)::int`.mapWith(
            Number,
          ),
        successfulAttempts:
          sql<number>`coalesce(sum(${providerHealthMetrics.successfulAttempts}), 0)::int`.mapWith(
            Number,
          ),
        averageLatencyMs: sql<
          number | null
        >`case when sum(${providerHealthMetrics.totalAttempts}) > 0 then (sum(${providerHealthMetrics.averageLatencyMs} * ${providerHealthMetrics.totalAttempts}) / sum(${providerHealthMetrics.totalAttempts}))::int else null end`.mapWith(
          (value) => (value === null ? null : Number(value)),
        ),
      })
      .from(merchantProviderAccounts)
      .innerJoin(
        paymentProviders,
        eq(merchantProviderAccounts.providerId, paymentProviders.id),
      )
      .leftJoin(
        providerHealthMetrics,
        and(
          eq(
            providerHealthMetrics.providerAccountId,
            merchantProviderAccounts.id,
          ),
          gte(providerHealthMetrics.windowStartedAt, since),
        ),
      )
      .where(eq(merchantProviderAccounts.merchantId, request.merchantId))
      .groupBy(
        merchantProviderAccounts.id,
        paymentProviders.id,
        paymentProviders.code,
        paymentProviders.status,
        merchantProviderAccounts.status,
        merchantProviderAccounts.supportsRedirect,
        merchantProviderAccounts.supportsDirectApi,
        merchantProviderAccounts.priority,
      );

    const candidates = rows.map((row) => ({
      ...row,
      totalAttempts: row.totalAttempts ?? 0,
      successfulAttempts: row.successfulAttempts ?? 0,
    }));

    const policy: RoutingPolicy = {
      mode: policyRow.routingMode as RoutingPolicy["mode"],
      priority: policyRow.priority as RoutingPolicy["priority"],
      fallbackEnabled: false,
      version: policyRow.version,
      preferredProviderAccountId: policyRow.preferredProviderAccountId,
    };

    const decision = this.engine.decide(request, policy, candidates);

    await this.db.insert(routingDecisions).values({
      merchantId: request.merchantId,
      paymentIntentId: request.paymentIntentId ?? null,
      requestedProviderAccountId: request.requestedProviderAccountId ?? null,
      selectedProviderAccountId: decision.selectedProviderAccountId,
      outcome: decision.outcome,
      reasonCode: decision.reasonCode,
      policyVersion: decision.policyVersion,
      snapshot: decision.snapshot,
    });

    return decision;
  }
}
