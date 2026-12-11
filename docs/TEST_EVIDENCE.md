# TEST EVIDENCE — NEXUS-CRYPTO-AI (Verifiable Sandbox Execution Logs)

All commands below were executed directly inside `/app/applet` after code fixes. No checks used `|| true` to mask test or build failures.

---

## 1. Static TypeScript Verification (`npm run lint`)
- **Command**: `npm run lint` (`tsc --noEmit`)
- **Exit Code**: `0`
- **Result**: `0` errors across frontend (`src/`), Express (`server.ts`, `server/`), migrations (`db/`), and Cloudflare Edge Workers (`cloud/workers/`, `functions/`).

---

## 2. Automated Unit, Integration & Fault-Injection Suite (`npm test`)
- **Command**: `npm test` (16 test files via `tsx --test`)
- **Result**: **168 passed, 0 failed, 0 skipped, 0 cancelled** (`duration_ms ~7.0s`).
- **Key Verified Suites**:
  - `cloud/workers/edgeZeroVps.test.ts`: End-to-end Zero-VPS Cloudflare Worker suite (without `ORIGIN_BACKEND_URL`) verifying:
    - Admin claim (`/api/auth/claim-admin`), Trader registration (`HTTP 201`), PBKDF2/HMAC auth.
    - Persistent Edge lockout (`nexus_rate_limits` -> `HTTP 429`), anti-CSRF (`HTTP 403`), immediate session logout revocation (`HTTP 401`).
    - Portfolio equity + Paper Order `Idempotency-Key` replay deduplication + CAS `_rev` conflict retry fault injection.
    - Execution Preview (`200`), Live Execution lock (`HTTP 501`), Admin Kill Switch (`423`).
    - Multi-exchange failover (`Binance ETIMEDOUT + Bybit 429 -> OKX 200`), all-offline stale trading block (`HTTP 422`).
    - L2 Microstructure, CVD/Liquidation, Backtest (`sampleSufficiency` + 4-regime `regimePerformance`), Calibrated Decision Gate fail-closed, 15-Agent SSE stream (`"phase":"complete"`), Cron pulse, Queue retry on DB outage, `503` on DB down (`/api/health/ready`), and Admin Security Audit logs.
  - `src/engine/engine.test.ts` + 7 frontend/quant suites: Zero look-ahead backtest, conformal ordering, probability conservation, adaptive polling, offline queue safety, SVG pointer bounds, ETag 304 cache safety.
  - `server/security.test.ts`, `server/storageIntegrity.test.ts`, `server/riskAndDailyLoss.test.ts`, `server/productionHardening.test.ts`: RBAC, TLS config, monotonic flush convergence, UTC daily loss, concurrent execution locking.

---

## 3. Production PWA Build (`npm run build`)
- **Command**: `npm run build` (`vite build`)
- **Exit Code**: `0` (`built in 1.25s`, `2805 modules transformed`)
- **Output Summary**:
  - `dist/index.html` (`2.88 kB`), `dist/assets/index-*.js` (`314.22 kB` / `78.90 kB` gzip)
  - `dist/manifest.webmanifest` (`1.40 kB`), `dist/sw.js` + `workbox-*.js` (`67 precache entries`, `3346.67 KiB`)

---

## 4. Live Headless Chromium Verification (`http://localhost:3000`)
- **Desktop (`1440x900`) Overview**: Rendered live BTC (`$46,825.10`), ETH (`$1,452.98`), D3 Candlestick chart, WS `ONLINE` (`177ms`, `193` pairs), SSE `LIVE`, 3P Sources `11/11`; `0` console errors/warnings; `/api/bootstrap`, `/api/stream/market`, `/api/market/*` returned `200 OK` / `304`.
- **Mobile (`390x844`) Overview**: `scrollWidth === 390` (`overflowX: false`), WS `ONLINE` (`59ms`), clean 2x2 KPI grid + bottom sticky mobile bar; `0` console errors.
- **Authenticated Backtest Regime Breakdown**: Registered test account in browser, ran Backtest (`BTCUSDT 1H`), confirmed `[data-testid="backtest-regime-performance"]` rendered `INSUFFICIENT SAMPLE (19 < 30)` and all 4 regime buckets cleanly with `0` console errors.

---

## 5. Security & Secret Hygiene
- **Secret Scan**: `0` leaked keys, tokens, or plain-text PostgreSQL connection strings across source/config templates.
- **Dependency Audit**: `npm audit --omit=dev` exited with `ENOLOCK` due to absent lockfile in workspace (`package.json` includes overrides for `cross-spawn`, `glob`, `minimatch`).
