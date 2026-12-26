# YemenPay Payment API (V1)

## Merchant authentication

All merchant endpoints require the x-api-key header. API keys are stored as SHA-256 hashes and are shown to the merchant only at provisioning time.

Provision a key without placing it in shell history:

1. Generate a 32-byte random value in a secure password manager or secrets tool and prefix it with yp_live_.
2. Export it as YEMENPAY_NEW_API_KEY in the protected admin shell.
3. Load the database URL from the local environment and run:

```bash
set -a
. ./.env
set +a
export YEMENPAY_NEW_API_KEY
pnpm --filter @yemenpay/api api-key:provision <merchant-id> <key-name>
unset YEMENPAY_NEW_API_KEY
```

The provisioning command stores only the hash and never prints the supplied key.

## Create a payment

```http
POST /api/v1/payments
x-api-key: yp_live_...
Idempotency-Key: order-12345
Content-Type: application/json

{
  "amount": "2500",
  "currency": "YER",
  "interactionMode": "redirect",
  "description": "Order 12345",
  "metadata": {"order_id": "12345"},
  "returnUrl": "https://merchant.example/checkout/return"
}
```

Amounts are integer minor units encoded as decimal strings. The endpoint returns HTTP 202 with a payment intent and attempt ID. Repeating an idempotency key with the same payload returns the original intent; changing the payload returns HTTP 409.

## Retrieve and cancel

- GET /api/v1/payments/:id returns the merchant-owned intent and attempt status.
- POST /api/v1/payments/:id/cancel cancels only intents that have no attempt. An intent with a submitted or unresolved attempt cannot be cancelled through this endpoint.

Intents expire after 30 minutes if no attempt has been created.

## Merchant webhooks

Create an endpoint with POST /api/v1/webhook-endpoints using the API key. The signing secret is returned once and encrypted at rest using YEMENPAY_WEBHOOK_ENCRYPTION_KEY. Subscribe to payment.succeeded, payment.failed and payment.expired.

Webhook deliveries use x-yemenpay-signature: sha256=<hex>, x-yemenpay-event and x-yemenpay-delivery. The signature is HMAC-SHA256 over the exact request body. Delivery retries use exponential backoff and stop after 12 attempts. Endpoints must be public HTTPS hosts; private, loopback and link-local DNS results are rejected and DNS is rechecked and pinned for each delivery.

## Provider adapters

Set YEMENPAY_PROVIDER_ADAPTERS to a JSON array in the deployment secret store. Each entry configures code, baseUrl, createPath, optional queryPath, apiKey, webhookSecret, and interactionMode. The generic adapter expects a provider API that accepts the normalized JSON request/response contract. Real wallet integrations must validate each provider's actual authentication, request fields, status mapping, signature scheme, idempotency guarantees, and reconciliation behavior before production use.

## Operational boundaries

- Fallback is disabled. An explicit provider choice is never silently replaced.
- A timeout after submission becomes unknown; the same intent cannot be attempted again until reconciliation proves a terminal result.
- Outbox delivery is at-least-once. Provider adapters must honor the stable attempt ID sent as Idempotency-Key.
- The double-entry ledger currently records operational memorandum entries for direct-to-merchant collections. It is not a statutory general ledger or custody account and must be mapped to the approved accounting policy before financial reporting.
- Provider adapters, webhook encryption key, merchant API keys and database credentials are secrets; never commit them.

## Reconciliation imports

Merchant API keys with `payments:write` can import a normalized provider statement
through `POST /api/v1/reconciliation/batches`; `payments:read` can list and inspect
batches through `GET /api/v1/reconciliation/batches` and
`GET /api/v1/reconciliation/batches/:id`. Imports are limited to 5,000 rows and
accept normalized transaction references, integer minor-unit amounts, currency,
direction, a normalized provider status, and an ISO-8601 occurrence timestamp.

The importer only matches rows against the same merchant's provider account and
an existing attempt's provider reference. It checks amount, currency, credit
direction, and exact normalized status. Unmatched rows and mismatches are kept
for review. Every import and its append-only audit record are committed in one
transaction. Duplicate references within a file and repeated external batch
references are rejected. The import is evidence collection only: it never
changes PaymentIntent/PaymentAttempt status, posts ledger entries, retries a
payment, or resolves an `unknown` attempt. Provider-specific statement parsing,
operator review/approval, and verified resolution workflows remain separate
work before production use.

## Operator operations

Operator APIs use a separate credential namespace and guard; merchant API keys are never accepted. Send the operator key as Authorization: Bearer ypo_... . Provision an operator key from a protected host with the database URL loaded from the secret environment:

    set -a
    . ./.env
    set +a
    pnpm --filter @yemenpay/api operator:key:create -- "Operations team" "reconciliation-review" "payments:review,reconciliation:read,reconciliation:review,outbox:read,webhooks:read"

Pass an operator name to create a new operator, or an existing operator UUID when rotating or adding a key. The command creates an operator when needed and stores only a SHA-256 key hash. It prints the bearer key once; place it in an approved secrets manager and do not paste it into logs or tickets. Revoke a key with pnpm --filter @yemenpay/api operator:manage -- revoke-key <key-id> "Reason with at least 20 characters". Suspend an operator and revoke all of its active keys with operator:manage -- suspend-operator <operator-id> "Reason with at least 20 characters". Both actions are transactional and append an audit record.

Operator endpoints:

- GET /api/v1/ops/payments/unresolved — read-only queue for created, submitted, pending, and unknown attempts (payments:review).
- GET /api/v1/ops/outbox/dead-letters — read-only transactional outbox dead-letter queue (outbox:read).
- GET /api/v1/ops/webhooks/dead-letters — read-only merchant webhook dead-letter queue (webhooks:read). No redrive or retry endpoint is exposed.
- GET /api/v1/ops/reconciliation/batches and GET /api/v1/ops/reconciliation/batches/:id — inspect imported evidence (reconciliation:read).
- POST /api/v1/ops/reconciliation/items/:id/reviews — append an immutable review decision with rationale and evidence reference (reconciliation:review).
- GET/POST /api/v1/ops/payments/attempts/:id/notes — read or append immutable case notes (payments:review).

Review decisions and case notes never alter payment status, trigger provider calls, retry outbox events, or post ledger entries. Accepting a reconciliation match requires an evidence reference. A definitive payment resolution workflow still requires provider-specific authenticated evidence and a separately authorized state-transition implementation; unknown attempts remain unresolved until then.
