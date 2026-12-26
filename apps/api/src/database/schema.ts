import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("merchants_status_idx").on(table.status)],
);

export const paymentProviders = pgTable(
  "payment_providers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 48 }).notNull(),
    displayName: varchar("display_name", { length: 120 }).notNull(),
    interactionMode: varchar("interaction_mode", { length: 24 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("inactive"),
    capabilities: jsonb("capabilities")
      .$type<Record<string, boolean>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("payment_providers_code_uq").on(table.code)],
);

export const merchantProviderAccounts = pgTable(
  "merchant_provider_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => paymentProviders.id),
    externalAccountRef: varchar("external_account_ref", { length: 160 }),
    status: varchar("status", { length: 24 }).notNull().default("pending"),
    priority: integer("priority").notNull().default(100),
    supportsRedirect: boolean("supports_redirect").notNull().default(false),
    supportsDirectApi: boolean("supports_direct_api").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("merchant_provider_accounts_merchant_status_idx").on(
      table.merchantId,
      table.status,
    ),
    uniqueIndex("merchant_provider_accounts_merchant_provider_uq").on(
      table.merchantId,
      table.providerId,
    ),
    uniqueIndex("merchant_provider_accounts_id_merchant_uq").on(
      table.id,
      table.merchantId,
    ),
  ],
);

export const merchantRoutingPolicies = pgTable(
  "merchant_routing_policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id)
      .unique(),
    routingMode: varchar("routing_mode", { length: 24 })
      .notNull()
      .default("hybrid"),
    priority: varchar("priority", { length: 24 }).notNull().default("success"),
    fallbackEnabled: boolean("fallback_enabled").notNull().default(false),
    preferredProviderAccountId: uuid("preferred_provider_account_id"),
    rules: jsonb("rules")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "merchant_routing_policies_preferred_account_owner_fk",
      columns: [table.preferredProviderAccountId, table.merchantId],
      foreignColumns: [
        merchantProviderAccounts.id,
        merchantProviderAccounts.merchantId,
      ],
    }),
  ],
);

export const routingDecisions = pgTable(
  "routing_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    paymentIntentId: uuid("payment_intent_id"),
    requestedProviderAccountId: uuid("requested_provider_account_id"),
    selectedProviderAccountId: uuid("selected_provider_account_id"),
    outcome: varchar("outcome", { length: 24 }).notNull(),
    reasonCode: varchar("reason_code", { length: 64 }).notNull(),
    policyVersion: integer("policy_version").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("routing_decisions_merchant_created_idx").on(
      table.merchantId,
      table.createdAt,
    ),
    index("routing_decisions_intent_idx").on(table.paymentIntentId),
    foreignKey({
      name: "routing_decisions_selected_account_owner_fk",
      columns: [table.selectedProviderAccountId, table.merchantId],
      foreignColumns: [
        merchantProviderAccounts.id,
        merchantProviderAccounts.merchantId,
      ],
    }),
  ],
);

export const providerHealthMetrics = pgTable(
  "provider_health_metrics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerAccountId: uuid("provider_account_id")
      .notNull()
      .references(() => merchantProviderAccounts.id),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
    }).notNull(),
    windowSeconds: integer("window_seconds").notNull(),
    totalAttempts: integer("total_attempts").notNull().default(0),
    successfulAttempts: integer("successful_attempts").notNull().default(0),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    timedOutAttempts: integer("timed_out_attempts").notNull().default(0),
    averageLatencyMs: integer("average_latency_ms"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("provider_health_metrics_window_uq").on(
      table.providerAccountId,
      table.windowStartedAt,
      table.windowSeconds,
    ),
  ],
);

export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("created"),
    description: varchar("description", { length: 500 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("payment_intents_merchant_created_idx").on(
      table.merchantId,
      table.createdAt,
    ),
    index("payment_intents_status_idx").on(table.status),
    check("payment_intents_amount_positive_chk", sql`${table.amount} > 0`),
  ],
);

export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    paymentIntentId: uuid("payment_intent_id")
      .notNull()
      .references(() => paymentIntents.id),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    providerAccountId: uuid("provider_account_id")
      .notNull()
      .references(() => merchantProviderAccounts.id),
    attemptNumber: integer("attempt_number").notNull(),
    status: varchar("status", { length: 24 }).notNull().default("created"),
    providerReference: varchar("provider_reference", { length: 160 }),
    failureCode: varchar("failure_code", { length: 80 }),
    failureMessage: varchar("failure_message", { length: 500 }),
    requestSnapshot: jsonb("request_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    responseSnapshot:
      jsonb("response_snapshot").$type<Record<string, unknown>>(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("payment_attempts_intent_number_uq").on(
      table.paymentIntentId,
      table.attemptNumber,
    ),
    index("payment_attempts_intent_status_idx").on(
      table.paymentIntentId,
      table.status,
    ),
    index("payment_attempts_provider_reference_idx").on(
      table.providerAccountId,
      table.providerReference,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    key: varchar("key", { length: 255 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    paymentIntentId: uuid("payment_intent_id").references(
      () => paymentIntents.id,
    ),
    response: jsonb("response").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("idempotency_keys_merchant_key_uq").on(
      table.merchantId,
      table.key,
    ),
    index("idempotency_keys_intent_idx").on(table.paymentIntentId),
  ],
);

export const transactionalOutbox = pgTable(
  "transactional_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    aggregateType: varchar("aggregate_type", { length: 48 }).notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    eventType: varchar("event_type", { length: 80 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    lastError: varchar("last_error", { length: 1000 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("transactional_outbox_pending_idx").on(
      table.status,
      table.availableAt,
    ),
    index("transactional_outbox_aggregate_idx").on(
      table.aggregateType,
      table.aggregateId,
    ),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    name: varchar("name", { length: 120 }).notNull(),
    keyPrefix: varchar("key_prefix", { length: 24 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).notNull(),
    scopes: jsonb("scopes")
      .$type<string[]>()
      .notNull()
      .default(["payments:write", "payments:read"]),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("api_keys_hash_uq").on(table.keyHash),
    index("api_keys_merchant_idx").on(table.merchantId, table.status),
  ],
);

export const providerEvents = pgTable(
  "provider_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerAccountId: uuid("provider_account_id")
      .notNull()
      .references(() => merchantProviderAccounts.id),
    eventId: varchar("event_id", { length: 200 }).notNull(),
    eventType: varchar("event_type", { length: 100 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("provider_events_account_event_uq").on(
      table.providerAccountId,
      table.eventId,
    ),
  ],
);

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    url: varchar("url", { length: 2048 }).notNull(),
    secretHash: varchar("secret_hash", { length: 64 }),
    secretCiphertext: text("secret_ciphertext"),
    secretIv: varchar("secret_iv", { length: 32 }),
    secretTag: varchar("secret_tag", { length: 32 }),
    eventTypes: jsonb("event_types")
      .$type<string[]>()
      .notNull()
      .default(["payment.succeeded", "payment.failed"]),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("webhook_endpoints_merchant_idx").on(table.merchantId, table.status),
  ],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id),
    eventId: uuid("event_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lastStatusCode: integer("last_status_code"),
    lastError: varchar("last_error", { length: 1000 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("webhook_deliveries_endpoint_event_uq").on(
      table.endpointId,
      table.eventId,
    ),
    index("webhook_deliveries_pending_idx").on(table.status, table.availableAt),
  ],
);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    code: varchar("code", { length: 64 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    accountType: varchar("account_type", { length: 24 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("ledger_accounts_merchant_code_currency_uq").on(
      table.merchantId,
      table.code,
      table.currency,
    ),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    paymentIntentId: uuid("payment_intent_id").references(
      () => paymentIntents.id,
    ),
    paymentAttemptId: uuid("payment_attempt_id").references(
      () => paymentAttempts.id,
    ),
    currency: varchar("currency", { length: 3 }).notNull(),
    description: varchar("description", { length: 500 }).notNull(),
    idempotencyRef: varchar("idempotency_ref", { length: 200 }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("posted"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("journal_entries_idempotency_uq").on(
      table.merchantId,
      table.idempotencyRef,
    ),
    index("journal_entries_intent_idx").on(table.paymentIntentId),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    journalEntryId: uuid("journal_entry_id")
      .notNull()
      .references(() => journalEntries.id),
    ledgerAccountId: uuid("ledger_account_id")
      .notNull()
      .references(() => ledgerAccounts.id),
    debit: bigint("debit", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    credit: bigint("credit", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "journal_lines_one_side_positive_chk",
      sql`((${table.debit} > 0 and ${table.credit} = 0) or (${table.credit} > 0 and ${table.debit} = 0))`,
    ),
    index("journal_lines_entry_idx").on(table.journalEntryId),
  ],
);

export const reconciliationBatches = pgTable(
  "reconciliation_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    providerAccountId: uuid("provider_account_id")
      .notNull()
      .references(() => merchantProviderAccounts.id),
    source: varchar("source", { length: 24 }).notNull(),
    externalBatchRef: varchar("external_batch_ref", { length: 200 }),
    currency: varchar("currency", { length: 3 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("imported"),
    rowCount: integer("row_count").notNull().default(0),
    matchedCount: integer("matched_count").notNull().default(0),
    unmatchedCount: integer("unmatched_count").notNull().default(0),
    exceptionCount: integer("exception_count").notNull().default(0),
    importedBy: varchar("imported_by", { length: 160 }).notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("reconciliation_batches_merchant_created_idx").on(
      table.merchantId,
      table.createdAt,
    ),
    index("reconciliation_batches_account_status_idx").on(
      table.providerAccountId,
      table.status,
    ),
    uniqueIndex("reconciliation_batches_external_ref_uq")
      .on(table.providerAccountId, table.externalBatchRef)
      .where(sql`${table.externalBatchRef} is not null`),
    check(
      "reconciliation_batches_counts_nonnegative_chk",
      sql`${table.rowCount} >= 0 and ${table.matchedCount} >= 0 and ${table.unmatchedCount} >= 0 and ${table.exceptionCount} >= 0`,
    ),
    check(
      "reconciliation_batches_source_chk",
      sql`${table.source} in ('provider_api', 'csv', 'manual')`,
    ),
    check(
      "reconciliation_batches_status_chk",
      sql`${table.status} in ('imported', 'reviewing', 'completed', 'cancelled')`,
    ),
  ],
);

export const reconciliationItems = pgTable(
  "reconciliation_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => reconciliationBatches.id),
    externalTransactionRef: varchar("external_transaction_ref", {
      length: 200,
    }).notNull(),
    paymentAttemptId: uuid("payment_attempt_id").references(
      () => paymentAttempts.id,
    ),
    paymentIntentId: uuid("payment_intent_id").references(
      () => paymentIntents.id,
    ),
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    direction: varchar("direction", { length: 16 }).notNull(),
    providerStatus: varchar("provider_status", { length: 40 }).notNull(),
    outcome: varchar("outcome", { length: 24 }).notNull().default("unmatched"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    rowFingerprint: varchar("row_fingerprint", { length: 64 }).notNull(),
    sourceData: jsonb("source_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("reconciliation_items_batch_fingerprint_uq").on(
      table.batchId,
      table.rowFingerprint,
    ),
    index("reconciliation_items_batch_outcome_idx").on(
      table.batchId,
      table.outcome,
    ),
    index("reconciliation_items_external_ref_idx").on(
      table.externalTransactionRef,
    ),
    check("reconciliation_items_amount_positive_chk", sql`${table.amount} > 0`),
    check(
      "reconciliation_items_direction_chk",
      sql`${table.direction} in ('credit', 'debit')`,
    ),
    check(
      "reconciliation_items_outcome_chk",
      sql`${table.outcome} in ('matched', 'unmatched', 'amount_mismatch', 'status_mismatch', 'duplicate')`,
    ),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id").references(() => merchants.id),
    actorType: varchar("actor_type", { length: 24 }).notNull(),
    actorId: varchar("actor_id", { length: 160 }).notNull(),
    action: varchar("action", { length: 120 }).notNull(),
    targetType: varchar("target_type", { length: 80 }).notNull(),
    targetId: varchar("target_id", { length: 160 }).notNull(),
    requestId: varchar("request_id", { length: 160 }),
    ipAddress: varchar("ip_address", { length: 64 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_logs_merchant_created_idx").on(
      table.merchantId,
      table.createdAt,
    ),
    index("audit_logs_target_idx").on(
      table.targetType,
      table.targetId,
      table.createdAt,
    ),
    index("audit_logs_actor_idx").on(
      table.actorType,
      table.actorId,
      table.createdAt,
    ),
    check(
      "audit_logs_actor_type_chk",
      sql`${table.actorType} in ('operator', 'system', 'merchant')`,
    ),
  ],
);

export const operators = pgTable(
  "operators",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "operators_status_chk",
      sql`${table.status} in ('active', 'suspended')`,
    ),
  ],
);

export const operatorApiKeys = pgTable(
  "operator_api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => operators.id),
    name: varchar("name", { length: 120 }).notNull(),
    keyPrefix: varchar("key_prefix", { length: 24 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("operator_api_keys_hash_uq").on(table.keyHash),
    index("operator_api_keys_operator_status_idx").on(
      table.operatorId,
      table.status,
    ),
    check(
      "operator_api_keys_status_chk",
      sql`${table.status} in ('active', 'revoked')`,
    ),
  ],
);

export const reconciliationItemReviews = pgTable(
  "reconciliation_item_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => reconciliationItems.id),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => operators.id),
    decision: varchar("decision", { length: 32 }).notNull(),
    rationale: varchar("rationale", { length: 2000 }).notNull(),
    evidenceRef: varchar("evidence_ref", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("reconciliation_item_reviews_item_created_idx").on(
      table.itemId,
      table.createdAt,
    ),
    check(
      "reconciliation_item_reviews_decision_chk",
      sql`${table.decision} in ('accept_match', 'flag_exception', 'request_evidence')`,
    ),
  ],
);

export const operatorCaseNotes = pgTable(
  "operator_case_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operatorId: uuid("operator_id")
      .notNull()
      .references(() => operators.id),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    paymentAttemptId: uuid("payment_attempt_id")
      .notNull()
      .references(() => paymentAttempts.id),
    note: varchar("note", { length: 2000 }).notNull(),
    evidenceRef: varchar("evidence_ref", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("operator_case_notes_attempt_created_idx").on(
      table.paymentAttemptId,
      table.createdAt,
    ),
  ],
);

export const schema = {
  merchants,
  paymentProviders,
  merchantProviderAccounts,
  merchantRoutingPolicies,
  routingDecisions,
  providerHealthMetrics,
  paymentIntents,
  paymentAttempts,
  idempotencyKeys,
  transactionalOutbox,
  apiKeys,
  providerEvents,
  webhookEndpoints,
  webhookDeliveries,
  ledgerAccounts,
  journalEntries,
  journalLines,
  reconciliationBatches,
  reconciliationItems,
  auditLogs,
  operators,
  operatorApiKeys,
  reconciliationItemReviews,
  operatorCaseNotes,
};
