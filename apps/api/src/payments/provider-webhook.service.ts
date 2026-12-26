import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DATABASE } from "../database/database.constants";
import * as schema from "../database/schema";
import {
  merchantProviderAccounts,
  paymentAttempts,
  paymentProviders,
  providerEvents,
} from "../database/schema";
import { ProviderRegistry } from "../providers/provider-registry.service";
import { PaymentCoreService } from "./payment-core.service";

@Injectable()
export class ProviderWebhookService {
  constructor(
    @Inject(DATABASE) private readonly db: NodePgDatabase<typeof schema>,
    private readonly registry: ProviderRegistry,
    private readonly payments: PaymentCoreService,
  ) {}

  async receive(
    providerAccountId: string,
    headers: Record<string, string>,
    rawBody: Buffer,
  ) {
    const [account] = await this.db
      .select({
        id: merchantProviderAccounts.id,
        providerCode: paymentProviders.code,
      })
      .from(merchantProviderAccounts)
      .innerJoin(
        paymentProviders,
        eq(paymentProviders.id, merchantProviderAccounts.providerId),
      )
      .where(
        and(
          eq(merchantProviderAccounts.id, providerAccountId),
          eq(merchantProviderAccounts.status, "active"),
          eq(paymentProviders.status, "active"),
        ),
      )
      .limit(1);
    if (!account)
      throw new NotFoundException("Active provider account not found");
    const adapter = this.registry.get(account.providerCode);
    if (!adapter?.verifyWebhook || !adapter.parseWebhook)
      throw new UnauthorizedException(
        "Provider webhook verification is not configured",
      );
    if (!(await adapter.verifyWebhook(headers, rawBody)))
      throw new UnauthorizedException("Invalid provider webhook signature");
    const event = await adapter.parseWebhook(headers, rawBody);
    if (!event.eventId || !event.eventType)
      throw new BadRequestException(
        "Provider webhook event is missing its identifier or type",
      );

    const [inserted] = await this.db
      .insert(providerEvents)
      .values({
        providerAccountId,
        eventId: event.eventId,
        eventType: event.eventType,
        payload: event.rawPayload,
      })
      .onConflictDoNothing()
      .returning({ id: providerEvents.id });
    let eventRecordId = inserted?.id;
    if (!inserted) {
      const [existingEvent] = await this.db
        .select()
        .from(providerEvents)
        .where(
          and(
            eq(providerEvents.providerAccountId, providerAccountId),
            eq(providerEvents.eventId, event.eventId),
          ),
        )
        .limit(1);
      if (existingEvent?.processedAt)
        return { accepted: true, duplicate: true };
      if (!existingEvent)
        throw new BadRequestException("Provider event could not be persisted");
      // A previous delivery may have persisted the event but failed before
      // applying it. Reuse that row so a verified retry can finish processing.
      eventRecordId = existingEvent.id;
    }

    const [attempt] = await this.db
      .select()
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.providerAccountId, providerAccountId),
          event.attemptId
            ? eq(paymentAttempts.id, event.attemptId)
            : eq(
                paymentAttempts.providerReference,
                event.providerReference ?? "",
              ),
        ),
      )
      .limit(1);
    if (!attempt)
      throw new NotFoundException(
        "Payment attempt for provider event was not found",
      );

    let status = event.status;
    let providerReference =
      event.providerReference ?? attempt.providerReference ?? undefined;
    if (
      (!status || status === "unknown") &&
      providerReference &&
      adapter.queryPayment
    ) {
      const queried = await adapter.queryPayment(providerReference);
      status = queried.status;
      providerReference = queried.providerReference ?? providerReference;
    }
    await this.payments.resolveAttempt(attempt.id, {
      status: status ?? "unknown",
      providerReference,
      failureCode: event.failureCode ?? "PROVIDER_EVENT_UNRESOLVED",
      failureMessage: event.failureMessage,
      responseSnapshot: {
        source: "verified_webhook",
        eventId: event.eventId,
        eventType: event.eventType,
        providerPayload: event.rawPayload,
      },
    });
    await this.db
      .update(providerEvents)
      .set({ processedAt: new Date() })
      .where(eq(providerEvents.id, eventRecordId!));
    return { accepted: true, duplicate: false };
  }
}
