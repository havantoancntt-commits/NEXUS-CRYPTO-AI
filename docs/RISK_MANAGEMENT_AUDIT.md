# RISK MANAGEMENT AUDIT — NEXUS-CRYPTO-AI

## 1. Pre-Trade Execution Guardrails (`evaluateExecutionPreview`)

Every execution preview (`POST /api/execution/preview`), lifecycle submit (`POST /api/execution/submit`), and paper order (`POST /api/paper-trading/order`) must clear 6 deterministic checks across both Express and Cloudflare Edge (`cloud/workers/edgeTrading.ts`):
1. **Global Emergency Kill Switch** (`nexus_global_state` `kill_switch`) — Blocks trading mutations with `HTTP 423` when enabled by an `ADMIN` or `NEXUS_MAINTENANCE_MODE=true`.
2. **Market Data Quality Gate** — Refuses `ERROR`, `STALE`, or `isIntegrityVerified === false` feeds (`HTTP 422 MARKET_DATA_STALE_OR_ERROR`).
3. **Live Exchange Fail-Closed Gate** — `LIVE_TRADING_ENABLED` defaults to `false`; `/api/execution/live*` returns `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`.
4. **Stop-Loss & Take-Profit Geometry** — Enforces directional bracket ordering (`LONG: SL < Entry < TP2`; `SHORT: TP2 < Entry < SL`).
5. **Portfolio Exposure Ceiling** — Clamped by `Math.min(globalMaxExposureRatio, userMaxTotalExposureRatio)`.
6. **UTC Daily Loss Circuit Breaker, Drawdown Guard & Single-Trade Equity Risk Guard** — Computed per UTC calendar day (`computeUserDailyRiskSnapshot` / `computeEdgeDailyRiskSnapshot`).

---

## 2. Critical Cross-Ledger Bug Fixed in Round 2

- **Finding**: Both `server/storage.ts` and `cloud/workers/edgeTrading.ts` compared Paper Account equity (`$10,000`) against `Math.max(initialBal, ws.accountEquityUsd)` (`$25,000` portfolio ledger equity), causing false `60%` drawdown rejections on healthy paper accounts.
- **Fix**: Anchored paper `peakEquity` strictly to `paper.initialBalanceUsd` and realized sequential paper trade curve in both Node and Edge runtimes.

---

## 3. Atomicity, Idempotency & Concurrency Control

- **Idempotency-Key**: Both `/api/portfolio` and `/api/paper-trading/order` persist scoped idempotency responses (`_idempotency`) inside atomic mutations so retries/double-taps never duplicate positions or deduct margin twice (proven under CAS conflict fault injection in `cloud/workers/edgeZeroVps.test.ts`).
- **Paper Liquidation & Margin Accounting**: Recalculates isolated liquidation thresholds post-fee and serializes close/cancel refunds so concurrent closes cannot refund margin twice (`server/productionHardening.test.ts`).
