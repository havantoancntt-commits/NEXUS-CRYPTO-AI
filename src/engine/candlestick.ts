import { OHLCV, Timeframe } from './types';

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
  '1w': 7 * 24 * 60 * 60_000,
};

/**
 * Applies a live market tick price cleanly onto an ascending OHLCV series:
 * - Updates the active candle's close, high, and low when within the same timeframe bucket.
 * - Rolls over cleanly into a new live candle when `nowMs` crosses into the next bucket.
 */
export function applyLiveTickToCandles(
  candles: OHLCV[],
  livePrice: number | undefined,
  timeframe: Timeframe,
  nowMs = Date.now(),
  maxCandles = 120
): OHLCV[] {
  if (!candles || candles.length === 0) return [];
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return candles;
  }

  const intervalMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['15m'];
  const bucketTime = Math.floor(nowMs / intervalMs) * intervalMs;
  const last = candles[candles.length - 1];

  if (bucketTime > last.time) {
    const open = last.close > 0 ? last.close : livePrice;
    const nextCandle: OHLCV = {
      time: bucketTime,
      open,
      high: Math.max(open, livePrice),
      low: Math.min(open, livePrice),
      close: livePrice,
      volume: 0,
    };
    const next = [...candles, nextCandle];
    return next.length > maxCandles ? next.slice(next.length - maxCandles) : next;
  }

  const updatedLast: OHLCV = {
    ...last,
    high: Math.max(last.high, livePrice),
    low: Math.min(last.low, livePrice),
    close: livePrice,
  };

  return [...candles.slice(0, -1), updatedLast];
}

export interface CandlestickDomainSummary {
  displayCandles: OHLCV[];
  minPrice: number;
  maxPrice: number;
  paddedMin: number;
  paddedMax: number;
  maxVolume: number;
  lastCandle: OHLCV | null;
  firstCandle: OHLCV | null;
  periodChangePct: number;
  candleChangePct: number;
}

export function computeCandlestickDomain(
  candles: OHLCV[],
  sliceCount = 60
): CandlestickDomainSummary {
  const displayCandles = candles.slice(-Math.max(10, sliceCount));
  if (displayCandles.length === 0) {
    return {
      displayCandles: [],
      minPrice: 0,
      maxPrice: 1,
      paddedMin: 0,
      paddedMax: 1,
      maxVolume: 1,
      lastCandle: null,
      firstCandle: null,
      periodChangePct: 0,
      candleChangePct: 0,
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let maxVolume = 1;

  for (const c of displayCandles) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    if (c.volume > maxVolume) maxVolume = c.volume;
  }

  const span = Math.max(1e-9, maxPrice - minPrice);
  const pad = Math.max(span * 0.1, maxPrice * 0.0025);
  const firstCandle = displayCandles[0];
  const lastCandle = displayCandles[displayCandles.length - 1];

  const periodChangePct =
    firstCandle.open > 0
      ? Number((((lastCandle.close - firstCandle.open) / firstCandle.open) * 100).toFixed(2))
      : 0;
  const candleChangePct =
    lastCandle.open > 0
      ? Number((((lastCandle.close - lastCandle.open) / lastCandle.open) * 100).toFixed(2))
      : 0;

  return {
    displayCandles,
    minPrice,
    maxPrice,
    paddedMin: Math.max(0, minPrice - pad),
    paddedMax: maxPrice + pad,
    maxVolume,
    lastCandle,
    firstCandle,
    periodChangePct,
    candleChangePct,
  };
}

export type ChartDensityPreset = 'COMPACT' | 'STANDARD' | 'EXPANDED';

export function resolveChartVisibleCount(
  containerWidth: number,
  preset: ChartDensityPreset = 'STANDARD'
): number {
  const isMobile = containerWidth < 560;
  if (preset === 'COMPACT') return isMobile ? 32 : 48;
  if (preset === 'EXPANDED') return isMobile ? 64 : 108;
  return isMobile ? 44 : 72;
}

export interface SwingExtremes {
  highIndex: number;
  highPrice: number;
  lowIndex: number;
  lowPrice: number;
  rangePct: number;
}

export function computeVisibleSwingExtremes(candles: OHLCV[]): SwingExtremes | null {
  if (!candles || candles.length === 0) return null;
  let highIndex = 0;
  let lowIndex = 0;
  let highPrice = -Infinity;
  let lowPrice = Infinity;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (c.high > highPrice) {
      highPrice = c.high;
      highIndex = i;
    }
    if (c.low < lowPrice) {
      lowPrice = c.low;
      lowIndex = i;
    }
  }

  if (!Number.isFinite(highPrice) || !Number.isFinite(lowPrice) || lowPrice <= 0) {
    return null;
  }

  return {
    highIndex,
    highPrice,
    lowIndex,
    lowPrice,
    rangePct: Number((((highPrice - lowPrice) / lowPrice) * 100).toFixed(2)),
  };
}

export function formatChartAxisPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  if (price >= 10_000) {
    return `$${Math.round(price).toLocaleString('en-US')}`;
  }
  if (price >= 1_000) {
    return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
  if (price >= 100) {
    return `$${price.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  }
  if (price >= 1) {
    return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (price >= 0.01) {
    return `$${price.toFixed(4)}`;
  }
  return `$${price.toPrecision(4)}`;
}

export function computeSmartAxisTicks(
  minPrice: number,
  maxPrice: number,
  targetCount = 5
): number[] {
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    return [];
  }
  const span = maxPrice - minPrice;
  const rawStep = span / Math.max(2, targetCount - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  let niceNormalized = 1;
  if (normalized > 5) niceNormalized = 10;
  else if (normalized > 2.5) niceNormalized = 5;
  else if (normalized > 2) niceNormalized = 2.5;
  else if (normalized > 1) niceNormalized = 2;

  let step = niceNormalized * magnitude;
  const collectTicks = (s: number) => {
    const start = Math.ceil(minPrice / s) * s;
    const out: number[] = [];
    for (let val = start; val <= maxPrice - s * 0.05; val += s) {
      out.push(Number(val.toPrecision(10)));
      if (out.length >= 8) break;
    }
    return out;
  };

  let ticks = collectTicks(step);
  if (ticks.length < 3 && step > 0) {
    step = step / 2;
    ticks = collectTicks(step);
  }
  if (ticks.length < 2) {
    return [0.2, 0.4, 0.6, 0.8].map((r) => minPrice + span * r);
  }
  return ticks;
}

export interface BollingerPoint {
  upper: number | null;
  middle: number | null;
  lower: number | null;
  bandwidthPct: number | null;
}

export function computeBollingerBands(
  closes: number[],
  period = 20,
  mult = 2
): BollingerPoint[] {
  if (!closes || closes.length === 0) return [];
  const safePeriod = Math.max(2, Math.floor(period));
  const result: BollingerPoint[] = [];

  for (let i = 0; i < closes.length; i++) {
    if (i < safePeriod - 1) {
      result.push({ upper: null, middle: null, lower: null, bandwidthPct: null });
      continue;
    }
    const windowSlice = closes.slice(i - safePeriod + 1, i + 1);
    const mean = windowSlice.reduce((s, v) => s + v, 0) / safePeriod;
    const variance =
      windowSlice.reduce((s, v) => s + (v - mean) * (v - mean), 0) / safePeriod;
    const std = Math.sqrt(Math.max(0, variance));
    const upper = mean + mult * std;
    const lower = Math.max(0, mean - mult * std);
    const bandwidthPct = mean > 0 ? Number((((upper - lower) / mean) * 100).toFixed(2)) : 0;
    result.push({ upper, middle: mean, lower, bandwidthPct });
  }
  return result;
}

export function computeRSI14Series(closes: number[], period = 14): (number | null)[] {
  if (!closes || closes.length === 0) return [];
  const safePeriod = Math.max(2, Math.floor(period));
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= safePeriod) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= safePeriod; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / safePeriod;
  let avgLoss = lossSum / safePeriod;

  const calcRsi = (ag: number, al: number) => {
    if (al === 0) return ag === 0 ? 50 : 100;
    const rs = ag / al;
    return Number((100 - 100 / (1 + rs)).toFixed(2));
  };

  out[safePeriod] = calcRsi(avgGain, avgLoss);

  for (let i = safePeriod + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (safePeriod - 1) + gain) / safePeriod;
    avgLoss = (avgLoss * (safePeriod - 1) + loss) / safePeriod;
    out[i] = calcRsi(avgGain, avgLoss);
  }

  return out;
}

export interface LinearRegressionChannel {
  startIndex: number;
  endIndex: number;
  startMid: number;
  endMid: number;
  stdDev: number;
  upperStart: number;
  upperEnd: number;
  lowerStart: number;
  lowerEnd: number;
  slopePctPerBar: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
}

export function computeAnchoredLinearTrend(candles: OHLCV[]): LinearRegressionChannel | null {
  if (!candles || candles.length < 8) return null;
  const n = candles.length;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;

  for (let i = 0; i < n; i++) {
    const y = candles[i].close;
    sumX += i;
    sumY += y;
    sumXX += i * i;
    sumXY += i * y;
  }

  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) return null;

  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;

  let sqErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * i;
    const err = candles[i].close - pred;
    sqErr += err * err;
  }
  const stdDev = Math.sqrt(sqErr / n);
  const bandOffset = stdDev * 1.65;

  const startMid = intercept;
  const endMid = intercept + slope * (n - 1);
  const meanPrice = sumY / n;
  const slopePctPerBar = meanPrice > 0 ? Number(((slope / meanPrice) * 100).toFixed(4)) : 0;
  const totalPctChange = startMid > 0 ? ((endMid - startMid) / startMid) * 100 : 0;
  const direction: LinearRegressionChannel['direction'] =
    totalPctChange > 0.35 ? 'UP' : totalPctChange < -0.35 ? 'DOWN' : 'FLAT';

  return {
    startIndex: 0,
    endIndex: n - 1,
    startMid,
    endMid,
    stdDev,
    upperStart: startMid + bandOffset,
    upperEnd: endMid + bandOffset,
    lowerStart: Math.max(0, startMid - bandOffset),
    lowerEnd: Math.max(0, endMid - bandOffset),
    slopePctPerBar,
    direction,
  };
}

export interface FairValueGapZone {
  id: string;
  side: 'BULLISH' | 'BEARISH';
  startIndex: number;
  low: number;
  high: number;
  mid: number;
  mitigated: boolean;
  sizePct: number;
}

export function detectUnmitigatedFVGs(
  candles: OHLCV[],
  maxZones = 4
): FairValueGapZone[] {
  if (!candles || candles.length < 5) return [];
  const zones: FairValueGapZone[] = [];

  for (let i = 2; i < candles.length - 1; i++) {
    const prev2 = candles[i - 2];
    const curr = candles[i];

    // Bullish imbalance: gap between prev2.high and curr.low
    if (curr.low > prev2.high) {
      const gapLow = prev2.high;
      const gapHigh = curr.low;
      const mid = (gapLow + gapHigh) / 2;
      const sizePct = mid > 0 ? ((gapHigh - gapLow) / mid) * 100 : 0;
      if (sizePct >= 0.08) {
        let minAfter = Infinity;
        for (let j = i + 1; j < candles.length; j++) {
          if (candles[j].low < minAfter) minAfter = candles[j].low;
        }
        const mitigated = minAfter <= gapLow + (gapHigh - gapLow) * 0.25;
        if (!mitigated) {
          zones.push({
            id: `fvg-bull-${i}`,
            side: 'BULLISH',
            startIndex: i - 1,
            low: gapLow,
            high: gapHigh,
            mid,
            mitigated: false,
            sizePct: Number(sizePct.toFixed(2)),
          });
        }
      }
    }

    // Bearish imbalance: gap between curr.high and prev2.low
    if (curr.high < prev2.low) {
      const gapLow = curr.high;
      const gapHigh = prev2.low;
      const mid = (gapLow + gapHigh) / 2;
      const sizePct = mid > 0 ? ((gapHigh - gapLow) / mid) * 100 : 0;
      if (sizePct >= 0.08) {
        let maxAfter = -Infinity;
        for (let j = i + 1; j < candles.length; j++) {
          if (candles[j].high > maxAfter) maxAfter = candles[j].high;
        }
        const mitigated = maxAfter >= gapHigh - (gapHigh - gapLow) * 0.25;
        if (!mitigated) {
          zones.push({
            id: `fvg-bear-${i}`,
            side: 'BEARISH',
            startIndex: i - 1,
            low: gapLow,
            high: gapHigh,
            mid,
            mitigated: false,
            sizePct: Number(sizePct.toFixed(2)),
          });
        }
      }
    }
  }

  return zones.slice(-maxZones);
}

export interface CandlestickPatternBadge {
  index: number;
  code: 'BULL_ENGULF' | 'BEAR_ENGULF' | 'HAMMER' | 'SHOOTING_STAR' | 'DOJI';
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  labelVi: string;
  labelEn: string;
}

export function detectRecentCandlestickPattern(
  candles: OHLCV[]
): CandlestickPatternBadge | null {
  if (!candles || candles.length < 3) return null;

  for (let i = candles.length - 1; i >= Math.max(1, candles.length - 3); i--) {
    const prev = candles[i - 1];
    const cur = candles[i];
    const body = Math.abs(cur.close - cur.open);
    const range = Math.max(1e-9, cur.high - cur.low);
    const upperWick = cur.high - Math.max(cur.open, cur.close);
    const lowerWick = Math.min(cur.open, cur.close) - cur.low;
    const prevBody = Math.abs(prev.close - prev.open);

    // Bullish Engulfing
    if (
      prev.close < prev.open &&
      cur.close > cur.open &&
      cur.close >= prev.open &&
      cur.open <= prev.close &&
      body > prevBody * 1.05
    ) {
      return {
        index: i,
        code: 'BULL_ENGULF',
        bias: 'BULLISH',
        labelVi: 'Nhấn chìm Tăng',
        labelEn: 'Bullish Engulfing',
      };
    }

    // Bearish Engulfing
    if (
      prev.close > prev.open &&
      cur.close < cur.open &&
      cur.open >= prev.close &&
      cur.close <= prev.open &&
      body > prevBody * 1.05
    ) {
      return {
        index: i,
        code: 'BEAR_ENGULF',
        bias: 'BEARISH',
        labelVi: 'Nhấn chìm Giảm',
        labelEn: 'Bearish Engulfing',
      };
    }

    // Hammer / Bullish Pin Bar
    if (lowerWick >= body * 2.1 && lowerWick >= range * 0.55 && upperWick <= range * 0.18) {
      return {
        index: i,
        code: 'HAMMER',
        bias: 'BULLISH',
        labelVi: 'Pin Bar Rút chân',
        labelEn: 'Bullish Pin Bar',
      };
    }

    // Shooting Star / Bearish Rejection
    if (upperWick >= body * 2.1 && upperWick >= range * 0.55 && lowerWick <= range * 0.18) {
      return {
        index: i,
        code: 'SHOOTING_STAR',
        bias: 'BEARISH',
        labelVi: 'Pin Bar Từ chối đỉnh',
        labelEn: 'Shooting Star',
      };
    }

    // High-wave Doji
    if (body <= range * 0.12 && range > 0) {
      return {
        index: i,
        code: 'DOJI',
        bias: 'NEUTRAL',
        labelVi: 'Nến Doji Lưỡng lự',
        labelEn: 'Indecision Doji',
      };
    }
  }

  return null;
}

export interface RulerMeasurement {
  fromIndex: number;
  toIndex: number;
  fromPrice: number;
  toPrice: number;
  priceDelta: number;
  pctChange: number;
  barsCount: number;
  durationMs: number;
  totalVolume: number;
}

export function computeRulerMeasurement(
  candles: OHLCV[],
  fromIndex: number,
  toIndex: number,
  fromPriceOverride?: number,
  toPriceOverride?: number
): RulerMeasurement | null {
  if (!candles || candles.length === 0) return null;
  const i1 = Math.max(0, Math.min(candles.length - 1, Math.floor(fromIndex)));
  const i2 = Math.max(0, Math.min(candles.length - 1, Math.floor(toIndex)));
  const startBar = candles[i1];
  const endBar = candles[i2];
  if (!startBar || !endBar) return null;

  const fromPrice =
    typeof fromPriceOverride === 'number' && Number.isFinite(fromPriceOverride) && fromPriceOverride > 0
      ? fromPriceOverride
      : startBar.close;
  const toPrice =
    typeof toPriceOverride === 'number' && Number.isFinite(toPriceOverride) && toPriceOverride > 0
      ? toPriceOverride
      : endBar.close;

  const minI = Math.min(i1, i2);
  const maxI = Math.max(i1, i2);
  let totalVolume = 0;
  for (let i = minI; i <= maxI; i++) {
    totalVolume += candles[i].volume || 0;
  }

  const priceDelta = toPrice - fromPrice;
  const pctChange = fromPrice > 0 ? Number(((priceDelta / fromPrice) * 100).toFixed(2)) : 0;

  return {
    fromIndex: i1,
    toIndex: i2,
    fromPrice,
    toPrice,
    priceDelta,
    pctChange,
    barsCount: Math.abs(i2 - i1) + 1,
    durationMs: Math.abs(endBar.time - startBar.time),
    totalVolume,
  };
}


