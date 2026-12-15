# SYSTEM INVENTORY & MODULE CLASSIFICATION — NEXUS-CRYPTO-AI

**Audit Date:** 2026-12-14  
**Scope:** Complete inventory of `src/`, `server/`, `cloud/`, `functions/`, `db/`, `.github/`, and configuration artifacts in `/app/applet`.  
**Classification Taxonomy (Categories A–G):**
- **A — Live / Production-Ready**: Real multi-source feeds, fail-closed validation, atomic/persistent storage, zero fabricated metrics, verified tests.
- **B — Partial / Degraded**: Operational with conditional dependencies (external DB/AI keys or third-party endpoints); exposes explicit degraded/unconfigured diagnostics (`aiModelRegistry`, `dataAvailable=false`, etc.).
- **C — Simulation / Backtest / Paper**: Deterministic quantitative modeling, zero-look-ahead simulation, paper trading ledger, Monte Carlo / Walk-Forward / VaR engines (strictly non-real-money).
- **D — Broken / Mismatched (Targeted for Remediation in This Pass)**: Confirmed root-cause defects identified during audit and actively repaired in subsequent phases (e.g., static 7-round debate fallbacks lacking dynamic conflict detection, missing per-model Gemini capability registry, missing explicit 5-metric ETF separation, missing extended risk controls, CI missing migration 007 check).
- **E — Mock / Heuristic / Placeholder**: Deterministic heuristic fallbacks (`buildDeterministicNewsDigest`, baseline technical models when Gemini unavailable) and test-only simulators (`*.test.ts`). Clearly flagged as fallback/uncalibrated rather than real AI inference.
- **F — Disabled / Unimplemented by Policy**: Real-money live exchange routing (`LIVE_TRADING_ENABLED=false`, `ENABLE_LIVE_EXCHANGE_EXECUTION=false`, `/api/execution/live` returning `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
- **G — Legacy / Superseded Artifacts**: Legacy SQL migration filenames mapped cleanly via `LEGACY_MIGRATION_ALIASES` and historical documentation aliases.

---

## 1. Frontend Application (`src/`)

| Path | Role | Category | Notes & Evidence |
| :--- | :--- | :---: | :--- |
| `src/App.tsx` | Main SPA shell, SSE/Direct WS/REST fallback orchestrator, SWR IndexedDB sync, tab routing | **A** | Zero HMR/WS errors; mobile bottom nav (`58px`, `min-h-[44px]`), adaptive polling, CSRF bearer token management. |
| `src/main.tsx` | React entrypoint, PWA Service Worker registration (`virtual:pwa-register`), LocaleProvider | **A** | Registers `registerSW` with `applyUpdate`/`notifySWNeedRefresh`. |
| `src/components/DashboardView.tsx` | Overview terminal: tickers, KPI strip, scanner preview, macro, news, alerts | **A** | Integrates `MacroInstitutionalPanel`, `HealthMonitorBar`, `EarlyAlphaRadarPanel`. |
| `src/components/MacroInstitutionalPanel.tsx` | Macro yields (`^TNX`, DXY, Nasdaq) & Crypto ETF secondary metrics panel | **D → A** | Prior pass only showed 2 ETF metrics + merged `etfNetInflowOutflow`. Upgraded to render all **5 distinct ETF fields** cleanly (Price Performance, Dollar Volume, Net Inflows `UNAVAILABLE`, Net Outflows `UNAVAILABLE`, AUM `UNAVAILABLE`). |
| `src/components/AgentsDebateView.tsx` | 15-Agent adversarial consensus viewer & SSE stream UI | **A** | Displays 7 rounds, conflict entries, stance changes, `DecisionGateResult`, calibration warning. |
| `src/components/SignalsPerformanceView.tsx` | Live signal ledger, quality tiers (`S0`–`S4`), price ladders, OOS stats, CSV export | **A** | Fails safe on `STALE`/offline; separates calibrated vs uncalibrated probability notices. |
| `src/components/ScannerView.tsx` & `MarketHeatmapView.tsx` | Multi-exchange scanner table, junk coin filter, D3 top-50 treemap heatmap | **A** | Excludes stablecoins, flags leveraged/wash-trading tokens (`COIN RÁC`). |
| `src/components/BacktestView.tsx` | Strategy backtesting UI, equity/drawdown curve, Walk-Forward, Monte Carlo | **C** | Explicitly marks historical simulation with conservative fee/slippage/funding/SL-first collision assumptions. |
| `src/components/PaperTradingView.tsx` & `GovernanceExecutionPanel.tsx` | Paper order book (TP1/TP2/Auto-BE/Trailing), portfolio risk settings, guarded preview, kill-switch admin | **C / F** | Paper trading is **C**; live exchange execution panel enforces fail-closed **F** (`HTTP 501`). |
| `src/components/CoinAnalysisView.tsx` & `CandlestickChart.tsx` / `RealtimeCandlestickD3Chart.tsx` | Multi-TF chart, SMC/FVG overlays, RSI/MACD/BB, live tick candles | **A** | Live-tick monotonic reconciliation, zero synthetic candles. |
| `src/components/AuthSecurityModal.tsx` | Admin claim bootstrap, login/register, password rotation, active session revocation | **A** | Scoped session cookies (`SameSite=None; Secure; Partitioned` on HTTPS) + bearer fallback. |
| `src/components/Workspace3D.tsx` | Interactive Three.js topology of 15 agents & market clusters | **A** | Uses software-friendly WebGL cleanup on unmount and focus filter controls. |
| `src/components/WorkspaceHubView.tsx` & workspace subpanels | Portfolio VaR/Hedge, Systemic Correlation, Volatility 24h, Price Alerts, Data Health | **A / C** | Combines live market feeds (`A`) with risk/VaR modeling (`C`). |
| `src/components/PWAInstallButton.tsx` & `src/hooks/usePWAInstall.ts` | Cross-platform install prompt, SW update banner, offline status indicator | **A** | Detects Android, iOS Safari, desktop Chromium; handles `beforeinstallprompt`. |
| `src/utils/directMarketFallback.ts` | Client-side Binance/Bybit/OKX WS & direct REST failover when proxy offline | **A** | Used cleanly as read-only market failover; excludes fabricated macro numbers. |
| `src/utils/api.ts`, `syncCore.ts`, `syncStore.ts`, `offlineQueue.ts`, `tabLeaderSync.ts` | Fetch wrapper, circuit breaker, HTML-response guard, Web Locks leader election, offline safe-mutation replay | **A** | Verified via unit tests (`syncCore.test.ts`, `offlineQueue.test.ts`). |
| `src/i18n/translations.ts` & `LocaleContext.tsx` | Bilingual VI/EN UI & domain status translator | **A** | Covers regime, ETF, risk gate, and data quality labels. |

---

## 2. Quantitative, Signal & AI Pure Engines (`src/engine/`)

| Module | Role | Category | Notes & Evidence |
| :--- | :--- | :---: | :--- |
| `src/engine/quant.ts` & `advancedQuant.ts` | EMA, RSI, MACD, ADX, ATR, VWAP, Hurst, Kalman Fair Value, Shannon Entropy, Garman-Klass CVaR, Half-Kelly | **A** | Zero external side effects; strictly guards non-finite/zero-variance series. |
| `src/engine/backtest.ts` | Zero-look-ahead bar-by-bar backtester, 8h UTC funding, OOS 60/40 walk-forward, 2000-run Monte Carlo | **C** | Conservative intrabar SL-first collision; guards zero-variance Sharpe/Sortino (`finite` checks). |
| `src/engine/dataIntegrity.ts` & `dataFusion.ts` & `junkFilter.ts` | Multi-exchange outlier MAD/IQR rejection, freshness TTL (`LIVE/DELAYED/STALE`), stablecoin/wash-trading classifier | **A** | Rejects corrupted OHLCV and unverified price consensus spikes. |
| `src/engine/macroIntelligence.ts` | Macro yields (`^TNX`÷10 normalization), DXY, Nasdaq, 5-metric ETF separation | **D → A** | Prior version returned combined `etfNetInflowOutflow`; upgraded to explicit 5-metric structure (`etfWeightedChange1dPct`, `etfTotalDollarVolumeUsd`, `etfNetInflows`, `etfNetOutflows`, `etfAssetsUnderManagement`). |
| `src/engine/debateEngine.ts` *(new)* | Pure dynamic 7-round adversarial debate generator + pairwise conflict detector + stance/confidence evolution | **D → A** | Replaces static round/conflict templates in both Node (`server/agentsOrchestrator.ts`) and Edge (`cloud/workers/edgeAgentsAndMicrostructure.ts`). |
| `src/engine/geminiRegistry.ts` *(new)* | Per-model Gemini capability registry (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-decision-1`) | **D → A** | Tracks `AVAILABLE | UNAVAILABLE | UNSUPPORTED | RATE_LIMITED | CONFIGURATION_ERROR` + sanitized reasons. |
| `src/engine/signals.ts`, `signalRadar.ts`, `signalLifecycle.ts`, `signalAnalytics.ts`, `quantumSignals.ts` | Deterministic signal builder, MTF confluence, live TP/SL/expiry state transitions, calibration metrics | **A** | Never auto-awards `S4` when `verifiedBacktestSample < 30`. |
| `src/engine/paperTrading.ts`, `portfolio.ts`, `portfolioHedge.ts`, `risk*` | Isolated-margin paper execution, portfolio liquidation/concentration risk, VaR & beta-hedging | **C** | Preserves capital conservation and maker fee margin tightening invariants. |
| `src/engine/cvdLiquidation.ts`, `microstructure.ts`, `orderbookDepth.ts`, `marketTrendPrediction.ts` | Spot vs Perp CVD divergence, liquidation heatmap estimates, L2 wall persistence & spoofing heuristic | **A / E** | Uses real orderbook & perp/spot data; wall persistence & liquidation zones explicitly labeled as analytical heuristics. |
| `src/engine/earlyAlpha.ts`, `smartEarlyWarning.ts`, `priceForecast.ts`, `volatilityForecast.ts`, `longTermRegression.ts`, `marketSentiment.ts`, `newsSentiment.ts`, `newsDigest.ts` | Early anomaly impulse detection, EWMA vol forecast, OLS trend regression, RSS polarity & digest | **A / E** | Uses deterministic quant baselines (`A`) + structured fallback digests (`E`) when Gemini API key/quota is absent. |

---

## 3. Node.js Express Backend (`server.ts` & `server/`)

| File | Role | Category | Notes & Evidence |
| :--- | :--- | :---: | :--- |
| `server.ts` | Express SPA/API server, CSP/security headers, CSRF/Origin gate, auth/trading/AI endpoints, SSE `/api/stream/market` | **A** | Port 3000 binding; production cookie & CSRF fail-closed; attaches `aiModelRegistry` to health endpoints. |
| `server/securityCore.ts` | Scrypt (`N=16384`) password hashing, HMAC-SHA256 session tokens, RBAC, audit logs, kill switch state | **A** | Timing-safe comparisons, sanitized inputs, per-IP/user rate limits. |
| `server/postgresAdapter.ts` | Node `pg` TLS-strict connection pool, transactional migrations with SHA-256 checksum check, `verifySchemaIntegrity()` | **B** | Ready when `DATABASE_URL` configured; dev falls back cleanly to local atomic JSON store, prod fails closed (`503`). |
| `server/storage.ts` | Unified state store, per-user execution mutex (`withUserExecutionLock`), UTC daily/weekly loss & consecutive-loss risk snapshots | **A / D → A** | Extended to compute weekly drawdown, open positions count, correlated exposure, and consecutive losses for Part 9 risk enforcement. |
| `server/exchangeExecutionService.ts` | Guarded pre-trade risk preview, `LiveExecutionStateMachine`, fail-closed live routing (`501`) | **A / F** | Enforces 10+ deterministic risk gates (`NO TRADE` on invalid specs/exceeded limits); live exchange execution strictly **F** (`LIVE EXECUTION NOT IMPLEMENTED`). |
| `server/agentsOrchestrator.ts` | 15-Agent coordinator + Gemini synthesis + 7-round debate assembly + SSE stream | **D → A** | Prompt-injection sanitized `untrustedMarketHeadlines`; upgrading fallback rounds to dynamic `debateEngine.ts` + `geminiRegistry.ts`. |
| `server/geminiHelper.ts` | `@google/genai` client, transient retry/backoff, circuit breaker, human-readable error formatter | **B / D → A** | Integrates `geminiRegistry.ts` per-model capability tracking for `gemini-4-hydrogen` & `gemini-3.5-flash-lite`. |
| `server/decisionGateService.ts` | `gemini-decision-1` calibrated decision gate via `v1beta` REST | **B / D → A** | Integrates `geminiRegistry.ts` tracking (`UNSUPPORTED`/`CONFIGURATION_ERROR`/`RATE_LIMITED`/`AVAILABLE`). |
| `server/marketService.ts`, `macroService.ts`, `correlationService.ts`, `onChainFlowService.ts`, `microstructureService.ts`, `signalRadarService.ts`, `sentimentService.ts`, `newsDigestService.ts`, `volatilityService.ts`, `priceForecastService.ts`, `longTermForecastService.ts`, `marketTrendService.ts`, `portfolioHedgeService.ts`, `healthMonitorService.ts`, `liveStream.ts` | Domain API services with Exchange REST resilience manager (`Retry-After`, circuit breaker, half-open single probe) | **A / B** | Real upstream fetches with explicit unavailable states; zero synthetic market prices. |

---

## 4. Cloudflare Zero-VPS Edge Workers & Pages (`cloud/workers/`, `functions/`, `wrangler.toml`)

| File | Role | Category | Notes & Evidence |
| :--- | :--- | :---: | :--- |
| `cloud/workers/apiGateway.ts` | Cloudflare Worker entrypoint, 5-class route taxonomy (`A`–`E`), KV hot/stale cache, Cron (`*/5 * * * *`), Queue DLQ consumer, SPA static asset fallback | **A / B** | Verified end-to-end via `edgeZeroVps.test.ts` simulated fetch/Neon HTTP tests; remote `wrangler deploy` not executed locally. |
| `cloud/workers/edgeAuth.ts` | Web Crypto PBKDF2/Scrypt-compatible password verification, HMAC-SHA256 stateless token + authoritative DB session check, `nexus_claim_admin_bootstrap` RPC, DB rate limiter | **A** | Enforces `ADMIN_CLAIM_PASSCODE` fail-closed on HTTPS, `SameSite=None; Secure; Partitioned`, CSRF Origin checks. |
| `cloud/workers/edgeDbClient.ts` | Fetch-only Neon HTTP SQL & Supabase PostgREST adapter, optimistic CAS (`_rev`), bounded transient retries, `sanitizeDbError()` | **A / B** | Zero Node TCP sockets; retries read-only transient `502/503/504`; verified against Neon HTTP simulator. |
| `cloud/workers/edgeTrading.ts` | Native Edge `/api/execution/*`, `/api/risk/*`, `/api/portfolio/*`, `/api/paper-trading/*`, `/api/signals/*`, `/api/backtest`, `/api/alerts/*` | **C / F / D → A** | Upgraded to pass extended Part 9 risk snapshot metrics matching Express `server.ts`. Live route remains **F** (`501`). |
| `cloud/workers/edgeAgentsAndMicrostructure.ts` | Native Edge `/api/agents/analyze`, `/api/agents/analyze/stream`, `/api/ai/decision-gate`, `/api/market/microstructure/*`, `/api/market/cvd-liquidation/*`, `/api/stream/market` | **B / D → A** | Upgraded to use shared `debateEngine.ts` + `geminiRegistry.ts` for parity with Node orchestrator. |
| `functions/api/[[path]].ts` | Cloudflare Pages Functions adapter forwarding to `handleEdgeRequest` | **A** | Thin delegation wrapper preserving parity with Workers `apiGateway.ts`. |
| `wrangler.toml` & `cloud/wrangler.toml.example` | Workers + Assets + Cron + optional KV/Queue bindings | **A** | `LIVE_TRADING_ENABLED = "false"`, `ENABLE_LIVE_EXCHANGE_EXECUTION = "false"`, zero embedded secrets. |

---

## 5. Database Schema, Migrations & CI (`db/`, `.github/`)

| File | Role | Category | Notes & Evidence |
| :--- | :--- | :---: | :--- |
| `db/schema.sql` & `db/migrationsManifest.ts` | Canonical PostgreSQL schema & SHA-256 checksum manifest (`001`–`007`) | **A** | Enforces `schema_migrations.checksum`, `idx_nexus_users_single_active_admin`, covering indexes, PL/pgSQL atomic RPCs. |
| `db/migrations/001` .. `007` & `db/migrations/down/*` | Forward & reversible SQL migrations + `rollback_all.sql` | **A** | Tested statically and via mock `PgPoolLike`; live remote Neon/Supabase execution blocked without live DB secret in sandbox. |
| `.github/workflows/ci.yml` | GitHub Actions CI: `bun audit`, `tsc --noEmit`, `npm test`, `vite build`, artifact & secret leak verification | **D → A** | Adding explicit assertion for `007_atomic_claim_admin_login_lock_and_checksums.sql`. |
| `db/migrations/002_risk_settings_and_daily_pnl.sql`, legacy migration aliases (`LEGACY_MIGRATION_ALIASES`) | Superseded migration IDs mapped cleanly in `migrationsManifest.ts` | **G** | Reconciled automatically during `runMigrations()` without failing legacy environments. |

---

## 6. Test Suites (`*.test.ts`)

| Suite | Focus | Category |
| :--- | :--- | :---: |
| `src/engine/engine.test.ts` + 7 specialized `src/engine/*.test.ts` | Technical, Quant, Backtest, Paper Trading, ETF/Macro, Candlestick, Signals, Alerts, Debate, Gemini Registry | **A** |
| `src/utils/syncCore.test.ts`, `svgPointer.test.ts`, `offlineQueue.test.ts` | Adaptive backoff, SVG pointer coordinate math, offline mutation queue | **A** |
| `server/security.test.ts` & `server/storageIntegrity.test.ts` | Auth, RBAC, password rotation, migration checksums, schema drift, sanitized DB errors | **A** |
| `server/riskAndDailyLoss.test.ts` & `server/productionHardening.test.ts` | UTC daily/weekly loss isolation, extended risk limits, `withUserExecutionLock` concurrency, execution state machine, TLS CA | **A** |
| `cloud/workers/edgeZeroVps.test.ts` | Full Cloudflare Edge Worker E2E with Neon HTTP + Exchange failover fault injection + concurrent claim-admin race | **A** |
