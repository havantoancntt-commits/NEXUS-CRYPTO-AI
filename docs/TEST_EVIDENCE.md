# TEST EVIDENCE — NEXUS-CRYPTO-AI (Verifiable Sandbox Execution Logs)

All commands below were executed directly inside `/app/applet` after the final code modifications.

---

## 1. Static TypeScript Verification (`lint_applet` / `tsc --noEmit`)
- **Tool / Command**: `lint_applet` (`tsc --noEmit`)
- **Result**: **PASS** (`0` errors across `src/`, `server.ts`, `server/`, `db/`, `cloud/workers/`, `functions/`).

---

## 2. Automated Unit, Integration & Fault-Injection Suite (`npm test`)
- **Command**: `npm test` (16 test files via `tsx --test`)
- **Result**: **183 passed, 0 failed, 0 skipped, 0 cancelled** (`duration_ms: 7701.xx`).
- **Key Verified Modules**:
  - `src/engine/engine.test.ts`: **87/87 PASS** — includes Test 62 (`^TNX` 10× yield scaling `42.5 -> 4.25%`, `-10.0 bps` 1D change, `STALE` `regularMarketTime`, 5-metric ETF separation including explicit `etfNetInflows`, `etfNetOutflows`, and `etfAssetsUnderManagement`), Tests 63–64 (`geminiRegistry.ts` capability slots & 7-round `debateEngine.ts`), and Test 65 (`quant.ts` zero-variance `1e-18`/`1e-12` finite guards).
  - `server/security.test.ts`, `server/productionHardening.test.ts`, & `server/riskAndDailyLoss.test.ts`: **PASS** — includes migration `007` SHA-256 `checksum` drift rejection, `verifySchemaIntegrity()`, `CORS_ALLOW_LOCALHOST` production origin blocking, extended Part 9 pre-trade risk guards (`maxWeeklyDrawdownPct`, `maxLeverage`, `maxOpenPositions`, `maxCorrelatedExposureRatio`, `maxConsecutiveLosses` cooldown), and fail-closed live execution checks (`HTTP 501`).
  - `cloud/workers/edgeZeroVps.test.ts`: **PASS** — includes `sanitizeDbError()` secret redaction, bounded 2-attempt transient read retries (zero write retries), `nexus_consume_rate_limit` 100-concurrency bucket precision, window reset, `nexus_record_login_failure` lockout threshold, `nexus_claim_admin_bootstrap` atomic concurrency/non-enumeration, and Edge risk guard parity.
  - Remaining suites (`earlyAlpha`, `smartEarlyWarning`, `quantumSignals`, `coinDirectory`, `chartLiveOverlay`, `marketTrendPrediction`, `liveStateSync`, `storageIntegrity`, `syncCore`, `svgPointer`, `offlineQueue`): **PASS**.

---

## 3. Dependency Vulnerability & Secret Scans
- **Dependency Audit (`bun audit`)**: `bun audit v1.4.5` — **No vulnerabilities found (checked 664 packages)**.
- **Secret & Unsafe Sink Scan (`grep`)**: Pattern check across `src/`, `server/`, `cloud/` returned **0 unsafe matches** for `dangerouslySetInnerHTML`, `eval(`, `new Function`, hardcoded private keys, or leaked credentials.

---

## 4. Production PWA Build (`compile_applet`)
- **Tool**: `compile_applet` (`vite build` + Workbox PWA)
- **Result**: **Build succeeded — the applet is compiled** (`0` errors).

---

## 5. Live Headless Chromium & API Verification (`http://localhost:3000`)
- **Desktop (`1440x900`) & Mobile (`390x844`)**:
  - `desktopOverflowX: false` (`scrollWidth === innerWidth: 1440`), `mobileOverflowX: false` (`scrollWidth === innerWidth: 390`).
  - Live WebSocket `ONLINE` (`27–70ms · 323–479 cặp`), `SSE: LIVE`, 3P feeds `11/11`, **0 console errors / 0 console warnings**, **0 failed API requests**.
- **Live HTTP Endpoint Spot-Checks**:
  - `GET /api/execution/status`: `200 OK` -> `liveTradingEnabled: false`, `liveExecutionEnabled: false`, `liveConnectorImplemented: false`, `liveReadinessState: "LOCKED"`.
  - `GET /api/health`: `200 OK` -> `{ status: "ok", operationalState: "HEALTHY", geminiConfigured: true, registryModels: ["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-decision-1"] }`.
