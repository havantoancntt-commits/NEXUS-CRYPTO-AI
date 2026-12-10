# Automated Verification & Test Results — NEXUS-CRYPTO-AI

All checks listed below were executed directly against the final workspace state in `/app/applet` without disabling assertions or bypassing failures.

## 1. Automated Unit & Integration Suites (`npm test`)

Command executed:
```bash
npm test
# Runs tsx --test across 15 test suites
```

Observed output summary:
- **Total Tests**: `165`
- **Passed**: `165`
- **Failed**: `0`
- **Cancelled / Skipped**: `0`
- **Duration**: `~10.97s`

### Suite Coverage Breakdown

| Suite | Focus Area | Status |
|---|---|---|
| `src/engine/engine.test.ts` | RSI/EMA/MACD/ATR/ADX, liquidity sweeps, deterministic signals, paper trading MTM, causal backtest & `BacktestAssumptions` | Pass |
| `src/engine/earlyAlpha.test.ts` | Perp/spot basis bps, tape velocity, early alpha ranking | Pass |
| `src/engine/smartEarlyWarning.test.ts` | Robust Z-score/CUSUM surge detection, cold-start & jitter suppression | Pass |
| `src/engine/quantumSignals.test.ts` | Spectral wave cycles, conformal envelope quantile ordering, `<40` bar guard, unset Gemini no-fabrication gate | Pass |
| `src/engine/coinDirectory.test.ts` | Popularity ranking, multiplier stripping (`1000PEPE`), junk filtering | Pass |
| `src/engine/chartLiveOverlay.test.ts` | Monotonic chart overlay ticks and active candle anchoring | Pass |
| `src/engine/marketTrendPrediction.test.ts` | 3-way probability integer sum (`100`), walk-forward accuracy/Brier, conformal cones | Pass |
| `src/engine/liveStateSync.test.ts` | Monotonic WS vs delayed REST snapshot reconciliation | Pass |
| `server/security.test.ts` | `scrypt` hashing, HMAC Bearer/cookie tokens, XSS/prototype stripping, sliding rate limits, RBAC/Admin Claim, Postgres migrations (`001`–`004`) + session pruning, production `SESSION_SECRET` gate | Pass |
| `server/storageIntegrity.test.ts` | Monotonic `storeRevision` flush convergence, exponential retry backoff, reconnect dirty-state resync, SQL `ROLLBACK` + release | Pass |
| `server/riskAndDailyLoss.test.ts` | Strict UTC calendar-day PnL isolation, per-user risk caps, `withUserExecutionLock`, `evaluateSystemHealthState` | Pass |
| `server/productionHardening.test.ts` | Strict PG TLS (`rejectUnauthorized: true`), production `503` durability guard, `STALE` gate, `LiveExecutionStateMachine`, equity invariance, `ExchangeRestResilienceManager`, honest readiness (`LOCKED`/`CONFIGURED`/`PREFLIGHT_READY`), Edge 5-class taxonomy, multi-exchange consensus, Bybit kline failover, explicit `STALE` KV fallback, Neon HTTP DB hydration, `501 LIVE_EXECUTION_NOT_IMPLEMENTED`, `503 ORIGIN_BACKEND_REQUIRED` | Pass |
| `src/utils/syncCore.test.ts` | Proxy 404/HTML vs RBAC 403 detection, `SingleFlightCoalescer`, `BackendCircuitBreaker`, IndexedDB memory fallback, direct WS frame parsing | Pass |
| `src/utils/svgPointer.test.ts` | `TouchEvent` / `MouseEvent` finite coordinate extraction and fallback scaling | Pass |
| `src/utils/offlineQueue.test.ts` | Coalesced settings/alert queue persistence, replay retention, `REFUSED_UNSAFE_OFFLINE` on live/paper/signal actions | Pass |

## 2. Static TypeScript, Security Audit & Production PWA Build

| Verification Check | Command | Observed Result |
|---|---|---|
| **TypeScript Strict Check** | `npm run lint` (`tsc --noEmit`) | **0 errors** (Exit code `0`) |
| **Dependency Security Audit** | `bun audit --audit-level=moderate` | **0 vulnerabilities across 664 packages** (Exit code `0`) |
| **Production Bundle + PWA** | `npm run build` (`vite build`) | Built in **`1.39s`**, Entry JS **`314.22 kB` (`78.89 kB` gzip)**, CSS **`87.55 kB` (`14.24 kB` gzip)**, `0` chunks `> 500 kB`, Workbox precache **`67 entries (3344.26 KiB)`** |

## 3. Sandbox Verification Boundaries (`NOT VERIFIED IN SANDBOX`)

The following external cloud/hardware targets cannot be reached from the offline container and remain unverified live until deployed with credentials:
- Live Cloudflare Pages / Workers `wrangler deploy` against remote `NEXUS_CACHE_KV`, Cron Triggers, and Queues.
- Live network connectivity to a production Neon or Supabase PostgreSQL cluster (`DATABASE_URL` / `NEON_HTTP_SQL_ENDPOINT`).
- Live Gemini AI API calls (`GEMINI_API_KEY`).
- Physical Android Chrome WebAPK home-screen install flow.
