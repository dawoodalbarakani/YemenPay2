# Providers and routing data model

The first database slice establishes the provider registry and merchant-specific provider configuration.

## Tables

- payment_providers: provider catalogue, supported interaction mode and capabilities.
- merchant_provider_accounts: merchant's configured account at a provider. Provider credentials are deliberately not stored here; they belong in a secrets manager.
- merchant_routing_policies: one versioned routing policy per merchant. V1 defaults to hybrid, prioritizes success rate, and disables fallback.
- routing_decisions: append-only routing decision snapshots with a reason code and policy version.
- provider_health_metrics: time-windowed aggregate measurements used by routing evaluation.
- merchants: minimal merchant root needed to enforce ownership relationships in this slice.

## Routing invariants

1. A merchant-selected provider account must be eligible for that merchant and requested interaction mode.
2. Automatic selection considers only active, configured provider accounts and their supported capabilities.
3. An explicitly requested but ineligible provider is rejected; it is never silently replaced.
4. V1 fallback is disabled. A timeout or otherwise indeterminate provider result must be reconciled before any new attempt is considered.
5. Every routing decision records the policy version and a snapshot sufficient for later audit.

## Scope boundary

This migration does not yet create payment intents, attempts, ledger accounts, or provider credentials. Those belong to subsequent slices. In particular, the nullable payment_intent_id in routing decisions is a forward reference without a foreign key until the payment-intent schema is introduced.

## Routing engine implementation

The NestJS RoutingEngine is a deterministic domain service; RoutingService loads the merchant policy and active account catalogue, aggregates the last 15 minutes of provider health windows, evaluates the decision, and persists its immutable snapshot.

- hybrid: honor a valid explicit request; otherwise use an eligible merchant preference, then rank automatically.
- merchant: require the configured preferred account; reject if it is missing or ineligible. A caller cannot override the merchant-mandated account.
- automatic: rank eligible accounts without a merchant preference; explicit provider requests are rejected.
- success: compare observed successful/total attempts, then account priority and provider code for deterministic tie-breaking.
- latency: compare weighted average latency, then account priority. These are the only implemented ranking priorities in this slice; cost-based routing is not enabled.
- redirect and direct_api eligibility are checked independently against merchant-account capabilities.
- Fallback remains disabled. If a database policy is changed to enable it, routing fails closed rather than accepting that configuration.

The requested provider account ID is intentionally retained as audit input even when invalid or owned by another merchant. It is not a foreign key: rejected client input must still be auditable. The selected account remains protected by a composite merchant-ownership foreign key.

The adapter contract and registry are in place, but no live wallet adapter is registered yet. The routing service chooses an account; it does not initiate provider requests.

## Deliberate next-stage dependency

Payment intents and attempts have not yet been implemented. Therefore this routing slice does not itself prove that an earlier attempt is resolved before a new attempt is created. That safety gate must be enforced in the Payment orchestration transaction before any adapter is called. Do not interpret a routing decision as authorization to retry an indeterminate payment.

## Provider adapter transport hardening and certification boundary

The generic HTTP adapter is a transport scaffold, not a provider certification. Its current status aliases are illustrative defaults only. A real adapter must replace/confirm status mappings, payload fields, signature rules, idempotency semantics, query behavior, and error classification against that provider's official versioned documentation and sandbox.

The generic adapter now enforces these local safety checks:

- Provider codes are normalized stable lowercase identifiers.
- HTTPS is mandatory except HTTP loopback in non-production development.
- Base URLs cannot embed credentials, query strings, or fragments.
- Create/query endpoint paths must be relative and remain on the configured origin; redirects are handled manually and never followed automatically.
- Request timeout is bounded to 1–60 seconds.
- Create requests send the stable PaymentAttempt ID as the idempotency key.
- Query references are URL-encoded, and malformed webhook signature encodings are rejected before constant-time comparison.

These checks reduce configuration and transport risk. They do not establish provider authenticity, correct status semantics, merchant settlement behavior, or the provider's actual idempotency guarantees.

### Required onboarding evidence per provider

Do not enable a live provider account until the integration owner records and reviews:

1. Official API and webhook documentation URLs, version/date, and provider technical contact.
2. Sandbox base URL and credentials delivered through the approved secrets manager (never Git, chat, tickets, or shell history).
3. Authentication and request-signing rules, including canonicalization, timestamp tolerance, key rotation, and signature test vectors.
4. Create-payment request/response schemas, required merchant/account fields, currency and amount units, redirect allowlists, and idempotency retention.
5. Query endpoint semantics, definitive versus non-definitive statuses, reference uniqueness, and behavior when the provider cannot find a payment.
6. Webhook event identifiers, replay window, duplicate delivery behavior, event ordering, and signature verification test vectors.
7. Provider-specific mapping for success, definitive failure, pending, reversal/refund, and unknown states. Unknown or contradictory evidence must remain unresolved.
8. Sandbox test evidence for duplicate create requests, timeouts before and after provider acceptance, query-after-timeout, duplicate/out-of-order callbacks, invalid signatures, and mismatched amount/currency/reference.
9. Reconciliation statement format, timezone, amount sign convention, fees, reversals, and settlement timing.
10. Operational escalation contacts, rate limits, service windows, and incident procedures.

A provider adapter should have its own contract tests using provider-approved fixtures. Generic HTTP tests are not a substitute for those tests. Production activation requires a separate reviewed configuration and controlled rollout.

## YemenPay Wallet Sandbox Protocol (YWSP)

YWSP is an invented local test protocol, not a real Yemeni wallet API or a provider certification. Its standalone NestJS simulator lives in `apps/wallet-sandbox`; transport-safe DTOs live in `packages/ywsp-contracts`. It uses a dedicated PostgreSQL database/container on loopback port 5433, separate from the YemenPay application database. The simulator binds to loopback port 4010 and refuses to start with `NODE_ENV=production`.

The YemenPay API can register the `ywsp_sandbox` adapter only when `YWSP_PROVIDER_SANDBOX_URL` is configured. The adapter itself accepts loopback URLs only, signs raw JSON requests with timestamped HMAC-SHA256, and uses the stable payment-attempt ID as its query reference. This lets the dispatcher query a sandbox payment after an accepted request whose HTTP response was deliberately lost. It does not change the no-blind-retry or unknown-attempt rules.

The simulator uses integer minor units and PostgreSQL bigint, enforces wallet ownership/currency, records idempotency claims, and atomically updates the demo wallet and its balanced sandbox ledger entries. It seeds a test-only demo wallet. The sandbox admin token is separate from payment credentials. Do not reuse sandbox keys in another environment, and never configure the adapter in Production.

The simulator supports success, insufficient funds, decline, pending, timeout before acceptance, timeout after acceptance, provider unavailable, delayed webhook, duplicate webhook, and out-of-order event scenarios. Refunds, reversals, and full statement reconciliation are not implemented yet. Passing YWSP tests validates YemenPay's adapter path only; it does not certify a real wallet provider.

### YWSP webhook reliability model

The local YWSP simulator writes payment events and delivery jobs atomically with the payment transition. Delivery workers claim jobs under PostgreSQL row locks with SKIP LOCKED and a bounded lease, sign each HTTP attempt using the exact raw payload and a fresh timestamp, never follow redirects, and retry with exponential backoff. The attempt ceiling is eight; exhausted deliveries move to a dead-letter state. Expired worker leases are reclaimed safely. Operator replay is a distinct audited action requiring a rationale; it resets only the webhook delivery job and never changes payment state or ledger entries.

YWSP events carry a monotonically increasing per-payment sequence. Its pending scenario can delay the initial pending event while an explicit sandbox-only transition emits a later terminal event immediately, exercising out-of-order delivery. Consumers must deduplicate on event ID and compare event sequence before applying an event. This simulator behavior is a test contract, not a claim about any real provider's delivery guarantees.
