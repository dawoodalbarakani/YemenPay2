import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  idempotencyKeys,
  journalEntries,
  journalLines,
  ledgerAccounts,
  webhookEndpoints,
  webhookDeliveries,
  merchantProviderAccounts,
  merchants,
  paymentAttempts,
  paymentIntents,
  paymentProviders,
  providerHealthMetrics,
  transactionalOutbox,
} from "../database/schema";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

export interface CreatePaymentIntentInput {
  merchantId: string;
  amount: bigint;
  currency: "YER" | "SAR" | "USD";
  description?: string;
  metadata?: Record<string, unknown>;
  idempotencyKey: string;
  requestContext?: Record<string, unknown>;
}

export interface CreatePaymentAttemptInput {
  merchantId: string;
  paymentIntentId: string;
  providerAccountId: string;
  requestSnapshot?: Record<string, unknown>;
}

export interface AttemptResolution {
  status: "pending" | "succeeded" | "failed" | "unknown";
  providerReference?: string;
  failureCode?: string;
  failureMessage?: string;
  responseSnapshot?: Record<string, unknown>;
}

@Injectable()
export class PaymentCoreService {
  constructor(
    @Inject(DATABASE)
    private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async createIntent(input: CreatePaymentIntentInput) {
    if (input.amount <= 0n) {
      throw new UnprocessableEntityException("Payment amount must be positive");
    }
    if (!input.idempotencyKey.trim() || input.idempotencyKey.length > 255) {
      throw new UnprocessableEntityException(
        "A valid Idempotency-Key is required",
      );
    }

    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          amount: input.amount.toString(),
          currency: input.currency,
          description: input.description ?? null,
          metadata: canonicalize(input.metadata ?? {}),
          requestContext: canonicalize(input.requestContext ?? {}),
        }),
      )
      .digest("hex");

    return this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .insert(idempotencyKeys)
        .values({
          merchantId: input.merchantId,
          key: input.idempotencyKey,
          requestHash,
        })
        .onConflictDoNothing()
        .returning({ id: idempotencyKeys.id });

      if (!claimed) {
        const [existingKey] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.merchantId, input.merchantId),
              eq(idempotencyKeys.key, input.idempotencyKey),
            ),
          )
          .limit(1);

        if (!existingKey) {
          throw new ConflictException(
            "Idempotency key is currently being processed",
          );
        }
        if (existingKey.requestHash !== requestHash) {
          throw new ConflictException(
            "Idempotency-Key was already used with a different request",
          );
        }
        if (!existingKey.paymentIntentId) {
          throw new ConflictException(
            "Idempotency key has no completed intent record",
          );
        }
        const [existingIntent] = await tx
          .select()
          .from(paymentIntents)
          .where(
            and(
              eq(paymentIntents.id, existingKey.paymentIntentId),
              eq(paymentIntents.merchantId, input.merchantId),
            ),
          )
          .limit(1);
        if (!existingIntent)
          throw new ConflictException(
            "Idempotent payment record is unavailable",
          );
        return { intent: existingIntent, replayed: true };
      }

      const [intent] = await tx
        .insert(paymentIntents)
        .values({
          merchantId: input.merchantId,
          amount: input.amount,
          currency: input.currency,
          description: input.description,
          metadata: input.metadata ?? {},
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          status: "created",
        })
        .returning();

      await tx
        .update(idempotencyKeys)
        .set({
          paymentIntentId: intent.id,
          response: { paymentIntentId: intent.id, status: intent.status },
        })
        .where(eq(idempotencyKeys.id, claimed.id));

      return { intent, replayed: false };
    });
  }

  async createAttempt(input: CreatePaymentAttemptInput) {
    return this.db.transaction(async (tx) => {
      const [intent] = await tx
        .select()
        .from(paymentIntents)
        .where(
          and(
            eq(paymentIntents.id, input.paymentIntentId),
            eq(paymentIntents.merchantId, input.merchantId),
          ),
        )
        .for("update")
        .limit(1);

      if (!intent) throw new NotFoundException("Payment intent not found");
      if (!["created", "processing"].includes(intent.status)) {
        throw new ConflictException(
          `Payment intent cannot accept an attempt in status ${intent.status}`,
        );
      }

      const [latest] = await tx
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.paymentIntentId, intent.id))
        .orderBy(desc(paymentAttempts.attemptNumber))
        .limit(1);

      // Idempotent retries return the already-created in-flight attempt; they
      // never create another provider submission or switch its provider.
      if (
        latest &&
        ["created", "submitted", "pending", "unknown"].includes(latest.status)
      ) {
        return latest;
      }

      const [account] = await tx
        .select({
          id: merchantProviderAccounts.id,
          status: merchantProviderAccounts.status,
          providerStatus: paymentProviders.status,
        })
        .from(merchantProviderAccounts)
        .innerJoin(
          paymentProviders,
          eq(paymentProviders.id, merchantProviderAccounts.providerId),
        )
        .where(
          and(
            eq(merchantProviderAccounts.id, input.providerAccountId),
            eq(merchantProviderAccounts.merchantId, input.merchantId),
          ),
        )
        .limit(1);

      if (
        !account ||
        account.status !== "active" ||
        account.providerStatus !== "active"
      ) {
        throw new UnprocessableEntityException(
          "Provider account is not active for this merchant",
        );
      }

      const attemptNumber = (latest?.attemptNumber ?? 0) + 1;
      const [attempt] = await tx
        .insert(paymentAttempts)
        .values({
          paymentIntentId: intent.id,
          merchantId: input.merchantId,
          providerAccountId: account.id,
          attemptNumber,
          status: "created",
          requestSnapshot: input.requestSnapshot ?? {},
        })
        .returning();

      await tx
        .update(paymentIntents)
        .set({ status: "processing", updatedAt: new Date() })
        .where(eq(paymentIntents.id, intent.id));

      await tx.insert(transactionalOutbox).values({
        aggregateType: "payment_attempt",
        aggregateId: attempt.id,
        eventType: "payment.attempt.requested",
        payload: {
          paymentIntentId: intent.id,
          paymentAttemptId: attempt.id,
          merchantId: input.merchantId,
          providerAccountId: account.id,
        },
      });

      return attempt;
    });
  }

  async rejectIntentBeforeAttempt(
    intentId: string,
    merchantId: string,
    reason: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(paymentIntents)
        .set({ status: "failed", updatedAt: new Date() })
        .where(
          and(
            eq(paymentIntents.id, intentId),
            eq(paymentIntents.merchantId, merchantId),
            eq(paymentIntents.status, "created"),
          ),
        )
        .returning();
      if (!updated) return undefined;
      await tx.insert(transactionalOutbox).values({
        aggregateType: "payment_intent",
        aggregateId: intentId,
        eventType: "payment.failed",
        payload: { paymentIntentId: intentId, merchantId, reason },
      });
      const endpoints = await tx
        .select()
        .from(webhookEndpoints)
        .where(
          and(
            eq(webhookEndpoints.merchantId, merchantId),
            eq(webhookEndpoints.status, "active"),
          ),
        );
      const eventType = "payment.failed";
      const matching = endpoints.filter((endpoint) =>
        endpoint.eventTypes.includes(eventType),
      );
      if (matching.length)
        await tx
          .insert(webhookDeliveries)
          .values(
            matching.map((endpoint) => ({
              endpointId: endpoint.id,
              eventId: intentId,
              payload: {
                id: intentId,
                type: eventType,
                created_at: new Date().toISOString(),
                data: { payment_intent_id: intentId, failure_reason: reason },
              },
              status: "pending",
            })),
          )
          .onConflictDoNothing();
      return updated;
    });
  }

  async expireStaleIntents() {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const stale = await tx
        .select()
        .from(paymentIntents)
        .where(
          and(
            eq(paymentIntents.status, "created"),
            lte(paymentIntents.expiresAt, now),
          ),
        )
        .limit(50)
        .for("update", { skipLocked: true });
      for (const intent of stale) {
        const [updated] = await tx
          .update(paymentIntents)
          .set({ status: "expired", updatedAt: now })
          .where(
            and(
              eq(paymentIntents.id, intent.id),
              eq(paymentIntents.status, "created"),
            ),
          )
          .returning({ id: paymentIntents.id });
        if (!updated) continue;
        await tx.insert(transactionalOutbox).values({
          aggregateType: "payment_intent",
          aggregateId: intent.id,
          eventType: "payment.expired",
          payload: {
            paymentIntentId: intent.id,
            merchantId: intent.merchantId,
          },
        });
        const endpoints = await tx
          .select()
          .from(webhookEndpoints)
          .where(
            and(
              eq(webhookEndpoints.merchantId, intent.merchantId),
              eq(webhookEndpoints.status, "active"),
            ),
          );
        const matching = endpoints.filter((endpoint) =>
          endpoint.eventTypes.includes("payment.expired"),
        );
        if (matching.length)
          await tx
            .insert(webhookDeliveries)
            .values(
              matching.map((endpoint) => ({
                endpointId: endpoint.id,
                eventId: intent.id,
                payload: {
                  id: intent.id,
                  type: "payment.expired",
                  created_at: now.toISOString(),
                  data: { payment_intent_id: intent.id },
                },
                status: "pending",
              })),
            )
            .onConflictDoNothing();
      }
      return stale.length;
    });
  }

  async cancelIntent(merchantId: string, intentId: string) {
    return this.db.transaction(async (tx) => {
      const [intent] = await tx
        .select()
        .from(paymentIntents)
        .where(
          and(
            eq(paymentIntents.id, intentId),
            eq(paymentIntents.merchantId, merchantId),
          ),
        )
        .for("update")
        .limit(1);
      if (!intent) throw new NotFoundException("Payment intent not found");
      if (intent.status !== "created")
        throw new ConflictException(
          "Only a payment intent without a submitted attempt can be cancelled",
        );
      const [attempt] = await tx
        .select({ id: paymentAttempts.id })
        .from(paymentAttempts)
        .where(eq(paymentAttempts.paymentIntentId, intentId))
        .limit(1);
      if (attempt)
        throw new ConflictException(
          "Payment intent already has an attempt and cannot be cancelled safely",
        );
      const [updated] = await tx
        .update(paymentIntents)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(paymentIntents.id, intentId))
        .returning();
      await tx.insert(transactionalOutbox).values({
        aggregateType: "payment_intent",
        aggregateId: intentId,
        eventType: "payment.cancelled",
        payload: { paymentIntentId: intentId, merchantId },
      });
      return updated;
    });
  }

  async getIntent(merchantId: string, intentId: string) {
    const [intent] = await this.db
      .select()
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.id, intentId),
          eq(paymentIntents.merchantId, merchantId),
        ),
      )
      .limit(1);
    if (!intent) throw new NotFoundException("Payment intent not found");
    const attempts = await this.db
      .select({
        id: paymentAttempts.id,
        attemptNumber: paymentAttempts.attemptNumber,
        status: paymentAttempts.status,
        providerReference: paymentAttempts.providerReference,
        responseSnapshot: paymentAttempts.responseSnapshot,
        failureCode: paymentAttempts.failureCode,
        createdAt: paymentAttempts.createdAt,
        updatedAt: paymentAttempts.updatedAt,
      })
      .from(paymentAttempts)
      .where(eq(paymentAttempts.paymentIntentId, intentId))
      .orderBy(desc(paymentAttempts.attemptNumber));
    return { ...intent, amount: intent.amount.toString(), attempts };
  }

  async markSubmitted(attemptId: string, providerReference?: string) {
    const [attempt] = await this.db
      .update(paymentAttempts)
      .set({
        status: "submitted",
        providerReference,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(paymentAttempts.id, attemptId),
          eq(paymentAttempts.status, "created"),
        ),
      )
      .returning();
    if (!attempt)
      throw new ConflictException(
        "Attempt is missing or is no longer in created state",
      );
    return attempt;
  }

  async resolveAttempt(attemptId: string, result: AttemptResolution) {
    return this.db.transaction(async (tx) => {
      const [attempt] = await tx
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.id, attemptId))
        .for("update")
        .limit(1);
      if (!attempt) throw new NotFoundException("Payment attempt not found");
      if (["succeeded", "failed", "cancelled"].includes(attempt.status)) {
        if (attempt.status === result.status) return attempt;
        throw new ConflictException(
          "Payment attempt is already terminal with a different outcome",
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(paymentAttempts)
        .set({
          status: result.status,
          providerReference:
            result.status === "failed" || result.status === "unknown"
              ? attempt.providerReference
              : (result.providerReference ?? attempt.providerReference),
          failureCode:
            result.status === "failed" || result.status === "unknown"
              ? result.failureCode
              : null,
          failureMessage:
            result.status === "failed" || result.status === "unknown"
              ? (result.failureMessage ?? null)
              : null,
          responseSnapshot: result.responseSnapshot ?? null,
          resolvedAt:
            result.status === "unknown" || result.status === "pending"
              ? null
              : now,
          updatedAt: now,
        })
        .where(eq(paymentAttempts.id, attempt.id))
        .returning();

      await tx
        .update(paymentIntents)
        .set({
          status:
            result.status === "succeeded"
              ? "succeeded"
              : result.status === "failed"
                ? "failed"
                : "processing",
          updatedAt: now,
        })
        .where(eq(paymentIntents.id, attempt.paymentIntentId));

      if (result.status === "succeeded") {
        const [intent] = await tx
          .select()
          .from(paymentIntents)
          .where(eq(paymentIntents.id, attempt.paymentIntentId))
          .limit(1);
        await tx
          .insert(ledgerAccounts)
          .values([
            {
              merchantId: attempt.merchantId,
              code: "provider_clearing_memo",
              currency: intent.currency,
              accountType: "memo_debit",
            },
            {
              merchantId: attempt.merchantId,
              code: "merchant_collections_memo",
              currency: intent.currency,
              accountType: "memo_credit",
            },
          ])
          .onConflictDoNothing();
        const accounts = await tx
          .select()
          .from(ledgerAccounts)
          .where(
            and(
              eq(ledgerAccounts.merchantId, attempt.merchantId),
              eq(ledgerAccounts.currency, intent.currency),
            ),
          );
        const debitAccount = accounts.find(
          (account) => account.code === "provider_clearing_memo",
        );
        const creditAccount = accounts.find(
          (account) => account.code === "merchant_collections_memo",
        );
        if (!debitAccount || !creditAccount)
          throw new Error(
            "Operational ledger accounts could not be initialized",
          );
        const [entry] = await tx
          .insert(journalEntries)
          .values({
            merchantId: attempt.merchantId,
            paymentIntentId: attempt.paymentIntentId,
            paymentAttemptId: attempt.id,
            currency: intent.currency,
            description:
              "Successful direct-to-merchant wallet payment (operational memorandum ledger)",
            idempotencyRef: `payment_attempt:${attempt.id}`,
            status: "posted",
          })
          .onConflictDoNothing()
          .returning({ id: journalEntries.id });
        if (entry)
          await tx.insert(journalLines).values([
            {
              journalEntryId: entry.id,
              ledgerAccountId: debitAccount.id,
              debit: intent.amount,
              credit: 0n,
            },
            {
              journalEntryId: entry.id,
              ledgerAccountId: creditAccount.id,
              debit: 0n,
              credit: intent.amount,
            },
          ]);
      }

      if (result.status === "succeeded" || result.status === "failed") {
        const windowSeconds = 900;
        const windowStartedAt = new Date(
          Math.floor(now.getTime() / (windowSeconds * 1000)) *
            windowSeconds *
            1000,
        );
        const latencyMs = attempt.submittedAt
          ? Math.max(
              0,
              Math.min(
                2_147_483_647,
                now.getTime() - attempt.submittedAt.getTime(),
              ),
            )
          : null;
        await tx
          .insert(providerHealthMetrics)
          .values({
            providerAccountId: attempt.providerAccountId,
            windowStartedAt,
            windowSeconds,
            totalAttempts: 1,
            successfulAttempts: result.status === "succeeded" ? 1 : 0,
            failedAttempts: result.status === "failed" ? 1 : 0,
            averageLatencyMs: latencyMs,
          })
          .onConflictDoUpdate({
            target: [
              providerHealthMetrics.providerAccountId,
              providerHealthMetrics.windowStartedAt,
              providerHealthMetrics.windowSeconds,
            ],
            set: {
              totalAttempts: sql`${providerHealthMetrics.totalAttempts} + 1`,
              successfulAttempts: sql`${providerHealthMetrics.successfulAttempts} + ${result.status === "succeeded" ? 1 : 0}`,
              failedAttempts: sql`${providerHealthMetrics.failedAttempts} + ${result.status === "failed" ? 1 : 0}`,
              averageLatencyMs:
                latencyMs === null
                  ? providerHealthMetrics.averageLatencyMs
                  : sql`case when ${providerHealthMetrics.averageLatencyMs} is null then ${latencyMs} else round(((${providerHealthMetrics.averageLatencyMs}::numeric * ${providerHealthMetrics.totalAttempts}) + ${latencyMs}) / (${providerHealthMetrics.totalAttempts} + 1))::int end`,
              updatedAt: now,
            },
          });

        const eventType =
          result.status === "succeeded"
            ? "payment.succeeded"
            : "payment.failed";
        const endpoints = await tx
          .select()
          .from(webhookEndpoints)
          .where(
            and(
              eq(webhookEndpoints.merchantId, attempt.merchantId),
              eq(webhookEndpoints.status, "active"),
            ),
          );
        const payload = {
          id: attempt.id,
          type: eventType,
          created_at: now.toISOString(),
          data: {
            payment_intent_id: attempt.paymentIntentId,
            payment_attempt_id: attempt.id,
            provider_reference: updated.providerReference,
          },
        };
        const matching = endpoints.filter((endpoint) =>
          endpoint.eventTypes.includes(eventType),
        );
        if (matching.length)
          await tx
            .insert(webhookDeliveries)
            .values(
              matching.map((endpoint) => ({
                endpointId: endpoint.id,
                eventId: attempt.id,
                payload,
                status: "pending",
              })),
            )
            .onConflictDoNothing();
      }

      await tx.insert(transactionalOutbox).values({
        aggregateType: "payment_attempt",
        aggregateId: attempt.id,
        eventType: `payment.attempt.${result.status}`,
        payload: {
          paymentIntentId: attempt.paymentIntentId,
          paymentAttemptId: attempt.id,
        },
      });

      return updated;
    });
  }
}
