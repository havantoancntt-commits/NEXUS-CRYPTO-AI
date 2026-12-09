# Quantitative Risk Engine, Daily PnL Guard & Backtest Transparency

## 1. Per-User Risk Limits & UTC Daily PnL Tracking

- Each authenticated account stores configurable risk caps (`server/storage.ts`, `GET/POST /api/risk/settings`):
  - `maxRiskPerTradePct` (`0.1% - 10%`)
  - `maxDailyLossPct` (`0.5% - 50%`)
  - `maxPortfolioDrawdownPct` (`1% - 80%`)
  - `maxTotalExposureRatio` (`0.5x - 20x`)
- `computeUserDailyRiskSnapshot(userId, nowMs)` computes **strict UTC calendar-day net PnL** (today UTC closed realized PnL + active open unrealized PnL), completely excluding yesterday's closed trades from today's daily loss budget, plus exact peak-to-trough `portfolioDrawdownPct` across sequential equity history.
- Concurrent paper orders and execution previews serialize per `userId` via `withUserExecutionLock(userId, fn)` to eliminate balance/exposure race conditions.

## 2. Fail-Closed Exchange Execution Boundary

- `evaluateExecutionPreview` (`server/exchangeExecutionService.ts`) validates:
  1. Global Emergency Kill Switch (`ADMIN`-controlled)
  2. Market Data Quality Gate (blocks `ERROR` feeds)
  3. Live Exchange Fail-Closed Gate (`LIVE_EXECUTION_LOCKED` always denied unless explicit server env flags & keys exist)
  4. Stop-Loss & Take-Profit Bracket Geometry
  5. Portfolio Exposure Ceiling
  6. Daily Loss Circuit Breaker (using UTC daily loss vs effective user/global cap)
  7. Portfolio Drawdown Guard
  8. Single-Trade Equity Risk Guard (honoring custom user `maxRiskPerTradePct`)

## 3. Causal Backtest Assumptions (`src/engine/backtest.ts`, `BacktestView.tsx`)

- Zero-look-ahead causal prefix bars (`bars <= i` only, fills at next-bar open with fees, slippage, and spread).
- Every `BacktestResult` embeds explicit `assumptions` metadata and renders an audit disclosure panel (`data-testid="backtest-assumptions"`) showing fee model, slippage/spread bps, funding assumption, liquidation rule, same-bar collision rule (`CONSERVATIVE_SL_FIRST`), and in-sample limitations.
