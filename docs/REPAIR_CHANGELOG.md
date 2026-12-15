# REPAIR CHANGELOG — NEXUS-CRYPTO-AI

Chronological record of verified repairs, hardening, Zero-VPS edge expansion, database verification, Testnet integration, and PWA localization completed in this workspace.

---

## 1. Database & Migration Single-Source Parity (`db/`, `server/`)
- Created missing down-migration scripts `/db/migrations/down/001_initial_core.down.sql` through `/db/migrations/down/006_atomic_rate_limit_and_bootstrap_lock.down.sql` alongside `007` and `rollback_all.sql` for full 1:1 parity with `db/migrationsManifest.ts`.
- Added migration `007_atomic_claim_admin_login_lock_and_checksums.sql` with SHA-256 `schema_migrations.checksum` validation, `pg_advisory_xact_lock` atomic admin bootstrap, row-locked login failure counters, and atomic rate limiting (`nexus_consume_rate_limit`).
- Fixed `server/databaseValidation.test.ts` to validate `PostgresStorageAdapter.verifySchemaIntegrity()` against missing tables, indexes, PL/pgSQL functions, and drifted migration checksums.

## 2. Exchange Testnet Connectors & Fail-Closed Live Lock (`server/`, `cloud/workers/`, `server.ts`)
- Built server-side authenticated Testnet/Demo connectors in `server/exchangeTestnetConnector.ts` for Binance Futures Testnet, Bybit V5 Testnet, and OKX Demo Trading with HMAC-SHA256 / Base64 signatures, clock sync, `stepSize`/`tickSize` quantization, `Idempotency-Key` deduplication, strict poll reconciliation, and error redaction (`server/exchangeTestnet.test.ts` `3/3 PASS`).
- Exposed Testnet order submit/poll/cancel endpoints across both Node Express (`server.ts`) and Cloudflare Workers (`cloud/workers/edgeTrading.ts`) plus connector configuration booleans in `/api/health` and `/api/health/ready` (`cloud/workers/apiGateway.ts`).
- Added catch-all `app.all(['/api/execution/live', '/api/execution/live/*'])` returning `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED` in `server.ts` matching Edge parity (`LIVE_TRADING_ENABLED=false`, `ENABLE_LIVE_EXCHANGE_EXECUTION=false`).

## 3. Zero-VPS Cloudflare Edge Hardening & CI/CD (`wrangler.toml`, `cloud/workers/`, `.github/workflows/`)
- Wired `NEXUS_CACHE_KV` (`edge:market:overview:hot:v1`, `15s` TTL, bypassed on `?refresh=1`) in `cloud/workers/apiGateway.ts`.
- Configured multi-environment `wrangler.toml` (`[env.staging]` and `[env.production]`), updated `.env.example`, hardened `.github/workflows/ci.yml`, and created `.github/workflows/deploy-staging.yml` and `.github/workflows/deploy-production.yml` (`RELEASE_PRODUCTION` manual gate).
- Expanded `cloud/workers/edgeZeroVps.test.ts` with a `10/100/500/1000` concurrent rate-limit matrix across Neon HTTP & Supabase PostgREST, window expiry reset, DB outage fail-closed `503`, and 100-concurrency Edge CAS stress tests.
- Updated `package.json` `scripts.test` to `--test-concurrency=1` so parallel process contention on low-vCPU hosts does not inflate wall-clock `p95` latency inside Edge stress assertions (`190/190 PASS`).

## 4. Quantitative, Macro, AI Registry & Risk Engine Parity (`src/engine/`, `server/`, `cloud/workers/`)
- Normalized `^TNX` 10× index-tenths quotes to true percentage yields with basis-point deltas and weekend staleness windows, and separated secondary ETF metrics from unverified `UNAVAILABLE` primary inflows/outflows/AUM (`src/engine/macroIntelligence.ts`, `MacroInstitutionalPanel.tsx`).
- Centralized model slots in `src/engine/geminiRegistry.ts` (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-decision-1`), synchronized fallback `gemini-3.5-flash-lite` in `server/geminiHelper.ts`, and integrated shared 7-round adversarial debate coordination (`src/engine/debateEngine.ts`).
- Added `sampleSufficiency` and 4-regime `regimePerformance` attribution in `src/engine/backtest.ts` + `src/components/BacktestView.tsx`, finite zero-variance guards (`1e-18`/`1e-12`) in `src/engine/quant.ts`, and 14-point Node ↔ Edge risk check parity (`evaluateExecutionPreview`).

## 5. Vietnamese PWA & Mobile Experience (`vite.config.ts`, `src/`)
- Localized PWA manifest descriptions and quick shortcuts in `vite.config.ts`.
- Implemented all 8 deterministic Vietnamese operational states in `src/engine/healthMonitor.ts` (`resolveVietnameseOperationalState`) and `HealthMonitorBar.tsx` (`[data-testid="health-vietnamese-state"]`).
- Added clear 4-mode execution status legend and per-venue Testnet readiness cards inside `src/components/GovernanceExecutionPanel.tsx`.
