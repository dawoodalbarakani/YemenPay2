import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  auditLogs,
  merchantProviderAccounts,
  paymentAttempts,
  paymentIntents,
  reconciliationBatches,
  reconciliationItems,
} from "../database/schema";
import { ImportReconciliationDto } from "./dto/import-reconciliation.dto";

export function classifyReconciliationRow(input: {
  attempt?: { amount: bigint; currency: string; status: string };
  amount: bigint;
  currency: string;
  direction: "credit" | "debit";
  providerStatus: string;
}): "matched" | "unmatched" | "amount_mismatch" | "status_mismatch" {
  if (!input.attempt) return "unmatched";
  if (
    input.attempt.amount !== input.amount ||
    input.attempt.currency !== input.currency
  )
    return "amount_mismatch";
  if (
    input.direction !== "credit" ||
    input.providerStatus !== input.attempt.status ||
    input.providerStatus === "reversed"
  )
    return "status_mismatch";
  return "matched";
}

@Injectable()
export class ReconciliationService {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async importBatch(
    merchantId: string,
    actorId: string,
    input: ImportReconciliationDto,
  ) {
    const [account] = await this.db
      .select({ id: merchantProviderAccounts.id })
      .from(merchantProviderAccounts)
      .where(
        and(
          eq(merchantProviderAccounts.id, input.providerAccountId),
          eq(merchantProviderAccounts.merchantId, merchantId),
        ),
      )
      .limit(1);
    if (!account) throw new NotFoundException("Provider account not found");

    const refs = input.rows.map((row) => row.externalTransactionRef.trim());
    if (refs.some((ref) => !ref))
      throw new BadRequestException("Transaction references cannot be empty");
    if (new Set(refs).size !== refs.length)
      throw new BadRequestException(
        "Duplicate transaction references in one import are not allowed",
      );
    if (input.rows.some((row) => row.currency !== input.currency))
      throw new BadRequestException(
        "Every row currency must match the batch currency",
      );
    if (input.rows.some((row) => !Number.isFinite(Date.parse(row.occurredAt))))
      throw new BadRequestException("Invalid transaction timestamp");

    try {
      return await this.db.transaction(async (tx) => {
        const [batch] = await tx
          .insert(reconciliationBatches)
          .values({
            merchantId,
            providerAccountId: account.id,
            source: input.source,
            externalBatchRef: input.externalBatchRef,
            currency: input.currency,
            status: "reviewing",
            rowCount: input.rows.length,
            importedBy: actorId,
          })
          .returning();

        let matchedCount = 0;
        let unmatchedCount = 0;
        let exceptionCount = 0;
        const items = [];
        for (let i = 0; i < input.rows.length; i += 1) {
          const row = input.rows[i];
          const ref = refs[i];
          const [attempt] = await tx
            .select({
              id: paymentAttempts.id,
              intentId: paymentAttempts.paymentIntentId,
              amount: paymentIntents.amount,
              currency: paymentIntents.currency,
              status: paymentAttempts.status,
            })
            .from(paymentAttempts)
            .innerJoin(
              paymentIntents,
              eq(paymentIntents.id, paymentAttempts.paymentIntentId),
            )
            .where(
              and(
                eq(paymentAttempts.providerAccountId, account.id),
                eq(paymentAttempts.merchantId, merchantId),
                eq(paymentAttempts.providerReference, ref),
              ),
            )
            .limit(1);

          const outcome = classifyReconciliationRow({
            attempt: attempt
              ? {
                  amount: attempt.amount,
                  currency: attempt.currency,
                  status: attempt.status,
                }
              : undefined,
            amount: BigInt(row.amount),
            currency: row.currency,
            direction: row.direction,
            providerStatus: row.providerStatus,
          });
          if (outcome === "matched") matchedCount += 1;
          else if (outcome === "unmatched") unmatchedCount += 1;
          else exceptionCount += 1;

          const fingerprint = createHash("sha256")
            .update(
              [
                ref,
                row.amount,
                row.currency,
                row.direction,
                row.providerStatus.toLowerCase(),
                new Date(row.occurredAt).toISOString(),
              ].join("|"),
            )
            .digest("hex");
          items.push({
            batchId: batch.id,
            externalTransactionRef: ref,
            paymentAttemptId: attempt?.id ?? null,
            paymentIntentId: attempt?.intentId ?? null,
            amount: BigInt(row.amount),
            currency: row.currency,
            direction: row.direction,
            providerStatus: row.providerStatus,
            outcome,
            occurredAt: new Date(row.occurredAt),
            rowFingerprint: fingerprint,
          });
        }
        await tx.insert(reconciliationItems).values(items);
        const [updated] = await tx
          .update(reconciliationBatches)
          .set({
            matchedCount,
            unmatchedCount,
            exceptionCount,
          })
          .where(eq(reconciliationBatches.id, batch.id))
          .returning();
        await tx.insert(auditLogs).values({
          merchantId,
          actorType: "merchant",
          actorId,
          action: "reconciliation.batch.imported",
          targetType: "reconciliation_batch",
          targetId: batch.id,
          metadata: {
            source: input.source,
            rowCount: input.rows.length,
            matchedCount,
            unmatchedCount,
            exceptionCount,
          },
        });
        return {
          ...updated,
          items: { matchedCount, unmatchedCount, exceptionCount },
        };
      });
    } catch (error) {
      const pgError = error as { code?: string; constraint?: string };
      if (pgError.code === "23505")
        throw new ConflictException(
          "This provider batch reference or import already exists",
        );
      throw error;
    }
  }

  async listBatches(merchantId: string, limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new BadRequestException("Limit must be between 1 and 100");
    return this.db
      .select()
      .from(reconciliationBatches)
      .where(eq(reconciliationBatches.merchantId, merchantId))
      .orderBy(desc(reconciliationBatches.createdAt))
      .limit(limit);
  }

  async getBatch(merchantId: string, batchId: string) {
    const [batch] = await this.db
      .select()
      .from(reconciliationBatches)
      .where(
        and(
          eq(reconciliationBatches.id, batchId),
          eq(reconciliationBatches.merchantId, merchantId),
        ),
      )
      .limit(1);
    if (!batch) throw new NotFoundException("Reconciliation batch not found");
    const items = await this.db
      .select()
      .from(reconciliationItems)
      .where(eq(reconciliationItems.batchId, batch.id));
    return { ...batch, items };
  }
}
