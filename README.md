# YemenPay

YemenPay is a Yemen-focused payment orchestration platform. V1 is a modular
monolith with explicit domain boundaries, PostgreSQL-backed payment state, and
provider adapters behind internal interfaces.

## Technology

- Node.js 22+ and pnpm 10+
- NestJS / TypeScript API
- PostgreSQL 17 with Drizzle ORM
- Redis 7 for coordination/cache only (never the financial ledger)
- pnpm workspaces and Turborepo

## Workspace

- `apps/api` — NestJS API, payment core, routing, provider adapters, webhooks,
  outbox dispatcher, and operational scripts
- `packages/contracts` — shared transport-safe TypeScript contracts
- `infra/docker` — local PostgreSQL and Redis dependencies
- `docs/architecture` — architecture and decision records
- `docs/development` — local setup, API usage, and operational guidance

## Local development

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
# Set local-only DATABASE_URL and other required values in .env.
docker compose -f infra/docker/docker-compose.yml up -d
pnpm --filter @yemenpay/api dev
```

Health endpoints:

- `GET /api/v1/health` — liveness
- `GET /api/v1/health/ready` — database readiness

## Validation

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Payment safety invariants

- Money is represented as integer minor units; never floating point.
- Payment intents and provider attempts are separate aggregates.
- Idempotency keys protect retried API commands.
- Only one unresolved provider attempt may exist per intent.
- An ambiguous provider result is unknown, not failed; reconcile it before any
  subsequent attempt.
- Provider fallback is disabled.
- PostgreSQL is the source of truth; Redis is not a ledger.
- Ledger postings are immutable and balanced.
- Provider callbacks are authenticated and deduplicated.
- Secrets belong in a secret manager or local ignored `.env`, never Git.

## Operational report

The read-only aggregate report requires `DATABASE_URL`:

```bash
pnpm --filter @yemenpay/api ops:health
pnpm --filter @yemenpay/api ops:health -- --json
```

It reports outbox queue health and unresolved attempt counts. It never retries
or resolves a payment.

## Current implementation status and production gates

The repository includes a locally validated payment-core foundation, routing
engine, generic provider adapter scaffold, webhook processing, outbox
dispatch, operational memorandum ledger postings, and an aggregate operations
health report. It is **not production-ready** and no real Yemeni wallet
integration is certified.

Production enablement still requires official provider API documentation and
sandbox credentials, provider-specific adapter and callback certification,
durable statement reconciliation and operator workflows, security testing,
rate limits and monitoring, backup/restore and disaster-recovery exercises,
and legal/regulatory/accounting approval for the operating model.

See `AGENTS.md` for mandatory contributor/agent rules and
`docs/architecture/` for the detailed architecture.
