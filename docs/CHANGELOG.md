# Changelog — NEXUS-CRYPTO-AI Audit & Zero-VPS Hardening

> **VCS Note**: The active workspace (`/app/applet`) contains no `.git` directory (`NO_GIT_REPO`), so changes are tracked chronologically below rather than by commit SHA.

## Release Audit Cycle — Full-System Hardening, Quant/AI Registry Parity & 15-Deliverable Audit

- **Macro 5-Metric ETF Fidelity (`src/engine/types.ts`, `src/engine/macroIntelligence.ts`, `src/components/MacroInstitutionalPanel.tsx`, `src/utils/directMarketFallback.ts`)**:
  - Separated and explicitly modeled `etfNetInflows`, `etfNetOutflows`, `etfAssetsUnderManagement`, `etfSecondaryVolume`, and `etfCreationRedemptionFlow`, keeping unverified primary creation/redemption feeds strictly `UNAVAILABLE` unless backed by an issuer flow feed.
- **Gemini Capability Registry, 7-Round Debate Engine & Zero-Variance Quant Guards (`src/engine/geminiRegistry.ts`, `src/engine/debateEngine.ts`, `src/engine/quant.ts`)**:
  - Consolidated `["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-decision-1"]` into `geminiRegistry.ts` and exposed `registryModels` on both Express and Cloudflare Edge `GET /api/health`.
  - Extracted structured 7-round adversarial debate coordination (`debateEngine.ts`) and hardened `quant.ts` with `1e-18`/`1e-12` variance floors and `Number.isFinite` checks against zero-variance inputs.
- **Extended Part 9 Risk Controls (Node + Edge Parity — `server/exchangeExecutionService.ts`, `server/storage.ts`, `server/postgresAdapter.ts`, `cloud/workers/edgeTrading.ts`)**:
  - Added symmetric enforcement for `Order Parameter Validity`, `Leverage Cap`, `Max Open Positions`, `Correlated Exposure`, `Weekly Drawdown`, and `Consecutive Loss Cooldown` alongside Daily/Portfolio drawdown and Kill Switch checks while preserving high-concurrency paper execution (`25` open positions / `3.0x` correlated ratio defaults, user-configurable stricter caps).
- **Cloudflare Edge Gateway & Serverless DB (`cloud/workers/apiGateway.ts`, `cloud/workers/edgeDbClient.ts`, `db/migrations/001..007.sql`)**:
  - Zero-VPS parity across Edge Auth, Trading (`_rev` CAS + `Idempotency-Key`), L2 Microstructure, and 15-Agent SSE with migration `007` SHA-256 checksum checks and atomic PL/pgSQL RPCs.
- **Verification & Documentation (`/docs/*`, `README.md`, `walkthrough.md`)**:
  - Verified **`183/183`** passing unit/integration tests across `16` suites (`npm test`), zero TypeScript errors (`tsc --noEmit`), zero dependency vulnerabilities (`bun audit`), and headless Chromium desktop/mobile UI (`0` console errors, `0px` horizontal overflow).
  - Published all `15` Part 18 audit, engineering, risk, execution, Zero-VPS, PWA/Android, runbook, and limitation reports in `/docs/`.

## Prior Hardening Baseline (Verified Retained)

- **Supply Chain & CI**: Resolved 7 transitive `workbox-build > glob > cross-spawn` advisories via `package.json` `overrides`; switched `.github/workflows/ci.yml` to blocking `bun audit --audit-level=moderate`.
- **Android / PWA Bundle Optimization**: Split routes/modals/charts (`React.lazy` + Rolldown `codeSplitting.groups`), reducing entry JS from `2,419.19 kB` (`639.89 kB` gzip) to `314.22 kB` (`78.89 kB` gzip) with `0` >500 kB chunk warnings and `67` Workbox precache entries.
- **Execution & Risk Reliability**: Removed `'ARMED_SERVER_KEY'`, enforced `withUserExecutionLock`, strict UTC daily loss isolation, strict PG TLS (`rejectUnauthorized: true`), production `SESSION_SECRET` & durability fail-closed gates, monotonic `storeRevision` flush loops, and per-user alert/SSE isolation.
