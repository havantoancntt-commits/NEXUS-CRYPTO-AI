# Root Cause Analysis — NEXUS-CRYPTO-AI

## 1. Purpose
This report documents verified architectural and implementation defects uncovered during source-level inspection, their root causes, and permanent engineering fixes applied.

## 2. Identified Root Causes & Resolutions

### RC-01: Undocumented `ORIGIN_BACKEND_URL` Dependency in Cloudflare Edge Gateway
- **Symptom**: Deploying frontend + `functions/api/[[path]].ts` to Cloudflare Pages left most `/api/market/*`, `/api/signals`, `/api/debates`, `/api/alerts`, and `/api/bootstrap` endpoints returning `503 ORIGIN_BACKEND_REQUIRED` unless a permanently running Node.js origin VPS/container was provisioned.
- **Root Cause**: `cloud/workers/apiGateway.ts` previously implemented only `/api/health`, `/api/market/overview` (basic), `/api/market/coins`, `/api/storage/status`, `/api/execution/status`, and `/api/auth/verify`, forwarding everything else to `ORIGIN_BACKEND_URL`. Furthermore, `src/engine/*` quantitative analytics already had zero Node runtime dependencies yet were never wired into Edge routes.
- **Permanent Fix**: Refactored `cloud/workers/apiGateway.ts` and `cloud/workers/edgeDbClient.ts` around a strict 5-class route taxonomy (`A_EDGE_LOCAL`, `B_EDGE_DB_READ`, `C_MANAGED_ASYNC`, `D_STATEFUL_ORIGIN`, `E_NOT_IMPLEMENTED`), migrating public market consensus, klines failover, Top-50 heatmap, scanner, coin deep dive, forecasts, sentiment, live radar, RSS news, and Neon HTTP / Supabase REST read hydration directly into Cloudflare Workers.

### RC-02: Session Cookie Mismatch Between Node Backend and Edge Gateway
- **Symptom**: Authenticated browser sessions holding cookies set by `server.ts` were unrecognized on Edge verification endpoints when no `Authorization: Bearer` header was present.
- **Root Cause**: `server/securityCore.ts` issues the HttpOnly cookie `nexus_sid` (`SESSION_COOKIE_NAME = 'nexus_sid'`), whereas initial Edge gateway header parsing checked only `Authorization: Bearer` and overlooked `nexus_sid` cookies.
- **Permanent Fix**: Added `extractEdgeSessionToken` in `cloud/workers/apiGateway.ts` supporting both `Bearer` tokens and `nexus_sid` cookies, verified with WebCrypto HMAC-SHA256 (`verifyEdgeSessionToken`) matching Node's `signSessionToken` byte-for-byte.

### RC-03: Missing SQL Migration `003` & Unindexed High-Frequency Tables
- **Symptom**: `docs/DEPLOYMENT.md` referenced `/db/migrations/003_session_metadata_and_indexes.sql`, which did not exist on disk; `PostgresStorageAdapter.runMigrations()` stopped at `003_risk_settings_and_rate_limits` without covering indexes on active sessions, signals by symbol/status, audit actions, or workspace updates.
- **Root Cause**: Runtime migrations in `server/postgresAdapter.ts` and versioned SQL files under `/db/migrations/` drifted over prior incremental patches.
- **Permanent Fix**: Created `/db/migrations/003_session_metadata_and_indexes.sql` and appended `004_covering_indexes` to `RUNTIME_MIGRATIONS` in `server/postgresAdapter.ts`, ensuring schema parity across fresh SQL runs and Node auto-migrations.

### RC-04: Misleading Live Execution Status Label (`ARMED_SERVER_KEY`)
- **Symptom**: Status payloads and governance panels could imply live real-money execution readiness (`ARMED_SERVER_KEY`) even though no signed live exchange connector exists.
- **Root Cause**: Early execution scaffolding represented key presence as an "armed" enum state rather than separating key configuration (`CONFIGURED`), preflight validation (`PREFLIGHT_READY`), and unimplemented connector status (`liveConnectorImplemented: false`).
- **Permanent Fix**: Eliminated `'ARMED_SERVER_KEY'` across `server/exchangeExecutionService.ts`, replaced it with explicit `LiveTradingReadinessState` (`LOCKED | CONFIGURED | PREFLIGHT_READY`), defaulted `LIVE_TRADING_ENABLED=false` everywhere, and added Class E `501 LIVE_EXECUTION_NOT_IMPLEMENTED` fail-closed responses on `/api/execution/live*`.

### RC-05: Concurrency, Durability, and Stale-Data Race Conditions
- **Symptom**: Parallel requests for the same user could bypass exposure caps or double-refund cancelled paper orders; concurrent storage flushes could drop intermediate updates; revoked sessions could reappear after DB restarts; permissive DB TLS allowed unverified certificates.
- **Root Cause**: Shared mutable state lacked per-user async serialization locks, PostgreSQL snapshot flushes tracked only a boolean flag instead of monotonic revisions, `nexus_sessions` cleanup skipped logged-out deletions, and SSL defaulted to `rejectUnauthorized: false`.
- **Permanent Fix**: Added `withUserExecutionLock(userId, fn)`, monotonic `storeRevision` / `flushedRevision` flush loops with exponential retry backoff, atomic active-session pruning in `saveFullSnapshot`, strict `buildPgSslConfigFromEnv` (`rejectUnauthorized: true`), and `503 PERSISTENCE_UNAVAILABLE` production mutation guards.

### RC-06: Android/PWA Monolithic Entry Bundle & Blocking Dependency Vulnerabilities
- **Symptom**: Initial bundle weighed `2,419.19 kB` (`639.89 kB` gzip), delaying Time-to-Interactive on Android devices; `workbox-build` pulled vulnerable transitive versions of `cross-spawn` / `glob` / `minimatch` while CI ignored audit exit codes (`|| true`).
- **Root Cause**: Eager top-level imports of Three.js, Recharts, D3, and heavy sub-views inflated the initial chunk; CI masked `bun audit` failures.
- **Permanent Fix**: Converted views/modals/charts to `React.lazy` + `<Suspense>`, tuned Rolldown `codeSplitting.groups` (`vendor-three`, `vendor-react`, `vendor-recharts`, `vendor-d3`, `vendor-motion`, `vendor-icons`) down to **`314.22 kB` (`78.89 kB` gzip)**, added `package.json` `overrides`, and enforced blocking `bun audit --audit-level=moderate` in `.github/workflows/ci.yml`.
