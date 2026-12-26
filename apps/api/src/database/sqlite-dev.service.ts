import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import * as schema from "./sqlite-schema";

type SqliteDb = SqliteRemoteDatabase<typeof schema>;

@Injectable()
export class SqliteDevService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SqliteDevService.name);
  private rawDb!: DatabaseSync;
  public db!: SqliteDb;

  private resolveDbPath(): string {
    if (process.env.YEMENPAY_SQLITE_PATH?.trim()) {
      return path.resolve(process.env.YEMENPAY_SQLITE_PATH.trim());
    }
    return path.resolve(process.cwd(), "apps/api/data/yemenpay-dev.sqlite");
  }

  onModuleInit(): void {
    const dbPath = this.resolveDbPath();
    mkdirSync(path.dirname(dbPath), { recursive: true });
    this.rawDb = new DatabaseSync(dbPath);
    this.rawDb.exec("PRAGMA journal_mode = WAL;");
    this.rawDb.exec("PRAGMA foreign_keys = ON;");

    this.db = drizzle<typeof schema>(
      async (sql, params, method) => {
        const stmt = this.rawDb.prepare(sql);
        const safeParams = params as Array<
          string | number | bigint | Uint8Array | null
        >;
        if (method === "run") {
          stmt.run(...safeParams);
          return { rows: [] };
        }
        if (method === "get") {
          const row = stmt.get(...safeParams) as
            Record<string, unknown> | undefined;
          return { rows: row ? Object.values(row) : [] };
        }
        const rows = stmt.all(...safeParams) as Array<Record<string, unknown>>;
        return { rows: rows.map((row) => Object.values(row)) };
      },
      { schema },
    );

    this.createTables();
    this.seedIfEmpty();
    this.seedRefundsAndSettlementsIfEmpty();
    this.seedDisputesIfEmpty();
    this.seedPayoutAccountsIfEmpty();
    this.seedPaymentLinksIfEmpty();
    this.seedProviderCallbacksIfEmpty();
    this.seedMerchantProfilesIfEmpty();
    this.logger.log(`Local SQLite dev database ready at ${dbPath}`);
  }

  onModuleDestroy(): void {
    if (this.rawDb) {
      this.rawDb.close();
    }
  }

  private createTables(): void {
    this.rawDb.exec(`
      CREATE TABLE IF NOT EXISTS merchants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        business_type TEXT NOT NULL,
        city TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_providers (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        adapter_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        priority INTEGER NOT NULL DEFAULT 100,
        supports_direct_api INTEGER NOT NULL DEFAULT 1,
        supports_redirect INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_intents (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        idempotency_key TEXT NOT NULL UNIQUE,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        status TEXT NOT NULL,
        description TEXT,
        interaction_mode TEXT NOT NULL DEFAULT 'direct_api',
        requested_provider_code TEXT,
        customer_ref TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_attempts (
        id TEXT PRIMARY KEY,
        payment_intent_id TEXT NOT NULL REFERENCES payment_intents(id),
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        provider_code TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        status TEXT NOT NULL,
        provider_reference TEXT,
        failure_code TEXT,
        failure_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        payment_intent_id TEXT REFERENCES payment_intents(id),
        payment_attempt_id TEXT REFERENCES payment_attempts(id),
        reference_type TEXT NOT NULL,
        currency TEXT NOT NULL,
        memo TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS journal_lines (
        id TEXT PRIMARY KEY,
        journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
        account_code TEXT NOT NULL,
        account_label TEXT NOT NULL,
        direction TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_endpoints (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        url TEXT NOT NULL,
        event_types_json TEXT NOT NULL,
        secret_hint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints(id),
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        response_code INTEGER,
        attempts INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS transactional_outbox (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        aggregate_type TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reconciliation_batches (
        id TEXT PRIMARY KEY,
        provider_code TEXT NOT NULL,
        statement_date TEXT NOT NULL,
        currency TEXT NOT NULL,
        total_items INTEGER NOT NULL,
        matched_count INTEGER NOT NULL,
        mismatch_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reconciliation_items (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES reconciliation_batches(id),
        payment_attempt_id TEXT REFERENCES payment_attempts(id),
        provider_reference TEXT NOT NULL,
        provider_amount_minor INTEGER NOT NULL,
        internal_amount_minor INTEGER,
        currency TEXT NOT NULL,
        match_status TEXT NOT NULL,
        review_decision TEXT,
        review_note TEXT,
        reviewed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS operator_case_notes (
        id TEXT PRIMARY KEY,
        payment_attempt_id TEXT NOT NULL REFERENCES payment_attempts(id),
        author TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_credentials (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS merchant_api_keys (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        label TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS refunds (
        id TEXT PRIMARY KEY,
        payment_intent_id TEXT NOT NULL REFERENCES payment_intents(id),
        payment_attempt_id TEXT NOT NULL REFERENCES payment_attempts(id),
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        provider_code TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        status TEXT NOT NULL,
        reason TEXT NOT NULL,
        provider_refund_ref TEXT,
        failure_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settlement_batches (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        currency TEXT NOT NULL,
        gross_amount_minor INTEGER NOT NULL,
        refund_amount_minor INTEGER NOT NULL,
        net_amount_minor INTEGER NOT NULL,
        payment_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        destination_label TEXT NOT NULL,
        settlement_ref TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        settled_at TEXT
      );

      CREATE TABLE IF NOT EXISTS disputes (
        id TEXT PRIMARY KEY,
        payment_intent_id TEXT NOT NULL REFERENCES payment_intents(id),
        payment_attempt_id TEXT NOT NULL REFERENCES payment_attempts(id),
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        provider_code TEXT NOT NULL,
        provider_dispute_ref TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        response_due_at TEXT NOT NULL,
        resolution_note TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dispute_evidence (
        id TEXT PRIMARY KEY,
        dispute_id TEXT NOT NULL REFERENCES disputes(id),
        evidence_type TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        description TEXT NOT NULL,
        submitted_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS merchant_payout_accounts (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        rail_code TEXT NOT NULL,
        account_label TEXT NOT NULL,
        beneficiary_name TEXT NOT NULL,
        account_masked TEXT NOT NULL,
        currency TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending_verification',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_links (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL REFERENCES merchants(id),
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT,
        amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL,
        interaction_mode TEXT NOT NULL DEFAULT 'direct_api',
        requested_provider_code TEXT NOT NULL,
        max_uses INTEGER,
        used_count INTEGER NOT NULL DEFAULT 0,
        collected_minor INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_callback_events (
        id TEXT PRIMARY KEY,
        provider_code TEXT NOT NULL,
        external_event_id TEXT NOT NULL,
        payment_attempt_id TEXT,
        payment_intent_id TEXT,
        target_status TEXT NOT NULL,
        timestamp_header INTEGER NOT NULL,
        signature_valid INTEGER NOT NULL DEFAULT 0,
        deduped INTEGER NOT NULL DEFAULT 0,
        outcome TEXT NOT NULL,
        rejection_reason TEXT,
        payload_redacted_json TEXT NOT NULL,
        received_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS merchant_profiles (
        merchant_id TEXT PRIMARY KEY REFERENCES merchants(id),
        support_email TEXT NOT NULL,
        support_phone TEXT NOT NULL,
        website_url TEXT,
        default_currency TEXT NOT NULL DEFAULT 'YER',
        receipt_footer TEXT,
        kyc_tier TEXT NOT NULL DEFAULT 'sandbox_tier_1',
        daily_limit_minor INTEGER NOT NULL DEFAULT 50000000,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private seedIfEmpty(): void {
    const countRow = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM merchants")
      .get() as { total: number };
    if (countRow.total > 0) {
      return;
    }

    const daysAgo = (days: number, hourOffset = 0): string =>
      new Date(
        Date.now() - days * 86_400_000 + hourOffset * 3_600_000,
      ).toISOString();

    const insertMerchant = this.rawDb.prepare(`
      INSERT INTO merchants (id, name, business_type, city, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertMerchant.run(
      "mrc_sanaa_trade",
      "Sanaa Fresh Market",
      "retail",
      "Sanaa",
      "active",
      daysAgo(14),
      daysAgo(2),
    );
    insertMerchant.run(
      "mrc_aden_pharma",
      "Aden Care Pharmacy",
      "healthcare",
      "Aden",
      "active",
      daysAgo(12),
      daysAgo(1),
    );
    insertMerchant.run(
      "mrc_taiz_edu",
      "Taiz Digital Academy",
      "education",
      "Taiz",
      "pending",
      daysAgo(5),
      daysAgo(1),
    );

    const insertProvider = this.rawDb.prepare(`
      INSERT INTO payment_providers (
        id, code, display_name, adapter_type, status, priority,
        supports_direct_api, supports_redirect, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertProvider.run(
      "prv_kuraimi",
      "kuraimi_sandbox",
      "Kuraimi Pay (Sandbox)",
      "sandbox_scaffold",
      "active",
      10,
      1,
      1,
      daysAgo(20),
      daysAgo(1),
    );
    insertProvider.run(
      "prv_jawali",
      "jawali_sandbox",
      "Jawali Wallet (Sandbox)",
      "sandbox_scaffold",
      "active",
      20,
      1,
      0,
      daysAgo(20),
      daysAgo(2),
    );
    insertProvider.run(
      "prv_flosak",
      "flosak_sandbox",
      "Floosak (Sandbox)",
      "sandbox_scaffold",
      "active",
      30,
      1,
      1,
      daysAgo(18),
      daysAgo(2),
    );
    insertProvider.run(
      "prv_onecash",
      "onecash_pending",
      "OneCash (Docs Pending)",
      "awaiting_provider_docs",
      "inactive",
      90,
      0,
      0,
      daysAgo(15),
      daysAgo(15),
    );

    const seedPayments = [
      {
        id: "pi_seed_01",
        attemptId: "pa_seed_01",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 2500000,
        currency: "YER",
        status: "succeeded",
        description: "Wholesale grocery order #1042",
        mode: "direct_api",
        provider: "kuraimi_sandbox",
        ref: "KUR-SBX-88412A",
        customerRef: "CUST-7710",
        days: 6,
      },
      {
        id: "pi_seed_02",
        attemptId: "pa_seed_02",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 840000,
        currency: "YER",
        status: "succeeded",
        description: "Retail basket delivery #1049",
        mode: "redirect",
        provider: "jawali_sandbox",
        ref: "JAW-SBX-33910B",
        customerRef: "CUST-7715",
        days: 5,
      },
      {
        id: "pi_seed_03",
        attemptId: "pa_seed_03",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 15000,
        currency: "USD",
        status: "succeeded",
        description: "Imported goods invoice #INV-208",
        mode: "direct_api",
        provider: "kuraimi_sandbox",
        ref: "KUR-SBX-99204C",
        customerRef: "CUST-7721",
        days: 4,
      },
      {
        id: "pi_seed_04",
        attemptId: "pa_seed_04",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 1200000,
        currency: "YER",
        status: "unknown",
        description: "Cold-chain supply deposit #1060",
        mode: "direct_api",
        provider: "flosak_sandbox",
        ref: "FLO-SBX-55019D",
        customerRef: "CUST-7733",
        days: 3,
      },
      {
        id: "pi_seed_05",
        attemptId: "pa_seed_05",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 420000,
        currency: "YER",
        status: "pending",
        description: "Market stall restock #1064",
        mode: "redirect",
        provider: "jawali_sandbox",
        ref: "JAW-SBX-61402E",
        customerRef: "CUST-7748",
        days: 2,
      },
      {
        id: "pi_seed_06",
        attemptId: "pa_seed_06",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 615000,
        currency: "YER",
        status: "failed",
        description: "Express courier booking #1071",
        mode: "direct_api",
        provider: "flosak_sandbox",
        ref: "FLO-SBX-70122F",
        customerRef: "CUST-7752",
        days: 2,
      },
      {
        id: "pi_seed_07",
        attemptId: "pa_seed_07",
        merchantId: "mrc_sanaa_trade",
        amountMinor: 1950000,
        currency: "YER",
        status: "succeeded",
        description: "Dry goods pallet #1080",
        mode: "direct_api",
        provider: "kuraimi_sandbox",
        ref: "KUR-SBX-40291G",
        customerRef: "CUST-7761",
        days: 1,
      },
      {
        id: "pi_seed_08",
        attemptId: "pa_seed_08",
        merchantId: "mrc_aden_pharma",
        amountMinor: 3100000,
        currency: "YER",
        status: "succeeded",
        description: "Clinic prescription restock #A-301",
        mode: "direct_api",
        provider: "kuraimi_sandbox",
        ref: "KUR-SBX-11824H",
        customerRef: "CLN-102",
        days: 3,
      },
      {
        id: "pi_seed_09",
        attemptId: "pa_seed_09",
        merchantId: "mrc_aden_pharma",
        amountMinor: 45000,
        currency: "SAR",
        status: "succeeded",
        description: "Medical kit import #A-309",
        mode: "redirect",
        provider: "jawali_sandbox",
        ref: "JAW-SBX-22911J",
        customerRef: "CLN-119",
        days: 1,
      },
      {
        id: "pi_seed_10",
        attemptId: "pa_seed_10",
        merchantId: "mrc_aden_pharma",
        amountMinor: 980000,
        currency: "YER",
        status: "unknown",
        description: "Diagnostic reagent batch #A-314",
        mode: "direct_api",
        provider: "flosak_sandbox",
        ref: "FLO-SBX-84003K",
        customerRef: "CLN-124",
        days: 0,
      },
    ];

    const insertIntent = this.rawDb.prepare(`
      INSERT INTO payment_intents (
        id, merchant_id, idempotency_key, amount_minor, currency, status,
        description, interaction_mode, requested_provider_code, customer_ref,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertAttempt = this.rawDb.prepare(`
      INSERT INTO payment_attempts (
        id, payment_intent_id, merchant_id, provider_code, attempt_number,
        status, provider_reference, failure_code, failure_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertJe = this.rawDb.prepare(`
      INSERT INTO journal_entries (
        id, merchant_id, payment_intent_id, payment_attempt_id, reference_type,
        currency, memo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertJl = this.rawDb.prepare(`
      INSERT INTO journal_lines (
        id, journal_entry_id, account_code, account_label, direction, amount_minor, currency
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of seedPayments) {
      const ts = daysAgo(p.days, -2);
      insertIntent.run(
        p.id,
        p.merchantId,
        `idem_${p.id}`,
        p.amountMinor,
        p.currency,
        p.status,
        p.description,
        p.mode,
        p.provider,
        p.customerRef,
        ts,
        ts,
      );
      insertAttempt.run(
        p.attemptId,
        p.id,
        p.merchantId,
        p.provider,
        1,
        p.status,
        p.ref,
        p.status === "unknown"
          ? "PROVIDER_RESULT_UNKNOWN"
          : p.status === "failed"
            ? "PROVIDER_DECLINED"
            : null,
        p.status === "unknown"
          ? "Timeout waiting for sandbox wallet confirmation; hold for reconciliation"
          : p.status === "failed"
            ? "Insufficient sandbox wallet balance"
            : null,
        ts,
        ts,
      );

      if (p.status === "succeeded") {
        const jeId = `je_${p.id}`;
        insertJe.run(
          jeId,
          p.merchantId,
          p.id,
          p.attemptId,
          "payment_settlement_memo",
          p.currency,
          `Balanced memorandum posting for ${p.id} (${p.provider}, sandbox)`,
          ts,
        );
        insertJl.run(
          `jl_${p.id}_d`,
          jeId,
          `1100:${p.provider}`,
          "Provider Receivable (Memo)",
          "debit",
          p.amountMinor,
          p.currency,
        );
        insertJl.run(
          `jl_${p.id}_c`,
          jeId,
          `2100:${p.merchantId}`,
          "Merchant Clearing Payable (Memo)",
          "credit",
          p.amountMinor,
          p.currency,
        );
      }
    }

    const insertEndpoint = this.rawDb.prepare(`
      INSERT INTO webhook_endpoints (id, merchant_id, url, event_types_json, secret_hint, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertEndpoint.run(
      "wh_ep_01",
      "mrc_sanaa_trade",
      "https://hooks.sanaafresh.example/yemenpay",
      JSON.stringify(["payment.succeeded", "payment.failed"]),
      "whsec_••••9f2a",
      "active",
      daysAgo(10),
    );
    insertEndpoint.run(
      "wh_ep_02",
      "mrc_aden_pharma",
      "https://webhooks.adencare.example/payments",
      JSON.stringify([
        "payment.succeeded",
        "payment.failed",
        "payment.expired",
      ]),
      "whsec_••••4c8b",
      "active",
      daysAgo(7),
    );

    const insertDelivery = this.rawDb.prepare(`
      INSERT INTO webhook_deliveries (id, endpoint_id, event_type, status, response_code, attempts, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertDelivery.run(
      "wh_del_01",
      "wh_ep_01",
      "payment.succeeded",
      "delivered",
      200,
      1,
      daysAgo(1),
    );
    insertDelivery.run(
      "wh_del_02",
      "wh_ep_01",
      "payment.failed",
      "dead",
      502,
      5,
      daysAgo(2),
    );
    insertDelivery.run(
      "wh_del_03",
      "wh_ep_02",
      "payment.succeeded",
      "delivered",
      200,
      1,
      daysAgo(1),
    );

    const insertOutbox = this.rawDb.prepare(`
      INSERT INTO transactional_outbox (
        id, event_type, aggregate_type, aggregate_id, status, attempts, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertOutbox.run(
      "obx_01",
      "payment.attempt.requested",
      "payment_attempt",
      "pa_seed_07",
      "completed",
      1,
      null,
      daysAgo(1),
      daysAgo(1),
    );
    insertOutbox.run(
      "obx_02",
      "payment.attempt.requested",
      "payment_attempt",
      "pa_seed_04",
      "pending",
      2,
      "Awaiting manual reconciliation confirmation",
      daysAgo(3),
      daysAgo(0, -4),
    );
    insertOutbox.run(
      "obx_03",
      "merchant.webhook.dispatch",
      "webhook_delivery",
      "wh_del_02",
      "dead",
      5,
      "HTTP 502 from remote endpoint after 5 retries",
      daysAgo(2),
      daysAgo(1),
    );

    const insertBatch = this.rawDb.prepare(`
      INSERT INTO reconciliation_batches (
        id, provider_code, statement_date, currency, total_items, matched_count, mismatch_count, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const todayDate = new Date().toISOString().slice(0, 10);
    const prevDate = new Date(Date.now() - 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    insertBatch.run(
      "rec_batch_01",
      "kuraimi_sandbox",
      prevDate,
      "YER",
      3,
      3,
      0,
      "completed",
      daysAgo(2),
    );
    insertBatch.run(
      "rec_batch_02",
      "flosak_sandbox",
      todayDate,
      "YER",
      2,
      0,
      2,
      "needs_review",
      daysAgo(0, -3),
    );

    const insertItem = this.rawDb.prepare(`
      INSERT INTO reconciliation_items (
        id, batch_id, payment_attempt_id, provider_reference,
        provider_amount_minor, internal_amount_minor, currency, match_status,
        review_decision, review_note, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertItem.run(
      "rec_item_01",
      "rec_batch_01",
      "pa_seed_01",
      "KUR-SBX-88412A",
      2500000,
      2500000,
      "YER",
      "matched",
      "approved_match",
      "Matched automatically",
      daysAgo(2),
    );
    insertItem.run(
      "rec_item_02",
      "rec_batch_01",
      "pa_seed_07",
      "KUR-SBX-40291G",
      1950000,
      1950000,
      "YER",
      "matched",
      "approved_match",
      "Matched automatically",
      daysAgo(1),
    );
    insertItem.run(
      "rec_item_03",
      "rec_batch_01",
      "pa_seed_08",
      "KUR-SBX-11824H",
      3100000,
      3100000,
      "YER",
      "matched",
      "approved_match",
      "Matched automatically",
      daysAgo(1),
    );
    insertItem.run(
      "rec_item_04",
      "rec_batch_02",
      "pa_seed_04",
      "FLO-SBX-55019D",
      1205000,
      1200000,
      "YER",
      "amount_mismatch",
      null,
      null,
      null,
    );
    insertItem.run(
      "rec_item_05",
      "rec_batch_02",
      "pa_seed_10",
      "FLO-SBX-84003K",
      980000,
      980000,
      "YER",
      "needs_review",
      null,
      null,
      null,
    );

    const insertNote = this.rawDb.prepare(`
      INSERT INTO operator_case_notes (id, payment_attempt_id, author, note, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertNote.run(
      "note_01",
      "pa_seed_04",
      "system.seed",
      "Sandbox timeout simulated; do not retry before confirming provider statement.",
      daysAgo(2),
    );

    const insertAudit = this.rawDb.prepare(`
      INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertAudit.run(
      "aud_01",
      "system.seed",
      "sqlite.initialized",
      "database",
      "yemenpay-dev.sqlite",
      "Seeded local development records for merchant and super admin portals",
      daysAgo(5),
    );
    insertAudit.run(
      "aud_02",
      "system.seed",
      "provider.status_inactive",
      "payment_provider",
      "onecash_pending",
      "Awaiting official provider API documentation and sandbox credentials",
      daysAgo(3),
    );
  }

  private seedRefundsAndSettlementsIfEmpty(): void {
    const daysAgo = (days: number): string =>
      new Date(Date.now() - days * 86_400_000).toISOString();

    const refundCount = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM refunds")
      .get() as { total: number };
    if (refundCount.total === 0) {
      const pi01 = this.rawDb
        .prepare(
          "SELECT id, merchant_id FROM payment_intents WHERE id = 'pi_seed_01' AND status = 'succeeded'",
        )
        .get() as { id: string; merchant_id: string } | undefined;
      const pa01 = this.rawDb
        .prepare(
          "SELECT id, provider_code FROM payment_attempts WHERE payment_intent_id = 'pi_seed_01' LIMIT 1",
        )
        .get() as { id: string; provider_code: string } | undefined;
      if (pi01 && pa01) {
        const ts = daysAgo(2);
        this.rawDb
          .prepare(
            `INSERT INTO refunds (
              id, payment_intent_id, payment_attempt_id, merchant_id, provider_code,
              idempotency_key, amount_minor, currency, status, reason,
              provider_refund_ref, failure_message, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            "rf_seed_01",
            pi01.id,
            pa01.id,
            pi01.merchant_id,
            pa01.provider_code,
            "idem_rf_seed_01",
            250000,
            "YER",
            "succeeded",
            "Partial return for damaged carton in order #1042",
            "KUR-RF-2041A",
            null,
            ts,
            ts,
          );

        const existingJe = this.rawDb
          .prepare("SELECT id FROM journal_entries WHERE id = 'je_rf_seed_01'")
          .get();
        if (!existingJe) {
          this.rawDb
            .prepare(
              `INSERT INTO journal_entries (
                id, merchant_id, payment_intent_id, payment_attempt_id,
                reference_type, currency, memo, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              "je_rf_seed_01",
              pi01.merchant_id,
              pi01.id,
              pa01.id,
              "payment_refund_memo",
              "YER",
              "Reversing memorandum posting for partial refund rf_seed_01 (sandbox)",
              ts,
            );
          const insertLine = this.rawDb.prepare(
            `INSERT INTO journal_lines (
              id, journal_entry_id, account_code, account_label,
              direction, amount_minor, currency
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          );
          insertLine.run(
            "jl_rf_seed_01_dr",
            "je_rf_seed_01",
            `2100:${pi01.merchant_id}`,
            "Merchant Clearing Payable (Memo)",
            "debit",
            250000,
            "YER",
          );
          insertLine.run(
            "jl_rf_seed_01_cr",
            "je_rf_seed_01",
            `1100:${pa01.provider_code}`,
            "Provider Receivable (Memo)",
            "credit",
            250000,
            "YER",
          );
        }
      }
    }

    const settlementCount = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM settlement_batches")
      .get() as { total: number };
    if (settlementCount.total === 0) {
      const mrc = this.rawDb
        .prepare("SELECT id FROM merchants WHERE id = 'mrc_sanaa_trade'")
        .get() as { id: string } | undefined;
      if (mrc) {
        const ts = daysAgo(1);
        this.rawDb
          .prepare(
            `INSERT INTO settlement_batches (
              id, merchant_id, currency, gross_amount_minor, refund_amount_minor,
              net_amount_minor, payment_count, status, destination_label,
              settlement_ref, notes, created_at, settled_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            "stl_seed_01",
            mrc.id,
            "YER",
            1000000,
            0,
            1000000,
            1,
            "settled",
            "Kuraimi Corporate Account •••• 4108 (Sandbox)",
            "STL-SBX-7701",
            "Seeded prior sandbox payout batch for Sanaa Fresh Market",
            daysAgo(3),
            ts,
          );
        const existingJe = this.rawDb
          .prepare("SELECT id FROM journal_entries WHERE id = 'je_stl_seed_01'")
          .get();
        if (!existingJe) {
          this.rawDb
            .prepare(
              `INSERT INTO journal_entries (
                id, merchant_id, payment_intent_id, payment_attempt_id,
                reference_type, currency, memo, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              "je_stl_seed_01",
              mrc.id,
              null,
              null,
              "merchant_settlement_memo",
              "YER",
              "Settlement memorandum posting for batch stl_seed_01 (sandbox)",
              ts,
            );
          const insertLine = this.rawDb.prepare(
            `INSERT INTO journal_lines (
              id, journal_entry_id, account_code, account_label,
              direction, amount_minor, currency
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          );
          insertLine.run(
            "jl_stl_seed_01_dr",
            "je_stl_seed_01",
            `2100:${mrc.id}`,
            "Merchant Clearing Payable (Memo)",
            "debit",
            1000000,
            "YER",
          );
          insertLine.run(
            "jl_stl_seed_01_cr",
            "je_stl_seed_01",
            "1010:bank_clearing",
            "Settlement Bank Clearing (Memo)",
            "credit",
            1000000,
            "YER",
          );
        }
      }
    }
  }

  private seedDisputesIfEmpty(): void {
    const disputeCount = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM disputes")
      .get() as { total: number };
    if (disputeCount.total > 0) {
      return;
    }

    const pi02 = this.rawDb
      .prepare(
        "SELECT id, merchant_id, amount_minor, currency FROM payment_intents WHERE id = 'pi_seed_02' AND status = 'succeeded'",
      )
      .get() as
      | {
          id: string;
          merchant_id: string;
          amount_minor: number;
          currency: string;
        }
      | undefined;
    if (!pi02) return;

    const pa02 = this.rawDb
      .prepare(
        "SELECT id, provider_code FROM payment_attempts WHERE payment_intent_id = 'pi_seed_02' AND status = 'succeeded' LIMIT 1",
      )
      .get() as { id: string; provider_code: string } | undefined;
    if (!pa02) return;

    const createdAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const dueAt = new Date(Date.now() + 5 * 86_400_000).toISOString();

    this.rawDb
      .prepare(
        `INSERT INTO disputes (
          id, payment_intent_id, payment_attempt_id, merchant_id,
          provider_code, provider_dispute_ref, amount_minor, currency,
          reason_code, reason, status, response_due_at,
          resolution_note, resolved_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "dsp_seed_01",
        pi02.id,
        pa02.id,
        pi02.merchant_id,
        pa02.provider_code,
        "JAW-DSP-4410C",
        200000,
        pi02.currency,
        "not_received",
        "Customer reports partial basket delivery shortage on order #1049 (sandbox dispute)",
        "open",
        dueAt,
        null,
        null,
        createdAt,
        createdAt,
      );

    this.rawDb
      .prepare(
        `INSERT INTO dispute_evidence (
          id, dispute_id, evidence_type, evidence_ref, description, submitted_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "ev_seed_01",
        "dsp_seed_01",
        "transaction_receipt",
        "RCPT-1049-JAW",
        "Initial wallet confirmation receipt recorded at checkout.",
        "merchant_portal",
        new Date(Date.now() - 1 * 86_400_000).toISOString(),
      );
  }

  private seedPayoutAccountsIfEmpty(): void {
    const count = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM merchant_payout_accounts")
      .get() as { total: number };
    if (count.total > 0) return;

    const now = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const insert = this.rawDb.prepare(`
      INSERT INTO merchant_payout_accounts (
        id, merchant_id, rail_code, account_label, beneficiary_name,
        account_masked, currency, is_default, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const mrcSanaa = this.rawDb
      .prepare("SELECT id FROM merchants WHERE id = 'mrc_sanaa_trade'")
      .get();
    if (mrcSanaa) {
      insert.run(
        "pa_acc_01",
        "mrc_sanaa_trade",
        "kuraimi_bank",
        "Kuraimi Corporate Account •••• 4108 (Sandbox)",
        "Sanaa Fresh Market Co.",
        "•••• 4108",
        "YER",
        1,
        "verified",
        now,
        now,
      );
      insert.run(
        "pa_acc_02",
        "mrc_sanaa_trade",
        "cac_bank",
        "CAC Bank Trade USD •••• 9921 (Sandbox)",
        "Sanaa Fresh Market Co.",
        "•••• 9921",
        "USD",
        1,
        "verified",
        now,
        now,
      );
    }

    const mrcAden = this.rawDb
      .prepare("SELECT id FROM merchants WHERE id = 'mrc_aden_pharma'")
      .get();
    if (mrcAden) {
      insert.run(
        "pa_acc_03",
        "mrc_aden_pharma",
        "jawali_wallet",
        "Jawali Business Wallet •••• 3120 (Sandbox)",
        "Aden Care Pharmacy Ltd.",
        "•••• 3120",
        "YER",
        1,
        "verified",
        now,
        now,
      );
    }
  }

  private seedPaymentLinksIfEmpty(): void {
    const count = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM payment_links")
      .get() as { total: number };
    if (count.total > 0) return;

    const now = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const futureExpiry = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const insert = this.rawDb.prepare(`
      INSERT INTO payment_links (
        id, merchant_id, code, title, description, amount_minor, currency,
        interaction_mode, requested_provider_code, max_uses, used_count,
        collected_minor, status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const mrcSanaa = this.rawDb
      .prepare("SELECT id FROM merchants WHERE id = 'mrc_sanaa_trade'")
      .get();
    if (mrcSanaa) {
      insert.run(
        "plink_seed_01",
        "mrc_sanaa_trade",
        "sanaa-grocery-box",
        "Weekly Family Grocery Box",
        "Prepared produce basket ready for pickup in Hadda, Sanaa.",
        450000,
        "YER",
        "direct_api",
        "kuraimi_sandbox",
        25,
        2,
        900000,
        "active",
        futureExpiry,
        now,
        now,
      );
      insert.run(
        "plink_seed_02",
        "mrc_sanaa_trade",
        "sanaa-wholesale-usd",
        "Wholesale Coffee Lot Deposit",
        "25kg Harazi specialty bean reservation (USD clearing).",
        15000,
        "USD",
        "redirect",
        "flosak_sandbox",
        10,
        0,
        0,
        "active",
        futureExpiry,
        now,
        now,
      );
    }

    const mrcAden = this.rawDb
      .prepare("SELECT id FROM merchants WHERE id = 'mrc_aden_pharma'")
      .get();
    if (mrcAden) {
      insert.run(
        "plink_seed_03",
        "mrc_aden_pharma",
        "aden-clinic-refill",
        "Monthly Prescription Refill",
        "Chronic care prescription co-pay via Jawali wallet.",
        180000,
        "YER",
        "direct_api",
        "jawali_sandbox",
        null,
        1,
        180000,
        "active",
        null,
        now,
        now,
      );
    }
  }

  private seedProviderCallbacksIfEmpty(): void {
    const count = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM provider_callback_events")
      .get() as { total: number };
    if (count.total > 0) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const hoursAgo = (hrs: number): string =>
      new Date(Date.now() - hrs * 3_600_000).toISOString();

    const insert = this.rawDb.prepare(`
      INSERT INTO provider_callback_events (
        id, provider_code, external_event_id, payment_attempt_id, payment_intent_id,
        target_status, timestamp_header, signature_valid, deduped, outcome,
        rejection_reason, payload_redacted_json, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      "cb_seed_01",
      "kuraimi_sandbox",
      "evt_kur_88412a",
      "pa_seed_01",
      "pi_seed_01",
      "succeeded",
      nowSec - 7200,
      1,
      0,
      "accepted",
      null,
      JSON.stringify({
        eventId: "evt_kur_88412a",
        attemptId: "pa_seed_01",
        status: "succeeded",
        redacted: true,
      }),
      hoursAgo(2),
    );
    insert.run(
      "cb_seed_02",
      "flosak_sandbox",
      "evt_flo_stale_09",
      "pa_seed_04",
      "pi_seed_04",
      "succeeded",
      nowSec - 1800,
      0,
      0,
      "rejected_replay",
      "stale_timestamp",
      JSON.stringify({
        eventId: "evt_flo_stale_09",
        attemptId: "pa_seed_04",
        status: "succeeded",
        redacted: true,
      }),
      hoursAgo(1),
    );
    insert.run(
      "cb_seed_03",
      "kuraimi_sandbox",
      "evt_kur_88412a",
      "pa_seed_01",
      "pi_seed_01",
      "succeeded",
      nowSec - 1800,
      1,
      1,
      "deduped",
      "duplicate_external_event_id",
      JSON.stringify({
        eventId: "evt_kur_88412a",
        attemptId: "pa_seed_01",
        status: "succeeded",
        redacted: true,
      }),
      hoursAgo(0.5),
    );
  }

  private seedMerchantProfilesIfEmpty(): void {
    const count = this.rawDb
      .prepare("SELECT COUNT(*) as total FROM merchant_profiles")
      .get() as { total: number };
    if (count.total > 0) return;

    const now = new Date().toISOString();
    const insert = this.rawDb.prepare(`
      INSERT INTO merchant_profiles (
        merchant_id, support_email, support_phone, website_url,
        default_currency, receipt_footer, kyc_tier, daily_limit_minor, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedProfiles = [
      {
        id: "mrc_sanaa_trade",
        email: "support@sanaafresh.example",
        phone: "+967 1 204 880",
        web: "https://sanaafresh.example",
        currency: "YER",
        footer: "Sanaa Fresh Market · Hadda Branch Sandbox Receipt",
        tier: "sandbox_tier_2",
        limit: 50_000_000,
      },
      {
        id: "mrc_aden_pharma",
        email: "care@adencare.example",
        phone: "+967 2 340 112",
        web: "https://adencare.example",
        currency: "YER",
        footer: "Aden Care Pharmacy · Sandbox Dispensary Notice",
        tier: "sandbox_tier_2",
        limit: 35_000_000,
      },
      {
        id: "mrc_taiz_edu",
        email: "admissions@taizedu.example",
        phone: "+967 4 218 905",
        web: "https://taizedu.example",
        currency: "YER",
        footer: "Taiz Digital Academy · Tuition Desk (Sandbox)",
        tier: "sandbox_tier_1",
        limit: 10_000_000,
      },
    ];

    for (const p of seedProfiles) {
      const exists = this.rawDb
        .prepare("SELECT id FROM merchants WHERE id = ?")
        .get(p.id);
      if (exists) {
        insert.run(
          p.id,
          p.email,
          p.phone,
          p.web,
          p.currency,
          p.footer,
          p.tier,
          p.limit,
          now,
        );
      }
    }
  }
}
