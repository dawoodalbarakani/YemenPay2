# Local setup

## Prerequisites

- Node.js 22 or newer
- pnpm 10 or newer (Corepack recommended)
- Docker Engine with Compose plugin

## Commands

```bash
corepack enable
pnpm install
docker compose -f infra/docker/docker-compose.yml up -d
pnpm --filter @yemenpay/api dev
```

Health check: `GET http://localhost:3000/api/v1/health`.

Copy `.env.example` to `.env` before adding local-only configuration. Never commit real credentials or provider secrets.
## Operational queue health

Run a read-only aggregate report for the transactional outbox and unresolved
payment attempts:

```bash
pnpm --filter @yemenpay/api ops:health
pnpm --filter @yemenpay/api ops:health -- --json
```

The command requires `DATABASE_URL`, performs read-only aggregate queries, and
never prints payment identifiers, provider references, payloads, or secrets.
It exits with code 2 when dead-letter events, stale outbox locks, or unknown
attempts older than five minutes exist; code 1 indicates a command/configuration
error. It does not retry, replay, or resolve payments. Unknown outcomes must be
confirmed through provider reconciliation before any further attempt.

## Operational queue health

Run a read-only aggregate report for the transactional outbox and unresolved
payment attempts:

```bash
pnpm --filter @yemenpay/api ops:health
pnpm --filter @yemenpay/api ops:health -- --json
```

The command requires `DATABASE_URL`, performs read-only aggregate queries, and
never prints payment identifiers, provider references, payloads, or secrets.
It exits with code 2 when dead-letter events, stale outbox locks, or unknown
attempts older than five minutes exist; code 1 indicates a command/configuration
error. It does not retry, replay, or resolve payments. Unknown outcomes must be
confirmed through provider reconciliation before any further attempt.
