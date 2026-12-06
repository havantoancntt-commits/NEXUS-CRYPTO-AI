import { TIMEFRAME_MS } from './candlestick';
import { MarketTicker, ScannerRow, Timeframe, VolatilityForecastPoint } from './types';

export interface LivePriceResolution {
  price: number;
  isLiveStream: boolean;
}

export function resolveEffectiveLivePrice(params: {
  symbol: string;
  livePrice?: number | null;
  priceMap?: Record<string, number>;
  btcTicker?: MarketTicker | null;
  ethTicker?: MarketTicker | null;
  scannerRows?: ScannerRow[];
  fallbackPrice?: number | null;
}): LivePriceResolution {
  const { symbol, livePrice, priceMap, btcTicker, ethTicker, scannerRows, fallbackPrice } = params;

  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    return { price: livePrice, isLiveStream: true };
  }

  const fromMap = priceMap?.[symbol];
  if (typeof fromMap === 'number' && Number.isFinite(fromMap) && fromMap > 0) {
    return { price: fromMap, isLiveStream: true };
  }

  if (symbol === 'BTCUSDT' && btcTicker && Number.isFinite(btcTicker.price) && btcTicker.price > 0) {
    return { price: btcTicker.price, isLiveStream: true };
  }
  if (symbol === 'ETHUSDT' && ethTicker && Number.isFinite(ethTicker.price) && ethTicker.price > 0) {
    return { price: ethTicker.price, isLiveStream: true };
  }

  const row = scannerRows?.find((r) => r.ticker.symbol === symbol);
  if (row && Number.isFinite(row.ticker.price) && row.ticker.price > 0) {
    return { price: row.ticker.price, isLiveStream: true };
  }

  const fb = typeof fallbackPrice === 'number' && Number.isFinite(fallbackPrice) && fallbackPrice > 0 ? fallbackPrice : 0;
  return { price: fb, isLiveStream: false };
}

export interface FairValueSpread {
  diffUsd: number;
  diffPct: number;
  relation: 'PREMIUM' | 'DISCOUNT' | 'FAIR';
}

export function computeFairValueSpread(livePrice: number, fairValue: number): FairValueSpread {
  if (!Number.isFinite(livePrice) || !Number.isFinite(fairValue) || livePrice <= 0 || fairValue <= 0) {
    return { diffUsd: 0, diffPct: 0, relation: 'FAIR' };
  }
  const diffUsd = livePrice - fairValue;
  const diffPct = Number(((diffUsd / fairValue) * 100).toFixed(2));
  const relation: FairValueSpread['relation'] =
    diffPct >= 0.25 ? 'PREMIUM' : diffPct <= -0.25 ? 'DISCOUNT' : 'FAIR';
  return { diffUsd, diffPct, relation };
}

export function formatCandleCountdown(
  lastCandleTimeMs: number | null | undefined,
  timeframe: Timeframe,
  nowMs = Date.now()
): string {
  const intervalMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['15m'];
  if (!intervalMs || intervalMs <= 0) return '00:00';

  let remainingMs: number;
  if (typeof lastCandleTimeMs === 'number' && Number.isFinite(lastCandleTimeMs) && lastCandleTimeMs > 0) {
    const closeAt = lastCandleTimeMs + intervalMs;
    if (closeAt >= nowMs) {
      remainingMs = closeAt - nowMs;
    } else {
      const elapsedInBucket = nowMs % intervalMs;
      remainingMs = elapsedInBucket === 0 ? intervalMs : intervalMs - elapsedInBucket;
    }
  } else {
    const elapsedInBucket = nowMs % intervalMs;
    remainingMs = elapsedInBucket === 0 ? intervalMs : intervalMs - elapsedInBucket;
  }

  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${pad2(mins)}:${pad2(secs)}`;
}

export function clampAxisBadgeY(y: number, chartInnerHeight: number, badgeHeight = 18): number {
  if (!Number.isFinite(y) || !Number.isFinite(chartInnerHeight) || chartInnerHeight <= badgeHeight) {
    return badgeHeight / 2;
  }
  const half = badgeHeight / 2;
  return Math.max(half, Math.min(chartInnerHeight - half, y));
}

export function shouldHideAxisTickNearPrice(
  tickY: number,
  liveY: number | null | undefined,
  minGapPx = 16
): boolean {
  if (liveY === null || liveY === undefined || !Number.isFinite(liveY) || !Number.isFinite(tickY)) {
    return false;
  }
  return Math.abs(tickY - liveY) < minGapPx;
}

export function computeDomainWithLivePrice(
  minVal: number,
  maxVal: number,
  livePrice?: number | null,
  padRatio = 0.08
): [number, number] {
  let lo = Number.isFinite(minVal) ? minVal : 0;
  let hi = Number.isFinite(maxVal) ? maxVal : 100;
  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    lo = Math.min(lo, livePrice);
    hi = Math.max(hi, livePrice);
  }
  if (hi <= lo) {
    const fallbackPad = Math.max(1e-6, Math.abs(lo) * 0.05 || 1);
    return [Math.max(0, lo - fallbackPad), hi + fallbackPad];
  }
  const pad = Math.max(1e-6, (hi - lo) * padRatio);
  return [Math.max(0, lo - pad), hi + pad];
}

export interface SpotOverlayPoint {
  timestamp: number;
  price: number;
  hourOffset: number;
}

export function buildSpotOverlaySeries(
  historicalSeries: VolatilityForecastPoint[],
  livePrice?: number | null
): SpotOverlayPoint[] {
  if (!historicalSeries || historicalSeries.length === 0) return [];
  const valid = historicalSeries
    .filter((pt) => typeof pt.price === 'number' && Number.isFinite(pt.price) && pt.price > 0)
    .map((pt) => ({
      timestamp: pt.timestamp,
      price: pt.price as number,
      hourOffset: pt.hourOffset,
    }));

  if (valid.length === 0) return [];
  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
    const lastIdx = valid.length - 1;
    valid[lastIdx] = {
      ...valid[lastIdx],
      price: livePrice,
    };
  }
  return valid;
}
