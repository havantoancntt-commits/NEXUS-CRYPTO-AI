import { applyLiveTickToCandles } from '../src/engine/candlestick';
import {
  analyzeOrderBookWallPersistence,
  detectInstitutionalLiquiditySweep,
  TimedOrderBookSnapshot,
} from '../src/engine/microstructure';
import {
  analyzeOrderBookMicrostructure,
  OrderBookMicrostructureAnalysis,
} from '../src/engine/orderbookDepth';
import {
  CvdAndLiquidationOverview,
  LiquidityMetrics,
  LiquiditySweepDetection,
  OHLCV,
  OrderBookSnapshot,
  OrderBookWallPersistenceReport,
} from '../src/engine/types';

const MAX_SYMBOLS_TRACKED = 40;
const MAX_SNAPSHOTS_PER_SYMBOL = 12;
const MIN_BURST_INTERVAL_MS = 1500;

interface SymbolSnapshotRing {
  symbol: string;
  lastUpdatedAt: number;
  snapshots: TimedOrderBookSnapshot[];
}

const snapshotRings = new Map<string, SymbolSnapshotRing>();

function normalizeSymbol(symbol: string): string {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.endsWith('USDT') ? clean : `${clean}USDT`;
}

function topSignature(book: OrderBookSnapshot): string {
  const b = book.bids
    .slice(0, 3)
    .map((l) => `${l.price}:${Math.round(l.totalQuote)}`)
    .join(',');
  const a = book.asks
    .slice(0, 3)
    .map((l) => `${l.price}:${Math.round(l.totalQuote)}`)
    .join(',');
  return `${b}|${a}`;
}

export function recordOrderBookSnapshot(
  symbol: string,
  orderBook: OrderBookSnapshot | null | undefined,
  now = Date.now()
): TimedOrderBookSnapshot[] {
  const safeSym = normalizeSymbol(symbol);
  if (!orderBook || orderBook.bids.length === 0 || orderBook.asks.length === 0) {
    return snapshotRings.get(safeSym)?.snapshots ?? [];
  }

  let ring = snapshotRings.get(safeSym);
  if (!ring) {
    if (snapshotRings.size >= MAX_SYMBOLS_TRACKED) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of snapshotRings.entries()) {
        if (v.lastUpdatedAt < oldestTime) {
          oldestTime = v.lastUpdatedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) snapshotRings.delete(oldestKey);
    }
    ring = { symbol: safeSym, lastUpdatedAt: now, snapshots: [] };
    snapshotRings.set(safeSym, ring);
  }

  const prev = ring.snapshots[ring.snapshots.length - 1];
  const isBurstDuplicate =
    prev &&
    now - prev.timestamp < MIN_BURST_INTERVAL_MS &&
    topSignature(prev.orderBook) === topSignature(orderBook);

  if (isBurstDuplicate) {
    // Refresh timestamp on identical instant replay so we don't spam identical frames
    ring.lastUpdatedAt = now;
    return ring.snapshots;
  }

  // Also avoid pushing an identical frame inside 3.5s when SWR cache returned the exact same L2 snapshot
  if (prev && now - prev.timestamp < 3500 && topSignature(prev.orderBook) === topSignature(orderBook)) {
    ring.lastUpdatedAt = now;
    return ring.snapshots;
  }

  ring.snapshots.push({ timestamp: now, orderBook });
  if (ring.snapshots.length > MAX_SNAPSHOTS_PER_SYMBOL) {
    ring.snapshots.shift();
  }
  ring.lastUpdatedAt = now;
  return ring.snapshots;
}

export function getOrderBookSnapshotHistory(symbol: string): TimedOrderBookSnapshot[] {
  const safeSym = normalizeSymbol(symbol);
  return snapshotRings.get(safeSym)?.snapshots ?? [];
}

export interface EvaluateMicrostructureInput {
  symbol: string;
  orderBook: OrderBookSnapshot | null | undefined;
  currentPrice: number;
  candles: OHLCV[];
  liquidity: LiquidityMetrics;
  cvdLiquidation?: CvdAndLiquidationOverview | null;
  now?: number;
}

export interface EvaluatedMicrostructureResult {
  microstructure: OrderBookMicrostructureAnalysis;
  wallPersistence: OrderBookWallPersistenceReport;
  liquiditySweep: LiquiditySweepDetection;
}

export function evaluateSymbolMicrostructure(
  input: EvaluateMicrostructureInput
): EvaluatedMicrostructureResult {
  const now = input.now ?? Date.now();
  const snapshots = recordOrderBookSnapshot(input.symbol, input.orderBook, now);
  const liveCandles =
    input.currentPrice > 0 && input.candles.length > 0
      ? applyLiveTickToCandles(input.candles, input.currentPrice, '1h')
      : input.candles;

  const wallPersistence = analyzeOrderBookWallPersistence(snapshots, liveCandles);
  const liquiditySweep = detectInstitutionalLiquiditySweep({
    candles: liveCandles,
    liquidity: input.liquidity,
    liquidationMap: input.cvdLiquidation?.liquidation ?? null,
    cvdSummary: input.cvdLiquidation?.cvd ?? null,
    wallPersistence,
  });

  const microstructure = analyzeOrderBookMicrostructure(
    input.orderBook,
    input.currentPrice,
    wallPersistence,
    liquiditySweep
  );

  return {
    microstructure,
    wallPersistence,
    liquiditySweep,
  };
}
