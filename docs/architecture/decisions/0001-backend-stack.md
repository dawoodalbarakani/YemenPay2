# ADR 0001: Backend stack

- Status: Accepted
- Decision: Use NestJS and TypeScript for the initial YemenPay backend.
- Architecture: Modular monolith in a pnpm workspace.
- Rationale: Shared language across API, domain contracts, tests, and provider adapters; strong module boundaries; fast iteration for the initial product.
- Future option: Evaluate Go for isolated workloads only when measured throughput, operational isolation, or ecosystem requirements justify a second runtime.
- Rejected as the platform foundation: moov-io/base. It is a Go library/toolkit, not a complete application framework or replacement for the API architecture.
- Constraints: PostgreSQL is the source of truth for financial state; Redis is not a ledger; payment attempts are never silently rerouted after an ambiguous provider outcome.