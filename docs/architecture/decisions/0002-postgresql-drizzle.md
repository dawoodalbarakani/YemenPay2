# ADR 0002: PostgreSQL access and migrations

- Status: Accepted
- Date: 2026-12-23

## Context

YemenPay handles payment state, provider routing decisions, and financial records. The database layer must keep PostgreSQL-specific constraints and migrations reviewable, while avoiding a large abstraction that hides transaction boundaries.

## Decision

Use PostgreSQL as the source of truth and Drizzle ORM for typed query construction. Use Drizzle Kit to generate versioned SQL migrations; review generated SQL before applying it. Keep migrations in apps/api/drizzle.

Database access is exposed through a global NestJS DatabaseModule and a single DATABASE injection token. The PostgreSQL pool is bounded and closed during application shutdown.

## Consequences

- SQL migrations remain the authoritative, reviewable schema history.
- Monetary values must use integer minor units or PostgreSQL numeric where a domain requires exact decimal representation; never JavaScript floating point.
- Multi-step payment state transitions must use explicit PostgreSQL transactions.
- Redis is not a source of truth for payment or ledger state.
- Schema changes must be migrated forward; do not edit an already-applied migration.
