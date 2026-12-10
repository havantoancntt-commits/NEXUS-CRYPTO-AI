# Changelog — NEXUS-CRYPTO-AI Audit & Zero-VPS Hardening

> **VCS Note**: The active workspace (`/app/applet`) contains no `.git` directory (`NO_GIT_REPO`), so changes are tracked chronologically below rather than by commit SHA.

## Release Audit Cycle — Zero-VPS Edge Expansion, Migration Parity & Full Documentation

- **Cloudflare Edge Gateway & Serverless DB (`cloud/workers/apiGateway.ts`, `cloud/workers/edgeDbClient.ts`)**:
  - Formalized 5-class route taxonomy (`classifyEdgeRoute`: `A_EDGE_LOCAL`, `B_EDGE_DB_READ`, `C_MANAGED_ASYNC`, `D_STATEFUL_ORIGIN`, `E_NOT_IMPLEMENTED`).
  - Implemented native Edge multi-exchange consensus (`Binance · Bybit · OKX` via `fuseExchangePrices`), multi-exchange klines failover (`Binance Mirrors -> Bybit -> OKX -> explicit STALE LKG KV cache`), Top 50 heatmap, scanner, coin directory, coin deep-dive, forecasts, trend prediction, sentiment, on-chain summary, honest unavailable macro context, live radar, and RSS news/digest.
  - Added Neon HTTP SQL and Supabase PostgREST read adapters (`readEdgeSignals`, `readEdgeDebates`, `readEdgeGlobalAlerts`, `readEdgeKillSwitch`, `readEdgeUserWorkspace`, `readEdgeAuthBootstrapSummary`) and aligned Edge session verification with both `Authorization: Bearer` and `nexus_sid` HttpOnly cookies.
  - Enforced fail-closed Class E `501 LIVE_EXECUTION_NOT_IMPLEMENTED` on `/api/execution/live*` and structured `503 ORIGIN_BACKEND_REQUIRED` on unbacked Class D mutations.
- **Database Migrations & Covering Indexes (`db/migrations/003_session_metadata_and_indexes.sql`, `server/postgresAdapter.ts`)**:
  - Created missing SQL migration `003_session_metadata_and_indexes.sql` and synchronized `004_covering_indexes` inside `RUNTIME_MIGRATIONS` (`idx_nexus_sessions_active`, `idx_nexus_signals_symbol_status`, `idx_nexus_audit_action_created`, `idx_nexus_workspaces_updated`).
- **Verification & Documentation (`server/productionHardening.test.ts`, `server/security.test.ts`, `/docs/*`, `README.md`, `walkthrough.md`)**:
  - Expanded Edge & DB test coverage to `165` passing tests across `15` suites (`npm test`), zero TypeScript errors (`tsc --noEmit`), and zero dependency vulnerabilities (`bun audit --audit-level=moderate`).
  - Published all `14` structured audit, validation, architecture, deployment, configuration, and limitation reports in `/docs/`.

## Prior Hardening Baseline (Verified Retained)

- **Supply Chain & CI**: Resolved 7 transitive `workbox-build > glob > cross-spawn` advisories via `package.json` `overrides`; switched `.github/workflows/ci.yml` to blocking `bun audit --audit-level=moderate`.
- **Android / PWA Bundle Optimization**: Split routes/modals/charts (`React.lazy` + Rolldown `codeSplitting.groups`), reducing entry JS from `2,419.19 kB` (`639.89 kB` gzip) to `314.22 kB` (`78.89 kB` gzip) with `0` >500 kB chunk warnings and `67` Workbox precache entries.
- **Execution & Risk Reliability**: Removed `'ARMED_SERVER_KEY'`, enforced `withUserExecutionLock`, strict UTC daily loss isolation, strict PG TLS (`rejectUnauthorized: true`), production `SESSION_SECRET` & durability fail-closed gates, monotonic `storeRevision` flush loops, and per-user alert/SSE isolation.
