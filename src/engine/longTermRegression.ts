import { OHLCV } from './types';

export type LongTermHorizonMode = 'MONTHLY' | 'YEARLY';
export type RegressionModelType = 'LINEAR_OLS' | 'LOG_LINEAR';
export type ConfidenceIntervalMode = 'HV_68' | 'HV_95' | 'FIXED_5' | 'FIXED_10';

export interface HistoricalVolatilityStats {
  dailyVolPct: number;
  weeklyVolPct: number;
  monthlyVolPct: number;
  annualizedVolPct: number;
  hvRegimeVi: 'BIẾN ĐỘNG THẤP' | 'BIẾN ĐỘNG VỪA' | 'BIẾN ĐỘNG CAO' | 'BIẾN ĐỘNG RẤT CAO';
  recommendedCiPct: number;
}

export interface RegressionStats {
  slopePerStep: number;
  intercept: number;
  rSquared: number; // 0..1
  pearsonR: number; // -1..1
  residualStdDev: number; // USD for LINEAR_OLS, log-units for LOG_LINEAR
  residualStdPct: number; // approximate 1-sigma % band around fair value
  mapePct: number;
  cagrPct: number; // annualized % drift
  fairValueNow: number;
  residualZScore: number; // (currentPrice - fairValueNow) / residualStdDev
}

export interface LongTermRegressionPoint {
  stepIndex: number; // negative/0 for historical, >0 for forecast
  timestamp: number;
  dateLabel: string;
  kind: 'HISTORICAL' | 'FORECAST';
  actualPrice: number | null;
  linearFairValue: number;
  linearBandRange: [number, number]; // [lower1Sigma, upper1Sigma]
  linearOuterRange: [number, number]; // [lower2Sigma, upper2Sigma]
  logFairValue: number;
  logBandRange: [number, number];
  logOuterRange: [number, number];
  linearVolBandRange: [number, number]; // HV-calibrated 68% CI (±1σ_HV)
  linearVolOuterRange: [number, number]; // HV-calibrated 95% CI (±1.96σ_HV)
  linearFixed5Range: [number, number]; // Exact ±5% confidence corridor
  linearFixed10Range: [number, number]; // Exact ±10% confidence corridor
  logVolBandRange: [number, number];
  logVolOuterRange: [number, number];
  logFixed5Range: [number, number];
  logFixed10Range: [number, number];
}

export interface LongTermMilestoneTarget {
  labelVi: string;
  horizonDays: number;
  timestamp: number;
  linearTarget: number;
  linearChangePct: number;
  linearLow1Sigma: number;
  linearHigh1Sigma: number;
  logTarget: number;
  logChangePct: number;
  logLow1Sigma: number;
  logHigh1Sigma: number;
  linearVolLow68: number;
  linearVolHigh68: number;
  linearVolLow95: number;
  linearVolHigh95: number;
  linearFixed5Low: number;
  linearFixed5High: number;
  linearFixed10Low: number;
  linearFixed10High: number;
  logVolLow68: number;
  logVolHigh68: number;
  logVolLow95: number;
  logVolHigh95: number;
  logFixed5Low: number;
  logFixed5High: number;
  logFixed10Low: number;
  logFixed10High: number;
}

export type LongTermValuationZone =
  | 'CHIẾT KHẤU SÂU (-1.5σ)'
  | 'DƯỚI GIÁ TRỊ HỒI QUY'
  | 'CÂN BẰNG KÊNH XU HƯỚNG'
  | 'TRÊN GIÁ TRỊ HỒI QUY'
  | 'QUÁ NÓNG (+1.5σ)';

export type LongTermTrendClassification =
  | 'XU HƯỚNG TĂNG BỀN VỮNG'
  | 'XU HƯỚNG TĂNG VỪA'
  | 'TÍCH LŨY ĐI NGANG'
  | 'XU HƯỚNG GIẢM DÀI HẠN';

export interface LongTermRegressionForecastResult {
  symbol: string;
  mode: LongTermHorizonMode;
  intervalUsed: '1d' | '1w';
  historyCandlesCount: number;
  historySpanDays: number;
  currentPrice: number;
  linearStats: RegressionStats;
  logStats: RegressionStats;
  volatilityStats: HistoricalVolatilityStats;
  trendClass: LongTermTrendClassification;
  valuationZone: LongTermValuationZone;
  series: LongTermRegressionPoint[];
  milestones: LongTermMilestoneTarget[];
  summaryVi: string;
  source: string;
  generatedAt: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function roundPrice(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1000) return Math.round(v * 100) / 100;
  if (v >= 1) return Math.round(v * 1000) / 1000;
  return Number(v.toPrecision(5));
}

function formatMonthYearVi(ts: number, includeDay = false): string {
  const d = new Date(ts);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(d.getUTCFullYear()).slice(-2);
  if (includeDay) {
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${dd}/${mm}/${yy}`;
  }
  return `T${mm}/${d.getUTCFullYear()}`;
}

export function computeOrdinaryLeastSquares(
  xs: number[],
  ys: number[]
): {
  slope: number;
  intercept: number;
  rSquared: number;
  pearsonR: number;
  residualStdDev: number;
  mapePct: number;
} {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) {
    const y0 = ys[0] ?? 0;
    return {
      slope: 0,
      intercept: y0,
      rSquared: 0,
      pearsonR: 0,
      residualStdDev: 0,
      mapePct: 0,
    };
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let ssXX = 0;
  let ssYY = 0;
  let ssXY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    ssXX += dx * dx;
    ssYY += dy * dy;
    ssXY += dx * dy;
  }

  const slope = ssXX > 0 ? ssXY / ssXX : 0;
  const intercept = meanY - slope * meanX;
  const pearsonR = ssXX > 0 && ssYY > 0 ? clamp(ssXY / Math.sqrt(ssXX * ssYY), -1, 1) : 0;
  const rSquared = clamp(pearsonR * pearsonR, 0, 1);

  let sumSqErr = 0;
  let sumAbsPctErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i];
    const err = ys[i] - pred;
    sumSqErr += err * err;
    if (Math.abs(ys[i]) > 1e-9) {
      sumAbsPctErr += Math.abs(err / ys[i]);
    }
  }

  const dof = Math.max(1, n - 2);
  const residualStdDev = Math.sqrt(sumSqErr / dof);
  const mapePct = (sumAbsPctErr / n) * 100;

  return {
    slope,
    intercept,
    rSquared,
    pearsonR,
    residualStdDev,
    mapePct,
  };
}

export function computeHistoricalVolatilityStats(
  candles: OHLCV[],
  mode: LongTermHorizonMode = 'MONTHLY'
): HistoricalVolatilityStats & { dailyVolDecimal: number } {
  const MS_PER_DAY = 86_400_000;
  const clean = [...candles]
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time);

  if (clean.length < 3) {
    return {
      dailyVolPct: 0,
      weeklyVolPct: 0,
      monthlyVolPct: 0,
      annualizedVolPct: 0,
      hvRegimeVi: 'BIẾN ĐỘNG VỪA',
      recommendedCiPct: 5,
      dailyVolDecimal: 0.025,
    };
  }

  const dailyNormReturns: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const dtDays = Math.max(0.25, (curr.time - prev.time) / MS_PER_DAY);
    const r = Math.log(curr.close / prev.close) / Math.sqrt(dtDays);
    if (Number.isFinite(r)) {
      dailyNormReturns.push(r);
    }
  }

  if (dailyNormReturns.length < 2) {
    return {
      dailyVolPct: 0,
      weeklyVolPct: 0,
      monthlyVolPct: 0,
      annualizedVolPct: 0,
      hvRegimeVi: 'BIẾN ĐỘNG VỪA',
      recommendedCiPct: 5,
      dailyVolDecimal: 0.025,
    };
  }

  const meanR = dailyNormReturns.reduce((s, r) => s + r, 0) / dailyNormReturns.length;
  const variance =
    dailyNormReturns.reduce((s, r) => s + (r - meanR) * (r - meanR), 0) /
    Math.max(1, dailyNormReturns.length - 1);
  const dailyVol = Math.sqrt(Math.max(0, variance));

  const dailyVolPct = Number((dailyVol * 100).toFixed(2));
  const weeklyVolPct = Number((dailyVol * Math.sqrt(7) * 100).toFixed(2));
  const monthlyVolPct = Number((dailyVol * Math.sqrt(30) * 100).toFixed(2));
  const annualizedVolPct = Number((dailyVol * Math.sqrt(365) * 100).toFixed(1));

  const hvRegimeVi: HistoricalVolatilityStats['hvRegimeVi'] =
    annualizedVolPct < 35
      ? 'BIẾN ĐỘNG THẤP'
      : annualizedVolPct < 65
      ? 'BIẾN ĐỘNG VỪA'
      : annualizedVolPct < 95
      ? 'BIẾN ĐỘNG CAO'
      : 'BIẾN ĐỘNG RẤT CAO';

  const stepDays = mode === 'MONTHLY' ? 7 : 30;
  const recommendedCiPct = Number(clamp(dailyVol * Math.sqrt(stepDays) * 100, 2.0, 45.0).toFixed(1));

  return {
    dailyVolPct,
    weeklyVolPct,
    monthlyVolPct,
    annualizedVolPct,
    hvRegimeVi,
    recommendedCiPct,
    dailyVolDecimal: dailyVol,
  };
}

export function buildLongTermRegressionForecast(params: {
  symbol: string;
  mode: LongTermHorizonMode;
  candles: OHLCV[];
  intervalUsed: '1d' | '1w';
  source: string;
}): LongTermRegressionForecastResult {
  const { symbol, mode, candles, intervalUsed, source } = params;
  const cleanCandles = [...candles]
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time);

  if (cleanCandles.length < 10) {
    const fallbackPrice = cleanCandles[cleanCandles.length - 1]?.close ?? 0;
    const emptyStats: RegressionStats = {
      slopePerStep: 0,
      intercept: fallbackPrice,
      rSquared: 0,
      pearsonR: 0,
      residualStdDev: 0,
      residualStdPct: 0,
      mapePct: 0,
      cagrPct: 0,
      fairValueNow: fallbackPrice,
      residualZScore: 0,
    };
    return {
      symbol,
      mode,
      intervalUsed,
      historyCandlesCount: cleanCandles.length,
      historySpanDays: 0,
      currentPrice: fallbackPrice,
      linearStats: emptyStats,
      logStats: emptyStats,
      volatilityStats: {
        dailyVolPct: 0,
        weeklyVolPct: 0,
        monthlyVolPct: 0,
        annualizedVolPct: 0,
        hvRegimeVi: 'BIẾN ĐỘNG VỪA',
        recommendedCiPct: 5,
      },
      trendClass: 'TÍCH LŨY ĐI NGANG',
      valuationZone: 'CÂN BẰNG KÊNH XU HƯỚNG',
      series: [],
      milestones: [],
      summaryVi: 'Chưa đủ dữ liệu nến lịch sử dài hạn để hồi quy xu hướng.',
      source,
      generatedAt: Date.now(),
    };
  }

  // Normalize time axis to days relative to first candle
  const MS_PER_DAY = 86_400_000;
  const t0 = cleanCandles[0].time;
  const tLast = cleanCandles[cleanCandles.length - 1].time;
  const historySpanDays = Math.max(1, Math.round((tLast - t0) / MS_PER_DAY));
  const currentPrice = cleanCandles[cleanCandles.length - 1].close;

  const xsDays = cleanCandles.map((c) => (c.time - t0) / MS_PER_DAY);
  const ysLinear = cleanCandles.map((c) => c.close);
  const ysLog = cleanCandles.map((c) => Math.log(c.close));

  const linOls = computeOrdinaryLeastSquares(xsDays, ysLinear);
  const logOls = computeOrdinaryLeastSquares(xsDays, ysLog);

  const xNow = xsDays[xsDays.length - 1];
  const rawLinFairNow = Math.max(currentPrice * 0.05, linOls.intercept + linOls.slope * xNow);
  const logFairNow = Math.exp(logOls.intercept + logOls.slope * xNow);

  const linCagr =
    rawLinFairNow > 0
      ? clamp(((rawLinFairNow + linOls.slope * 365) / rawLinFairNow - 1) * 100, -95, 500)
      : 0;
  const logCagr = clamp((Math.exp(logOls.slope * 365) - 1) * 100, -95, 500);

  const linearStats: RegressionStats = {
    slopePerStep: Number((linOls.slope * (mode === 'MONTHLY' ? 30 : 365)).toFixed(4)),
    intercept: roundPrice(linOls.intercept),
    rSquared: Number(linOls.rSquared.toFixed(3)),
    pearsonR: Number(linOls.pearsonR.toFixed(3)),
    residualStdDev: roundPrice(linOls.residualStdDev),
    residualStdPct:
      rawLinFairNow > 0 ? Number(((linOls.residualStdDev / rawLinFairNow) * 100).toFixed(2)) : 0,
    mapePct: Number(linOls.mapePct.toFixed(2)),
    cagrPct: Number(linCagr.toFixed(1)),
    fairValueNow: roundPrice(rawLinFairNow),
    residualZScore:
      linOls.residualStdDev > 0
        ? Number(((currentPrice - rawLinFairNow) / linOls.residualStdDev).toFixed(2))
        : 0,
  };

  // For log-OLS MAPE in price space:
  let logAbsPctSum = 0;
  for (let i = 0; i < xsDays.length; i++) {
    const pHat = Math.exp(logOls.intercept + logOls.slope * xsDays[i]);
    logAbsPctSum += Math.abs(ysLinear[i] - pHat) / ysLinear[i];
  }
  const logMape = (logAbsPctSum / xsDays.length) * 100;
  const logResidualPct = (Math.exp(logOls.residualStdDev) - 1) * 100;

  const logStats: RegressionStats = {
    slopePerStep: Number((logOls.slope * (mode === 'MONTHLY' ? 30 : 365) * 100).toFixed(2)),
    intercept: Number(logOls.intercept.toFixed(4)),
    rSquared: Number(logOls.rSquared.toFixed(3)),
    pearsonR: Number(logOls.pearsonR.toFixed(3)),
    residualStdDev: Number(logOls.residualStdDev.toFixed(4)),
    residualStdPct: Number(logResidualPct.toFixed(2)),
    mapePct: Number(logMape.toFixed(2)),
    cagrPct: Number(logCagr.toFixed(1)),
    fairValueNow: roundPrice(logFairNow),
    residualZScore:
      logOls.residualStdDev > 0
        ? Number(((Math.log(currentPrice) - Math.log(logFairNow)) / logOls.residualStdDev).toFixed(2))
        : 0,
  };

  // Sample historical curve down to ~36 clean points so chart stays fast and legible
  const targetHistPoints = 36;
  const stepStride = Math.max(1, Math.floor(cleanCandles.length / targetHistPoints));
  const sampledHist: OHLCV[] = [];
  for (let i = 0; i < cleanCandles.length; i += stepStride) {
    sampledHist.push(cleanCandles[i]);
  }
  if (sampledHist[sampledHist.length - 1].time !== tLast) {
    sampledHist.push(cleanCandles[cleanCandles.length - 1]);
  }

  const hvComputed = computeHistoricalVolatilityStats(cleanCandles, mode);
  const volatilityStats: HistoricalVolatilityStats = {
    dailyVolPct: hvComputed.dailyVolPct,
    weeklyVolPct: hvComputed.weeklyVolPct,
    monthlyVolPct: hvComputed.monthlyVolPct,
    annualizedVolPct: hvComputed.annualizedVolPct,
    hvRegimeVi: hvComputed.hvRegimeVi,
    recommendedCiPct: hvComputed.recommendedCiPct,
  };

  // Blend historical return volatility with OLS residual error for the Volatility-Calibrated Confidence Interval
  const hvStepSigma = hvComputed.dailyVolDecimal * Math.sqrt(mode === 'MONTHLY' ? 7 : 30);
  const linRelBase = rawLinFairNow > 0 ? linOls.residualStdDev / rawLinFairNow : 0.05;
  const volBaseLin = clamp(0.55 * hvStepSigma + 0.45 * linRelBase, 0.02, 0.45);
  const volBaseLog = clamp(0.55 * hvStepSigma + 0.45 * logOls.residualStdDev, 0.02, 0.45);

  const evalPoint = (
    stepIndex: number,
    ts: number,
    actualPrice: number | null,
    kind: 'HISTORICAL' | 'FORECAST'
  ): LongTermRegressionPoint => {
    const xDay = (ts - t0) / MS_PER_DAY;
    // Grow prediction uncertainty slightly further into the future: sqrt(1 + h / span)
    const futureDays = Math.max(0, xDay - xNow);
    const uncertaintyScale = Math.sqrt(1 + futureDays / Math.max(90, historySpanDays * 0.65));

    const linMean = Math.max(currentPrice * 0.02, linOls.intercept + linOls.slope * xDay);
    const lin1S = linOls.residualStdDev * uncertaintyScale;
    const lin2S = lin1S * 1.96;

    const logMeanExponent = logOls.intercept + logOls.slope * xDay;
    const logMean = Math.exp(logMeanExponent);
    const log1S = logOls.residualStdDev * uncertaintyScale;
    const log2S = log1S * 1.96;

    // Historical-volatility-calibrated Confidence Interval cone widening across forecast horizon
    const hvDailySq = hvComputed.dailyVolDecimal * hvComputed.dailyVolDecimal;
    const hvConeScale =
      futureDays > 0
        ? clamp(
            Math.sqrt(1 + (hvDailySq * Math.min(futureDays, 365) * 0.28) / Math.max(0.0025, volBaseLog * volBaseLog)),
            1,
            2.4
          )
        : 1;
    const linVolHalf68 = clamp(volBaseLin * hvConeScale, 0.02, 0.58);
    const linVolHalf95 = clamp(linVolHalf68 * 1.96, 0.04, 0.85);
    const logVolHalf68 = clamp(volBaseLog * hvConeScale, 0.02, 0.62);
    const logVolHalf95 = clamp(logVolHalf68 * 1.96, 0.04, 1.15);

    return {
      stepIndex,
      timestamp: ts,
      dateLabel: formatMonthYearVi(ts, mode === 'MONTHLY'),
      kind,
      actualPrice: actualPrice !== null ? roundPrice(actualPrice) : null,
      linearFairValue: roundPrice(linMean),
      linearBandRange: [
        roundPrice(Math.max(currentPrice * 0.01, linMean - lin1S)),
        roundPrice(linMean + lin1S),
      ],
      linearOuterRange: [
        roundPrice(Math.max(currentPrice * 0.01, linMean - lin2S)),
        roundPrice(linMean + lin2S),
      ],
      logFairValue: roundPrice(logMean),
      logBandRange: [
        roundPrice(Math.exp(logMeanExponent - log1S)),
        roundPrice(Math.exp(logMeanExponent + log1S)),
      ],
      logOuterRange: [
        roundPrice(Math.exp(logMeanExponent - log2S)),
        roundPrice(Math.exp(logMeanExponent + log2S)),
      ],
      linearVolBandRange: [
        roundPrice(Math.max(currentPrice * 0.01, linMean * (1 - linVolHalf68))),
        roundPrice(linMean * (1 + linVolHalf68)),
      ],
      linearVolOuterRange: [
        roundPrice(Math.max(currentPrice * 0.01, linMean * (1 - linVolHalf95))),
        roundPrice(linMean * (1 + linVolHalf95)),
      ],
      linearFixed5Range: [roundPrice(linMean * 0.95), roundPrice(linMean * 1.05)],
      linearFixed10Range: [roundPrice(linMean * 0.9), roundPrice(linMean * 1.1)],
      logVolBandRange: [
        roundPrice(logMean * Math.exp(-logVolHalf68)),
        roundPrice(logMean * Math.exp(logVolHalf68)),
      ],
      logVolOuterRange: [
        roundPrice(logMean * Math.exp(-logVolHalf95)),
        roundPrice(logMean * Math.exp(logVolHalf95)),
      ],
      logFixed5Range: [roundPrice(logMean * 0.95), roundPrice(logMean * 1.05)],
      logFixed10Range: [roundPrice(logMean * 0.9), roundPrice(logMean * 1.1)],
    };
  };

  const histSeries = sampledHist.map((c, i) =>
    evalPoint(i - (sampledHist.length - 1), c.time, c.close, 'HISTORICAL')
  );

  // Forward steps: MONTHLY -> 12 steps x 15 days = 180 days (6 months); YEARLY -> 12 steps x 60.8 days = 730 days (2 years)
  const forwardSteps = 12;
  const daysPerForecastStep = mode === 'MONTHLY' ? 15 : 60.833;
  const forecastSeries: LongTermRegressionPoint[] = [];
  for (let s = 1; s <= forwardSteps; s++) {
    const ts = Math.round(tLast + s * daysPerForecastStep * MS_PER_DAY);
    forecastSeries.push(evalPoint(s, ts, null, 'FORECAST'));
  }

  const series = [...histSeries, ...forecastSeries];

  const milestoneSpecs =
    mode === 'MONTHLY'
      ? [
          { labelVi: '+1 Tháng (30 ngày)', days: 30 },
          { labelVi: '+3 Tháng (Quý)', days: 90 },
          { labelVi: '+6 Tháng (Nửa năm)', days: 180 },
        ]
      : [
          { labelVi: '+6 Tháng', days: 182 },
          { labelVi: '+1 Năm (12 Tháng)', days: 365 },
          { labelVi: '+2 Năm (24 Tháng)', days: 730 },
        ];

  const milestones: LongTermMilestoneTarget[] = milestoneSpecs.map((m) => {
    const ts = tLast + m.days * MS_PER_DAY;
    const pt = evalPoint(0, ts, null, 'FORECAST');
    return {
      labelVi: m.labelVi,
      horizonDays: m.days,
      timestamp: ts,
      linearTarget: pt.linearFairValue,
      linearChangePct: Number((((pt.linearFairValue - currentPrice) / currentPrice) * 100).toFixed(1)),
      linearLow1Sigma: pt.linearBandRange[0],
      linearHigh1Sigma: pt.linearBandRange[1],
      logTarget: pt.logFairValue,
      logChangePct: Number((((pt.logFairValue - currentPrice) / currentPrice) * 100).toFixed(1)),
      logLow1Sigma: pt.logBandRange[0],
      logHigh1Sigma: pt.logBandRange[1],
      linearVolLow68: pt.linearVolBandRange[0],
      linearVolHigh68: pt.linearVolBandRange[1],
      linearVolLow95: pt.linearVolOuterRange[0],
      linearVolHigh95: pt.linearVolOuterRange[1],
      linearFixed5Low: pt.linearFixed5Range[0],
      linearFixed5High: pt.linearFixed5Range[1],
      linearFixed10Low: pt.linearFixed10Range[0],
      linearFixed10High: pt.linearFixed10Range[1],
      logVolLow68: pt.logVolBandRange[0],
      logVolHigh68: pt.logVolBandRange[1],
      logVolLow95: pt.logVolOuterRange[0],
      logVolHigh95: pt.logVolOuterRange[1],
      logFixed5Low: pt.logFixed5Range[0],
      logFixed5High: pt.logFixed5Range[1],
      logFixed10Low: pt.logFixed10Range[0],
      logFixed10High: pt.logFixed10Range[1],
    };
  });

  const primaryZ = logStats.residualZScore;
  const valuationZone: LongTermValuationZone =
    primaryZ <= -1.5
      ? 'CHIẾT KHẤU SÂU (-1.5σ)'
      : primaryZ <= -0.45
      ? 'DƯỚI GIÁ TRỊ HỒI QUY'
      : primaryZ >= 1.5
      ? 'QUÁ NÓNG (+1.5σ)'
      : primaryZ >= 0.45
      ? 'TRÊN GIÁ TRỊ HỒI QUY'
      : 'CÂN BẰNG KÊNH XU HƯỚNG';

  const trendClass: LongTermTrendClassification =
    logStats.cagrPct >= 25 && logStats.rSquared >= 0.35
      ? 'XU HƯỚNG TĂNG BỀN VỮNG'
      : logStats.cagrPct >= 6
      ? 'XU HƯỚNG TĂNG VỪA'
      : logStats.cagrPct <= -10
      ? 'XU HƯỚNG GIẢM DÀI HẠN'
      : 'TÍCH LŨY ĐI NGANG';

  const fmtUsd = (v: number) =>
    v >= 1000
      ? `$${Math.round(v).toLocaleString('en-US')}`
      : v >= 1
      ? `$${v.toFixed(2)}`
      : `$${v.toPrecision(4)}`;

  const targetLast = milestones[milestones.length - 1];
  const summaryVi = `Hồi quy trên ${cleanCandles.length} nến ${intervalUsed === '1w' ? 'tuần' : 'ngày'} (${historySpanDays} ngày lịch sử) cho thấy ${symbol.replace('USDT', '')} đang ở trạng thái ${trendClass.toLowerCase()} (R² tuyến tính ${linearStats.rSquared}, R² Log ${logStats.rSquared}, CAGR ${logStats.cagrPct >= 0 ? '+' : ''}${logStats.cagrPct}%/năm, HV năm ${volatilityStats.annualizedVolPct}%). Giá hiện tại lệch ${primaryZ >= 0 ? '+' : ''}${primaryZ}σ so với đường giá trị hợp lý dài hạn (${valuationZone.toLowerCase()}); mục tiêu ${targetLast.labelVi} theo hồi quy tuyến tính đạt ${fmtUsd(targetLast.linearTarget)} (CI 68%: ${fmtUsd(targetLast.linearVolLow68)} – ${fmtUsd(targetLast.linearVolHigh68)}) và theo Log-OLS đạt ${fmtUsd(targetLast.logTarget)}.`;

  return {
    symbol,
    mode,
    intervalUsed,
    historyCandlesCount: cleanCandles.length,
    historySpanDays,
    currentPrice: roundPrice(currentPrice),
    linearStats,
    logStats,
    volatilityStats,
    trendClass,
    valuationZone,
    series,
    milestones,
    summaryVi,
    source,
    generatedAt: Date.now(),
  };
}

export function getConfidenceIntervalBandForPoint(
  pt: LongTermRegressionPoint,
  modelType: RegressionModelType,
  ciMode: ConfidenceIntervalMode
): {
  mean: number;
  band: [number, number];
  outerBand: [number, number] | null;
  halfWidthPct: number;
  labelVi: string;
} {
  const mean = modelType === 'LINEAR_OLS' ? pt.linearFairValue : pt.logFairValue;
  let band: [number, number];
  let outerBand: [number, number] | null = null;
  let labelVi = '';

  if (ciMode === 'FIXED_5') {
    band = modelType === 'LINEAR_OLS' ? pt.linearFixed5Range : pt.logFixed5Range;
    labelVi = 'Biên Cố định ±5%';
  } else if (ciMode === 'FIXED_10') {
    band = modelType === 'LINEAR_OLS' ? pt.linearFixed10Range : pt.logFixed10Range;
    labelVi = 'Biên Cố định ±10%';
  } else if (ciMode === 'HV_95') {
    band = modelType === 'LINEAR_OLS' ? pt.linearVolOuterRange : pt.logVolOuterRange;
    outerBand = modelType === 'LINEAR_OLS' ? pt.linearVolBandRange : pt.logVolBandRange;
    labelVi = 'Khoảng Tin cậy 95% (HV ±1.96σ)';
  } else {
    band = modelType === 'LINEAR_OLS' ? pt.linearVolBandRange : pt.logVolBandRange;
    outerBand = modelType === 'LINEAR_OLS' ? pt.linearVolOuterRange : pt.logVolOuterRange;
    labelVi = 'Dải Tin cậy HV 68% (±1σ)';
  }

  const halfSpan = Math.max(0, (band[1] - band[0]) / 2);
  const halfWidthPct = mean > 0 ? Number(((halfSpan / mean) * 100).toFixed(1)) : 0;

  return { mean, band, outerBand, halfWidthPct, labelVi };
}

export function getConfidenceIntervalForMilestone(
  milestone: LongTermMilestoneTarget,
  modelType: RegressionModelType,
  ciMode: ConfidenceIntervalMode
): {
  low: number;
  high: number;
  halfWidthPct: number;
  labelVi: string;
} {
  const target = modelType === 'LINEAR_OLS' ? milestone.linearTarget : milestone.logTarget;
  let low: number;
  let high: number;
  let labelVi: string;

  if (ciMode === 'FIXED_5') {
    low = modelType === 'LINEAR_OLS' ? milestone.linearFixed5Low : milestone.logFixed5Low;
    high = modelType === 'LINEAR_OLS' ? milestone.linearFixed5High : milestone.logFixed5High;
    labelVi = 'CI ±5%';
  } else if (ciMode === 'FIXED_10') {
    low = modelType === 'LINEAR_OLS' ? milestone.linearFixed10Low : milestone.logFixed10Low;
    high = modelType === 'LINEAR_OLS' ? milestone.linearFixed10High : milestone.logFixed10High;
    labelVi = 'CI ±10%';
  } else if (ciMode === 'HV_95') {
    low = modelType === 'LINEAR_OLS' ? milestone.linearVolLow95 : milestone.logVolLow95;
    high = modelType === 'LINEAR_OLS' ? milestone.linearVolHigh95 : milestone.logVolHigh95;
    labelVi = 'CI 95% (HV)';
  } else {
    low = modelType === 'LINEAR_OLS' ? milestone.linearVolLow68 : milestone.logVolLow68;
    high = modelType === 'LINEAR_OLS' ? milestone.linearVolHigh68 : milestone.logVolHigh68;
    labelVi = 'CI 68% (HV)';
  }

  const halfWidthPct = target > 0 ? Number((((high - low) / 2 / target) * 100).toFixed(1)) : 0;
  return { low, high, halfWidthPct, labelVi };
}

export function evaluatePriceInConfidenceInterval(
  currentPrice: number,
  currentPoint: LongTermRegressionPoint | undefined,
  modelType: RegressionModelType,
  ciMode: ConfidenceIntervalMode
): {
  inside: boolean;
  position: 'ABOVE_UPPER' | 'INSIDE' | 'BELOW_LOWER';
  labelVi: string;
  bandRange: [number, number];
  halfWidthPct: number;
} {
  if (!currentPoint) {
    return {
      inside: true,
      position: 'INSIDE',
      labelVi: 'Trong vùng tin cậy',
      bandRange: [currentPrice, currentPrice],
      halfWidthPct: 0,
    };
  }
  const ci = getConfidenceIntervalBandForPoint(currentPoint, modelType, ciMode);
  if (currentPrice > ci.band[1]) {
    return {
      inside: false,
      position: 'ABOVE_UPPER',
      labelVi: 'Vượt cận trên CI (Quá nóng)',
      bandRange: ci.band,
      halfWidthPct: ci.halfWidthPct,
    };
  }
  if (currentPrice < ci.band[0]) {
    return {
      inside: false,
      position: 'BELOW_LOWER',
      labelVi: 'Dưới cận dưới CI (Chiết khấu)',
      bandRange: ci.band,
      halfWidthPct: ci.halfWidthPct,
    };
  }
  return {
    inside: true,
    position: 'INSIDE',
    labelVi: 'Trong Dải Tin cậy',
    bandRange: ci.band,
    halfWidthPct: ci.halfWidthPct,
  };
}

/**
 * Pure live-price overlay for LongTermRegressionForecastResult so cached server responses
 * and client live WS/SSE ticks stay completely synchronized across KPI cards, chart dots,
 * milestone % deltas, Z-scores, valuationZone, and summary text.
 */
export function applyLivePriceToLongTermRegression(
  result: LongTermRegressionForecastResult,
  livePrice: number | null | undefined
): LongTermRegressionForecastResult {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return result;
  }
  if (!result.series || result.series.length === 0) {
    return result;
  }

  const syncedPrice = roundPrice(livePrice);
  let lastHistIdx = -1;
  result.series.forEach((pt, idx) => {
    if (pt.kind === 'HISTORICAL') lastHistIdx = idx;
  });

  const series = result.series.map((pt, idx) =>
    idx === lastHistIdx ? { ...pt, actualPrice: syncedPrice } : pt
  );

  const linFair = result.linearStats.fairValueNow;
  const linStd = result.linearStats.residualStdDev;
  const linZ =
    linStd > 0 && linFair > 0 ? Number(((syncedPrice - linFair) / linStd).toFixed(2)) : result.linearStats.residualZScore;

  const logFair = result.logStats.fairValueNow;
  const logStd = result.logStats.residualStdDev;
  const logZ =
    logStd > 0 && logFair > 0
      ? Number(((Math.log(syncedPrice) - Math.log(logFair)) / logStd).toFixed(2))
      : result.logStats.residualZScore;

  const linearStats: RegressionStats = {
    ...result.linearStats,
    residualZScore: linZ,
  };
  const logStats: RegressionStats = {
    ...result.logStats,
    residualZScore: logZ,
  };

  const primaryZ = logStats.rSquared >= linearStats.rSquared ? logStats.residualZScore : linearStats.residualZScore;
  const valuationZone: LongTermRegressionForecastResult['valuationZone'] =
    primaryZ <= -1.5
      ? 'CHIẾT KHẤU SÂU (-1.5σ)'
      : primaryZ <= -0.45
      ? 'DƯỚI GIÁ TRỊ HỒI QUY'
      : primaryZ >= 1.5
      ? 'QUÁ NÓNG (+1.5σ)'
      : primaryZ >= 0.45
      ? 'TRÊN GIÁ TRỊ HỒI QUY'
      : 'CÂN BẰNG KÊNH XU HƯỚNG';

  const milestones = result.milestones.map((m) => ({
    ...m,
    linearChangePct: syncedPrice > 0 ? Number((((m.linearTarget - syncedPrice) / syncedPrice) * 100).toFixed(1)) : m.linearChangePct,
    logChangePct: syncedPrice > 0 ? Number((((m.logTarget - syncedPrice) / syncedPrice) * 100).toFixed(1)) : m.logChangePct,
  }));

  const fmtUsd = (v: number) =>
    v >= 1000
      ? `$${Math.round(v).toLocaleString('en-US')}`
      : v >= 1
      ? `$${v.toFixed(2)}`
      : `$${v.toPrecision(4)}`;
  const targetLast = milestones[milestones.length - 1];
  const summaryVi = targetLast
    ? `Hồi quy trên ${result.historyCandlesCount} nến ${result.intervalUsed === '1w' ? 'tuần' : 'ngày'} (${result.historySpanDays} ngày lịch sử) cho thấy ${result.symbol.replace('USDT', '')} đang ở trạng thái ${result.trendClass.toLowerCase()} (R² tuyến tính ${linearStats.rSquared}, R² Log ${logStats.rSquared}, CAGR ${logStats.cagrPct >= 0 ? '+' : ''}${logStats.cagrPct}%/năm, HV năm ${result.volatilityStats.annualizedVolPct}%). Giá hiện tại lệch ${primaryZ >= 0 ? '+' : ''}${primaryZ}σ so với đường giá trị hợp lý dài hạn (${valuationZone.toLowerCase()}); mục tiêu ${targetLast.labelVi} theo hồi quy tuyến tính đạt ${fmtUsd(targetLast.linearTarget)} (CI 68%: ${fmtUsd(targetLast.linearVolLow68)} – ${fmtUsd(targetLast.linearVolHigh68)}) và theo Log-OLS đạt ${fmtUsd(targetLast.logTarget)}.`
    : result.summaryVi;

  return {
    ...result,
    currentPrice: syncedPrice,
    linearStats,
    logStats,
    valuationZone,
    series,
    milestones,
    summaryVi,
  };
}

