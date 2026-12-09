import {
  applyLivePriceToLongTermRegression,
  buildLongTermRegressionForecast,
  LongTermHorizonMode,
  LongTermRegressionForecastResult,
} from '../src/engine/longTermRegression';
import { getAllLiveTicks } from './liveStream';
import { fetchKlines } from './marketService';

interface CachedLongTermForecast {
  data: LongTermRegressionForecastResult;
  expiresAt: number;
}

const longTermCache = new Map<string, CachedLongTermForecast>();

export async function generateLongTermRegressionForecast(params: {
  symbol: string;
  mode: LongTermHorizonMode;
  forceRefresh?: boolean;
}): Promise<LongTermRegressionForecastResult> {
  const rawSym = (params.symbol || 'BTCUSDT').toUpperCase().trim();
  const symbol = rawSym.endsWith('USDT') ? rawSym : `${rawSym}USDT`;
  const mode: LongTermHorizonMode = params.mode === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const cacheKey = `${symbol}:${mode}`;
  const now = Date.now();
  const liveTick = getAllLiveTicks().get(symbol);

  const cached = longTermCache.get(cacheKey);
  if (!params.forceRefresh && cached && cached.expiresAt > now) {
    return applyLivePriceToLongTermRegression(cached.data, liveTick?.price);
  }

  let intervalUsed: '1d' | '1w' = mode === 'YEARLY' ? '1w' : '1d';
  let klinesRes =
    mode === 'YEARLY'
      ? await fetchKlines(symbol, '1w', 200)
      : await fetchKlines(symbol, '1d', 365);

  // If weekly history has fewer than 35 bars (newer listing or failover exchange limit), fallback to 730 daily bars
  if (mode === 'YEARLY' && klinesRes.candles.length < 35) {
    const dailyFallback = await fetchKlines(symbol, '1d', 730);
    if (dailyFallback.candles.length > klinesRes.candles.length) {
      klinesRes = dailyFallback;
      intervalUsed = '1d';
    }
  }

  const baseResult = buildLongTermRegressionForecast({
    symbol,
    mode,
    candles: klinesRes.candles,
    intervalUsed,
    source: klinesRes.quality.source,
  });
  const result = applyLivePriceToLongTermRegression(baseResult, liveTick?.price);

  const isHealthy = baseResult.historyCandlesCount >= 10 && baseResult.series.length > 0;
  longTermCache.set(cacheKey, {
    data: baseResult,
    expiresAt: now + (isHealthy ? 15 * 60_000 : 15_000),
  });
  if (longTermCache.size > 120) {
    for (const [k, v] of longTermCache.entries()) {
      if (v.expiresAt <= now) longTermCache.delete(k);
    }
  }

  return result;
}
