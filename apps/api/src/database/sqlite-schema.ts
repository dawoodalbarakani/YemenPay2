import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const sqliteMerchants = sqliteTable("merchants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  businessType: text("business_type").notNull(),
  city: text("city").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqlitePaymentProviders = sqliteTable("payment_providers", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  displayName: text("display_name").notNull(),
  adapterType: text("adapter_type").notNull(),
  status: text("status").notNull().default("active"),
  priority: integer("priority").notNull().default(100),
  supportsDirectApi: integer("supports_direct_api").notNull().default(1),
  supportsRedirect: integer("supports_redirect").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqlitePaymentIntents = sqliteTable("payment_intents", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  status: text("status").notNull(),
  description: text("description"),
  interactionMode: text("interaction_mode").notNull().default("direct_api"),
  requestedProviderCode: text("requested_provider_code"),
  customerRef: text("customer_ref"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqlitePaymentAttempts = sqliteTable("payment_attempts", {
  id: text("id").primaryKey(),
  paymentIntentId: text("payment_intent_id")
    .notNull()
    .references(() => sqlitePaymentIntents.id),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  providerCode: text("provider_code").notNull(),
  attemptNumber: integer("attempt_number").notNull(),
  status: text("status").notNull(),
  providerReference: text("provider_reference"),
  failureCode: text("failure_code"),
  failureMessage: text("failure_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqliteJournalEntries = sqliteTable("journal_entries", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  paymentIntentId: text("payment_intent_id").references(
    () => sqlitePaymentIntents.id,
  ),
  paymentAttemptId: text("payment_attempt_id").references(
    () => sqlitePaymentAttempts.id,
  ),
  referenceType: text("reference_type").notNull(),
  currency: text("currency").notNull(),
  memo: text("memo").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteJournalLines = sqliteTable("journal_lines", {
  id: text("id").primaryKey(),
  journalEntryId: text("journal_entry_id")
    .notNull()
    .references(() => sqliteJournalEntries.id),
  accountCode: text("account_code").notNull(),
  accountLabel: text("account_label").notNull(),
  direction: text("direction").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
});

export const sqliteWebhookEndpoints = sqliteTable("webhook_endpoints", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  url: text("url").notNull(),
  eventTypesJson: text("event_types_json").notNull(),
  secretHint: text("secret_hint").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
});

export const sqliteWebhookDeliveries = sqliteTable("webhook_deliveries", {
  id: text("id").primaryKey(),
  endpointId: text("endpoint_id")
    .notNull()
    .references(() => sqliteWebhookEndpoints.id),
  eventType: text("event_type").notNull(),
  status: text("status").notNull(),
  responseCode: integer("response_code"),
  attempts: integer("attempts").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const sqliteTransactionalOutbox = sqliteTable("transactional_outbox", {
  id: text("id").primaryKey(),
  eventType: text("event_type").notNull(),
  aggregateType: text("aggregate_type").notNull(),
  aggregateId: text("aggregate_id").notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqliteReconciliationBatches = sqliteTable(
  "reconciliation_batches",
  {
    id: text("id").primaryKey(),
    providerCode: text("provider_code").notNull(),
    statementDate: text("statement_date").notNull(),
    currency: text("currency").notNull(),
    totalItems: integer("total_items").notNull(),
    matchedCount: integer("matched_count").notNull(),
    mismatchCount: integer("mismatch_count").notNull(),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
  },
);

export const sqliteReconciliationItems = sqliteTable("reconciliation_items", {
  id: text("id").primaryKey(),
  batchId: text("batch_id")
    .notNull()
    .references(() => sqliteReconciliationBatches.id),
  paymentAttemptId: text("payment_attempt_id").references(
    () => sqlitePaymentAttempts.id,
  ),
  providerReference: text("provider_reference").notNull(),
  providerAmountMinor: integer("provider_amount_minor").notNull(),
  internalAmountMinor: integer("internal_amount_minor"),
  currency: text("currency").notNull(),
  matchStatus: text("match_status").notNull(),
  reviewDecision: text("review_decision"),
  reviewNote: text("review_note"),
  reviewedAt: text("reviewed_at"),
});

export const sqliteOperatorCaseNotes = sqliteTable("operator_case_notes", {
  id: text("id").primaryKey(),
  paymentAttemptId: text("payment_attempt_id")
    .notNull()
    .references(() => sqlitePaymentAttempts.id),
  author: text("author").notNull(),
  note: text("note").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteAuditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteAdminCredentials = sqliteTable("admin_credentials", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteSessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  actor: text("actor").notNull(),
  role: text("role").notNull(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteMerchantApiKeys = sqliteTable("merchant_api_keys", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  label: text("label").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  revokedAt: text("revoked_at"),
});

export const sqliteRefunds = sqliteTable("refunds", {
  id: text("id").primaryKey(),
  paymentIntentId: text("payment_intent_id")
    .notNull()
    .references(() => sqlitePaymentIntents.id),
  paymentAttemptId: text("payment_attempt_id")
    .notNull()
    .references(() => sqlitePaymentAttempts.id),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  providerCode: text("provider_code").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  status: text("status").notNull(),
  reason: text("reason").notNull(),
  providerRefundRef: text("provider_refund_ref"),
  failureMessage: text("failure_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqliteSettlementBatches = sqliteTable("settlement_batches", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  currency: text("currency").notNull(),
  grossAmountMinor: integer("gross_amount_minor").notNull(),
  refundAmountMinor: integer("refund_amount_minor").notNull(),
  netAmountMinor: integer("net_amount_minor").notNull(),
  paymentCount: integer("payment_count").notNull(),
  status: text("status").notNull(),
  destinationLabel: text("destination_label").notNull(),
  settlementRef: text("settlement_ref"),
  notes: text("notes"),
  createdAt: text("created_at").notNull(),
  settledAt: text("settled_at"),
});

export const sqliteDisputes = sqliteTable("disputes", {
  id: text("id").primaryKey(),
  paymentIntentId: text("payment_intent_id")
    .notNull()
    .references(() => sqlitePaymentIntents.id),
  paymentAttemptId: text("payment_attempt_id")
    .notNull()
    .references(() => sqlitePaymentAttempts.id),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  providerCode: text("provider_code").notNull(),
  providerDisputeRef: text("provider_dispute_ref").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  reasonCode: text("reason_code").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull(),
  responseDueAt: text("response_due_at").notNull(),
  resolutionNote: text("resolution_note"),
  resolvedAt: text("resolved_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqliteDisputeEvidence = sqliteTable("dispute_evidence", {
  id: text("id").primaryKey(),
  disputeId: text("dispute_id")
    .notNull()
    .references(() => sqliteDisputes.id),
  evidenceType: text("evidence_type").notNull(),
  evidenceRef: text("evidence_ref").notNull(),
  description: text("description").notNull(),
  submittedBy: text("submitted_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sqliteMerchantPayoutAccounts = sqliteTable(
  "merchant_payout_accounts",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => sqliteMerchants.id),
    railCode: text("rail_code").notNull(),
    accountLabel: text("account_label").notNull(),
    beneficiaryName: text("beneficiary_name").notNull(),
    accountMasked: text("account_masked").notNull(),
    currency: text("currency").notNull(),
    isDefault: integer("is_default").notNull().default(0),
    status: text("status").notNull().default("pending_verification"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
);

export const sqlitePaymentLinks = sqliteTable("payment_links", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .references(() => sqliteMerchants.id),
  code: text("code").notNull().unique(),
  title: text("title").notNull(),
  description: text("description"),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  interactionMode: text("interaction_mode").notNull().default("direct_api"),
  requestedProviderCode: text("requested_provider_code").notNull(),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  collectedMinor: integer("collected_minor").notNull().default(0),
  status: text("status").notNull().default("active"),
  expiresAt: text("expires_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sqliteProviderCallbackEvents = sqliteTable(
  "provider_callback_events",
  {
    id: text("id").primaryKey(),
    providerCode: text("provider_code").notNull(),
    externalEventId: text("external_event_id").notNull(),
    paymentAttemptId: text("payment_attempt_id"),
    paymentIntentId: text("payment_intent_id"),
    targetStatus: text("target_status").notNull(),
    timestampHeader: integer("timestamp_header").notNull(),
    signatureValid: integer("signature_valid").notNull().default(0),
    deduped: integer("deduped").notNull().default(0),
    outcome: text("outcome").notNull(),
    rejectionReason: text("rejection_reason"),
    payloadRedactedJson: text("payload_redacted_json").notNull(),
    receivedAt: text("received_at").notNull(),
  },
);

export const sqliteMerchantProfiles = sqliteTable("merchant_profiles", {
  merchantId: text("merchant_id")
    .primaryKey()
    .references(() => sqliteMerchants.id),
  supportEmail: text("support_email").notNull(),
  supportPhone: text("support_phone").notNull(),
  websiteUrl: text("website_url"),
  defaultCurrency: text("default_currency").notNull().default("YER"),
  receiptFooter: text("receipt_footer"),
  kycTier: text("kyc_tier").notNull().default("sandbox_tier_1"),
  dailyLimitMinor: integer("daily_limit_minor").notNull().default(50000000),
  updatedAt: text("updated_at").notNull(),
});
