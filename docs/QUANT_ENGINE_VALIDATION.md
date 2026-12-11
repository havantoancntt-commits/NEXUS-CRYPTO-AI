# QUANT ENGINE VALIDATION — NEXUS-CRYPTO-AI

## 1. Zero Look-Ahead & Causality Guarantees

All quantitative indicators (`src/engine/quant.ts`), backtest simulator (`src/engine/backtest.ts`), conformal trend forecasting (`src/engine/marketTrendPrediction.ts`), and signal generator (`src/engine/signals.ts`) satisfy strict temporal causality:
- **Closed-Candle Separation (`splitClosedAndLiveCandle`)**: Signal issuance, indicators, and regime classification operate exclusively on confirmed closed bars (`candles <= lastClosedBar`), tagging partial bars explicitly as `PREVIEW_ONLY`.
- **Execution Causality (`runBacktest`)**: Signals generated on bar `i` execute strictly at `nextBar.open` (`i + 1`) with slippage, bid-ask spread, taker fee, isolated maintenance margin, discrete 8h UTC funding checkpoints, and conservative `CONSERVATIVE_SL_FIRST` collision resolution (`sameBarCollisionCount`).
- **Pre-Condition Validation (`validateBacktestInputs`)**: Enforces finite positive OHLCV bounds, strictly ascending timestamps, valid leverage (`1..125x`), and finite risk parameters before simulation.

---

## 2. Statistical Sample Sufficiency & Regime Breakdown

Round 2 added explicit statistical governance to `BacktestResult` (`src/engine/types.ts`, `src/engine/backtest.ts`) and rendered it inside `src/components/BacktestView.tsx`:
- **`sampleSufficiency`**:
  - `INSUFFICIENT_SAMPLE` when `totalTrades < 30` (UI renders amber warning banner + exact `(n < 30)` badge so users never confuse small-sample luck with statistical edge).
  - `MODERATE_SAMPLE` when `30 <= totalTrades < 100`.
  - `ROBUST_SAMPLE` when `totalTrades >= 100`.
- **`regimePerformance`**: Partitions every closed trade—including intrabar SL/TP/Liquidation exits via stored `entryRegime` and end-of-history closes—across 4 distinct regimes:
  1. `Trending Bull`
  2. `Trending Bear`
  3. `Ranging`
  4. `High Volatility`
  Each bucket reports `trades`, `winRatePct`, `netPnlUsd`, and `expectancyR`.

---

## 3. Verified Execution Evidence

- **Unit & Invariant Tests (`src/engine/engine.test.ts` + 6 quant test modules)**:
  - Verified zero look-ahead causality (`runBacktest` invariant when future bars are mutated).
  - Verified exact probability conservation (`sum === 100`) and strict quantile ordering (`P05 <= P25 <= P50 <= P75 <= P95`).
  - Verified `sampleSufficiency` and 4-regime `regimePerformance` completeness.
- **Browser Rendering Verification**: Confirmed `[data-testid="backtest-regime-performance"]` rendered live in headless Chromium (`19 < 30 -> INSUFFICIENT SAMPLE`, 4 regime breakdowns, Monte Carlo RoR `3.01%`, walk-forward OOS delta `+1.1%`).
