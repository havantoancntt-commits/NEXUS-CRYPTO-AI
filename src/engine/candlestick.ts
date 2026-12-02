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
