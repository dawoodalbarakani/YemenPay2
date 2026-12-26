# YemenPay — Agent and Contributor Instructions

## Project mission and current status

YemenPay is a Yemen-focused payment orchestration platform. The V1 backend is a
NestJS modular monolith in a pnpm/Turborepo workspace. The repository contains
a working local payment-core scaffold, not a production-certified payment
platform. Do not describe it as production-ready.

Read these documents before making domain changes:

- `docs/architecture/overview.md`
- `docs/architecture/payment-core.md`
- `docs/architecture/providers-and-routing.md`
- `docs/development/payment-api.md`

## Non-negotiable payment safety rules

1. PostgreSQL is the source of truth for payment state and financial records.
   Redis may coordinate/cache, but is never the ledger or correctness boundary.
2. Store money as integer minor units / PostgreSQL bigint. Never use float.
3. Keep PaymentIntent and PaymentAttempt as separate aggregates.
4. Enforce one unresolved attempt per intent. Treat `created`, `submitted`,
   `pending`, and `unknown` as unresolved.
5. A timeout or ambiguous provider response is `unknown`, never failed.
   Never blindly retry, resubmit, or route to another provider while the
   previous attempt may have charged.
6. Provider fallback is disabled. Do not silently replace an explicitly
   requested provider.
7. Commit state changes and their outbox events in one PostgreSQL transaction.
   Perform external provider/network calls only after commit.
8. Use stable attempt IDs as provider idempotency references where supported.
9. Ledger entries are immutable and balanced double-entry records. Do not
   weaken database constraints/triggers or reinterpret memorandum postings as
   custody, settlement, or statutory accounting.
10. Verify provider callback signatures, deduplicate events, and protect against
    replay. Validate webhook destinations against SSRF/private-network access.
11. Never log or commit API keys, passwords, tokens, provider credentials,
    webhook secrets, database URLs, or raw sensitive payment payloads.

## Architecture and technology

- Node.js 22+, pnpm 10+, TypeScript.
- NestJS API: `apps/api`.
- Shared transport-safe contracts: `packages/contracts`.
- PostgreSQL 17 + Drizzle ORM; migrations live in `apps/api/drizzle`.
- Redis 7 is infrastructure only, not financial truth.
- Keep the modular monolith and explicit domain boundaries. Do not introduce
  microservices or a new framework without an explicit architecture decision.
- Provider adapters implement the internal provider interface. The generic
  HTTP adapter is a scaffold, not a certified Yemeni wallet integration.
  Never invent provider endpoints, signing schemes, or response semantics.
  Require official provider documentation and sandbox credentials before
  implementing/certifying a real adapter.

## Working on this repository

- Work in the existing repository; preserve established naming and style.
- Inspect current code and migrations before editing. Prefer small, reviewable,
  backward-compatible changes.
- Do not rewrite or delete applied migrations. Add a new migration for schema
  changes, inspect its SQL, and verify migration status.
- Do not run destructive database commands or reset local data without explicit
  approval.
- Do not print `.env` or secret values. Use `.env.example` for names and
  safe placeholders only.
- Do not restart or duplicate the API process without checking its PID/port.
- Do not touch Production hosts. The authorized development target is the
  Development device at `/opt/YemenPay`.
- Do not claim a commit, push, migration, deployment, or test succeeded unless
  its command result confirms it.
- Keep docs aligned with the implementation. Call out external blockers
  honestly (provider contracts, credentials, compliance, certification).

## Validation commands

Run from the repository root as applicable:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm format:check
git diff --check
```

API operations health report (read-only; requires DATABASE_URL):

```bash
pnpm --filter @yemenpay/api ops:health
pnpm --filter @yemenpay/api ops:health -- --json
```

The operations report exits with code 2 when dead-letter events, stale
outbox locks, or old unknown attempts are present. It does not resolve/retry
payments.

## Completion checklist

Before finishing:

- Add/update tests for behavior and failure paths.
- Run relevant validation; state clearly what was and was not run.
- Review `git diff` and `git diff --check`.
- Update architecture/API/runbook docs when behavior or operations change.
- Confirm no secrets or generated build artifacts entered the diff.
- Report changed files, test results, commit/push status, and remaining risks.
