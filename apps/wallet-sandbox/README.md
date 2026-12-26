# YWSP Wallet Sandbox

YWSP is an invented, local-only protocol simulator. It is not an integration with a real Yemeni wallet provider and must never be enabled in production.

## Isolation and startup

1. Start only its dedicated database: `docker compose -f infra/docker/docker-compose.yml up -d ywsp-postgres`.
2. Copy `.env.example` to an ignored local env file and set independent random values for `YWSP_API_KEY`, `YWSP_API_SECRET`, `YWSP_ADMIN_TOKEN`, and `YWSP_WEBHOOK_SECRET`.
3. Set `YWSP_DATABASE_URL=postgresql://ywsp:<local-password>@127.0.0.1:5433/ywsp`.
4. Run `pnpm install`, then `pnpm --filter @yemenpay/wallet-sandbox dev`.

The process binds to loopback only and refuses `NODE_ENV=production`. The schema is created in the dedicated YWSP database and a demo wallet is seeded with 100,000,000 YER minor units.

## Authentication

Payment creation uses HMAC-SHA256 over `timestamp.rawBody`, with `X-YWSP-Timestamp`, `X-YWSP-Signature`, and `Idempotency-Key`. Timestamp tolerance is five minutes. Read endpoints use `X-YWSP-API-Key`; simulation configuration uses a separate `Authorization: Bearer <YWSP_ADMIN_TOKEN>`.

## Endpoints

- `GET /v1/health` — liveness
- `POST /v1/payments` — create a simulated payment
- `GET /v1/payments/:id` — query a payment
- `GET /v1/wallets/:id/balance?merchant_id=...` — wallet balance
- `GET /v1/transactions?wallet_id=...&merchant_id=...` — recent transactions
- POST /v1/admin/simulations — configure deterministic merchant scenario
- POST /v1/admin/payments/:id/transition — move a pending test payment to a definitive outcome
- GET /v1/admin/webhook-deliveries — inspect pending, processing, delivered, and dead deliveries
- POST /v1/admin/webhook-deliveries/:id/replay — manually replay a pending/dead delivery with a rationale

## Webhook reliability

Payment events and delivery jobs are inserted in the same PostgreSQL transaction as the payment state change. A worker claims jobs with FOR UPDATE SKIP LOCKED, leases them, signs every delivery attempt with timestamped HMAC-SHA256, and retries failures with exponential backoff (5 seconds to 10 minutes 40 seconds). Eight failed attempts move a delivery to the dead-letter state. Expired worker leases are reclaimed; expired leases at the attempt limit become dead letters. Admin replay resets the attempt counter and records an append-only rationale.

Duplicate delivery is represented by multiple delivery rows for the same event. Event sequence numbers make ordering observable. The pending scenario emits a delayed payment.pending event; an admin transition can emit a later terminal event immediately to test out-of-order arrival. Consumers must deduplicate by event ID and use the event sequence when applying state.

Set YWSP_WEBHOOK_URL and YWSP_WEBHOOK_SECRET to enable delivery. The target must be HTTPS or local loopback HTTP, without URL credentials/query/fragment. Redirects are never followed. If the target is unset, events are still retained but no delivery jobs are created. The simulator's webhook queue is durable; delivery remains at-least-once, not exactly-once.

## Safety boundary

Amounts are decimal integer strings and PostgreSQL bigint. Wallet mutation and payment/idempotency records are committed transactionally. This is test money only: it has no cash value, settlement, custody, or connection to production balances.

## Statement reconciliation and refunds (sandbox only)

- `POST /v1/admin/statements/import` imports 1–5,000 normalized rows for a merchant wallet. Each row carries an external transaction reference, integer-minor-unit amount string, currency, debit/credit direction, provider status, and ISO timestamp. A batch is idempotently protected by `(merchant, wallet, source_ref)` and a canonical SHA-256 fingerprint; duplicate submissions conflict.
- Matching is exact on merchant, wallet, and client reference, then compares amount, currency, direction, and status. Results are `matched`, `unmatched`, `amount_mismatch`, `currency_mismatch`, `direction_mismatch`, `status_mismatch`, or `duplicate`. Repeated external references within one statement are retained as duplicate exceptions. Statement imports are evidence only: they do not alter payment status, wallet balance, or ledger entries.
- `GET /v1/admin/statements?merchant_id=...&wallet_id=...` lists recent batches.
- `POST /v1/admin/payments/:id/refunds` requires the separate admin bearer token and an `Idempotency-Key`; body fields are `amount` (positive integer minor-unit string) and `reason` (10–500 characters). Only succeeded payments can be refunded. The original payment row is locked, existing refunds are summed, and the requested amount must not exceed the remaining refundable amount. The wallet and refund row are updated in the same transaction.
- Refunds are separate immutable records. Each successful refund appends balanced reversing ledger entries (wallet available credit / sandbox clearing debit), a refund audit transition, and a durable `payment.refunded` webhook event. Original payment and ledger entries are never rewritten. Reusing the same key and request returns the original refund; reusing it with different parameters conflicts.
- These APIs are intentionally admin-only test controls. They are not provider statement parsers, actual wallet refund rails, statutory accounting, or production dispute/refund handling.

## Disputes and chargebacks (sandbox only)

- `POST /v1/admin/payments/:id/disputes` opens one dispute per succeeded payment. It requires an `Idempotency-Key`, a positive integer-minor-unit amount, a reason code (`unauthorized`, `duplicate`, `not_received`, `not_as_described`, `incorrect_amount`, `other`), a description, and optionally a future response deadline. The amount cannot exceed the payment amount remaining after refunds and posted chargebacks.
- `POST /v1/admin/disputes/:id/evidence` appends evidence metadata: a controlled evidence type, an opaque artifact reference, and a description. Up to 50 entries are retained. This simulator does not upload or fetch files; references are not dereferenced or treated as URLs.
- `GET /v1/admin/disputes?merchant_id=...&status=...` lists cases; `GET /v1/admin/disputes/:id` returns the case, evidence, append-only transition history, and chargeback.
- `POST /v1/admin/disputes/:id/decision` accepts `merchant_won` or `customer_won` with a rationale. A customer-won case enters `customer_won_pending_chargeback`; it does not debit the wallet until the separate chargeback operation succeeds.
- `POST /v1/admin/disputes/:id/chargeback` requires an `Idempotency-Key` and rationale. It locks the payment and wallet, checks the remaining disputeable amount and available wallet funds, appends balanced debit-wallet/credit-clearing ledger entries, transitions the case to `chargeback_posted`, and emits a durable `payment.chargeback_posted` webhook event atomically. If funds are insufficient, the case remains pending and can be retried after test funds are made available. Replays with a different request conflict.
- Refunds are blocked while a dispute is open, evidence-submitted, or awaiting chargeback. Refund and chargeback amounts share the original payment's remaining amount cap. Case evidence and transition history are append-only.
- All endpoints are local admin-only test controls. They do not implement real scheme rules, representment deadlines, external evidence upload, network chargeback messages, or production dispute operations.
