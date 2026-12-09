import { isStablecoinPair } from './dataFusion';
import { computeCalibrationMetrics } from './signalAnalytics';
import {
  CalibrationMetricsSummary,
  DebateSession,
  MarketTicker,
  ScannerRow,
  Timeframe,
  TradingSignal,
} from './types';

export interface TickSyncMeta {
  price: number;
  updatedAt: number;
  source: 'STREAM' | 'SNAPSHOT';
}

export interface LiveTickLike {
  price: number;
  priceChange24hPct?: number;
  volumeQuote?: number;
  crossExchangeSpreadBps?: number;
  consensusSources?: number;
  venuePrices?: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>>;
  updatedAt?: number;
}

export const DEFAULT_FRESH_STREAM_WINDOW_MS = 90_000;

export function isStreamTickFresh(
  meta: TickSyncMeta | undefined,
  snapshotFetchedAtMs: number,
  nowMs = Date.now(),
  freshWindowMs = DEFAULT_FRESH_STREAM_WINDOW_MS
): boolean {
  if (!meta || !Number.isFinite(meta.price) || meta.price <= 0) return false;
  if (meta.source !== 'STREAM') return false;
  const withinWindow = nowMs - meta.updatedAt <= freshWindowMs;
  const newerThanSnapshot = snapshotFetchedAtMs <= 0 || meta.updatedAt >= snapshotFetchedAtMs;
  return withinWindow && newerThanSnapshot;
}

/**
 * Reconciles an incoming bootstrap/REST priceMap against active live stream prices
 * so a cached snapshot or 45s REST poll never overwrites fresher WebSocket/SSE ticks.
 */
export function reconcileMonotonicPriceMap(params: {
  incomingPriceMap?: Record<string, number> | null;
  currentPriceMap?: Record<string, number> | null;
  metaMap: Record<string, TickSyncMeta>;
  snapshotFetchedAtMs: number;
  isCachedHydration?: boolean;
  nowMs?: number;
  freshWindowMs?: number;
}): Record<string, number> {
  const {
    incomingPriceMap,
    currentPriceMap,
    metaMap,
    snapshotFetchedAtMs,
    isCachedHydration = false,
    nowMs = Date.now(),
    freshWindowMs = DEFAULT_FRESH_STREAM_WINDOW_MS,
  } = params;

  const next: Record<string, number> = {
    ...(currentPriceMap || {}),
  };

  const effectiveSnapshotTs = isCachedHydration ? 0 : snapshotFetchedAtMs;

  if (incomingPriceMap) {
    for (const [rawSym, rawPrice] of Object.entries(incomingPriceMap)) {
      if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice <= 0) continue;
      const existingMeta = metaMap[rawSym];
      const keepStream = isStreamTickFresh(existingMeta, effectiveSnapshotTs, nowMs, freshWindowMs);
      const keepExistingOnCachedHydration =
        isCachedHydration && typeof next[rawSym] === 'number' && Number.isFinite(next[rawSym]) && next[rawSym] > 0;

      if (keepStream && existingMeta) {
        next[rawSym] = existingMeta.price;
      } else if (keepExistingOnCachedHydration) {
        // Never overwrite already-loaded live prices with an earlier IndexedDB cache snapshot
      } else {
        next[rawSym] = rawPrice;
        metaMap[rawSym] = {
          price: rawPrice,
          updatedAt: effectiveSnapshotTs > 0 ? effectiveSnapshotTs : nowMs,
          source: 'SNAPSHOT',
        };
      }
    }
  }

  for (const [sym, meta] of Object.entries(metaMap)) {
    if (meta.source === 'STREAM' && nowMs - meta.updatedAt <= freshWindowMs && meta.price > 0) {
      next[sym] = meta.price;
    }
  }

  return next;
}

/**
 * Reconciles a single MarketTicker (e.g. BTCUSDT / ETHUSDT) with fresher stream ticks.
 */
export function reconcileTickerWithLiveStream(params: {
  incomingTicker: MarketTicker | null | undefined;
  currentTicker?: MarketTicker | null;
  liveTick?: LiveTickLike;
  meta?: TickSyncMeta;
  snapshotFetchedAtMs: number;
  isCachedHydration?: boolean;
  nowMs?: number;
  freshWindowMs?: number;
}): MarketTicker | null {
  const {
    incomingTicker,
    currentTicker,
    liveTick,
    meta,
    snapshotFetchedAtMs,
    isCachedHydration = false,
    nowMs = Date.now(),
    freshWindowMs = DEFAULT_FRESH_STREAM_WINDOW_MS,
  } = params;

  const base = incomingTicker ?? currentTicker ?? null;
  if (!base) return null;

  const streamMeta: TickSyncMeta | undefined =
    liveTick && Number.isFinite(liveTick.price) && liveTick.price > 0
      ? {
          price: liveTick.price,
          updatedAt: liveTick.updatedAt ?? meta?.updatedAt ?? nowMs,
          source: 'STREAM',
        }
      : meta;

  const effectiveSnapshotTs = isCachedHydration ? 0 : snapshotFetchedAtMs;
  const keepStream = isStreamTickFresh(streamMeta, effectiveSnapshotTs, nowMs, freshWindowMs);

  if (!keepStream || !streamMeta) {
    if (isCachedHydration && currentTicker && currentTicker.price > 0) {
      return currentTicker;
    }
    return incomingTicker ?? currentTicker ?? null;
  }

  const syncedPrice = streamMeta.price;
  const fallbackVol = currentTicker?.volume24hQuote ?? base.volume24hQuote;
  const liveVol =
    typeof liveTick?.volumeQuote === 'number' && Number.isFinite(liveTick.volumeQuote)
      ? liveTick.volumeQuote
      : fallbackVol;

  return {
    ...base,
    price: syncedPrice,
    priceChange24hPct:
      typeof liveTick?.priceChange24hPct === 'number' && Number.isFinite(liveTick.priceChange24hPct)
        ? liveTick.priceChange24hPct
        : currentTicker?.priceChange24hPct ?? base.priceChange24hPct,
    high24h: Math.max(base.high24h || 0, currentTicker?.high24h || 0, syncedPrice),
    low24h:
      base.low24h > 0
        ? Math.min(base.low24h, currentTicker?.low24h && currentTicker.low24h > 0 ? currentTicker.low24h : syncedPrice, syncedPrice)
        : syncedPrice,
    volume24hQuote: Math.max(base.volume24hQuote || 0, liveVol || 0),
    consensusSources: liveTick?.consensusSources ?? currentTicker?.consensusSources ?? base.consensusSources,
    crossExchangeSpreadBps:
      liveTick?.crossExchangeSpreadBps ?? currentTicker?.crossExchangeSpreadBps ?? base.crossExchangeSpreadBps,
    venuePrices: liveTick?.venuePrices ?? currentTicker?.venuePrices ?? base.venuePrices,
  };
}

/**
 * Reconciles incoming scanner rows with active live stream state so neither prices
 * nor 24h deltas jump backward on periodic REST refreshes.
 */
export function reconcileScannerRowsWithLiveState(params: {
  incomingRows: ScannerRow[];
  currentRows?: ScannerRow[];
  liveTicksMap: Record<string, LiveTickLike>;
  metaMap: Record<string, TickSyncMeta>;
  snapshotFetchedAtMs: number;
  isCachedHydration?: boolean;
  nowMs?: number;
  freshWindowMs?: number;
}): ScannerRow[] {
  const {
    incomingRows,
    currentRows = [],
    liveTicksMap,
    metaMap,
    snapshotFetchedAtMs,
    isCachedHydration = false,
    nowMs = Date.now(),
    freshWindowMs = DEFAULT_FRESH_STREAM_WINDOW_MS,
  } = params;

  const currentBySymbol = new Map(currentRows.map((r) => [r.ticker.symbol, r]));
  return incomingRows.map((row) => {
    const sym = row.ticker.symbol;
    const prevRow = currentBySymbol.get(sym);
    const reconciledTicker = reconcileTickerWithLiveStream({
      incomingTicker: row.ticker,
      currentTicker: prevRow?.ticker,
      liveTick: liveTicksMap[sym],
      meta: metaMap[sym],
      snapshotFetchedAtMs,
      isCachedHydration,
      nowMs,
      freshWindowMs,
    });
    return reconciledTicker ? { ...row, ticker: reconciledTicker } : row;
  });
}

/**
 * Computes consistent advancing market breadth % from non-junk, non-stablecoin scanner rows.
 */
export function computeScannerAdvancingPct(rows: ScannerRow[], fallbackPct = 50): number {
  const cleanRows = rows.filter(
    (r) =>
      r &&
      r.ticker &&
      r.ticker.price > 0 &&
      !r.coinQuality?.isJunk &&
      !isStablecoinPair(r.ticker.symbol, r.ticker.price, r.ticker.high24h, r.ticker.low24h)
  );
  if (cleanRows.length === 0) return fallbackPct;
  const advancing = cleanRows.filter((r) => r.ticker.priceChange24hPct > 0).length;
  return Math.round((advancing / cleanRows.length) * 100);
}

/**
 * Selects the freshest DebateSession matching the exact (symbol, timeframe) within the validity window
 * and without excessive spot price drift (> 3%).
 */
export function selectMatchingDebate(params: {
  debates: DebateSession[];
  symbol: string;
  timeframe: Timeframe;
  currentPrice?: number;
  nowMs?: number;
  maxAgeMs?: number;
  maxPriceDriftRatio?: number;
}): DebateSession | null {
  const {
    debates,
    symbol,
    timeframe,
    currentPrice = 0,
    nowMs = Date.now(),
    maxAgeMs = 4 * 3_600_000,
    maxPriceDriftRatio = 0.03,
  } = params;
  if (!debates || debates.length === 0) return null;

  const targetSym = symbol.toUpperCase();
  const candidates = debates.filter(
    (d) =>
      d.symbol.toUpperCase() === targetSym &&
      d.timeframe === timeframe &&
      nowMs - d.completedAt <= maxAgeMs &&
      (currentPrice <= 0 ||
        d.finalSignal.referencePrice <= 0 ||
        Math.abs(d.finalSignal.referencePrice - currentPrice) / currentPrice <= maxPriceDriftRatio)
  );
  if (candidates.length === 0) return null;
  return [...candidates].sort((a, b) => b.completedAt - a.completedAt)[0];
}

export interface ComputedSignalStats {
  totalSignals: number;
  directionalSignals: number;
  closedSampleSize: number;
  overallWinRatePct: number | null;
  longWinRatePct: number | null;
  shortWinRatePct: number | null;
  avgConfidence: number;
  sampleWarning: string | null;
  calibrationMetrics: CalibrationMetricsSummary;
}

/**
 * Deterministic single source of truth for Signal Ledger performance statistics shared
 * between backend API responses and live frontend price evaluation.
 */
export function computeSignalPerformanceStats(signals: TradingSignal[]): ComputedSignalStats {
  const directional = signals.filter((s) => s.direction === 'LONG' || s.direction === 'SHORT');
  const closedWins = directional.filter((s) => s.status.startsWith('TP'));
  const closedLosses = directional.filter((s) => s.status === 'SL đạt');
  const closedTotal = closedWins.length + closedLosses.length;

  const longSignals = directional.filter((s) => s.direction === 'LONG');
  const shortSignals = directional.filter((s) => s.direction === 'SHORT');
  const longWins = longSignals.filter((s) => s.status.startsWith('TP')).length;
  const longClosed = longSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;
  const shortWins = shortSignals.filter((s) => s.status.startsWith('TP')).length;
  const shortClosed = shortSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;

  const calibrationMetrics = computeCalibrationMetrics(signals);

  return {
    totalSignals: signals.length,
    directionalSignals: directional.length,
    closedSampleSize: closedTotal,
    overallWinRatePct: closedTotal > 0 ? Number(((closedWins.length / closedTotal) * 100).toFixed(1)) : null,
    longWinRatePct: longClosed > 0 ? Number(((longWins / longClosed) * 100).toFixed(1)) : null,
    shortWinRatePct: shortClosed > 0 ? Number(((shortWins / shortClosed) * 100).toFixed(1)) : null,
    avgConfidence:
      signals.length > 0
        ? Math.round(signals.reduce((a, b) => a + b.confidenceScore, 0) / signals.length)
        : 0,
    sampleWarning:
      closedTotal < 30
        ? `Cỡ mẫu đã đóng hiện là ${closedTotal} lệnh (< 30 lệnh) — chưa đủ ý nghĩa thống kê để kết luận hiệu suất.`
        : null,
    calibrationMetrics,
  };
}
