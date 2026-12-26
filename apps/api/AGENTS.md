# API-specific instructions

Follow the repository-root `/AGENTS.md` first. These rules add API-specific
guidance.

## NestJS module boundaries

- Controllers handle HTTP transport, DTO validation, status codes, and auth
  scope checks. Keep business rules in injectable application/domain services.
- Register providers/controllers in their owning NestJS module.
- Keep provider-specific behavior behind
  `src/providers/provider-adapter.interface.ts` and the provider registry.
- Keep routing decisions deterministic and auditable; persist decision
  snapshots rather than recomputing historical decisions from current config.
- Use Drizzle schema definitions in `src/database/schema.ts` and migrations
  in `drizzle/`. Never treat TypeScript schema edits as applied DB changes.

## Payment and asynchronous processing

- Lock a payment intent before creating an attempt; preserve the unresolved
  attempt invariant under concurrency.
- Insert outbox events in the same transaction as the state transition.
- Claim outbox work with row locks / SKIP LOCKED and bounded leases.
- External calls must be outside DB transactions.
- Distinguish definitive provider results from transport ambiguity. An
  ambiguous result must remain unknown pending verified webhook or provider
  reconciliation.
- Reconciliation must be idempotent and auditable. An operator tool must not
  offer a generic retry for an unknown payment.
- Never expose internal provider secrets, raw credentials, or sensitive
  provider payloads in API responses or operational reports.

## API validation

- Validate all external input with DTOs and class-validator.
- Enforce merchant ownership and API-key scopes on every merchant resource.
- Use integer decimal strings at the HTTP boundary for monetary amounts.
- Add unit tests for state transitions, authorization, idempotency, concurrency
  assumptions, and ambiguous provider outcomes where relevant.
- Avoid adding a new dependency for functionality already supported by the
  current stack.
