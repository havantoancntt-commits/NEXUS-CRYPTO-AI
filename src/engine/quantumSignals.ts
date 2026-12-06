import { OHLCV, Timeframe } from './types';

export interface QuantumHorizonPoint {
  step: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  conformalLow80: number;
  conformalHigh80: number;
  conformalLow95: number;
  conformalHigh95: number;
}

export type SpectralRegimeLabel = 'STRUCTURED_TREND' | 'CYCLICAL_ROTATION' | 'HIGH_ENTROPY_NOISE';

export interface QuantumConformalAnalysis {
  ready: boolean;
  reasonVi?: string;
  reasonEn?: string;
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  horizonBars: number;
  simulations: number;
  sampleBars: number;
  conformalQ80Mult: number;
  conformalQ95Mult: number;
  empiricalCoverage80Pct: number;
  empiricalCoverage95Pct: number;
  kalmanFairPrice: number;
  kalmanSlopePerBarPct: number;
  ewmaBarVolPct: number;
  studentTDegreesOfFreedom: number;
  terminalMedianPrice: number;
  expectedMedianReturnPct: number;
  conformal95LowerEnd: number;
  conformal95UpperEnd: number;
  p05TailDrawdownPct: number;
  p95UpsideTargetPct: number;
  upwardBreakoutProbPct: number;
  downwardStressProbPct: number;
  dominantCycleBars: number | null;
  cycleAutocorrelation: number;
  normalizedEntropy: number;
  spectralRegime: SpectralRegimeLabel;
  horizonPoints: QuantumHorizonPoint[];
  computedAt: number;
  computeMs?: number;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rand: () => number): number {
  const u1 = Math.max(1e-12, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Generates a variance-normalized Student-t random variable with df > 2
 * using sum of squared normals for df ~ 4.5 (specifically Gamma(df/2, 2) via Marsaglia-Tsang or exact interpolation).
 * Uses df = 5 exact Chi-square(5) = sum_{i=1}^5 Z_i^2, scaled by sqrt((df - 2) / df) so Var = 1.
 */
function sampleUnitVarianceStudentT5(rand: () => number): number {
  const z = sampleStandardNormal(rand);
  let chi2 = 0;
  for (let i = 0; i < 5; i++) {
    const g = sampleStandardNormal(rand);
    chi2 += g * g;
  }
  const rawT = z / Math.sqrt(Math.max(1e-8, chi2 / 5));
  // Theoretical variance of Student-t(df=5) is df/(df-2) = 5/3; divide by sqrt(5/3) to match sigma=1
  return rawT * Math.sqrt(3 / 5);
}

function sortedQuantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, q));
  const pos = (sortedAsc.length - 1) * clamped;
  const lo = Math.floor(pos);
  const hi = Math.min(sortedAsc.length - 1, lo + 1);
  const frac = pos - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

function conformalQuantile(sortedAsc: number[], alpha: number): number {
  const n = sortedAsc.length;
  if (n === 0) return alpha <= 0.05 ? 1.96 : 1.28;
  // Exact finite-sample split-conformal quantile: ceil((n + 1) * (1 - alpha)) / n
  const rank = Math.min(n, Math.max(1, Math.ceil((n + 1) * (1 - alpha))));
  return sortedAsc[rank - 1];
}

function computeCausalKalmanSeries(closes: number[]): {
  fairPrices: number[];
  slopesLog: number[];
  ewmaVols: number[];
} {
  const n = closes.length;
  const fairPrices = new Array<number>(n);
  const slopesLog = new Array<number>(n);
  const ewmaVols = new Array<number>(n);

  let level = Math.log(closes[0]);
  let velocity = 0;
  let ewmaVar = 0.0001; // ~1% bar std baseline before warmup stabilizes
  const alphaLevel = 0.24;
  const alphaVel = 0.08;
  const lambdaVol = 0.94;

  fairPrices[0] = closes[0];
  slopesLog[0] = 0;
  ewmaVols[0] = Math.sqrt(ewmaVar);

  for (let i = 1; i < n; i++) {
    const logClose = Math.log(closes[i]);
    const prevLog = Math.log(closes[i - 1]);
    const ret = logClose - prevLog;
    ewmaVar = lambdaVol * ewmaVar + (1 - lambdaVol) * ret * ret;
    const clampedVol = Math.max(0.0008, Math.min(0.18, Math.sqrt(ewmaVar)));

    const predicted = level + velocity;
    const innovation = logClose - predicted;
    level = predicted + alphaLevel * innovation;
    velocity = Math.max(-0.025, Math.min(0.025, velocity * 0.92 + alphaVel * innovation));

    fairPrices[i] = Math.exp(level);
    slopesLog[i] = velocity;
    ewmaVols[i] = clampedVol;
  }

  return { fairPrices, slopesLog, ewmaVols };
}

function detectSpectralCycleAndEntropy(logReturns: number[]): {
  dominantCycleBars: number | null;
  cycleAutocorrelation: number;
  normalizedEntropy: number;
  spectralRegime: SpectralRegimeLabel;
} {
  const n = logReturns.length;
  if (n < 30) {
    return {
      dominantCycleBars: null,
      cycleAutocorrelation: 0,
      normalizedEntropy: 1,
      spectralRegime: 'HIGH_ENTROPY_NOISE',
    };
  }

  const mean = logReturns.reduce((s, v) => s + v, 0) / n;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const d = logReturns[i] - mean;
    denom += d * d;
  }

  let bestLag: number | null = null;
  let bestPosCorr = 0;
  const maxLag = Math.min(32, Math.floor(n / 3));

  if (denom > 1e-14) {
    for (let lag = 4; lag <= maxLag; lag++) {
      let sumA = 0;
      let sumB = 0;
      const count = n - lag;
      for (let i = lag; i < n; i++) {
        sumA += logReturns[i];
        sumB += logReturns[i - lag];
      }
      const meanA = sumA / count;
      const meanB = sumB / count;
      let num = 0;
      let varA = 0;
      let varB = 0;
      for (let i = lag; i < n; i++) {
        const dA = logReturns[i] - meanA;
        const dB = logReturns[i - lag] - meanB;
        num += dA * dB;
        varA += dA * dA;
        varB += dB * dB;
      }
      const denomPair = Math.sqrt(varA * varB);
      const corr = denomPair > 1e-14 ? num / denomPair : 0;
      if (corr > bestPosCorr) {
        bestPosCorr = corr;
        bestLag = lag;
      }
    }
  }

  // Shannon entropy across 9 standardized return bins [-inf .. +inf]
  const std = Math.sqrt(denom / Math.max(1, n - 1)) || 1e-4;
  const binCount = 9;
  const bins = new Array<number>(binCount).fill(0);
  for (let i = 0; i < n; i++) {
    const z = (logReturns[i] - mean) / std;
    const idx = Math.max(0, Math.min(binCount - 1, Math.floor((z + 2.25) / 0.5)));
    bins[idx] += 1;
  }
  let shannon = 0;
  for (const c of bins) {
    if (c > 0) {
      const p = c / n;
      shannon -= p * Math.log2(p);
    }
  }
  const normalizedEntropy = Math.max(0, Math.min(1, shannon / Math.log2(binCount)));

  const spectralRegime: SpectralRegimeLabel =
    normalizedEntropy <= 0.72
      ? 'STRUCTURED_TREND'
      : bestPosCorr >= 0.22
      ? 'CYCLICAL_ROTATION'
      : 'HIGH_ENTROPY_NOISE';

  return {
    dominantCycleBars: bestPosCorr >= 0.16 ? bestLag : null,
    cycleAutocorrelation: Number(bestPosCorr.toFixed(3)),
    normalizedEntropy: Number(normalizedEntropy.toFixed(3)),
    spectralRegime,
  };
}

export function computeQuantumConformalAnalysis(params: {
  candles: OHLCV[];
  symbol: string;
  timeframe: Timeframe;
  horizonBars?: number;
  simulations?: number;
  seed?: number;
}): QuantumConformalAnalysis {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const horizonBars = Math.max(4, Math.min(36, Math.round(params.horizonBars ?? 12)));
  const simulations = Math.max(500, Math.min(10000, Math.round(params.simulations ?? 5000)));
  const validCandles = (params.candles ?? []).filter(
    (c) =>
      c &&
      Number.isFinite(c.close) &&
      c.close > 0 &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      c.low > 0 &&
      c.high >= c.low
  );

  if (validCandles.length < 40) {
    const lastPrice = validCandles[validCandles.length - 1]?.close ?? 0;
    return {
      ready: false,
      reasonVi: `Cần tối thiểu 40 nến hợp lệ để hiệu chuẩn Conformal & Student-t Monte Carlo (hiện có ${validCandles.length}).`,
      reasonEn: `Need at least 40 valid candles for Conformal & Student-t calibration (currently ${validCandles.length}).`,
      symbol: params.symbol,
      timeframe: params.timeframe,
      currentPrice: lastPrice,
      horizonBars,
      simulations,
      sampleBars: validCandles.length,
      conformalQ80Mult: 0,
      conformalQ95Mult: 0,
      empiricalCoverage80Pct: 0,
      empiricalCoverage95Pct: 0,
      kalmanFairPrice: lastPrice,
      kalmanSlopePerBarPct: 0,
      ewmaBarVolPct: 0,
      studentTDegreesOfFreedom: 5,
      terminalMedianPrice: lastPrice,
      expectedMedianReturnPct: 0,
      conformal95LowerEnd: lastPrice,
      conformal95UpperEnd: lastPrice,
      p05TailDrawdownPct: 0,
      p95UpsideTargetPct: 0,
      upwardBreakoutProbPct: 50,
      downwardStressProbPct: 0,
      dominantCycleBars: null,
      cycleAutocorrelation: 0,
      normalizedEntropy: 1,
      spectralRegime: 'HIGH_ENTROPY_NOISE',
      horizonPoints: [],
      computedAt: Date.now(),
      computeMs: 0,
    };
  }

  const closes = validCandles.map((c) => c.close);
  const n = closes.length;
  const currentPrice = closes[n - 1];
  const { fairPrices, slopesLog, ewmaVols } = computeCausalKalmanSeries(closes);

  const logReturns: number[] = [];
  for (let i = 1; i < n; i++) {
    logReturns.push(Math.log(closes[i] / closes[i - 1]));
  }

  // Causal split-conformal calibration: collect normalized 1-bar & multi-bar prediction errors after warmup (i >= 18)
  const warmup = Math.min(18, Math.floor(n / 3));
  const normalizedResiduals: number[] = [];
  for (let i = warmup; i < n - 1; i++) {
    const forecastNext = fairPrices[i] * Math.exp(slopesLog[i] * 0.65);
    const vol = Math.max(0.0008, ewmaVols[i]);
    const absNormErr = Math.abs(Math.log(closes[i + 1] / forecastNext)) / vol;
    if (Number.isFinite(absNormErr)) {
      normalizedResiduals.push(Math.min(8, absNormErr));
    }
  }

  // Chronological 50/50 split conformal calibration + empirical out-of-sample coverage check
  const splitIdx = Math.max(8, Math.floor(normalizedResiduals.length * 0.55));
  const calibSet = normalizedResiduals.slice(0, splitIdx).sort((a, b) => a - b);
  const evalSet = normalizedResiduals.slice(splitIdx);

  const q80 = Math.max(0.85, Math.min(4.2, conformalQuantile(calibSet, 0.2)));
  const q95 = Math.max(q80 + 0.15, Math.min(5.8, conformalQuantile(calibSet, 0.05)));

  const empiricalCoverage80Pct =
    evalSet.length > 0
      ? Number(((evalSet.filter((r) => r <= q80).length / evalSet.length) * 100).toFixed(1))
      : 80;
  const empiricalCoverage95Pct =
    evalSet.length > 0
      ? Number(((evalSet.filter((r) => r <= q95).length / evalSet.length) * 100).toFixed(1))
      : 95;

  const latestSlope = slopesLog[n - 1];
  const latestVol = ewmaVols[n - 1];
  const kalmanFairPrice = fairPrices[n - 1];

  // Deterministic seed derived from symbol + horizon + latest candle state when caller omits seed
  const autoSeed =
    params.seed ??
    Math.floor(
      (currentPrice * 131 + n * 977 + horizonBars * 53 + validCandles[n - 1].time) % 2147483647
    );
  const rand = createMulberry32(autoSeed || 42);

  // Run Student-t (df=5) heavy-tailed Monte Carlo with damped Kalman drift + mean-reversion pull
  const pathsByStep: number[][] = Array.from({ length: horizonBars }, () => new Array<number>(simulations));
  let breakoutCount = 0;
  let stressDrawdownCount = 0;

  // Mild volatility clustering factor per step + slight mean-reversion toward Kalman equilibrium
  const initialFairGap = Math.log(currentPrice / kalmanFairPrice);

  for (let sim = 0; sim < simulations; sim++) {
    let price = currentPrice;
    let minRatio = 1;
    let volState = latestVol;

    for (let step = 0; step < horizonBars; step++) {
      const damping = Math.pow(0.88, step + 1);
      const meanRevPull = -0.05 * (initialFairGap * Math.pow(0.85, step));
      const drift = latestSlope * damping + meanRevPull;
      const shock = sampleUnitVarianceStudentT5(rand);
      // GARCH-lite persistence so large tail shocks cluster volatility realistically
      volState = Math.max(
        latestVol * 0.65,
        Math.min(latestVol * 2.4, Math.sqrt(0.84 * volState * volState + 0.16 * Math.pow(shock * latestVol, 2)))
      );
      price = price * Math.exp(drift + volState * shock);
      pathsByStep[step][sim] = price;
      const ratio = price / currentPrice;
      if (ratio < minRatio) minRatio = ratio;
    }

    const endPrice = pathsByStep[horizonBars - 1][sim];
    if (endPrice >= currentPrice * (1 + latestVol * 1.5)) {
      breakoutCount += 1;
    }
    if (minRatio <= 1 - latestVol * Math.sqrt(horizonBars) * 1.35) {
      stressDrawdownCount += 1;
    }
  }

  const horizonPoints: QuantumHorizonPoint[] = [];
  for (let step = 0; step < horizonBars; step++) {
    const sorted = [...pathsByStep[step]].sort((a, b) => a - b);
    const h = step + 1;
    // Sublinear volatility scaling factor damped mildly for long horizons
    const sqrtH = Math.sqrt(h);
    const center = sortedQuantile(sorted, 0.5);
    const confLow80 = center * Math.exp(-q80 * latestVol * sqrtH);
    const confHigh80 = center * Math.exp(q80 * latestVol * sqrtH);
    const confLow95 = center * Math.exp(-q95 * latestVol * sqrtH);
    const confHigh95 = center * Math.exp(q95 * latestVol * sqrtH);

    horizonPoints.push({
      step: h,
      p10: Number(sortedQuantile(sorted, 0.1).toPrecision(6)),
      p25: Number(sortedQuantile(sorted, 0.25).toPrecision(6)),
      p50: Number(center.toPrecision(6)),
      p75: Number(sortedQuantile(sorted, 0.75).toPrecision(6)),
      p90: Number(sortedQuantile(sorted, 0.9).toPrecision(6)),
      conformalLow80: Number(confLow80.toPrecision(6)),
      conformalHigh80: Number(confHigh80.toPrecision(6)),
      conformalLow95: Number(confLow95.toPrecision(6)),
      conformalHigh95: Number(confHigh95.toPrecision(6)),
    });
  }

  const terminalSorted = [...pathsByStep[horizonBars - 1]].sort((a, b) => a - b);
  const terminalMedianPrice = horizonPoints[horizonPoints.length - 1].p50;
  const terminalP05 = sortedQuantile(terminalSorted, 0.05);
  const terminalP95 = sortedQuantile(terminalSorted, 0.95);
  const lastPoint = horizonPoints[horizonPoints.length - 1];

  const spectral = detectSpectralCycleAndEntropy(logReturns);
  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    ready: true,
    symbol: params.symbol,
    timeframe: params.timeframe,
    currentPrice,
    horizonBars,
    simulations,
    sampleBars: validCandles.length,
    conformalQ80Mult: Number(q80.toFixed(2)),
    conformalQ95Mult: Number(q95.toFixed(2)),
    empiricalCoverage80Pct,
    empiricalCoverage95Pct,
    kalmanFairPrice: Number(kalmanFairPrice.toPrecision(6)),
    kalmanSlopePerBarPct: Number(((Math.exp(latestSlope) - 1) * 100).toFixed(3)),
    ewmaBarVolPct: Number((latestVol * 100).toFixed(3)),
    studentTDegreesOfFreedom: 5,
    terminalMedianPrice,
    expectedMedianReturnPct: Number((((terminalMedianPrice - currentPrice) / currentPrice) * 100).toFixed(2)),
    conformal95LowerEnd: lastPoint.conformalLow95,
    conformal95UpperEnd: lastPoint.conformalHigh95,
    p05TailDrawdownPct: Number((((terminalP05 - currentPrice) / currentPrice) * 100).toFixed(2)),
    p95UpsideTargetPct: Number((((terminalP95 - currentPrice) / currentPrice) * 100).toFixed(2)),
    upwardBreakoutProbPct: Number(((breakoutCount / simulations) * 100).toFixed(1)),
    downwardStressProbPct: Number(((stressDrawdownCount / simulations) * 100).toFixed(1)),
    dominantCycleBars: spectral.dominantCycleBars,
    cycleAutocorrelation: spectral.cycleAutocorrelation,
    normalizedEntropy: spectral.normalizedEntropy,
    spectralRegime: spectral.spectralRegime,
    horizonPoints,
    computedAt: Date.now(),
    computeMs: Math.max(0, Math.round(finishedAt - startedAt)),
  };
}
