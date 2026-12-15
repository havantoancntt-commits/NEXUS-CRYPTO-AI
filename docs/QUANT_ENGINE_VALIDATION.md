# QUANT ENGINE VALIDATION — NEXUS-CRYPTO-AI

**Audit Date:** 2026-12-15  
**Validation Verdict:** **PASS (`124/124` engine unit tests + `190/190` workspace tests passing cleanly)**

---

## 1. Zero Look-Ahead & Causality Guarantees

All quantitative indicators (`src/engine/quant.ts`), backtest simulator (`src/engine/backtest.ts`), conformal trend forecasting (`src/engine/marketTrendPrediction.ts`), and signal generator (`src/engine/signals.ts`) satisfy strict temporal causality:
- **Closed-Candle Separation (`splitClosedAndLiveCandle`)**: Signal issuance, indicators, and regime classification operate exclusively on confirmed closed bars (`candles <= lastClosedBar`), tagging partial bars explicitly as `PREVIEW_ONLY`.
- **Execution Causality (`runBacktest`)**: Signals generated on bar `i` execute strictly at `nextBar.open` (`i + 1`) with slippage, bid-ask spread, taker fee, isolated maintenance margin, discrete 8h UTC funding checkpoints, and conservative `CONSERVATIVE_SL_FIRST` collision resolution (`sameBarCollisionCount`).
- **Pre-Condition Validation & Finite Guards (`validateBacktestInputs`, `quant.ts`)**: Enforces finite positive OHLCV bounds, strictly ascending timestamps, valid leverage (`1..125x`), and `1e-18`/`1e-12` variance floors with `Number.isFinite` protections against flat-price/zero-variance NaN propagation.

---

## 2. Statistical Sample Sufficiency & Regime Breakdown

`BacktestResult` (`src/engine/types.ts`, `src/engine/backtest.ts`) and `src/components/BacktestView.tsx` enforce statistical governance:
- **`sampleSufficiency`**:
  - `INSUFFICIENT_SAMPLE` when `totalTrades < 30` (renders explicit amber warning banner + `(n < 30)` badge so small samples are never presented as proven edge).
  - `MODERATE_SAMPLE` when `30 <= totalTrades < 100`.
  - `ROBUST_SAMPLE` when `totalTrades >= 100`.
- **`regimePerformance`**: Partitions every closed trade—including intrabar SL/TP/Liquidation exits via stored `entryRegime` and end-of-history closes—across 4 distinct market regimes:
  1. `Trending Bull`
  2. `Trending Bear`
  3. `Ranging`
  4. `High Volatility`
  Each bucket reports `trades`, `winRatePct`, `netPnlUsd`, and `expectancyR`.

---

## 3. Verified Execution Evidence

- **Engine Quantitative Suites (`124/124 PASS` across 8 engine test modules)**:
  - `src/engine/engine.test.ts` (`88/88`): Verified zero look-ahead causality (`runBacktest` invariant when future bars mutate), zero-variance finite guards (`Test 65`), `^TNX`/5-metric ETF validation (`Test 62`), AI registry & debate flow (`Tests 63–64`), and Vietnamese operational states (`Test 66`).
  - `src/engine/marketTrendPrediction.test.ts` (`5/5`): Verified exact probability conservation (`sum === 100`) and strict conformal quantile ordering (`P05 <= P25 <= P50 <= P75 <= P95`).
  - `earlyAlpha.test.ts` (`3/3`), `smartEarlyWarning.test.ts` (`5/5`), `quantumSignals.test.ts` (`4/4`), `coinDirectory.test.ts` (`4/4`), `chartLiveOverlay.test.ts` (`7/7`), `liveStateSync.test.ts` (`8/8`).
- **Browser Rendering Verification**: Confirmed `[data-testid="backtest-regime-performance"]` rendered live in headless Chromium (`19 < 30 -> INSUFFICIENT SAMPLE`, 4 regime breakdowns, Monte Carlo RoR, walk-forward OOS metrics).
