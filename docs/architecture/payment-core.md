# Payment Core

## Scope and boundaries

The V1 Payment Core is a modular-monolith domain service backed by PostgreSQL. It owns merchant payment intents, payment attempts, idempotency, the transactional outbox, provider execution orchestration, reconciliation, expiry/cancellation, operational ledger postings, and merchant webhook event creation. PostgreSQL is the source of truth; Redis is not used as a ledger or correctness boundary.

## Payment intent lifecycle

Intent states are `created`, `processing`, `succeeded`, `failed`, `cancelled`, and `expired`. New intents expire after 30 minutes if no attempt is created. Cancellation is allowed only while an intent is `created` and has no attempt. Expiry and cancellation create durable outbox events in the same database transaction as the state transition.

## Idempotency

Intent creation requires `Idempotency-Key`, unique within a merchant. YemenPay stores a SHA-256 hash of canonical request fields (amount, currency, description, metadata). Reusing a key with the same payload returns the original intent; reusing it with a different payload returns HTTP 409. The key claim and intent creation occur in one transaction. Amounts are integer minor units, encoded as decimal strings at the API boundary and represented as bigint in PostgreSQL/TypeScript.

## Attempts and unresolved-attempt invariant

Creating an attempt locks its parent intent with PostgreSQL `SELECT FOR UPDATE`. It validates provider-account ownership and active status. The lock serializes concurrent attempt creation for the same intent. A new attempt is rejected while the previous attempt is `created`, `submitted`, `pending`, or `unknown`.

The attempt and intent transition, plus `payment.attempt.requested` outbox event, are committed together. The dispatcher marks the attempt submitted before making the provider call. A timeout or ambiguous transport/provider response becomes `unknown`; it is never converted to a definitive failure and does not trigger another provider attempt. Provider query/reconciliation or a verified provider webhook must establish a terminal result. Fallback remains disabled; an explicit provider selection is never silently replaced.

## Outbox and provider dispatch

A background dispatcher claims batches using row locks and `SKIP LOCKED`, leases events, applies bounded exponential retry, and dead-letters events after the retry limit. Provider calls occur after the database transaction commits. The stable payment-attempt ID is sent as the provider idempotency key. Ambiguous provider calls are conservatively marked unknown. Stale submitted/pending/unknown attempts are queried when the configured adapter supports `queryPayment` and a provider reference exists.

Provider adapters are registered from deployment configuration. The generic HTTP adapter is a normalized integration scaffold, not a turnkey connector for a real Yemeni wallet. Each real provider requires a dedicated contract review for authentication, request/response mapping, callback signature, idempotency behavior, timeout semantics, and reconciliation.

## Provider health metrics

Definitive succeeded/failed attempt resolutions update a 15-minute provider-account metric bucket transactionally. Totals, success/failure counts, and weighted average latency are upserted atomically and consumed by success-rate/latency routing. Unknown attempts are excluded from definitive outcome counts until reconciliation resolves them.

## Ledger boundary

A successful direct-to-merchant wallet payment writes a balanced, immutable double-entry operational memorandum journal (provider clearing memo debit / merchant collections memo credit). Database constraints/triggers reject unbalanced journal entries and mutation of posted entries. This is not a custody account, settlement account, or statutory general ledger. The accounting treatment and mapping to the approved local accounting policy require finance/compliance sign-off before financial reporting or production settlement claims.

## Webhooks

Verified provider callbacks are deduplicated by provider/event identity before they affect payment state. Merchant webhook deliveries are persisted and dispatched asynchronously with HMAC-SHA256 signatures, delivery identifiers, bounded retry, and encrypted endpoint secrets. Delivery is at-least-once; merchants must deduplicate by event/delivery ID. Public HTTPS destinations are checked against private/loopback/link-local address ranges and DNS is revalidated at delivery time.

## API security

Merchant APIs require an API key; only SHA-256 key hashes are stored. Read/write scopes are checked per endpoint and merchant ownership is enforced on resource reads/cancellation. API keys, provider credentials, webhook encryption keys, and database credentials belong in the deployment secret manager, never in Git.

## Remaining production gates

- Integrate and certify each actual wallet provider; the generic adapter and local mock do not constitute provider certification.
- Add a durable reconciliation process for provider accounts/statements and operator workflows for unresolved attempts/dead-letter events.
- Complete threat modeling, penetration testing, rate limiting, operational alerting, backups/restore drills, key rotation, and disaster-recovery exercises.
- Obtain legal, regulatory, security, and accounting approval for Yemen operations, merchant onboarding/KYB, data retention, dispute/refund handling, and financial reporting.
- Run concurrency/failure-injection tests against PostgreSQL and real provider sandboxes before production enablement.

## YWSP sandbox reconciliation and refunds

The isolated YWSP simulator provides admin-only statement import and refund controls for integration testing. Statement batches persist normalized evidence and classify exact matches and discrepancies without changing payment state or wallet balances. Refunds are separate idempotent records; a payment row lock serializes refund-cap checks, and each refund posts balanced reversing ledger lines plus a durable `payment.refunded` event in the same transaction. These simulator features are not provider integrations, production refund rails, or approved accounting policy.

## YWSP sandbox disputes and chargebacks

The isolated YWSP simulator supports one admin-managed dispute per succeeded test payment, append-only evidence metadata and decision history, and a separately idempotent chargeback-posting operation. Customer-won decisions remain pending until the merchant sandbox wallet has sufficient test funds. Posting locks the payment and wallet, enforces the remaining amount cap shared with refunds, adds balanced reversing ledger entries, and emits a durable webhook event atomically. Refunds are blocked while a dispute is active. Evidence references are opaque metadata only; no files are uploaded or fetched. This does not implement actual provider/network dispute rules or production chargeback handling.
