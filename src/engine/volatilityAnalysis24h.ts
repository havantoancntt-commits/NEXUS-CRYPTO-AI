import {
  CoinVolatility24hStat,
  MarketTicker,
  MarketVolatility24hSummary,
  OHLCV,
  ScannerRow,
  Volatility24hRegime,
} from './types';

export type Volatility24hSortBy = 'STD_DEV_DESC' | 'VOLUME_DESC' | 'RANGE_DESC';

export function classifyVolatility24hRegime(priceStdDevPct: number): Volatility24hRegime {
  if (!Number.isFinite(priceStdDevPct) || priceStdDevPct < 0.75) return 'NÉN BIẾN ĐỘNG';
  if (priceStdDevPct < 1.6) return 'ỔN ĐỊNH';
  if (priceStdDevPct < 3.0) return 'BIẾN ĐỘNG CAO';
  return 'BÙNG NỔ';
}

function roundPriceAware(val: number, ref: number): number {
  if (!Number.isFinite(val) || val < 0) return 0;
  const abs = Math.abs(ref || val);
  const decimals = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 7;
  return Number(val.toFixed(decimals));
}

/**
 * Computes exact 24h price standard deviation (σ) from trailing 24 hourly candles:
 * - Sample std dev in USD: sqrt( sum((close_i - mean)^2) / (n - 1) )
 * - Normalized price std dev (CV %): (priceStdDevUsd / mean) * 100
 * - Hourly log-return std dev (%) and annualized volatility (%)
 */
export function computeCoinPriceStdDev24h(
  candles: OHLCV[],
  ticker: MarketTicker
): CoinVolatility24hStat {
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const window24 = sorted.slice(-24);
  const closes = window24.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);

  const currentPrice =
    ticker.price > 0
      ? ticker.price
      : closes.length > 0
      ? closes[closes.length - 1]
      : 0;

  if (closes.length < 2) {
    const high = ticker.high24h > 0 ? ticker.high24h : currentPrice;
    const low = ticker.low24h > 0 ? ticker.low24h : currentPrice;
    const range24hPct =
      currentPrice > 0 ? Number((((high - low) / currentPrice) * 100).toFixed(2)) : 0;
    // Uniform/Parkinson approximation when hourly closes unavailable
    const approxStdPct = Number((range24hPct / 3.464).toFixed(2));
    const approxStdUsd = roundPriceAware((currentPrice * approxStdPct) / 100, currentPrice);
    return {
      symbol: ticker.symbol,
      baseAsset: ticker.baseAsset,
      currentPrice,
      meanPrice24h: currentPrice,
      priceStdDevUsd: approxStdUsd,
      priceStdDevPct: approxStdPct,
      returnStdDevPct: Number((approxStdPct * 0.45).toFixed(2)),
      annualizedVolPct: Number((approxStdPct * 0.45 * Math.sqrt(24 * 365)).toFixed(1)),
      range24hPct,
      priceChange24hPct: Number(ticker.priceChange24hPct.toFixed(2)),
      volume24hQuote: ticker.volume24hQuote,
      zScoreFromMean: 0,
      regime: classifyVolatility24hRegime(approxStdPct),
      candlesCount: closes.length,
    };
  }

  const n = closes.length;
  const meanPrice = closes.reduce((sum, p) => sum + p, 0) / n;
  const variance =
    closes.reduce((sum, p) => sum + (p - meanPrice) * (p - meanPrice), 0) /
    Math.max(1, n - 1);
  const stdDevUsd = Math.sqrt(Math.max(0, variance));
  const priceStdDevPct = meanPrice > 0 ? Number(((stdDevUsd / meanPrice) * 100).toFixed(2)) : 0;

  const logRets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    logRets.push(Math.log(Math.max(1e-12, closes[i]) / Math.max(1e-12, closes[i - 1])));
  }
  const meanRet =
    logRets.length > 0 ? logRets.reduce((s, r) => s + r, 0) / logRets.length : 0;
  const retVar =
    logRets.length > 1
      ? logRets.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) / (logRets.length - 1)
      : 0;
  const returnStdDevPct = Number((Math.sqrt(Math.max(0, retVar)) * 100).toFixed(2));
  const annualizedVolPct = Number(
    (Math.sqrt(Math.max(0, retVar)) * Math.sqrt(24 * 365) * 100).toFixed(1)
  );

  const high24 = Math.max(...window24.map((c) => c.high), ticker.high24h || 0);
  const lowCandles = window24.map((c) => c.low).filter((v) => v > 0);
  const low24 = Math.min(
    ...(lowCandles.length > 0 ? lowCandles : [currentPrice]),
    ticker.low24h > 0 ? ticker.low24h : currentPrice
  );
  const range24hPct =
    currentPrice > 0 && high24 >= low24
      ? Number((((high24 - low24) / currentPrice) * 100).toFixed(2))
      : 0;

  const zScoreFromMean =
    stdDevUsd > 1e-12 ? Number(((currentPrice - meanPrice) / stdDevUsd).toFixed(2)) : 0;

  return {
    symbol: ticker.symbol,
    baseAsset: ticker.baseAsset,
    currentPrice,
    meanPrice24h: roundPriceAware(meanPrice, currentPrice),
    priceStdDevUsd: roundPriceAware(stdDevUsd, currentPrice),
    priceStdDevPct,
    returnStdDevPct,
    annualizedVolPct,
    range24hPct,
    priceChange24hPct: Number(ticker.priceChange24hPct.toFixed(2)),
    volume24hQuote: ticker.volume24hQuote,
    zScoreFromMean,
    regime: classifyVolatility24hRegime(priceStdDevPct),
    candlesCount: n,
  };
}

export function sortCoinVolatilityStats(
  coins: CoinVolatility24hStat[],
  sortBy: Volatility24hSortBy
): CoinVolatility24hStat[] {
  const copy = [...coins];
  copy.sort((a, b) => {
    if (sortBy === 'VOLUME_DESC') return b.volume24hQuote - a.volume24hQuote;
    if (sortBy === 'RANGE_DESC') return b.range24hPct - a.range24hPct;
    return b.priceStdDevPct - a.priceStdDevPct;
  });
  return copy;
}

export function summarizeMarketVolatility24h(
  coins: CoinVolatility24hStat[],
  source = 'Multi-Exchange 1H Klines (24h)'
): MarketVolatility24hSummary {
  if (coins.length === 0) {
    return {
      coins: [],
      avgStdDevPct: 0,
      mostVolatile: null,
      mostStable: null,
      highVolCount: 0,
      generatedAt: Date.now(),
      source,
    };
  }

  const byStd = sortCoinVolatilityStats(coins, 'STD_DEV_DESC');
  const avgStdDevPct = Number(
    (byStd.reduce((s, c) => s + c.priceStdDevPct, 0) / byStd.length).toFixed(2)
  );
  const highVolCount = byStd.filter((c) => c.priceStdDevPct >= 1.5).length;

  return {
    coins: byStd,
    avgStdDevPct,
    mostVolatile: byStd[0],
    mostStable: byStd[byStd.length - 1],
    highVolCount,
    generatedAt: Date.now(),
    source,
  };
}

export function buildFallbackVolatilityFromScanner(
  scannerRows: ScannerRow[],
  limit = 10
): MarketVolatility24hSummary {
  const topRows = [...scannerRows]
    .sort((a, b) => b.ticker.volume24hQuote - a.ticker.volume24hQuote)
    .slice(0, limit);

  const stats: CoinVolatility24hStat[] = topRows.map((row) => {
    const t = row.ticker;
    const rangePct =
      t.price > 0 && t.high24h >= t.low24h
        ? Number((((t.high24h - t.low24h) / t.price) * 100).toFixed(2))
        : Number(Math.max(0, row.volatilityPct).toFixed(2));
    // Empirical 24h hourly-close std dev is roughly range24h / 3.464 blended with scanner vol
    const stdPct = Number(
      Math.max(0, 0.7 * (rangePct / 3.464) + 0.3 * (row.volatilityPct / 38)).toFixed(2)
    );
    const stdUsd = roundPriceAware((t.price * stdPct) / 100, t.price);

    return {
      symbol: t.symbol,
      baseAsset: t.baseAsset,
      currentPrice: t.price,
      meanPrice24h: roundPriceAware((t.high24h + t.low24h + t.price) / 3, t.price),
      priceStdDevUsd: stdUsd,
      priceStdDevPct: stdPct,
      returnStdDevPct: Number((stdPct * 0.45).toFixed(2)),
      annualizedVolPct: Number(row.volatilityPct.toFixed(1)),
      range24hPct: rangePct,
      priceChange24hPct: Number(t.priceChange24hPct.toFixed(2)),
      volume24hQuote: t.volume24hQuote,
      zScoreFromMean: 0,
      regime: classifyVolatility24hRegime(stdPct),
      candlesCount: 0,
    };
  });

  return summarizeMarketVolatility24h(stats, 'Ticker 24h Range Estimate');
}
