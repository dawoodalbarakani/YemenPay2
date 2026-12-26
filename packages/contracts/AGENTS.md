# Shared contracts instructions

Follow the repository-root `/AGENTS.md` first.

- Keep this package transport-safe and independent of NestJS, Drizzle, database
  drivers, provider SDKs, and runtime secrets.
- Prefer explicit, versionable TypeScript types and string-literal unions.
- Represent monetary amounts as decimal strings at API boundaries; never use
  JavaScript floating-point numbers for money.
- Do not put database entities, secret material, or provider-specific private
  payloads in shared public contracts.
- Build with `pnpm --filter @yemenpay/contracts build` and typecheck with
  `pnpm --filter @yemenpay/contracts typecheck`.
