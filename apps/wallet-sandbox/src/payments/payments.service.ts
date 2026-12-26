import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  YwspCreatePaymentRequest,
  YwspScenario,
} from "@yemenpay/ywsp-contracts";
import { Database } from "../database";
const scenarios = new Set<YwspScenario>([
  "success",
  "insufficient_funds",
  "declined",
  "timeout_before_acceptance",
  "timeout_after_acceptance",
  "pending",
  "duplicate_webhook",
  "delayed_webhook",
  "provider_unavailable",
]);
@Injectable()
export class PaymentsService {
  constructor(private readonly db: Database) {}
  async create(input: YwspCreatePaymentRequest, key: string) {
    if (
      !input ||
      Object.keys(input).some(
        (key) =>
          ![
            "merchant_id",
            "wallet_id",
            "client_reference",
            "amount",
            "currency",
            "description",
          ].includes(key),
      ) ||
      !/^[\w-]{3,100}$/.test(input.merchant_id) ||
      !/^[\w-]{3,100}$/.test(input.wallet_id) ||
      !/^[\w-]{8,128}$/.test(input.client_reference) ||
      input.client_reference !== key ||
      !/^(0|[1-9]\d{0,17})$/.test(input.amount) ||
      BigInt(input.amount) <= 0n ||
      !["YER", "SAR", "USD"].includes(input.currency) ||
      (input.description !== undefined &&
        (typeof input.description !== "string" ||
          input.description.length > 500))
    )
      throw new BadRequestException("Invalid payment request");
    if (!key || key.length > 128)
      throw new BadRequestException("Idempotency-Key is required");
    const canonicalRequest = JSON.stringify({
      merchant_id: input.merchant_id,
      wallet_id: input.wallet_id,
      client_reference: input.client_reference,
      amount: input.amount,
      currency: input.currency,
      description: input.description ?? null,
    });
    const hash = createHash("sha256").update(canonicalRequest).digest("hex");
    const sim = (
      await this.db.query(
        "SELECT * FROM ywsp_simulations WHERE merchant_id=$1",
        [input.merchant_id],
      )
    ).rows[0] ?? {
      scenario: "success",
      processing_delay_ms: 0,
      webhook_delay_ms: 0,
      webhook_delivery: "once",
    };
    const id = "ywsp_pay_" + randomUUID().replace(/-/g, "");
    const outcome = await this.db.transaction(async (tx: PoolClient) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        input.merchant_id + ":" + key,
      ]);
      const old = await tx.query(
        "SELECT i.request_hash,p.* FROM ywsp_idempotency i JOIN ywsp_payments p ON p.id=i.payment_id WHERE i.merchant_id=$1 AND i.idempotency_key=$2",
        [input.merchant_id, key],
      );
      if (old.rowCount) {
        if (old.rows[0].request_hash !== hash)
          throw new ConflictException(
            "Idempotency key reused with different request",
          );
        return { row: old.rows[0], replayed: true };
      }
      if (
        ["provider_unavailable", "timeout_before_acceptance"].includes(
          sim.scenario,
        )
      )
        throw new ServiceUnavailableException(
          "Simulated provider transport failure",
        );
      const wallet = await tx.query(
        "SELECT * FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2 AND currency=$3 FOR UPDATE",
        [input.wallet_id, input.merchant_id, input.currency],
      );
      if (!wallet.rowCount)
        throw new NotFoundException("Sandbox wallet not found");
      const scenario = sim.scenario as YwspScenario;
      let status = "pending";
      if (["insufficient_funds", "declined"].includes(scenario))
        status = "failed";
      if (
        ["success", "duplicate_webhook", "delayed_webhook"].includes(scenario)
      )
        status = "succeeded";
      if (scenario === "timeout_after_acceptance") status = "succeeded";
      if (
        status === "succeeded" &&
        BigInt(wallet.rows[0].available_balance) < BigInt(input.amount)
      )
        status = "failed";
      const inserted = await tx.query(
        "INSERT INTO ywsp_payments(id,merchant_id,wallet_id,client_reference,amount,currency,status,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
        [
          id,
          input.merchant_id,
          input.wallet_id,
          input.client_reference,
          input.amount,
          input.currency,
          status,
          input.description ?? null,
        ],
      );
      if (status === "succeeded") {
        await tx.query(
          "UPDATE ywsp_wallets SET available_balance=available_balance-$1 WHERE id=$2",
          [input.amount, input.wallet_id],
        );
        await tx.query(
          "INSERT INTO ywsp_ledger_entries(payment_id,wallet_id,entry_type,account_code,amount,currency) VALUES($1,$2,'debit','wallet_available',$3,$4),($1,$2,'credit','sandbox_provider_clearing',$3,$4)",
          [id, input.wallet_id, input.amount, input.currency],
        );
      }
      await tx.query(
        "INSERT INTO ywsp_idempotency(merchant_id,idempotency_key,request_hash,payment_id) VALUES($1,$2,$3,$4)",
        [input.merchant_id, key, hash, id],
      );
      {
        const eventId = "ywsp_evt_" + randomUUID().replace(/-/g, "");
        const payload = {
          event_id: eventId,
          event_type: "payment." + status,
          event_sequence: 1,
          created_at: new Date().toISOString(),
          data: {
            payment_id: id,
            client_reference: input.client_reference,
            status,
            amount: input.amount,
            currency: input.currency,
          },
        };
        await tx.query(
          "INSERT INTO ywsp_webhook_events(event_id,payment_id,event_type,event_sequence,payload) VALUES($1,$2,$3,1,$4)",
          [eventId, id, payload.event_type, payload],
        );
        if (sim.webhook_delivery !== "none") {
          const count =
            sim.webhook_delivery === "twice" ||
            sim.scenario === "duplicate_webhook"
              ? 2
              : 1;
          for (let deliveryIndex = 1; deliveryIndex <= count; deliveryIndex++) {
            await tx.query(
              "INSERT INTO ywsp_webhook_deliveries(event_id,delivery_index,next_attempt_at) VALUES($1,$2,now()+($3 * interval '1 millisecond'))",
              [eventId, deliveryIndex, Number(sim.webhook_delay_ms ?? 0)],
            );
          }
        }
      }
      return { row: inserted.rows[0], replayed: false };
    });
    const row = outcome.row;
    if (!outcome.replayed && sim.processing_delay_ms)
      await new Promise((r) => setTimeout(r, Number(sim.processing_delay_ms)));
    if (!outcome.replayed && sim.scenario === "timeout_after_acceptance")
      throw new ServiceUnavailableException({
        code: "SIMULATED_TIMEOUT_AFTER_ACCEPTANCE",
        payment_id: row.id,
        outcome: "unknown",
      });
    return this.present(row);
  }
  async transition(
    paymentId: string,
    target: "succeeded" | "failed",
    rationale: string,
  ) {
    if (
      !paymentId ||
      !["succeeded", "failed"].includes(target) ||
      typeof rationale !== "string" ||
      rationale.trim().length < 10
    )
      throw new BadRequestException(
        "A valid target and rationale (10+ chars) are required",
      );

    return this.db.transaction(async (tx: PoolClient) => {
      const paymentResult = await tx.query(
        "SELECT * FROM ywsp_payments WHERE id=$1 FOR UPDATE",
        [paymentId],
      );
      if (!paymentResult.rowCount)
        throw new NotFoundException("Sandbox payment not found");
      const payment = paymentResult.rows[0];
      if (payment.status !== "pending")
        throw new ConflictException(
          "Only pending sandbox payments can transition",
        );
      let finalStatus = target;
      if (target === "succeeded") {
        const wallet = await tx.query(
          "SELECT * FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2 AND currency=$3 FOR UPDATE",
          [payment.wallet_id, payment.merchant_id, payment.currency],
        );
        if (!wallet.rowCount)
          throw new NotFoundException("Sandbox wallet not found");
        if (BigInt(wallet.rows[0].available_balance) < BigInt(payment.amount)) {
          finalStatus = "failed";
        } else {
          await tx.query(
            "UPDATE ywsp_wallets SET available_balance=available_balance-$1 WHERE id=$2",
            [payment.amount, payment.wallet_id],
          );
          await tx.query(
            "INSERT INTO ywsp_ledger_entries(payment_id,wallet_id,entry_type,account_code,amount,currency) VALUES($1,$2,'debit','wallet_available',$3,$4),($1,$2,'credit','sandbox_provider_clearing',$3,$4)",
            [payment.id, payment.wallet_id, payment.amount, payment.currency],
          );
        }
      }
      const updated = await tx.query(
        "UPDATE ywsp_payments SET status=$2,updated_at=now() WHERE id=$1 RETURNING *",
        [payment.id, finalStatus],
      );
      const sequenceResult = await tx.query(
        "SELECT COALESCE(MAX(event_sequence),0)+1 AS sequence FROM ywsp_webhook_events WHERE payment_id=$1",
        [payment.id],
      );
      const sequence = Number(sequenceResult.rows[0].sequence);
      const eventId = "ywsp_evt_" + randomUUID().replace(/-/g, "");
      const payload = {
        event_id: eventId,
        event_type: "payment." + finalStatus,
        event_sequence: sequence,
        created_at: new Date().toISOString(),
        data: {
          payment_id: payment.id,
          client_reference: payment.client_reference,
          status: finalStatus,
          amount: String(payment.amount),
          currency: payment.currency,
        },
      };
      await tx.query(
        "INSERT INTO ywsp_webhook_events(event_id,payment_id,event_type,event_sequence,payload) VALUES($1,$2,$3,$4,$5)",
        [eventId, payment.id, payload.event_type, sequence, payload],
      );
      const sim = (
        await tx.query("SELECT * FROM ywsp_simulations WHERE merchant_id=$1", [
          payment.merchant_id,
        ])
      ).rows[0];
      if (sim && sim.webhook_delivery !== "none") {
        const count =
          sim.webhook_delivery === "twice" ||
          sim.scenario === "duplicate_webhook"
            ? 2
            : 1;
        for (let index = 1; index <= count; index++) {
          await tx.query(
            "INSERT INTO ywsp_webhook_deliveries(event_id,delivery_index,next_attempt_at) VALUES($1,$2,now())",
            [eventId, index],
          );
        }
      }
      await tx.query(
        "INSERT INTO ywsp_payment_transitions(payment_id,from_status,to_status,rationale) VALUES($1,'pending',$2,$3)",
        [payment.id, finalStatus, rationale.trim()],
      );
      return this.present(updated.rows[0]);
    });
  }

  async get(id: string) {
    const row = (
      await this.db.query("SELECT * FROM ywsp_payments WHERE id=$1", [id])
    ).rows[0];
    if (!row) throw new NotFoundException("Payment not found");
    return this.present(row);
  }
  async getByReference(reference: string) {
    const row = (
      await this.db.query(
        "SELECT * FROM ywsp_payments WHERE client_reference=$1",
        [reference],
      )
    ).rows[0];
    if (!row) throw new NotFoundException("Payment reference not found");
    return this.present(row);
  }

  async balance(walletId: string, merchantId: string) {
    const row = (
      await this.db.query(
        "SELECT id,merchant_id,currency,available_balance::text FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2",
        [walletId, merchantId],
      )
    ).rows[0];
    if (!row) throw new NotFoundException("Wallet not found");
    return row;
  }
  async transactions(walletId: string, merchantId: string) {
    return (
      await this.db.query(
        "SELECT id,client_reference,amount::text,currency,status,created_at FROM ywsp_payments WHERE wallet_id=$1 AND merchant_id=$2 ORDER BY created_at DESC LIMIT 100",
        [walletId, merchantId],
      )
    ).rows;
  }
  async importStatement(input: {
    merchant_id: string;
    wallet_id: string;
    source_ref: string;
    rows: Array<{
      external_transaction_ref: string;
      amount: string;
      currency: string;
      direction: string;
      provider_status: string;
      occurred_at: string;
    }>;
  }) {
    if (
      !input ||
      Object.keys(input).some(
        (key) =>
          !["merchant_id", "wallet_id", "source_ref", "rows"].includes(key),
      ) ||
      !/^[\w-]{3,100}$/.test(input.merchant_id) ||
      !/^[\w-]{3,100}$/.test(input.wallet_id) ||
      typeof input.source_ref !== "string" ||
      !/^[\w.-]{3,128}$/.test(input.source_ref) ||
      !Array.isArray(input.rows) ||
      input.rows.length < 1 ||
      input.rows.length > 5000
    )
      throw new BadRequestException("Invalid statement batch");
    const allowedStatuses = [
      "succeeded",
      "failed",
      "pending",
      "unknown",
      "reversed",
    ];
    const seen = new Set<string>();
    const normalized = input.rows.map((row) => {
      if (
        !row ||
        Object.keys(row).some(
          (key) =>
            ![
              "external_transaction_ref",
              "amount",
              "currency",
              "direction",
              "provider_status",
              "occurred_at",
            ].includes(key),
        ) ||
        typeof row.external_transaction_ref !== "string" ||
        !/^[\w.-]{3,160}$/.test(row.external_transaction_ref) ||
        typeof row.amount !== "string" ||
        !/^[1-9]\d{0,17}$/.test(row.amount) ||
        !["YER", "SAR", "USD"].includes(row.currency) ||
        !["debit", "credit"].includes(row.direction) ||
        !allowedStatuses.includes(row.provider_status) ||
        typeof row.occurred_at !== "string" ||
        !Number.isFinite(Date.parse(row.occurred_at))
      )
        throw new BadRequestException("Invalid statement row");
      const duplicate = seen.has(row.external_transaction_ref);
      seen.add(row.external_transaction_ref);
      return {
        ...row,
        duplicate,
        occurred_at: new Date(row.occurred_at).toISOString(),
      };
    });
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify(
          normalized
            .map(({ duplicate: _d, ...r }) => r)
            .sort((a, b) =>
              a.external_transaction_ref.localeCompare(
                b.external_transaction_ref,
              ),
            ),
        ),
      )
      .digest("hex");
    return this.db.transaction(async (tx: PoolClient) => {
      const wallet = await tx.query(
        "SELECT id FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2 FOR UPDATE",
        [input.wallet_id, input.merchant_id],
      );
      if (!wallet.rowCount)
        throw new NotFoundException("Sandbox wallet not found");
      const batchId = "ywsp_stmt_" + randomUUID().replace(/-/g, "");
      const inserted = await tx.query(
        "INSERT INTO ywsp_statement_batches(id,merchant_id,wallet_id,source_ref,fingerprint,row_count) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *",
        [
          batchId,
          input.merchant_id,
          input.wallet_id,
          input.source_ref,
          fingerprint,
          normalized.length,
        ],
      );
      if (!inserted.rowCount)
        throw new ConflictException("Statement batch already imported");
      let matched = 0,
        exceptions = 0;
      const results = [];
      for (const row of normalized) {
        const paymentResult = row.duplicate
          ? { rows: [], rowCount: 0 }
          : await tx.query(
              "SELECT * FROM ywsp_payments WHERE merchant_id=$1 AND wallet_id=$2 AND client_reference=$3",
              [
                input.merchant_id,
                input.wallet_id,
                row.external_transaction_ref,
              ],
            );
        const payment = paymentResult.rows[0];
        let matchStatus = "unmatched";
        if (row.duplicate) matchStatus = "duplicate";
        else if (payment) {
          if (BigInt(payment.amount) !== BigInt(row.amount))
            matchStatus = "amount_mismatch";
          else if (payment.currency !== row.currency)
            matchStatus = "currency_mismatch";
          else if (
            (payment.status !== "succeeded" && payment.status !== "reversed") ||
            (payment.status === "succeeded" && row.direction !== "debit") ||
            (payment.status === "reversed" && row.direction !== "credit")
          )
            matchStatus = "direction_mismatch";
          else if (payment.status !== row.provider_status)
            matchStatus = "status_mismatch";
          else matchStatus = "matched";
        }
        if (matchStatus === "matched") matched++;
        else exceptions++;
        const item = await tx.query(
          "INSERT INTO ywsp_statement_items(batch_id,external_transaction_ref,amount,currency,direction,provider_status,occurred_at,match_status,payment_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,external_transaction_ref,match_status,payment_id",
          [
            batchId,
            row.external_transaction_ref,
            row.amount,
            row.currency,
            row.direction,
            row.provider_status,
            row.occurred_at,
            matchStatus,
            payment?.id ?? null,
          ],
        );
        results.push(item.rows[0]);
      }
      await tx.query(
        "UPDATE ywsp_statement_batches SET matched_count=$2,exception_count=$3 WHERE id=$1",
        [batchId, matched, exceptions],
      );
      return {
        id: batchId,
        merchant_id: input.merchant_id,
        wallet_id: input.wallet_id,
        row_count: normalized.length,
        matched_count: matched,
        exception_count: exceptions,
        items: results,
      };
    });
  }

  async listStatementBatches(merchantId: string, walletId: string) {
    if (!/^[\w-]{3,100}$/.test(merchantId) || !/^[\w-]{3,100}$/.test(walletId))
      throw new BadRequestException("Invalid merchant or wallet");
    return (
      await this.db.query(
        "SELECT id,source_ref,row_count,matched_count,exception_count,created_at FROM ywsp_statement_batches WHERE merchant_id=$1 AND wallet_id=$2 ORDER BY created_at DESC LIMIT 100",
        [merchantId, walletId],
      )
    ).rows;
  }

  async refund(
    paymentId: string,
    key: string,
    input: { amount?: string; reason?: string },
  ) {
    if (
      !key ||
      key.length > 128 ||
      !input ||
      Object.keys(input).some(
        (field) => !["amount", "reason"].includes(field),
      ) ||
      typeof input.amount !== "string" ||
      !/^[1-9]\d{0,17}$/.test(input.amount) ||
      typeof input.reason !== "string" ||
      input.reason.trim().length < 10 ||
      input.reason.trim().length > 500
    )
      throw new BadRequestException(
        "Valid idempotency key, amount and reason are required",
      );
    const amountText = input.amount as string;
    const reasonText = (input.reason as string).trim();
    const hash = createHash("sha256")
      .update(
        JSON.stringify({ paymentId, amount: amountText, reason: reasonText }),
      )
      .digest("hex");
    return this.db.transaction(async (tx: PoolClient) => {
      const paymentResult = await tx.query(
        "SELECT * FROM ywsp_payments WHERE id=$1 FOR UPDATE",
        [paymentId],
      );
      if (!paymentResult.rowCount)
        throw new NotFoundException("Sandbox payment not found");
      const payment = paymentResult.rows[0];
      const existing = await tx.query(
        "SELECT * FROM ywsp_refunds WHERE merchant_id=$1 AND idempotency_key=$2",
        [payment.merchant_id, key],
      );
      if (existing.rowCount) {
        if (existing.rows[0].request_hash !== hash)
          throw new ConflictException(
            "Refund idempotency key reused with different request",
          );
        return this.presentRefund(existing.rows[0], true);
      }
      if (payment.status !== "succeeded")
        throw new ConflictException("Only succeeded payments can be refunded");
      const activeDispute = await tx.query(
        "SELECT id FROM ywsp_disputes WHERE payment_id=$1 AND status IN ('open','evidence_submitted','customer_won_pending_chargeback')",
        [paymentId],
      );
      if (activeDispute.rowCount)
        throw new ConflictException(
          "Refunds are blocked while a dispute is active",
        );
      const total = await tx.query(
        "SELECT (COALESCE((SELECT sum(amount) FROM ywsp_refunds WHERE payment_id=$1),0)+COALESCE((SELECT sum(amount) FROM ywsp_chargebacks WHERE payment_id=$1),0))::text AS amount",
        [paymentId],
      );
      const remaining = BigInt(payment.amount) - BigInt(total.rows[0].amount);
      const amount = BigInt(amountText);
      if (amount > remaining)
        throw new ConflictException(
          "Refund exceeds remaining refundable amount",
        );
      const wallet = await tx.query(
        "SELECT * FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2 FOR UPDATE",
        [payment.wallet_id, payment.merchant_id],
      );
      if (!wallet.rowCount)
        throw new NotFoundException("Sandbox wallet not found");
      const id = "ywsp_ref_" + randomUUID().replace(/-/g, "");
      const result = await tx.query(
        "INSERT INTO ywsp_refunds(id,payment_id,merchant_id,idempotency_key,request_hash,amount,currency,status,reason) VALUES($1,$2,$3,$4,$5,$6,$7,'succeeded',$8) RETURNING *",
        [
          id,
          paymentId,
          payment.merchant_id,
          key,
          hash,
          amountText,
          payment.currency,
          reasonText,
        ],
      );
      await tx.query(
        "UPDATE ywsp_wallets SET available_balance=available_balance+$1 WHERE id=$2",
        [amountText, payment.wallet_id],
      );
      await tx.query(
        "INSERT INTO ywsp_ledger_entries(payment_id,wallet_id,entry_type,account_code,amount,currency) VALUES($1,$2,'credit','wallet_available',$3,$4),($1,$2,'debit','sandbox_provider_clearing',$3,$4)",
        [paymentId, payment.wallet_id, amountText, payment.currency],
      );
      await tx.query(
        "INSERT INTO ywsp_refund_transitions(refund_id,to_status,rationale) VALUES($1,'succeeded',$2)",
        [id, "Refund posted: " + reasonText],
      );
      const seq = await tx.query(
        "SELECT COALESCE(MAX(event_sequence),0)+1 AS sequence FROM ywsp_webhook_events WHERE payment_id=$1",
        [paymentId],
      );
      const eventId = "ywsp_evt_" + randomUUID().replace(/-/g, "");
      const payload = {
        event_id: eventId,
        event_type: "payment.refunded",
        event_sequence: Number(seq.rows[0].sequence),
        created_at: new Date().toISOString(),
        data: {
          payment_id: paymentId,
          refund_id: id,
          client_reference: payment.client_reference,
          status: "succeeded",
          amount: amountText,
          currency: payment.currency,
        },
      };
      await tx.query(
        "INSERT INTO ywsp_webhook_events(event_id,payment_id,event_type,event_sequence,payload) VALUES($1,$2,$3,$4,$5)",
        [
          eventId,
          paymentId,
          payload.event_type,
          payload.event_sequence,
          payload,
        ],
      );
      const sim = (
        await tx.query(
          "SELECT webhook_delivery FROM ywsp_simulations WHERE merchant_id=$1",
          [payment.merchant_id],
        )
      ).rows[0];
      if (!sim || sim.webhook_delivery !== "none")
        await tx.query(
          "INSERT INTO ywsp_webhook_deliveries(event_id,delivery_index,next_attempt_at) VALUES($1,1,now())",
          [eventId],
        );
      return this.presentRefund(result.rows[0], false);
    });
  }

  private presentRefund(row: Record<string, any>, replayed: boolean) {
    return {
      id: row.id,
      payment_id: row.payment_id,
      amount: String(row.amount),
      currency: row.currency,
      status: row.status,
      reason: row.reason,
      created_at: new Date(row.created_at).toISOString(),
      replayed,
    };
  }

  async openDispute(
    paymentId: string,
    key: string,
    input: {
      amount?: string;
      reason_code?: string;
      description?: string;
      response_due_at?: string;
    },
  ) {
    const reasonCodes = [
      "unauthorized",
      "duplicate",
      "not_received",
      "not_as_described",
      "incorrect_amount",
      "other",
    ];
    if (
      !key ||
      key.length > 128 ||
      !input ||
      Object.keys(input).some(
        (field) =>
          !["amount", "reason_code", "description", "response_due_at"].includes(
            field,
          ),
      ) ||
      typeof input.amount !== "string" ||
      !/^[1-9]\d{0,17}$/.test(input.amount) ||
      typeof input.reason_code !== "string" ||
      !reasonCodes.includes(input.reason_code) ||
      typeof input.description !== "string" ||
      input.description.trim().length < 10 ||
      input.description.trim().length > 2000 ||
      (input.response_due_at !== undefined &&
        (!Number.isFinite(Date.parse(input.response_due_at)) ||
          Date.parse(input.response_due_at) <= Date.now()))
    )
      throw new BadRequestException(
        "Valid dispute amount, reason, description and optional future deadline are required",
      );
    const amountText = input.amount as string;
    const reasonCode = input.reason_code as string;
    const description = (input.description as string).trim();
    const hash = createHash("sha256")
      .update(
        JSON.stringify({
          paymentId,
          amount: amountText,
          reason_code: reasonCode,
          description,
          response_due_at: input.response_due_at ?? null,
        }),
      )
      .digest("hex");
    return this.db.transaction(async (tx: PoolClient) => {
      const paymentResult = await tx.query(
        "SELECT * FROM ywsp_payments WHERE id=$1 FOR UPDATE",
        [paymentId],
      );
      if (!paymentResult.rowCount)
        throw new NotFoundException("Sandbox payment not found");
      const payment = paymentResult.rows[0];
      const prior = await tx.query(
        "SELECT * FROM ywsp_disputes WHERE merchant_id=$1 AND idempotency_key=$2",
        [payment.merchant_id, key],
      );
      if (prior.rowCount) {
        if (prior.rows[0].request_hash !== hash)
          throw new ConflictException(
            "Dispute idempotency key reused with different request",
          );
        return this.presentDispute(prior.rows[0], true);
      }
      if (payment.status !== "succeeded")
        throw new ConflictException("Only succeeded payments can be disputed");
      const existingDispute = await tx.query(
        "SELECT id FROM ywsp_disputes WHERE payment_id=$1",
        [paymentId],
      );
      if (existingDispute.rowCount)
        throw new ConflictException(
          "A dispute already exists for this payment",
        );
      const totals = await tx.query(
        "SELECT (COALESCE((SELECT sum(amount) FROM ywsp_refunds WHERE payment_id=$1),0)+COALESCE((SELECT sum(amount) FROM ywsp_chargebacks WHERE payment_id=$1),0))::text AS amount",
        [paymentId],
      );
      const amount = BigInt(amountText);
      if (amount > BigInt(payment.amount) - BigInt(totals.rows[0].amount))
        throw new ConflictException(
          "Dispute exceeds the unrefunded and uncharged payment amount",
        );
      const id = "ywsp_disp_" + randomUUID().replace(/-/g, "");
      const inserted = await tx.query(
        "INSERT INTO ywsp_disputes(id,payment_id,merchant_id,idempotency_key,request_hash,amount,currency,reason_code,description,status,response_due_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'open',$10) RETURNING *",
        [
          id,
          paymentId,
          payment.merchant_id,
          key,
          hash,
          amountText,
          payment.currency,
          reasonCode,
          description,
          input.response_due_at ?? null,
        ],
      );
      await tx.query(
        "INSERT INTO ywsp_dispute_transitions(dispute_id,from_status,to_status,rationale) VALUES($1,NULL,'open','Dispute opened: ' || left($2,970))",
        [id, description],
      );
      return this.presentDispute(inserted.rows[0], false);
    });
  }

  async addDisputeEvidence(
    disputeId: string,
    input: {
      evidence_type?: string;
      evidence_ref?: string;
      description?: string;
    },
  ) {
    const types = [
      "transaction_receipt",
      "delivery_proof",
      "customer_communication",
      "service_record",
      "other",
    ];
    if (
      !input ||
      Object.keys(input).some(
        (field) =>
          !["evidence_type", "evidence_ref", "description"].includes(field),
      ) ||
      typeof input.evidence_type !== "string" ||
      !types.includes(input.evidence_type) ||
      typeof input.evidence_ref !== "string" ||
      input.evidence_ref.trim().length < 3 ||
      input.evidence_ref.trim().length > 256 ||
      typeof input.description !== "string" ||
      input.description.trim().length < 10 ||
      input.description.trim().length > 1000
    )
      throw new BadRequestException(
        "Valid evidence type, opaque reference and description are required",
      );
    const evidenceType = input.evidence_type as string;
    const evidenceRef = (input.evidence_ref as string).trim();
    const evidenceDescription = (input.description as string).trim();
    return this.db.transaction(async (tx: PoolClient) => {
      const disputeResult = await tx.query(
        "SELECT * FROM ywsp_disputes WHERE id=$1 FOR UPDATE",
        [disputeId],
      );
      if (!disputeResult.rowCount)
        throw new NotFoundException("Dispute not found");
      const dispute = disputeResult.rows[0];
      if (!["open", "evidence_submitted"].includes(dispute.status))
        throw new ConflictException(
          "Evidence cannot be added after dispute resolution",
        );
      const count = await tx.query(
        "SELECT count(*)::int AS count FROM ywsp_dispute_evidence WHERE dispute_id=$1",
        [disputeId],
      );
      if (count.rows[0].count >= 50)
        throw new ConflictException("Dispute evidence limit reached");
      const id = "ywsp_evd_" + randomUUID().replace(/-/g, "");
      const evidence = await tx.query(
        "INSERT INTO ywsp_dispute_evidence(id,dispute_id,evidence_type,evidence_ref,description) VALUES($1,$2,$3,$4,$5) RETURNING id,dispute_id,evidence_type,evidence_ref,description,created_at",
        [id, disputeId, evidenceType, evidenceRef, evidenceDescription],
      );
      if (dispute.status === "open") {
        await tx.query(
          "UPDATE ywsp_disputes SET status='evidence_submitted',updated_at=now() WHERE id=$1",
          [disputeId],
        );
        await tx.query(
          "INSERT INTO ywsp_dispute_transitions(dispute_id,from_status,to_status,rationale) VALUES($1,'open','evidence_submitted','Evidence submitted: ' || $2)",
          [disputeId, evidenceDescription],
        );
      }
      return evidence.rows[0];
    });
  }

  async decideDispute(
    disputeId: string,
    outcome: "merchant_won" | "customer_won",
    rationale: string,
  ) {
    if (
      !["merchant_won", "customer_won"].includes(outcome) ||
      typeof rationale !== "string" ||
      rationale.trim().length < 10 ||
      rationale.trim().length > 1000
    )
      throw new BadRequestException(
        "Valid dispute outcome and rationale are required",
      );
    return this.db.transaction(async (tx: PoolClient) => {
      const disputeResult = await tx.query(
        "SELECT * FROM ywsp_disputes WHERE id=$1 FOR UPDATE",
        [disputeId],
      );
      if (!disputeResult.rowCount)
        throw new NotFoundException("Dispute not found");
      const dispute = disputeResult.rows[0];
      if (!["open", "evidence_submitted"].includes(dispute.status))
        throw new ConflictException("Dispute has already been decided");
      const next =
        outcome === "merchant_won"
          ? "merchant_won"
          : "customer_won_pending_chargeback";
      await tx.query(
        "UPDATE ywsp_disputes SET status=$2,updated_at=now() WHERE id=$1",
        [disputeId, next],
      );
      await tx.query(
        "INSERT INTO ywsp_dispute_transitions(dispute_id,from_status,to_status,rationale) VALUES($1,$2,$3,$4)",
        [disputeId, dispute.status, next, rationale.trim()],
      );
      return this.presentDispute(
        { ...dispute, status: next, updated_at: new Date() },
        false,
      );
    });
  }

  async postChargeback(disputeId: string, key: string, rationale: string) {
    if (
      !key ||
      key.length > 128 ||
      typeof rationale !== "string" ||
      rationale.trim().length < 10 ||
      rationale.trim().length > 1000
    )
      throw new BadRequestException(
        "Idempotency key and chargeback rationale are required",
      );
    const requestHash = createHash("sha256")
      .update(JSON.stringify({ disputeId, rationale: rationale.trim() }))
      .digest("hex");
    return this.db.transaction(async (tx: PoolClient) => {
      const disputeResult = await tx.query(
        "SELECT * FROM ywsp_disputes WHERE id=$1",
        [disputeId],
      );
      if (!disputeResult.rowCount)
        throw new NotFoundException("Dispute not found");
      const paymentId = disputeResult.rows[0].payment_id;
      const paymentResult = await tx.query(
        "SELECT * FROM ywsp_payments WHERE id=$1 FOR UPDATE",
        [paymentId],
      );
      if (!paymentResult.rowCount)
        throw new NotFoundException("Sandbox payment not found");
      const payment = paymentResult.rows[0];
      const disputeLocked = await tx.query(
        "SELECT * FROM ywsp_disputes WHERE id=$1 FOR UPDATE",
        [disputeId],
      );
      const dispute = disputeLocked.rows[0];
      const existing = await tx.query(
        "SELECT * FROM ywsp_chargebacks WHERE merchant_id=$1 AND idempotency_key=$2",
        [payment.merchant_id, key],
      );
      if (existing.rowCount) {
        if (
          existing.rows[0].dispute_id !== disputeId ||
          existing.rows[0].request_hash !== requestHash
        )
          throw new ConflictException(
            "Chargeback idempotency key reused with a different request",
          );
        return this.presentChargeback(existing.rows[0], true);
      }
      if (dispute.status !== "customer_won_pending_chargeback")
        throw new ConflictException(
          "Only customer-won disputes can be charged back",
        );
      const totals = await tx.query(
        "SELECT (COALESCE((SELECT sum(amount) FROM ywsp_refunds WHERE payment_id=$1),0)+COALESCE((SELECT sum(amount) FROM ywsp_chargebacks WHERE payment_id=$1),0))::text AS amount",
        [paymentId],
      );
      if (
        BigInt(dispute.amount) >
        BigInt(payment.amount) - BigInt(totals.rows[0].amount)
      )
        throw new ConflictException(
          "Dispute amount is no longer chargeback-eligible",
        );
      const wallet = await tx.query(
        "SELECT * FROM ywsp_wallets WHERE id=$1 AND merchant_id=$2 AND currency=$3 FOR UPDATE",
        [payment.wallet_id, payment.merchant_id, payment.currency],
      );
      if (!wallet.rowCount)
        throw new NotFoundException("Sandbox wallet not found");
      if (BigInt(wallet.rows[0].available_balance) < BigInt(dispute.amount))
        throw new ConflictException(
          "Insufficient wallet balance; chargeback remains pending funds",
        );
      const id = "ywsp_cb_" + randomUUID().replace(/-/g, "");
      const inserted = await tx.query(
        "INSERT INTO ywsp_chargebacks(id,dispute_id,payment_id,merchant_id,idempotency_key,request_hash,amount,currency,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'posted') RETURNING *",
        [
          id,
          disputeId,
          paymentId,
          payment.merchant_id,
          key,
          requestHash,
          dispute.amount,
          payment.currency,
        ],
      );
      await tx.query(
        "UPDATE ywsp_wallets SET available_balance=available_balance-$1 WHERE id=$2",
        [dispute.amount, payment.wallet_id],
      );
      await tx.query(
        "INSERT INTO ywsp_ledger_entries(payment_id,wallet_id,entry_type,account_code,amount,currency) VALUES($1,$2,'debit','wallet_available',$3,$4),($1,$2,'credit','sandbox_provider_clearing',$3,$4)",
        [paymentId, payment.wallet_id, dispute.amount, payment.currency],
      );
      await tx.query(
        "UPDATE ywsp_disputes SET status='chargeback_posted',updated_at=now() WHERE id=$1",
        [disputeId],
      );
      await tx.query(
        "INSERT INTO ywsp_dispute_transitions(dispute_id,from_status,to_status,rationale) VALUES($1,'customer_won_pending_chargeback','chargeback_posted',$2)",
        [disputeId, rationale.trim()],
      );
      const seq = await tx.query(
        "SELECT COALESCE(MAX(event_sequence),0)+1 AS sequence FROM ywsp_webhook_events WHERE payment_id=$1",
        [paymentId],
      );
      const eventId = "ywsp_evt_" + randomUUID().replace(/-/g, "");
      const payload = {
        event_id: eventId,
        event_type: "payment.chargeback_posted",
        event_sequence: Number(seq.rows[0].sequence),
        created_at: new Date().toISOString(),
        data: {
          payment_id: paymentId,
          dispute_id: disputeId,
          chargeback_id: id,
          client_reference: payment.client_reference,
          status: "chargeback_posted",
          amount: String(dispute.amount),
          currency: payment.currency,
        },
      };
      await tx.query(
        "INSERT INTO ywsp_webhook_events(event_id,payment_id,event_type,event_sequence,payload) VALUES($1,$2,$3,$4,$5)",
        [
          eventId,
          paymentId,
          payload.event_type,
          payload.event_sequence,
          payload,
        ],
      );
      const sim = (
        await tx.query(
          "SELECT webhook_delivery FROM ywsp_simulations WHERE merchant_id=$1",
          [payment.merchant_id],
        )
      ).rows[0];
      if (!sim || sim.webhook_delivery !== "none")
        await tx.query(
          "INSERT INTO ywsp_webhook_deliveries(event_id,delivery_index,next_attempt_at) VALUES($1,1,now())",
          [eventId],
        );
      return this.presentChargeback(inserted.rows[0], false);
    });
  }

  async getDispute(disputeId: string) {
    const result = await this.db.query(
      "SELECT * FROM ywsp_disputes WHERE id=$1",
      [disputeId],
    );
    if (!result.rowCount) throw new NotFoundException("Dispute not found");
    const [evidence, transitions, chargeback] = await Promise.all([
      this.db.query(
        "SELECT id,evidence_type,evidence_ref,description,created_at FROM ywsp_dispute_evidence WHERE dispute_id=$1 ORDER BY created_at,id",
        [disputeId],
      ),
      this.db.query(
        "SELECT from_status,to_status,rationale,created_at FROM ywsp_dispute_transitions WHERE dispute_id=$1 ORDER BY created_at,id",
        [disputeId],
      ),
      this.db.query(
        "SELECT id,amount::text,currency,status,created_at FROM ywsp_chargebacks WHERE dispute_id=$1",
        [disputeId],
      ),
    ]);
    return {
      ...this.presentDispute(result.rows[0], false),
      evidence: evidence.rows,
      transitions: transitions.rows,
      chargeback: chargeback.rows[0] ?? null,
    };
  }

  async listDisputes(merchantId: string, status?: string) {
    if (
      !/^[\w-]{3,100}$/.test(merchantId) ||
      (status !== undefined &&
        ![
          "open",
          "evidence_submitted",
          "merchant_won",
          "customer_won_pending_chargeback",
          "chargeback_posted",
        ].includes(status))
    )
      throw new BadRequestException("Invalid merchant or dispute status");
    const result = await this.db.query(
      "SELECT * FROM ywsp_disputes WHERE merchant_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY created_at DESC LIMIT 100",
      [merchantId, status ?? null],
    );
    return result.rows.map((row) => this.presentDispute(row, false));
  }

  private presentDispute(row: Record<string, any>, replayed: boolean) {
    return {
      id: row.id,
      payment_id: row.payment_id,
      amount: String(row.amount),
      currency: row.currency,
      reason_code: row.reason_code,
      description: row.description,
      status: row.status,
      response_due_at: row.response_due_at
        ? new Date(row.response_due_at).toISOString()
        : null,
      created_at: new Date(row.created_at).toISOString(),
      updated_at: new Date(row.updated_at).toISOString(),
      replayed,
    };
  }

  private presentChargeback(row: Record<string, any>, replayed: boolean) {
    return {
      id: row.id,
      dispute_id: row.dispute_id,
      payment_id: row.payment_id,
      amount: String(row.amount),
      currency: row.currency,
      status: row.status,
      created_at: new Date(row.created_at).toISOString(),
      replayed,
    };
  }

  async configure(input: {
    merchant_id: string;
    scenario: YwspScenario;
    processing_delay_ms?: number;
    webhook_delay_ms?: number;
    webhook_delivery?: "once" | "twice" | "none";
  }) {
    if (
      !input ||
      typeof input.merchant_id !== "string" ||
      !/^[\w-]{3,100}$/.test(input.merchant_id) ||
      !scenarios.has(input.scenario) ||
      !["once", "twice", "none", undefined].includes(input.webhook_delivery)
    )
      throw new BadRequestException("Invalid simulation configuration");
    const p = input.processing_delay_ms ?? 0,
      w = input.webhook_delay_ms ?? 0;
    if (![p, w].every((n) => Number.isInteger(n) && n >= 0 && n <= 60000))
      throw new BadRequestException("Delays must be 0..60000 ms");
    return (
      await this.db.query(
        "INSERT INTO ywsp_simulations(merchant_id,scenario,processing_delay_ms,webhook_delay_ms,webhook_delivery) VALUES($1,$2,$3,$4,$5) ON CONFLICT(merchant_id) DO UPDATE SET scenario=EXCLUDED.scenario,processing_delay_ms=EXCLUDED.processing_delay_ms,webhook_delay_ms=EXCLUDED.webhook_delay_ms,webhook_delivery=EXCLUDED.webhook_delivery,updated_at=now() RETURNING merchant_id,scenario,processing_delay_ms,webhook_delay_ms,webhook_delivery",
        [
          input.merchant_id,
          input.scenario,
          p,
          w,
          input.webhook_delivery ?? "once",
        ],
      )
    ).rows[0];
  }
  private present(row: Record<string, any>) {
    return {
      id: row.id,
      client_reference: row.client_reference,
      status: row.status,
      amount: String(row.amount),
      currency: row.currency,
      created_at: new Date(row.created_at).toISOString(),
    };
  }
}
