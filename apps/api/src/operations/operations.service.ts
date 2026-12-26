import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  auditLogs,
  merchants,
  operatorCaseNotes,
  paymentAttempts,
  paymentIntents,
  reconciliationBatches,
  reconciliationItemReviews,
  reconciliationItems,
  transactionalOutbox,
  webhookDeliveries,
} from "../database/schema";
import { CreateCaseNoteDto } from "./dto/create-case-note.dto";
import { ReviewReconciliationItemDto } from "./dto/review-reconciliation-item.dto";

@Injectable()
export class OperationsService {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async listUnresolvedPayments(limit = 50) {
    this.validateLimit(limit);
    const rows = await this.db
      .select({
        attemptId: paymentAttempts.id,
        intentId: paymentIntents.id,
        merchantId: merchants.id,
        merchantName: merchants.name,
        amount: paymentIntents.amount,
        currency: paymentIntents.currency,
        attemptStatus: paymentAttempts.status,
        providerReference: paymentAttempts.providerReference,
        providerAccountId: paymentAttempts.providerAccountId,
        createdAt: paymentAttempts.createdAt,
        updatedAt: paymentAttempts.updatedAt,
      })
      .from(paymentAttempts)
      .innerJoin(
        paymentIntents,
        eq(paymentIntents.id, paymentAttempts.paymentIntentId),
      )
      .innerJoin(merchants, eq(merchants.id, paymentAttempts.merchantId))
      .where(
        inArray(paymentAttempts.status, [
          "created",
          "submitted",
          "pending",
          "unknown",
        ]),
      )
      .orderBy(desc(paymentAttempts.updatedAt))
      .limit(limit);
    return rows.map((row) => ({ ...row, amount: row.amount.toString() }));
  }

  listDeadLetters(limit = 50) {
    this.validateLimit(limit);
    return this.db
      .select({
        id: transactionalOutbox.id,
        aggregateType: transactionalOutbox.aggregateType,
        aggregateId: transactionalOutbox.aggregateId,
        eventType: transactionalOutbox.eventType,
        attempts: transactionalOutbox.attempts,
        createdAt: transactionalOutbox.createdAt,
      })
      .from(transactionalOutbox)
      .where(eq(transactionalOutbox.status, "dead"))
      .orderBy(desc(transactionalOutbox.createdAt))
      .limit(limit);
  }

  listDeadWebhookDeliveries(limit = 50) {
    this.validateLimit(limit);
    return this.db
      .select({
        id: webhookDeliveries.id,
        endpointId: webhookDeliveries.endpointId,
        eventId: webhookDeliveries.eventId,
        attempts: webhookDeliveries.attempts,
        lastStatusCode: webhookDeliveries.lastStatusCode,
        createdAt: webhookDeliveries.createdAt,
      })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.status, "dead"))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(limit);
  }

  listReconciliationBatches(limit = 50) {
    this.validateLimit(limit);
    return this.db
      .select()
      .from(reconciliationBatches)
      .orderBy(desc(reconciliationBatches.createdAt))
      .limit(limit);
  }

  async getReconciliationBatch(batchId: string) {
    const [batch] = await this.db
      .select()
      .from(reconciliationBatches)
      .where(eq(reconciliationBatches.id, batchId))
      .limit(1);
    if (!batch) throw new NotFoundException("Reconciliation batch not found");
    const items = await this.db
      .select()
      .from(reconciliationItems)
      .where(eq(reconciliationItems.batchId, batchId));
    const itemIds = items.map((item) => item.id);
    const reviews = itemIds.length
      ? await this.db
          .select()
          .from(reconciliationItemReviews)
          .where(inArray(reconciliationItemReviews.itemId, itemIds))
          .orderBy(desc(reconciliationItemReviews.createdAt))
      : [];
    return {
      ...batch,
      items: items.map((item) => ({
        ...item,
        reviews: reviews.filter((review) => review.itemId === item.id),
      })),
    };
  }

  async reviewReconciliationItem(
    operatorId: string,
    itemId: string,
    input: ReviewReconciliationItemDto,
  ) {
    const rationale = input.rationale.trim();
    if (rationale.length < 20)
      throw new BadRequestException(
        "Review rationale must contain at least 20 non-whitespace characters",
      );
    if (input.decision === "accept_match" && !input.evidenceRef?.trim())
      throw new BadRequestException(
        "Evidence reference is required to accept a match",
      );
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select({
          id: reconciliationItems.id,
          batchId: reconciliationItems.batchId,
        })
        .from(reconciliationItems)
        .where(eq(reconciliationItems.id, itemId))
        .limit(1);
      if (!item) throw new NotFoundException("Reconciliation item not found");
      const [review] = await tx
        .insert(reconciliationItemReviews)
        .values({
          itemId,
          operatorId,
          decision: input.decision,
          rationale,
          evidenceRef: input.evidenceRef?.trim() || null,
        })
        .returning();
      await tx.insert(auditLogs).values({
        actorType: "operator",
        actorId: operatorId,
        action: "reconciliation.item.reviewed",
        targetType: "reconciliation_item",
        targetId: itemId,
        metadata: {
          batchId: item.batchId,
          decision: input.decision,
          evidenceProvided: Boolean(input.evidenceRef?.trim()),
        },
      });
      return review;
    });
  }

  async listPaymentCaseNotes(attemptId: string) {
    const [attempt] = await this.db
      .select({ id: paymentAttempts.id })
      .from(paymentAttempts)
      .where(eq(paymentAttempts.id, attemptId))
      .limit(1);
    if (!attempt) throw new NotFoundException("Payment attempt not found");
    return this.db
      .select()
      .from(operatorCaseNotes)
      .where(eq(operatorCaseNotes.paymentAttemptId, attemptId))
      .orderBy(desc(operatorCaseNotes.createdAt));
  }

  async addPaymentCaseNote(
    operatorId: string,
    attemptId: string,
    input: CreateCaseNoteDto,
  ) {
    const noteText = input.note.trim();
    if (noteText.length < 20)
      throw new BadRequestException(
        "Case note must contain at least 20 non-whitespace characters",
      );
    return this.db.transaction(async (tx) => {
      const [attempt] = await tx
        .select({
          id: paymentAttempts.id,
          merchantId: paymentAttempts.merchantId,
        })
        .from(paymentAttempts)
        .where(eq(paymentAttempts.id, attemptId))
        .limit(1);
      if (!attempt) throw new NotFoundException("Payment attempt not found");
      const [note] = await tx
        .insert(operatorCaseNotes)
        .values({
          operatorId,
          merchantId: attempt.merchantId,
          paymentAttemptId: attempt.id,
          note: noteText,
          evidenceRef: input.evidenceRef?.trim() || null,
        })
        .returning();
      await tx.insert(auditLogs).values({
        merchantId: attempt.merchantId,
        actorType: "operator",
        actorId: operatorId,
        action: "payment_attempt.case_note_added",
        targetType: "payment_attempt",
        targetId: attemptId,
        metadata: { evidenceProvided: Boolean(input.evidenceRef?.trim()) },
      });
      return note;
    });
  }

  private validateLimit(limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new BadRequestException("Limit must be between 1 and 100");
  }
}
