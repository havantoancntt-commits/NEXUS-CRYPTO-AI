# EXCHANGE EXECUTION VALIDATION — NEXUS-CRYPTO-AI

**Validation Verdict:** **PAPER ENGINE, PRE-TRADE RISK & SIGNED TESTNET CONNECTORS IMPLEMENTED & TESTED / LIVE TESTNET KEYS & REAL-MONEY TRADING `BLOCKED_EXTERNAL_ACCESS` & PERMANENTLY `LOCKED`**

---

## 1. Explicit Separation of 4 Execution Modes

NEXUS-CRYPTO-AI separates analytics, simulated execution, exchange testnets, and locked live execution across both backend contracts (`GET /api/execution/status`) and UI (`src/components/GovernanceExecutionPanel.tsx` `[data-testid="execution-mode-distinction"]`):
1. **Phân tích AI & Tín hiệu định lượng**: Signal/debate intelligence only; generates no exchange or simulated orders.
2. **Mô phỏng giao dịch (`PAPER_SIMULATION`)**: Zero-capital internal matching engine with isolated margin, slippage, taker fees, liquidation boundary tracking, and atomic CAS revision (`_rev`) persistence.
3. **Giao dịch Testnet (`BINANCE`, `BYBIT`, `OKX`)**: Server-side signed Testnet / Demo Trading execution connectors (`server/exchangeTestnetConnector.ts` + Edge parity in `cloud/workers/edgeTrading.ts`).
4. **Giao dịch thật (`LIVE_EXECUTION_LOCKED`)**: Permanently locked fail-closed (`LIVE_TRADING_ENABLED=false`, `ENABLE_LIVE_EXCHANGE_EXECUTION=false`, `liveConnectorImplemented=false`, **`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`**).

---

## 2. Exchange Testnet Connectors (`server/exchangeTestnetConnector.ts` & `cloud/workers/edgeTrading.ts`)

| Exchange | Environment Base URL | Auth Header & Signature Algorithm | Unconfigured Status Behavior |
|---|---|---|---|
| **Binance Futures Testnet** | `https://testnet.binancefuture.com` | `X-MBX-APIKEY` + HMAC-SHA256 query signature + server clock sync (`/fapi/v1/time`) | Returns `IMPLEMENTED_NOT_LIVE_VERIFIED` (`HTTP 424`), `exchangeOrderId: null` |
| **Bybit V5 Testnet** | `https://api-testnet.bybit.com` | `X-BAPI-API-KEY` + `X-BAPI-SIGN` HMAC-SHA256 (`timestamp + apiKey + recvWindow + payload`) | Returns `IMPLEMENTED_NOT_LIVE_VERIFIED` (`HTTP 424`), `exchangeOrderId: null` |
| **OKX Demo Trading** | `https://www.okx.com` (`x-simulated-trading: 1`) | `OK-ACCESS-SIGN` Base64(HMAC-SHA256) + `OK-ACCESS-PASSPHRASE` | Returns `IMPLEMENTED_NOT_LIVE_VERIFIED` (`HTTP 424`), `exchangeOrderId: null` |

### Lifecycle, Precision & Safety Rules Verified
- **Endpoints (Node Express & Cloudflare Edge Parity)**:
  - `POST /api/execution/testnet/order`
  - `GET /api/execution/testnet/order/:executionId`
  - `POST /api/execution/testnet/order/:executionId/cancel`
  - `ALL /api/execution/live` & `/api/execution/live/*` -> Strict **`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`**.
- **Strict State Machine (`LiveExecutionStateMachine`)**: `CREATED -> VALIDATED -> AUTHORIZED -> SUBMITTED -> ACKNOWLEDGED -> PARTIALLY_FILLED -> FILLED | CANCELED | REJECTED | FAILED` (`STRICT_EXCHANGE_POLL_REQUIRED` prevents local pseudo-fills).
- **Idempotency & Quantization**: Deduplicates duplicate `Idempotency-Key` submissions and snaps quantity/price strictly to symbol `stepSize`/`tickSize` (`quantizeToStep`) before signing.
- **Credential Safety**: Testnet API keys/secrets/passphrases stay strictly server-side (`process.env` / Worker secrets) and `normalizeExchangeError()` scrubs keys and HMAC signatures from upstream exchange errors.

---

## 3. Unified Pre-Trade Risk Engine (`evaluateExecutionPreview` Parity)

Both Node (`server/exchangeExecutionService.ts`) and Edge (`cloud/workers/edgeTrading.ts`) evaluate identical pre-trade controls before allowing Paper or Testnet orders:
- Kill Switch gate (`killSwitchActive`)
- Real-time market freshness & integrity check (`STALE`/`ERROR` blocked)
- Order parameter & SL/TP orientation validity
- Max Leverage Cap (`maxLeverage`) & Max Open Positions (`maxOpenPositions`)
- Single-Trade Equity Risk (`maxRiskPerTradePct`) & Total / Correlated Exposure Ratio (`maxCorrelatedExposureRatio`)
- Daily Realized/Unrealized Loss (`maxDailyLossPct`), Weekly Drawdown (`maxWeeklyDrawdownPct`), Portfolio Drawdown (`maxPortfolioDrawdownPct`), and Consecutive Loss Cooldown (`maxConsecutiveLosses`)

---

## 4. Verification Evidence & External Gap

- **`server/exchangeTestnet.test.ts` (`3/3 PASS`)**: Verified Binance/Bybit/OKX cryptographic request signatures, `quantizeToStep`, `normalizeExchangeError` redaction, honest `HTTP 424` fail behavior when unprovisioned (`exchangeOrderId: null`), idempotent replay protection, partial-fill to full-fill exchange polling, and Bybit cancellation.
- **`server/riskAndDailyLoss.test.ts` (`5/5 PASS`)** & **`cloud/workers/edgeZeroVps.test.ts` (`9/9 PASS`)**: Verified full pre-trade risk parity, live `501` blocking, and 100-concurrency Edge CAS accounting.
- **Live Origin HTTP Check (`http://localhost:3000`)**:
  - `POST /api/execution/live` returned exact **`HTTP 501`**.
  - `GET /api/execution/status` returned `liveTradingEnabled: false`, `liveExecutionEnabled: false`, `liveReadinessState: "LOCKED"`, and all three Testnet venues marked `configured: false, status: "IMPLEMENTED_NOT_LIVE_VERIFIED"`.
- **External Gap (`BLOCKED_EXTERNAL_ACCESS`)**: Real network order round-trips against `testnet.binancefuture.com`, `api-testnet.bybit.com`, and `www.okx.com` require funded Testnet/Demo API keys unavailable inside this container.
