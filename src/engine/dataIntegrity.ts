import { TIMEFRAME_MS } from './candlestick';
import { OHLCV, Timeframe } from './types';

export type MarketType = 'SPOT' | 'FUTURES_PERP';

export type DataStatusLevel =
  | 'LIVE'
  | 'DELAYED'
  | 'STALE'
  | 'DEGRADED'
  | 'INVALID'
  | 'OFFLINE';

export interface FreshnessPolicy {
  timeframe?: Timeframe;
  delayedSec: number;
  staleSec: number;
}

const FRESHNESS_POLICY_MAP: Record<Timeframe, { delayedSec: number; staleSec: number }> = {
  '1m': { delayedSec: 25, staleSec: 45 },
  '5m': { delayedSec: 50, staleSec: 90 },
  '15m': { delayedSec: 90, staleSec: 180 },
  '30m': { delayedSec: 120, staleSec: 240 },
  '1h': { delayedSec: 150, staleSec: 300 },
  '4h': { delayedSec: 300, staleSec: 600 },
  '1d': { delayedSec: 300, staleSec: 600 },
  '1w': { delayedSec: 300, staleSec: 600 },
};

export function getFreshnessPolicy(timeframe?: Timeframe): FreshnessPolicy {
  if (!timeframe || !FRESHNESS_POLICY_MAP[timeframe]) {
    return { timeframe, delayedSec: 90, staleSec: 180 };
  }
  return {
    timeframe,
    ...FRESHNESS_POLICY_MAP[timeframe],
  };
}

export function classifyDataStatus(params: {
  freshnessSec: number;
  completenessPct: number;
  timeframe?: Timeframe;
  hasMissingValues?: boolean;
  hasOutliers?: boolean;
  offline?: boolean;
  invalid?: boolean;
}): {
  statusLevel: DataStatusLevel;
  legacyStatus: 'LIVE' | 'STALE' | 'ERROR';
  isStale: boolean;
  policy: FreshnessPolicy;
} {
  const policy = getFreshnessPolicy(params.timeframe);
  const freshnessSec = Number.isFinite(params.freshnessSec) ? Math.max(0, params.freshnessSec) : 9999;
  const completenessPct = Number.isFinite(params.completenessPct)
    ? Math.max(0, Math.min(100, params.completenessPct))
    : 0;

  if (params.offline || completenessPct <= 0) {
    return {
      statusLevel: 'OFFLINE',
      legacyStatus: 'ERROR',
      isStale: true,
      policy,
    };
  }

  if (params.invalid || completenessPct < 60) {
    return {
      statusLevel: 'INVALID',
      legacyStatus: 'ERROR',
      isStale: freshnessSec > policy.staleSec,
      policy,
    };
  }

  if (freshnessSec > policy.staleSec) {
    return {
      statusLevel: 'STALE',
      legacyStatus: 'STALE',
      isStale: true,
      policy,
    };
  }

  if (params.hasMissingValues || params.hasOutliers || completenessPct < 92) {
    return {
      statusLevel: 'DEGRADED',
      legacyStatus: 'LIVE',
      isStale: false,
      policy,
    };
  }

  if (freshnessSec > policy.delayedSec) {
    return {
      statusLevel: 'DELAYED',
      legacyStatus: 'LIVE',
      isStale: false,
      policy,
    };
  }

  return {
    statusLevel: 'LIVE',
    legacyStatus: 'LIVE',
    isStale: false,
    policy,
  };
}

export interface OHLCVValidationReport {
  validCandles: OHLCV[];
  originalCount: number;
  validCount: number;
  invalidBarsRemoved: number;
  duplicateTimestampsRemoved: number;
  futureTimestampsRemoved: number;
  gapCount: number;
  missingGapBars: number;
  outlierCount: number;
  completenessPct: number;
  hasMissingValues: boolean;
  hasOutliers: boolean;
  warnings: string[];
}

export function validateOHLCVSeries(
  candles: OHLCV[],
  timeframe: Timeframe,
  opts?: { nowMs?: number; expectedBars?: number }
): OHLCVValidationReport {
  const nowMs = opts?.nowMs ?? Date.now();
  const intervalMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['15m'];
  const warnings: string[] = [];

  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      validCandles: [],
      originalCount: 0,
      validCount: 0,
      invalidBarsRemoved: 0,
      duplicateTimestampsRemoved: 0,
      futureTimestampsRemoved: 0,
      gapCount: 0,
      missingGapBars: 0,
      outlierCount: 0,
      completenessPct: 0,
      hasMissingValues: true,
      hasOutliers: false,
      warnings: ['Chuỗi nến OHLCV rỗng.'],
    };
  }

  let invalidBarsRemoved = 0;
  let futureTimestampsRemoved = 0;
  const dedupedMap = new Map<number, OHLCV>();

  for (const raw of candles) {
    if (!raw || typeof raw !== 'object') {
      invalidBarsRemoved++;
      continue;
    }
    const { time, open, high, low, close, volume } = raw;
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0 ||
      !Number.isFinite(volume) ||
      volume < 0
    ) {
      invalidBarsRemoved++;
      continue;
    }
    if (time > nowMs + 60_000) {
      futureTimestampsRemoved++;
      continue;
    }
    if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) {
      invalidBarsRemoved++;
      continue;
    }
    dedupedMap.set(time, raw);
  }

  const validCandles = Array.from(dedupedMap.values()).sort((a, b) => a.time - b.time);
  const duplicateTimestampsRemoved = Math.max(
    0,
    candles.length - invalidBarsRemoved - futureTimestampsRemoved - validCandles.length
  );

  let gapCount = 0;
  let missingGapBars = 0;
  let outlierCount = 0;

  for (let i = 1; i < validCandles.length; i++) {
    const prev = validCandles[i - 1];
    const curr = validCandles[i];
    const delta = curr.time - prev.time;
    if (delta > intervalMs * 1.5) {
      gapCount++;
      missingGapBars += Math.max(1, Math.round(delta / intervalMs) - 1);
    }

    const barJumpPct = Math.abs(curr.close - prev.close) / prev.close;
    const rangePct = (curr.high - curr.low) / Math.max(curr.close, 1e-12);
    if (barJumpPct > 0.4 || (rangePct > 0.55 && curr.volume <= 0)) {
      outlierCount++;
    }
  }

  const expectedCount = opts?.expectedBars && opts.expectedBars > 0 ? opts.expectedBars : candles.length;
  const effectiveDenominator = Math.max(expectedCount, validCandles.length + missingGapBars);
  const completenessPct =
    validCandles.length === 0
      ? 0
      : Math.max(
          0,
          Math.min(100, Math.round((validCandles.length / Math.max(1, effectiveDenominator)) * 100))
        );

  const hasMissingValues =
    invalidBarsRemoved > 0 ||
    futureTimestampsRemoved > 0 ||
    missingGapBars > 0 ||
    validCandles.length < Math.min(20, expectedCount);
  const hasOutliers = outlierCount > 0;

  if (invalidBarsRemoved > 0) {
    warnings.push(`Đã loại bỏ ${invalidBarsRemoved} nến lỗi OHLC/âm/NaN.`);
  }
  if (futureTimestampsRemoved > 0) {
    warnings.push(`Đã loại bỏ ${futureTimestampsRemoved} nến có timestamp tương lai.`);
  }
  if (duplicateTimestampsRemoved > 0) {
    warnings.push(`Đã gộp ${duplicateTimestampsRemoved} timestamp nến trùng lặp.`);
  }
  if (gapCount > 0) {
    warnings.push(`Phát hiện ${gapCount} khoảng trống dữ liệu (${missingGapBars} nến bị thiếu) trên khung ${timeframe}.`);
  }
  if (outlierCount > 0) {
    warnings.push(`Phát hiện ${outlierCount} bước nhảy giá bất thường (>40% trong 1 nến).`);
  }

  return {
    validCandles,
    originalCount: candles.length,
    validCount: validCandles.length,
    invalidBarsRemoved,
    duplicateTimestampsRemoved,
    futureTimestampsRemoved,
    gapCount,
    missingGapBars,
    outlierCount,
    completenessPct,
    hasMissingValues,
    hasOutliers,
    warnings,
  };
}

export interface ClosedCandleSplit {
  closedCandles: OHLCV[];
  analysisCandles: OHLCV[];
  liveCandle: OHLCV | null;
  isLastCandleClosed: boolean;
  candleConfirmationStatus: 'CLOSED_CANDLE' | 'PREVIEW_ONLY';
  lastClosedCandleTime: number;
  activeBucketCloseTime: number;
}

/**
 * Separates confirmed closed candles from the still-forming intrabar live candle
 * so indicator/quant calculations do not repaint on intrabar tick noise when
 * at least 25 closed candles exist.
 */
export function splitClosedAndLiveCandle(
  candles: OHLCV[],
  timeframe: Timeframe,
  nowMs = Date.now()
): ClosedCandleSplit {
  if (!candles || candles.length === 0) {
    return {
      closedCandles: [],
      analysisCandles: [],
      liveCandle: null,
      isLastCandleClosed: false,
      candleConfirmationStatus: 'PREVIEW_ONLY',
      lastClosedCandleTime: 0,
      activeBucketCloseTime: 0,
    };
  }

  const intervalMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['15m'];
  const last = candles[candles.length - 1];
  const activeBucketCloseTime = last.time + intervalMs;
  const isLastCandleClosed = nowMs >= activeBucketCloseTime;

  if (isLastCandleClosed) {
    return {
      closedCandles: candles,
      analysisCandles: candles,
      liveCandle: null,
      isLastCandleClosed: true,
      candleConfirmationStatus: 'CLOSED_CANDLE',
      lastClosedCandleTime: last.time,
      activeBucketCloseTime,
    };
  }

  const closedCandles = candles.length > 1 ? candles.slice(0, -1) : [];
  const hasEnoughClosed = closedCandles.length >= 25;
  return {
    closedCandles,
    analysisCandles: hasEnoughClosed ? closedCandles : candles,
    liveCandle: last,
    isLastCandleClosed: false,
    candleConfirmationStatus: hasEnoughClosed ? 'CLOSED_CANDLE' : 'PREVIEW_ONLY',
    lastClosedCandleTime:
      closedCandles.length > 0 ? closedCandles[closedCandles.length - 1].time : last.time,
    activeBucketCloseTime,
  };
}

export function assertMarketSeparation(
  records: Array<{ symbol?: string; marketType?: MarketType }>
): { pure: boolean; marketTypesPresent: MarketType[]; warning?: string } {
  const set = new Set<MarketType>();
  for (const r of records) {
    if (r.marketType) set.add(r.marketType);
  }
  const marketTypesPresent = Array.from(set);
  if (marketTypesPresent.length > 1) {
    return {
      pure: false,
      marketTypesPresent,
      warning: `Cảnh báo trộn dữ liệu Spot và Futures (${marketTypesPresent.join(' + ')}) trong cùng tập mẫu.`,
    };
  }
  return {
    pure: true,
    marketTypesPresent,
  };
}
