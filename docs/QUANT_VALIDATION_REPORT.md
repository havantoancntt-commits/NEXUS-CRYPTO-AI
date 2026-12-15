# QUANTITATIVE VALIDATION REPORT — NEXUS-CRYPTO-AI

**Audit Date:** 2026-12-14  
**Scope:** Quantitative indicators (`src/engine/quant.ts`, `advancedQuant.ts`), Backtesting engine (`src/engine/backtest.ts`), Signal Probability & Calibration (`src/engine/signals.ts`, `signalAnalytics.ts`), and Portfolio Risk / VaR (`src/engine/portfolioHedge.ts`).

---

## 1. Zero-Look-Ahead & Statistical Discipline

1. **Non-Overlapping Continuation Sampling (`src/engine/quant.ts`)**:
   - Historical bull/bear continuation probabilities sample non-overlapping 4-bar intervals (`i += 4`), preventing step-1 autocorrelation inflation, accompanied by Wilson 95% confidence intervals (`bullContinuationCi95`, `bearContinuationCi95`) and explicit `INSUFFICIENT_SAMPLE` flagging when `n < 20`.
2. **Expected Value Honesty**:
   - `expectedValueR` remains strictly `null` (`UNVERIFIED_REQUIRES_STRATEGY_OUTCOMES`) rather than substituting hypothetical reward-to-risk formulas until matched closed strategy outcomes exist.
3. **Zero-Variance Finite Math Guards (Fixed in This Cycle)**:
   - On completely flat price windows (zero return variance, `std === 0`, `downStd === 0`), `analyzeQuantMetrics()` enforces `1e-18` variance floors, `1e-12` denominator floors, and `Number.isFinite()` checks so `annualizedVolatilityPct`, `sharpeEstimate`, `sortinoEstimate`, `maxDrawdownWindowPct`, `momentumZScore`, and `meanReversionZScore` remain cleanly `0` with zero `NaN` or `Infinity`.

---

## 2. Backtesting & Calibration Integrity (`src/engine/backtest.ts`)

1. **Intrabar Conservative Execution**:
   - Stop-loss collisions always execute before take-profit within an ambiguous bar (`SL-first`), preventing optimistic fill bias.
   - Deducts realistic round-trip maker/taker fees, slippage (`bps`), and 8-hour UTC perpetual funding carry.
2. **Walk-Forward Out-of-Sample & Monte Carlo Simulation**:
   - Enforces chronological 60/40 In-Sample / Out-of-Sample walk-forward evaluation (`oosCalibration`) and 2,000-iteration bootstrap Monte Carlo drawdown percentiles (`p5`, `p50`, `p95`).
   - Signal engine (`buildDeterministicSignal`) enforces sample-size thresholds (`verifiedBacktestSample >= 30`) before granting top tier `S4` quality grades.

---

## 3. Unit Test Verification

- `src/engine/engine.test.ts` (including new Test 65 on flat zero-variance candle series) + `src/engine/*.test.ts` pass cleanly (`0` failures).
