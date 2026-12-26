# YemenPay Operations Runbook (V1)

## Operator access

- Operator credentials are separate from merchant API keys and use the Authorization: Bearer header.
- Provision with operator:key:create from a protected host with DATABASE_URL loaded. The raw key is displayed once; store it only in the approved secrets manager.
- Grant only the scopes required for the operator's role: payments:review, reconciliation:read, reconciliation:review, outbox:read, webhooks:read.
- Rotate by provisioning a replacement key, verifying secure storage, then revoking the old key with operator:manage -- revoke-key.
- Suspend a compromised operator with operator:manage -- suspend-operator. This revokes all active keys for that operator. Both management operations write audit records.
- Never put operator keys in chat, tickets, shell history, source control, or application logs.

## Payment investigation

1. Inspect GET /api/v1/ops/payments/unresolved.
2. For submitted, pending, or unknown attempts, collect the provider's authenticated status evidence and preserve its external evidence reference.
3. Add a case note with POST /api/v1/ops/payments/attempts/:id/notes. Notes are append-only and auditable.
4. Do not retry, resubmit, cancel, or route around an unresolved attempt. A timeout is not proof of failure.
5. The V1 operator API intentionally does not resolve payment state. Resolution requires a provider-specific verified query or signed callback, an explicit state-transition policy, and a separately reviewed implementation.

## Reconciliation

- Import normalized provider evidence through the merchant reconciliation API.
- Inspect batches and rows through the operator reconciliation read endpoints.
- Append review decisions with a rationale and evidence reference. Accepting a match requires an evidence reference.
- Reviews are append-only. They do not update payment status or ledger entries.
- Provider-specific CSV parsing and provider authentication must be implemented from official provider documentation before enabling automated imports.

## Dead-letter handling

- Inspect GET /api/v1/ops/outbox/dead-letters, GET /api/v1/ops/webhooks/dead-letters, and the existing read-only operations health report.
- The V1 operator API has no redrive endpoint. Do not reset a dead event to pending or replay an external side effect manually.
- Diagnose the underlying cause, verify whether the associated provider action occurred, and use an approved, separately audited recovery procedure. Unknown payment outcomes must first be reconciled with the provider.

## Financial and security boundaries

- PostgreSQL is the source of truth. Do not edit ledger rows or payment statuses manually.
- Never treat memorandum ledger entries as custody or settlement accounting.
- Preserve provider statements and authenticated evidence under the organization's retention and access-control policy.
- Escalate discrepancies, duplicate charges, and suspected credential compromise through the incident process.

## Provider onboarding and activation gate

Do not register a provider as live based only on a reachable HTTP endpoint. Follow the provider evidence checklist in docs/architecture/providers-and-routing.md. Confirm official API version, sandbox test evidence, signing/idempotency rules, query semantics, webhook replay protection, and reconciliation statement semantics. Keep the provider inactive until the integration owner and security reviewer approve the evidence. Generic adapter aliases are not authoritative provider status mappings.

## Local YWSP wallet sandbox

The invented YWSP protocol is a development simulator, not a production provider. Start only its isolated database with `docker compose -f infra/docker/docker-compose.yml up -d ywsp-postgres`. Copy `apps/wallet-sandbox/.env.example` to `apps/wallet-sandbox/.env`, generate independent local-only secrets, then run `pnpm --filter @yemenpay/wallet-sandbox dev`. It binds to `127.0.0.1:4010`; its PostgreSQL instance is bound to `127.0.0.1:5433`.

To expose the adapter to the API in Development, set `YWSP_PROVIDER_SANDBOX_URL=http://127.0.0.1:4010`, `YWSP_PROVIDER_API_KEY`, `YWSP_PROVIDER_API_SECRET`, and `YWSP_PROVIDER_WALLET_ID` in the API environment and restart the API only after checking its existing process and port. Keep the simulator's `YWSP_API_KEY` and `YWSP_API_SECRET` aligned with the adapter credentials. Never configure these variables in Production. The simulator refuses `NODE_ENV=production` and the adapter refuses non-loopback URLs.

### YWSP webhook operations (sandbox only)

Use GET /v1/admin/webhook-deliveries?status=dead with the separate YWSP admin token to inspect dead deliveries. Check the endpoint availability and signature validation before replay. Replay with POST /v1/admin/webhook-deliveries/:id/replay and a rationale of at least ten characters. Replay is append-only audited and affects delivery only; it does not replay or alter a payment. The simulator uses at-least-once delivery, so receivers must deduplicate by X-YWSP-Event-ID. Event sequence is per payment and must be checked to avoid applying stale out-of-order events. Never expose these sandbox admin endpoints outside Development.

### YWSP statement reconciliation and refunds (sandbox only)

- Import synthetic normalized statements with `POST /v1/admin/statements/import`; list batches with `GET /v1/admin/statements`. The simulator records exact-match and discrepancy classifications, including repeated statement references. Imports are evidence-only and never resolve payment states or post ledger entries.
- Investigate `unmatched`, `amount_mismatch`, `currency_mismatch`, `direction_mismatch`, `status_mismatch`, and `duplicate` rows before treating a batch as reconciled. The simulator does not parse real provider files or authenticate provider statements.
- Test refunds with `POST /v1/admin/payments/:id/refunds`, a unique `Idempotency-Key`, integer minor-unit amount, and a reason. Refunds are limited to the succeeded payment's remaining refundable amount and serialized by a row lock. A refund adds balanced reversing ledger lines and a durable `payment.refunded` event; it does not mutate original ledger lines.
- These controls are local test-money workflows only. Do not use them for actual merchant refunds, settlement, or production accounting.

### YWSP disputes and chargebacks (sandbox only)

- Open one dispute against a succeeded test payment with an idempotency key, reason code, description, amount and optional response deadline. The amount must fit the payment's remaining amount after refunds and prior chargebacks.
- Add evidence metadata using an opaque artifact reference. The simulator stores metadata only; it does not upload, download, or dereference evidence files or URLs. Evidence and status transitions are append-only.
- Record a decision with a rationale. `merchant_won` closes the case without a debit. `customer_won` moves it to `customer_won_pending_chargeback`; this is deliberately separate from posting the financial chargeback.
- Post the chargeback with its own idempotency key. The simulator locks the payment and wallet, verifies remaining eligible amount and available test balance, and posts balanced reversing debit/credit ledger lines with a durable webhook event. Insufficient funds leave the case pending for a later controlled retry. Do not force the wallet negative.
- Refunds are blocked during an active dispute, and refund/chargeback totals cannot exceed the original succeeded payment amount. These are simulator controls only, not actual card-network or wallet-provider dispute procedures.
