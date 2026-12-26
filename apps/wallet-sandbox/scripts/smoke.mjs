import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import pg from "pg";

const baseUrl = process.env.YWSP_BASE_URL ?? "http://127.0.0.1:4010";
const apiKey = process.env.YWSP_API_KEY;
const apiSecret = process.env.YWSP_API_SECRET;
const adminToken = process.env.YWSP_ADMIN_TOKEN;
const webhookSecret = process.env.YWSP_WEBHOOK_SECRET;
if (!apiKey || !apiSecret || !adminToken || !webhookSecret)
  throw new Error("YWSP API and admin credentials are required");

const webhookAttempts = new Map();
const database = new pg.Pool({
  connectionString: process.env.YWSP_DATABASE_URL,
});
const receiver = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const raw = Buffer.concat(chunks).toString();
    const payload = JSON.parse(raw);
    const timestamp = String(request.headers["x-ywsp-timestamp"] ?? "");
    const suppliedSignature = String(request.headers["x-ywsp-signature"] ?? "");
    const expectedSignature = createHmac("sha256", webhookSecret)
      .update(timestamp + "." + raw)
      .digest("hex");
    if (
      request.method !== "POST" ||
      request.url !== "/webhook" ||
      request.headers["x-ywsp-event-id"] !== payload.event_id ||
      suppliedSignature !== expectedSignature
    ) {
      response.writeHead(401);
      response.end();
      return;
    }
    const reference = payload.data.client_reference;
    const attempt = (webhookAttempts.get(reference) ?? 0) + 1;
    webhookAttempts.set(reference, attempt);
    const deliveryAttempt = Number(
      request.headers["x-ywsp-delivery-attempt"] ?? 0,
    );
    const status = reference.startsWith("dead_")
      ? deliveryAttempt >= 8
        ? 503
        : 204
      : reference.startsWith("retry_") || reference.startsWith("replay_")
        ? attempt === 1
          ? 503
          : 204
        : 204;
    response.writeHead(status);
    response.end();
  });
});
await new Promise((resolve) => receiver.listen(4011, "127.0.0.1", resolve));

async function signedCreate(body, key) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", apiSecret)
    .update(timestamp + "." + raw)
    .digest("hex");
  return fetch(baseUrl + "/v1/payments", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": key,
      "x-ywsp-timestamp": timestamp,
      "x-ywsp-signature": signature,
    },
    body: raw,
  });
}
async function configure(
  scenario,
  webhookDelivery = "none",
  webhookDelayMs = 0,
) {
  const response = await fetch(baseUrl + "/v1/admin/simulations", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + adminToken,
    },
    body: JSON.stringify({
      merchant_id: "merchant_demo_001",
      scenario,
      webhook_delivery: webhookDelivery,
      webhook_delay_ms: webhookDelayMs,
    }),
  });
  assert.equal(response.status, 201);
}
async function admin(path, options = {}) {
  return fetch(baseUrl + "/v1/admin/webhook-deliveries" + path, {
    ...options,
    headers: {
      authorization: "Bearer " + adminToken,
      "content-type": "application/json",
      ...(options.headers ?? {}),
    },
  });
}
async function waitForDelivery(reference, status, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await admin("?limit=100");
    assert.equal(response.status, 200);
    const rows = await response.json();
    const byReference = await fetch(
      baseUrl + "/v1/payments/by-reference/" + encodeURIComponent(reference),
      { headers: { "x-ywsp-api-key": apiKey } },
    );
    if (byReference.status === 200) {
      const payment = await byReference.json();
      const matching = rows.filter(
        (row) =>
          row.client_reference === reference &&
          row.status === status &&
          (status !== "pending" || row.attempts >= 1) &&
          row.event_type === "payment." + payment.status,
      );
      const delivery = matching;
      if (delivery.length) return delivery;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    "Timed out waiting for webhook delivery status " +
      status +
      " for " +
      reference,
  );
}
async function waitForEvent(reference, eventType, status, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await admin("?limit=100");
    assert.equal(response.status, 200);
    const rows = await response.json();
    const matching = rows.filter(
      (row) =>
        row.client_reference === reference &&
        row.event_type === eventType &&
        row.status === status,
    );
    if (matching.length) return matching;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for " + eventType + " " + status);
}
async function balance() {
  const response = await fetch(
    baseUrl +
      "/v1/wallets/wallet_demo_001/balance?merchant_id=merchant_demo_001",
    { headers: { "x-ywsp-api-key": apiKey } },
  );
  assert.equal(response.status, 200);
  return BigInt((await response.json()).available_balance);
}
try {
  await configure("success");
  const before = await balance();
  const key = "smoke_" + randomUUID().replaceAll("-", "");
  const body = {
    merchant_id: "merchant_demo_001",
    wallet_id: "wallet_demo_001",
    client_reference: key,
    amount: "10000",
    currency: "YER",
    description: "YWSP smoke test",
  };
  const concurrent = await Promise.all([
    signedCreate(body, key),
    signedCreate(body, key),
  ]);
  assert.equal(concurrent[0].status, 201);
  assert.equal(concurrent[1].status, 201);
  const firstPayment = await concurrent[0].json();
  const concurrentReplay = await concurrent[1].json();
  assert.equal(concurrentReplay.id, firstPayment.id);
  const reorderedBody = {
    currency: body.currency,
    amount: body.amount,
    client_reference: body.client_reference,
    wallet_id: body.wallet_id,
    merchant_id: body.merchant_id,
    description: body.description,
  };
  const replay = await signedCreate(reorderedBody, key);
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).id, firstPayment.id);
  const conflict = await signedCreate({ ...body, amount: "10001" }, key);
  assert.equal(conflict.status, 409);
  const query = await fetch(
    baseUrl + "/v1/payments/by-reference/" + encodeURIComponent(key),
    { headers: { "x-ywsp-api-key": apiKey } },
  );
  assert.equal(query.status, 200);
  assert.equal((await query.json()).status, "succeeded");
  const afterSuccess = await balance();
  assert.equal(before - afterSuccess, 10000n);

  await configure("timeout_before_acceptance");
  const rejectedKey = "smoke_" + randomUUID().replaceAll("-", "");
  const rejectedBody = { ...body, client_reference: rejectedKey };
  const rejected = await signedCreate(rejectedBody, rejectedKey);
  assert.equal(rejected.status, 503);
  const absent = await fetch(
    baseUrl + "/v1/payments/by-reference/" + encodeURIComponent(rejectedKey),
    { headers: { "x-ywsp-api-key": apiKey } },
  );
  assert.equal(absent.status, 404);

  await configure("timeout_after_acceptance");
  const timeoutKey = "smoke_" + randomUUID().replaceAll("-", "");
  const timeoutBody = {
    ...body,
    client_reference: timeoutKey,
    amount: "12000",
  };
  const timeout = await signedCreate(timeoutBody, timeoutKey);
  assert.equal(timeout.status, 503);
  const recovered = await fetch(
    baseUrl + "/v1/payments/by-reference/" + encodeURIComponent(timeoutKey),
    { headers: { "x-ywsp-api-key": apiKey } },
  );
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).status, "succeeded");
  const finalBalance = await balance();
  assert.equal(afterSuccess - finalBalance, 12000n);
  await configure("success", "once");
  const retryReference = "retry_" + randomUUID().replaceAll("-", "");
  const retryBody = {
    ...body,
    client_reference: retryReference,
    amount: "2000",
  };
  assert.equal((await signedCreate(retryBody, retryReference)).status, 201);
  const retried = await waitForDelivery(retryReference, "delivered");
  assert.equal(retried[0].attempts, 2);
  assert.equal(webhookAttempts.get(retryReference), 2);

  await configure("success", "once");
  const replayReference = "replay_" + randomUUID().replaceAll("-", "");
  const replayBody = {
    ...body,
    client_reference: replayReference,
    amount: "3000",
  };
  assert.equal((await signedCreate(replayBody, replayReference)).status, 201);
  const pending = await waitForDelivery(replayReference, "pending");
  assert.equal(pending[0].attempts, 1);
  const replayResponse = await admin("/" + pending[0].id + "/replay", {
    method: "POST",
    body: JSON.stringify({ rationale: "Verify manual replay from smoke test" }),
  });
  assert.equal(replayResponse.status, 201);
  const deliveredAfterReplay = await waitForDelivery(
    replayReference,
    "delivered",
  );
  assert.equal(deliveredAfterReplay[0].attempts, 1);

  await configure("success", "once", 60000);
  const deadReference = "dead_" + randomUUID().replaceAll("-", "");
  const deadBody = { ...body, client_reference: deadReference, amount: "1500" };
  assert.equal((await signedCreate(deadBody, deadReference)).status, 201);
  const queuedDead = await database.query(
    "SELECT d.id FROM ywsp_webhook_deliveries d JOIN ywsp_webhook_events e USING(event_id) WHERE e.payload->'data'->>'client_reference'=$1 AND d.status='pending'",
    [deadReference],
  );
  assert.equal(queuedDead.rowCount, 1);
  await database.query(
    "UPDATE ywsp_webhook_deliveries SET attempts=7,next_attempt_at=now() WHERE id=$1",
    [queuedDead.rows[0].id],
  );
  const deadLetter = await waitForDelivery(deadReference, "dead");
  assert.equal(deadLetter[0].attempts, 8);
  const deadReplay = await admin("/" + deadLetter[0].id + "/replay", {
    method: "POST",
    body: JSON.stringify({
      rationale: "Verify dead-letter replay from smoke test",
    }),
  });
  assert.equal(deadReplay.status, 201);
  const recoveredDeadLetter = await waitForDelivery(deadReference, "delivered");
  assert.equal(recoveredDeadLetter[0].attempts, 1);

  await configure("pending", "once", 5000);
  const orderedReference = "ordered_" + randomUUID().replaceAll("-", "");
  const orderedBody = {
    ...body,
    client_reference: orderedReference,
    amount: "5000",
  };
  const pendingResponse = await signedCreate(orderedBody, orderedReference);
  assert.equal(pendingResponse.status, 201);
  const pendingPayment = await pendingResponse.json();
  assert.equal(pendingPayment.status, "pending");
  const transitionResponse = await fetch(
    baseUrl +
      "/v1/admin/payments/" +
      encodeURIComponent(pendingPayment.id) +
      "/transition",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        status: "succeeded",
        rationale: "Complete pending payment for out-of-order webhook test",
      }),
    },
  );
  assert.equal(transitionResponse.status, 201);
  const terminalEvent = await waitForEvent(
    orderedReference,
    "payment.succeeded",
    "delivered",
  );
  const pendingEvent = await waitForEvent(
    orderedReference,
    "payment.pending",
    "delivered",
  );
  assert.equal(terminalEvent[0].event_sequence, 2);
  assert.equal(pendingEvent[0].event_sequence, 1);
  assert.ok(
    new Date(terminalEvent[0].delivered_at) <
      new Date(pendingEvent[0].delivered_at),
  );

  await configure("duplicate_webhook", "twice");
  const duplicateReference = "duplicate_" + randomUUID().replaceAll("-", "");
  const duplicateBody = {
    ...body,
    client_reference: duplicateReference,
    amount: "4000",
  };
  assert.equal(
    (await signedCreate(duplicateBody, duplicateReference)).status,
    201,
  );
  const duplicateDeliveries = await waitForDelivery(
    duplicateReference,
    "delivered",
  );
  assert.equal(duplicateDeliveries.length, 2);

  // Reconciliation: exact match, duplicate row, and amount discrepancy.
  await configure("success", "none");
  const statementReference = "statement_" + randomUUID().replaceAll("-", "");
  const statementPaymentResponse = await signedCreate(
    { ...body, client_reference: statementReference, amount: "1000" },
    statementReference,
  );
  assert.equal(statementPaymentResponse.status, 201);
  const statementPayment = await statementPaymentResponse.json();
  const statementResponse = await fetch(
    baseUrl + "/v1/admin/statements/import",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        merchant_id: "merchant_demo_001",
        wallet_id: "wallet_demo_001",
        source_ref: "smoke_statement_" + randomUUID(),
        rows: [
          {
            external_transaction_ref: statementReference,
            amount: "1000",
            currency: "YER",
            direction: "debit",
            provider_status: "succeeded",
            occurred_at: new Date().toISOString(),
          },
          {
            external_transaction_ref: statementReference,
            amount: "1000",
            currency: "YER",
            direction: "debit",
            provider_status: "succeeded",
            occurred_at: new Date().toISOString(),
          },
          {
            external_transaction_ref: key,
            amount: "9999",
            currency: "YER",
            direction: "debit",
            provider_status: "succeeded",
            occurred_at: new Date().toISOString(),
          },
          {
            external_transaction_ref: "missing_" + randomUUID(),
            amount: "10",
            currency: "YER",
            direction: "debit",
            provider_status: "succeeded",
            occurred_at: new Date().toISOString(),
          },
        ],
      }),
    },
  );
  assert.equal(statementResponse.status, 201);
  const statement = await statementResponse.json();
  assert.equal(statement.row_count, 4);
  assert.equal(statement.matched_count, 1);
  assert.equal(statement.exception_count, 3);
  assert.deepEqual(
    statement.items.map((item) => item.match_status),
    ["matched", "duplicate", "amount_mismatch", "unmatched"],
  );

  // Refunds are idempotent, capped at the original payment amount, and append reversing entries.
  const beforeRefund = await balance();
  const refundKey = "refund_" + randomUUID().replaceAll("-", "");
  const refundRequest = { amount: "4000", reason: "Smoke test partial refund" };
  const refundCalls = await Promise.all(
    [1, 2].map(() =>
      fetch(baseUrl + "/v1/admin/payments/" + firstPayment.id + "/refunds", {
        method: "POST",
        headers: {
          authorization: "Bearer " + adminToken,
          "content-type": "application/json",
          "idempotency-key": refundKey,
        },
        body: JSON.stringify(refundRequest),
      }),
    ),
  );
  assert.equal(refundCalls[0].status, 201);
  assert.equal(refundCalls[1].status, 201);
  const refund = await refundCalls[0].json();
  const concurrentRefundReplay = await refundCalls[1].json();
  assert.equal(refund.amount, "4000");
  assert.equal(concurrentRefundReplay.id, refund.id);
  const ledgerTotals = await database.query(
    "SELECT entry_type,sum(amount)::text AS amount FROM ywsp_ledger_entries WHERE payment_id=$1 GROUP BY entry_type",
    [firstPayment.id],
  );
  assert.equal(ledgerTotals.rowCount, 2);
  assert.equal(ledgerTotals.rows[0].amount, ledgerTotals.rows[1].amount);
  assert.equal(await balance(), beforeRefund + 4000n);
  const overRefund = await fetch(
    baseUrl + "/v1/admin/payments/" + firstPayment.id + "/refunds",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": "over_" + randomUUID(),
      },
      body: JSON.stringify({
        amount: "7000",
        reason: "Attempt to exceed refundable amount",
      }),
    },
  );
  assert.equal(overRefund.status, 409);

  // Disputes retain evidence and decisions; customer-won disputes post one balanced chargeback.
  await configure("success", "none");
  const disputeReference = "dispute_" + randomUUID().replaceAll("-", "");
  const disputePaymentResponse = await signedCreate(
    { ...body, client_reference: disputeReference, amount: "8000" },
    disputeReference,
  );
  assert.equal(disputePaymentResponse.status, 201);
  const disputePayment = await disputePaymentResponse.json();
  const disputeKey = "dispute_key_" + randomUUID().replaceAll("-", "");
  const disputeRequest = {
    amount: "3000",
    reason_code: "not_received",
    description: "Customer reports that the ordered service was not received",
    response_due_at: new Date(Date.now() + 86400000).toISOString(),
  };
  const disputeResponse = await fetch(
    baseUrl + "/v1/admin/payments/" + disputePayment.id + "/disputes",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": disputeKey,
      },
      body: JSON.stringify(disputeRequest),
    },
  );
  assert.equal(disputeResponse.status, 201);
  const dispute = await disputeResponse.json();
  const disputeReplay = await fetch(
    baseUrl + "/v1/admin/payments/" + disputePayment.id + "/disputes",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": disputeKey,
      },
      body: JSON.stringify(disputeRequest),
    },
  );
  assert.equal((await disputeReplay.json()).id, dispute.id);
  const evidenceResponse = await fetch(
    baseUrl + "/v1/admin/disputes/" + dispute.id + "/evidence",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        evidence_type: "delivery_proof",
        evidence_ref: "artifact_" + randomUUID(),
        description:
          "Signed delivery receipt stored in the sandbox evidence fixture",
      }),
    },
  );
  assert.equal(evidenceResponse.status, 201);
  const activeRefund = await fetch(
    baseUrl + "/v1/admin/payments/" + disputePayment.id + "/refunds",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": "blocked_" + randomUUID(),
      },
      body: JSON.stringify({
        amount: "1000",
        reason: "Refund must wait for dispute outcome",
      }),
    },
  );
  assert.equal(activeRefund.status, 409);
  const decision = await fetch(
    baseUrl + "/v1/admin/disputes/" + dispute.id + "/decision",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        outcome: "customer_won",
        rationale: "Evidence review supports the customer claim",
      }),
    },
  );
  assert.equal(decision.status, 201);
  assert.equal(
    (await decision.json()).status,
    "customer_won_pending_chargeback",
  );
  const beforeChargeback = await balance();
  const chargebackKey = "chargeback_" + randomUUID().replaceAll("-", "");
  const chargebackCalls = await Promise.all(
    [1, 2].map(() =>
      fetch(baseUrl + "/v1/admin/disputes/" + dispute.id + "/chargeback", {
        method: "POST",
        headers: {
          authorization: "Bearer " + adminToken,
          "content-type": "application/json",
          "idempotency-key": chargebackKey,
        },
        body: JSON.stringify({
          rationale: "Post chargeback following customer-favorable decision",
        }),
      }),
    ),
  );
  assert.equal(chargebackCalls[0].status, 201);
  assert.equal(chargebackCalls[1].status, 201);
  const chargeback = await chargebackCalls[0].json();
  assert.equal(chargeback.amount, "3000");
  assert.equal((await chargebackCalls[1].json()).id, chargeback.id);
  const changedChargebackReplay = await fetch(
    baseUrl + "/v1/admin/disputes/" + dispute.id + "/chargeback",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": chargebackKey,
      },
      body: JSON.stringify({
        rationale: "Different rationale must conflict on replay",
      }),
    },
  );
  assert.equal(changedChargebackReplay.status, 409);
  assert.equal(await balance(), beforeChargeback - 3000n);
  const chargebackLedger = await database.query(
    "SELECT entry_type,sum(amount)::text AS amount FROM ywsp_ledger_entries WHERE payment_id=$1 GROUP BY entry_type ORDER BY entry_type",
    [disputePayment.id],
  );
  assert.equal(chargebackLedger.rowCount, 2);
  assert.equal(
    chargebackLedger.rows[0].amount,
    chargebackLedger.rows[1].amount,
  );
  const disputeDetail = await fetch(
    baseUrl + "/v1/admin/disputes/" + dispute.id,
    {
      headers: { authorization: "Bearer " + adminToken },
    },
  );
  assert.equal(disputeDetail.status, 200);
  const detail = await disputeDetail.json();
  assert.equal(detail.status, "chargeback_posted");
  assert.equal(detail.evidence.length, 1);
  assert.equal(detail.transitions.length, 4);
  assert.equal(detail.chargeback.id, chargeback.id);
  await assert.rejects(
    database.query(
      "UPDATE ywsp_dispute_evidence SET description='tampered evidence' WHERE dispute_id=$1",
      [dispute.id],
    ),
  );
  await assert.rejects(
    database.query("DELETE FROM ywsp_chargebacks WHERE dispute_id=$1", [
      dispute.id,
    ]),
  );

  // Merchant-favorable decisions close a case without posting a chargeback.
  const merchantWonReference =
    "merchant_won_" + randomUUID().replaceAll("-", "");
  const merchantWonPaymentResponse = await signedCreate(
    { ...body, client_reference: merchantWonReference, amount: "2500" },
    merchantWonReference,
  );
  assert.equal(merchantWonPaymentResponse.status, 201);
  const merchantWonPayment = await merchantWonPaymentResponse.json();
  const merchantWonOpen = await fetch(
    baseUrl + "/v1/admin/payments/" + merchantWonPayment.id + "/disputes",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": "merchant_won_key_" + randomUUID(),
      },
      body: JSON.stringify({
        amount: "500",
        reason_code: "other",
        description: "Customer claim reviewed and disputed by merchant",
      }),
    },
  );
  assert.equal(merchantWonOpen.status, 201);
  const merchantWonDispute = await merchantWonOpen.json();
  const merchantWonDecision = await fetch(
    baseUrl + "/v1/admin/disputes/" + merchantWonDispute.id + "/decision",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        outcome: "merchant_won",
        rationale: "Merchant supplied sufficient delivery evidence",
      }),
    },
  );
  assert.equal(merchantWonDecision.status, 201);
  assert.equal((await merchantWonDecision.json()).status, "merchant_won");
  const forbiddenChargeback = await fetch(
    baseUrl + "/v1/admin/disputes/" + merchantWonDispute.id + "/chargeback",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + adminToken,
        "content-type": "application/json",
        "idempotency-key": "merchant_won_chargeback_" + randomUUID(),
      },
      body: JSON.stringify({ rationale: "Should never be charged back" }),
    },
  );
  assert.equal(forbiddenChargeback.status, 409);

  process.stdout.write(
    "YWSP smoke passed: payments, idempotency, timeout recovery, durable webhook retry, dead-letter replay, duplicate delivery, out-of-order events, statement reconciliation, partial refunds, dispute evidence, immutable records, merchant/customer outcomes, and idempotent chargebacks.\n",
  );
} finally {
  await configure("success");
  await new Promise((resolve, reject) =>
    receiver.close((error) => (error ? reject(error) : resolve())),
  );
  await database.end();
}
