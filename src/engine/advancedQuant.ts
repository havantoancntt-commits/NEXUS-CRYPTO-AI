import { AdvancedQuantMetrics, OHLCV, Timeframe } from './types';

const PERIODS_PER_YEAR: Record<Timeframe, number> = {
  '1m': 525600,
  '5m': 105120,
  '15m': 35040,
  '30m': 17520,
  '1h': 8760,
  '4h': 2190,
  '1d': 365,
  '1w': 52,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

/**
 * Rescaled Range (R/S) Hurst Exponent estimator on log-returns.
 * H > 0.55 => persistent trending memory
 * 0.45 <= H <= 0.55 => random walk / high noise
 * H < 0.45 => anti-persistent mean-reverting
 */
export function calcHurstExponent(closes: number[]): {
  hurstExponent: number;
  hurstRegime: AdvancedQuantMetrics['hurstRegime'];
} {
  const valid = closes.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length < 32) {
    return { hurstExponent: 0.5, hurstRegime: 'RANDOM_WALK' };
  }

  const returns: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    returns.push(Math.log(valid[i] / valid[i - 1]));
  }

  const maxLag = Math.min(returns.length, Math.max(16, Math.floor(returns.length / 2)));
  const candidateLags = [8, 12, 16, 24, 32, 48, 64, 96].filter((l) => l <= maxLag && l >= 8);
  if (candidateLags.length < 2) {
    return { hurstExponent: 0.5, hurstRegime: 'RANDOM_WALK' };
  }

  const logLags: number[] = [];
  const logRS: number[] = [];

  for (const lag of candidateLags) {
    const chunks = Math.floor(returns.length / lag);
    if (chunks < 1) continue;
    const rsList: number[] = [];

    for (let c = 0; c < chunks; c++) {
      const slice = returns.slice(c * lag, (c + 1) * lag);
      const m = mean(slice);
      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let sqSum = 0;

      for (const r of slice) {
        const diff = r - m;
        cum += diff;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        sqSum += diff * diff;
      }

      const range = maxCum - minCum;
      const std = Math.sqrt(sqSum / slice.length);
      if (std > 1e-12 && range > 0) {
        rsList.push(range / std);
      }
    }

    if (rsList.length > 0) {
      logLags.push(Math.log(lag));
      logRS.push(Math.log(mean(rsList)));
    }
  }

  if (logLags.length < 2) {
    return { hurstExponent: 0.5, hurstRegime: 'RANDOM_WALK' };
  }

  const mx = mean(logLags);
  const my = mean(logRS);
  let num = 0;
  let den = 0;
  for (let i = 0; i < logLags.length; i++) {
    const dx = logLags[i] - mx;
    num += dx * (logRS[i] - my);
    den += dx * dx;
  }

  const rawH = den > 1e-12 ? num / den : 0.5;
  const hurstExponent = Number(clamp(rawH, 0.15, 0.9).toFixed(3));
  const hurstRegime: AdvancedQuantMetrics['hurstRegime'] =
    hurstExponent > 0.55
      ? 'TRENDING_PERSISTENT'
      : hurstExponent < 0.45
      ? 'MEAN_REVERTING'
      : 'RANDOM_WALK';

  return { hurstExponent, hurstRegime };
}

/**
 * 1D Adaptive Kalman Filter estimating latent fair equilibrium price and normalized innovation Z-score.
 */
export function calcKalmanFairValue(closes: number[]): {
  kalmanFairValue: number;
  kalmanZScore: number;
  kalmanSlopePct: number;
} {
  const valid = closes.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) {
    return { kalmanFairValue: 0, kalmanZScore: 0, kalmanSlopePct: 0 };
  }
  if (valid.length < 5) {
    const last = valid[valid.length - 1];
    return { kalmanFairValue: last, kalmanZScore: 0, kalmanSlopePct: 0 };
  }

  const returns: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    returns.push((valid[i] - valid[i - 1]) / valid[i - 1]);
  }
  const retVar = Math.max(
    1e-7,
    returns.reduce((a, b) => a + b * b, 0) / Math.max(1, returns.length)
  );

  // Process noise Q and measurement noise R scaled to current asset price variance
  const basePrice = valid[0];
  let x = basePrice;
  let prevX = basePrice;
  const R = Math.pow(basePrice * Math.sqrt(retVar), 2) * 1.4;
  const Q = R * 0.12;
  let P = R;
  let lastInnovationStd = Math.sqrt(R + P);

  for (let i = 1; i < valid.length; i++) {
    prevX = x;
    // Predict
    const xPred = x;
    const PPred = P + Q;
    // Innovation scale scaled proportionally as price evolves
    const adaptiveR = Math.max(1e-12, Math.pow(xPred * Math.sqrt(retVar), 2) * 1.4);
    const S = PPred + adaptiveR;
    lastInnovationStd = Math.sqrt(S);
    const K = PPred / S;
    x = xPred + K * (valid[i] - xPred);
    P = (1 - K) * PPred;
  }

  const spot = valid[valid.length - 1];
  const kalmanZScore =
    lastInnovationStd > 1e-12 ? clamp((spot - x) / lastInnovationStd, -6, 6) : 0;
  const kalmanSlopePct = prevX > 0 ? ((x - prevX) / prevX) * 100 : 0;

  return {
    kalmanFairValue: Number(x.toPrecision(6)),
    kalmanZScore: Number(kalmanZScore.toFixed(2)),
    kalmanSlopePct: Number(kalmanSlopePct.toFixed(3)),
  };
}

/**
 * Computes normalized Shannon Entropy of discretized returns and Kaufman Efficiency Ratio (KER),
 * combining them into a 0..100 Signal Clarity Score.
 */
export function calcShannonEntropyAndEfficiency(closes: number[]): {
  shannonEntropy: number;
  kaufmanEfficiency: number;
  signalClarityScore: number;
} {
  const valid = closes.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length < 16) {
    return { shannonEntropy: 0.75, kaufmanEfficiency: 0.25, signalClarityScore: 35 };
  }

  const window = valid.slice(-48);
  const returns: number[] = [];
  for (let i = 1; i < window.length; i++) {
    returns.push(Math.log(window[i] / window[i - 1]));
  }

  const retMean = mean(returns);
  const retStd = Math.sqrt(
    returns.reduce((acc, r) => acc + Math.pow(r - retMean, 2), 0) / Math.max(1, returns.length - 1)
  );

  // 7 standardized sigma buckets for Shannon entropy
  const bins = new Array<number>(7).fill(0);
  if (retStd > 1e-12) {
    for (const r of returns) {
      const z = (r - retMean) / retStd;
      if (z < -1.5) bins[0]++;
      else if (z < -0.75) bins[1]++;
      else if (z < -0.25) bins[2]++;
      else if (z <= 0.25) bins[3]++;
      else if (z <= 0.75) bins[4]++;
      else if (z <= 1.5) bins[5]++;
      else bins[6]++;
    }
  } else {
    bins[3] = returns.length;
  }

  let entropy = 0;
  const total = returns.length;
  for (const count of bins) {
    if (count > 0) {
      const p = count / total;
      entropy -= p * Math.log2(p);
    }
  }
  const normalizedEntropy = clamp(entropy / Math.log2(7), 0, 1);

  // Kaufman Efficiency Ratio over recent 20 bars
  const kerSlice = window.slice(-21);
  let pathLength = 0;
  for (let i = 1; i < kerSlice.length; i++) {
    pathLength += Math.abs(kerSlice[i] - kerSlice[i - 1]);
  }
  const netMove = Math.abs(kerSlice[kerSlice.length - 1] - kerSlice[0]);
  const ker = pathLength > 1e-12 ? clamp(netMove / pathLength, 0, 1) : 0;

  const clarity = clamp((1 - normalizedEntropy) * 55 + ker * 65, 5, 98);

  return {
    shannonEntropy: Number(normalizedEntropy.toFixed(3)),
    kaufmanEfficiency: Number(ker.toFixed(3)),
    signalClarityScore: Math.round(clarity),
  };
}

/**
 * Computes Garman-Klass range-based annualized volatility plus non-parametric 95% VaR & Expected Shortfall (CVaR).
 */
export function calcGarmanKlassAndTailRisk(
  candles: OHLCV[],
  timeframe: Timeframe
): {
  garmanKlassVolPct: number;
  var95Pct: number;
  cvar95Pct: number;
} {
  if (candles.length < 10) {
    return { garmanKlassVolPct: 0, var95Pct: 0, cvar95Pct: 0 };
  }

  const annFactor = PERIODS_PER_YEAR[timeframe] || 8760;
  const ln2m1 = 2 * Math.LN2 - 1;
  let gkSum = 0;
  let gkCount = 0;

  for (const c of candles.slice(-60)) {
    if (c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0) {
      const hl = Math.log(c.high / c.low);
      const co = Math.log(c.close / c.open);
      const gk = 0.5 * hl * hl - ln2m1 * co * co;
      gkSum += Math.max(0, gk);
      gkCount++;
    }
  }

  const gkVar = gkCount > 0 ? gkSum / gkCount : 0;
  const garmanKlassVolPct = Math.sqrt(gkVar * annFactor) * 100;

  const pctReturns: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i - 1].close > 0) {
      pctReturns.push(((candles[i].close - candles[i - 1].close) / candles[i - 1].close) * 100);
    }
  }

  if (pctReturns.length < 10) {
    return {
      garmanKlassVolPct: Number(garmanKlassVolPct.toFixed(1)),
      var95Pct: 0,
      cvar95Pct: 0,
    };
  }

  const sorted = [...pctReturns].sort((a, b) => a - b); // ascending (worst losses first)
  const tailIdx = Math.max(0, Math.floor(sorted.length * 0.05));
  const var95Loss = Math.max(0, -sorted[tailIdx]);
  const tailSlice = sorted.slice(0, Math.max(1, tailIdx + 1));
  const cvar95Loss = Math.max(var95Loss, -mean(tailSlice));

  return {
    garmanKlassVolPct: Number(garmanKlassVolPct.toFixed(1)),
    var95Pct: Number(var95Loss.toFixed(2)),
    cvar95Pct: Number(cvar95Loss.toFixed(2)),
  };
}

/**
 * Estimates VWAP Z-Score and Cumulative Volume Delta (CVD) flow pressure from OHLCV microstructure.
 */
export function calcMicrostructureFlow(
  candles: OHLCV[],
  vwap: number
): {
  vwapZScore: number;
  cvdFlowBias: number;
} {
  if (candles.length < 5) {
    return { vwapZScore: 0, cvdFlowBias: 0 };
  }

  const recent = candles.slice(-36);
  const diffs = recent.map((c) => c.close - vwap);
  const diffStd = Math.sqrt(
    diffs.reduce((acc, d) => acc + d * d, 0) / Math.max(1, diffs.length)
  );
  const lastClose = recent[recent.length - 1].close;
  const vwapZScore = diffStd > 1e-12 ? clamp((lastClose - vwap) / diffStd, -5, 5) : 0;

  let signedVol = 0;
  let totalVol = 0;
  for (const c of recent.slice(-20)) {
    const range = Math.max(c.high - c.low, 1e-12);
    const closeLoc = ((c.close - c.low) - (c.high - c.close)) / range; // -1..+1
    signedVol += closeLoc * c.volume;
    totalVol += c.volume;
  }

  const cvdFlowBias = totalVol > 0 ? clamp((signedVol / totalVol) * 100, -100, 100) : 0;

  return {
    vwapZScore: Number(vwapZScore.toFixed(2)),
    cvdFlowBias: Math.round(cvdFlowBias),
  };
}

/**
 * Cross-asset Pearson Correlation, CAPM Beta, and Window Idiosyncratic Alpha vs BTCUSDT.
 */
export function calcBtcBetaCorrelationAlpha(
  assetCandles: OHLCV[],
  btcCandles?: OHLCV[]
): {
  btcCorrelation: number | null;
  btcBeta: number | null;
  idiosyncraticAlphaPct: number | null;
} {
  if (!btcCandles || btcCandles.length < 20 || assetCandles.length < 20) {
    return { btcCorrelation: null, btcBeta: null, idiosyncraticAlphaPct: null };
  }

  const btcMap = new Map<number, number>();
  for (const c of btcCandles) {
    btcMap.set(c.time, c.close);
  }

  const assetRet: number[] = [];
  const btcRet: number[] = [];

  for (let i = 1; i < assetCandles.length; i++) {
    const tPrev = assetCandles[i - 1].time;
    const tCurr = assetCandles[i].time;
    const btcPrev = btcMap.get(tPrev);
    const btcCurr = btcMap.get(tCurr);
    if (
      btcPrev &&
      btcCurr &&
      btcPrev > 0 &&
      assetCandles[i - 1].close > 0
    ) {
      assetRet.push((assetCandles[i].close - assetCandles[i - 1].close) / assetCandles[i - 1].close);
      btcRet.push((btcCurr - btcPrev) / btcPrev);
    }
  }

  if (assetRet.length < 15) {
    return { btcCorrelation: null, btcBeta: null, idiosyncraticAlphaPct: null };
  }

  const ma = mean(assetRet);
  const mb = mean(btcRet);
  let cov = 0;
  let varA = 0;
  let varB = 0;

  for (let i = 0; i < assetRet.length; i++) {
    const da = assetRet[i] - ma;
    const db = btcRet[i] - mb;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const denomCorr = Math.sqrt(varA * varB);
  const corr = denomCorr > 1e-12 ? clamp(cov / denomCorr, -1, 1) : 0;
  const beta = varB > 1e-12 ? clamp(cov / varB, -3, 5) : 1;

  // Cumulative window alpha = (asset mean - beta * btc mean) * bars * 100%
  const alphaPct = (ma - beta * mb) * assetRet.length * 100;

  return {
    btcCorrelation: Number(corr.toFixed(2)),
    btcBeta: Number(beta.toFixed(2)),
    idiosyncraticAlphaPct: Number(alphaPct.toFixed(2)),
  };
}

/**
 * Half-Kelly optimal risk per trade %, adjusted downward when Signal Clarity is low or tail risk (CVaR) is elevated.
 */
export function calcHalfKellyAllocationPct(params: {
  winProbPct: number;
  rewardToRisk: number;
  signalClarityScore: number;
  cvar95Pct: number;
  hurstRegime: AdvancedQuantMetrics['hurstRegime'];
}): number {
  const p = clamp(params.winProbPct / 100, 0.2, 0.85);
  const q = 1 - p;
  const b = Math.max(0.8, params.rewardToRisk);

  const fullKelly = p - q / b;
  if (fullKelly <= 0) return 0.25;

  const clarityMult = clamp(0.4 + (params.signalClarityScore / 100) * 0.7, 0.35, 1.1);
  const hurstMult = params.hurstRegime === 'RANDOM_WALK' ? 0.65 : 1.0;
  const tailPenalty = params.cvar95Pct > 4.5 ? 0.6 : params.cvar95Pct > 2.8 ? 0.8 : 1.0;

  // Half-Kelly in % of equity, bounded cleanly [0.25%, 6.0%]
  const halfKellyPct = fullKelly * 0.5 * 100 * clarityMult * hurstMult * tailPenalty;
  return Number(clamp(halfKellyPct, 0.25, 6.0).toFixed(2));
}

export function analyzeAdvancedQuant(params: {
  candles: OHLCV[];
  timeframe: Timeframe;
  vwap: number;
  bestContinuationProbPct: number;
  btcCandles?: OHLCV[];
}): AdvancedQuantMetrics {
  const { candles, timeframe, vwap, bestContinuationProbPct, btcCandles } = params;
  const closes = candles.map((c) => c.close);

  const { hurstExponent, hurstRegime } = calcHurstExponent(closes);
  const { kalmanFairValue, kalmanZScore, kalmanSlopePct } = calcKalmanFairValue(closes);
  const { shannonEntropy, kaufmanEfficiency, signalClarityScore } =
    calcShannonEntropyAndEfficiency(closes);
  const { garmanKlassVolPct, var95Pct, cvar95Pct } = calcGarmanKlassAndTailRisk(
    candles,
    timeframe
  );
  const { vwapZScore, cvdFlowBias } = calcMicrostructureFlow(candles, vwap);
  const { btcCorrelation, btcBeta, idiosyncraticAlphaPct } = calcBtcBetaCorrelationAlpha(
    candles,
    btcCandles
  );
  const halfKellyPct = calcHalfKellyAllocationPct({
    winProbPct: bestContinuationProbPct,
    rewardToRisk: 2.0,
    signalClarityScore,
    cvar95Pct,
    hurstRegime,
  });

  return {
    hurstExponent,
    hurstRegime,
    kalmanFairValue,
    kalmanZScore,
    kalmanSlopePct,
    shannonEntropy,
    kaufmanEfficiency,
    signalClarityScore,
    garmanKlassVolPct,
    var95Pct,
    cvar95Pct,
    vwapZScore,
    cvdFlowBias,
    halfKellyPct,
    btcCorrelation,
    btcBeta,
    idiosyncraticAlphaPct,
  };
}
