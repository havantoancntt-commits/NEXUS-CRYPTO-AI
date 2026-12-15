# ROOT CAUSE ANALYSIS — NEXUS-CRYPTO-AI (Round 2 Findings & Repairs)

This document catalogs the concrete root causes uncovered during deep source inspection and runtime verification, alongside the minimal, durable fixes implemented.

---

## RC-01: Incomplete Zero-VPS Routing Requiring Mandatory `ORIGIN_BACKEND_URL`
- **Root Cause**: `cloud/workers/apiGateway.ts` handled market data and read-only DB hydration at the Edge, while returning `503 ORIGIN_BACKEND_REQUIRED` for authentication, portfolio CRUD, paper trading, risk settings, kill switch, alerts, backtesting, execution lifecycle, L2 microstructure, and 15-agent debates whenever `ORIGIN_BACKEND_URL` was absent.
- **Impact**: Prevented true serverless Cloudflare Workers / Pages deployment without running an external Express VPS.
- **Fix Applied**:
  - Created `cloud/workers/edgeAuth.ts`, `cloud/workers/edgeTrading.ts`, and `cloud/workers/edgeAgentsAndMicrostructure.ts`.
  - Updated `cloud/workers/apiGateway.ts` to dispatch all auth, trading, portfolio, risk, alert, backtest, security audit, L2 microstructure, CVD/liquidation, market SSE, and 15-agent SSE endpoints directly on Edge against Neon HTTP SQL / Supabase PostgREST + KV. Kept `ORIGIN_BACKEND_URL` strictly optional and removed `503 ORIGIN_BACKEND_REQUIRED`.

## RC-02: Session Revocation Bypass Risk & Missing Edge Immediate DB Check
- **Root Cause**: Stateless Edge verification relied primarily on HMAC token signature expiration without asserting live session state (`revoked = FALSE`, `expires_at > now`, and `is_active = TRUE` in `nexus_sessions` joined with `nexus_users`), and Edge passwords needed seamless interoperability with Node `scrypt` hashes during mixed deployments.
- **Fix Applied**:
  - Implemented `findActiveEdgeSessionWithUser` in `cloud/workers/edgeDbClient.ts` querying `nexus_sessions JOIN nexus_users` immediately on every authenticated request.
  - Added dual `scrypt` (`nodejs_compat` / Web fallback) + WebCrypto `PBKDF2-SHA256` verification and constant-time MAC checks in `cloud/workers/edgeAuth.ts`.
  - Enforced anti-CSRF (`X-Requested-With: XMLHttpRequest` + `Origin`/`Referer` host verification) on cookie-authenticated mutations.

## RC-03: Concurrent Workspace Overwrite & Cross-Ledger False Drawdown
- **Root Cause**:
  1. Concurrent paper-trading or portfolio mutations on stateless Edge Worker isolates lacked atomic Compare-And-Swap (`_rev`) protection.
  2. Both `computeUserDailyRiskSnapshot` (`server/storage.ts:1274`) and `computeEdgeDailyRiskSnapshot` (`cloud/workers/edgeTrading.ts:181`) initialized `peakEquity = Math.max(initialBal, ws.accountEquityUsd || initialBal)`. Increasing Portfolio Spot Equity to `$25,000` while Paper Simulator remained at `$10,000` fabricated a fake `60%` paper drawdown and caused `Portfolio Drawdown Guard` to reject all paper trades.
- **Fix Applied**:
  - Implemented `mutateEdgeUserWorkspaceAtomic` in `cloud/workers/edgeDbClient.ts` using optimistic CAS (`_rev`) checks with automatic retry (`maxAttempts = 6`) plus per-request `Idempotency-Key` response caching.
  - Fixed `peakEquity = initialBal` in both `server/storage.ts` and `cloud/workers/edgeTrading.ts` so paper account drawdown compares strictly against paper balance peaks.

## RC-04: Database Migration Drift Between `/db/migrations/` and Runtime Code
- **Root Cause**: `/server/postgresAdapter.ts` maintained inline runtime SQL DDL that could diverge from `/db/migrations/*.sql` (`002` and `003` overlapped in naming without a manifest or rollback script).
- **Fix Applied**:
  - Created `/db/migrationsManifest.ts` as the Single Source of Truth exporting ordered `MIGRATIONS_MANIFEST` entries (`001_initial_core`, `002_session_metadata`, `003_risk_settings_and_rate_limits`, `004_covering_indexes`).
  - Split and aligned `/db/migrations/001..004.sql`, added `/db/migrations/down/rollback_all.sql`, synchronized `/db/schema.sql`, and imported `RUNTIME_MIGRATIONS` directly in `/server/postgresAdapter.ts`.

## RC-05: Stale Gemini Fallback Identifier & Missing Backtest Sample/Regime Breakdown
- **Root Cause**:
  1. `server/geminiHelper.ts` referenced `'gemini-3.0-flash'` as fallback rather than `'gemini-3.5-flash-lite'`.
  2. `BacktestResult` lacked explicit `sampleSufficiency` warnings and per-regime performance telemetry (`Trending Bull`, `Trending Bear`, `Ranging`, `High Volatility`) across every entry/exit path, including intrabar hits and end-of-history closes.
- **Fix Applied**:
  - Updated `FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite'` in `server/geminiHelper.ts` and aligned Edge Gemini synthesis (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `LOCAL_QUANT_FALLBACK`).
  - Added `sampleSufficiency` and 4-regime `regimePerformance` tracking inside `src/engine/backtest.ts` (capturing `entryRegime` on every open position so intrabar SL/TP/Liquidation exits map accurately), rendered in `src/components/BacktestView.tsx`.

## RC-06: Test Simulator Parameter Misalignment & Residual Disk Email Collisions
- **Root Cause**: During integration verification:
  - `server/productionHardening.test.ts` reused `'double.close@nexus.io'` without isolating against persisted disk store runs (`409` duplicate email).
  - `cloud/workers/apiGateway.ts` passed options objects to positional Edge handlers (`handleEdgeAuthRoutes`, `handleEdgeTradingRoutes`), checked legacy signal fields (`tp1Hit`, `'HIT SL'`, `maxRoiPct`), and passed mismatched `EdgeDeadLetterRecord` keys.
  - `edgeTrading.ts` `mutateEdgeUserWorkspaceAtomic` multi-branch mutations hit TS `never` inference without explicit generic types.
- **Fix Applied**: Resolved every signature, field contract, unique test email isolation, and explicit TS generic cleanly; verified with `tsc --noEmit` (`0` errors) and `npm test` (`183/183` passing).

## RC-07: Partial ETF Basket Gaps, Zero-Variance Quant Edge Cases, & Node/Edge Risk/Registry Parity
- **Root Cause**:
  1. Macro ETF summaries grouped inflow/outflow without separating explicit 5-metric structures (`etfNetInflows`, `etfNetOutflows`, `etfAssetsUnderManagement`, `etfSecondaryVolume`, `etfCreationRedemptionFlow`).
  2. Extreme flat-price series (`variance === 0`) could approach divide-by-zero instability in `src/engine/quant.ts` unless guarded with epsilon variance floors and `Number.isFinite` checks.
  3. Gemini model orchestration (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-decision-1`) and 7-round adversarial debate were duplicated across Express and Cloudflare Edge without a single declarative registry module (`geminiRegistry.ts`) and shared debate coordinator (`debateEngine.ts`).
  4. Extended Part 9 risk guards (`maxWeeklyDrawdownPct`, `maxLeverage`, `maxOpenPositions`, `maxCorrelatedExposureRatio`, `maxConsecutiveLosses` cooldown) needed exact behavioral parity between Node `exchangeExecutionService.ts` and Edge `edgeTrading.ts` without breaking high-concurrency paper execution (`maxOpenPositions: 25`, `maxCorrelatedExposureRatio: 3.0` defaults while allowing stricter per-user caps).
- **Fix Applied**:
  - Updated `src/engine/types.ts`, `src/engine/macroIntelligence.ts`, `src/components/MacroInstitutionalPanel.tsx`, and `src/utils/directMarketFallback.ts` for strict 5-metric ETF fidelity.
  - Created `src/engine/geminiRegistry.ts` and `src/engine/debateEngine.ts`, wiring them into both Express (`/server/geminiHelper.ts`, `/server/decisionGateService.ts`, `/server/agentsOrchestrator.ts`, `/server.ts`) and Edge (`/cloud/workers/edgeAgentsAndMicrostructure.ts`, `/cloud/workers/apiGateway.ts`), exposing `registryModels` on `/api/health`.
  - Guarded `src/engine/quant.ts` with `1e-18`/`1e-12` variance floors + `Number.isFinite` assertions (verified in Tests 63–65).
  - Synchronized all Part 9 risk guards and defaults across `server/storage.ts`, `server/exchangeExecutionService.ts`, `server/postgresAdapter.ts`, and `cloud/workers/edgeTrading.ts`, verified by `npm test` (`183/183` PASS).
