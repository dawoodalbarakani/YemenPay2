import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { and, eq, inArray, lte, or, lt, desc, sql } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  merchantProviderAccounts,
  paymentAttempts,
  paymentIntents,
  paymentProviders,
  transactionalOutbox,
} from "../database/schema";
import { ProviderRegistry } from "../providers/provider-registry.service";
import { PaymentCoreService } from "./payment-core.service";
import { WebhookDeliveryService } from "./webhook-delivery.service";

@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private dbUnavailableLogged = false;
  private nextRetryAt = 0;

  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
    private readonly registry: ProviderRegistry,
    private readonly payments: PaymentCoreService,
    private readonly webhookDeliveries: WebhookDeliveryService,
  ) {}

  onModuleInit() {
    if (!process.env.DATABASE_URL) {
      this.logger.warn(
        "[AI Studio] Outbox dispatcher paused — DATABASE_URL is not configured",
      );
      return;
    }
    this.timer = setInterval(() => void this.tick(), 2_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running || Date.now() < this.nextRetryAt) return;
    this.running = true;
    try {
      const events = await this.claimBatch();
      if (this.dbUnavailableLogged) {
        this.logger.log("PostgreSQL connection restored; resuming outbox loop");
        this.dbUnavailableLogged = false;
      }
      for (const event of events) await this.dispatch(event);
      await this.payments.expireStaleIntents();
      await this.reconcileStaleAttempts();
      await this.webhookDeliveries.dispatchBatch();
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const message = error instanceof Error ? error.message : String(error);
      if (
        code === "ECONNREFUSED" ||
        message.includes("ECONNREFUSED") ||
        message.includes("ENOTFOUND")
      ) {
        if (!this.dbUnavailableLogged) {
          this.logger.warn(
            "Outbox dispatcher paused — PostgreSQL is unreachable; retrying every 30s",
          );
          this.dbUnavailableLogged = true;
        }
        this.nextRetryAt = Date.now() + 30_000;
      } else {
        this.logger.error(
          "Outbox cycle failed",
          error instanceof Error ? error.stack : String(error),
        );
      }
    } finally {
      this.running = false;
    }
  }

  private async claimBatch() {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const staleLock = new Date(now.getTime() - 120_000);
      const rows = await tx
        .select()
        .from(transactionalOutbox)
        .where(
          and(
            lte(transactionalOutbox.availableAt, now),
            or(
              eq(transactionalOutbox.status, "pending"),
              and(
                eq(transactionalOutbox.status, "processing"),
                lt(transactionalOutbox.lockedAt, staleLock),
              ),
            ),
          ),
        )
        .orderBy(transactionalOutbox.createdAt)
        .limit(10)
        .for("update", { skipLocked: true });
      if (rows.length) {
        await tx
          .update(transactionalOutbox)
          .set({
            status: "processing",
            lockedAt: now,
            attempts: sql.raw("attempts + 1"),
          })
          .where(
            inArray(
              transactionalOutbox.id,
              rows.map((row) => row.id),
            ),
          );
      }
      return rows;
    });
  }

  private async dispatch(event: typeof transactionalOutbox.$inferSelect) {
    if (event.eventType !== "payment.attempt.requested") {
      await this.complete(event.id);
      return;
    }
    try {
      const [attemptRow] = await this.db
        .select({
          attempt: paymentAttempts,
          amount: paymentIntents.amount,
          currency: paymentIntents.currency,
          description: paymentIntents.description,
          providerCode: paymentProviders.code,
        })
        .from(paymentAttempts)
        .innerJoin(
          paymentIntents,
          eq(paymentIntents.id, paymentAttempts.paymentIntentId),
        )
        .innerJoin(
          merchantProviderAccounts,
          eq(merchantProviderAccounts.id, paymentAttempts.providerAccountId),
        )
        .innerJoin(
          paymentProviders,
          eq(paymentProviders.id, merchantProviderAccounts.providerId),
        )
        .where(eq(paymentAttempts.id, event.aggregateId))
        .limit(1);
      if (!attemptRow) {
        await this.dead(event.id, "Payment attempt no longer exists");
        return;
      }
      if (
        ["succeeded", "failed", "cancelled", "pending", "unknown"].includes(
          attemptRow.attempt.status,
        )
      ) {
        await this.complete(event.id);
        return;
      }
      const adapter = this.registry.get(attemptRow.providerCode);
      if (!adapter) {
        await this.retry(
          event,
          `No adapter registered for provider ${attemptRow.providerCode}`,
        );
        return;
      }
      if (attemptRow.attempt.status === "created")
        await this.payments.markSubmitted(
          attemptRow.attempt.id,
          adapter.initialQueryReference?.(attemptRow.attempt.id),
        );
      const result = await adapter.createPayment({
        paymentIntentId: attemptRow.attempt.paymentIntentId,
        merchantId: attemptRow.attempt.merchantId,
        amountMinor: attemptRow.amount.toString(),
        currency: attemptRow.currency,
        description: attemptRow.description ?? undefined,
        returnUrl:
          typeof attemptRow.attempt.requestSnapshot.returnUrl === "string"
            ? attemptRow.attempt.requestSnapshot.returnUrl
            : undefined,
        idempotencyKey: attemptRow.attempt.id,
      });
      await this.payments.resolveAttempt(attemptRow.attempt.id, {
        status: result.status,
        providerReference: result.providerReference,
        responseSnapshot: {
          rawStatus: result.rawStatus ?? null,
          redirectUrl: result.redirectUrl ?? null,
        },
        ...(result.status === "failed"
          ? {
              failureCode: "PROVIDER_DECLINED",
              failureMessage: result.rawStatus ?? "Provider declined payment",
            }
          : {}),
      });
      await this.complete(event.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Provider dispatch failed for outbox ${event.id}: ${message}`,
      );
      const [attempt] = await this.db
        .select()
        .from(paymentAttempts)
        .where(eq(paymentAttempts.id, event.aggregateId))
        .limit(1);
      if (attempt && ["submitted", "created"].includes(attempt.status)) {
        try {
          await this.payments.resolveAttempt(attempt.id, {
            status: "unknown",
            failureCode: "PROVIDER_RESULT_UNKNOWN",
            failureMessage:
              "Provider request outcome is uncertain; reconciliation required",
          });
        } catch (resolutionError) {
          this.logger.error(
            "Could not mark attempt unknown",
            resolutionError instanceof Error
              ? resolutionError.stack
              : String(resolutionError),
          );
        }
      }
      await this.complete(event.id);
    }
  }

  private async retry(
    event: typeof transactionalOutbox.$inferSelect,
    reason: string,
  ) {
    const nextAttempts = event.attempts + 1;
    const delay = Math.min(900, 2 ** Math.min(nextAttempts, 9));
    await this.db
      .update(transactionalOutbox)
      .set({
        status: nextAttempts >= 12 ? "dead" : "pending",
        attempts: nextAttempts,
        availableAt: new Date(Date.now() + delay * 1000),
        lockedAt: null,
        lastError: reason,
      })
      .where(eq(transactionalOutbox.id, event.id));
  }
  private async dead(id: string, reason: string) {
    await this.db
      .update(transactionalOutbox)
      .set({ status: "dead", lockedAt: null, lastError: reason })
      .where(eq(transactionalOutbox.id, id));
  }
  private async complete(id: string) {
    await this.db
      .update(transactionalOutbox)
      .set({ status: "completed", processedAt: new Date(), lockedAt: null })
      .where(eq(transactionalOutbox.id, id));
  }

  private async reconcileStaleAttempts() {
    const cutoff = new Date(Date.now() - 60_000);
    const stale = await this.db
      .select({ attempt: paymentAttempts, providerCode: paymentProviders.code })
      .from(paymentAttempts)
      .innerJoin(
        merchantProviderAccounts,
        eq(merchantProviderAccounts.id, paymentAttempts.providerAccountId),
      )
      .innerJoin(
        paymentProviders,
        eq(paymentProviders.id, merchantProviderAccounts.providerId),
      )
      .where(
        and(
          inArray(paymentAttempts.status, ["submitted", "pending", "unknown"]),
          lte(paymentAttempts.updatedAt, cutoff),
        ),
      )
      .orderBy(desc(paymentAttempts.updatedAt))
      .limit(10);
    for (const row of stale) {
      if (!row.attempt.providerReference) continue;
      const adapter = this.registry.get(row.providerCode);
      if (!adapter?.queryPayment) continue;
      try {
        const result = await adapter.queryPayment(
          row.attempt.providerReference,
        );
        await this.payments.resolveAttempt(row.attempt.id, {
          status: result.status,
          providerReference: result.providerReference,
          responseSnapshot: {
            reconciliation: true,
            rawStatus: result.rawStatus ?? null,
            redirectUrl: result.redirectUrl ?? null,
          },
          ...(result.status === "failed"
            ? {
                failureCode: "PROVIDER_DECLINED",
                failureMessage: result.rawStatus ?? "Provider reports failed",
              }
            : {}),
        });
      } catch (error) {
        this.logger.warn(
          `Reconciliation query failed for attempt ${row.attempt.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
