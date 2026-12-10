# Quantitative Engine Validation Report

## 1. Engine Scope & Runtime Portability

All `55` modules under `src/engine/` are pure TypeScript with **zero Node-only runtime imports** (verified via repository scan). The exact same mathematical pipelines execute across:
- Origin Node.js services (`server/*.ts`)
- Cloudflare Edge Workers (`cloud/workers/apiGateway.ts`)
- Browser Web Workers (`src/utils/quantWorkerClient.ts`)

## 2. Validated Quantitative & Forecasting Modules

| Module | Verified Capabilities | Integrity & Anti-Look-Ahead Controls |
|---|---|---|
| `src/engine/quant.ts` | Wilder RSI, SMA/EMA, MACD, ATR, ADX, Bollinger squeeze, Liquidity/SMC sweeps, composite `trendScore` | Guards against `NaN`/`Infinity` inputs and short series; consumes closed-candle arrays via `splitClosedAndLiveCandle`. |
| `src/engine/advancedQuant.ts` | Rescaled-range Hurst exponent (`hurstExponent`, regime classification), Kalman fair-value filter & Z-score (`kalmanZScore`), Student-t / EWMA tail estimation, Half-Kelly sizing (`halfKellyPct`) | Bounds Kelly fraction safely and degrades cleanly on insufficient bars. |
| `src/engine/priceForecast.ts` & `marketTrendPrediction.ts` | Conformal prediction intervals (95% non-parametric + P25–P75 Student-t cones), 3-way probability allocation (`allocateProbabilities3Way`), walk-forward evaluation (`evaluateTrendPredictionWalkForward`) | Enforces strict quantile ordering (`lower <= median <= upper`), exact integer 3-way sum (`100%`), bias sign coherence, and `INSUFFICIENT_SAMPLE` flagging under short history. |
| `src/engine/quantumSignals.ts` | Spectral cycle detection, conformal intervals, harmonic regime scoring | Refuses to fabricate forecasts below `40` closed candles. |
| `src/engine/backtest.ts` | Causal bar-by-bar strategy simulation | Strictly indexes causal prefix `bars[0..i]`, fills at next-bar open with fees/slippage/spread, enforces conservative `CONSERVATIVE_SL_FIRST` same-bar collision resolution, and embeds explicit `BacktestAssumptions` metadata. |
| `src/engine/paperTrading.ts` | Margin, isolated leverage, fee deduction, MTM PnL, SL/TP/liquidation evaluation | Pending `LIMIT` orders reserve exact margin without premature fee deduction; full-margin fills recalculate tighter isolated liquidation price honestly when maker fees reduce margin; `cancel` preserves equity invariance. |
| `src/engine/earlyAlpha.ts` & `smartEarlyWarning.ts` | Perp/spot basis (`computePerpSpotBasisBps`), robust tick Z-score & CUSUM surge detection, impulse matrix | Cold-start (`< 6` ticks) and sub-3bps microstructure jitter suppression + cooldown hysteresis. |

## 3. Automated Validation Results

- Pure quantitative tests pass across `engine.test.ts`, `earlyAlpha.test.ts`, `smartEarlyWarning.test.ts`, `quantumSignals.test.ts`, `coinDirectory.test.ts`, `chartLiveOverlay.test.ts`, `marketTrendPrediction.test.ts`, `liveStateSync.test.ts`, and `server/riskAndDailyLoss.test.ts` (`165 / 165` total tests passing).
