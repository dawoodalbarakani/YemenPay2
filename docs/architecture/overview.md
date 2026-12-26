# Architecture overview

YemenPay starts as a modular monolith with explicit bounded contexts.

## Bounded contexts

- Identity: authentication, API keys, sessions, access control.
- Merchants: merchant profiles, users, provider account configuration.
- Providers: provider registry, capabilities, credentials references, adapters.
- Payments: payment intents, attempts, state transitions, idempotency.
- Routing: eligibility, capability matching, success-based ranking, immutable decisions.
- Webhooks: signature verification, event inbox, delivery retries.
- Ledger: immutable double-entry journal and account balances.
- Reconciliation: provider statements, matching, exceptions; the isolated YWSP sandbox additionally exercises normalized statement imports and discrepancy classification.
- Administration: operational controls, audit trail, support tooling.

## Runtime boundaries

HTTP controllers translate transport DTOs into application commands. Application services coordinate domain behavior. Domain modules do not import NestJS or provider SDKs. Infrastructure adapters implement repository, queue, secrets, and provider ports.

## Payment safety invariants

1. One unresolved provider attempt per payment intent.
2. An ambiguous provider outcome must be resolved before another charge attempt is allowed.
3. A timeout is not proof of failure.
4. Provider webhooks are authenticated, replay-checked, and deduplicated.
5. Ledger postings are immutable and balanced.
6. Money is represented as integer minor units, never floating point.
