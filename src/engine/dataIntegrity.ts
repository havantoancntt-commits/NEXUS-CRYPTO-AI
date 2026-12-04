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

export type IntegrityClassification =
  | 'CLEAN'
  | 'VERIFIED_VOLATILITY'
  | 'CORRUPT_DATA'
  | 'CROSS_EXCHANGE_ANOMALY'
  | 'MISSING_OR_DELAYED';

export function classifyDataStatus(params: {
  freshnessSec: number;
  completenessPct: number;
  timeframe?: Timeframe;
  hasMissingValues?: boolean;
  hasOutliers?: boolean;
  corruptBarsRemoved?: number;
  crossExchangeSpreadBps?: number;
  offline?: boolean;
  invalid?: boolean;
}): {
  statusLevel: DataStatusLevel;
  legacyStatus: 'LIVE' | 'STALE' | 'ERROR';
  isStale: boolean;
  isIntegrityVerified: boolean;
  policy: FreshnessPolicy;
} {
  const policy = getFreshnessPolicy(params.timeframe);
  const freshnessSec = Number.isFinite(params.freshnessSec) ? Math.max(0, params.freshnessSec) : 9999;
  const completenessPct = Number.isFinite(params.completenessPct)
    ? Math.max(0, Math.min(100, params.completenessPct))
    : 0;
  const spreadBps = Number.isFinite(params.crossExchangeSpreadBps) ? params.crossExchangeSpreadBps! : 0;
  const crossExchangeAnomaly = spreadBps > 150;

  if (params.offline || completenessPct <= 0) {
    return {
      statusLevel: 'OFFLINE',
      legacyStatus: 'ERROR',
      isStale: true,
      isIntegrityVerified: false,
      policy,
    };
  }

  if (params.invalid || completenessPct < 60 || crossExchangeAnomaly) {
    return {
      statusLevel: 'INVALID',
      legacyStatus: 'ERROR',
      isStale: freshnessSec > policy.staleSec,
      isIntegrityVerified: false,
      policy,
    };
  }

  if (freshnessSec > policy.staleSec) {
    return {
      statusLevel: 'STALE',
      legacyStatus: 'STALE',
      isStale: true,
      isIntegrityVerified: false,
      policy,
    };
  }

  if (params.hasMissingValues || params.hasOutliers || (params.corruptBarsRemoved ?? 0) > 0 || completenessPct < 92) {
    return {
      statusLevel: 'DEGRADED',
      legacyStatus: 'LIVE',
      isStale: false,
      isIntegrityVerified: !params.hasOutliers && !crossExchangeAnomaly && completenessPct >= 75,
      policy,
    };
  }

  if (freshnessSec > policy.delayedSec) {
    return {
      statusLevel: 'DELAYED',
      legacyStatus: 'LIVE',
      isStale: false,
      isIntegrityVerified: true,
      policy,
    };
  }

  return {
    statusLevel: 'LIVE',
    legacyStatus: 'LIVE',
    isStale: false,
    isIntegrityVerified: true,
    policy,
  };
}

export interface OHLCVValidationReport {
  validCandles: OHLCV[];
  originalCount: number;
  validCount: number;
  invalidBarsRemoved: number;
  corruptBarsRemoved: number;
  verifiedHighVolatilityBars: number;
  duplicateTimestampsRemoved: number;
  futureTimestampsRemoved: number;
  gapCount: number;
  missingGapBars: number;
  outlierCount: number;
  completenessPct: number;
  hasMissingValues: boolean;
  hasOutliers: boolean;
  integrityClassification: IntegrityClassification;
  isIntegrityVerified: boolean;
  warnings: string[];
}

export function validateOHLCVSeries(
  candles: OHLCV[],
  timeframe: Timeframe,
  opts?: { nowMs?: number; expectedBars?: number; crossExchangeSpreadBps?: number }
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
      corruptBarsRemoved: 0,
      verifiedHighVolatilityBars: 0,
      duplicateTimestampsRemoved: 0,
      futureTimestampsRemoved: 0,
      gapCount: 0,
      missingGapBars: 0,
      outlierCount: 0,
      completenessPct: 0,
      hasMissingValues: true,
      hasOutliers: false,
      integrityClassification: 'MISSING_OR_DELAYED',
      isIntegrityVerified: false,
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

  const chronological = Array.from(dedupedMap.values()).sort((a, b) => a.time - b.time);
  const duplicateTimestampsRemoved = Math.max(
    0,
    candles.length - invalidBarsRemoved - futureTimestampsRemoved - chronological.length
  );

  // Compute median positive volume to separate verified high volatility from corrupt zero-vol / flash spikes
  const positiveVols = chronological.map((c) => c.volume).filter((v) => v > 0).sort((a, b) => a - b);
  const medianVol = positiveVols.length > 0 ? positiveVols[Math.floor(positiveVols.length / 2)] : 0;

  let corruptBarsRemoved = 0;
  let verifiedHighVolatilityBars = 0;
  let unverifiedOutlierBars = 0;
  const cleanedCandles: OHLCV[] = [];

  for (let i = 0; i < chronological.length; i++) {
    const curr = chronological[i];
    const prev = cleanedCandles.length > 0 ? cleanedCandles[cleanedCandles.length - 1] : null;
    const next = i + 1 < chronological.length ? chronological[i + 1] : null;

    if (prev) {
      const barJumpPct = Math.abs(curr.close - prev.close) / Math.max(prev.close, 1e-12);
      const wickRangePct = (curr.high - curr.low) / Math.max(curr.close, 1e-12);
      const hasVolumeSupport =
        medianVol > 0 ? curr.volume >= medianVol * 0.2 : curr.volume > 0;

      // Single-bar isolated flash glitch: jumps > 35% and reverts >= 80% on the immediately following bar
      let isIsolatedRevertingGlitch = false;
      if (next && barJumpPct > 0.35) {
        const spikeDelta = curr.close - prev.close;
        const nextReversion = (curr.close - next.close) / spikeDelta;
        if (Number.isFinite(nextReversion) && nextReversion >= 0.8) {
          isIsolatedRevertingGlitch = true;
        }
      }

      const isUnsupportedExtremeJump = barJumpPct > 0.65 && !hasVolumeSupport;
      const isZeroVolAnomaly = (wickRangePct > 0.35 || barJumpPct > 0.2) && curr.volume <= 0;

      if (isIsolatedRevertingGlitch || isUnsupportedExtremeJump || isZeroVolAnomaly) {
        corruptBarsRemoved++;
        continue; // Do NOT feed corrupt exchange spikes into indicators or signals
      }

      if (barJumpPct > 0.15 || wickRangePct > 0.22) {
        if (hasVolumeSupport) {
          verifiedHighVolatilityBars++;
        } else {
          // Integrity of this anomalous candle cannot be established: keep record audited,
          // mark outlier and block actionable signal generation downstream.
          unverifiedOutlierBars++;
        }
      }
    }

    cleanedCandles.push(curr);
  }

  let gapCount = 0;
  let missingGapBars = 0;
  for (let i = 1; i < cleanedCandles.length; i++) {
    const prev = cleanedCandles[i - 1];
    const curr = cleanedCandles[i];
    const delta = curr.time - prev.time;
    if (delta > intervalMs * 1.5) {
      gapCount++;
      missingGapBars += Math.max(1, Math.round(delta / intervalMs) - 1);
    }
  }

  const expectedCount = opts?.expectedBars && opts.expectedBars > 0 ? opts.expectedBars : candles.length;
  const effectiveDenominator = Math.max(expectedCount, cleanedCandles.length + missingGapBars);
  const completenessPct =
    cleanedCandles.length === 0
      ? 0
      : Math.max(
          0,
          Math.min(100, Math.round((cleanedCandles.length / Math.max(1, effectiveDenominator)) * 100))
        );

  const outlierCount = corruptBarsRemoved + unverifiedOutlierBars;
  const hasMissingValues =
    invalidBarsRemoved > 0 ||
    futureTimestampsRemoved > 0 ||
    missingGapBars > 0 ||
    cleanedCandles.length < Math.min(20, expectedCount);
  const hasOutliers = unverifiedOutlierBars > 0;
  const spreadBps = opts?.crossExchangeSpreadBps ?? 0;
  const crossExchangeAnomaly = Number.isFinite(spreadBps) && spreadBps > 150;

  let integrityClassification: IntegrityClassification = 'CLEAN';
  if (crossExchangeAnomaly) integrityClassification = 'CROSS_EXCHANGE_ANOMALY';
  else if (corruptBarsRemoved > 0 || unverifiedOutlierBars > 0 || invalidBarsRemoved > Math.max(2, candles.length * 0.1)) {
    integrityClassification = 'CORRUPT_DATA';
  } else if (missingGapBars > 3 || completenessPct < 75) {
    integrityClassification = 'MISSING_OR_DELAYED';
  } else if (verifiedHighVolatilityBars > 0) {
    integrityClassification = 'VERIFIED_VOLATILITY';
  }

  const corruptRatio = candles.length > 0 ? (invalidBarsRemoved + corruptBarsRemoved) / candles.length : 1;
  const isIntegrityVerified =
    cleanedCandles.length >= 15 &&
    !crossExchangeAnomaly &&
    unverifiedOutlierBars === 0 &&
    completenessPct >= 60 &&
    corruptRatio <= 0.15;

  if (invalidBarsRemoved > 0) {
    warnings.push(`Đã loại bỏ ${invalidBarsRemoved} nến lỗi OHLC/âm/NaN.`);
  }
  if (corruptBarsRemoved > 0) {
    warnings.push(`Đã lọc bỏ ${corruptBarsRemoved} nến spike nhiễu sàn không có khối lượng xác nhận khỏi chỉ báo.`);
  }
  if (verifiedHighVolatilityBars > 0) {
    warnings.push(`Ghi nhận ${verifiedHighVolatilityBars} nến biến động mạnh được xác nhận bởi khối lượng (giữ nguyên dữ liệu thật).`);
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
  if (crossExchangeAnomaly) {
    warnings.push(`Chênh lệch giá liên sàn bất thường (${spreadBps.toFixed(1)} bps > 150 bps) — chặn phát hành tín hiệu.`);
  } else if (unverifiedOutlierBars > 0) {
    warnings.push(`Phát hiện ${unverifiedOutlierBars} biến động giá thiếu xác nhận thanh khoản — chặn phát hành tín hiệu.`);
  }

  return {
    validCandles: cleanedCandles,
    originalCount: candles.length,
    validCount: cleanedCandles.length,
    invalidBarsRemoved,
    corruptBarsRemoved,
    verifiedHighVolatilityBars,
    duplicateTimestampsRemoved,
    futureTimestampsRemoved,
    gapCount,
    missingGapBars,
    outlierCount,
    completenessPct,
    hasMissingValues,
    hasOutliers,
    integrityClassification,
    isIntegrityVerified,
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
