import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  GoneException,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, desc, eq, inArray } from "drizzle-orm";
import { isPublicAddress } from "../common/public-address";
import { SqliteDevService } from "../database/sqlite-dev.service";
import {
  sqliteAuditLogs,
  sqliteDisputeEvidence,
  sqliteDisputes,
  sqliteJournalEntries,
  sqliteJournalLines,
  sqliteMerchantApiKeys,
  sqliteMerchantPayoutAccounts,
  sqliteMerchantProfiles,
  sqliteMerchants,
  sqliteOperatorCaseNotes,
  sqlitePaymentAttempts,
  sqlitePaymentIntents,
  sqlitePaymentLinks,
  sqlitePaymentProviders,
  sqliteProviderCallbackEvents,
  sqliteReconciliationBatches,
  sqliteReconciliationItems,
  sqliteRefunds,
  sqliteSettlementBatches,
  sqliteTransactionalOutbox,
  sqliteWebhookDeliveries,
  sqliteWebhookEndpoints,
} from "../database/sqlite-schema";
import { DevAuthService } from "./dev-auth.service";
import {
  computeTimestampedHmacHex,
  evaluateCallbackTransition,
  evaluateOpsHealthStatus,
  verifyTimestampedHmacSignature,
} from "./callback-security.logic";
import {
  evaluateDailyLimitUtilization,
  validateAdminLimitUpdate,
  validateAdminMerchantUpdate,
  validateMerchantProfileUpdate,
} from "./merchant-profile.logic";
import {
  evaluatePaymentLinkAvailability,
  slugifyLinkCode,
  validatePaymentLinkInput,
  validatePaymentLinkUpdate,
} from "./payment-links.logic";
import { validateWebhookEndpointInput } from "./webhook-endpoint.logic";

const ALLOWED_CURRENCIES = new Set(["YER", "USD", "SAR"]);
const ALLOWED_MODES = new Set(["direct_api", "redirect"]);
const ALLOWED_WEBHOOK_EVENTS = new Set([
  "payment.succeeded",
  "payment.failed",
  "payment.expired",
  "payment.refunded",
  "payment.dispute_opened",
  "payment.dispute_resolved",
]);
const ALLOWED_DISPUTE_REASONS = new Set([
  "unauthorized",
  "duplicate",
  "not_received",
  "not_as_described",
  "incorrect_amount",
  "other",
]);
const ALLOWED_EVIDENCE_TYPES = new Set([
  "transaction_receipt",
  "delivery_proof",
  "customer_communication",
  "service_record",
  "other",
]);
const ALLOWED_PAYOUT_RAILS = new Set([
  "kuraimi_bank",
  "cac_bank",
  "jawali_wallet",
  "flosak_wallet",
]);
const EPHEMERAL_QR_SECRET = randomBytes(32).toString("hex");
const EPHEMERAL_CALLBACK_KEY = randomBytes(32).toString("hex");

function getQrSigningSecret(): string {
  return process.env.YEMENPAY_QR_SECRET?.trim() || EPHEMERAL_QR_SECRET;
}

function getCallbackSigningSecret(): string {
  return (
    process.env.YEMENPAY_CALLBACK_SIM_SECRET?.trim() || EPHEMERAL_CALLBACK_KEY
  );
}

@Controller("dev")
export class DevPortalController {
  constructor(
    private readonly sqlite: SqliteDevService,
    private readonly auth: DevAuthService,
  ) {}

  private signQrToken(params: {
    intentId: string;
    amountMinor: number;
    currency: string;
    expUnix: number;
  }): { token: string; signature: string } {
    const payload = `${params.intentId}.${params.amountMinor}.${params.currency}.${params.expUnix}`;
    const signature = createHmac("sha256", getQrSigningSecret())
      .update(payload)
      .digest("base64url")
      .slice(0, 32);
    return { token: `${params.expUnix}.${signature}`, signature };
  }

  private verifyQrToken(params: {
    token: string | undefined;
    intentId: string;
    amountMinor: number;
    currency: string;
  }): { expUnix: number } {
    const raw = (params.token ?? "").trim();
    const parts = raw.split(".");
    if (parts.length !== 2) {
      throw new ForbiddenException("Invalid or missing checkout token");
    }
    const [expStr, providedSig] = parts;
    const expUnix = Number.parseInt(expStr ?? "", 10);
    if (!Number.isSafeInteger(expUnix) || expUnix <= 0 || !providedSig) {
      throw new ForbiddenException("Malformed checkout token");
    }

    const { signature: expectedSig } = this.signQrToken({
      intentId: params.intentId,
      amountMinor: params.amountMinor,
      currency: params.currency,
      expUnix,
    });
    const a = Buffer.from(providedSig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException("Invalid checkout token signature");
    }

    if (expUnix < Math.floor(Date.now() / 1000)) {
      throw new GoneException(
        "This QR code has expired. Ask the merchant to generate a fresh QR code.",
      );
    }
    return { expUnix };
  }

  private sanitizeOrigin(
    rawOrigin: string | undefined,
    hostHeader: string | undefined,
    protoHeader: string | undefined,
  ): string {
    const candidate = (rawOrigin ?? "").trim();
    if (candidate) {
      try {
        const u = new URL(candidate);
        if (
          (u.protocol === "http:" || u.protocol === "https:") &&
          !u.username &&
          !u.password
        ) {
          return u.origin;
        }
      } catch {
        // fall through to host header
      }
    }
    const safeProto = protoHeader === "https" ? "https" : "http";
    const safeHost = (hostHeader ?? "localhost:3000")
      .split(",")[0]
      .trim()
      .replace(/[^a-zA-Z0-9.:-]/g, "");
    return `${safeProto}://${safeHost || "localhost:3000"}`;
  }

  private async logAudit(
    actor: string,
    action: string,
    entityType: string,
    entityId: string,
    reason: string,
  ): Promise<void> {
    await this.sqlite.db.insert(sqliteAuditLogs).values({
      id: `aud_${randomUUID().slice(0, 8)}`,
      actor,
      action,
      entityType,
      entityId,
      reason,
      createdAt: new Date().toISOString(),
    });
  }

  private async postBalancedMemoEntry(params: {
    merchantId: string;
    paymentIntentId: string;
    paymentAttemptId: string;
    providerCode: string;
    amountMinor: number;
    currency: string;
    memo: string;
  }): Promise<void> {
    const existing = await this.sqlite.db
      .select({ id: sqliteJournalEntries.id })
      .from(sqliteJournalEntries)
      .where(
        and(
          eq(sqliteJournalEntries.paymentAttemptId, params.paymentAttemptId),
          eq(sqliteJournalEntries.referenceType, "payment_settlement_memo"),
        ),
      )
      .limit(1);
    if (existing.length > 0) return;

    const now = new Date().toISOString();
    const jeId = `je_${randomUUID().slice(0, 8)}`;
    await this.sqlite.db.insert(sqliteJournalEntries).values({
      id: jeId,
      merchantId: params.merchantId,
      paymentIntentId: params.paymentIntentId,
      paymentAttemptId: params.paymentAttemptId,
      referenceType: "payment_settlement_memo",
      currency: params.currency,
      memo: params.memo,
      createdAt: now,
    });
    await this.sqlite.db.insert(sqliteJournalLines).values([
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `1100:${params.providerCode}`,
        accountLabel: "Provider Receivable (Memo)",
        direction: "debit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `2100:${params.merchantId}`,
        accountLabel: "Merchant Clearing Payable (Memo)",
        direction: "credit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
    ]);
  }

  private async postReversingMemoEntry(params: {
    merchantId: string;
    paymentIntentId: string;
    paymentAttemptId: string;
    providerCode: string;
    refundId: string;
    amountMinor: number;
    currency: string;
    memo: string;
  }): Promise<void> {
    const jeId = `je_rf_${params.refundId}`;
    const existing = await this.sqlite.db
      .select({ id: sqliteJournalEntries.id })
      .from(sqliteJournalEntries)
      .where(eq(sqliteJournalEntries.id, jeId))
      .limit(1);
    if (existing.length > 0) return;

    const now = new Date().toISOString();
    await this.sqlite.db.insert(sqliteJournalEntries).values({
      id: jeId,
      merchantId: params.merchantId,
      paymentIntentId: params.paymentIntentId,
      paymentAttemptId: params.paymentAttemptId,
      referenceType: "payment_refund_memo",
      currency: params.currency,
      memo: params.memo,
      createdAt: now,
    });
    await this.sqlite.db.insert(sqliteJournalLines).values([
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `2100:${params.merchantId}`,
        accountLabel: "Merchant Clearing Payable (Memo)",
        direction: "debit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `1100:${params.providerCode}`,
        accountLabel: "Provider Receivable (Memo)",
        direction: "credit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
    ]);
  }

  private async postSettlementMemoEntry(params: {
    merchantId: string;
    settlementId: string;
    amountMinor: number;
    currency: string;
    memo: string;
  }): Promise<void> {
    const jeId = `je_stl_${params.settlementId}`;
    const existing = await this.sqlite.db
      .select({ id: sqliteJournalEntries.id })
      .from(sqliteJournalEntries)
      .where(eq(sqliteJournalEntries.id, jeId))
      .limit(1);
    if (existing.length > 0) return;

    const now = new Date().toISOString();
    await this.sqlite.db.insert(sqliteJournalEntries).values({
      id: jeId,
      merchantId: params.merchantId,
      paymentIntentId: null,
      paymentAttemptId: null,
      referenceType: "merchant_settlement_memo",
      currency: params.currency,
      memo: params.memo,
      createdAt: now,
    });
    await this.sqlite.db.insert(sqliteJournalLines).values([
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `2100:${params.merchantId}`,
        accountLabel: "Merchant Clearing Payable (Memo)",
        direction: "debit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: "1010:bank_clearing",
        accountLabel: "Settlement Bank Clearing (Memo)",
        direction: "credit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
    ]);
  }

  private async postChargebackMemoEntry(params: {
    merchantId: string;
    paymentIntentId: string;
    paymentAttemptId: string;
    providerCode: string;
    disputeId: string;
    amountMinor: number;
    currency: string;
    memo: string;
  }): Promise<void> {
    const jeId = `je_cb_${params.disputeId}`;
    const existing = await this.sqlite.db
      .select({ id: sqliteJournalEntries.id })
      .from(sqliteJournalEntries)
      .where(eq(sqliteJournalEntries.id, jeId))
      .limit(1);
    if (existing.length > 0) return;

    const now = new Date().toISOString();
    await this.sqlite.db.insert(sqliteJournalEntries).values({
      id: jeId,
      merchantId: params.merchantId,
      paymentIntentId: params.paymentIntentId,
      paymentAttemptId: params.paymentAttemptId,
      referenceType: "payment_chargeback_memo",
      currency: params.currency,
      memo: params.memo,
      createdAt: now,
    });
    await this.sqlite.db.insert(sqliteJournalLines).values([
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `2100:${params.merchantId}`,
        accountLabel: "Merchant Clearing Payable (Memo)",
        direction: "debit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
      {
        id: `jl_${randomUUID().slice(0, 8)}`,
        journalEntryId: jeId,
        accountCode: `1100:${params.providerCode}`,
        accountLabel: "Provider Receivable (Memo)",
        direction: "credit",
        amountMinor: params.amountMinor,
        currency: params.currency,
      },
    ]);
  }

  private async computeMerchantBalances(merchantId?: string) {
    const [intents, refunds, disputes, batches] = await Promise.all([
      merchantId
        ? this.sqlite.db
            .select()
            .from(sqlitePaymentIntents)
            .where(eq(sqlitePaymentIntents.merchantId, merchantId))
        : this.sqlite.db.select().from(sqlitePaymentIntents),
      merchantId
        ? this.sqlite.db
            .select()
            .from(sqliteRefunds)
            .where(eq(sqliteRefunds.merchantId, merchantId))
        : this.sqlite.db.select().from(sqliteRefunds),
      merchantId
        ? this.sqlite.db
            .select()
            .from(sqliteDisputes)
            .where(eq(sqliteDisputes.merchantId, merchantId))
        : this.sqlite.db.select().from(sqliteDisputes),
      merchantId
        ? this.sqlite.db
            .select()
            .from(sqliteSettlementBatches)
            .where(eq(sqliteSettlementBatches.merchantId, merchantId))
        : this.sqlite.db.select().from(sqliteSettlementBatches),
    ]);

    const buckets = new Map<
      string,
      {
        merchantId: string;
        currency: string;
        grossSucceededMinor: number;
        succeededPaymentCount: number;
        refundedMinor: number;
        reservedRefundMinor: number;
        unknownRefundCount: number;
        disputedHoldMinor: number;
        chargebackLossMinor: number;
        openDisputeCount: number;
        batchedMinor: number;
        settledMinor: number;
        availableMinor: number;
      }
    >();

    const ensure = (mId: string, currency: string) => {
      const key = `${mId}::${currency}`;
      let slot = buckets.get(key);
      if (!slot) {
        slot = {
          merchantId: mId,
          currency,
          grossSucceededMinor: 0,
          succeededPaymentCount: 0,
          refundedMinor: 0,
          reservedRefundMinor: 0,
          unknownRefundCount: 0,
          disputedHoldMinor: 0,
          chargebackLossMinor: 0,
          openDisputeCount: 0,
          batchedMinor: 0,
          settledMinor: 0,
          availableMinor: 0,
        };
        buckets.set(key, slot);
      }
      return slot;
    };

    for (const pi of intents) {
      if (pi.status === "succeeded") {
        const s = ensure(pi.merchantId, pi.currency);
        s.grossSucceededMinor += pi.amountMinor;
        s.succeededPaymentCount += 1;
      }
    }
    for (const rf of refunds) {
      const s = ensure(rf.merchantId, rf.currency);
      if (rf.status === "succeeded") {
        s.refundedMinor += rf.amountMinor;
        s.reservedRefundMinor += rf.amountMinor;
      } else if (rf.status === "unknown" || rf.status === "pending") {
        s.reservedRefundMinor += rf.amountMinor;
        s.unknownRefundCount += 1;
      }
    }
    for (const d of disputes) {
      const s = ensure(d.merchantId, d.currency);
      if (d.status === "open" || d.status === "evidence_submitted") {
        s.disputedHoldMinor += d.amountMinor;
        s.openDisputeCount += 1;
      } else if (d.status === "lost") {
        s.chargebackLossMinor += d.amountMinor;
      }
    }
    for (const b of batches) {
      const s = ensure(b.merchantId, b.currency);
      if (b.status === "pending" || b.status === "held") {
        s.batchedMinor += b.netAmountMinor;
      } else if (b.status === "settled") {
        s.settledMinor += b.netAmountMinor;
      }
    }

    for (const s of buckets.values()) {
      s.availableMinor =
        s.grossSucceededMinor -
        s.reservedRefundMinor -
        s.disputedHoldMinor -
        s.chargebackLossMinor -
        s.batchedMinor -
        s.settledMinor;
    }

    return [...buckets.values()];
  }

  private async enqueueMerchantWebhooks(
    merchantId: string,
    eventType: string,
  ): Promise<void> {
    const endpoints = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(
        and(
          eq(sqliteWebhookEndpoints.merchantId, merchantId),
          eq(sqliteWebhookEndpoints.status, "active"),
        ),
      );

    const now = new Date().toISOString();
    for (const ep of endpoints) {
      let subscribed: string[] = [];
      try {
        subscribed = JSON.parse(ep.eventTypesJson) as string[];
      } catch {
        subscribed = [];
      }
      if (!subscribed.includes(eventType)) continue;
      const deliveryId = `wh_del_${randomUUID().slice(0, 8)}`;
      await this.sqlite.db.insert(sqliteWebhookDeliveries).values({
        id: deliveryId,
        endpointId: ep.id,
        eventType,
        status: "delivered",
        responseCode: 200,
        attempts: 1,
        createdAt: now,
      });
      await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
        id: `obx_${randomUUID().slice(0, 8)}`,
        eventType: "merchant.webhook.dispatch",
        aggregateType: "webhook_delivery",
        aggregateId: deliveryId,
        status: "completed",
        attempts: 1,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  // ---------------- CLIENT / MERCHANT PORTAL ----------------

  @Get("merchants")
  async listMerchants() {
    const rows = await this.sqlite.db
      .select({
        id: sqliteMerchants.id,
        name: sqliteMerchants.name,
        businessType: sqliteMerchants.businessType,
        city: sqliteMerchants.city,
        status: sqliteMerchants.status,
      })
      .from(sqliteMerchants)
      .orderBy(sqliteMerchants.name);
    return { merchants: rows };
  }

  private async getOrCreateMerchantProfile(merchantId: string) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteMerchantProfiles)
      .where(eq(sqliteMerchantProfiles.merchantId, merchantId))
      .limit(1);
    if (existing) return existing;

    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }

    const now = new Date().toISOString();
    const record = {
      merchantId: merchant.id,
      supportEmail: `support@${merchant.id.replace(/[^a-z0-9]/gi, "")}.example`,
      supportPhone: "+967 1 200 000",
      websiteUrl: null,
      defaultCurrency: "YER",
      receiptFooter: `${merchant.name} · Sandbox Receipt`,
      kycTier: "sandbox_tier_1",
      dailyLimitMinor: 10_000_000,
      updatedAt: now,
    };
    await this.sqlite.db.insert(sqliteMerchantProfiles).values(record);
    return record;
  }

  @Get("merchant-profile")
  async getMerchantProfile(@Query("merchantId") merchantIdParam?: string) {
    const merchantId = (merchantIdParam ?? "").trim();
    if (!merchantId) {
      throw new BadRequestException("merchantId is required");
    }
    const profile = await this.getOrCreateMerchantProfile(merchantId);
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const intents = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.merchantId, merchantId));
    const todayVolumeMinor = intents
      .filter(
        (i) =>
          i.status === "succeeded" &&
          i.currency === profile.defaultCurrency &&
          i.createdAt.startsWith(todayPrefix),
      )
      .reduce((acc, i) => acc + i.amountMinor, 0);

    return {
      profile,
      utilization: evaluateDailyLimitUtilization({
        todayVolumeMinor,
        dailyLimitMinor: profile.dailyLimitMinor,
      }),
    };
  }

  @Patch("merchant-profile")
  async updateMerchantProfile(
    @Body()
    body: {
      merchantId?: string;
      supportEmail?: string;
      supportPhone?: string;
      websiteUrl?: string | null;
      defaultCurrency?: string;
      receiptFooter?: string | null;
    },
  ) {
    const merchantId = (body.merchantId ?? "").trim();
    if (!merchantId) {
      throw new BadRequestException("merchantId is required");
    }
    await this.getOrCreateMerchantProfile(merchantId);

    const validated = validateMerchantProfileUpdate(body);
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchantProfiles)
      .set({
        supportEmail: validated.value.supportEmail,
        supportPhone: validated.value.supportPhone,
        websiteUrl: validated.value.websiteUrl,
        defaultCurrency: validated.value.defaultCurrency,
        receiptFooter: validated.value.receiptFooter,
        updatedAt: now,
      })
      .where(eq(sqliteMerchantProfiles.merchantId, merchantId));

    await this.logAudit(
      `merchant:${merchantId}`,
      "merchant.profile_updated",
      "merchant_profile",
      merchantId,
      `Updated contact and currency (${validated.value.defaultCurrency}) settings`,
    );

    return this.getMerchantProfile(merchantId);
  }

  @Get("providers")
  async listProviders() {
    const rows = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .orderBy(sqlitePaymentProviders.priority);
    return { providers: rows };
  }

  @Get("routing/preview")
  async previewRouting(
    @Query("currency") currencyParam?: string,
    @Query("interactionMode") modeParam?: string,
    @Query("requestedProviderCode") requestedParam?: string,
  ) {
    const currency = (currencyParam ?? "YER").trim().toUpperCase();
    const interactionMode = (modeParam ?? "direct_api").trim();
    const requestedProviderCode = (requestedParam ?? "").trim();

    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new BadRequestException("Unsupported currency");
    }
    if (!ALLOWED_MODES.has(interactionMode)) {
      throw new BadRequestException("Unsupported interactionMode");
    }

    const providers = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .orderBy(sqlitePaymentProviders.priority);

    const evaluated = providers.map((p) => {
      const reasons: string[] = [];
      if (p.status !== "active") {
        reasons.push(`provider_status:${p.status}`);
      }
      if (interactionMode === "direct_api" && !p.supportsDirectApi) {
        reasons.push("mode_unsupported:direct_api");
      }
      if (interactionMode === "redirect" && !p.supportsRedirect) {
        reasons.push("mode_unsupported:redirect");
      }
      return {
        code: p.code,
        displayName: p.displayName,
        priority: p.priority,
        status: p.status,
        eligible: reasons.length === 0,
        exclusionReasons: reasons,
      };
    });

    const selected = requestedProviderCode
      ? (evaluated.find((p) => p.code === requestedProviderCode) ?? null)
      : (evaluated.find((p) => p.eligible) ?? null);

    const blockedReason = requestedProviderCode
      ? !selected
        ? `Provider '${requestedProviderCode}' does not exist`
        : !selected.eligible
          ? `Provider '${requestedProviderCode}' is blocked (${selected.exclusionReasons.join(", ")}) and silent fallback is disabled.`
          : null
      : !selected
        ? "No eligible active provider matches this mode."
        : null;

    return {
      currency,
      interactionMode,
      requestedProviderCode: requestedProviderCode || null,
      fallbackAllowed: false,
      selectedProvider: selected && selected.eligible ? selected : null,
      blockedReason,
      candidates: evaluated,
    };
  }

  @Get("overview")
  async getClientOverview(@Query("merchantId") merchantId?: string) {
    const allMerchants = await this.sqlite.db.select().from(sqliteMerchants);
    const activeMerchant = merchantId
      ? allMerchants.find((m) => m.id === merchantId)
      : allMerchants[0];

    const intents = activeMerchant
      ? await this.sqlite.db
          .select()
          .from(sqlitePaymentIntents)
          .where(eq(sqlitePaymentIntents.merchantId, activeMerchant.id))
          .orderBy(desc(sqlitePaymentIntents.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqlitePaymentIntents)
          .orderBy(desc(sqlitePaymentIntents.createdAt));

    const attempts = await this.sqlite.db.select().from(sqlitePaymentAttempts);
    const attemptByIntent = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) {
      const existing = attemptByIntent.get(a.paymentIntentId);
      if (!existing || a.attemptNumber >= existing.attemptNumber) {
        attemptByIntent.set(a.paymentIntentId, a);
      }
    }

    const volumeByCurrency: Record<string, number> = {};
    let succeededCount = 0;
    let unresolvedCount = 0;
    let failedCount = 0;
    const dailyMap = new Map<
      string,
      { day: string; succeededMinor: number; count: number }
    >();

    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86_400_000)
        .toISOString()
        .slice(5, 10);
      dailyMap.set(d, { day: d, succeededMinor: 0, count: 0 });
    }

    for (const pi of intents) {
      const dayKey = pi.createdAt.slice(5, 10);
      const bucket = dailyMap.get(dayKey);
      if (bucket) {
        bucket.count += 1;
        if (pi.status === "succeeded" && pi.currency === "YER") {
          bucket.succeededMinor += pi.amountMinor;
        }
      }
      if (pi.status === "succeeded") {
        succeededCount += 1;
        volumeByCurrency[pi.currency] =
          (volumeByCurrency[pi.currency] ?? 0) + pi.amountMinor;
      } else if (
        ["created", "submitted", "pending", "unknown"].includes(pi.status)
      ) {
        unresolvedCount += 1;
      } else if (pi.status === "failed") {
        failedCount += 1;
      }
    }

    return {
      environment: "local_sqlite_sandbox",
      merchant: activeMerchant ?? null,
      metrics: {
        totalIntents: intents.length,
        succeededCount,
        unresolvedCount,
        failedCount,
        volumeByCurrency,
      },
      volumeSeries: [...dailyMap.values()],
      recentPayments: intents.slice(0, 6).map((pi) => {
        const latest = attemptByIntent.get(pi.id);
        return {
          ...pi,
          providerCode: latest?.providerCode ?? pi.requestedProviderCode,
          providerReference: latest?.providerReference ?? null,
          attemptId: latest?.id ?? null,
        };
      }),
    };
  }

  @Get("payments")
  async listPayments(
    @Query("merchantId") merchantId?: string,
    @Query("status") status?: string,
    @Query("search") search?: string,
  ) {
    const intents = merchantId
      ? await this.sqlite.db
          .select()
          .from(sqlitePaymentIntents)
          .where(eq(sqlitePaymentIntents.merchantId, merchantId))
          .orderBy(desc(sqlitePaymentIntents.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqlitePaymentIntents)
          .orderBy(desc(sqlitePaymentIntents.createdAt));

    const attempts = await this.sqlite.db.select().from(sqlitePaymentAttempts);
    const attemptByIntent = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) {
      const existing = attemptByIntent.get(a.paymentIntentId);
      if (!existing || a.attemptNumber >= existing.attemptNumber) {
        attemptByIntent.set(a.paymentIntentId, a);
      }
    }

    const q = (search ?? "").trim().toLowerCase();
    const filtered = intents
      .map((pi) => {
        const latest = attemptByIntent.get(pi.id);
        return {
          ...pi,
          providerCode: latest?.providerCode ?? pi.requestedProviderCode,
          providerReference: latest?.providerReference ?? null,
          attemptId: latest?.id ?? null,
        };
      })
      .filter((item) => {
        if (status && status !== "all" && item.status !== status) return false;
        if (!q) return true;
        return (
          item.id.toLowerCase().includes(q) ||
          (item.description ?? "").toLowerCase().includes(q) ||
          (item.providerReference ?? "").toLowerCase().includes(q) ||
          (item.customerRef ?? "").toLowerCase().includes(q) ||
          (item.providerCode ?? "").toLowerCase().includes(q)
        );
      });

    return { payments: filtered };
  }

  @Post("payments")
  @HttpCode(201)
  async createPayment(
    @Headers("idempotency-key") idempotencyHeader: string | undefined,
    @Body()
    body: {
      merchantId?: string;
      amountMinor?: number | string;
      currency?: string;
      description?: string;
      customerRef?: string;
      interactionMode?: string;
      providerCode?: string;
      simulateOutcome?: string;
      idempotencyKey?: string;
    },
  ) {
    const idempotencyKey = (
      idempotencyHeader ||
      body.idempotencyKey ||
      `idem_${randomUUID().slice(0, 12)}`
    ).trim();

    if (idempotencyKey.length < 4 || idempotencyKey.length > 120) {
      throw new BadRequestException("Invalid idempotency key");
    }

    const existing = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.idempotencyKey, idempotencyKey))
      .limit(1);
    if (existing[0]) {
      return { payment: existing[0], replayed: true };
    }

    const parsedAmount = Number(body.amountMinor);
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      throw new BadRequestException(
        "amountMinor must be a positive integer (minor units, never float)",
      );
    }

    const currency = (body.currency ?? "YER").trim().toUpperCase();
    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new BadRequestException("Unsupported currency");
    }

    const interactionMode = (body.interactionMode ?? "direct_api").trim();
    if (!ALLOWED_MODES.has(interactionMode)) {
      throw new BadRequestException("Unsupported interactionMode");
    }

    const merchantId = (body.merchantId ?? "mrc_sanaa_trade").trim();
    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new BadRequestException("Merchant not found");
    }
    if (merchant.status === "suspended") {
      throw new BadRequestException(
        "Merchant is suspended and cannot create payments",
      );
    }

    const requestedCode = (body.providerCode ?? "kuraimi_sandbox").trim();
    const [provider] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, requestedCode))
      .limit(1);
    if (!provider || provider.status !== "active") {
      throw new BadRequestException(
        "Requested provider is inactive or unavailable; fallback is disabled",
      );
    }

    const allowedOutcomes = new Set([
      "succeeded",
      "pending",
      "unknown",
      "failed",
    ]);
    const outcome = allowedOutcomes.has(body.simulateOutcome ?? "")
      ? (body.simulateOutcome as string)
      : "succeeded";

    const now = new Date().toISOString();
    const intentId = `pi_${randomUUID().slice(0, 8)}`;
    const attemptId = `pa_${randomUUID().slice(0, 8)}`;
    const providerRef = `${provider.code.slice(0, 3).toUpperCase()}-SBX-${randomBytes(3).toString("hex").toUpperCase()}`;

    await this.sqlite.db.insert(sqlitePaymentIntents).values({
      id: intentId,
      merchantId: merchant.id,
      idempotencyKey,
      amountMinor: parsedAmount,
      currency,
      status: outcome,
      description: (body.description ?? "Sandbox payment intent")
        .trim()
        .slice(0, 240),
      interactionMode,
      requestedProviderCode: provider.code,
      customerRef: (body.customerRef ?? "").trim().slice(0, 80) || null,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db.insert(sqlitePaymentAttempts).values({
      id: attemptId,
      paymentIntentId: intentId,
      merchantId: merchant.id,
      providerCode: provider.code,
      attemptNumber: 1,
      status: outcome,
      providerReference: providerRef,
      failureCode:
        outcome === "unknown"
          ? "PROVIDER_RESULT_UNKNOWN"
          : outcome === "failed"
            ? "PROVIDER_DECLINED"
            : null,
      failureMessage:
        outcome === "unknown"
          ? "Simulated timeout; hold attempt for reconciliation before retrying"
          : outcome === "failed"
            ? "Simulated provider decline"
            : null,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `obx_${randomUUID().slice(0, 8)}`,
      eventType: "payment.attempt.requested",
      aggregateType: "payment_attempt",
      aggregateId: attemptId,
      status:
        outcome === "unknown" || outcome === "pending"
          ? "pending"
          : "completed",
      attempts: 1,
      lastError:
        outcome === "unknown" ? "Awaiting reconciliation confirmation" : null,
      createdAt: now,
      updatedAt: now,
    });

    if (outcome === "succeeded") {
      await this.postBalancedMemoEntry({
        merchantId: merchant.id,
        paymentIntentId: intentId,
        paymentAttemptId: attemptId,
        providerCode: provider.code,
        amountMinor: parsedAmount,
        currency,
        memo: `Balanced memorandum posting for ${intentId} (${provider.code}, sandbox)`,
      });
      await this.enqueueMerchantWebhooks(merchant.id, "payment.succeeded");
    } else if (outcome === "failed") {
      await this.enqueueMerchantWebhooks(merchant.id, "payment.failed");
    }

    const [created] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, intentId))
      .limit(1);

    return {
      payment: created,
      attemptId,
      providerReference: providerRef,
      replayed: false,
      simulated: true,
    };
  }

  @Get("payments/:id")
  async getPaymentDetail(@Param("id") id: string) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    const attempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.paymentIntentId, id))
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber));

    const entries = await this.sqlite.db
      .select()
      .from(sqliteJournalEntries)
      .where(eq(sqliteJournalEntries.paymentIntentId, id));

    const entryIds = entries.map((e) => e.id);
    const lines = entryIds.length
      ? await this.sqlite.db
          .select()
          .from(sqliteJournalLines)
          .where(inArray(sqliteJournalLines.journalEntryId, entryIds))
      : [];

    const [merchant] = await this.sqlite.db
      .select({ id: sqliteMerchants.id, name: sqliteMerchants.name })
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, intent.merchantId))
      .limit(1);

    const [refunds, disputes] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteRefunds)
        .where(eq(sqliteRefunds.paymentIntentId, id))
        .orderBy(desc(sqliteRefunds.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteDisputes)
        .where(eq(sqliteDisputes.paymentIntentId, id))
        .orderBy(desc(sqliteDisputes.createdAt)),
    ]);

    const disputeIds = disputes.map((d) => d.id);
    const evidenceRows = disputeIds.length
      ? await this.sqlite.db
          .select()
          .from(sqliteDisputeEvidence)
          .where(inArray(sqliteDisputeEvidence.disputeId, disputeIds))
          .orderBy(desc(sqliteDisputeEvidence.createdAt))
      : [];

    const refundedMinor = refunds
      .filter((r) => r.status === "succeeded")
      .reduce((acc, r) => acc + r.amountMinor, 0);
    const reservedRefundMinor = refunds
      .filter((r) => ["succeeded", "unknown", "pending"].includes(r.status))
      .reduce((acc, r) => acc + r.amountMinor, 0);
    const openDisputeMinor = disputes
      .filter((d) => d.status === "open" || d.status === "evidence_submitted")
      .reduce((acc, d) => acc + d.amountMinor, 0);
    const chargebackLossMinor = disputes
      .filter((d) => d.status === "lost")
      .reduce((acc, d) => acc + d.amountMinor, 0);
    const openDisputeCount = disputes.filter(
      (d) => d.status === "open" || d.status === "evidence_submitted",
    ).length;
    const refundableMinor =
      intent.status === "succeeded"
        ? Math.max(
            0,
            intent.amountMinor -
              reservedRefundMinor -
              openDisputeMinor -
              chargebackLossMinor,
          )
        : 0;

    return {
      payment: intent,
      merchant: merchant ?? null,
      attempts,
      refunds,
      refundSummary: {
        refundedMinor,
        reservedRefundMinor,
        refundableMinor,
      },
      disputes: disputes.map((d) => ({
        ...d,
        evidence: evidenceRows.filter((ev) => ev.disputeId === d.id),
      })),
      disputeSummary: {
        openDisputeMinor,
        chargebackLossMinor,
        openDisputeCount,
      },
      journalEntries: entries.map((entry) => ({
        ...entry,
        lines: lines.filter((line) => line.journalEntryId === entry.id),
      })),
    };
  }

  @Post("payments/:id/cancel")
  async cancelPayment(@Param("id") id: string) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }
    if (["succeeded", "cancelled", "unknown"].includes(intent.status)) {
      throw new BadRequestException(
        `Cannot cancel intent in status '${intent.status}'. Unknown payments must be reconciled first.`,
      );
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentIntents)
      .set({ status: "cancelled", updatedAt: now })
      .where(eq(sqlitePaymentIntents.id, id));
    await this.sqlite.db
      .update(sqlitePaymentAttempts)
      .set({ status: "cancelled", updatedAt: now })
      .where(
        and(
          eq(sqlitePaymentAttempts.paymentIntentId, id),
          eq(sqlitePaymentAttempts.status, "pending"),
        ),
      );
    return { id, status: "cancelled" };
  }

  @Post("payments/:id/retry")
  async retryFailedPayment(
    @Param("id") id: string,
    @Body() body: { simulateOutcome?: string },
  ) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    const attempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.paymentIntentId, id))
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber));

    const unresolved = attempts.find((a) =>
      ["created", "submitted", "pending", "unknown"].includes(a.status),
    );
    if (unresolved) {
      throw new ConflictException(
        `Cannot retry while attempt '${unresolved.id}' is unresolved (${unresolved.status}). Reconcile it first.`,
      );
    }
    if (intent.status !== "failed") {
      throw new BadRequestException(
        `Only definitely failed intents can be retried (current status: '${intent.status}').`,
      );
    }

    const providerCode =
      intent.requestedProviderCode ?? attempts[0]?.providerCode;
    if (!providerCode) {
      throw new BadRequestException("No requested provider recorded on intent");
    }
    const [provider] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, providerCode))
      .limit(1);
    if (!provider || provider.status !== "active") {
      throw new BadRequestException(
        "Requested provider is currently inactive; automatic fallback is disabled",
      );
    }

    const allowedOutcomes = new Set([
      "succeeded",
      "pending",
      "unknown",
      "failed",
    ]);
    const outcome = allowedOutcomes.has(body.simulateOutcome ?? "")
      ? (body.simulateOutcome as string)
      : "succeeded";

    const nextAttemptNumber = (attempts[0]?.attemptNumber ?? 0) + 1;
    const now = new Date().toISOString();
    const attemptId = `pa_${randomUUID().slice(0, 8)}`;
    const providerRef = `${provider.code.slice(0, 3).toUpperCase()}-SBX-${randomBytes(3).toString("hex").toUpperCase()}`;

    await this.sqlite.db.insert(sqlitePaymentAttempts).values({
      id: attemptId,
      paymentIntentId: intent.id,
      merchantId: intent.merchantId,
      providerCode: provider.code,
      attemptNumber: nextAttemptNumber,
      status: outcome,
      providerReference: providerRef,
      failureCode:
        outcome === "unknown"
          ? "PROVIDER_RESULT_UNKNOWN"
          : outcome === "failed"
            ? "PROVIDER_DECLINED"
            : null,
      failureMessage:
        outcome === "unknown"
          ? "Simulated timeout on retry; hold attempt for reconciliation"
          : outcome === "failed"
            ? "Simulated provider decline on retry"
            : null,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db
      .update(sqlitePaymentIntents)
      .set({ status: outcome, updatedAt: now })
      .where(eq(sqlitePaymentIntents.id, intent.id));

    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `obx_${randomUUID().slice(0, 8)}`,
      eventType: "payment.attempt.requested",
      aggregateType: "payment_attempt",
      aggregateId: attemptId,
      status:
        outcome === "unknown" || outcome === "pending"
          ? "pending"
          : "completed",
      attempts: 1,
      lastError:
        outcome === "unknown" ? "Awaiting reconciliation confirmation" : null,
      createdAt: now,
      updatedAt: now,
    });

    if (outcome === "succeeded") {
      await this.postBalancedMemoEntry({
        merchantId: intent.merchantId,
        paymentIntentId: intent.id,
        paymentAttemptId: attemptId,
        providerCode: provider.code,
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        memo: `Balanced memorandum posting for retried ${intent.id} (attempt #${nextAttemptNumber})`,
      });
      await this.enqueueMerchantWebhooks(
        intent.merchantId,
        "payment.succeeded",
      );
    } else if (outcome === "failed") {
      await this.enqueueMerchantWebhooks(intent.merchantId, "payment.failed");
    }

    return {
      intentId: intent.id,
      attemptId,
      attemptNumber: nextAttemptNumber,
      providerCode: provider.code,
      providerReference: providerRef,
      status: outcome,
    };
  }

  @Get("payments/:id/qr")
  async getPaymentQr(
    @Param("id") id: string,
    @Query("origin") originQuery: string | undefined,
    @Query("ttl") ttlQuery: string | undefined,
    @Headers("x-forwarded-host") forwardedHost: string | undefined,
    @Headers("host") host: string | undefined,
    @Headers("x-forwarded-proto") forwardedProto: string | undefined,
  ) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    const [merchant] = await this.sqlite.db
      .select({
        id: sqliteMerchants.id,
        name: sqliteMerchants.name,
        city: sqliteMerchants.city,
        status: sqliteMerchants.status,
      })
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, intent.merchantId))
      .limit(1);

    const attempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.paymentIntentId, id))
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber));
    const latestAttempt = attempts[0] ?? null;

    const providerCode =
      latestAttempt?.providerCode ??
      intent.requestedProviderCode ??
      "kuraimi_sandbox";
    const [provider] = await this.sqlite.db
      .select({
        code: sqlitePaymentProviders.code,
        displayName: sqlitePaymentProviders.displayName,
        status: sqlitePaymentProviders.status,
      })
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, providerCode))
      .limit(1);

    const parsedTtl = Number.parseInt(ttlQuery ?? "900", 10);
    const expiresInSeconds = Number.isFinite(parsedTtl)
      ? Math.min(Math.max(parsedTtl, 60), 3600)
      : 900;
    const expUnix = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const expiresAt = new Date(expUnix * 1000).toISOString();

    let payable = false;
    let blockedReason: string | null = null;
    if (merchant?.status === "suspended") {
      blockedReason = "Merchant is suspended and cannot accept QR payments.";
    } else if (intent.status === "unknown") {
      blockedReason =
        "Previous payment attempt outcome is unknown. Do not request another scan until reconciled in Super Admin.";
    } else if (intent.status === "cancelled") {
      blockedReason = "Payment intent is cancelled.";
    } else if (intent.status === "failed") {
      blockedReason =
        "Payment intent failed. Create a safe retry attempt before presenting a new QR code.";
    } else if (intent.status === "succeeded") {
      blockedReason = "Payment intent has already been paid.";
    } else if (provider && provider.status !== "active") {
      blockedReason =
        "Requested provider is currently inactive. Automatic fallback is disabled.";
    } else {
      payable = true;
    }

    const { token, signature } = this.signQrToken({
      intentId: intent.id,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      expUnix,
    });
    const baseOrigin = this.sanitizeOrigin(
      originQuery,
      forwardedHost || host,
      forwardedProto,
    );
    const checkoutUrl = `${baseOrigin}/pay/${encodeURIComponent(intent.id)}?t=${encodeURIComponent(token)}`;
    const qrPayload = `yemenpay://pay?intent=${encodeURIComponent(intent.id)}&amount=${intent.amountMinor}&currency=${encodeURIComponent(intent.currency)}&provider=${encodeURIComponent(providerCode)}&exp=${expUnix}&sig=${encodeURIComponent(signature)}`;

    return {
      intentId: intent.id,
      merchantName: merchant?.name ?? intent.merchantId,
      merchantCity: merchant?.city ?? "",
      description: intent.description ?? null,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: intent.status,
      providerCode,
      providerDisplayName: provider?.displayName ?? providerCode,
      providerReference: latestAttempt?.providerReference ?? null,
      expiresAt,
      expiresInSeconds,
      checkoutUrl,
      qrPayload,
      payable,
      blockedReason,
    };
  }

  @Get("checkout/:id")
  async getPublicCheckout(
    @Param("id") id: string,
    @Query("t") token: string | undefined,
  ) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    const { expUnix } = this.verifyQrToken({
      token,
      intentId: intent.id,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
    });

    const [merchant] = await this.sqlite.db
      .select({
        name: sqliteMerchants.name,
        city: sqliteMerchants.city,
        status: sqliteMerchants.status,
      })
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, intent.merchantId))
      .limit(1);

    const attempts = await this.sqlite.db
      .select({
        providerCode: sqlitePaymentAttempts.providerCode,
        providerReference: sqlitePaymentAttempts.providerReference,
        status: sqlitePaymentAttempts.status,
      })
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.paymentIntentId, id))
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber))
      .limit(1);
    const latest = attempts[0] ?? null;

    const providerCode =
      latest?.providerCode ?? intent.requestedProviderCode ?? "kuraimi_sandbox";
    const [provider] = await this.sqlite.db
      .select({
        code: sqlitePaymentProviders.code,
        displayName: sqlitePaymentProviders.displayName,
      })
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, providerCode))
      .limit(1);

    return {
      intentId: intent.id,
      merchantName: merchant?.name ?? "YemenPay Merchant",
      merchantCity: merchant?.city ?? "",
      description: intent.description ?? null,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: intent.status,
      providerCode,
      providerDisplayName: provider?.displayName ?? providerCode,
      providerReference: latest?.providerReference ?? null,
      expiresAt: new Date(expUnix * 1000).toISOString(),
      isSandbox: true,
    };
  }

  @Post("checkout/:id/confirm")
  @HttpCode(200)
  async confirmQrCheckout(
    @Param("id") id: string,
    @Body()
    body: {
      token?: string;
      simulateOutcome?: string;
      payerRef?: string;
    },
  ) {
    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    this.verifyQrToken({
      token: body.token,
      intentId: intent.id,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
    });

    if (intent.status === "succeeded") {
      return {
        intentId: intent.id,
        status: "succeeded",
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        replayed: true,
      };
    }
    if (intent.status === "unknown") {
      throw new ConflictException(
        "Previous attempt outcome is unknown; awaiting manual reconciliation.",
      );
    }
    if (intent.status === "cancelled") {
      throw new BadRequestException("This payment intent has been cancelled.");
    }
    if (intent.status === "failed") {
      throw new ConflictException(
        "This payment intent failed. Ask the merchant to initiate a fresh retry QR.",
      );
    }

    const attempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.paymentIntentId, id))
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber))
      .limit(1);
    const attempt = attempts[0];
    if (!attempt) {
      throw new ConflictException("No payment attempt found for this intent");
    }

    const allowedOutcomes = new Set(["succeeded", "unknown", "failed"]);
    const outcome = allowedOutcomes.has(body.simulateOutcome ?? "")
      ? (body.simulateOutcome as string)
      : "succeeded";
    const now = new Date().toISOString();
    const payerRef = (body.payerRef ?? "").trim().slice(0, 80) || null;

    await this.sqlite.db
      .update(sqlitePaymentAttempts)
      .set({
        status: outcome,
        failureCode:
          outcome === "unknown"
            ? "PROVIDER_RESULT_UNKNOWN"
            : outcome === "failed"
              ? "PROVIDER_DECLINED"
              : null,
        failureMessage:
          outcome === "unknown"
            ? "Simulated timeout during QR scan-to-pay; hold for reconciliation"
            : outcome === "failed"
              ? "Simulated wallet decline during QR checkout"
              : null,
        updatedAt: now,
      })
      .where(eq(sqlitePaymentAttempts.id, attempt.id));

    await this.sqlite.db
      .update(sqlitePaymentIntents)
      .set({
        status: outcome,
        customerRef: payerRef || intent.customerRef,
        updatedAt: now,
      })
      .where(eq(sqlitePaymentIntents.id, intent.id));

    await this.sqlite.db
      .update(sqliteTransactionalOutbox)
      .set({
        status: outcome === "unknown" ? "pending" : "completed",
        lastError:
          outcome === "unknown" ? "Awaiting reconciliation confirmation" : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(sqliteTransactionalOutbox.aggregateType, "payment_attempt"),
          eq(sqliteTransactionalOutbox.aggregateId, attempt.id),
        ),
      );

    if (outcome === "succeeded") {
      await this.postBalancedMemoEntry({
        merchantId: intent.merchantId,
        paymentIntentId: intent.id,
        paymentAttemptId: attempt.id,
        providerCode: attempt.providerCode,
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        memo: `QR scan-to-pay memorandum posting for ${intent.id} (${attempt.providerCode}, sandbox)`,
      });
      await this.enqueueMerchantWebhooks(
        intent.merchantId,
        "payment.succeeded",
      );
      if (intent.idempotencyKey.startsWith("plink:")) {
        const [, linkId] = intent.idempotencyKey.split(":");
        if (linkId) {
          const [plink] = await this.sqlite.db
            .select()
            .from(sqlitePaymentLinks)
            .where(eq(sqlitePaymentLinks.id, linkId))
            .limit(1);
          if (plink) {
            await this.sqlite.db
              .update(sqlitePaymentLinks)
              .set({
                collectedMinor: plink.collectedMinor + intent.amountMinor,
                updatedAt: now,
              })
              .where(eq(sqlitePaymentLinks.id, plink.id));
          }
        }
      }
    } else if (outcome === "failed") {
      await this.enqueueMerchantWebhooks(intent.merchantId, "payment.failed");
    }

    return {
      intentId: intent.id,
      attemptId: attempt.id,
      providerReference: attempt.providerReference,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: outcome,
      replayed: false,
    };
  }

  @Get("webhooks")
  async listWebhooks(@Query("merchantId") merchantId?: string) {
    const trimmedMerchantId = (merchantId ?? "").trim();
    const endpoints = trimmedMerchantId
      ? await this.sqlite.db
          .select()
          .from(sqliteWebhookEndpoints)
          .where(eq(sqliteWebhookEndpoints.merchantId, trimmedMerchantId))
          .orderBy(desc(sqliteWebhookEndpoints.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqliteWebhookEndpoints)
          .orderBy(desc(sqliteWebhookEndpoints.createdAt));

    const endpointIds = endpoints.map((ep) => ep.id);
    const deliveries = trimmedMerchantId
      ? endpointIds.length > 0
        ? await this.sqlite.db
            .select()
            .from(sqliteWebhookDeliveries)
            .where(inArray(sqliteWebhookDeliveries.endpointId, endpointIds))
            .orderBy(desc(sqliteWebhookDeliveries.createdAt))
            .limit(30)
        : []
      : await this.sqlite.db
          .select()
          .from(sqliteWebhookDeliveries)
          .orderBy(desc(sqliteWebhookDeliveries.createdAt))
          .limit(30);

    return {
      endpoints: endpoints.map((ep) => ({
        id: ep.id,
        merchantId: ep.merchantId,
        url: ep.url,
        eventTypes: JSON.parse(ep.eventTypesJson) as string[],
        secretHint: ep.secretHint,
        status: ep.status,
        createdAt: ep.createdAt,
      })),
      deliveries,
    };
  }

  @Post("webhooks")
  async createWebhook(
    @Body()
    body: {
      merchantId?: string;
      url?: string;
      eventTypes?: string[];
    },
  ) {
    const rawUrl = (body.url ?? "").trim();
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException("Webhook URL is invalid");
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== "443")
    ) {
      throw new BadRequestException(
        "Webhook URL must be a public HTTPS endpoint on port 443",
      );
    }
    if (
      ["localhost", "localhost.localdomain"].includes(parsed.hostname) ||
      isIP(parsed.hostname)
    ) {
      throw new BadRequestException(
        "Webhook host must be a public DNS hostname",
      );
    }
    try {
      const resolved = await lookup(parsed.hostname, { all: true });
      if (
        !resolved.length ||
        resolved.some((item) => !isPublicAddress(item.address))
      ) {
        throw new BadRequestException(
          "Webhook host resolves to a non-public IP address",
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (
        parsed.hostname.endsWith(".local") ||
        parsed.hostname.endsWith(".internal")
      ) {
        throw new BadRequestException("Internal webhook hosts are not allowed");
      }
    }

    const eventTypes = Array.isArray(body.eventTypes) ? body.eventTypes : [];
    if (
      eventTypes.length === 0 ||
      eventTypes.some((event) => !ALLOWED_WEBHOOK_EVENTS.has(event))
    ) {
      throw new BadRequestException("Select at least one supported event type");
    }

    const secret = `whsec_${randomBytes(18).toString("base64url")}`;
    const id = `wh_ep_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const merchantId = (body.merchantId ?? "mrc_sanaa_trade").trim();

    await this.sqlite.db.insert(sqliteWebhookEndpoints).values({
      id,
      merchantId,
      url: parsed.toString(),
      eventTypesJson: JSON.stringify(eventTypes),
      secretHint: `whsec_••••${secret.slice(-4)}`,
      status: "active",
      createdAt: now,
    });

    return {
      endpoint: {
        id,
        merchantId,
        url: parsed.toString(),
        eventTypes,
        secretHint: `whsec_••••${secret.slice(-4)}`,
        status: "active",
        createdAt: now,
      },
      signingSecret: secret,
    };
  }

  @Patch("webhooks/:id/status")
  async toggleWebhookStatus(
    @Param("id") id: string,
    @Body() body: { status?: string },
  ) {
    const status = (body.status ?? "").trim();
    if (!["active", "disabled"].includes(status)) {
      throw new BadRequestException("Status must be 'active' or 'disabled'");
    }
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    await this.sqlite.db
      .update(sqliteWebhookEndpoints)
      .set({ status })
      .where(eq(sqliteWebhookEndpoints.id, id));
    return { id, status };
  }

  @Post("webhooks/:id/test")
  async sendTestWebhook(
    @Param("id") id: string,
    @Body() body: { eventType?: string; simulateFailure?: boolean },
  ) {
    const [endpoint] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!endpoint) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    if (endpoint.status !== "active") {
      throw new BadRequestException(
        "Enable this webhook endpoint before sending a test event",
      );
    }
    const eventType = ALLOWED_WEBHOOK_EVENTS.has(body.eventType ?? "")
      ? (body.eventType as string)
      : "payment.succeeded";
    const simulateFailure = Boolean(body.simulateFailure);
    const now = new Date().toISOString();
    const deliveryId = `wh_del_${randomUUID().slice(0, 8)}`;

    await this.sqlite.db.insert(sqliteWebhookDeliveries).values({
      id: deliveryId,
      endpointId: endpoint.id,
      eventType,
      status: simulateFailure ? "dead" : "delivered",
      responseCode: simulateFailure ? 502 : 200,
      attempts: simulateFailure ? 3 : 1,
      createdAt: now,
    });

    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `obx_${randomUUID().slice(0, 8)}`,
      eventType: "merchant.webhook.dispatch",
      aggregateType: "webhook_delivery",
      aggregateId: deliveryId,
      status: simulateFailure ? "dead" : "completed",
      attempts: simulateFailure ? 3 : 1,
      lastError: simulateFailure
        ? "Simulated HTTP 502 response in local sandbox"
        : null,
      createdAt: now,
      updatedAt: now,
    });

    return {
      delivery: {
        id: deliveryId,
        endpointId: endpoint.id,
        eventType,
        status: simulateFailure ? "dead" : "delivered",
        responseCode: simulateFailure ? 502 : 200,
        simulated: true,
        createdAt: now,
      },
    };
  }

  @Post("webhooks/:id/rotate-secret")
  @HttpCode(200)
  async rotateWebhookSecret(
    @Param("id") id: string,
    @Body() body: { merchantId?: string },
  ) {
    const [endpoint] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!endpoint) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    const merchantId = (body.merchantId ?? "").trim();
    if (merchantId && endpoint.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Webhook endpoint belongs to a different merchant",
      );
    }
    const nextSecret = `whsec_${randomBytes(18).toString("base64url")}`;
    const secretHint = `whsec_••••${nextSecret.slice(-4)}`;
    await this.sqlite.db
      .update(sqliteWebhookEndpoints)
      .set({ secretHint })
      .where(eq(sqliteWebhookEndpoints.id, id));

    return {
      id: endpoint.id,
      secretHint,
      signingSecret: nextSecret,
    };
  }

  @Get("webhooks/:id")
  async getWebhookDetail(
    @Param("id") id: string,
    @Query("merchantId") merchantIdParam?: string,
  ) {
    const [endpoint] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!endpoint) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    const merchantId = (merchantIdParam ?? "").trim();
    if (merchantId && endpoint.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Webhook endpoint belongs to a different merchant",
      );
    }
    const deliveries = await this.sqlite.db
      .select()
      .from(sqliteWebhookDeliveries)
      .where(eq(sqliteWebhookDeliveries.endpointId, endpoint.id))
      .orderBy(desc(sqliteWebhookDeliveries.createdAt))
      .limit(50);

    return {
      endpoint: {
        id: endpoint.id,
        merchantId: endpoint.merchantId,
        url: endpoint.url,
        eventTypes: JSON.parse(endpoint.eventTypesJson) as string[],
        secretHint: endpoint.secretHint,
        status: endpoint.status,
        createdAt: endpoint.createdAt,
      },
      deliveries,
    };
  }

  @Patch("webhooks/:id")
  async updateWebhook(
    @Param("id") id: string,
    @Body()
    body: {
      merchantId?: string;
      url?: string;
      eventTypes?: string[];
      status?: string;
    },
  ) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    const merchantId = (body.merchantId ?? "").trim();
    if (merchantId && existing.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Webhook endpoint belongs to a different merchant",
      );
    }

    const validated = validateWebhookEndpointInput({
      url: body.url ?? existing.url,
      eventTypes:
        body.eventTypes ?? (JSON.parse(existing.eventTypesJson) as string[]),
      status: body.status ?? existing.status,
    });
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }

    try {
      const resolved = await lookup(validated.value.hostname, { all: true });
      if (
        !resolved.length ||
        resolved.some((item) => !isPublicAddress(item.address))
      ) {
        throw new BadRequestException(
          "Webhook host resolves to a non-public IP address",
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
    }

    await this.sqlite.db
      .update(sqliteWebhookEndpoints)
      .set({
        url: validated.value.url,
        eventTypesJson: JSON.stringify(validated.value.eventTypes),
        status: validated.value.status,
      })
      .where(eq(sqliteWebhookEndpoints.id, id));

    await this.logAudit(
      `merchant:${existing.merchantId}`,
      "webhook.updated",
      "webhook_endpoint",
      id,
      `Updated URL and ${validated.value.eventTypes.length} event subscription(s)`,
    );

    return {
      endpoint: {
        id: existing.id,
        merchantId: existing.merchantId,
        url: validated.value.url,
        eventTypes: validated.value.eventTypes,
        secretHint: existing.secretHint,
        status: validated.value.status,
        createdAt: existing.createdAt,
      },
    };
  }

  @Delete("webhooks/:id")
  async deleteWebhook(
    @Param("id") id: string,
    @Query("merchantId") merchantIdParam?: string,
  ) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Webhook endpoint not found");
    }
    const merchantId = (merchantIdParam ?? "").trim();
    if (merchantId && existing.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Webhook endpoint belongs to a different merchant",
      );
    }

    await this.sqlite.db
      .delete(sqliteWebhookDeliveries)
      .where(eq(sqliteWebhookDeliveries.endpointId, id));
    await this.sqlite.db
      .delete(sqliteWebhookEndpoints)
      .where(eq(sqliteWebhookEndpoints.id, id));

    await this.logAudit(
      `merchant:${existing.merchantId}`,
      "webhook.deleted",
      "webhook_endpoint",
      id,
      `Removed webhook endpoint ${existing.url}`,
    );

    return { deleted: true, id };
  }

  @Get("api-keys")
  async listApiKeys(@Query("merchantId") merchantId?: string) {
    const rows = merchantId
      ? await this.sqlite.db
          .select({
            id: sqliteMerchantApiKeys.id,
            merchantId: sqliteMerchantApiKeys.merchantId,
            label: sqliteMerchantApiKeys.label,
            keyPrefix: sqliteMerchantApiKeys.keyPrefix,
            status: sqliteMerchantApiKeys.status,
            createdAt: sqliteMerchantApiKeys.createdAt,
            revokedAt: sqliteMerchantApiKeys.revokedAt,
          })
          .from(sqliteMerchantApiKeys)
          .where(eq(sqliteMerchantApiKeys.merchantId, merchantId))
          .orderBy(desc(sqliteMerchantApiKeys.createdAt))
      : await this.sqlite.db
          .select({
            id: sqliteMerchantApiKeys.id,
            merchantId: sqliteMerchantApiKeys.merchantId,
            label: sqliteMerchantApiKeys.label,
            keyPrefix: sqliteMerchantApiKeys.keyPrefix,
            status: sqliteMerchantApiKeys.status,
            createdAt: sqliteMerchantApiKeys.createdAt,
            revokedAt: sqliteMerchantApiKeys.revokedAt,
          })
          .from(sqliteMerchantApiKeys)
          .orderBy(desc(sqliteMerchantApiKeys.createdAt));
    return { apiKeys: rows };
  }

  @Post("api-keys")
  async createApiKey(@Body() body: { merchantId?: string; label?: string }) {
    const merchantId = (body.merchantId ?? "mrc_sanaa_trade").trim();
    const label = (body.label ?? "").trim();
    if (label.length < 3 || label.length > 80) {
      throw new BadRequestException("Key label must be 3 to 80 characters");
    }
    const [merchant] = await this.sqlite.db
      .select({ id: sqliteMerchants.id })
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new BadRequestException("Merchant not found");
    }

    const rawKey = `yp_sbx_${randomBytes(24).toString("base64url")}`;
    const keyHash = createHash("sha256").update(rawKey).digest("hex");
    const keyPrefix = `${rawKey.slice(0, 12)}••••${rawKey.slice(-4)}`;
    const id = `key_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    await this.sqlite.db.insert(sqliteMerchantApiKeys).values({
      id,
      merchantId,
      label,
      keyPrefix,
      keyHash,
      status: "active",
      createdAt: now,
      revokedAt: null,
    });
    await this.logAudit(
      merchantId,
      "api_key.created",
      "merchant_api_key",
      id,
      `Sandbox API key '${label}' issued`,
    );

    return {
      apiKey: {
        id,
        merchantId,
        label,
        keyPrefix,
        status: "active",
        createdAt: now,
        revokedAt: null,
      },
      plainKey: rawKey,
    };
  }

  @Post("api-keys/:id/revoke")
  async revokeApiKey(@Param("id") id: string) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteMerchantApiKeys)
      .where(eq(sqliteMerchantApiKeys.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("API key not found");
    }
    if (existing.status === "revoked") {
      return { id, status: "revoked", revokedAt: existing.revokedAt };
    }
    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchantApiKeys)
      .set({ status: "revoked", revokedAt: now })
      .where(eq(sqliteMerchantApiKeys.id, id));
    await this.logAudit(
      existing.merchantId,
      "api_key.revoked",
      "merchant_api_key",
      id,
      `Sandbox API key '${existing.label}' revoked`,
    );
    return { id, status: "revoked", revokedAt: now };
  }

  @Post("api-keys/verify")
  @HttpCode(200)
  async verifyApiKey(@Body() body: { merchantId?: string; apiKey?: string }) {
    const rawKey = (body.apiKey ?? "").trim();
    const merchantId = (body.merchantId ?? "").trim();
    if (!rawKey || rawKey.length < 10) {
      throw new BadRequestException("Provide a sandbox API key to verify");
    }
    const candidateHash = createHash("sha256").update(rawKey).digest("hex");
    const rows = merchantId
      ? await this.sqlite.db
          .select()
          .from(sqliteMerchantApiKeys)
          .where(eq(sqliteMerchantApiKeys.merchantId, merchantId))
      : await this.sqlite.db.select().from(sqliteMerchantApiKeys);

    const candidateBuf = Buffer.from(candidateHash, "utf8");
    const match = rows.find((row) => {
      const storedBuf = Buffer.from(row.keyHash, "utf8");
      return (
        candidateBuf.length === storedBuf.length &&
        timingSafeEqual(candidateBuf, storedBuf)
      );
    });
    if (!match) {
      return { valid: false, reason: "Key not found for this merchant" };
    }
    if (match.status !== "active") {
      return {
        valid: false,
        id: match.id,
        label: match.label,
        keyPrefix: match.keyPrefix,
        status: match.status,
        reason: "Key has been revoked",
      };
    }
    return {
      valid: true,
      id: match.id,
      merchantId: match.merchantId,
      label: match.label,
      keyPrefix: match.keyPrefix,
      status: match.status,
    };
  }

  @Get("refunds")
  async listClientRefunds(
    @Query("merchantId") merchantId?: string,
    @Query("status") status?: string,
  ) {
    const rows = merchantId
      ? await this.sqlite.db
          .select()
          .from(sqliteRefunds)
          .where(eq(sqliteRefunds.merchantId, merchantId))
          .orderBy(desc(sqliteRefunds.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqliteRefunds)
          .orderBy(desc(sqliteRefunds.createdAt));

    const filtered =
      status && status !== "all"
        ? rows.filter((r) => r.status === status)
        : rows;

    const succeededByCurrency: Record<string, number> = {};
    let unknownCount = 0;
    for (const r of rows) {
      if (r.status === "succeeded") {
        succeededByCurrency[r.currency] =
          (succeededByCurrency[r.currency] ?? 0) + r.amountMinor;
      } else if (r.status === "unknown" || r.status === "pending") {
        unknownCount += 1;
      }
    }

    return {
      refunds: filtered,
      metrics: {
        totalCount: rows.length,
        succeededCount: rows.filter((r) => r.status === "succeeded").length,
        unknownCount,
        failedCount: rows.filter((r) => r.status === "failed").length,
        succeededByCurrency,
      },
    };
  }

  @Get("refunds/:id")
  async getClientRefundDetail(
    @Param("id") id: string,
    @Query("merchantId") merchantId?: string,
  ) {
    const [refund] = await this.sqlite.db
      .select()
      .from(sqliteRefunds)
      .where(eq(sqliteRefunds.id, id))
      .limit(1);
    if (!refund) {
      throw new NotFoundException("Refund not found");
    }
    if (merchantId && refund.merchantId !== merchantId.trim()) {
      throw new ForbiddenException("Refund does not belong to this merchant");
    }

    const [intent, journalEntries, auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.id, refund.paymentIntentId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqliteJournalEntries)
        .where(eq(sqliteJournalEntries.paymentIntentId, refund.paymentIntentId))
        .orderBy(desc(sqliteJournalEntries.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      refund,
      intent,
      journalEntries,
      auditLogs,
    };
  }

  @Post("refunds")
  @HttpCode(201)
  async createRefundFromRoot(
    @Headers("idempotency-key") idempotencyHeader: string | undefined,
    @Body()
    body: {
      paymentIntentId: string;
      amountMinor?: number | string;
      reason?: string;
      simulateOutcome?: string;
      idempotencyKey?: string;
      merchantId?: string;
    },
  ) {
    if (!body?.paymentIntentId) {
      throw new BadRequestException("paymentIntentId is required");
    }
    return this.createRefund(body.paymentIntentId, idempotencyHeader, body);
  }

  @Post("payments/:id/refunds")
  @HttpCode(201)
  async createRefund(
    @Param("id") id: string,
    @Headers("idempotency-key") idempotencyHeader: string | undefined,
    @Body()
    body: {
      amountMinor?: number | string;
      reason?: string;
      simulateOutcome?: string;
      idempotencyKey?: string;
    },
  ) {
    const idempotencyKey = (
      idempotencyHeader ||
      body.idempotencyKey ||
      `idem_rf_${randomUUID().slice(0, 12)}`
    ).trim();
    if (idempotencyKey.length < 4 || idempotencyKey.length > 120) {
      throw new BadRequestException("Invalid idempotency key");
    }

    const existing = await this.sqlite.db
      .select()
      .from(sqliteRefunds)
      .where(eq(sqliteRefunds.idempotencyKey, idempotencyKey))
      .limit(1);
    if (existing[0]) {
      return { refund: existing[0], replayed: true };
    }

    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, id))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }
    if (intent.status !== "succeeded") {
      throw new BadRequestException(
        `Only succeeded payment intents can be refunded (current status: '${intent.status}').`,
      );
    }

    const amountMinor = Number(body.amountMinor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new BadRequestException(
        "amountMinor must be a positive integer (minor units, never float)",
      );
    }

    const reason = (body.reason ?? "").trim();
    if (reason.length < 5 || reason.length > 240) {
      throw new BadRequestException(
        "Provide a refund reason between 5 and 240 characters",
      );
    }

    const [existingRefunds, existingDisputes] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteRefunds)
        .where(eq(sqliteRefunds.paymentIntentId, id)),
      this.sqlite.db
        .select()
        .from(sqliteDisputes)
        .where(eq(sqliteDisputes.paymentIntentId, id)),
    ]);
    const reservedMinor = existingRefunds
      .filter((r) => ["succeeded", "unknown", "pending"].includes(r.status))
      .reduce((acc, r) => acc + r.amountMinor, 0);
    const disputedMinor = existingDisputes
      .filter((d) => ["open", "evidence_submitted", "lost"].includes(d.status))
      .reduce((acc, d) => acc + d.amountMinor, 0);
    const remainingMinor = intent.amountMinor - reservedMinor - disputedMinor;
    if (amountMinor > remainingMinor) {
      throw new ConflictException(
        `Requested refund (${amountMinor}) exceeds remaining refundable balance (${Math.max(0, remainingMinor)} ${intent.currency}). Unknown refunds and active/lost disputes reserve balance.`,
      );
    }

    const [succeededAttempt] = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(
        and(
          eq(sqlitePaymentAttempts.paymentIntentId, id),
          eq(sqlitePaymentAttempts.status, "succeeded"),
        ),
      )
      .orderBy(desc(sqlitePaymentAttempts.attemptNumber))
      .limit(1);
    if (!succeededAttempt) {
      throw new ConflictException(
        "No succeeded provider attempt found for this payment intent",
      );
    }

    const allowedOutcomes = new Set(["succeeded", "unknown", "failed"]);
    const outcome = allowedOutcomes.has(body.simulateOutcome ?? "")
      ? (body.simulateOutcome as string)
      : "succeeded";

    const now = new Date().toISOString();
    const refundId = `rf_${randomUUID().slice(0, 8)}`;
    const providerRefundRef = `${succeededAttempt.providerCode.slice(0, 3).toUpperCase()}-RF-${randomBytes(3).toString("hex").toUpperCase()}`;

    const record = {
      id: refundId,
      paymentIntentId: intent.id,
      paymentAttemptId: succeededAttempt.id,
      merchantId: intent.merchantId,
      providerCode: succeededAttempt.providerCode,
      idempotencyKey,
      amountMinor,
      currency: intent.currency,
      status: outcome,
      reason,
      providerRefundRef,
      failureMessage:
        outcome === "unknown"
          ? "Simulated refund timeout; reserving refundable amount until reconciled"
          : outcome === "failed"
            ? "Simulated provider refund decline"
            : null,
      createdAt: now,
      updatedAt: now,
    };

    await this.sqlite.db.insert(sqliteRefunds).values(record);
    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `obx_${randomUUID().slice(0, 8)}`,
      eventType: "payment.refund.requested",
      aggregateType: "refund",
      aggregateId: refundId,
      status: outcome === "unknown" ? "pending" : "completed",
      attempts: 1,
      lastError:
        outcome === "unknown" ? "Awaiting manual refund reconciliation" : null,
      createdAt: now,
      updatedAt: now,
    });

    if (outcome === "succeeded") {
      await this.postReversingMemoEntry({
        merchantId: intent.merchantId,
        paymentIntentId: intent.id,
        paymentAttemptId: succeededAttempt.id,
        providerCode: succeededAttempt.providerCode,
        refundId,
        amountMinor,
        currency: intent.currency,
        memo: `Reversing memorandum posting for refund ${refundId} on ${intent.id} (sandbox)`,
      });
      await this.enqueueMerchantWebhooks(intent.merchantId, "payment.refunded");
    }

    await this.logAudit(
      intent.merchantId,
      `refund.created_${outcome}`,
      "refund",
      refundId,
      `${amountMinor} ${intent.currency} on ${intent.id}: ${reason}`,
    );

    return {
      refund: record,
      replayed: false,
      simulated: true,
    };
  }

  @Get("settlements")
  async listClientSettlements(@Query("merchantId") merchantId?: string) {
    const [batches, balances] = await Promise.all([
      merchantId
        ? this.sqlite.db
            .select()
            .from(sqliteSettlementBatches)
            .where(eq(sqliteSettlementBatches.merchantId, merchantId))
            .orderBy(desc(sqliteSettlementBatches.createdAt))
        : this.sqlite.db
            .select()
            .from(sqliteSettlementBatches)
            .orderBy(desc(sqliteSettlementBatches.createdAt)),
      this.computeMerchantBalances(merchantId),
    ]);

    return {
      balances,
      batches,
    };
  }

  @Get("settlements/batches/:id")
  async getClientSettlementBatchDetail(
    @Param("id") id: string,
    @Query("merchantId") merchantId?: string,
  ) {
    const [batch] = await this.sqlite.db
      .select()
      .from(sqliteSettlementBatches)
      .where(eq(sqliteSettlementBatches.id, id))
      .limit(1);
    if (!batch) {
      throw new NotFoundException("Settlement batch not found");
    }
    if (merchantId && batch.merchantId !== merchantId.trim()) {
      throw new ForbiddenException("Batch does not belong to this merchant");
    }

    const [auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      batch,
      auditLogs,
    };
  }

  @Get("disputes")
  async listClientDisputes(
    @Query("merchantId") merchantId?: string,
    @Query("status") status?: string,
  ) {
    const conditions = [];
    if (merchantId) {
      conditions.push(eq(sqliteDisputes.merchantId, merchantId));
    }
    if (status && status !== "all") {
      conditions.push(eq(sqliteDisputes.status, status));
    }

    const disputes = conditions.length
      ? await this.sqlite.db
          .select()
          .from(sqliteDisputes)
          .where(and(...conditions))
          .orderBy(desc(sqliteDisputes.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqliteDisputes)
          .orderBy(desc(sqliteDisputes.createdAt));

    const ids = disputes.map((d) => d.id);
    const evidenceRows = ids.length
      ? await this.sqlite.db
          .select()
          .from(sqliteDisputeEvidence)
          .where(inArray(sqliteDisputeEvidence.disputeId, ids))
          .orderBy(desc(sqliteDisputeEvidence.createdAt))
      : [];

    const heldByCurrency: Record<string, number> = {};
    for (const d of disputes) {
      if (d.status === "open" || d.status === "evidence_submitted") {
        heldByCurrency[d.currency] =
          (heldByCurrency[d.currency] ?? 0) + d.amountMinor;
      }
    }

    return {
      disputes: disputes.map((d) => ({
        ...d,
        evidence: evidenceRows.filter((ev) => ev.disputeId === d.id),
      })),
      metrics: {
        totalCount: disputes.length,
        openCount: disputes.filter((d) => d.status === "open").length,
        evidenceSubmittedCount: disputes.filter(
          (d) => d.status === "evidence_submitted",
        ).length,
        wonCount: disputes.filter((d) => d.status === "won").length,
        lostCount: disputes.filter((d) => d.status === "lost").length,
        heldByCurrency,
      },
    };
  }

  @Get("disputes/:id")
  async getClientDisputeDetail(
    @Param("id") id: string,
    @Query("merchantId") merchantId?: string,
  ) {
    const [dispute] = await this.sqlite.db
      .select()
      .from(sqliteDisputes)
      .where(eq(sqliteDisputes.id, id))
      .limit(1);
    if (!dispute) {
      throw new NotFoundException("Dispute not found");
    }
    if (merchantId && dispute.merchantId !== merchantId.trim()) {
      throw new ForbiddenException("Dispute does not belong to this merchant");
    }

    const [intent, evidence, auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.id, dispute.paymentIntentId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqliteDisputeEvidence)
        .where(eq(sqliteDisputeEvidence.disputeId, id))
        .orderBy(desc(sqliteDisputeEvidence.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      dispute: {
        ...dispute,
        evidence,
      },
      intent,
      auditLogs,
    };
  }

  @Post("disputes/:id/evidence")
  async submitDisputeEvidence(
    @Param("id") id: string,
    @Body()
    body: {
      evidenceType?: string;
      evidenceRef?: string;
      description?: string;
      merchantId?: string;
    },
  ) {
    const [dispute] = await this.sqlite.db
      .select()
      .from(sqliteDisputes)
      .where(eq(sqliteDisputes.id, id))
      .limit(1);
    if (!dispute) {
      throw new NotFoundException("Dispute not found");
    }
    if (body.merchantId && dispute.merchantId !== body.merchantId.trim()) {
      throw new ForbiddenException("Dispute does not belong to this merchant");
    }
    if (dispute.status !== "open" && dispute.status !== "evidence_submitted") {
      throw new ConflictException(
        `Cannot submit evidence for a resolved dispute (status: '${dispute.status}').`,
      );
    }

    const evidenceType = (body.evidenceType ?? "").trim();
    if (!ALLOWED_EVIDENCE_TYPES.has(evidenceType)) {
      throw new BadRequestException("Unsupported evidenceType");
    }
    const evidenceRef = (body.evidenceRef ?? "").trim();
    if (evidenceRef.length < 3 || evidenceRef.length > 120) {
      throw new BadRequestException(
        "Provide an evidence reference between 3 and 120 characters",
      );
    }
    const description = (body.description ?? "").trim();
    if (description.length < 10 || description.length > 1000) {
      throw new BadRequestException(
        "Provide an evidence description between 10 and 1000 characters",
      );
    }

    const now = new Date().toISOString();
    const evidence = {
      id: `ev_${randomUUID().slice(0, 8)}`,
      disputeId: dispute.id,
      evidenceType,
      evidenceRef,
      description,
      submittedBy: "merchant_portal",
      createdAt: now,
    };

    await this.sqlite.db.insert(sqliteDisputeEvidence).values(evidence);
    if (dispute.status === "open") {
      await this.sqlite.db
        .update(sqliteDisputes)
        .set({ status: "evidence_submitted", updatedAt: now })
        .where(eq(sqliteDisputes.id, dispute.id));
    }

    await this.logAudit(
      "merchant_portal",
      "dispute.evidence_submitted",
      "dispute",
      dispute.id,
      `Submitted ${evidenceType} ref ${evidenceRef}`,
    );

    return {
      evidence,
      status: "evidence_submitted",
    };
  }

  @Get("payout-accounts")
  async listClientPayoutAccounts(@Query("merchantId") merchantId?: string) {
    const rows = merchantId
      ? await this.sqlite.db
          .select()
          .from(sqliteMerchantPayoutAccounts)
          .where(eq(sqliteMerchantPayoutAccounts.merchantId, merchantId))
          .orderBy(desc(sqliteMerchantPayoutAccounts.isDefault))
      : await this.sqlite.db
          .select()
          .from(sqliteMerchantPayoutAccounts)
          .orderBy(desc(sqliteMerchantPayoutAccounts.createdAt));
    return { accounts: rows };
  }

  @Post("payout-accounts")
  async createPayoutAccount(
    @Body()
    body: {
      merchantId?: string;
      railCode?: string;
      accountLabel?: string;
      beneficiaryName?: string;
      accountNumber?: string;
      currency?: string;
    },
  ) {
    const merchantId = (body.merchantId ?? "").trim();
    const railCode = (body.railCode ?? "").trim();
    const accountLabel = (body.accountLabel ?? "").trim();
    const beneficiaryName = (body.beneficiaryName ?? "").trim();
    const rawNumber = (body.accountNumber ?? "").replace(/\s+/g, "");
    const currency = (body.currency ?? "YER").trim().toUpperCase();

    if (!ALLOWED_PAYOUT_RAILS.has(railCode)) {
      throw new BadRequestException("Unsupported payout rail");
    }
    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new BadRequestException("Unsupported currency");
    }
    if (accountLabel.length < 4 || accountLabel.length > 100) {
      throw new BadRequestException(
        "Provide an account label (4 to 100 characters)",
      );
    }
    if (beneficiaryName.length < 3 || beneficiaryName.length > 100) {
      throw new BadRequestException(
        "Provide a beneficiary name (3 to 100 characters)",
      );
    }
    if (rawNumber.length < 4 || rawNumber.length > 34) {
      throw new BadRequestException(
        "Provide a valid account or wallet number (4 to 34 characters)",
      );
    }

    const [merchant] = await this.sqlite.db
      .select({ id: sqliteMerchants.id })
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }

    const last4 = rawNumber.slice(-4);
    const accountMasked = `•••• ${last4}`;
    const now = new Date().toISOString();
    const record = {
      id: `pa_acc_${randomUUID().slice(0, 8)}`,
      merchantId,
      railCode,
      accountLabel: `${accountLabel} (${accountMasked})`,
      beneficiaryName,
      accountMasked,
      currency,
      isDefault: 0,
      status: "pending_verification",
      createdAt: now,
      updatedAt: now,
    };

    await this.sqlite.db.insert(sqliteMerchantPayoutAccounts).values(record);
    await this.logAudit(
      "merchant_portal",
      "payout_account.registered",
      "payout_account",
      record.id,
      `Registered ${railCode} payout destination (${accountMasked}, ${currency}) awaiting verification`,
    );

    return { account: record };
  }

  @Patch("payout-accounts/:id/default")
  async setDefaultPayoutAccount(
    @Param("id") id: string,
    @Body() body: { merchantId?: string },
  ) {
    const [account] = await this.sqlite.db
      .select()
      .from(sqliteMerchantPayoutAccounts)
      .where(eq(sqliteMerchantPayoutAccounts.id, id))
      .limit(1);
    if (!account) {
      throw new NotFoundException("Payout account not found");
    }
    if (body.merchantId && account.merchantId !== body.merchantId.trim()) {
      throw new ForbiddenException(
        "Payout account does not belong to merchant",
      );
    }
    if (account.status !== "verified") {
      throw new ConflictException(
        "Only verified payout accounts can be set as default",
      );
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchantPayoutAccounts)
      .set({ isDefault: 0, updatedAt: now })
      .where(
        and(
          eq(sqliteMerchantPayoutAccounts.merchantId, account.merchantId),
          eq(sqliteMerchantPayoutAccounts.currency, account.currency),
        ),
      );
    await this.sqlite.db
      .update(sqliteMerchantPayoutAccounts)
      .set({ isDefault: 1, updatedAt: now })
      .where(eq(sqliteMerchantPayoutAccounts.id, id));

    return { id, isDefault: true };
  }

  @Get("payment-links")
  async listPaymentLinks(@Query("merchantId") merchantId?: string) {
    const mrcId = (merchantId ?? "mrc_sanaa_trade").trim();
    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, mrcId))
      .limit(1);
    const links = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.merchantId, mrcId))
      .orderBy(desc(sqlitePaymentLinks.createdAt));
    const providers = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders);
    const providerMap = new Map(providers.map((p) => [p.code, p]));

    return {
      links: links.map((l) => {
        const p = providerMap.get(l.requestedProviderCode) ?? null;
        const availability = evaluatePaymentLinkAvailability({
          linkStatus: l.status,
          merchantStatus: merchant?.status ?? "pending",
          providerStatus: p?.status ?? null,
          providerSupportsDirectApi: p?.supportsDirectApi ?? 0,
          providerSupportsRedirect: p?.supportsRedirect ?? 0,
          interactionMode: l.interactionMode,
          maxUses: l.maxUses,
          usedCount: l.usedCount,
          expiresAt: l.expiresAt,
        });
        return {
          ...l,
          providerDisplayName: p?.displayName ?? l.requestedProviderCode,
          effectiveStatus: availability.effectiveStatus,
          available: availability.available,
          blockedReason: availability.reason,
        };
      }),
    };
  }

  @Post("payment-links")
  @HttpCode(201)
  async createPaymentLink(
    @Body()
    body: {
      merchantId?: string;
      title?: string;
      description?: string;
      amountMinor?: number | string;
      currency?: string;
      interactionMode?: string;
      providerCode?: string;
      maxUses?: number | string | null;
      expiresInDays?: number | string | null;
    },
  ) {
    const validated = validatePaymentLinkInput(body);
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }
    const merchantId = (body.merchantId ?? "mrc_sanaa_trade").trim();
    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }
    if (merchant.status !== "active") {
      throw new ConflictException(
        "Merchant must be active before creating payment links",
      );
    }

    const [provider] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, validated.value.providerCode))
      .limit(1);
    if (!provider || provider.status !== "active") {
      throw new BadRequestException(
        "Requested provider is inactive or unavailable; silent fallback is disabled",
      );
    }
    if (
      (validated.value.interactionMode === "direct_api" &&
        !provider.supportsDirectApi) ||
      (validated.value.interactionMode === "redirect" &&
        !provider.supportsRedirect)
    ) {
      throw new BadRequestException(
        `Provider '${provider.code}' does not support mode '${validated.value.interactionMode}'; silent fallback is disabled`,
      );
    }

    const now = new Date().toISOString();
    const id = `plink_${randomUUID().slice(0, 8)}`;
    const code = slugifyLinkCode(
      validated.value.title,
      randomBytes(2).toString("hex"),
    );

    const record = {
      id,
      merchantId: merchant.id,
      code,
      title: validated.value.title,
      description: validated.value.description,
      amountMinor: validated.value.amountMinor,
      currency: validated.value.currency,
      interactionMode: validated.value.interactionMode,
      requestedProviderCode: provider.code,
      maxUses: validated.value.maxUses,
      usedCount: 0,
      collectedMinor: 0,
      status: "active",
      expiresAt: validated.value.expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    await this.sqlite.db.insert(sqlitePaymentLinks).values(record);
    return {
      link: {
        ...record,
        providerDisplayName: provider.displayName,
        effectiveStatus: "active",
        available: true,
        blockedReason: null,
      },
    };
  }

  @Patch("payment-links/:id/status")
  async updatePaymentLinkStatus(
    @Param("id") id: string,
    @Body() body: { merchantId?: string; status?: string },
  ) {
    const merchantId = (body.merchantId ?? "").trim();
    const status = (body.status ?? "").trim();
    if (!["active", "paused"].includes(status)) {
      throw new BadRequestException("Status must be 'active' or 'paused'");
    }
    const [link] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id))
      .limit(1);
    if (!link) {
      throw new NotFoundException("Payment link not found");
    }
    if (!merchantId || link.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Payment link belongs to a different merchant",
      );
    }
    if (link.status === "suspended") {
      throw new ConflictException(
        "This payment link is suspended by an operator and cannot be re-enabled from the merchant portal.",
      );
    }
    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentLinks)
      .set({ status, updatedAt: now })
      .where(eq(sqlitePaymentLinks.id, id));
    return { id, status, updatedAt: now };
  }

  @Get("payment-links/:id")
  async getPaymentLinkDetail(
    @Param("id") id: string,
    @Query("merchantId") merchantIdParam?: string,
  ) {
    const [link] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id))
      .limit(1);
    if (!link) {
      throw new NotFoundException("Payment link not found");
    }
    const merchantId = (merchantIdParam ?? "").trim();
    if (merchantId && link.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Payment link belongs to a different merchant",
      );
    }

    const [[merchant], [provider], allIntents] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, link.merchantId))
        .limit(1),
      this.sqlite.db
        .select()
        .from(sqlitePaymentProviders)
        .where(eq(sqlitePaymentProviders.code, link.requestedProviderCode))
        .limit(1),
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.merchantId, link.merchantId))
        .orderBy(desc(sqlitePaymentIntents.createdAt))
        .limit(100),
    ]);

    const availability = evaluatePaymentLinkAvailability({
      linkStatus: link.status,
      merchantStatus: merchant?.status ?? "pending",
      providerStatus: provider?.status ?? null,
      providerSupportsDirectApi: provider?.supportsDirectApi ?? 0,
      providerSupportsRedirect: provider?.supportsRedirect ?? 0,
      interactionMode: link.interactionMode,
      maxUses: link.maxUses,
      usedCount: link.usedCount,
      expiresAt: link.expiresAt,
    });

    const relatedPayments = allIntents.filter(
      (i) =>
        i.idempotencyKey.startsWith(`plink_${link.id}_`) ||
        (i.description ?? "").includes(`[link:${link.code}]`),
    );

    return {
      link: {
        ...link,
        providerDisplayName:
          provider?.displayName ?? link.requestedProviderCode,
        effectiveStatus: availability.effectiveStatus,
        available: availability.available,
        blockedReason: availability.reason,
      },
      payments: relatedPayments,
    };
  }

  @Patch("payment-links/:id")
  async updatePaymentLink(
    @Param("id") id: string,
    @Body()
    body: {
      merchantId?: string;
      title?: string;
      description?: string | null;
      amountMinor?: number | string;
      maxUses?: number | string | null;
      status?: string;
    },
  ) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Payment link not found");
    }
    const merchantId = (body.merchantId ?? "").trim();
    if (!merchantId || existing.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Payment link belongs to a different merchant",
      );
    }
    if (existing.status === "suspended") {
      throw new ConflictException(
        "This payment link is suspended by an operator and cannot be edited from the merchant portal.",
      );
    }

    const validated = validatePaymentLinkUpdate(
      {
        title: body.title ?? existing.title,
        description:
          body.description !== undefined
            ? body.description
            : existing.description,
        amountMinor: body.amountMinor ?? existing.amountMinor,
        maxUses: body.maxUses !== undefined ? body.maxUses : existing.maxUses,
        status: body.status ?? existing.status,
      },
      existing.usedCount,
    );
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentLinks)
      .set({
        title: validated.value.title,
        description: validated.value.description,
        amountMinor: validated.value.amountMinor,
        maxUses: validated.value.maxUses,
        status: validated.value.status,
        updatedAt: now,
      })
      .where(eq(sqlitePaymentLinks.id, id));

    await this.logAudit(
      `merchant:${existing.merchantId}`,
      "payment_link.updated",
      "payment_link",
      id,
      `Updated '${validated.value.title}' (${validated.value.amountMinor} minor, ${validated.value.status})`,
    );

    return this.getPaymentLinkDetail(id, existing.merchantId);
  }

  @Delete("payment-links/:id")
  async deletePaymentLink(
    @Param("id") id: string,
    @Query("merchantId") merchantIdParam?: string,
  ) {
    const [existing] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Payment link not found");
    }
    const merchantId = (merchantIdParam ?? "").trim();
    if (!merchantId || existing.merchantId !== merchantId) {
      throw new ForbiddenException(
        "Payment link belongs to a different merchant",
      );
    }
    if (existing.usedCount > 0) {
      throw new ConflictException(
        "Cannot delete a payment link with existing customer redemptions; pause or suspend it instead.",
      );
    }

    await this.sqlite.db
      .delete(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id));

    await this.logAudit(
      `merchant:${existing.merchantId}`,
      "payment_link.deleted",
      "payment_link",
      id,
      `Deleted unused payment link ${existing.code}`,
    );

    return { deleted: true, id };
  }

  @Get("payment-links/public/:code")
  async getPublicPaymentLink(@Param("code") code: string) {
    const [link] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.code, code.trim()))
      .limit(1);
    if (!link) {
      throw new NotFoundException("Payment link not found");
    }
    const [[merchant], [provider]] = await Promise.all([
      this.sqlite.db
        .select({
          id: sqliteMerchants.id,
          name: sqliteMerchants.name,
          city: sqliteMerchants.city,
          status: sqliteMerchants.status,
        })
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, link.merchantId))
        .limit(1),
      this.sqlite.db
        .select()
        .from(sqlitePaymentProviders)
        .where(eq(sqlitePaymentProviders.code, link.requestedProviderCode))
        .limit(1),
    ]);
    const availability = evaluatePaymentLinkAvailability({
      linkStatus: link.status,
      merchantStatus: merchant?.status ?? "pending",
      providerStatus: provider?.status ?? null,
      providerSupportsDirectApi: provider?.supportsDirectApi ?? 0,
      providerSupportsRedirect: provider?.supportsRedirect ?? 0,
      interactionMode: link.interactionMode,
      maxUses: link.maxUses,
      usedCount: link.usedCount,
      expiresAt: link.expiresAt,
    });

    return {
      link: {
        id: link.id,
        code: link.code,
        title: link.title,
        description: link.description,
        amountMinor: link.amountMinor,
        currency: link.currency,
        interactionMode: link.interactionMode,
        providerCode: link.requestedProviderCode,
        providerDisplayName:
          provider?.displayName ?? link.requestedProviderCode,
        maxUses: link.maxUses,
        usedCount: link.usedCount,
        expiresAt: link.expiresAt,
      },
      merchant: {
        name: merchant?.name ?? "Merchant",
        city: merchant?.city ?? "",
      },
      availability,
      isSandbox: true,
    };
  }

  @Post("payment-links/public/:code/checkout")
  @HttpCode(201)
  async checkoutFromPaymentLink(
    @Param("code") code: string,
    @Body() body: { customerRef?: string; checkoutKey?: string },
  ) {
    const [link] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.code, code.trim()))
      .limit(1);
    if (!link) {
      throw new NotFoundException("Payment link not found");
    }

    const checkoutKey = (body.checkoutKey ?? "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 48);
    const idempotencyKey = checkoutKey
      ? `plink:${link.id}:${checkoutKey}`
      : `plink:${link.id}:${randomUUID().slice(0, 10)}`;

    const [existingIntent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.idempotencyKey, idempotencyKey))
      .limit(1);
    if (existingIntent) {
      const expUnix = Math.floor(Date.now() / 1000) + 900;
      const { token } = this.signQrToken({
        intentId: existingIntent.id,
        amountMinor: existingIntent.amountMinor,
        currency: existingIntent.currency,
        expUnix,
      });
      return {
        intentId: existingIntent.id,
        token,
        checkoutUrl: `/pay/${encodeURIComponent(existingIntent.id)}?t=${encodeURIComponent(token)}`,
        expiresAt: new Date(expUnix * 1000).toISOString(),
        replayed: true,
      };
    }

    const [[merchant], [provider]] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, link.merchantId))
        .limit(1),
      this.sqlite.db
        .select()
        .from(sqlitePaymentProviders)
        .where(eq(sqlitePaymentProviders.code, link.requestedProviderCode))
        .limit(1),
    ]);

    const availability = evaluatePaymentLinkAvailability({
      linkStatus: link.status,
      merchantStatus: merchant?.status ?? "pending",
      providerStatus: provider?.status ?? null,
      providerSupportsDirectApi: provider?.supportsDirectApi ?? 0,
      providerSupportsRedirect: provider?.supportsRedirect ?? 0,
      interactionMode: link.interactionMode,
      maxUses: link.maxUses,
      usedCount: link.usedCount,
      expiresAt: link.expiresAt,
    });
    if (!availability.available || !merchant || !provider) {
      throw new ConflictException(
        availability.reason ?? "Payment link is currently unavailable",
      );
    }

    const now = new Date().toISOString();
    const intentId = `pi_${randomUUID().slice(0, 8)}`;
    const attemptId = `pa_${randomUUID().slice(0, 8)}`;
    const providerRef = `${provider.code.slice(0, 3).toUpperCase()}-LNK-${randomBytes(3).toString("hex").toUpperCase()}`;
    const customerRef = (body.customerRef ?? "").trim().slice(0, 80) || null;

    await this.sqlite.db.insert(sqlitePaymentIntents).values({
      id: intentId,
      merchantId: merchant.id,
      idempotencyKey,
      amountMinor: link.amountMinor,
      currency: link.currency,
      status: "pending",
      description: `${link.title} (Pay Link ${link.code})`.slice(0, 240),
      interactionMode: link.interactionMode,
      requestedProviderCode: provider.code,
      customerRef,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db.insert(sqlitePaymentAttempts).values({
      id: attemptId,
      paymentIntentId: intentId,
      merchantId: merchant.id,
      providerCode: provider.code,
      attemptNumber: 1,
      status: "pending",
      providerReference: providerRef,
      failureCode: null,
      failureMessage: null,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `obx_${randomUUID().slice(0, 8)}`,
      eventType: "payment.attempt.requested",
      aggregateType: "payment_attempt",
      aggregateId: attemptId,
      status: "pending",
      attempts: 1,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });

    await this.sqlite.db
      .update(sqlitePaymentLinks)
      .set({
        usedCount: link.usedCount + 1,
        updatedAt: now,
      })
      .where(eq(sqlitePaymentLinks.id, link.id));

    const expUnix = Math.floor(Date.now() / 1000) + 900;
    const { token } = this.signQrToken({
      intentId,
      amountMinor: link.amountMinor,
      currency: link.currency,
      expUnix,
    });

    return {
      intentId,
      token,
      checkoutUrl: `/pay/${encodeURIComponent(intentId)}?t=${encodeURIComponent(token)}`,
      expiresAt: new Date(expUnix * 1000).toISOString(),
      replayed: false,
    };
  }

  @Get("ledger")
  async getClientLedger(@Query("merchantId") merchantId?: string) {
    return this.buildLedgerSummary(merchantId);
  }

  private async buildLedgerSummary(merchantId?: string) {
    const entries = merchantId
      ? await this.sqlite.db
          .select()
          .from(sqliteJournalEntries)
          .where(eq(sqliteJournalEntries.merchantId, merchantId))
          .orderBy(desc(sqliteJournalEntries.createdAt))
      : await this.sqlite.db
          .select()
          .from(sqliteJournalEntries)
          .orderBy(desc(sqliteJournalEntries.createdAt));

    const entryIds = entries.map((e) => e.id);
    const lines = entryIds.length
      ? await this.sqlite.db
          .select()
          .from(sqliteJournalLines)
          .where(inArray(sqliteJournalLines.journalEntryId, entryIds))
      : [];

    const balanceByCurrency: Record<
      string,
      { debitMinor: number; creditMinor: number; balanced: boolean }
    > = {};
    for (const line of lines) {
      const slot = (balanceByCurrency[line.currency] ??= {
        debitMinor: 0,
        creditMinor: 0,
        balanced: true,
      });
      if (line.direction === "debit") slot.debitMinor += line.amountMinor;
      else slot.creditMinor += line.amountMinor;
      slot.balanced = slot.debitMinor === slot.creditMinor;
    }

    return {
      balanceByCurrency,
      entries: entries.map((entry) => ({
        ...entry,
        lines: lines.filter((line) => line.journalEntryId === entry.id),
      })),
    };
  }

  // ---------------- SUPER ADMIN AUTH ----------------

  @Get("auth/status")
  async getAuthStatus() {
    return this.auth.getStatus();
  }

  @Post("auth/setup")
  async setupAdmin(@Body() body: { email?: string; password?: string }) {
    return this.auth.setupFirstAdmin(body.email ?? "", body.password ?? "");
  }

  @Post("auth/login")
  async loginAdmin(@Body() body: { password?: string }) {
    return this.auth.login(body.password ?? "");
  }

  @Post("auth/logout")
  async logoutAdmin(@Headers("authorization") authorization?: string) {
    return this.auth.logout(authorization);
  }

  @Get("auth/me")
  async getMe(@Headers("authorization") authorization?: string) {
    return this.auth.verifyAuthorization(authorization);
  }

  // ---------------- SUPER ADMIN PROTECTED ROUTES ----------------

  @Get("admin/overview")
  async getAdminOverview(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);

    const [
      merchants,
      providers,
      intents,
      attempts,
      outbox,
      batches,
      audit,
      refunds,
      settlementBatches,
      disputes,
    ] = await Promise.all([
      this.sqlite.db.select().from(sqliteMerchants),
      this.sqlite.db.select().from(sqlitePaymentProviders),
      this.sqlite.db.select().from(sqlitePaymentIntents),
      this.sqlite.db.select().from(sqlitePaymentAttempts),
      this.sqlite.db.select().from(sqliteTransactionalOutbox),
      this.sqlite.db.select().from(sqliteReconciliationBatches),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .orderBy(desc(sqliteAuditLogs.createdAt))
        .limit(8),
      this.sqlite.db.select().from(sqliteRefunds),
      this.sqlite.db.select().from(sqliteSettlementBatches),
      this.sqlite.db.select().from(sqliteDisputes),
    ]);

    const volumeByCurrency: Record<string, number> = {};
    for (const pi of intents) {
      if (pi.status === "succeeded") {
        volumeByCurrency[pi.currency] =
          (volumeByCurrency[pi.currency] ?? 0) + pi.amountMinor;
      }
    }

    const providerStats = providers.map((p) => {
      const pAttempts = attempts.filter((a) => a.providerCode === p.code);
      return {
        code: p.code,
        displayName: p.displayName,
        total: pAttempts.length,
        succeeded: pAttempts.filter((a) => a.status === "succeeded").length,
        unknown: pAttempts.filter((a) => a.status === "unknown").length,
        failed: pAttempts.filter((a) => a.status === "failed").length,
      };
    });

    return {
      environment: "local_sqlite_sandbox",
      sqliteFile: "apps/api/data/yemenpay-dev.sqlite",
      metrics: {
        totalMerchants: merchants.length,
        activeMerchants: merchants.filter((m) => m.status === "active").length,
        activeProviders: providers.filter((p) => p.status === "active").length,
        unresolvedAttempts: attempts.filter((a) =>
          ["created", "submitted", "pending", "unknown"].includes(a.status),
        ).length,
        unknownAttempts: attempts.filter((a) => a.status === "unknown").length,
        unknownRefunds: refunds.filter((r) =>
          ["unknown", "pending"].includes(r.status),
        ).length,
        pendingSettlements: settlementBatches.filter(
          (b) => b.status === "pending",
        ).length,
        openDisputes: disputes.filter((d) =>
          ["open", "evidence_submitted"].includes(d.status),
        ).length,
        deadLetterEvents: outbox.filter((o) => o.status === "dead").length,
        batchesNeedingReview: batches.filter((b) => b.status === "needs_review")
          .length,
        volumeByCurrency,
      },
      providerStats,
      recentAudit: audit,
    };
  }

  @Get("admin/merchants")
  async getAdminMerchants(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [merchants, intents, profiles] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .orderBy(sqliteMerchants.name),
      this.sqlite.db.select().from(sqlitePaymentIntents),
      this.sqlite.db.select().from(sqliteMerchantProfiles),
    ]);
    const profileMap = new Map(profiles.map((p) => [p.merchantId, p]));
    return {
      merchants: merchants.map((m) => {
        const mIntents = intents.filter((i) => i.merchantId === m.id);
        const prof = profileMap.get(m.id);
        return {
          ...m,
          paymentCount: mIntents.length,
          succeededYerMinor: mIntents
            .filter((i) => i.status === "succeeded" && i.currency === "YER")
            .reduce((acc, i) => acc + i.amountMinor, 0),
          kycTier: prof?.kycTier ?? "sandbox_tier_1",
          dailyLimitMinor: prof?.dailyLimitMinor ?? 10_000_000,
          supportEmail: prof?.supportEmail ?? null,
        };
      }),
    };
  }

  @Patch("admin/merchants/:id/limits")
  async updateAdminMerchantLimits(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body()
    body: {
      kycTier?: string;
      dailyLimitMinor?: number | string;
      reason?: string;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const validated = validateAdminLimitUpdate(body);
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }

    await this.getOrCreateMerchantProfile(id);
    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchantProfiles)
      .set({
        kycTier: validated.value.kycTier,
        dailyLimitMinor: validated.value.dailyLimitMinor,
        updatedAt: now,
      })
      .where(eq(sqliteMerchantProfiles.merchantId, id));

    await this.logAudit(
      session.actor,
      "merchant.limits_updated",
      "merchant_profile",
      id,
      `${validated.value.kycTier} (${validated.value.dailyLimitMinor} minor) · ${validated.value.reason}`,
    );

    return {
      merchantId: id,
      kycTier: validated.value.kycTier,
      dailyLimitMinor: validated.value.dailyLimitMinor,
      updatedAt: now,
    };
  }

  @Post("admin/merchants")
  async createMerchant(
    @Headers("authorization") authorization: string | undefined,
    @Body()
    body: {
      name?: string;
      businessType?: string;
      city?: string;
      status?: string;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const name = (body.name ?? "").trim();
    const businessType = (body.businessType ?? "").trim().toLowerCase();
    const city = (body.city ?? "").trim();
    const status = (body.status ?? "pending").trim();

    if (name.length < 3 || name.length > 100) {
      throw new BadRequestException(
        "Merchant name must be 3 to 100 characters",
      );
    }
    if (businessType.length < 2 || businessType.length > 40) {
      throw new BadRequestException("Business type is required");
    }
    if (city.length < 2 || city.length > 60) {
      throw new BadRequestException("City is required");
    }
    if (!["active", "pending"].includes(status)) {
      throw new BadRequestException(
        "Initial status must be 'pending' or 'active'",
      );
    }

    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 18);
    const id = `mrc_${slug || "shop"}_${randomBytes(2).toString("hex")}`;
    const now = new Date().toISOString();

    const record = {
      id,
      name,
      businessType,
      city,
      status,
      createdAt: now,
      updatedAt: now,
    };
    await this.sqlite.db.insert(sqliteMerchants).values(record);
    await this.logAudit(
      session.actor,
      "merchant.onboarded",
      "merchant",
      id,
      `Onboarded merchant '${name}' (${city}, ${businessType}) as ${status}`,
    );
    return { merchant: record };
  }

  @Patch("admin/merchants/:id/status")
  async updateMerchantStatus(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { status?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const status = (body.status ?? "").trim();
    if (!["active", "pending", "suspended"].includes(status)) {
      throw new BadRequestException("Invalid merchant status");
    }
    const reason = (body.reason ?? "").trim();
    if (reason.length < 8) {
      throw new BadRequestException(
        "Provide an audit reason of at least 8 characters",
      );
    }
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException("Merchant not found");

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchants)
      .set({ status, updatedAt: now })
      .where(eq(sqliteMerchants.id, id));
    await this.logAudit(
      session.actor,
      `merchant.status_${status}`,
      "merchant",
      id,
      reason,
    );
    return { id, status, updatedAt: now };
  }

  @Get("admin/merchants/:id")
  async getAdminMerchantDetail(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, id))
      .limit(1);
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }

    const [profile, payments, links, providers, auditLogs] = await Promise.all([
      this.getOrCreateMerchantProfile(id),
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.merchantId, id))
        .orderBy(desc(sqlitePaymentIntents.createdAt))
        .limit(30),
      this.sqlite.db
        .select()
        .from(sqlitePaymentLinks)
        .where(eq(sqlitePaymentLinks.merchantId, id))
        .orderBy(desc(sqlitePaymentLinks.createdAt)),
      this.sqlite.db.select().from(sqlitePaymentProviders),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .orderBy(desc(sqliteAuditLogs.createdAt))
        .limit(100),
    ]);

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayVolumeMinor = payments
      .filter(
        (i) =>
          i.status === "succeeded" &&
          i.currency === profile.defaultCurrency &&
          i.createdAt.startsWith(todayPrefix),
      )
      .reduce((acc, i) => acc + i.amountMinor, 0);

    const providerMap = new Map(providers.map((p) => [p.code, p]));
    const merchantAudit = auditLogs
      .filter((a) => a.entityId === id || a.actor === `merchant:${id}`)
      .slice(0, 25);

    return {
      merchant: {
        ...merchant,
        paymentCount: payments.length,
        succeededYerMinor: payments
          .filter((i) => i.status === "succeeded" && i.currency === "YER")
          .reduce((acc, i) => acc + i.amountMinor, 0),
        kycTier: profile.kycTier,
        dailyLimitMinor: profile.dailyLimitMinor,
        supportEmail: profile.supportEmail,
      },
      profile,
      utilization: evaluateDailyLimitUtilization({
        todayVolumeMinor,
        dailyLimitMinor: profile.dailyLimitMinor,
      }),
      paymentLinks: links.map((l) => ({
        ...l,
        providerDisplayName:
          providerMap.get(l.requestedProviderCode)?.displayName ??
          l.requestedProviderCode,
      })),
      recentPayments: payments,
      auditLogs: merchantAudit,
    };
  }

  @Patch("admin/merchants/:id")
  async updateAdminMerchant(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      city?: string;
      businessType?: string;
      status?: string;
      kycTier?: string;
      dailyLimitMinor?: number | string;
      reason?: string;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const [existing] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Merchant not found");
    }

    const validated = validateAdminMerchantUpdate(body);
    if (!validated.ok) {
      throw new BadRequestException(validated.error);
    }

    await this.getOrCreateMerchantProfile(id);
    const now = new Date().toISOString();

    await this.sqlite.db
      .update(sqliteMerchants)
      .set({
        name: validated.value.name,
        city: validated.value.city,
        businessType: validated.value.businessType,
        status: validated.value.status,
        updatedAt: now,
      })
      .where(eq(sqliteMerchants.id, id));

    await this.sqlite.db
      .update(sqliteMerchantProfiles)
      .set({
        kycTier: validated.value.kycTier,
        dailyLimitMinor: validated.value.dailyLimitMinor,
        updatedAt: now,
      })
      .where(eq(sqliteMerchantProfiles.merchantId, id));

    await this.logAudit(
      session.actor,
      "merchant.updated",
      "merchant",
      id,
      `${validated.value.status} · ${validated.value.kycTier} · ${validated.value.reason}`,
    );

    return this.getAdminMerchantDetail(authorization, id);
  }

  @Get("admin/payment-links")
  async getAdminPaymentLinks(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [links, merchants, providers] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqlitePaymentLinks)
        .orderBy(desc(sqlitePaymentLinks.createdAt)),
      this.sqlite.db.select().from(sqliteMerchants),
      this.sqlite.db.select().from(sqlitePaymentProviders),
    ]);
    const merchantMap = new Map(merchants.map((m) => [m.id, m]));
    const providerMap = new Map(providers.map((p) => [p.code, p]));
    return {
      links: links.map((l) => ({
        ...l,
        merchantName: merchantMap.get(l.merchantId)?.name ?? l.merchantId,
        providerDisplayName:
          providerMap.get(l.requestedProviderCode)?.displayName ??
          l.requestedProviderCode,
      })),
    };
  }

  @Patch("admin/payment-links/:id/status")
  async updateAdminPaymentLinkStatus(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { status?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const status = (body.status ?? "").trim();
    if (!["active", "suspended"].includes(status)) {
      throw new BadRequestException("Status must be 'active' or 'suspended'");
    }
    const reason = (body.reason ?? "").trim();
    if (reason.length < 8) {
      throw new BadRequestException(
        "Provide an audit reason of at least 8 characters",
      );
    }
    const [existing] = await this.sqlite.db
      .select()
      .from(sqlitePaymentLinks)
      .where(eq(sqlitePaymentLinks.id, id))
      .limit(1);
    if (!existing) {
      throw new NotFoundException("Payment link not found");
    }
    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentLinks)
      .set({ status, updatedAt: now })
      .where(eq(sqlitePaymentLinks.id, id));
    await this.logAudit(
      session.actor,
      `payment_link.status_${status}`,
      "payment_link",
      id,
      reason,
    );
    return { id, status, updatedAt: now };
  }

  @Get("admin/providers")
  async getAdminProviders(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const providers = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .orderBy(sqlitePaymentProviders.priority);
    const attempts = await this.sqlite.db.select().from(sqlitePaymentAttempts);
    return {
      providers: providers.map((p) => ({
        ...p,
        attemptCount: attempts.filter((a) => a.providerCode === p.code).length,
        unknownCount: attempts.filter(
          (a) => a.providerCode === p.code && a.status === "unknown",
        ).length,
      })),
    };
  }

  @Patch("admin/providers/:id/status")
  async updateProviderStatus(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { status?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const status = (body.status ?? "").trim();
    if (!["active", "inactive"].includes(status)) {
      throw new BadRequestException("Invalid provider status");
    }
    const reason = (body.reason ?? "Updated via super admin console").trim();
    const [existing] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException("Provider not found");

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentProviders)
      .set({ status, updatedAt: now })
      .where(eq(sqlitePaymentProviders.id, id));
    await this.logAudit(
      session.actor,
      `provider.status_${status}`,
      "payment_provider",
      existing.code,
      reason,
    );
    return { id, status, updatedAt: now };
  }

  @Patch("admin/providers/:id/priority")
  async updateProviderPriority(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { priority?: number | string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const priority = Number(body.priority);
    if (!Number.isSafeInteger(priority) || priority < 1 || priority > 999) {
      throw new BadRequestException(
        "Priority must be an integer from 1 to 999",
      );
    }
    const [existing] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException("Provider not found");

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentProviders)
      .set({ priority, updatedAt: now })
      .where(eq(sqlitePaymentProviders.id, id));
    await this.logAudit(
      session.actor,
      "provider.priority_updated",
      "payment_provider",
      existing.code,
      (
        body.reason ??
        `Priority changed from ${existing.priority} to ${priority}`
      ).trim(),
    );
    return { id, priority, updatedAt: now };
  }

  @Get("admin/payments/unresolved")
  async getUnresolvedAttempts(
    @Headers("authorization") authorization?: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const attempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(
        inArray(sqlitePaymentAttempts.status, [
          "created",
          "submitted",
          "pending",
          "unknown",
        ]),
      )
      .orderBy(desc(sqlitePaymentAttempts.updatedAt));

    const intents = await this.sqlite.db.select().from(sqlitePaymentIntents);
    const merchants = await this.sqlite.db.select().from(sqliteMerchants);
    const intentMap = new Map(intents.map((i) => [i.id, i]));
    const merchantMap = new Map(merchants.map((m) => [m.id, m]));

    return {
      attempts: attempts.map((a) => {
        const intent = intentMap.get(a.paymentIntentId);
        const merchant = merchantMap.get(a.merchantId);
        return {
          ...a,
          amountMinor: intent?.amountMinor ?? 0,
          currency: intent?.currency ?? "YER",
          description: intent?.description ?? null,
          merchantName: merchant?.name ?? a.merchantId,
        };
      }),
    };
  }

  @Get("admin/attempts/:id/notes")
  async getAttemptNotes(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const notes = await this.sqlite.db
      .select()
      .from(sqliteOperatorCaseNotes)
      .where(eq(sqliteOperatorCaseNotes.paymentAttemptId, id))
      .orderBy(desc(sqliteOperatorCaseNotes.createdAt));
    return { notes };
  }

  @Post("admin/attempts/:id/notes")
  async addAttemptNote(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { note?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const note = (body.note ?? "").trim();
    if (note.length < 5 || note.length > 1000) {
      throw new BadRequestException("Case note must be 5 to 1000 characters");
    }
    const [attempt] = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.id, id))
      .limit(1);
    if (!attempt) throw new NotFoundException("Payment attempt not found");

    const now = new Date().toISOString();
    const record = {
      id: `note_${randomUUID().slice(0, 8)}`,
      paymentAttemptId: id,
      author: session.actor,
      note,
      createdAt: now,
    };
    await this.sqlite.db.insert(sqliteOperatorCaseNotes).values(record);
    await this.logAudit(
      session.actor,
      "attempt.note_added",
      "payment_attempt",
      id,
      note.slice(0, 120),
    );
    return { note: record };
  }

  @Post("admin/attempts/:id/reconcile")
  async reconcileAttempt(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { resolution?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const resolution = (body.resolution ?? "").trim();
    if (!["succeeded", "failed"].includes(resolution)) {
      throw new BadRequestException(
        "Resolution must be 'succeeded' or 'failed'",
      );
    }
    const reason = (body.reason ?? "").trim();
    if (reason.length < 12) {
      throw new BadRequestException(
        "Reconciliation reason must be at least 12 characters",
      );
    }

    const [attempt] = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.id, id))
      .limit(1);
    if (!attempt) throw new NotFoundException("Payment attempt not found");
    if (
      !["pending", "unknown", "submitted", "created"].includes(attempt.status)
    ) {
      throw new BadRequestException("Attempt is already in a terminal state");
    }

    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, attempt.paymentIntentId))
      .limit(1);
    if (!intent) throw new NotFoundException("Payment intent not found");

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqlitePaymentAttempts)
      .set({
        status: resolution,
        failureCode:
          resolution === "failed" ? "OPERATOR_CONFIRMED_FAILED" : null,
        failureMessage: resolution === "failed" ? reason : null,
        updatedAt: now,
      })
      .where(eq(sqlitePaymentAttempts.id, id));

    await this.sqlite.db
      .update(sqlitePaymentIntents)
      .set({ status: resolution, updatedAt: now })
      .where(eq(sqlitePaymentIntents.id, intent.id));

    await this.sqlite.db.insert(sqliteOperatorCaseNotes).values({
      id: `note_${randomUUID().slice(0, 8)}`,
      paymentAttemptId: id,
      author: session.actor,
      note: `Manual reconciliation -> ${resolution}: ${reason}`,
      createdAt: now,
    });

    if (resolution === "succeeded") {
      await this.postBalancedMemoEntry({
        merchantId: intent.merchantId,
        paymentIntentId: intent.id,
        paymentAttemptId: attempt.id,
        providerCode: attempt.providerCode,
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        memo: `Reconciled memorandum posting for ${intent.id} by ${session.actor}`,
      });
      await this.enqueueMerchantWebhooks(
        intent.merchantId,
        "payment.succeeded",
      );
    } else {
      await this.enqueueMerchantWebhooks(intent.merchantId, "payment.failed");
    }

    await this.logAudit(
      session.actor,
      `attempt.reconciled_${resolution}`,
      "payment_attempt",
      id,
      reason,
    );
    return { id, paymentIntentId: intent.id, status: resolution };
  }

  @Get("admin/reconciliation/batches")
  async getReconciliationBatches(
    @Headers("authorization") authorization?: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const batches = await this.sqlite.db
      .select()
      .from(sqliteReconciliationBatches)
      .orderBy(desc(sqliteReconciliationBatches.createdAt));
    return { batches };
  }

  @Post("admin/reconciliation/batches")
  async importReconciliationBatch(
    @Headers("authorization") authorization: string | undefined,
    @Body()
    body: {
      providerCode?: string;
      statementDate?: string;
      currency?: string;
      items?: Array<{
        providerReference?: string;
        providerAmountMinor?: number | string;
      }>;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const providerCode = (body.providerCode ?? "").trim();
    const statementDate = (
      body.statementDate || new Date().toISOString().slice(0, 10)
    ).trim();
    const currency = (body.currency ?? "YER").trim().toUpperCase();

    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new BadRequestException("Unsupported currency");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(statementDate)) {
      throw new BadRequestException("statementDate must be YYYY-MM-DD");
    }
    const [provider] = await this.sqlite.db
      .select()
      .from(sqlitePaymentProviders)
      .where(eq(sqlitePaymentProviders.code, providerCode))
      .limit(1);
    if (!provider) {
      throw new BadRequestException("Unknown provider code");
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 200) {
      throw new BadRequestException("Provide between 1 and 200 statement rows");
    }

    const allAttempts = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.providerCode, providerCode));
    const allIntents = await this.sqlite.db.select().from(sqlitePaymentIntents);
    const intentMap = new Map(allIntents.map((i) => [i.id, i]));
    const attemptByRef = new Map(
      allAttempts
        .filter((a) => Boolean(a.providerReference))
        .map((a) => [a.providerReference as string, a]),
    );

    const batchId = `rec_batch_${randomUUID().slice(0, 8)}`;
    const parsedRows: Array<{
      id: string;
      batchId: string;
      paymentAttemptId: string | null;
      providerReference: string;
      providerAmountMinor: number;
      internalAmountMinor: number | null;
      currency: string;
      matchStatus: string;
      reviewDecision: string | null;
      reviewNote: string | null;
      reviewedAt: string | null;
    }> = [];

    let matchedCount = 0;
    let mismatchCount = 0;
    const now = new Date().toISOString();

    for (const row of rawItems) {
      const ref = (row.providerReference ?? "").trim();
      const amount = Number(row.providerAmountMinor);
      if (!ref || ref.length > 120) {
        throw new BadRequestException(
          "Every statement row must include a valid providerReference",
        );
      }
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new BadRequestException(
          `Invalid integer minor amount for reference '${ref}'`,
        );
      }

      const attempt = attemptByRef.get(ref);
      const intent = attempt
        ? intentMap.get(attempt.paymentIntentId)
        : undefined;
      const internalAmountMinor = intent ? intent.amountMinor : null;
      let matchStatus = "missing_internal";

      if (attempt && intent) {
        if (attempt.status === "unknown" || attempt.status === "pending") {
          matchStatus = "needs_review";
          mismatchCount += 1;
        } else if (
          intent.currency === currency &&
          intent.amountMinor === amount
        ) {
          matchStatus = "matched";
          matchedCount += 1;
        } else {
          matchStatus = "amount_mismatch";
          mismatchCount += 1;
        }
      } else {
        mismatchCount += 1;
      }

      parsedRows.push({
        id: `rec_item_${randomUUID().slice(0, 8)}`,
        batchId,
        paymentAttemptId: attempt?.id ?? null,
        providerReference: ref,
        providerAmountMinor: amount,
        internalAmountMinor,
        currency,
        matchStatus,
        reviewDecision: matchStatus === "matched" ? "approved_match" : null,
        reviewNote:
          matchStatus === "matched" ? "Auto-matched on statement import" : null,
        reviewedAt: matchStatus === "matched" ? now : null,
      });
    }

    const batchStatus = mismatchCount === 0 ? "completed" : "needs_review";
    const batchRecord = {
      id: batchId,
      providerCode,
      statementDate,
      currency,
      totalItems: parsedRows.length,
      matchedCount,
      mismatchCount,
      status: batchStatus,
      createdAt: now,
    };

    await this.sqlite.db
      .insert(sqliteReconciliationBatches)
      .values(batchRecord);
    await this.sqlite.db.insert(sqliteReconciliationItems).values(parsedRows);
    await this.logAudit(
      session.actor,
      "reconciliation.batch_imported",
      "reconciliation_batch",
      batchId,
      `Imported ${parsedRows.length} rows for ${providerCode} (${matchedCount} matched, ${mismatchCount} needing review)`,
    );

    return { batch: batchRecord, items: parsedRows };
  }

  @Get("admin/reconciliation/batches/:id")
  async getReconciliationBatchDetail(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [batch] = await this.sqlite.db
      .select()
      .from(sqliteReconciliationBatches)
      .where(eq(sqliteReconciliationBatches.id, id))
      .limit(1);
    if (!batch) throw new NotFoundException("Reconciliation batch not found");

    const items = await this.sqlite.db
      .select()
      .from(sqliteReconciliationItems)
      .where(eq(sqliteReconciliationItems.batchId, id));
    return { batch, items };
  }

  @Post("admin/reconciliation/items/:id/review")
  async reviewReconciliationItem(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { decision?: string; note?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const decision = (body.decision ?? "").trim();
    if (
      !["approved_match", "escalated", "adjustment_required"].includes(decision)
    ) {
      throw new BadRequestException("Invalid review decision");
    }
    const note = (body.note ?? "").trim();
    if (note.length < 8) {
      throw new BadRequestException(
        "Review note must be at least 8 characters",
      );
    }
    const [item] = await this.sqlite.db
      .select()
      .from(sqliteReconciliationItems)
      .where(eq(sqliteReconciliationItems.id, id))
      .limit(1);
    if (!item) throw new NotFoundException("Reconciliation item not found");

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteReconciliationItems)
      .set({ reviewDecision: decision, reviewNote: note, reviewedAt: now })
      .where(eq(sqliteReconciliationItems.id, id));

    const siblingItems = await this.sqlite.db
      .select()
      .from(sqliteReconciliationItems)
      .where(eq(sqliteReconciliationItems.batchId, item.batchId));
    const unresolvedMismatches = siblingItems.filter(
      (i) => i.matchStatus !== "matched" && !i.reviewDecision,
    ).length;
    if (unresolvedMismatches === 0) {
      await this.sqlite.db
        .update(sqliteReconciliationBatches)
        .set({ status: "completed" })
        .where(eq(sqliteReconciliationBatches.id, item.batchId));
    }

    await this.logAudit(
      session.actor,
      `reconciliation.item_${decision}`,
      "reconciliation_item",
      id,
      note,
    );
    return { id, decision, reviewedAt: now };
  }

  @Get("admin/outbox")
  async getAdminOutbox(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [events, deliveries] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteTransactionalOutbox)
        .orderBy(desc(sqliteTransactionalOutbox.updatedAt)),
      this.sqlite.db
        .select()
        .from(sqliteWebhookDeliveries)
        .orderBy(desc(sqliteWebhookDeliveries.createdAt)),
    ]);
    return { events, deliveries };
  }

  @Post("admin/outbox/:id/replay")
  async replayOutboxEvent(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const [event] = await this.sqlite.db
      .select()
      .from(sqliteTransactionalOutbox)
      .where(eq(sqliteTransactionalOutbox.id, id))
      .limit(1);
    if (!event) {
      throw new NotFoundException("Outbox event not found");
    }

    // Never blindly replay a payment attempt whose provider outcome is unknown.
    if (event.aggregateType === "payment_attempt") {
      const [attempt] = await this.sqlite.db
        .select()
        .from(sqlitePaymentAttempts)
        .where(eq(sqlitePaymentAttempts.id, event.aggregateId))
        .limit(1);
      if (
        attempt &&
        ["created", "submitted", "pending", "unknown"].includes(attempt.status)
      ) {
        throw new ConflictException(
          `Blocked: attempt '${attempt.id}' is in '${attempt.status}' state. Reconcile manually instead of replaying.`,
        );
      }
    }

    const now = new Date().toISOString();
    const nextAttempts = event.attempts + 1;
    await this.sqlite.db
      .update(sqliteTransactionalOutbox)
      .set({
        status: "completed",
        attempts: nextAttempts,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(sqliteTransactionalOutbox.id, id));

    if (event.aggregateType === "webhook_delivery") {
      await this.sqlite.db
        .update(sqliteWebhookDeliveries)
        .set({
          status: "delivered",
          responseCode: 200,
          attempts: nextAttempts,
        })
        .where(eq(sqliteWebhookDeliveries.id, event.aggregateId));
    }

    await this.logAudit(
      session.actor,
      "outbox.event_replayed",
      "transactional_outbox",
      id,
      `Replayed ${event.eventType} for ${event.aggregateType}:${event.aggregateId}`,
    );

    return {
      id,
      status: "completed",
      attempts: nextAttempts,
      updatedAt: now,
    };
  }

  @Get("admin/refunds")
  async getAdminRefunds(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [refunds, merchants, intents] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteRefunds)
        .orderBy(desc(sqliteRefunds.createdAt)),
      this.sqlite.db.select().from(sqliteMerchants),
      this.sqlite.db.select().from(sqlitePaymentIntents),
    ]);
    const merchantMap = new Map(merchants.map((m) => [m.id, m.name]));
    const intentMap = new Map(intents.map((i) => [i.id, i]));
    return {
      refunds: refunds.map((r) => ({
        ...r,
        merchantName: merchantMap.get(r.merchantId) ?? r.merchantId,
        intentAmountMinor: intentMap.get(r.paymentIntentId)?.amountMinor ?? 0,
      })),
    };
  }

  @Get("admin/refunds/:id")
  async getAdminRefundDetail(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [refund] = await this.sqlite.db
      .select()
      .from(sqliteRefunds)
      .where(eq(sqliteRefunds.id, id))
      .limit(1);
    if (!refund) throw new NotFoundException("Refund not found");

    const [merchant, intent, journalEntries, auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, refund.merchantId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.id, refund.paymentIntentId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqliteJournalEntries)
        .where(eq(sqliteJournalEntries.paymentIntentId, refund.paymentIntentId))
        .orderBy(desc(sqliteJournalEntries.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      refund: {
        ...refund,
        merchantName: merchant?.name ?? refund.merchantId,
        intentAmountMinor: intent?.amountMinor ?? 0,
      },
      intent,
      journalEntries,
      auditLogs,
    };
  }

  @Post("admin/refunds/:id/reconcile")
  async reconcileRefund(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { resolution?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const resolution = (body.resolution ?? "").trim();
    if (!["succeeded", "failed"].includes(resolution)) {
      throw new BadRequestException(
        "Resolution must be 'succeeded' or 'failed'",
      );
    }
    const reason = (body.reason ?? "").trim();
    if (reason.length < 12) {
      throw new BadRequestException(
        "Reconciliation reason must be at least 12 characters",
      );
    }

    const [refund] = await this.sqlite.db
      .select()
      .from(sqliteRefunds)
      .where(eq(sqliteRefunds.id, id))
      .limit(1);
    if (!refund) throw new NotFoundException("Refund not found");
    if (!["unknown", "pending"].includes(refund.status)) {
      throw new BadRequestException("Refund is already in a terminal state");
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteRefunds)
      .set({
        status: resolution,
        failureMessage: resolution === "failed" ? reason : null,
        updatedAt: now,
      })
      .where(eq(sqliteRefunds.id, id));

    await this.sqlite.db
      .update(sqliteTransactionalOutbox)
      .set({
        status: "completed",
        lastError: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(sqliteTransactionalOutbox.aggregateType, "refund"),
          eq(sqliteTransactionalOutbox.aggregateId, id),
        ),
      );

    if (resolution === "succeeded") {
      await this.postReversingMemoEntry({
        merchantId: refund.merchantId,
        paymentIntentId: refund.paymentIntentId,
        paymentAttemptId: refund.paymentAttemptId,
        providerCode: refund.providerCode,
        refundId: refund.id,
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        memo: `Reconciled reversing memo for refund ${refund.id} by ${session.actor}`,
      });
      await this.enqueueMerchantWebhooks(refund.merchantId, "payment.refunded");
    }

    await this.logAudit(
      session.actor,
      `refund.reconciled_${resolution}`,
      "refund",
      id,
      reason,
    );

    return { id, status: resolution, updatedAt: now };
  }

  @Get("admin/settlements")
  async getAdminSettlements(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [batches, balances, merchants, payoutAccounts] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteSettlementBatches)
        .orderBy(desc(sqliteSettlementBatches.createdAt)),
      this.computeMerchantBalances(),
      this.sqlite.db.select().from(sqliteMerchants),
      this.sqlite.db
        .select()
        .from(sqliteMerchantPayoutAccounts)
        .orderBy(desc(sqliteMerchantPayoutAccounts.isDefault)),
    ]);
    const merchantMap = new Map(merchants.map((m) => [m.id, m.name]));
    return {
      batches: batches.map((b) => ({
        ...b,
        merchantName: merchantMap.get(b.merchantId) ?? b.merchantId,
      })),
      balances: balances.map((bal) => ({
        ...bal,
        merchantName: merchantMap.get(bal.merchantId) ?? bal.merchantId,
      })),
      payoutAccounts: payoutAccounts.map((acc) => ({
        ...acc,
        merchantName: merchantMap.get(acc.merchantId) ?? acc.merchantId,
      })),
    };
  }

  @Get("admin/settlements/batches/:id")
  async getAdminSettlementBatchDetail(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [batch] = await this.sqlite.db
      .select()
      .from(sqliteSettlementBatches)
      .where(eq(sqliteSettlementBatches.id, id))
      .limit(1);
    if (!batch) throw new NotFoundException("Settlement batch not found");

    const [merchant, auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, batch.merchantId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      batch: {
        ...batch,
        merchantName: merchant?.name ?? batch.merchantId,
      },
      auditLogs,
    };
  }

  @Post("admin/settlements")
  async createSettlementBatch(
    @Headers("authorization") authorization: string | undefined,
    @Body()
    body: {
      merchantId?: string;
      currency?: string;
      payoutAccountId?: string;
      destinationLabel?: string;
      notes?: string;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const merchantId = (body.merchantId ?? "").trim();
    const currency = (body.currency ?? "YER").trim().toUpperCase();
    const payoutAccountId = (body.payoutAccountId ?? "").trim();
    let destinationLabel = (body.destinationLabel ?? "").trim();
    const notes = (body.notes ?? "").trim().slice(0, 240) || null;

    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new BadRequestException("Unsupported currency");
    }
    if (payoutAccountId) {
      const [acc] = await this.sqlite.db
        .select()
        .from(sqliteMerchantPayoutAccounts)
        .where(eq(sqliteMerchantPayoutAccounts.id, payoutAccountId))
        .limit(1);
      if (!acc || acc.merchantId !== merchantId || acc.currency !== currency) {
        throw new BadRequestException(
          "Selected payout account does not match merchant and currency",
        );
      }
      if (acc.status !== "verified") {
        throw new ConflictException(
          `Payout account '${acc.accountLabel}' is not verified (status: '${acc.status}').`,
        );
      }
      destinationLabel = acc.accountLabel;
    }

    if (destinationLabel.length < 4 || destinationLabel.length > 120) {
      throw new BadRequestException(
        "Provide a verified payout account or destination label (4 to 120 characters)",
      );
    }
    const [merchant] = await this.sqlite.db
      .select()
      .from(sqliteMerchants)
      .where(eq(sqliteMerchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }

    const balances = await this.computeMerchantBalances(merchantId);
    const slot = balances.find((b) => b.currency === currency);
    if (!slot || slot.availableMinor <= 0) {
      throw new BadRequestException(
        `No positive unbatched clearing balance available for ${merchant.name} in ${currency}.`,
      );
    }
    if (slot.unknownRefundCount > 0) {
      throw new ConflictException(
        `Merchant has ${slot.unknownRefundCount} unresolved unknown refund(s) in ${currency}. Reconcile them before generating a settlement batch.`,
      );
    }

    const id = `stl_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const record = {
      id,
      merchantId: merchant.id,
      currency,
      grossAmountMinor: slot.availableMinor,
      refundAmountMinor: 0,
      netAmountMinor: slot.availableMinor,
      paymentCount: slot.succeededPaymentCount,
      status: "pending",
      destinationLabel,
      settlementRef: null,
      notes,
      createdAt: now,
      settledAt: null,
    };

    await this.sqlite.db.insert(sqliteSettlementBatches).values(record);
    await this.logAudit(
      session.actor,
      "settlement.batch_created",
      "settlement_batch",
      id,
      `Created pending batch of ${record.netAmountMinor} ${currency} for ${merchant.name}`,
    );

    return { batch: record };
  }

  @Get("admin/payout-accounts")
  async getAdminPayoutAccounts(
    @Headers("authorization") authorization?: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [accounts, merchants] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchantPayoutAccounts)
        .orderBy(desc(sqliteMerchantPayoutAccounts.createdAt)),
      this.sqlite.db
        .select({ id: sqliteMerchants.id, name: sqliteMerchants.name })
        .from(sqliteMerchants),
    ]);
    const merchantMap = new Map(merchants.map((m) => [m.id, m.name]));
    return {
      accounts: accounts.map((a) => ({
        ...a,
        merchantName: merchantMap.get(a.merchantId) ?? a.merchantId,
      })),
    };
  }

  @Patch("admin/payout-accounts/:id/status")
  async updateAdminPayoutAccountStatus(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { status?: string; reason?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const nextStatus = (body.status ?? "").trim();
    const reason = (body.reason ?? "").trim();
    if (nextStatus !== "verified" && nextStatus !== "suspended") {
      throw new BadRequestException("status must be 'verified' or 'suspended'");
    }
    if (reason.length < 8 || reason.length > 240) {
      throw new BadRequestException(
        "Provide an audit reason of at least 8 characters",
      );
    }

    const [account] = await this.sqlite.db
      .select()
      .from(sqliteMerchantPayoutAccounts)
      .where(eq(sqliteMerchantPayoutAccounts.id, id))
      .limit(1);
    if (!account) {
      throw new NotFoundException("Payout account not found");
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteMerchantPayoutAccounts)
      .set({
        status: nextStatus,
        isDefault: nextStatus === "suspended" ? 0 : account.isDefault,
        updatedAt: now,
      })
      .where(eq(sqliteMerchantPayoutAccounts.id, id));

    await this.logAudit(
      session.actor,
      `payout_account.${nextStatus}`,
      "payout_account",
      id,
      reason,
    );

    return { id, status: nextStatus, updatedAt: now };
  }

  @Post("admin/settlements/:id/settle")
  async settleBatch(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { settlementRef?: string; notes?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const settlementRef = (body.settlementRef ?? "").trim();
    if (settlementRef.length < 4 || settlementRef.length > 80) {
      throw new BadRequestException(
        "Provide a bank or wallet settlement reference (4 to 80 characters)",
      );
    }

    const [batch] = await this.sqlite.db
      .select()
      .from(sqliteSettlementBatches)
      .where(eq(sqliteSettlementBatches.id, id))
      .limit(1);
    if (!batch) {
      throw new NotFoundException("Settlement batch not found");
    }
    if (batch.status !== "pending") {
      throw new BadRequestException(
        `Settlement batch is already '${batch.status}'`,
      );
    }

    const now = new Date().toISOString();
    const note = (body.notes ?? "").trim().slice(0, 240) || batch.notes;
    await this.sqlite.db
      .update(sqliteSettlementBatches)
      .set({
        status: "settled",
        settlementRef,
        notes: note,
        settledAt: now,
      })
      .where(eq(sqliteSettlementBatches.id, id));

    await this.postSettlementMemoEntry({
      merchantId: batch.merchantId,
      settlementId: batch.id,
      amountMinor: batch.netAmountMinor,
      currency: batch.currency,
      memo: `Settlement memorandum posting for batch ${batch.id} (${settlementRef}) by ${session.actor}`,
    });

    await this.logAudit(
      session.actor,
      "settlement.batch_settled",
      "settlement_batch",
      id,
      `Marked settled ref ${settlementRef} (${batch.netAmountMinor} ${batch.currency})`,
    );

    return { id, status: "settled", settlementRef, settledAt: now };
  }

  @Get("admin/disputes")
  async getAdminDisputes(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const [disputes, evidenceRows, merchants] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteDisputes)
        .orderBy(desc(sqliteDisputes.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteDisputeEvidence)
        .orderBy(desc(sqliteDisputeEvidence.createdAt)),
      this.sqlite.db
        .select({ id: sqliteMerchants.id, name: sqliteMerchants.name })
        .from(sqliteMerchants),
    ]);
    const merchantMap = new Map(merchants.map((m) => [m.id, m.name]));

    return {
      disputes: disputes.map((d) => ({
        ...d,
        merchantName: merchantMap.get(d.merchantId) ?? d.merchantId,
        evidence: evidenceRows.filter((ev) => ev.disputeId === d.id),
      })),
    };
  }

  @Get("admin/disputes/:id")
  async getAdminDisputeDetail(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [dispute] = await this.sqlite.db
      .select()
      .from(sqliteDisputes)
      .where(eq(sqliteDisputes.id, id))
      .limit(1);
    if (!dispute) throw new NotFoundException("Dispute not found");

    const [merchant, intent, evidence, auditLogs] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteMerchants)
        .where(eq(sqliteMerchants.id, dispute.merchantId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqlitePaymentIntents)
        .where(eq(sqlitePaymentIntents.id, dispute.paymentIntentId))
        .limit(1)
        .then(([row]) => row ?? null),
      this.sqlite.db
        .select()
        .from(sqliteDisputeEvidence)
        .where(eq(sqliteDisputeEvidence.disputeId, id))
        .orderBy(desc(sqliteDisputeEvidence.createdAt)),
      this.sqlite.db
        .select()
        .from(sqliteAuditLogs)
        .where(eq(sqliteAuditLogs.entityId, id))
        .orderBy(desc(sqliteAuditLogs.createdAt)),
    ]);

    return {
      dispute: {
        ...dispute,
        merchantName: merchant?.name ?? dispute.merchantId,
        evidence,
      },
      intent,
      auditLogs,
    };
  }

  @Post("admin/disputes")
  async openDispute(
    @Headers("authorization") authorization: string | undefined,
    @Body()
    body: {
      paymentIntentId?: string;
      amountMinor?: number;
      reasonCode?: string;
      reason?: string;
      responseDays?: number;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const paymentIntentId = (body.paymentIntentId ?? "").trim();
    const reasonCode = (body.reasonCode ?? "").trim();
    const reason = (body.reason ?? "").trim();
    const responseDays = Math.min(
      30,
      Math.max(1, Math.trunc(Number(body.responseDays ?? 7) || 7)),
    );

    if (!ALLOWED_DISPUTE_REASONS.has(reasonCode)) {
      throw new BadRequestException("Unsupported dispute reasonCode");
    }
    if (reason.length < 8 || reason.length > 500) {
      throw new BadRequestException(
        "Provide a dispute reason between 8 and 500 characters",
      );
    }

    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, paymentIntentId))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }
    if (intent.status !== "succeeded") {
      throw new BadRequestException(
        `Only succeeded payments can be disputed (current status: '${intent.status}').`,
      );
    }

    const amountMinor = Number(body.amountMinor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new BadRequestException(
        "amountMinor must be a positive integer (minor units, never float)",
      );
    }

    const [existingRefunds, existingDisputes, attemptRows] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteRefunds)
        .where(eq(sqliteRefunds.paymentIntentId, intent.id)),
      this.sqlite.db
        .select()
        .from(sqliteDisputes)
        .where(eq(sqliteDisputes.paymentIntentId, intent.id)),
      this.sqlite.db
        .select()
        .from(sqlitePaymentAttempts)
        .where(
          and(
            eq(sqlitePaymentAttempts.paymentIntentId, intent.id),
            eq(sqlitePaymentAttempts.status, "succeeded"),
          ),
        )
        .orderBy(desc(sqlitePaymentAttempts.attemptNumber))
        .limit(1),
    ]);

    const succeededAttempt = attemptRows[0];
    if (!succeededAttempt) {
      throw new ConflictException(
        "No succeeded provider attempt found for this payment intent",
      );
    }

    const reservedRefundMinor = existingRefunds
      .filter((r) => ["succeeded", "unknown", "pending"].includes(r.status))
      .reduce((acc, r) => acc + r.amountMinor, 0);
    const activeOrLostDisputeMinor = existingDisputes
      .filter((d) => ["open", "evidence_submitted", "lost"].includes(d.status))
      .reduce((acc, d) => acc + d.amountMinor, 0);
    const remainingMinor =
      intent.amountMinor - reservedRefundMinor - activeOrLostDisputeMinor;
    if (amountMinor > remainingMinor) {
      throw new ConflictException(
        `Requested dispute (${amountMinor}) exceeds remaining undisputed balance (${Math.max(0, remainingMinor)} ${intent.currency}).`,
      );
    }

    const id = `dsp_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const responseDueAt = new Date(
      Date.now() + responseDays * 86_400_000,
    ).toISOString();
    const providerDisputeRef = `${succeededAttempt.providerCode.slice(0, 3).toUpperCase()}-DSP-${randomBytes(3).toString("hex").toUpperCase()}`;

    const record = {
      id,
      paymentIntentId: intent.id,
      paymentAttemptId: succeededAttempt.id,
      merchantId: intent.merchantId,
      providerCode: succeededAttempt.providerCode,
      providerDisputeRef,
      amountMinor,
      currency: intent.currency,
      reasonCode,
      reason,
      status: "open",
      responseDueAt,
      resolutionNote: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.sqlite.db.insert(sqliteDisputes).values(record);
    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `out_${randomUUID().slice(0, 8)}`,
      eventType: "payment.dispute_opened",
      aggregateType: "dispute",
      aggregateId: id,
      status: "published",
      attempts: 1,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
    await this.enqueueMerchantWebhooks(
      intent.merchantId,
      "payment.dispute_opened",
    );
    await this.logAudit(
      session.actor,
      "dispute.opened",
      "dispute",
      id,
      `Opened ${reasonCode} dispute for ${amountMinor} ${intent.currency} on ${intent.id}`,
    );

    return { dispute: record };
  }

  @Post("admin/disputes/:id/resolve")
  async resolveDispute(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: { outcome?: string; rationale?: string },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const outcome = (body.outcome ?? "").trim();
    const rationale = (body.rationale ?? "").trim();

    if (outcome !== "won" && outcome !== "lost") {
      throw new BadRequestException("outcome must be 'won' or 'lost'");
    }
    if (rationale.length < 12 || rationale.length > 500) {
      throw new BadRequestException(
        "Provide a resolution rationale of at least 12 characters",
      );
    }

    const [dispute] = await this.sqlite.db
      .select()
      .from(sqliteDisputes)
      .where(eq(sqliteDisputes.id, id))
      .limit(1);
    if (!dispute) {
      throw new NotFoundException("Dispute not found");
    }
    if (dispute.status !== "open" && dispute.status !== "evidence_submitted") {
      throw new ConflictException(
        `Dispute is already resolved with status '${dispute.status}'.`,
      );
    }

    const now = new Date().toISOString();
    await this.sqlite.db
      .update(sqliteDisputes)
      .set({
        status: outcome,
        resolutionNote: rationale,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(sqliteDisputes.id, id));

    if (outcome === "lost") {
      await this.postChargebackMemoEntry({
        merchantId: dispute.merchantId,
        paymentIntentId: dispute.paymentIntentId,
        paymentAttemptId: dispute.paymentAttemptId,
        providerCode: dispute.providerCode,
        disputeId: dispute.id,
        amountMinor: dispute.amountMinor,
        currency: dispute.currency,
        memo: `Reversing chargeback memorandum posting for lost dispute ${dispute.id} (${session.actor})`,
      });
    }

    await this.sqlite.db.insert(sqliteTransactionalOutbox).values({
      id: `out_${randomUUID().slice(0, 8)}`,
      eventType: "payment.dispute_resolved",
      aggregateType: "dispute",
      aggregateId: id,
      status: "published",
      attempts: 1,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
    await this.enqueueMerchantWebhooks(
      dispute.merchantId,
      "payment.dispute_resolved",
    );
    await this.logAudit(
      session.actor,
      `dispute.resolved_${outcome}`,
      "dispute",
      id,
      rationale,
    );

    return {
      id,
      status: outcome,
      resolutionNote: rationale,
      resolvedAt: now,
    };
  }

  @Get("admin/ops-health")
  async getAdminOpsHealth(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const nowMs = Date.now();
    const staleThresholdMs = 15 * 60 * 1000;

    const [outboxRows, attempts, refunds, disputes, callbacks] =
      await Promise.all([
        this.sqlite.db.select().from(sqliteTransactionalOutbox),
        this.sqlite.db.select().from(sqlitePaymentAttempts),
        this.sqlite.db.select().from(sqliteRefunds),
        this.sqlite.db.select().from(sqliteDisputes),
        this.sqlite.db.select().from(sqliteProviderCallbackEvents),
      ]);

    const deadLetterOutbox = outboxRows.filter(
      (o) => o.status === "dead",
    ).length;
    const staleOutbox = outboxRows.filter((o) => {
      if (o.status === "completed" || o.status === "published") return false;
      const updatedMs = Date.parse(o.updatedAt);
      return Number.isFinite(updatedMs) && nowMs - updatedMs > staleThresholdMs;
    }).length;
    const unknownAttempts = attempts.filter(
      (a) => a.status === "unknown",
    ).length;
    const unknownRefunds = refunds.filter((r) => r.status === "unknown").length;
    const openDisputes = disputes.filter(
      (d) => d.status === "open" || d.status === "evidence_submitted",
    ).length;
    const rejectedCallbacks = callbacks.filter(
      (c) =>
        c.outcome === "rejected_signature" || c.outcome === "rejected_replay",
    ).length;

    const summary = evaluateOpsHealthStatus({
      deadLetterOutbox,
      staleOutbox,
      unknownAttempts,
      unknownRefunds,
      openDisputes,
      rejectedCallbacks,
    });

    return {
      ...summary,
      counts: {
        deadLetterOutbox,
        staleOutbox,
        unknownAttempts,
        unknownRefunds,
        openDisputes,
        rejectedCallbacks,
      },
      checkedAt: new Date(nowMs).toISOString(),
    };
  }

  @Get("admin/provider-callbacks")
  async getAdminProviderCallbacks(
    @Headers("authorization") authorization?: string,
  ) {
    await this.auth.verifyAuthorization(authorization);
    const [events, attempts] = await Promise.all([
      this.sqlite.db
        .select()
        .from(sqliteProviderCallbackEvents)
        .orderBy(desc(sqliteProviderCallbackEvents.receivedAt))
        .limit(50),
      this.sqlite.db
        .select({
          id: sqlitePaymentAttempts.id,
          paymentIntentId: sqlitePaymentAttempts.paymentIntentId,
          providerCode: sqlitePaymentAttempts.providerCode,
          status: sqlitePaymentAttempts.status,
          providerReference: sqlitePaymentAttempts.providerReference,
        })
        .from(sqlitePaymentAttempts)
        .orderBy(desc(sqlitePaymentAttempts.updatedAt))
        .limit(20),
    ]);
    return {
      events,
      targetAttempts: attempts,
      replayWindowSeconds: 300,
    };
  }

  @Post("admin/provider-callbacks/simulate")
  async simulateAdminProviderCallback(
    @Headers("authorization") authorization: string | undefined,
    @Body()
    body: {
      paymentAttemptId?: string;
      targetStatus?: string;
      mode?: string;
      externalEventId?: string;
    },
  ) {
    const session = await this.auth.verifyAuthorization(authorization);
    const attemptId = (body.paymentAttemptId ?? "").trim();
    if (!attemptId) {
      throw new BadRequestException("paymentAttemptId is required");
    }

    const targetStatusRaw = (body.targetStatus ?? "succeeded").trim();
    if (targetStatusRaw !== "succeeded" && targetStatusRaw !== "failed") {
      throw new BadRequestException(
        "targetStatus must be 'succeeded' or 'failed'",
      );
    }
    const targetStatus = targetStatusRaw;

    const mode = (body.mode ?? "valid_signed").trim();
    if (
      ![
        "valid_signed",
        "tampered_signature",
        "stale_timestamp",
        "replay_duplicate",
      ].includes(mode)
    ) {
      throw new BadRequestException("Invalid callback simulation mode");
    }

    const [attempt] = await this.sqlite.db
      .select()
      .from(sqlitePaymentAttempts)
      .where(eq(sqlitePaymentAttempts.id, attemptId))
      .limit(1);
    if (!attempt) {
      throw new NotFoundException("Payment attempt not found");
    }

    const [intent] = await this.sqlite.db
      .select()
      .from(sqlitePaymentIntents)
      .where(eq(sqlitePaymentIntents.id, attempt.paymentIntentId))
      .limit(1);
    if (!intent) {
      throw new NotFoundException("Payment intent not found");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const nowIso = new Date(nowSec * 1000).toISOString();
    const secret = getCallbackSigningSecret();

    let externalEventId = (body.externalEventId ?? "").trim();
    if (mode === "replay_duplicate") {
      const [latestAccepted] = await this.sqlite.db
        .select()
        .from(sqliteProviderCallbackEvents)
        .where(
          and(
            eq(sqliteProviderCallbackEvents.providerCode, attempt.providerCode),
            eq(sqliteProviderCallbackEvents.outcome, "accepted"),
          ),
        )
        .orderBy(desc(sqliteProviderCallbackEvents.receivedAt))
        .limit(1);
      externalEventId = latestAccepted?.externalEventId ?? "evt_kur_88412a";
    } else if (!externalEventId) {
      externalEventId = `evt_cb_${randomUUID().slice(0, 8)}`;
    }

    const timestampSec = mode === "stale_timestamp" ? nowSec - 1200 : nowSec;
    const redactedPayload = {
      eventId: externalEventId,
      attemptId: attempt.id,
      status: targetStatus,
      redacted: true,
    };
    const rawBody = JSON.stringify(redactedPayload);
    const validHex = computeTimestampedHmacHex(secret, timestampSec, rawBody);
    const suppliedSignature =
      mode === "tampered_signature"
        ? `sha256=${"a".repeat(64)}`
        : `sha256=${validHex}`;

    const sigCheck = verifyTimestampedHmacSignature({
      secret,
      timestampSec,
      rawBody,
      signatureHeader: suppliedSignature,
      nowSec,
      maxSkewSec: 300,
    });

    if (!sigCheck.ok) {
      const outcome =
        sigCheck.reason === "stale_timestamp"
          ? "rejected_replay"
          : "rejected_signature";
      const record = {
        id: `cb_${randomUUID().slice(0, 8)}`,
        providerCode: attempt.providerCode,
        externalEventId,
        paymentAttemptId: attempt.id,
        paymentIntentId: intent.id,
        targetStatus,
        timestampHeader: timestampSec,
        signatureValid: 0,
        deduped: 0,
        outcome,
        rejectionReason: sigCheck.reason,
        payloadRedactedJson: rawBody,
        receivedAt: nowIso,
      };
      await this.sqlite.db.insert(sqliteProviderCallbackEvents).values(record);
      await this.logAudit(
        session.actor,
        `provider_callback.${outcome}`,
        "provider_callback_event",
        record.id,
        `Callback rejected (${sigCheck.reason}) for attempt ${attempt.id}`,
      );
      return {
        accepted: false,
        signatureValid: false,
        deduped: false,
        outcome,
        rejectionReason: sigCheck.reason,
        event: record,
      };
    }

    const existingAccepted = await this.sqlite.db
      .select({ id: sqliteProviderCallbackEvents.id })
      .from(sqliteProviderCallbackEvents)
      .where(
        and(
          eq(sqliteProviderCallbackEvents.providerCode, attempt.providerCode),
          eq(sqliteProviderCallbackEvents.externalEventId, externalEventId),
          eq(sqliteProviderCallbackEvents.outcome, "accepted"),
        ),
      )
      .limit(1);

    const transition = evaluateCallbackTransition({
      currentAttemptStatus: attempt.status,
      targetStatus,
      alreadyAcceptedEvent: existingAccepted.length > 0,
    });

    if (transition.action === "dedupe") {
      const record = {
        id: `cb_${randomUUID().slice(0, 8)}`,
        providerCode: attempt.providerCode,
        externalEventId,
        paymentAttemptId: attempt.id,
        paymentIntentId: intent.id,
        targetStatus,
        timestampHeader: timestampSec,
        signatureValid: 1,
        deduped: 1,
        outcome: "deduped",
        rejectionReason: "duplicate_external_event_id",
        payloadRedactedJson: rawBody,
        receivedAt: nowIso,
      };
      await this.sqlite.db.insert(sqliteProviderCallbackEvents).values(record);
      return {
        accepted: true,
        signatureValid: true,
        deduped: true,
        outcome: "deduped",
        rejectionReason: "duplicate_external_event_id",
        event: record,
      };
    }

    if (transition.action === "ignore_terminal") {
      const record = {
        id: `cb_${randomUUID().slice(0, 8)}`,
        providerCode: attempt.providerCode,
        externalEventId,
        paymentAttemptId: attempt.id,
        paymentIntentId: intent.id,
        targetStatus,
        timestampHeader: timestampSec,
        signatureValid: 1,
        deduped: 0,
        outcome: "ignored_terminal",
        rejectionReason: transition.reason,
        payloadRedactedJson: rawBody,
        receivedAt: nowIso,
      };
      await this.sqlite.db.insert(sqliteProviderCallbackEvents).values(record);
      return {
        accepted: false,
        signatureValid: true,
        deduped: false,
        outcome: "ignored_terminal",
        rejectionReason: transition.reason,
        event: record,
      };
    }

    await this.sqlite.db
      .update(sqlitePaymentAttempts)
      .set({
        status: transition.nextStatus,
        failureCode:
          transition.nextStatus === "failed" ? "CALLBACK_FAILED" : null,
        failureMessage:
          transition.nextStatus === "failed"
            ? "Finalized failed via signed provider callback"
            : null,
        updatedAt: nowIso,
      })
      .where(eq(sqlitePaymentAttempts.id, attempt.id));

    await this.sqlite.db
      .update(sqlitePaymentIntents)
      .set({
        status: transition.nextStatus,
        updatedAt: nowIso,
      })
      .where(eq(sqlitePaymentIntents.id, intent.id));

    await this.sqlite.db
      .update(sqliteTransactionalOutbox)
      .set({
        status: "completed",
        lastError: null,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(sqliteTransactionalOutbox.aggregateType, "payment_attempt"),
          eq(sqliteTransactionalOutbox.aggregateId, attempt.id),
        ),
      );

    if (transition.nextStatus === "succeeded") {
      await this.postBalancedMemoEntry({
        merchantId: intent.merchantId,
        paymentIntentId: intent.id,
        paymentAttemptId: attempt.id,
        providerCode: attempt.providerCode,
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        memo: `Signed callback settlement memorandum for ${intent.id} (${externalEventId})`,
      });
      await this.enqueueMerchantWebhooks(
        intent.merchantId,
        "payment.succeeded",
      );
      if (intent.idempotencyKey.startsWith("plink:")) {
        const [, linkId] = intent.idempotencyKey.split(":");
        if (linkId) {
          const [plink] = await this.sqlite.db
            .select()
            .from(sqlitePaymentLinks)
            .where(eq(sqlitePaymentLinks.id, linkId))
            .limit(1);
          if (plink) {
            await this.sqlite.db
              .update(sqlitePaymentLinks)
              .set({
                collectedMinor: plink.collectedMinor + intent.amountMinor,
                updatedAt: nowIso,
              })
              .where(eq(sqlitePaymentLinks.id, plink.id));
          }
        }
      }
    } else {
      await this.enqueueMerchantWebhooks(intent.merchantId, "payment.failed");
    }

    const record = {
      id: `cb_${randomUUID().slice(0, 8)}`,
      providerCode: attempt.providerCode,
      externalEventId,
      paymentAttemptId: attempt.id,
      paymentIntentId: intent.id,
      targetStatus: transition.nextStatus,
      timestampHeader: timestampSec,
      signatureValid: 1,
      deduped: 0,
      outcome: "accepted",
      rejectionReason: null,
      payloadRedactedJson: rawBody,
      receivedAt: nowIso,
    };
    await this.sqlite.db.insert(sqliteProviderCallbackEvents).values(record);
    await this.logAudit(
      session.actor,
      `provider_callback.accepted_${transition.nextStatus}`,
      "payment_attempt",
      attempt.id,
      `Verified signed callback ${externalEventId} transitioned attempt to ${transition.nextStatus}`,
    );

    return {
      accepted: true,
      signatureValid: true,
      deduped: false,
      outcome: "accepted",
      rejectionReason: null,
      event: record,
    };
  }

  @Get("admin/ledger")
  async getAdminLedger(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    return this.buildLedgerSummary();
  }

  @Get("admin/audit")
  async getAdminAudit(@Headers("authorization") authorization?: string) {
    await this.auth.verifyAuthorization(authorization);
    const logs = await this.sqlite.db
      .select()
      .from(sqliteAuditLogs)
      .orderBy(desc(sqliteAuditLogs.createdAt))
      .limit(100);
    return { logs };
  }
}
