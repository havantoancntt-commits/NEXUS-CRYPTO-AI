import { buildCorrelationMatrix } from '../engine/correlationMatrix';
import { applyLiveTickToCandles } from '../engine/candlestick';
import { computeCvdAndLiquidationMap } from '../engine/cvdLiquidation';
import { computeEarlyAlphaSnapshot } from '../engine/earlyAlpha';
import { fuseExchangePrices, isStablecoinPair, VenuePriceQuote } from '../engine/dataFusion';
import { classifyDataStatus, splitClosedAndLiveCandle, validateOHLCVSeries } from '../engine/dataIntegrity';
import { normalizeTop50HeatmapCoins, RawMarketCapCoin } from '../engine/heatmap';
import { evaluateCoinQuality } from '../engine/junkFilter';
import { buildLongTermRegressionForecast, LongTermHorizonMode } from '../engine/longTermRegression';
import { buildQuantMarketSentimentBaseline } from '../engine/marketSentiment';
import { buildMarketTrendPrediction, HORIZON_SPEC } from '../engine/marketTrendPrediction';
import { buildDeterministicNewsDigest } from '../engine/newsDigest';
import { buildFallbackOnChainSummary } from '../engine/onChainFlow';
import { computePaperAccountSummary } from '../engine/paperTrading';
import { analyzePortfolioRisk } from '../engine/portfolio';
import { buildQuantPriceForecastBaseline } from '../engine/priceForecast';
import { analyzeLiquidityAndSMC, analyzeQuantMetrics, analyzeTechnicals } from '../engine/quant';
import { detectMarketRegime } from '../engine/regime';
import { buildLiveRadarSummary, scoreAndRankRadarCandidate } from '../engine/signalRadar';
import { buildDeterministicSignal } from '../engine/signals';
import { computeCoinPriceStdDev24h, summarizeMarketVolatility24h } from '../engine/volatilityAnalysis24h';
import { buildQuantVolatilityForecast } from '../engine/volatilityForecast';
import {
  CorrelationWindow,
  DataQualityReport,
  DataSourceHealth,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketHeatmapResponse,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  OHLCV,
  ScannerRow,
  Timeframe,
} from '../engine/types';
import {
  DirectTickUpdate,
  DirectWsVenueKind,
  parseDirectExchangeWsFrame,
  SingleFlightCoalescer,
} from './syncCore';
import { readSyncSnapshot } from './syncStore';

export type { DirectTickUpdate };

const edgeCoalescer = new SingleFlightCoalescer();

const directSourceHealthMap = new Map<string, DataSourceHealth>();

let preferredBinanceHost: 'https://data-api.binance.vision' | 'https://api.binance.com' =
  'https://data-api.binance.vision';
let preferredKlineVenue: 'binance' | 'bybit' | 'okx' = 'binance';

async function fetchPublicJson<T>(url: string, timeoutMs = 8000): Promise<{ data: T; latencyMs: number }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as T;
    return { data, latencyMs: Math.max(1, Date.now() - start) };
  } finally {
    clearTimeout(timer);
  }
}

function buildEdgeDataQuality(
  source: string,
  fetchedAt: number,
  latencyMs: number,
  completenessPct: number,
  warnings: string[] = [],
  meta?: Partial<DataQualityReport>
): DataQualityReport {
  const freshnessSec = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000));
  const classified = classifyDataStatus({
    freshnessSec,
    completenessPct,
    timeframe: meta?.timeframe,
    hasMissingValues: meta?.hasMissingValues ?? completenessPct < 100,
    hasOutliers: meta?.hasOutliers ?? false,
    corruptBarsRemoved: meta?.corruptBarsRemoved,
    crossExchangeSpreadBps: meta?.crossExchangeSpreadBps,
    offline: completenessPct <= 0,
  });

  return {
    source,
    fetchedAt,
    latencyMs,
    freshnessSec,
    isStale: classified.isStale,
    hasMissingValues: meta?.hasMissingValues ?? completenessPct < 100,
    hasOutliers: meta?.hasOutliers ?? false,
    completenessPct,
    status: classified.legacyStatus,
    statusLevel: classified.statusLevel,
    timeframe: meta?.timeframe,
    invalidBarsRemoved: meta?.invalidBarsRemoved,
    corruptBarsRemoved: meta?.corruptBarsRemoved,
    outlierCount: meta?.outlierCount,
    verifiedHighVolatilityBars: meta?.verifiedHighVolatilityBars,
    gapCount: meta?.gapCount,
    missingGapBars: meta?.missingGapBars,
    integrityClassification: meta?.integrityClassification,
    isIntegrityVerified: classified.isIntegrityVerified && (meta?.isIntegrityVerified ?? true),
    candleConfirmationStatus: meta?.candleConfirmationStatus,
    warnings,
    consensusExchanges: meta?.consensusExchanges,
    crossExchangeSpreadBps: meta?.crossExchangeSpreadBps,
    outlierSymbols: meta?.outlierSymbols,
    sourcesHealth: Array.from(directSourceHealthMap.values()),
    streamMode: 'REST_SWR',
  };
}

interface Binance24hr {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  quoteVolume: string;
  volume: string;
  bidPrice: string;
  askPrice: string;
}

interface BybitSpotTicker {
  symbol: string;
  lastPrice: string;
  price24hPcnt: string;
  highPrice24h: string;
  lowPrice24h: string;
  turnover24h: string;
  volume24h: string;
  bid1Price: string;
  ask1Price: string;
}

interface OkxSpotTicker {
  instId: string;
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  volCcy24h: string;
  vol24h: string;
  bidPx: string;
  askPx: string;
}

interface CoinPaprikaTicker {
  id: string;
  symbol: string;
  name: string;
  rank: number;
  quotes?: {
    USD?: {
      price: number;
      volume_24h: number;
      percent_change_24h: number;
    };
  };
}

let cachedTickers: { tickers: MarketTicker[]; quality: DataQualityReport; ts: number } | null = null;

async function fetchBinanceTickersWithHostCache() {
  const hosts: Array<'https://data-api.binance.vision' | 'https://api.binance.com'> =
    preferredBinanceHost === 'https://data-api.binance.vision'
      ? ['https://data-api.binance.vision', 'https://api.binance.com']
      : ['https://api.binance.com', 'https://data-api.binance.vision'];
  for (const host of hosts) {
    try {
      const res = await fetchPublicJson<Binance24hr[]>(`${host}/api/v3/ticker/24hr`, 7500);
      if (Array.isArray(res.data) && res.data.length > 0) {
        preferredBinanceHost = host;
        return res;
      }
    } catch {
      // Try secondary Binance host
    }
  }
  throw new Error('Binance edge hosts unavailable');
}

export async function fetchDirectMultiExchangeTickers(): Promise<{
  tickers: MarketTicker[];
  quality: DataQualityReport;
}> {
  if (cachedTickers && Date.now() - cachedTickers.ts < 8_000) {
    return cachedTickers;
  }

  return edgeCoalescer.run('edge:tickers', async () => {
    const t0 = Date.now();
    const warnings: string[] = [];

    const [bRes, byRes] = await Promise.allSettled([
      fetchBinanceTickersWithHostCache(),
      fetchPublicJson<{ result?: { list?: BybitSpotTicker[] } }>(
        'https://api.bybit.com/v5/market/tickers?category=spot',
        7500
      ),
    ]);
    const now = Date.now();
    const activeExchanges: string[] = [];

    if (bRes.status === 'fulfilled' && Array.isArray(bRes.value.data)) {
      activeExchanges.push('Binance Vision');
      directSourceHealthMap.set('binance_spot', {
        id: 'binance_spot',
        name: 'Binance Spot (Edge Sync)',
        role: 'Sổ giá & Thanh khoản trực tiếp',
        status: 'ONLINE',
        latencyMs: bRes.value.latencyMs,
        lastUpdatedAt: now,
        recordsCount: bRes.value.data.length,
      });
    } else {
      directSourceHealthMap.set('binance_spot', {
        id: 'binance_spot',
        name: 'Binance Spot (Edge Sync)',
        role: 'Sổ giá & Thanh khoản trực tiếp',
        status: 'OFFLINE',
        latencyMs: 0,
        lastUpdatedAt: now,
      });
    }

    const bybitMap = new Map<string, BybitSpotTicker>();
    if (byRes.status === 'fulfilled' && Array.isArray(byRes.value.data.result?.list)) {
      activeExchanges.push('Bybit');
      for (const item of byRes.value.data.result.list) {
        if (item.symbol?.endsWith('USDT')) {
          bybitMap.set(item.symbol, item);
        }
      }
      directSourceHealthMap.set('bybit_spot', {
        id: 'bybit_spot',
        name: 'Bybit Spot (Edge Sync)',
        role: 'Đối chiếu giá trực tiếp',
        status: 'ONLINE',
        latencyMs: byRes.value.latencyMs,
        lastUpdatedAt: now,
        recordsCount: bybitMap.size,
      });
    } else {
      directSourceHealthMap.set('bybit_spot', {
        id: 'bybit_spot',
        name: 'Bybit Spot (Edge Sync)',
        role: 'Đối chiếu giá trực tiếp',
        status: 'OFFLINE',
        latencyMs: 0,
        lastUpdatedAt: now,
      });
    }

    const baseList: Array<{
      symbol: string;
      price: number;
      changePct: number;
      high: number;
      low: number;
      volQuote: number;
      volBase: number;
      bid: number;
      ask: number;
      primaryVenue: 'Binance' | 'Bybit' | 'OKX' | 'CoinPaprika';
    }> = [];

    if (bRes.status === 'fulfilled' && Array.isArray(bRes.value.data)) {
      for (const t of bRes.value.data) {
        if (!t.symbol?.endsWith('USDT')) continue;
        baseList.push({
          symbol: t.symbol,
          price: Number(t.lastPrice),
          changePct: Number(t.priceChangePercent),
          high: Number(t.highPrice),
          low: Number(t.lowPrice),
          volQuote: Number(t.quoteVolume),
          volBase: Number(t.volume),
          bid: Number(t.bidPrice),
          ask: Number(t.askPrice),
          primaryVenue: 'Binance',
        });
      }
    } else if (bybitMap.size > 0) {
      for (const t of bybitMap.values()) {
        baseList.push({
          symbol: t.symbol,
          price: Number(t.lastPrice),
          changePct: Number(t.price24hPcnt) * 100,
          high: Number(t.highPrice24h),
          low: Number(t.lowPrice24h),
          volQuote: Number(t.turnover24h),
          volBase: Number(t.volume24h),
          bid: Number(t.bid1Price),
          ask: Number(t.ask1Price),
          primaryVenue: 'Bybit',
        });
      }
    }

    // Stage-3 mobile carrier resilience: OKX Spot -> CoinPaprika top tickers
    if (baseList.length === 0) {
      const [okxRes, cpRes] = await Promise.allSettled([
        fetchPublicJson<{ data?: OkxSpotTicker[] }>(
          'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
          7500
        ),
        fetchPublicJson<CoinPaprikaTicker[]>('https://api.coinpaprika.com/v1/tickers?limit=80', 7500),
      ]);

      if (okxRes.status === 'fulfilled' && Array.isArray(okxRes.value.data?.data)) {
        activeExchanges.push('OKX');
        for (const item of okxRes.value.data.data) {
          if (!item.instId?.endsWith('-USDT')) continue;
          const symbol = item.instId.replace('-', '');
          const last = Number(item.last);
          const open = Number(item.open24h);
          const chg = open > 0 ? ((last - open) / open) * 100 : 0;
          baseList.push({
            symbol,
            price: last,
            changePct: Number(chg.toFixed(2)),
            high: Number(item.high24h) || last,
            low: Number(item.low24h) || last,
            volQuote: Number(item.volCcy24h) || 0,
            volBase: Number(item.vol24h) || 0,
            bid: Number(item.bidPx) || last,
            ask: Number(item.askPx) || last,
            primaryVenue: 'OKX',
          });
        }
        directSourceHealthMap.set('okx_spot', {
          id: 'okx_spot',
          name: 'OKX Spot (Edge Failover)',
          role: 'Nguồn dự phòng trực tiếp khi Binance/Bybit bị chặn',
          status: 'ONLINE',
          latencyMs: okxRes.value.latencyMs,
          lastUpdatedAt: now,
          recordsCount: baseList.length,
        });
      } else if (cpRes.status === 'fulfilled' && Array.isArray(cpRes.value.data)) {
        activeExchanges.push('CoinPaprika');
        for (const item of cpRes.value.data) {
          const usd = item.quotes?.USD;
          if (!usd || !Number.isFinite(usd.price) || usd.price <= 0) continue;
          const sym = item.symbol.toUpperCase();
          if (sym === 'USDT' || sym === 'USDC' || sym === 'DAI' || sym === 'FDUSD') continue;
          const volQuote =
            Number.isFinite(usd.volume_24h) && usd.volume_24h > 0 ? usd.volume_24h : 0;
          baseList.push({
            symbol: `${sym}USDT`,
            price: usd.price,
            changePct: Number((usd.percent_change_24h ?? 0).toFixed(2)),
            high: usd.price,
            low: usd.price,
            volQuote,
            volBase: usd.price > 0 && volQuote > 0 ? volQuote / usd.price : 0,
            bid: usd.price,
            ask: usd.price,
            primaryVenue: 'CoinPaprika',
          });
        }
        directSourceHealthMap.set('coinpaprika_tickers', {
          id: 'coinpaprika_tickers',
          name: 'CoinPaprika Aggregator (Edge)',
          role: 'Nguồn thị trường tổng hợp dự phòng',
          status: 'ONLINE',
          latencyMs: cpRes.value.latencyMs,
          lastUpdatedAt: now,
          recordsCount: baseList.length,
        });
      }
    }

    if (activeExchanges.length === 0 || baseList.length === 0) {
      throw new Error('Không thể kết nối trực tiếp tới sàn giao dịch (Binance/Bybit/OKX).');
    }

    const outlierSymbols: string[] = [];
    let maxSpreadBps = 0;

    const tickers: MarketTicker[] = baseList
      .filter((base) => {
        if (!Number.isFinite(base.price) || base.price <= 0 || base.volQuote <= 1_000_000) {
          return false;
        }
        return !isStablecoinPair(base.symbol, base.price, base.high, base.low);
      })
      .map((base): MarketTicker => {
        const spreadPct =
          base.price > 0 && base.bid > 0 && base.ask > 0
            ? ((base.ask - base.bid) / base.price) * 100
            : 0;

        if (base.primaryVenue === 'CoinPaprika') {
          return {
            symbol: base.symbol,
            baseAsset: base.symbol.replace('USDT', ''),
            quoteAsset: 'USDT',
            exchange: 'CoinPaprika (Edge Failover)',
            marketType: 'SPOT',
            receiveTimestamp: now,
            sourceTimestamp: now,
            price: base.price,
            priceChange24hPct: base.changePct,
            high24h: base.high,
            low24h: base.low,
            volume24hQuote: base.volQuote,
            volume24hBase: base.volBase,
            spreadPct: Number(spreadPct.toFixed(4)),
            consensusSources: 1,
            crossExchangeSpreadBps: 0,
            venuePrices: {},
          };
        }

        const quotes: VenuePriceQuote[] = [{ venue: base.primaryVenue, price: base.price }];
        if (base.primaryVenue !== 'Bybit') {
          const by = bybitMap.get(base.symbol);
          if (by) quotes.push({ venue: 'Bybit', price: Number(by.lastPrice) });
        }
        const fused = fuseExchangePrices(quotes);
        if (fused.hasOutlier) outlierSymbols.push(base.symbol);
        if (fused.spreadBps > maxSpreadBps && base.volQuote > 10_000_000) {
          maxSpreadBps = fused.spreadBps;
        }

        return {
          symbol: base.symbol,
          baseAsset: base.symbol.replace('USDT', ''),
          quoteAsset: 'USDT',
          exchange: `${fused.acceptedVenues.join(' + ')} (Edge Sync)`,
          marketType: 'SPOT',
          receiveTimestamp: now,
          sourceTimestamp: now,
          price: fused.consensusPrice || base.price,
          priceChange24hPct: base.changePct,
          high24h: base.high,
          low24h: base.low,
          volume24hQuote: base.volQuote,
          volume24hBase: base.volBase,
          spreadPct: Number(spreadPct.toFixed(4)),
          consensusSources: fused.acceptedVenues.length,
          crossExchangeSpreadBps: fused.spreadBps,
          venuePrices: fused.venuePrices,
        };
      })
      .sort((a, b) => b.volume24hQuote - a.volume24hQuote);

    const quality = buildEdgeDataQuality(
      `${activeExchanges.join(' · ')} (Edge Sync)`,
      now,
      Date.now() - t0,
      Math.min(100, Math.round((activeExchanges.length / 2) * 90 + 10)),
      warnings,
      {
        consensusExchanges: activeExchanges,
        crossExchangeSpreadBps: maxSpreadBps,
        outlierSymbols: outlierSymbols.slice(0, 8),
        hasOutliers: outlierSymbols.length > 0,
      }
    );

    cachedTickers = { tickers, quality, ts: now };
    return { tickers, quality };
  });
}

const BYBIT_INTERVAL_MAP: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
  '1w': 'W',
};

const OKX_INTERVAL_MAP: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1Dutc',
  '1w': '1Wutc',
};

function buildKlineResult(
  symbol: string,
  interval: Timeframe,
  raw: OHLCV[],
  source: string,
  latencyMs: number,
  safeLimit: number,
  capCompleteness = 100
) {
  const report = validateOHLCVSeries(raw, interval, { expectedBars: safeLimit });
  if (report.validCandles.length < 10) {
    return null;
  }
  return {
    symbol,
    timeframe: interval,
    candles: report.validCandles,
    quality: buildEdgeDataQuality(
      source,
      Date.now(),
      latencyMs,
      Math.min(capCompleteness, report.completenessPct),
      report.warnings,
      {
        timeframe: interval,
        hasMissingValues: report.hasMissingValues,
        hasOutliers: report.hasOutliers,
        invalidBarsRemoved: report.invalidBarsRemoved,
        corruptBarsRemoved: report.corruptBarsRemoved,
        outlierCount: report.outlierCount,
        verifiedHighVolatilityBars: report.verifiedHighVolatilityBars,
        gapCount: report.gapCount,
        missingGapBars: report.missingGapBars,
        integrityClassification: report.integrityClassification,
        isIntegrityVerified: report.isIntegrityVerified,
      }
    ),
  };
}

export async function fetchDirectKlines(
  symbol: string,
  interval: Timeframe,
  limit = 120
): Promise<{ symbol: string; timeframe: Timeframe; candles: OHLCV[]; quality: DataQualityReport }> {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = `edge:klines:${safeSym}:${interval}:${limit}`;

  return edgeCoalescer.run(key, async () => {
    const safeLimit = Math.min(500, Math.max(20, limit));
    const binanceHosts =
      preferredBinanceHost === 'https://data-api.binance.vision'
        ? ['https://data-api.binance.vision', 'https://api.binance.com']
        : ['https://api.binance.com', 'https://data-api.binance.vision'];

    const venuesOrder: Array<'binance' | 'bybit' | 'okx'> =
      preferredKlineVenue === 'bybit'
        ? ['bybit', 'binance', 'okx']
        : preferredKlineVenue === 'okx'
        ? ['okx', 'bybit', 'binance']
        : ['binance', 'bybit', 'okx'];

    for (const venue of venuesOrder) {
      if (venue === 'binance') {
        for (const host of binanceHosts) {
          try {
            const { data, latencyMs } = await fetchPublicJson<
              Array<[number, string, string, string, string, string, number?, string?, number?, string?, string?]>
            >(`${host}/api/v3/klines?symbol=${safeSym}&interval=${interval}&limit=${safeLimit}`, 7000);
            const raw: OHLCV[] = data.map((k) => ({
              time: k[0],
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]),
              quoteVolume: k[7] !== undefined ? Number(k[7]) : undefined,
              takerBuyQuoteVolume: k[10] !== undefined ? Number(k[10]) : undefined,
            }));
            const built = buildKlineResult(safeSym, interval, raw, 'Binance Edge Klines', latencyMs, safeLimit);
            if (built) {
              preferredBinanceHost = host as typeof preferredBinanceHost;
              preferredKlineVenue = 'binance';
              return built;
            }
          } catch {
            // Try next host/venue
          }
        }
      } else if (venue === 'bybit') {
        try {
          const bybitTf = BYBIT_INTERVAL_MAP[interval] || '60';
          const { data, latencyMs } = await fetchPublicJson<{
            result?: { list?: Array<[string, string, string, string, string, string]> };
          }>(
            `https://api.bybit.com/v5/market/kline?category=spot&symbol=${safeSym}&interval=${bybitTf}&limit=${Math.min(200, safeLimit)}`,
            7000
          );
          const list = data.result?.list || [];
          const raw: OHLCV[] = [...list].reverse().map((k) => ({
            time: Number(k[0]),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
          }));
          const built = buildKlineResult(safeSym, interval, raw, 'Bybit Edge Klines', latencyMs, safeLimit, 95);
          if (built) {
            preferredKlineVenue = 'bybit';
            return built;
          }
        } catch {
          // Try next venue
        }
      } else if (venue === 'okx') {
        try {
          const okxTf = OKX_INTERVAL_MAP[interval] || '1H';
          const instId = safeSym.endsWith('USDT') ? `${safeSym.slice(0, -4)}-USDT` : safeSym;
          const { data, latencyMs } = await fetchPublicJson<{
            data?: Array<[string, string, string, string, string, string, string?]>;
          }>(
            `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${okxTf}&limit=${Math.min(200, safeLimit)}`,
            7000
          );
          const list = data.data || [];
          const raw: OHLCV[] = [...list].reverse().map((k) => ({
            time: Number(k[0]),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
            quoteVolume: k[6] !== undefined ? Number(k[6]) : undefined,
          }));
          const built = buildKlineResult(safeSym, interval, raw, 'OKX Edge Klines', latencyMs, safeLimit, 92);
          if (built) {
            preferredKlineVenue = 'okx';
            return built;
          }
        } catch {
          // Exhausted Edge venues
        }
      }
    }

    throw new Error(`Không có dữ liệu nến Edge cho ${safeSym}`);
  });
}

let cachedGlobal: { data: GlobalMarketOverview; ts: number } | null = null;

export async function fetchDirectGlobalOverview(): Promise<GlobalMarketOverview> {
  if (cachedGlobal && Date.now() - cachedGlobal.ts < 45_000) {
    return cachedGlobal.data;
  }

  return edgeCoalescer.run('edge:global', async () => {
    const t0 = Date.now();
    const [cpRes, cgRes, fngRes, mempoolRes] = await Promise.allSettled([
      fetchPublicJson<{
        market_cap_usd: number;
        volume_24h_usd: number;
        bitcoin_dominance_percentage: number;
        market_cap_change_24h: number;
      }>('https://api.coinpaprika.com/v1/global', 5000),
      fetchPublicJson<{
        data?: {
          total_market_cap?: { usd?: number };
          total_volume?: { usd?: number };
          market_cap_percentage?: { btc?: number; eth?: number };
          market_cap_change_percentage_24h_usd?: number;
        };
      }>('https://api.coingecko.com/api/v3/global', 4500),
      fetchPublicJson<{ data?: Array<{ value: string; value_classification: string }> }>(
        'https://api.alternative.me/fng/?limit=1',
        4500
      ),
      fetchPublicJson<{ fastestFee?: number }>('https://mempool.space/api/v1/fees/recommended', 4000),
    ]);

    const now = Date.now();
    let totalMarketCapUsd = 0;
    let totalVolume24hUsd = 0;
    let btcDominance = 0;
    let ethDominance = 0;
    let marketCapChange24hPct = 0;
    const sources: string[] = [];

    if (cgRes.status === 'fulfilled' && cgRes.value.data?.data) {
      const d = cgRes.value.data.data;
      totalMarketCapUsd = d.total_market_cap?.usd ?? 0;
      totalVolume24hUsd = d.total_volume?.usd ?? 0;
      btcDominance = d.market_cap_percentage?.btc ?? 0;
      ethDominance = d.market_cap_percentage?.eth ?? 0;
      marketCapChange24hPct = d.market_cap_change_percentage_24h_usd ?? 0;
      sources.push('CoinGecko');
      directSourceHealthMap.set('coingecko_global', {
        id: 'coingecko_global',
        name: 'CoinGecko Global (Edge)',
        role: 'Vốn hóa & Dominance toàn thị trường',
        status: 'ONLINE',
        latencyMs: cgRes.value.latencyMs,
        lastUpdatedAt: now,
      });
    }

    if (cpRes.status === 'fulfilled' && cpRes.value.data?.market_cap_usd) {
      const cp = cpRes.value.data;
      sources.push('CoinPaprika');
      directSourceHealthMap.set('coinpaprika_global', {
        id: 'coinpaprika_global',
        name: 'CoinPaprika Global (Edge)',
        role: 'Vốn hóa dự phòng tốc độ cao',
        status: 'ONLINE',
        latencyMs: cpRes.value.latencyMs,
        lastUpdatedAt: now,
      });
      if (totalMarketCapUsd <= 0) {
        totalMarketCapUsd = cp.market_cap_usd;
        totalVolume24hUsd = cp.volume_24h_usd;
        btcDominance = cp.bitcoin_dominance_percentage;
        marketCapChange24hPct = cp.market_cap_change_24h;
      }
    }

    let fearGreedValue: number | null = null;
    let fearGreedLabel = 'Chưa có dữ liệu';
    if (fngRes.status === 'fulfilled' && fngRes.value.data?.data?.[0]) {
      fearGreedValue = Number(fngRes.value.data.data[0].value);
      const cls = fngRes.value.data.data[0].value_classification.toLowerCase();
      fearGreedLabel = cls.includes('extreme fear')
        ? 'Sợ hãi cực độ'
        : cls.includes('fear')
        ? 'Sợ hãi'
        : cls.includes('extreme greed')
        ? 'Tham lam cực độ'
        : cls.includes('greed')
        ? 'Tham lam'
        : 'Trung tính';
      sources.push('Alternative.me');
      directSourceHealthMap.set('alternative_fng', {
        id: 'alternative_fng',
        name: 'Alternative.me F&G (Edge)',
        role: 'Chỉ số Tâm lý Tham lam / Sợ hãi',
        status: 'ONLINE',
        latencyMs: fngRes.value.latencyMs,
        lastUpdatedAt: now,
      });
    }

    const btcMempoolFastFeeSat =
      mempoolRes.status === 'fulfilled' && typeof mempoolRes.value.data.fastestFee === 'number'
        ? mempoolRes.value.data.fastestFee
        : null;
    if (btcMempoolFastFeeSat !== null) {
      sources.push('Mempool');
      directSourceHealthMap.set('btc_onchain', {
        id: 'btc_onchain',
        name: 'Mempool.space (Edge)',
        role: 'Phí mạng Bitcoin thực tế',
        status: 'ONLINE',
        latencyMs: mempoolRes.status === 'fulfilled' ? mempoolRes.value.latencyMs : 0,
        lastUpdatedAt: now,
      });
    }

    const total3MarketCapUsd =
      totalMarketCapUsd > 0
        ? totalMarketCapUsd * Math.max(0, 1 - (btcDominance + ethDominance) / 100)
        : 0;

    const overview: GlobalMarketOverview = {
      totalMarketCapUsd,
      totalVolume24hUsd,
      btcDominance: Number(btcDominance.toFixed(2)),
      ethDominance: Number(ethDominance.toFixed(2)),
      total3MarketCapUsd,
      marketCapChange24hPct: Number(marketCapChange24hPct.toFixed(2)),
      fearGreedValue,
      fearGreedLabel,
      altcoinSeasonScore:
        btcDominance > 0 ? Math.max(0, Math.min(100, Math.round((65 - btcDominance) * 3.2))) : null,
      btcMempoolFastFeeSat,
      btcHashrateEh: null,
      btcTx24h: null,
      onChainConnected: btcMempoolFastFeeSat !== null,
      onChainNote:
        btcMempoolFastFeeSat !== null
          ? 'Đồng bộ trực tiếp Mempool.space & đa sàn công khai.'
          : 'Đang đồng bộ trực tiếp đa sàn công khai.',
      dataQuality: buildEdgeDataQuality(
        sources.join(' · ') || 'Edge Global Sync',
        now,
        Date.now() - t0,
        (totalMarketCapUsd > 0 ? 50 : 0) + (fearGreedValue !== null ? 30 : 0) + (btcMempoolFastFeeSat !== null ? 20 : 0)
      ),
    };

    cachedGlobal = { data: overview, ts: now };
    return overview;
  });
}

function buildEmptyGlobalFallback(now: number): GlobalMarketOverview {
  return {
    totalMarketCapUsd: 0,
    totalVolume24hUsd: 0,
    btcDominance: 0,
    ethDominance: 0,
    total3MarketCapUsd: 0,
    marketCapChange24hPct: 0,
    fearGreedValue: null,
    fearGreedLabel: 'Chưa có dữ liệu',
    altcoinSeasonScore: null,
    btcMempoolFastFeeSat: null,
    btcHashrateEh: null,
    btcTx24h: null,
    onChainConnected: false,
    onChainNote: 'Đang đồng bộ trực tiếp đa sàn công khai.',
    dataQuality: buildEdgeDataQuality('Edge Sync', now, 0, 0),
  };
}

async function fetchDirectBootstrap() {
  const prevBootstrap = await readSyncSnapshot<{
    overview?: {
      tickersCount?: number;
      btcTicker?: MarketTicker | null;
      ethTicker?: MarketTicker | null;
      global?: GlobalMarketOverview | null;
      regime?: MarketRegimeResult | null;
      dataQuality?: DataQualityReport | null;
      scannerRows?: ScannerRow[];
      advancingPct?: number;
    };
    signals?: unknown[];
    stats?: unknown;
    debates?: unknown[];
    news?: NewsItem[];
    macro?: unknown;
  }>('/api/bootstrap', 48 * 3_600_000);

  const [tickersSettled, globalSettled, btcKlinesSettled] = await Promise.allSettled([
    fetchDirectMultiExchangeTickers(),
    fetchDirectGlobalOverview(),
    fetchDirectKlines('BTCUSDT', '1h', 120),
  ]);

  if (tickersSettled.status !== 'fulfilled') {
    if (prevBootstrap?.data?.overview) {
      return prevBootstrap.data;
    }
    throw tickersSettled.reason;
  }

  const { tickers, quality } = tickersSettled.value;
  const global =
    globalSettled.status === 'fulfilled'
      ? globalSettled.value
      : prevBootstrap?.data?.overview?.global ?? buildEmptyGlobalFallback(Date.now());
  const btcKlines = btcKlinesSettled.status === 'fulfilled' ? btcKlinesSettled.value : null;

  const topTickers = tickers.slice(0, 60);
  const btcTicker = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
  const ethTicker = tickers.find((t) => t.symbol === 'ETHUSDT') || null;

  // Fetch klines for top 6 coins in parallel so Edge Scanner & Vol/ATR stats stay real
  const top6 = topTickers.slice(0, 6);
  const klineMap = new Map<string, OHLCV[]>();
  const top6Res = await Promise.allSettled(top6.map((t) => fetchDirectKlines(t.symbol, '1h', 48)));
  top6.forEach((t, idx) => {
    const r = top6Res[idx];
    if (r.status === 'fulfilled') klineMap.set(t.symbol, r.value.candles);
  });

  const scannerRows: ScannerRow[] = topTickers.map((t) => {
    const candles = klineMap.get(t.symbol);
    const rangePct = t.low24h > 0 ? ((t.high24h - t.low24h) / t.low24h) * 100 : 0;
    const posInRange = t.high24h > t.low24h ? (t.price - t.low24h) / (t.high24h - t.low24h) : 0.5;
    const liquidityScore = Math.min(100, Math.round(Math.log10(Math.max(1e6, t.volume24hQuote)) * 12 - 60));

    let trend1h: ScannerRow['trend1h'] =
      t.priceChange24hPct > 2.2 ? 'TĂNG' : t.priceChange24hPct < -2.2 ? 'GIẢM' : 'ĐI NGANG';
    let rsi14 = Math.round(35 + posInRange * 35);
    let breakoutScore = Math.round(posInRange * 70 + Math.max(0, t.priceChange24hPct) * 2.5);
    let momentumScore = Math.round(50 + t.priceChange24hPct * 4);
    let preliminaryBias: ScannerRow['preliminaryBias'] = 'WAIT';
    let confidenceEstimate = 48;
    let atr1hPct: number | undefined;
    let priceStdDev24hPct: number | undefined;
    let volatilitySource: ScannerRow['volatilitySource'] = 'RANGE_ESTIMATE';

    if (candles && candles.length >= 25) {
      const split = splitClosedAndLiveCandle(candles, '1h');
      const closedCandles = split.analysisCandles.length >= 20 ? split.analysisCandles : candles;
      const tech = analyzeTechnicals(closedCandles, '1h');
      const volStat = computeCoinPriceStdDev24h(closedCandles, t);
      atr1hPct = Number(tech.atrPct.toFixed(2));
      priceStdDev24hPct = volStat.priceStdDevPct;
      volatilitySource = 'KLINE_EXACT';
      rsi14 = Math.round(tech.rsi14);
      trend1h = tech.trendScore >= 20 ? 'TĂNG' : tech.trendScore <= -20 ? 'GIẢM' : 'ĐI NGANG';
      breakoutScore = Math.min(100, Math.max(0, Math.round(50 + tech.trendScore * 0.45)));
      momentumScore = Math.min(100, Math.max(0, Math.round(50 + tech.trendScore * 0.5)));
      preliminaryBias = tech.trendScore >= 28 ? 'LONG' : tech.trendScore <= -28 ? 'SHORT' : 'WAIT';
      confidenceEstimate = Math.min(80, Math.max(35, Math.round(45 + Math.abs(tech.trendScore) * 0.35)));
    }

    const coinQuality = evaluateCoinQuality({
      ticker: t,
      marketCapDirAvailable: false,
      candles,
      futuresFeedOnline: false,
    });

    const riskFlag: ScannerRow['riskFlag'] =
      coinQuality.isJunk || rangePct > 11 ? 'CAO' : rangePct > 5.5 ? 'TRUNG BÌNH' : 'THẤP';

    return {
      ticker: t,
      trend1h,
      rsi14,
      volatilityPct: Number(rangePct.toFixed(2)),
      breakoutScore: Math.min(100, Math.max(0, breakoutScore)),
      momentumScore: Math.min(100, Math.max(0, momentumScore)),
      liquidityScore: Math.max(15, liquidityScore),
      preliminaryBias,
      confidenceEstimate,
      riskFlag,
      atr1hPct,
      priceStdDev24hPct,
      volatilitySource,
      coinQuality,
    };
  });

  const nonJunk = scannerRows.filter((r) => !r.coinQuality?.isJunk);
  const breadthList = nonJunk.length > 0 ? nonJunk : scannerRows;
  const advancing = breadthList.filter((r) => r.ticker.priceChange24hPct > 0).length;
  const advancingPct = breadthList.length > 0 ? Number(((advancing / breadthList.length) * 100).toFixed(1)) : 50;

  const fundingValues = topTickers
    .map((t) => t.fundingRate)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgFundingRate =
    fundingValues.length > 0
      ? fundingValues.reduce((a, b) => a + b, 0) / fundingValues.length
      : null;

  let regime: MarketRegimeResult;
  if (btcKlines && btcKlines.candles.length >= 25) {
    const btcSplit = splitClosedAndLiveCandle(btcKlines.candles, '1h');
    const btcAnalysis = btcSplit.analysisCandles.length >= 25 ? btcSplit.analysisCandles : btcKlines.candles;
    const btcTech = analyzeTechnicals(btcAnalysis, '1h');
    const btcQuant = analyzeQuantMetrics(btcAnalysis, '1h', btcAnalysis);
    regime = detectMarketRegime({
      btcTech,
      btcQuant,
      global,
      avgFundingRate,
      advancingPct,
    });
  } else {
    regime = prevBootstrap?.data?.overview?.regime ?? {
      primaryRegime:
        advancingPct >= 60
          ? 'Xu hướng tăng (Bull)'
          : advancingPct <= 35
          ? 'Xu hướng giảm (Bear)'
          : 'Đi ngang (Sideways)',
      volatilityState: 'Biến động trung bình',
      riskAppetite: advancingPct >= 60 ? 'Risk-On' : advancingPct <= 35 ? 'Risk-Off' : 'Trung tính',
      recommendedStrategy: 'Đang đồng bộ nến 1H đa sàn để hoàn tất chuẩn đoán Regime',
      positionSizeMultiplier: 0.75,
      summaryVi: `Độ rộng thị trường đạt ${advancingPct}% đồng tăng trong lúc đồng bộ nến 1H đa sàn.`,
      factors: [
        {
          name: 'Độ rộng thị trường',
          value: `${advancingPct}% tăng`,
          status: advancingPct >= 55 ? 'TÍCH CỰC' : advancingPct <= 40 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
        },
      ],
    };
  }

  const priceMap: Record<string, number> = {};
  for (const r of scannerRows) priceMap[r.ticker.symbol] = r.ticker.price;
  if (btcTicker) priceMap.BTCUSDT = btcTicker.price;
  if (ethTicker) priceMap.ETHUSDT = ethTicker.price;

  const emptyPaper = { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] };

  const earlyAlpha = computeEarlyAlphaSnapshot({
    tickers: topTickers,
    scannerRows,
    streamHealth: Array.from(directSourceHealthMap.values()),
  });

  return {
    overview: {
      tickersCount: tickers.length,
      btcTicker,
      ethTicker,
      global,
      regime,
      dataQuality: quality,
      scannerRows,
      earlyAlpha,
      advancingPct,
    },
    signals: prevBootstrap?.data?.signals ?? [],
    stats: prevBootstrap?.data?.stats ?? null,
    debates: prevBootstrap?.data?.debates ?? [],
    news: prevBootstrap?.data?.news ?? [],
    macro: prevBootstrap?.data?.macro ?? null,
    portfolio: {
      positions: [],
      accountEquityUsd: 10000,
      priceMap,
      riskSummary: analyzePortfolioRisk([], priceMap, 10000),
    },
    paperTrading: {
      account: emptyPaper,
      summary: computePaperAccountSummary(emptyPaper),
    },
    priceAlertRules: [],
    alerts: [],
    sourcesHealth: Array.from(directSourceHealthMap.values()),
    edgeFallback: true,
  };
}

/**
 * Attempts real direct public-exchange client computation for read-only `/api/*` endpoints
 * when backend proxy returns 404 ("The page could not be found") or gateway timeout.
 * Never invents fake data; preserves closed-candle & integrity gates.
 */
export async function tryDirectMarketFallback<T>(url: string): Promise<T | null> {
  const [pathname, rawQuery = ''] = url.split('?');
  const params = new URLSearchParams(rawQuery);

  if (pathname === '/api/bootstrap') {
    return (await fetchDirectBootstrap()) as unknown as T;
  }

  if (pathname === '/api/health') {
    await Promise.allSettled([fetchDirectMultiExchangeTickers(), fetchDirectGlobalOverview()]);
    return {
      status: 'ok',
      timestamp: Date.now(),
      geminiConfigured: false,
      sourcesHealth: Array.from(directSourceHealthMap.values()),
      edgeFallback: true,
    } as unknown as T;
  }

  if (pathname.startsWith('/api/market/klines/')) {
    const symbol = decodeURIComponent(pathname.replace('/api/market/klines/', ''));
    const tf = (params.get('timeframe') as Timeframe) || '15m';
    const limit = Number(params.get('limit') || 84);
    return (await fetchDirectKlines(symbol, tf, limit)) as unknown as T;
  }

  if (pathname.startsWith('/api/market/coin/')) {
    const rawSym = decodeURIComponent(pathname.replace('/api/market/coin/', '')).toUpperCase();
    const symbol = rawSym.endsWith('USDT') ? rawSym : `${rawSym}USDT`;
    const tf = (params.get('timeframe') as Timeframe) || '1h';
    const higherTf: Timeframe =
      tf === '1m' || tf === '5m' ? '15m' : tf === '15m' || tf === '30m' ? '1h' : tf === '1h' ? '4h' : '1d';

    const [{ tickers, quality: tickerQuality }, kRes, hRes, btcRes, global] = await Promise.all([
      fetchDirectMultiExchangeTickers(),
      fetchDirectKlines(symbol, tf, 200),
      fetchDirectKlines(symbol, higherTf, 120),
      symbol !== 'BTCUSDT' ? fetchDirectKlines('BTCUSDT', tf, 200).catch(() => null) : Promise.resolve(null),
      fetchDirectGlobalOverview(),
    ]);

    const foundTicker = tickers.find((tk) => tk.symbol === symbol);
    const lastCandle = kRes.candles[kRes.candles.length - 1];
    const price = foundTicker?.price || lastCandle?.close || 0;
    const syncedCandles =
      price > 0 && kRes.candles.length > 0
        ? applyLiveTickToCandles(kRes.candles, price, tf, Date.now(), 260)
        : kRes.candles;

    const primarySplit = splitClosedAndLiveCandle(syncedCandles, tf);
    const analysisCandles = primarySplit.analysisCandles;
    const higherSplit =
      hRes.candles.length >= 25 ? splitClosedAndLiveCandle(hRes.candles, higherTf) : null;

    const ticker: MarketTicker = foundTicker ?? {
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      exchange: 'Binance · Bybit (Edge Sync)',
      marketType: 'SPOT',
      price,
      priceChange24hPct: 0,
      high24h: lastCandle?.high || price,
      low24h: lastCandle?.low || price,
      volume24hQuote: (lastCandle?.volume || 0) * price,
      volume24hBase: lastCandle?.volume || 0,
    };

    const primaryTech = analyzeTechnicals(analysisCandles, tf);
    const higherTech = higherSplit ? analyzeTechnicals(higherSplit.analysisCandles, higherTf) : undefined;
    const btcAnalysisCandles =
      btcRes && btcRes.candles.length >= 25
        ? splitClosedAndLiveCandle(btcRes.candles, tf).analysisCandles
        : btcRes?.candles;
    const quant = analyzeQuantMetrics(
      analysisCandles,
      tf,
      symbol === 'BTCUSDT' ? analysisCandles : btcAnalysisCandles
    );
    const liquidity = analyzeLiquidityAndSMC(analysisCandles);
    const cvdLiquidation = computeCvdAndLiquidationMap({
      spotCandles: analysisCandles,
      perpCandles: [],
      liquidity,
      currentPrice: price,
      spotSource: kRes.quality.source,
      perpSource: 'Không có dữ liệu Perp ở chế độ Edge',
    });
    const coinQuality = evaluateCoinQuality({
      ticker,
      marketCapDirAvailable: false,
      candles: analysisCandles,
      futuresFeedOnline: false,
    });

    const coinSpreadBps = ticker.crossExchangeSpreadBps ?? tickerQuality.crossExchangeSpreadBps ?? 0;
    const crossExchangeAnomaly = coinSpreadBps > 150;
    const combinedQuality: DataQualityReport = {
      ...kRes.quality,
      completenessPct: Math.min(kRes.quality.completenessPct, tickerQuality.completenessPct),
      consensusExchanges: tickerQuality.consensusExchanges,
      crossExchangeSpreadBps: coinSpreadBps,
      integrityClassification: crossExchangeAnomaly
        ? 'CROSS_EXCHANGE_ANOMALY'
        : kRes.quality.integrityClassification,
      isIntegrityVerified:
        kRes.quality.status !== 'ERROR' &&
        (kRes.quality.isIntegrityVerified ?? true) &&
        !crossExchangeAnomaly,
      timeframe: tf,
      candleConfirmationStatus: primarySplit.candleConfirmationStatus,
      sourcesHealth: Array.from(directSourceHealthMap.values()),
    };

    const preliminarySignal = buildDeterministicSignal({
      ticker,
      timeframe: tf,
      primaryTech,
      higherTech,
      quant,
      liquidity,
      dataQuality: combinedQuality,
      fearGreedValue: global.fearGreedValue,
      cvdLiquidation,
      coinQuality,
      candleCloseTime: primarySplit.lastClosedCandleTime,
    });

    return {
      ticker,
      timeframe: tf,
      higherTimeframe: higherTf,
      candles: syncedCandles,
      orderBook: null,
      microstructure: null,
      primaryTech,
      higherTech,
      quant,
      liquidity,
      global,
      macroContext: null,
      cvdLiquidation,
      coinQuality,
      preliminarySignal,
      relevantNews: [],
      dataQuality: combinedQuality,
    } as unknown as T;
  }

  if (pathname.startsWith('/api/market/volatility-forecast/')) {
    const symbol = decodeURIComponent(pathname.replace('/api/market/volatility-forecast/', '')).toUpperCase();
    const kRes = await fetchDirectKlines(symbol, '1h', 96);
    return buildQuantVolatilityForecast(
      symbol,
      kRes.candles,
      'Binance/Bybit Edge 1h',
      kRes.quality.isStale
    ) as unknown as T;
  }

  if (pathname === '/api/market/volatility-analysis-24h') {
    const limit = Math.min(12, Math.max(4, Number(params.get('limit') || 10)));
    const { tickers, quality } = await fetchDirectMultiExchangeTickers();
    const top = tickers.slice(0, limit);
    const klines = await Promise.allSettled(top.map((tk) => fetchDirectKlines(tk.symbol, '1h', 25)));
    const stats = top.map((tk, i) => {
      const res = klines[i];
      return computeCoinPriceStdDev24h(res.status === 'fulfilled' ? res.value.candles : [], tk);
    });
    return summarizeMarketVolatility24h(stats, `${quality.source} · Edge 1H Klines`) as unknown as T;
  }

  if (pathname === '/api/market/correlation-matrix') {
    const winParam = params.get('window');
    const window: CorrelationWindow = winParam === '24h' || winParam === '30d' ? winParam : '7d';
    const limit = Math.min(8, Math.max(4, Number(params.get('limit') || 8)));
    const { tickers, quality } = await fetchDirectMultiExchangeTickers();
    const top = tickers.slice(0, limit);
    const tf: Timeframe = window === '24h' ? '1h' : window === '30d' ? '1d' : '4h';
    const bars = window === '24h' ? 25 : window === '30d' ? 31 : 43;
    const klines = await Promise.allSettled(top.map((tk) => fetchDirectKlines(tk.symbol, tf, bars)));
    const seriesList = top.map((tk, i) => ({
      ticker: tk,
      candles: klines[i].status === 'fulfilled' ? klines[i].value.candles : [],
    }));
    return buildCorrelationMatrix(seriesList, window, `${quality.source} · Edge Klines`) as unknown as T;
  }

  if (pathname.startsWith('/api/market/long-term-forecast/')) {
    const rawSym = decodeURIComponent(pathname.replace('/api/market/long-term-forecast/', '')).toUpperCase();
    const symbol = rawSym.endsWith('USDT') ? rawSym : `${rawSym}USDT`;
    const mode: LongTermHorizonMode = params.get('mode')?.toUpperCase() === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const interval: '1d' | '1w' = mode === 'YEARLY' ? '1w' : '1d';
    const kRes = await fetchDirectKlines(symbol, interval, mode === 'YEARLY' ? 200 : 365);
    return buildLongTermRegressionForecast({
      symbol,
      mode,
      candles: kRes.candles,
      intervalUsed: interval,
      source: kRes.quality.source,
    }) as unknown as T;
  }

  if (pathname === '/api/market/heatmap') {
    const { tickers, quality } = await fetchDirectMultiExchangeTickers();
    let rawCoins: RawMarketCapCoin[] = [];
    let src = 'Edge Top Liquidity';
    try {
      const cp = await fetchPublicJson<
        Array<{
          id: string;
          symbol: string;
          name: string;
          rank: number;
          quotes?: { USD?: { price: number; volume_24h: number; market_cap: number; percent_change_24h: number } };
        }>
      >('https://api.coinpaprika.com/v1/tickers?limit=80', 5000);
      rawCoins = cp.data
        .filter((r) => r?.quotes?.USD && r.quotes.USD.market_cap > 0)
        .map((r, idx) => ({
          id: r.id,
          symbol: r.symbol.toUpperCase(),
          name: r.name,
          marketCapRank: r.rank || idx + 1,
          marketCapUsd: Number(r.quotes!.USD!.market_cap),
          price: Number(r.quotes!.USD!.price),
          priceChange24hPct: Number(r.quotes!.USD!.percent_change_24h ?? 0),
          volume24hUsd: Number(r.quotes!.USD!.volume_24h ?? 0),
        }));
      src = 'CoinPaprika + Edge Multi-Exchange';
    } catch {
      rawCoins = tickers.slice(0, 55).map((tk, idx) => ({
        id: tk.symbol.toLowerCase(),
        symbol: tk.baseAsset.toUpperCase(),
        name: tk.baseAsset.toUpperCase(),
        marketCapRank: idx + 1,
        marketCapUsd: 0,
        price: tk.price,
        priceChange24hPct: tk.priceChange24hPct,
        volume24hUsd: tk.volume24hQuote,
      }));
    }
    const resp: MarketHeatmapResponse = {
      coins: normalizeTop50HeatmapCoins(rawCoins, tickers),
      fetchedAt: Date.now(),
      source: src,
      dataQuality: quality,
    };
    return resp as unknown as T;
  }

  if (pathname === '/api/market/sentiment') {
    const [{ tickers }, global] = await Promise.all([
      fetchDirectMultiExchangeTickers(),
      fetchDirectGlobalOverview(),
    ]);
    const btc = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
    const eth = tickers.find((t) => t.symbol === 'ETHUSDT') || null;
    const adv = tickers.length > 0 ? (tickers.filter((t) => t.priceChange24hPct > 0).length / tickers.length) * 100 : 50;
    const prevBoot = await readSyncSnapshot<{ news?: NewsItem[] }>('/api/bootstrap', 24 * 3_600_000);
    return buildQuantMarketSentimentBaseline({
      global,
      btcTicker: btc,
      ethTicker: eth,
      advancingPct: adv,
      scannerRows: [],
      news: prevBoot?.data?.news ?? [],
    }) as unknown as T;
  }

  if (pathname === '/api/news/digest') {
    const prevBoot = await readSyncSnapshot<{ news?: NewsItem[] }>('/api/bootstrap', 24 * 3_600_000);
    const cachedNews = prevBoot?.data?.news ?? [];
    return {
      digest: buildDeterministicNewsDigest(cachedNews),
      news: cachedNews,
    } as unknown as T;
  }

  if (pathname === '/api/market/onchain-flow') {
    const [{ tickers }, global] = await Promise.all([
      fetchDirectMultiExchangeTickers(),
      fetchDirectGlobalOverview(),
    ]);
    const btc = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
    return buildFallbackOnChainSummary(btc, global) as unknown as T;
  }

  if (pathname === '/api/market/early-alpha') {
    const { tickers } = await fetchDirectMultiExchangeTickers();
    const limit = Math.min(24, Math.max(3, Number(params.get('limit') || 12)));
    return computeEarlyAlphaSnapshot({
      tickers: tickers.slice(0, 80),
      streamHealth: Array.from(directSourceHealthMap.values()),
      limit,
    }) as unknown as T;
  }

  if (pathname === '/api/signals/live-radar') {
    const tf = (params.get('timeframe') as Timeframe) || '1h';
    const higherTf: Timeframe = tf === '15m' ? '1h' : tf === '1h' ? '4h' : '1d';
    const [{ tickers }, global] = await Promise.all([
      fetchDirectMultiExchangeTickers(),
      fetchDirectGlobalOverview(),
    ]);
    const majors = tickers.slice(0, 8);
    const kRes = await Promise.allSettled(
      majors.map(async (tk) => {
        const [pRes, hRes] = await Promise.all([
          fetchDirectKlines(tk.symbol, tf, 120),
          fetchDirectKlines(tk.symbol, higherTf, 80),
        ]);
        return { tk, pRes, hRes };
      })
    );
    const candidates = kRes
      .filter((r): r is PromiseFulfilledResult<{ tk: MarketTicker; pRes: Awaited<ReturnType<typeof fetchDirectKlines>>; hRes: Awaited<ReturnType<typeof fetchDirectKlines>> }> => r.status === 'fulfilled')
      .map(({ value: { tk, pRes, hRes } }) => {
        const split = splitClosedAndLiveCandle(pRes.candles, tf);
        const hSplit = splitClosedAndLiveCandle(hRes.candles, higherTf);
        const tech = analyzeTechnicals(split.analysisCandles, tf);
        const hTech = hSplit.analysisCandles.length >= 25 ? analyzeTechnicals(hSplit.analysisCandles, higherTf) : undefined;
        const quant = analyzeQuantMetrics(split.analysisCandles, tf, split.analysisCandles);
        const liq = analyzeLiquidityAndSMC(split.analysisCandles);
        const quality: DataQualityReport = {
          ...pRes.quality,
          candleConfirmationStatus: split.candleConfirmationStatus,
        };
        const sig = buildDeterministicSignal({
          ticker: tk,
          timeframe: tf,
          primaryTech: tech,
          higherTech: hTech,
          quant,
          liquidity: liq,
          dataQuality: quality,
          fearGreedValue: global.fearGreedValue,
          candleCloseTime: split.lastClosedCandleTime,
        });
        return scoreAndRankRadarCandidate(sig, { macro: null });
      });
    return buildLiveRadarSummary(tf, candidates, 120, null) as unknown as T;
  }

  if (pathname.startsWith('/api/market/price-forecast/')) {
    const rawSym = decodeURIComponent(pathname.replace('/api/market/price-forecast/', '')).toUpperCase();
    const symbol = rawSym.endsWith('USDT') ? rawSym : `${rawSym}USDT`;
    const tf = (params.get('timeframe') as Timeframe) || '1h';
    const horizonSteps = Number(params.get('horizon') || 12);
    const kRes = await fetchDirectKlines(symbol, tf, 120);
    const split = splitClosedAndLiveCandle(kRes.candles, tf);
    const analysisCandles = split.analysisCandles.length >= 25 ? split.analysisCandles : kRes.candles;
    const tech = analyzeTechnicals(analysisCandles, tf);
    const quant = analyzeQuantMetrics(analysisCandles, tf, analysisCandles);
    const liquidity = analyzeLiquidityAndSMC(analysisCandles);
    return buildQuantPriceForecastBaseline({
      symbol,
      timeframe: tf,
      candles: analysisCandles,
      tech,
      quant,
      liquidity,
      horizonSteps: Number.isFinite(horizonSteps) ? horizonSteps : 12,
      source: kRes.quality.source,
      isStale: kRes.quality.isStale,
    }) as unknown as T;
  }

  if (pathname === '/api/market/trend-prediction') {
    const rawSym = String(params.get('symbol') || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const symbol = rawSym.endsWith('USDT') ? rawSym : `${rawSym}USDT`;
    const rawHor = String(params.get('horizon') || '24H').toUpperCase();
    const horizon = (rawHor in HORIZON_SPEC ? rawHor : '24H') as keyof typeof HORIZON_SPEC;
    const spec = HORIZON_SPEC[horizon];
    const [{ tickers, quality }, global, kPrimary, k1h, k4h] = await Promise.all([
      fetchDirectMultiExchangeTickers(),
      fetchDirectGlobalOverview(),
      fetchDirectKlines(symbol, spec.anchorTimeframe, 120),
      spec.anchorTimeframe !== '1h' ? fetchDirectKlines(symbol, '1h', 90).catch(() => null) : Promise.resolve(null),
      spec.anchorTimeframe !== '4h' ? fetchDirectKlines(symbol, '4h', 80).catch(() => null) : Promise.resolve(null),
    ]);
    const candlesByTf: Partial<Record<Timeframe, OHLCV[]>> = {
      [spec.anchorTimeframe]: kPrimary.candles,
    };
    if (k1h?.candles?.length) candlesByTf['1h'] = k1h.candles;
    if (k4h?.candles?.length) candlesByTf['4h'] = k4h.candles;
    const ticker = tickers.find((tk) => tk.symbol === symbol) || null;
    const btcTicker = tickers.find((tk) => tk.symbol === 'BTCUSDT') || tickers[0] || null;
    const advancingPct =
      tickers.length > 0
        ? (tickers.filter((tk) => tk.priceChange24hPct > 0).length / tickers.length) * 100
        : 50;

    return buildMarketTrendPrediction({
      symbol,
      horizon,
      candlesByTf,
      livePrice: ticker?.price,
      ticker,
      btcTicker,
      advancingPct,
      global,
      source: `${kPrimary.quality.source} · Edge Sync`,
      isStale: kPrimary.quality.isStale || quality.isStale,
    }) as unknown as T;
  }

  if (pathname === '/api/market/macro') {
    const prevBoot = await readSyncSnapshot<{ macro?: MacroContextSummary | null }>(
      '/api/bootstrap',
      24 * 3_600_000
    );
    if (prevBoot?.data?.macro) {
      return prevBoot.data.macro as unknown as T;
    }
    const unavailableMacro: MacroContextSummary = {
      dataAvailable: false,
      sourcesAvailableCount: 0,
      macroRegime: 'CHƯA ĐỦ DỮ LIỆU VĨ MÔ',
      macroScore: 50,
      dxy: null,
      us10y: null,
      sp500: null,
      treasuryAvgBillRatePct: null,
      etfProxies: [],
      etfTotalShareVolume: 0,
      etfTotalDollarVolumeUsd: 0,
      etfWeightedChange1dPct: 0,
      etfFlowVerdictVi: 'CHƯA KẾT NỐI ETF',
      etfCreationRedemptionFlow: {
        status: 'UNAVAILABLE',
        netSharesDelta: null,
        netFlowUsd: null,
        source: 'Chưa nối nguồn Issuer/Farside/SoSoValue',
        verified: false,
      },
      etfNetInflowOutflow: {
        status: 'UNAVAILABLE',
        netInflowUsd: null,
        noteVi: 'Chỉ có giá & khối lượng giao dịch thứ cấp — KHÔNG phải Net Creation/Redemption Inflow sơ cấp',
        verified: false,
      },
      etfNetInflows: {
        status: 'UNAVAILABLE',
        netInflowUsd: null,
        noteVi: 'Chưa nối nguồn phát hành sơ cấp (Farside/SoSoValue/Issuer) — Net Inflows = UNAVAILABLE',
        verified: false,
      },
      etfNetOutflows: {
        status: 'UNAVAILABLE',
        netOutflowUsd: null,
        noteVi: 'Chưa nối nguồn phát hành sơ cấp (Farside/SoSoValue/Issuer) — Net Outflows = UNAVAILABLE',
        verified: false,
      },
      etfAssetsUnderManagement: {
        status: 'UNAVAILABLE',
        aumUsd: null,
        noteVi: 'Chưa nối nguồn NAV & Shares Outstanding từ tổ chức phát hành — AUM = UNAVAILABLE',
        verified: false,
      },
      liquidityHeadwindVi: 'Nguồn US Treasury / ETF yêu cầu cổng backend proxy.',
      agentStance: 'WAIT',
      agentConfidence: 0,
      agentThesisVi: 'Chế độ Edge Sync trên trình duyệt đang chạy trực tiếp dữ liệu Crypto đa sàn (không tự tạo số liệu Vĩ mô giả).',
      generatedAt: Date.now(),
      source: 'Edge Honest Fallback (No Proxy)',
    };
    return unavailableMacro as unknown as T;
  }

  if (pathname === '/api/news') {
    const prevBoot = await readSyncSnapshot<{ news?: NewsItem[] }>('/api/bootstrap', 24 * 3_600_000);
    let items: NewsItem[] = prevBoot?.data?.news ?? [];
    if (items.length === 0) {
      try {
        const cc = await fetchPublicJson<{
          Data?: Array<{
            id: string;
            title: string;
            url: string;
            published_on: number;
            source_info?: { name?: string };
            categories?: string;
          }>;
        }>('https://min-api.cryptocompare.com/data/v2/news/?lang=EN', 6000);
        const now = Date.now();
        items = (cc.data.Data || []).slice(0, 20).map((row) => {
          const pubMs = (row.published_on || Math.floor(now / 1000)) * 1000;
          const ageMinutes = Math.max(1, Math.round((now - pubMs) / 60_000));
          return {
            id: String(row.id),
            title: row.title,
            source: row.source_info?.name || 'CryptoCompare',
            url: row.url,
            publishedAt: new Date(pubMs).toISOString(),
            ageMinutes,
            impact: 'CHƯA RÕ',
            horizon: 'NGẮN HẠN',
            relevance: 'TRUNG BÌNH',
            category: row.categories || 'Crypto',
          };
        });
      } catch {
        // Return cached empty array cleanly
      }
    }
    return { items } as unknown as T;
  }

  return null;
}

const WS_ENDPOINTS: Array<{ url: string; kind: DirectWsVenueKind }> = [
  { url: 'wss://data-stream.binance.vision/ws/!miniTicker@arr', kind: 'binance' },
  { url: 'wss://stream.binance.com:9443/ws/!miniTicker@arr', kind: 'binance' },
  { url: 'wss://stream.bybit.com/v5/public/spot', kind: 'bybit' },
  { url: 'wss://ws.okx.com:8443/ws/v5/public', kind: 'okx' },
];

const BYBIT_WS_TOPICS = [
  'tickers.BTCUSDT',
  'tickers.ETHUSDT',
  'tickers.SOLUSDT',
  'tickers.BNBUSDT',
  'tickers.XRPUSDT',
  'tickers.LINKUSDT',
  'tickers.DOGEUSDT',
  'tickers.ADAUSDT',
  'tickers.AVAXUSDT',
  'tickers.TONUSDT',
];

const OKX_WS_ARGS = [
  { channel: 'tickers', instId: 'BTC-USDT' },
  { channel: 'tickers', instId: 'ETH-USDT' },
  { channel: 'tickers', instId: 'SOL-USDT' },
  { channel: 'tickers', instId: 'BNB-USDT' },
  { channel: 'tickers', instId: 'XRP-USDT' },
  { channel: 'tickers', instId: 'LINK-USDT' },
  { channel: 'tickers', instId: 'DOGE-USDT' },
  { channel: 'tickers', instId: 'ADA-USDT' },
  { channel: 'tickers', instId: 'AVAX-USDT' },
  { channel: 'tickers', instId: 'TON-USDT' },
];

/**
 * Direct client-side WebSocket stream controller used automatically when `/api/stream/market`
 * SSE proxy is unreachable (`404` / static preview / edge host outage / hung connection).
 */
export class DirectMarketWebSocketController {
  private ws: WebSocket | null = null;
  private stopped = true;
  private endpointIdx = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastEmitAt = 0;
  private bufferedTicks: Record<string, DirectTickUpdate> = {};
  private connectedAt = 0;
  private latencyMs = 0;
  private pairCount = 0;
  private activeKind: DirectWsVenueKind = 'binance';

  constructor(
    private readonly onTicks: (
      ticks: Record<string, DirectTickUpdate>,
      health: DataSourceHealth
    ) => void,
    private readonly onStateChange: (connected: boolean) => void
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  reconnectNow(): void {
    if (this.stopped) {
      this.start();
      return;
    }
    this.clearConnectionTimers();
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearConnectionTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.onStateChange(false);
  }

  private clearConnectionTimers(): void {
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.stallTimer) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleRotateReconnect(delayMs = 2000): void {
    if (this.stopped || this.reconnectTimer) return;
    this.endpointIdx = (this.endpointIdx + 1) % WS_ENDPOINTS.length;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  private armStallWatchdog(ws: WebSocket): void {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => {
      if (this.stopped || this.ws !== ws) return;
      try {
        ws.close();
      } catch {
        this.ws = null;
        this.onStateChange(false);
        this.scheduleRotateReconnect(1500);
      }
    }, 14_000);
  }

  private flushBufferedTicks(sourceKind: DirectWsVenueKind) {
    const now = Date.now();
    // Flush immediately on very first tick batch, then throttle ~1.2s for 60fps UI smoothness
    if (this.lastEmitAt !== 0 && now - this.lastEmitAt < 1200) return;
    if (Object.keys(this.bufferedTicks).length === 0) return;

    this.lastEmitAt = now;
    const batch = this.bufferedTicks;
    this.bufferedTicks = {};
    const pairTotal = this.pairCount || Object.keys(batch).length;
    const id =
      sourceKind === 'bybit' ? 'bybit_ws' : sourceKind === 'okx' ? 'okx_ws' : 'binance_ws';
    const name =
      sourceKind === 'bybit'
        ? 'Bybit WebSocket (Direct Edge)'
        : sourceKind === 'okx'
        ? 'OKX WebSocket (Direct Edge)'
        : 'Binance WebSocket (Direct Edge)';
    const health: DataSourceHealth = {
      id,
      name,
      role: 'Luồng giá trực tiếp từ trình duyệt',
      status: 'ONLINE',
      latencyMs: this.latencyMs || 45,
      lastUpdatedAt: now,
      recordsCount: pairTotal,
      detail: `Đồng bộ trực tiếp ${pairTotal} cặp`,
    };
    this.onTicks(batch, health);
  }

  private connect(): void {
    if (this.stopped || typeof WebSocket === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const endpoint = WS_ENDPOINTS[this.endpointIdx % WS_ENDPOINTS.length];
    this.activeKind = endpoint.kind;
    const startMs = Date.now();

    try {
      const ws = new WebSocket(endpoint.url);
      this.ws = ws;

      // Guard against hung CONNECTING sockets on mobile carriers / firewalls
      this.connectTimeoutTimer = setTimeout(() => {
        if (this.stopped || this.ws !== ws) return;
        if (ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close();
          } catch {
            this.ws = null;
            this.onStateChange(false);
            this.scheduleRotateReconnect(800);
          }
        }
      }, 6_000);

      ws.onopen = () => {
        if (this.connectTimeoutTimer) {
          clearTimeout(this.connectTimeoutTimer);
          this.connectTimeoutTimer = null;
        }
        if (this.stopped) {
          ws.close();
          return;
        }
        this.connectedAt = Date.now();
        this.latencyMs = Math.max(10, this.connectedAt - startMs);
        if (endpoint.kind === 'bybit') {
          try {
            ws.send(JSON.stringify({ op: 'subscribe', args: BYBIT_WS_TOPICS }));
          } catch {
            // Ignore subscribe failure
          }
          this.heartbeatTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ op: 'ping' }));
              } catch {
                // Ignore ping error
              }
            }
          }, 20_000);
        } else if (endpoint.kind === 'okx') {
          try {
            ws.send(JSON.stringify({ op: 'subscribe', args: OKX_WS_ARGS }));
          } catch {
            // Ignore subscribe failure
          }
          this.heartbeatTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send('ping');
              } catch {
                // Ignore ping error
              }
            }
          }, 20_000);
        }
        this.armStallWatchdog(ws);
        this.onStateChange(true);
      };

      ws.onmessage = (ev) => {
        if (this.stopped) return;
        this.armStallWatchdog(ws);
        const { ticks, pairCount } = parseDirectExchangeWsFrame(endpoint.kind, String(ev.data));
        const keys = Object.keys(ticks);
        if (keys.length === 0) return;

        for (const sym of keys) {
          this.bufferedTicks[sym] = ticks[sym];
        }
        if (pairCount > 0) {
          const minTopicCount =
            endpoint.kind === 'bybit'
              ? BYBIT_WS_TOPICS.length
              : endpoint.kind === 'okx'
              ? OKX_WS_ARGS.length
              : pairCount;
          this.pairCount = Math.max(this.pairCount, minTopicCount, pairCount);
        }
        this.flushBufferedTicks(this.activeKind);
      };

      ws.onerror = () => {
        this.onStateChange(false);
      };

      ws.onclose = () => {
        this.clearConnectionTimers();
        if (this.ws === ws) {
          this.ws = null;
        }
        this.onStateChange(false);
        if (!this.stopped) {
          this.scheduleRotateReconnect(1800);
        }
      };
    } catch {
      this.clearConnectionTimers();
      this.ws = null;
      this.onStateChange(false);
      this.scheduleRotateReconnect(2200);
    }
  }
}
