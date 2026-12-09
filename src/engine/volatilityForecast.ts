import {
  OHLCV,
  VolatilityForecastPoint,
  VolatilityForecastRegime,
  VolatilityForecastResult,
} from './types';

const ANNUALIZE_HOURLY = Math.sqrt(24 * 365) * 100;
const PARKINSON_DENOM = 4 * Math.LN2;

function clampVol(v: number): number {
  if (!Number.isFinite(v)) return 35;
  return Number(Math.min(280, Math.max(5, v)).toFixed(2));
}

export function classifyVolatilityRegime(volPct: number): VolatilityForecastRegime {
  if (volPct < 32) return 'NÉN BIẾN ĐỘNG';
  if (volPct < 65) return 'BÌNH THƯỜNG';
  if (volPct < 105) return 'BIẾN ĐỘNG CAO';
  return 'BÙNG NỔ';
}

/**
 * Computes hourly rolling annualized Volatility Index (%) using a blend of:
 * - Close-to-close log return standard deviation
 * - Parkinson high/low intraday range estimator
 */
export function computeHourlyRealizedVolatilitySeries(
  candles: OHLCV[],
  windowHours = 6
): Array<{ timestamp: number; volatilityPct: number; price: number }> {
  if (candles.length < 3) return [];
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const w = Math.max(3, Math.min(windowHours, sorted.length - 1));

  const logReturns: number[] = [0];
  const parkinsonSq: number[] = [0];
  for (let i = 1; i < sorted.length; i++) {
    const prev = Math.max(1e-12, sorted[i - 1].close);
    const curr = Math.max(1e-12, sorted[i].close);
    logReturns.push(Math.log(curr / prev));

    const high = Math.max(1e-12, sorted[i].high);
    const low = Math.max(1e-12, sorted[i].low);
    const hlRatio = Math.log(Math.max(high, low) / Math.min(high, low));
    parkinsonSq.push((hlRatio * hlRatio) / PARKINSON_DENOM);
  }

  const series: Array<{ timestamp: number; volatilityPct: number; price: number }> = [];
  for (let i = w; i < sorted.length; i++) {
    const retSlice = logReturns.slice(i - w + 1, i + 1);
    const meanRet = retSlice.reduce((s, r) => s + r, 0) / retSlice.length;
    const varRet =
      retSlice.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) /
      Math.max(1, retSlice.length - 1);
    const stdClose = Math.sqrt(Math.max(0, varRet));

    const parkSlice = parkinsonSq.slice(i - w + 1, i + 1);
    const meanPark = parkSlice.reduce((s, p) => s + p, 0) / parkSlice.length;
    const stdPark = Math.sqrt(Math.max(0, meanPark));

    const blendedHourlySigma = 0.6 * stdClose + 0.4 * stdPark;
    series.push({
      timestamp: sorted[i].time,
      volatilityPct: clampVol(blendedHourlySigma * ANNUALIZE_HOURLY),
      price: sorted[i].close,
    });
  }

  return series;
}

export function buildQuantVolatilityForecast(
  symbol: string,
  candles: OHLCV[],
  source = 'Multi-Exchange 1h',
  isStale = false,
  now?: number
): VolatilityForecastResult {
  const realizedAll = computeHourlyRealizedVolatilitySeries(candles, 6);
  const anchorTimestamp =
    now ?? (realizedAll.length > 0 ? realizedAll[realizedAll.length - 1].timestamp : Date.now());
  const currentPrice =
    candles.length > 0 ? candles[candles.length - 1].close : 0;

  if (realizedAll.length === 0) {
    const fallbackVol = 42;
    const historicalSeries: VolatilityForecastPoint[] = Array.from({ length: 25 }, (_, idx) => {
      const hourOffset = idx - 24;
      return {
        hourOffset,
        timestamp: anchorTimestamp + hourOffset * 3600_000,
        kind: 'HISTORICAL',
        volatilityPct: fallbackVol,
        price: currentPrice,
      };
    });
    const forecastSeries: VolatilityForecastPoint[] = Array.from({ length: 25 }, (_, h) => ({
      hourOffset: h,
      timestamp: anchorTimestamp + h * 3600_000,
      kind: 'FORECAST',
      volatilityPct: fallbackVol,
      lowerBandPct: clampVol(fallbackVol - 6),
      upperBandPct: clampVol(fallbackVol + 6),
    }));
    return {
      symbol,
      currentPrice,
      generatedAt: Date.now(),
      currentVolPct: fallbackVol,
      historicalAvgVolPct: fallbackVol,
      avgForecastVolPct: fallbackVol,
      peak24hVolPct: fallbackVol,
      peakHourOffset: 0,
      min24hVolPct: fallbackVol,
      regimeLabel: classifyVolatilityRegime(fallbackVol),
      sourceMode: 'QUANT_EWMA_BASELINE',
      modelName: 'EWMA-Parkinson Baseline',
      aiRationaleVi: 'Chưa đủ dữ liệu nến lịch sử để tính biến động chi tiết; đang áp dụng mức chuẩn cân bằng.',
      drivers: ['Thiếu chuỗi nến 1h lịch sử đầy đủ'],
      historicalSeries,
      forecastSeries,
      dataQuality: { candlesUsed: candles.length, source, isStale: true },
    };
  }

  // Last 25 points represent -24h .. 0h
  const tail25 = realizedAll.slice(-25);
  const padCount = 25 - tail25.length;
  const paddedTail =
    padCount > 0
      ? [
          ...Array.from({ length: padCount }, () => tail25[0]),
          ...tail25,
        ]
      : tail25;

  const historicalSeries: VolatilityForecastPoint[] = paddedTail.map((pt, idx) => {
    const hourOffset = idx - 24;
    return {
      hourOffset,
      timestamp: anchorTimestamp + hourOffset * 3600_000,
      kind: 'HISTORICAL',
      volatilityPct: pt.volatilityPct,
      price: pt.price,
    };
  });

  const currentVolPct = historicalSeries[historicalSeries.length - 1].volatilityPct;
  const historicalAvgVolPct = Number(
    (
      historicalSeries.reduce((sum, p) => sum + p.volatilityPct, 0) /
      historicalSeries.length
    ).toFixed(2)
  );

  // Long-run average & EWMA smoothed variance across all realized points
  const longRunVol =
    realizedAll.reduce((sum, p) => sum + p.volatilityPct, 0) / realizedAll.length;
  let ewmaVol = realizedAll[0].volatilityPct;
  const lambda = 0.88;
  for (let i = 1; i < realizedAll.length; i++) {
    ewmaVol = lambda * ewmaVol + (1 - lambda) * realizedAll[i].volatilityPct;
  }

  // Volatility-of-volatility for confidence band scaling
  const diffs: number[] = [];
  for (let i = 1; i < paddedTail.length; i++) {
    diffs.push(Math.abs(paddedTail[i].volatilityPct - paddedTail[i - 1].volatilityPct));
  }
  const avgHourlyStep =
    diffs.length > 0 ? diffs.reduce((s, d) => s + d, 0) / diffs.length : 2.5;
  const recentMomentum =
    paddedTail.length >= 6
      ? (currentVolPct - paddedTail[paddedTail.length - 6].volatilityPct) / 6
      : 0;

  // Build 0h anchor + +1h .. +24h forward EWMA mean-reverting + intraday session wave
  const forecastSeries: VolatilityForecastPoint[] = [
    {
      hourOffset: 0,
      timestamp: anchorTimestamp,
      kind: 'FORECAST',
      volatilityPct: currentVolPct,
      lowerBandPct: currentVolPct,
      upperBandPct: currentVolPct,
    },
  ];

  let prevForecast = currentVolPct;
  for (let h = 1; h <= 24; h++) {
    const ts = anchorTimestamp + h * 3600_000;
    const utcHour = new Date(ts).getUTCHours();
    // US/EU overlap (13:00-17:00 UTC) and Asia open (00:00-03:00 UTC) carry slightly higher intraday volatility
    const sessionFactor =
      1 +
      0.06 * Math.sin(((utcHour - 12) / 24) * 2 * Math.PI) +
      0.03 * Math.cos(((utcHour - 2) / 12) * 2 * Math.PI);

    const decayWeight = Math.exp(-0.12 * h);
    const meanRevertTarget = 0.65 * longRunVol + 0.35 * ewmaVol;
    const momentumCarry = recentMomentum * Math.exp(-0.35 * h) * 0.8;
    const rawForecast =
      (meanRevertTarget + (currentVolPct - meanRevertTarget) * decayWeight + momentumCarry) *
      sessionFactor;

    // Smooth step so curve stays continuous
    const smoothed = clampVol(0.65 * rawForecast + 0.35 * prevForecast);
    prevForecast = smoothed;

    const bandHalf = Math.max(2.2, avgHourlyStep * 1.35 * Math.sqrt(h / 2.5));
    const lowerBandPct = clampVol(smoothed - bandHalf);
    const upperBandPct = clampVol(smoothed + bandHalf);

    forecastSeries.push({
      hourOffset: h,
      timestamp: ts,
      kind: 'FORECAST',
      volatilityPct: smoothed,
      lowerBandPct: Math.min(lowerBandPct, smoothed),
      upperBandPct: Math.max(upperBandPct, smoothed),
    });
  }

  const forwardOnly = forecastSeries.slice(1);
  const avgForecastVolPct = Number(
    (forwardOnly.reduce((s, p) => s + p.volatilityPct, 0) / forwardOnly.length).toFixed(2)
  );
  let peakPoint = forwardOnly[0];
  let minPoint = forwardOnly[0];
  for (const pt of forwardOnly) {
    if (pt.volatilityPct > peakPoint.volatilityPct) peakPoint = pt;
    if (pt.volatilityPct < minPoint.volatilityPct) minPoint = pt;
  }

  const regimeLabel = classifyVolatilityRegime(avgForecastVolPct);
  const deltaPct = Number((avgForecastVolPct - currentVolPct).toFixed(1));
  const directionNote =
    deltaPct > 2
      ? `có xu hướng mở rộng (+${deltaPct} điểm % so với hiện tại)`
      : deltaPct < -2
      ? `có xu hướng hạ nhiệt (${deltaPct} điểm % so với hiện tại)`
      : 'duy trì dao động quanh mức cân bằng hiện tại';

  const drivers: string[] = [
    `Biến động thực tế hiện tại ${currentVolPct.toFixed(1)}% so với trung bình 24h qua ${historicalAvgVolPct.toFixed(1)}%.`,
    `Đỉnh biến động dự kiến quanh mốc +${peakPoint.hourOffset}h (${peakPoint.volatilityPct.toFixed(1)}%) theo chu kỳ thanh khoản phiên.`,
    recentMomentum > 0.8
      ? 'Động lượng biến động 6h gần nhất đang tăng tốc (volatility clustering).'
      : recentMomentum < -0.8
      ? 'Biên độ dao động 6h đang thu hẹp, cần chú ý rủi ro nén giá (squeeze).'
      : 'Biên độ nến 1h đang ổn định theo mô hình hồi quy trung bình EWMA.',
  ];

  return {
    symbol,
    currentPrice,
    generatedAt: Date.now(),
    currentVolPct,
    historicalAvgVolPct,
    avgForecastVolPct,
    peak24hVolPct: peakPoint.volatilityPct,
    peakHourOffset: peakPoint.hourOffset,
    min24hVolPct: minPoint.volatilityPct,
    regimeLabel,
    sourceMode: 'QUANT_EWMA_BASELINE',
    modelName: 'EWMA-Parkinson Quant',
    aiRationaleVi: `Mô hình định lượng EWMA + Parkinson trên ${candles.length} nến 1h cho thấy chỉ số biến động của ${symbol.replace('USDT', '')} trong 24h tới ${directionNote}, đạt đỉnh quanh +${peakPoint.hourOffset}h ở vùng ${peakPoint.volatilityPct.toFixed(1)}%.`,
    drivers,
    historicalSeries,
    forecastSeries,
    dataQuality: {
      candlesUsed: candles.length,
      source,
      isStale,
    },
  };
}

export function mergeAiVolatilityAdjustments(
  baseline: VolatilityForecastResult,
  aiPayload: {
    hourlyForecastVolPct: number[];
    regimeLabel?: VolatilityForecastRegime;
    rationaleVi?: string;
    drivers?: string[];
  },
  modelName = 'gemini-4-hydrogen'
): VolatilityForecastResult {
  const rawArr = Array.isArray(aiPayload.hourlyForecastVolPct)
    ? aiPayload.hourlyForecastVolPct
    : [];

  const mergedForecast: VolatilityForecastPoint[] = [baseline.forecastSeries[0]];
  for (let h = 1; h <= 24; h++) {
    const basePt = baseline.forecastSeries[h];
    const aiVal = rawArr[h - 1];
    const validAi = typeof aiVal === 'number' && Number.isFinite(aiVal) && aiVal > 0 ? clampVol(aiVal) : basePt.volatilityPct;
    // Slight damping in hour +1..+2 so AI curve merges smoothly from 0h historical anchor
    const anchorBlend = h === 1 ? 0.55 : h === 2 ? 0.78 : 1;
    const blendedVol = clampVol(basePt.volatilityPct * (1 - anchorBlend) + validAi * anchorBlend);

    const baseHalf = Math.max(
      2.2,
      ((basePt.upperBandPct ?? basePt.volatilityPct + 4) -
        (basePt.lowerBandPct ?? basePt.volatilityPct - 4)) /
        2
    );
    const lowerBandPct = clampVol(Math.min(blendedVol, blendedVol - baseHalf));
    const upperBandPct = clampVol(Math.max(blendedVol, blendedVol + baseHalf));

    mergedForecast.push({
      hourOffset: h,
      timestamp: basePt.timestamp,
      kind: 'FORECAST',
      volatilityPct: blendedVol,
      lowerBandPct,
      upperBandPct,
    });
  }

  const forwardOnly = mergedForecast.slice(1);
  const avgForecastVolPct = Number(
    (forwardOnly.reduce((s, p) => s + p.volatilityPct, 0) / forwardOnly.length).toFixed(2)
  );
  let peakPoint = forwardOnly[0];
  let minPoint = forwardOnly[0];
  for (const pt of forwardOnly) {
    if (pt.volatilityPct > peakPoint.volatilityPct) peakPoint = pt;
    if (pt.volatilityPct < minPoint.volatilityPct) minPoint = pt;
  }

  const validRegimes: VolatilityForecastRegime[] = [
    'NÉN BIẾN ĐỘNG',
    'BÌNH THƯỜNG',
    'BIẾN ĐỘNG CAO',
    'BÙNG NỔ',
  ];
  const regimeLabel =
    aiPayload.regimeLabel && validRegimes.includes(aiPayload.regimeLabel)
      ? aiPayload.regimeLabel
      : classifyVolatilityRegime(avgForecastVolPct);

  return {
    ...baseline,
    generatedAt: Date.now(),
    avgForecastVolPct,
    peak24hVolPct: peakPoint.volatilityPct,
    peakHourOffset: peakPoint.hourOffset,
    min24hVolPct: minPoint.volatilityPct,
    regimeLabel,
    sourceMode: 'GEMINI_AI_HYBRID',
    modelName,
    aiRationaleVi:
      aiPayload.rationaleVi && aiPayload.rationaleVi.trim().length > 10
        ? aiPayload.rationaleVi.trim()
        : baseline.aiRationaleVi,
    drivers:
      Array.isArray(aiPayload.drivers) && aiPayload.drivers.length > 0
        ? aiPayload.drivers.slice(0, 4)
        : baseline.drivers,
    forecastSeries: mergedForecast,
  };
}

export function applyLivePriceToVolatilityForecast(
  forecast: VolatilityForecastResult,
  livePrice: number | null | undefined
): VolatilityForecastResult {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return forecast;
  }
  const historicalSeries = forecast.historicalSeries.map((pt, idx) =>
    idx === forecast.historicalSeries.length - 1 ? { ...pt, price: livePrice } : pt
  );
  return {
    ...forecast,
    currentPrice: livePrice,
    historicalSeries,
  };
}
