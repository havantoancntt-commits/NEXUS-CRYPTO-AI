import { buildCorrelationMatrix } from '../src/engine/correlationMatrix';
import { isStablecoinPair } from '../src/engine/dataFusion';
import { evaluateCoinQuality } from '../src/engine/junkFilter';
import { CorrelationMatrixSummary, CorrelationWindow, Timeframe } from '../src/engine/types';
import {
  fetchAllTickers,
  fetchKlines,
  fetchMarketCapDirectory,
  normalizeBaseAssetForCapLookup,
} from './marketService';

interface CachedCorrelation {
  data: CorrelationMatrixSummary;
  expiresAt: number;
}

const correlationCache = new Map<string, CachedCorrelation>();

const WINDOW_CONFIG: Record<
  CorrelationWindow,
  { timeframe: Timeframe; bars: number; label: string }
> = {
  '24h': { timeframe: '1h', bars: 25, label: '24 giờ (Nến 1H)' },
  '7d': { timeframe: '4h', bars: 43, label: '7 ngày (Nến 4H)' },
  '30d': { timeframe: '1d', bars: 31, label: '30 ngày (Nến 1D)' },
};

export async function computeTopCoinsCorrelationMatrix(
  window: CorrelationWindow = '7d',
  limit = 8,
  forceRefresh = false
): Promise<CorrelationMatrixSummary> {
  const safeWindow: CorrelationWindow =
    window === '24h' || window === '30d' ? window : '7d';
  const safeLimit = Math.max(4, Math.min(10, Math.round(limit)));
  const cacheKey = `${safeWindow}:${safeLimit}`;
  const now = Date.now();

  const cached = correlationCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.data;
  }

  const [{ tickers, quality }, marketCapDir] = await Promise.all([
    fetchAllTickers(),
    fetchMarketCapDirectory().catch(() => null),
  ]);
  const marketCapDirAvailable = Boolean(marketCapDir && marketCapDir.size >= 40);
  const futuresFeedOnline = tickers.some(
    (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
  );
  const topTickers = tickers
    .filter((t) => {
      if (isStablecoinPair(t.symbol, t.price, t.high24h, t.low24h) || t.price <= 0 || t.volume24hQuote <= 0) {
        return false;
      }
      const capEntry = marketCapDir?.get(normalizeBaseAssetForCapLookup(t.baseAsset));
      const q = evaluateCoinQuality({
        ticker: t,
        marketCapUsd: capEntry?.marketCapUsd,
        marketCapRank: capEntry?.marketCapRank,
        marketCapDirAvailable,
        futuresFeedOnline,
      });
      return !q.isJunk;
    })
    .sort((a, b) => b.volume24hQuote - a.volume24hQuote)
    .slice(0, safeLimit);

  const cfg = WINDOW_CONFIG[safeWindow];
  const klineResults = await Promise.allSettled(
    topTickers.map((t) => fetchKlines(t.symbol, cfg.timeframe, cfg.bars))
  );

  const seriesList = topTickers.map((ticker, idx) => {
    const res = klineResults[idx];
    return {
      ticker,
      candles: res.status === 'fulfilled' ? res.value.candles : [],
    };
  });

  const summary = buildCorrelationMatrix(
    seriesList,
    safeWindow,
    `${quality.source} · ${cfg.label}`
  );

  correlationCache.set(cacheKey, {
    data: summary,
    expiresAt: now + 60_000,
  });

  return summary;
}
