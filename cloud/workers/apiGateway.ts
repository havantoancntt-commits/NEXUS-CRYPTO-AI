/**
 * NEXUS-CRYPTO-AI — Cloudflare Workers & Pages Functions Serverless API Gateway
 *
 * Full Zero-VPS Edge Architecture (No mandatory ORIGIN_BACKEND_URL):
 * - Class A (Edge Local): Public market consensus, klines failover, Top 50 heatmap, scanner,
 *   coin directory, deep-dive quant & L2 microstructure, forecasts, trend prediction, sentiment,
 *   live radar, RSS news, and fail-closed execution status.
 * - Class B (Edge DB Read): Neon HTTP SQL / Supabase PostgREST reads for health/readiness,
 *   kill-switch state, auth status/verify, signals, debates, alerts, and bootstrap hydration.
 * - Class C (Managed Async): Cloudflare Cron (`scheduled`) signal/alert evaluation & Queue DLQ consumer (`queue`).
 * - Class D (Edge Stateful DB, AI & SSE): Native Zero-VPS Auth/Sessions, Portfolio, Paper Trading (CAS + Idempotency),
 *   Risk/Execution Preview/Submit, Signals Lock/Scan/Cancel, Backtest, 15-Agent Debate + Gemini Decision Gate, and SSE.
 * - Class E (Not Implemented): Live exchange real-money order execution (`LIVE EXECUTION NOT IMPLEMENTED`).
 */

import { applyLiveTickToCandles } from '../../src/engine/candlestick';
import {
  buildCoinDirectoryFromSources,
  CoinDirectoryItem,
  POPULAR_COIN_BY_BASE,
  searchCoinDirectory,
  stripMultiplierPrefix,
} from '../../src/engine/coinDirectory';
import { buildCorrelationMatrix } from '../../src/engine/correlationMatrix';
import { computeCvdAndLiquidationMap } from '../../src/engine/cvdLiquidation';
import { evaluateSymbolMicrostructure } from '../../server/microstructureService';
import {
  deduplicateNews,
  fuseExchangePrices,
  isStablecoinPair,
  parseRssItems,
  VenuePriceQuote,
} from '../../src/engine/dataFusion';
import {
  classifyDataStatus,
  splitClosedAndLiveCandle,
  validateOHLCVSeries,
} from '../../src/engine/dataIntegrity';
import { computeEarlyAlphaSnapshot } from '../../src/engine/earlyAlpha';
import { updateSharedGeminiRegistryConfig } from '../../src/engine/geminiRegistry';
import { normalizeTop50HeatmapCoins, RawMarketCapCoin } from '../../src/engine/heatmap';
import { evaluateCoinQuality } from '../../src/engine/junkFilter';
import { computeSignalPerformanceStats } from '../../src/engine/liveStateSync';
import { buildLongTermRegressionForecast, LongTermHorizonMode } from '../../src/engine/longTermRegression';
import { computeMacroContextSummary, normalizeMacroAssetQuote } from '../../src/engine/macroIntelligence';
import { buildQuantMarketSentimentBaseline } from '../../src/engine/marketSentiment';
import { buildMarketTrendPrediction, HORIZON_SPEC } from '../../src/engine/marketTrendPrediction';
import { buildDeterministicNewsDigest } from '../../src/engine/newsDigest';
import { buildFallbackOnChainSummary } from '../../src/engine/onChainFlow';
import { computePaperAccountSummary } from '../../src/engine/paperTrading';
import { analyzePortfolioRisk } from '../../src/engine/portfolio';
import { buildQuantPriceForecastBaseline } from '../../src/engine/priceForecast';
import {
  analyzeLiquidityAndSMC,
  analyzeQuantMetrics,
  analyzeTechnicals,
} from '../../src/engine/quant';
import { detectMarketRegime } from '../../src/engine/regime';
import { evaluateSignalsWithPrices } from '../../src/engine/signalLifecycle';
import { buildLiveRadarSummary, scoreAndRankRadarCandidate } from '../../src/engine/signalRadar';
import { buildDeterministicSignal } from '../../src/engine/signals';
import {
  AlertEvent,
  CorrelationWindow,
  DataQualityReport,
  DataSourceHealth,
  GlobalMarketOverview,
  MacroAssetCategory,
  MacroAssetQuote,
  MacroContextSummary,
  MarketHeatmapResponse,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  OHLCV,
  PaperAccountState,
  PortfolioPosition,
  PriceAlertRule,
  ScannerRow,
  Timeframe,
} from '../../src/engine/types';
import {
  computeCoinPriceStdDev24h,
  summarizeMarketVolatility24h,
} from '../../src/engine/volatilityAnalysis24h';
import { buildQuantVolatilityForecast } from '../../src/engine/volatilityForecast';
import {
  EdgeDbEnv,
  appendEdgeDeadLetterEvent,
  isEdgeDbConfigured,
  pingEdgeDatabase,
  readEdgeDebates,
  readEdgeGlobalAlerts,
  readEdgeKillSwitch,
  readEdgeSignals,
  readEdgeUserWorkspace,
  upsertEdgeGlobalAlerts,
  upsertEdgeGlobalState,
  upsertEdgeSignalsBatch,
} from './edgeDbClient';
import { authenticateEdgeRequest, handleEdgeAuthRoutes, verifyEdgeSessionToken } from './edgeAuth';
export { verifyEdgeSessionToken };
import { EdgeTradingMarketBridge, handleEdgeTradingRoutes } from './edgeTrading';
import {
  EdgeAgentsMarketBridge,
  fetchEdgeOrderBookAndDerivatives,
  fetchEdgePerpKlines,
  handleEdgeAgentsAndMicrostructureRoutes,
} from './edgeAgentsAndMicrostructure';

export interface EdgeKvNamespace {
  get(key: string, type?: 'text' | 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface EdgeQueueBatch<T = unknown> {
  queue: string;
  messages: Array<{
    id: string;
    timestamp: Date;
    attempts?: number;
    body: T;
    ack(): void;
    retry(): void;
  }>;
}

export interface EdgeExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface EdgeGatewayEnv extends EdgeDbEnv {
  ENVIRONMENT?: string;
  SESSION_SECRET?: string;
  APP_URL?: string;
  ALLOWED_ORIGINS?: string;
  CORS_ALLOW_LOCALHOST?: string;
  ADMIN_CLAIM_PASSCODE?: string;
  GEMINI_API_KEY?: string;
  NEXUS_MAINTENANCE_MODE?: string;
  BINANCE_TESTNET_API_KEY?: string;
  BYBIT_TESTNET_API_KEY?: string;
  OKX_DEMO_API_KEY?: string;
  ORIGIN_BACKEND_URL?: string;
  NEXUS_CACHE_KV?: EdgeKvNamespace;
  NEXUS_EVENTS_QUEUE?: {
    send(message: Record<string, unknown>): Promise<void>;
  };
}

export type EdgeRouteClass =
  | 'A_EDGE_LOCAL'
  | 'B_EDGE_DB_READ'
  | 'C_MANAGED_ASYNC'
  | 'D_STATEFUL_ORIGIN'
  | 'E_NOT_IMPLEMENTED';

export interface EdgeRouteClassification {
  routeClass: EdgeRouteClass;
  handledNativelyAtEdge: boolean;
  description: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-XSS-Protection': '0',
};

const ALLOWED_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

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

function sanitizeEdgeSymbol(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 20) return null;
  const normalized = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
  return /^[A-Z0-9]{2,16}USDT$/.test(normalized) ? normalized : null;
}

function normalizeEdgeTimeframe(raw: string | null | undefined, fallback: Timeframe = '1h'): Timeframe {
  const tf = String(raw || fallback) as Timeframe;
  return ALLOWED_TIMEFRAMES.includes(tf) ? tf : fallback;
}

export function classifyEdgeRoute(path: string, method = 'GET'): EdgeRouteClassification {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET') {
    if (
      path === '/api/health/live' ||
      path === '/api/execution/status' ||
      path === '/api/market/overview' ||
      path === '/api/market/coins' ||
      path === '/api/market/scanner' ||
      path === '/api/market/heatmap' ||
      path === '/api/market/early-alpha' ||
      path === '/api/market/volatility-analysis-24h' ||
      path === '/api/market/correlation-matrix' ||
      path === '/api/market/trend-prediction' ||
      path === '/api/market/sentiment' ||
      path === '/api/market/onchain-flow' ||
      path === '/api/market/macro' ||
      path === '/api/signals/live-radar' ||
      path === '/api/news' ||
      path === '/api/news/digest' ||
      path.startsWith('/api/market/klines/') ||
      path.startsWith('/api/market/coin/') ||
      path.startsWith('/api/market/microstructure/') ||
      path.startsWith('/api/market/cvd-liquidation/') ||
      path.startsWith('/api/market/volatility-forecast/') ||
      path.startsWith('/api/market/long-term-forecast/') ||
      path.startsWith('/api/market/price-forecast/')
    ) {
      return {
        routeClass: 'A_EDGE_LOCAL',
        handledNativelyAtEdge: true,
        description: 'Stateless market consensus, technical/quant analytics, L2 microstructure, or public status computed natively at Edge.',
      };
    }

    if (
      path === '/api/health' ||
      path === '/api/health/ready' ||
      path === '/api/storage/status' ||
      path === '/api/risk/kill-switch' ||
      path === '/api/auth/verify' ||
      path === '/api/auth/status' ||
      path === '/api/auth/me' ||
      path === '/api/auth/sessions' ||
      path === '/api/signals' ||
      path === '/api/debates' ||
      path === '/api/alerts' ||
      path === '/api/bootstrap'
    ) {
      return {
        routeClass: 'B_EDGE_DB_READ',
        handledNativelyAtEdge: true,
        description: 'Edge serverless read hydrated from Neon HTTP / Supabase REST & Edge market consensus.',
      };
    }
  }

  if (path.startsWith('/api/execution/live')) {
    return {
      routeClass: 'E_NOT_IMPLEMENTED',
      handledNativelyAtEdge: true,
      description:
        'Live exchange execution connector is intentionally unimplemented and fails closed.',
    };
  }

  if (
    path.startsWith('/api/auth/') ||
    path.startsWith('/api/paper-trading') ||
    path.startsWith('/api/portfolio') ||
    path.startsWith('/api/risk/') ||
    path.startsWith('/api/execution/') ||
    path.startsWith('/api/signals') ||
    path.startsWith('/api/price-alerts') ||
    path.startsWith('/api/alerts') ||
    path.startsWith('/api/backtest') ||
    path.startsWith('/api/agents/') ||
    path.startsWith('/api/ai/') ||
    path.startsWith('/api/security/') ||
    path === '/api/stream/market'
  ) {
    return {
      routeClass: 'D_STATEFUL_ORIGIN',
      handledNativelyAtEdge: true,
      description:
        'Zero-VPS Edge stateful mutation, CAS trading ledger, 15-agent AI debate, or SSE stream executed natively on Cloudflare Workers + Neon/Supabase HTTP.',
    };
  }

  return {
    routeClass: 'D_STATEFUL_ORIGIN',
    handledNativelyAtEdge: false,
    description: 'Unhandled path eligible only for optional ORIGIN_BACKEND_URL forwarding.',
  };
}


function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function buildCorsHeaders(request: Request, env: EdgeGatewayEnv): Record<string, string> | null {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  try {
    const originUrl = new URL(origin);
    const reqUrl = new URL(request.url);
    const originHost = originUrl.host.toLowerCase();
    const reqHost = reqUrl.host.toLowerCase();
    const isOriginLocal =
      originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';
    const isReqLocal = reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1';

    let allowedAppHost: string | null = null;
    let isAppLocal = false;
    if (env.APP_URL) {
      try {
        const parsedApp = new URL(env.APP_URL);
        allowedAppHost = parsedApp.host.toLowerCase();
        isAppLocal = parsedApp.hostname === 'localhost' || parsedApp.hostname === '127.0.0.1';
      } catch {
        allowedAppHost = null;
      }
    }

    const explicitAllowlist = new Set(
      (env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
        .map((item) => {
          try {
            return new URL(item).host.toLowerCase();
          } catch {
            return item;
          }
        })
    );
    const allowLocalDev =
      isReqLocal ||
      isAppLocal ||
      env.CORS_ALLOW_LOCALHOST?.trim().toLowerCase() === 'true';

    if (
      originHost === reqHost ||
      (allowedAppHost && originHost === allowedAppHost) ||
      explicitAllowlist.has(originHost) ||
      (isOriginLocal && allowLocalDev)
    ) {
      return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Requested-With',
        Vary: 'Origin',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchEdgeJson<T>(
  url: string,
  timeoutMs = 4500,
  accept = 'application/json'
): Promise<{ data: T; latencyMs: number }> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NexusCryptoEdge/2.0',
        Accept: accept,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as T;
    return { data, latencyMs: Math.max(1, Date.now() - startedAt) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEdgeText(url: string, timeoutMs = 4500): Promise<{ text: string; latencyMs: number }> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NexusCryptoEdge/2.0',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    return { text, latencyMs: Math.max(1, Date.now() - startedAt) };
  } finally {
    clearTimeout(timer);
  }
}

async function readKvJson<T>(env: EdgeGatewayEnv, key: string): Promise<T | null> {
  if (!env.NEXUS_CACHE_KV) return null;
  try {
    const val = (await env.NEXUS_CACHE_KV.get(key, 'json')) as T | null;
    return val ?? null;
  } catch {
    return null;
  }
}

function writeKvJson(
  env: EdgeGatewayEnv,
  ctx: EdgeExecutionContext | undefined,
  key: string,
  payload: unknown,
  expirationTtl: number
): void {
  if (!env.NEXUS_CACHE_KV) return;
  const op = env.NEXUS_CACHE_KV.put(key, JSON.stringify(payload), { expirationTtl }).catch(() => {});
  if (ctx) {
    ctx.waitUntil(op);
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
    isStale: meta?.isStale ?? classified.isStale,
    hasMissingValues: meta?.hasMissingValues ?? completenessPct < 100,
    hasOutliers: meta?.hasOutliers ?? false,
    completenessPct,
    status: meta?.status ?? classified.legacyStatus,
    statusLevel: meta?.statusLevel ?? classified.statusLevel,
    timeframe: meta?.timeframe,
    invalidBarsRemoved: meta?.invalidBarsRemoved,
    corruptBarsRemoved: meta?.corruptBarsRemoved,
    outlierCount: meta?.outlierCount,
    verifiedHighVolatilityBars: meta?.verifiedHighVolatilityBars,
    gapCount: meta?.gapCount,
    missingGapBars: meta?.missingGapBars,
    integrityClassification: meta?.integrityClassification,
    isIntegrityVerified:
      meta?.isIntegrityVerified !== undefined
        ? meta.isIntegrityVerified
        : classified.isIntegrityVerified,
    candleConfirmationStatus: meta?.candleConfirmationStatus,
    warnings,
    consensusExchanges: meta?.consensusExchanges,
    crossExchangeSpreadBps: meta?.crossExchangeSpreadBps,
    outlierSymbols: meta?.outlierSymbols,
    sourcesHealth: meta?.sourcesHealth,
    streamMode: 'REST_SWR',
  };
}

interface Binance24hrRow {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  quoteVolume: string;
  volume: string;
  bidPrice?: string;
  askPrice?: string;
}

interface BybitSpotTickerRow {
  symbol: string;
  lastPrice: string;
  price24hPcnt: string;
  highPrice24h: string;
  lowPrice24h: string;
  turnover24h: string;
  volume24h: string;
  bid1Price?: string;
  ask1Price?: string;
}

interface OkxSpotTickerRow {
  instId: string;
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  volCcy24h: string;
  vol24h: string;
  bidPx?: string;
  askPx?: string;
}

interface EdgeTickersPayload {
  tickers: MarketTicker[];
  quality: DataQualityReport;
  sourcesHealth: DataSourceHealth[];
  staleFallback?: boolean;
}

async function fetchEdgeMultiExchangeTickers(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext,
  forceRefresh = false
): Promise<EdgeTickersPayload | null> {
  const hotKey = 'edge:market:tickers:hot:v2';
  const lkgKey = 'edge:market:tickers:lkg:v2';

  if (!forceRefresh) {
    const hot = await readKvJson<EdgeTickersPayload>(env, hotKey);
    if (hot && Array.isArray(hot.tickers) && hot.tickers.length > 0) {
      return {
        ...hot,
        quality: {
          ...hot.quality,
          freshnessSec: Math.max(0, Math.round((Date.now() - hot.quality.fetchedAt) / 1000)),
        },
      };
    }
  }

  const startedAt = Date.now();
  const [binanceSettled, bybitSettled, okxSettled] = await Promise.allSettled([
    (async () => {
      for (const host of ['https://data-api.binance.vision', 'https://api.binance.com']) {
        try {
          return await fetchEdgeJson<Binance24hrRow[]>(`${host}/api/v3/ticker/24hr`, 4200);
        } catch {
          // try backup mirror
        }
      }
      throw new Error('Binance mirrors unavailable');
    })(),
    fetchEdgeJson<{ result?: { list?: BybitSpotTickerRow[] } }>(
      'https://api.bybit.com/v5/market/tickers?category=spot',
      4200
    ),
    fetchEdgeJson<{ data?: OkxSpotTickerRow[] }>(
      'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
      4200
    ),
  ]);

  const now = Date.now();
  const sourcesHealth: DataSourceHealth[] = [];
  const activeExchanges: string[] = [];
  const warnings: string[] = [];

  const binanceMap = new Map<string, Binance24hrRow>();
  if (binanceSettled.status === 'fulfilled' && Array.isArray(binanceSettled.value.data)) {
    activeExchanges.push('Binance');
    for (const row of binanceSettled.value.data) {
      if (row.symbol?.endsWith('USDT')) binanceMap.set(row.symbol, row);
    }
    sourcesHealth.push({
      id: 'binance_spot',
      name: 'Binance Spot (Edge)',
      role: 'Primary Spot Consensus Feed',
      status: 'ONLINE',
      latencyMs: binanceSettled.value.latencyMs,
      lastUpdatedAt: now,
      recordsCount: binanceMap.size,
    });
  } else {
    sourcesHealth.push({
      id: 'binance_spot',
      name: 'Binance Spot (Edge)',
      role: 'Primary Spot Consensus Feed',
      status: 'OFFLINE',
      latencyMs: 0,
      lastUpdatedAt: now,
    });
  }

  const bybitMap = new Map<string, BybitSpotTickerRow>();
  if (bybitSettled.status === 'fulfilled' && Array.isArray(bybitSettled.value.data.result?.list)) {
    activeExchanges.push('Bybit');
    for (const row of bybitSettled.value.data.result.list) {
      if (row.symbol?.endsWith('USDT')) bybitMap.set(row.symbol, row);
    }
    sourcesHealth.push({
      id: 'bybit_spot',
      name: 'Bybit Spot (Edge)',
      role: 'Cross-Exchange Consensus Feed',
      status: 'ONLINE',
      latencyMs: bybitSettled.value.latencyMs,
      lastUpdatedAt: now,
      recordsCount: bybitMap.size,
    });
  } else {
    sourcesHealth.push({
      id: 'bybit_spot',
      name: 'Bybit Spot (Edge)',
      role: 'Cross-Exchange Consensus Feed',
      status: 'OFFLINE',
      latencyMs: 0,
      lastUpdatedAt: now,
    });
  }

  const okxMap = new Map<string, OkxSpotTickerRow>();
  if (okxSettled.status === 'fulfilled' && Array.isArray(okxSettled.value.data.data)) {
    activeExchanges.push('OKX');
    for (const row of okxSettled.value.data.data) {
      if (row.instId?.endsWith('-USDT')) {
        okxMap.set(row.instId.replace('-', ''), row);
      }
    }
    sourcesHealth.push({
      id: 'okx_spot',
      name: 'OKX Spot (Edge)',
      role: 'Cross-Exchange Failover Feed',
      status: 'ONLINE',
      latencyMs: okxSettled.value.latencyMs,
      lastUpdatedAt: now,
      recordsCount: okxMap.size,
    });
  } else {
    sourcesHealth.push({
      id: 'okx_spot',
      name: 'OKX Spot (Edge)',
      role: 'Cross-Exchange Failover Feed',
      status: 'OFFLINE',
      latencyMs: 0,
      lastUpdatedAt: now,
    });
  }

  if (activeExchanges.length === 0) {
    const lkg = await readKvJson<EdgeTickersPayload>(env, lkgKey);
    if (lkg && Array.isArray(lkg.tickers) && lkg.tickers.length > 0) {
      return {
        ...lkg,
        staleFallback: true,
        sourcesHealth,
        quality: buildEdgeDataQuality(
          `${lkg.quality.source} (Stale KV Cache)`,
          lkg.quality.fetchedAt,
          Date.now() - startedAt,
          Math.min(75, lkg.quality.completenessPct),
          [
            'All upstream exchanges (Binance/Bybit/OKX) temporarily unreachable — serving explicit STALE cached snapshot.',
          ],
          {
            status: 'STALE',
            statusLevel: 'STALE',
            isStale: true,
            isIntegrityVerified: false,
            consensusExchanges: [],
            sourcesHealth,
          }
        ),
      };
    }
    return null;
  }

  const symbolSet = new Set<string>([
    ...binanceMap.keys(),
    ...bybitMap.keys(),
    ...okxMap.keys(),
  ]);

  const outlierSymbols: string[] = [];
  let maxSpreadBps = 0;
  const tickers: MarketTicker[] = [];

  for (const symbol of symbolSet) {
    const b = binanceMap.get(symbol);
    const by = bybitMap.get(symbol);
    const ox = okxMap.get(symbol);

    const quotes: VenuePriceQuote[] = [];
    if (b && Number(b.lastPrice) > 0) quotes.push({ venue: 'Binance', price: Number(b.lastPrice) });
    if (by && Number(by.lastPrice) > 0) quotes.push({ venue: 'Bybit', price: Number(by.lastPrice) });
    if (ox && Number(ox.last) > 0) quotes.push({ venue: 'OKX', price: Number(ox.last) });

    if (quotes.length === 0) continue;

    const fused = fuseExchangePrices(quotes);
    if (!Number.isFinite(fused.consensusPrice) || fused.consensusPrice <= 0) continue;

    const volQuote = b
      ? Number(b.quoteVolume)
      : by
      ? Number(by.turnover24h)
      : Number(ox?.volCcy24h || 0);
    if (!Number.isFinite(volQuote) || volQuote < 1_000_000) continue;

    const high24h = b
      ? Number(b.highPrice)
      : by
      ? Number(by.highPrice24h)
      : Number(ox?.high24h || fused.consensusPrice);
    const low24h = b
      ? Number(b.lowPrice)
      : by
      ? Number(by.lowPrice24h)
      : Number(ox?.low24h || fused.consensusPrice);

    if (isStablecoinPair(symbol, fused.consensusPrice, high24h, low24h)) continue;

    const okxOpen = ox ? Number(ox.open24h) : 0;
    const changePct = b
      ? Number(b.priceChangePercent)
      : by
      ? Number(by.price24hPcnt) * 100
      : okxOpen > 0
      ? ((fused.consensusPrice - okxOpen) / okxOpen) * 100
      : 0;

    const bid = b?.bidPrice
      ? Number(b.bidPrice)
      : by?.bid1Price
      ? Number(by.bid1Price)
      : ox?.bidPx
      ? Number(ox.bidPx)
      : fused.consensusPrice;
    const ask = b?.askPrice
      ? Number(b.askPrice)
      : by?.ask1Price
      ? Number(by.ask1Price)
      : ox?.askPx
      ? Number(ox.askPx)
      : fused.consensusPrice;
    const spreadPct =
      fused.consensusPrice > 0 && bid > 0 && ask > 0
        ? ((ask - bid) / fused.consensusPrice) * 100
        : 0;

    if (fused.hasOutlier) outlierSymbols.push(symbol);
    if (fused.spreadBps > maxSpreadBps && volQuote > 10_000_000) {
      maxSpreadBps = fused.spreadBps;
    }

    tickers.push({
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      exchange: `${fused.acceptedVenues.join(' · ')} (Edge)`,
      marketType: 'SPOT',
      receiveTimestamp: now,
      sourceTimestamp: now,
      price: fused.consensusPrice,
      priceChange24hPct: Number(changePct.toFixed(2)),
      high24h: Number.isFinite(high24h) && high24h > 0 ? high24h : fused.consensusPrice,
      low24h: Number.isFinite(low24h) && low24h > 0 ? low24h : fused.consensusPrice,
      volume24hQuote: volQuote,
      volume24hBase: b
        ? Number(b.volume)
        : by
        ? Number(by.volume24h)
        : Number(ox?.vol24h || volQuote / fused.consensusPrice),
      spreadPct: Number(Math.max(0, spreadPct).toFixed(4)),
      consensusSources: fused.acceptedVenues.length,
      crossExchangeSpreadBps: fused.spreadBps,
      venuePrices: fused.venuePrices,
    });
  }

  tickers.sort((a, b) => b.volume24hQuote - a.volume24hQuote);

  if (activeExchanges.length === 1) {
    warnings.push(`Single exchange active on Edge (${activeExchanges[0]}); consensus backup offline.`);
  }

  const completenessPct = Math.min(100, Math.round((activeExchanges.length / 3) * 20 + 80));
  const payload: EdgeTickersPayload = {
    tickers,
    sourcesHealth,
    quality: buildEdgeDataQuality(
      `${activeExchanges.join(' · ')} (Edge Consensus)`,
      now,
      Date.now() - startedAt,
      completenessPct,
      warnings,
      {
        consensusExchanges: activeExchanges,
        crossExchangeSpreadBps: maxSpreadBps,
        outlierSymbols: outlierSymbols.slice(0, 8),
        hasOutliers: outlierSymbols.length > 0,
        sourcesHealth,
      }
    ),
  };

  writeKvJson(env, ctx, hotKey, payload, 25);
  writeKvJson(env, ctx, lkgKey, payload, 3600);
  return payload;
}

interface EdgeKlinesPayload {
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCV[];
  quality: DataQualityReport;
  staleFallback?: boolean;
}

async function fetchEdgeKlines(
  symbol: string,
  interval: Timeframe,
  limit: number,
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext
): Promise<EdgeKlinesPayload | null> {
  const safeLimit = Math.min(500, Math.max(20, Math.round(limit)));
  const hotKey = `edge:klines:${symbol}:${interval}:${safeLimit}`;
  const lkgKey = `edge:klines:lkg:${symbol}:${interval}:${safeLimit}`;
  const ttlSec = interval === '1m' || interval === '5m' ? 15 : 30;

  const cached = await readKvJson<EdgeKlinesPayload>(env, hotKey);
  if (cached && Array.isArray(cached.candles) && cached.candles.length >= 10) {
    return cached;
  }

  const buildFromRaw = (
    raw: OHLCV[],
    source: string,
    latencyMs: number,
    capCompleteness = 100
  ): EdgeKlinesPayload | null => {
    const report = validateOHLCVSeries(raw, interval, { expectedBars: safeLimit });
    if (report.validCandles.length < 10) return null;
    const split = splitClosedAndLiveCandle(report.validCandles, interval);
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
          candleConfirmationStatus: split.candleConfirmationStatus,
        }
      ),
    };
  };

  // 1) Binance mirrors
  for (const host of ['https://data-api.binance.vision', 'https://api.binance.com']) {
    try {
      const { data, latencyMs } = await fetchEdgeJson<
        Array<[number, string, string, string, string, string, number?, string?, number?, string?, string?]>
      >(`${host}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${safeLimit}`, 4200);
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
      const built = buildFromRaw(raw, 'Binance Edge Klines', latencyMs, 100);
      if (built) {
        writeKvJson(env, ctx, hotKey, built, ttlSec);
        writeKvJson(env, ctx, lkgKey, built, 3600);
        return built;
      }
    } catch {
      // failover
    }
  }

  // 2) Bybit Spot Klines
  try {
    const bybitTf = BYBIT_INTERVAL_MAP[interval] || '60';
    const { data, latencyMs } = await fetchEdgeJson<{
      result?: { list?: Array<[string, string, string, string, string, string]> };
    }>(
      `https://api.bybit.com/v5/market/kline?category=spot&symbol=${symbol}&interval=${bybitTf}&limit=${Math.min(200, safeLimit)}`,
      4200
    );
    const raw: OHLCV[] = [...(data.result?.list || [])].reverse().map((k) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
    const built = buildFromRaw(raw, 'Bybit Edge Klines (Failover)', latencyMs, 95);
    if (built) {
      writeKvJson(env, ctx, hotKey, built, ttlSec);
      writeKvJson(env, ctx, lkgKey, built, 3600);
      return built;
    }
  } catch {
    // failover
  }

  // 3) OKX Spot Candles
  try {
    const okxTf = OKX_INTERVAL_MAP[interval] || '1H';
    const instId = symbol.endsWith('USDT') ? `${symbol.slice(0, -4)}-USDT` : symbol;
    const { data, latencyMs } = await fetchEdgeJson<{
      data?: Array<[string, string, string, string, string, string, string?]>;
    }>(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${okxTf}&limit=${Math.min(200, safeLimit)}`,
      4200
    );
    const raw: OHLCV[] = [...(data.data || [])].reverse().map((k) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      quoteVolume: k[6] !== undefined ? Number(k[6]) : undefined,
    }));
    const built = buildFromRaw(raw, 'OKX Edge Klines (Failover)', latencyMs, 92);
    if (built) {
      writeKvJson(env, ctx, hotKey, built, ttlSec);
      writeKvJson(env, ctx, lkgKey, built, 3600);
      return built;
    }
  } catch {
    // exhausted exchanges
  }

  // 4) Explicit STALE LKG fallback if all exchanges failed
  const lkg = await readKvJson<EdgeKlinesPayload>(env, lkgKey);
  if (lkg && Array.isArray(lkg.candles) && lkg.candles.length >= 10) {
    return {
      ...lkg,
      staleFallback: true,
      quality: buildEdgeDataQuality(
        `${lkg.quality.source} (Stale KV Cache)`,
        lkg.quality.fetchedAt,
        0,
        Math.min(75, lkg.quality.completenessPct),
        ['Binance/Bybit/OKX Klines unavailable — serving explicit STALE cached candles.'],
        {
          timeframe: interval,
          status: 'STALE',
          statusLevel: 'STALE',
          isStale: true,
          isIntegrityVerified: false,
        }
      ),
    };
  }

  return null;
}

async function fetchEdgeGlobalOverview(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext
): Promise<GlobalMarketOverview> {
  const hotKey = 'edge:market:global:v1';
  const cached = await readKvJson<GlobalMarketOverview>(env, hotKey);
  if (cached && cached.dataQuality?.fetchedAt && Date.now() - cached.dataQuality.fetchedAt < 60_000) {
    return cached;
  }

  const t0 = Date.now();
  const [cgRes, cpRes, fngRes, mempoolRes] = await Promise.allSettled([
    fetchEdgeJson<{
      data?: {
        total_market_cap?: { usd?: number };
        total_volume?: { usd?: number };
        market_cap_percentage?: { btc?: number; eth?: number };
        market_cap_change_percentage_24h_usd?: number;
      };
    }>('https://api.coingecko.com/api/v3/global', 4000),
    fetchEdgeJson<{
      market_cap_usd: number;
      volume_24h_usd: number;
      bitcoin_dominance_percentage: number;
      market_cap_change_24h: number;
    }>('https://api.coinpaprika.com/v1/global', 4000),
    fetchEdgeJson<{ data?: Array<{ value: string; value_classification: string }> }>(
      'https://api.alternative.me/fng/?limit=1',
      3800
    ),
    fetchEdgeJson<{ fastestFee?: number }>('https://mempool.space/api/v1/fees/recommended', 3500),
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
  }

  if (cpRes.status === 'fulfilled' && cpRes.value.data?.market_cap_usd) {
    const cp = cpRes.value.data;
    sources.push('CoinPaprika');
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
  }

  const btcMempoolFastFeeSat =
    mempoolRes.status === 'fulfilled' && typeof mempoolRes.value.data.fastestFee === 'number'
      ? mempoolRes.value.data.fastestFee
      : null;
  if (btcMempoolFastFeeSat !== null) sources.push('Mempool');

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
        ? 'Connected to live Mempool.space BTC fee feed on Edge (no simulated netflow metrics).'
        : 'Edge global market telemetry active (no simulated on-chain netflow metrics).',
    dataQuality: buildEdgeDataQuality(
      sources.join(' · ') || 'Edge Global Telemetry',
      now,
      Date.now() - t0,
      Math.max(
        10,
        (totalMarketCapUsd > 0 ? 50 : 0) +
          (fearGreedValue !== null ? 30 : 0) +
          (btcMempoolFastFeeSat !== null ? 20 : 0)
      )
    ),
  };

  writeKvJson(env, ctx, hotKey, overview, 120);
  return overview;
}

async function fetchEdgeCryptoNews(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext,
  forceRefresh = false
): Promise<NewsItem[]> {
  const hotKey = 'edge:market:news:v1';
  if (!forceRefresh) {
    const cached = await readKvJson<{ items: NewsItem[]; fetchedAt: number }>(env, hotKey);
    if (cached && Array.isArray(cached.items) && Date.now() - cached.fetchedAt < 120_000) {
      return cached.items;
    }
  }

  const feeds = [
    { name: 'CoinTelegraph RSS', url: 'https://cointelegraph.com/rss' },
    { name: 'CoinDesk RSS', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
    { name: 'Decrypt RSS', url: 'https://decrypt.co/feed' },
  ];
  const results = await Promise.allSettled(feeds.map((f) => fetchEdgeText(f.url, 4000)));
  const rawItems: NewsItem[] = [];
  results.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      rawItems.push(...parseRssItems(r.value.text, feeds[idx].name, 10));
    }
  });
  const deduped = deduplicateNews(rawItems, 20);
  if (deduped.length > 0) {
    writeKvJson(env, ctx, hotKey, { items: deduped, fetchedAt: Date.now() }, 300);
  }
  return deduped;
}

async function buildEdgeScannerAndOverview(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext,
  forceRefresh = false
) {
  const overviewHotKey = 'edge:market:overview:hot:v1';
  if (!forceRefresh) {
    const cachedOverview = await readKvJson<{
      tickersCount: number;
      btcTicker: MarketTicker | null;
      ethTicker: MarketTicker | null;
      global: GlobalMarketOverview;
      regime: MarketRegimeResult;
      dataQuality: DataQualityReport;
      scannerRows: ScannerRow[];
      earlyAlpha: ReturnType<typeof computeEarlyAlphaSnapshot>;
      advancingPct: number;
      tickers: MarketTicker[];
      sourcesHealth: DataSourceHealth[];
    }>(env, overviewHotKey);
    if (cachedOverview && cachedOverview.dataQuality?.fetchedAt) {
      const freshnessSec = Math.max(0, Math.round((Date.now() - cachedOverview.dataQuality.fetchedAt) / 1000));
      return {
        ...cachedOverview,
        dataQuality: {
          ...cachedOverview.dataQuality,
          freshnessSec,
        },
      };
    }
  }

  const [tickerPayload, global, btcKlines] = await Promise.all([
    fetchEdgeMultiExchangeTickers(env, ctx, forceRefresh),
    fetchEdgeGlobalOverview(env, ctx),
    fetchEdgeKlines('BTCUSDT', '1h', 120, env, ctx),
  ]);

  if (!tickerPayload) return null;

  const { tickers, quality, sourcesHealth } = tickerPayload;
  const topTickers = tickers.slice(0, 80);
  const btcTicker = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
  const ethTicker = tickers.find((t) => t.symbol === 'ETHUSDT') || null;

  const klineTop = topTickers.slice(0, 8);
  const klineResults = await Promise.allSettled(
    klineTop.map((t) => fetchEdgeKlines(t.symbol, '1h', 65, env, ctx))
  );

  const btcAnalysisCandles = btcKlines
    ? splitClosedAndLiveCandle(btcKlines.candles, '1h').analysisCandles
    : [];

  const scannerRows: ScannerRow[] = topTickers.map((t, idx) => {
    const rangePct = t.low24h > 0 ? ((t.high24h - t.low24h) / t.low24h) * 100 : 0;
    const posInRange =
      t.high24h > t.low24h ? (t.price - t.low24h) / (t.high24h - t.low24h) : 0.5;
    const liquidityScore = Math.min(
      100,
      Math.round(Math.log10(Math.max(1e6, t.volume24hQuote)) * 12 - 60)
    );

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
    let hurstExponent: number | undefined;
    let hurstRegime: ScannerRow['hurstRegime'];
    let signalClarityScore: number | undefined;
    let kalmanZScore: number | undefined;
    let halfKellyPct: number | undefined;
    let rowCandles: OHLCV[] | undefined;

    if (idx < klineTop.length && klineResults[idx].status === 'fulfilled' && klineResults[idx].value) {
      const candles = klineResults[idx].value!.candles;
      rowCandles = candles;
      const split = splitClosedAndLiveCandle(candles, '1h');
      const analysisCandles = split.analysisCandles.length >= 25 ? split.analysisCandles : candles;
      if (analysisCandles.length >= 25) {
        const tech = analyzeTechnicals(analysisCandles, '1h');
        const quant = analyzeQuantMetrics(
          analysisCandles,
          '1h',
          btcAnalysisCandles.length >= 25 ? btcAnalysisCandles : analysisCandles
        );
        const volStat = computeCoinPriceStdDev24h(analysisCandles, t);
        atr1hPct = Number(tech.atrPct.toFixed(2));
        priceStdDev24hPct = volStat.priceStdDevPct;
        volatilitySource = 'KLINE_EXACT';
        rsi14 = Math.round(tech.rsi14);
        trend1h = tech.trendScore >= 20 ? 'TĂNG' : tech.trendScore <= -20 ? 'GIẢM' : 'ĐI NGANG';
        breakoutScore = Math.min(100, Math.max(0, Math.round(50 + tech.trendScore * 0.45)));
        momentumScore = Math.min(100, Math.max(0, Math.round(50 + tech.trendScore * 0.5)));
        preliminaryBias = tech.trendScore >= 28 ? 'LONG' : tech.trendScore <= -28 ? 'SHORT' : 'WAIT';
        confidenceEstimate = Math.min(82, Math.max(35, Math.round(45 + Math.abs(tech.trendScore) * 0.35)));
        if (quant.advanced) {
          hurstExponent = quant.advanced.hurstExponent;
          hurstRegime = quant.advanced.hurstRegime;
          signalClarityScore = quant.advanced.signalClarityScore;
          kalmanZScore = quant.advanced.kalmanZScore;
          halfKellyPct = quant.advanced.halfKellyPct;
        }
      }
    }

    const coinQuality = evaluateCoinQuality({
      ticker: t,
      marketCapDirAvailable: false,
      candles: rowCandles,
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
      hurstExponent,
      hurstRegime,
      signalClarityScore,
      kalmanZScore,
      halfKellyPct,
      coinQuality,
    };
  });

  const nonJunk = scannerRows.filter((r) => !r.coinQuality?.isJunk);
  const breadthList = nonJunk.length > 0 ? nonJunk : scannerRows;
  const advancing = breadthList.filter((r) => r.ticker.priceChange24hPct > 0).length;
  const advancingPct =
    breadthList.length > 0 ? Number(((advancing / breadthList.length) * 100).toFixed(1)) : 50;

  const fundingValues = topTickers
    .map((t) => t.fundingRate)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgFundingRate =
    fundingValues.length > 0
      ? fundingValues.reduce((a, b) => a + b, 0) / fundingValues.length
      : null;

  let regime: MarketRegimeResult;
  if (btcAnalysisCandles.length >= 25) {
    const btcTech = analyzeTechnicals(btcAnalysisCandles, '1h');
    const btcQuant = analyzeQuantMetrics(btcAnalysisCandles, '1h', btcAnalysisCandles);
    regime = detectMarketRegime({
      btcTech,
      btcQuant,
      global,
      avgFundingRate,
      advancingPct,
    });
  } else {
    regime = {
      primaryRegime:
        advancingPct >= 60
          ? 'Xu hướng tăng (Bull)'
          : advancingPct <= 35
          ? 'Xu hướng giảm (Bear)'
          : 'Đi ngang (Sideways)',
      volatilityState: 'Biến động trung bình',
      riskAppetite: advancingPct >= 60 ? 'Risk-On' : advancingPct <= 35 ? 'Risk-Off' : 'Trung tính',
      recommendedStrategy: 'Edge market breadth analysis (BTC klines recovering)',
      positionSizeMultiplier: 0.75,
      summaryVi: `Độ rộng thị trường đạt ${advancingPct}% đồng tăng trên Edge Gateway.`,
      factors: [
        {
          name: 'Độ rộng thị trường',
          value: `${advancingPct}% tăng`,
          status: advancingPct >= 55 ? 'TÍCH CỰC' : advancingPct <= 40 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
        },
      ],
    };
  }

  const earlyAlpha = computeEarlyAlphaSnapshot({
    tickers: topTickers,
    scannerRows,
    streamHealth: sourcesHealth,
  });

  const builtPayload = {
    tickersCount: tickers.length,
    btcTicker,
    ethTicker,
    global: {
      ...global,
      dataQuality: {
        ...global.dataQuality,
        consensusExchanges: quality.consensusExchanges,
        crossExchangeSpreadBps: quality.crossExchangeSpreadBps,
        outlierSymbols: quality.outlierSymbols,
        hasOutliers: quality.hasOutliers,
        sourcesHealth,
        streamMode: quality.streamMode,
      },
    },
    regime,
    dataQuality: quality,
    scannerRows,
    earlyAlpha,
    advancingPct,
    tickers,
    sourcesHealth,
  };
  writeKvJson(env, ctx, overviewHotKey, builtPayload, 15);
  return builtPayload;
}

async function fetchEdgeHeatmap(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext,
  forceRefresh = false
): Promise<MarketHeatmapResponse | null> {
  const hotKey = 'edge:market:heatmap:v1';
  if (!forceRefresh) {
    const cached = await readKvJson<MarketHeatmapResponse>(env, hotKey);
    if (cached && Array.isArray(cached.coins) && cached.coins.length > 0) {
      return cached;
    }
  }

  const tickerPayload = await fetchEdgeMultiExchangeTickers(env, ctx, forceRefresh);
  if (!tickerPayload) return null;

  let rawCoins: RawMarketCapCoin[] = [];
  let source = 'Binance · Bybit · OKX Edge Liquidity';

  // Primary: CoinGecko markets -> Failover 1: CoinPaprika -> Failover 2: Exchange liquidity rank
  try {
    const cg = await fetchEdgeJson<
      Array<{
        id: string;
        symbol: string;
        name: string;
        market_cap_rank: number;
        market_cap: number;
        current_price: number;
        price_change_percentage_24h: number | null;
        total_volume: number;
      }>
    >(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=85&page=1&sparkline=false&price_change_percentage=24h',
      4500
    );
    rawCoins = (Array.isArray(cg.data) ? cg.data : [])
      .filter((r) => r && r.symbol && Number(r.current_price) > 0 && Number(r.market_cap) > 0)
      .map((r, i) => ({
        id: r.id,
        symbol: r.symbol.toUpperCase(),
        name: r.name,
        marketCapRank: r.market_cap_rank || i + 1,
        marketCapUsd: Number(r.market_cap),
        price: Number(r.current_price),
        priceChange24hPct: Number(r.price_change_percentage_24h ?? 0),
        volume24hUsd: Number(r.total_volume ?? 0),
      }));
    if (rawCoins.length >= 40) {
      source = 'CoinGecko Market Cap + Edge Consensus';
    }
  } catch {
    // failover
  }

  if (rawCoins.length < 40) {
    try {
      const cp = await fetchEdgeJson<
        Array<{
          id: string;
          symbol: string;
          name: string;
          rank: number;
          quotes?: {
            USD?: {
              price: number;
              volume_24h: number;
              market_cap: number;
              percent_change_24h: number;
            };
          };
        }>
      >('https://api.coinpaprika.com/v1/tickers?limit=90', 4500);
      rawCoins = (Array.isArray(cp.data) ? cp.data : [])
        .filter((r) => r?.quotes?.USD && r.quotes.USD.market_cap > 0 && r.quotes.USD.price > 0)
        .map((r, i) => ({
          id: r.id,
          symbol: r.symbol.toUpperCase(),
          name: r.name,
          marketCapRank: r.rank || i + 1,
          marketCapUsd: Number(r.quotes!.USD!.market_cap),
          price: Number(r.quotes!.USD!.price),
          priceChange24hPct: Number(r.quotes!.USD!.percent_change_24h ?? 0),
          volume24hUsd: Number(r.quotes!.USD!.volume_24h ?? 0),
        }));
      if (rawCoins.length >= 30) {
        source = 'CoinPaprika Market Cap + Edge Consensus';
      }
    } catch {
      // fallback to live exchange tickers
    }
  }

  if (rawCoins.length < 20) {
    rawCoins = tickerPayload.tickers.slice(0, 65).map((tk, idx) => ({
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
    coins: normalizeTop50HeatmapCoins(rawCoins, tickerPayload.tickers),
    fetchedAt: Date.now(),
    source,
    dataQuality: tickerPayload.quality,
  };
  writeKvJson(env, ctx, hotKey, resp, 60);
  return resp;
}

interface EdgeYahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

interface EdgeTreasuryRatesResponse {
  data?: Array<{
    security_desc?: string;
    avg_interest_rate_amt?: string;
  }>;
}

async function fetchEdgeYahooQuote(params: {
  yahooSymbol: string;
  displaySymbol: string;
  nameVi: string;
  category: MacroAssetCategory;
}): Promise<MacroAssetQuote> {
  const now = Date.now();
  const encoded = encodeURIComponent(params.yahooSymbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=1mo&interval=1d`;
  let payload: EdgeYahooChartResponse | null = null;
  try {
    const res = await fetchEdgeJson<EdgeYahooChartResponse>(url, 3800);
    payload = res.data;
  } catch {
    payload = null;
  }

  if (!payload) {
    return normalizeMacroAssetQuote({
      symbol: params.displaySymbol,
      nameVi: params.nameVi,
      category: params.category,
      latestRawPrice: null,
      source: 'Yahoo Finance (Unavailable)',
      now,
    });
  }

  const result = payload.chart?.result?.[0];
  const meta = result?.meta;
  const quote = result?.indicators?.quote?.[0];
  const rawCloses = (quote?.close ?? []).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const rawVolumes = (quote?.volume ?? []).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  );

  const latestPrice =
    typeof meta?.regularMarketPrice === 'number' &&
    Number.isFinite(meta.regularMarketPrice) &&
    meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : rawCloses[rawCloses.length - 1] ?? null;

  if (latestPrice === null) {
    return normalizeMacroAssetQuote({
      symbol: params.displaySymbol,
      nameVi: params.nameVi,
      category: params.category,
      latestRawPrice: null,
      regularMarketTimeSec: meta?.regularMarketTime ?? null,
      source: 'Yahoo Finance (No Quote)',
      now,
    });
  }

  const prev1d =
    rawCloses.length >= 2
      ? rawCloses[rawCloses.length - 2]
      : typeof meta?.previousClose === 'number' && meta.previousClose > 0
      ? meta.previousClose
      : typeof meta?.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
      ? meta.chartPreviousClose
      : null;

  const prev5d =
    rawCloses.length >= 6 ? rawCloses[rawCloses.length - 6] : rawCloses.length >= 2 ? rawCloses[0] : null;

  const latestVol =
    rawVolumes.length > 0 && rawVolumes[rawVolumes.length - 1] > 0
      ? rawVolumes[rawVolumes.length - 1]
      : typeof meta?.regularMarketVolume === 'number' && meta.regularMarketVolume > 0
      ? meta.regularMarketVolume
      : null;

  return normalizeMacroAssetQuote({
    symbol: params.displaySymbol,
    nameVi: params.nameVi,
    category: params.category,
    latestRawPrice: latestPrice,
    prev1dRawPrice: prev1d,
    prev5dRawPrice: prev5d,
    latestVolume: latestVol,
    regularMarketTimeSec: meta?.regularMarketTime ?? null,
    source: 'Yahoo Finance · Edge Direct',
    now,
  });
}

async function fetchEdgeTreasuryBillRate(): Promise<number | null> {
  const url =
    'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/avg_interest_rates?sort=-record_date&page[size]=6';
  try {
    const res = await fetchEdgeJson<EdgeTreasuryRatesResponse>(url, 3800);
    const rows = res.data?.data ?? [];
    const bill =
      rows.find((r) => (r.security_desc ?? '').toLowerCase().includes('treasury bills')) ?? rows[0];
    const parsed = bill?.avg_interest_rate_amt ? Number(bill.avg_interest_rate_amt) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(3)) : null;
  } catch {
    return null;
  }
}

export async function fetchEdgeMacroContext(
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext,
  forceRefresh = false
): Promise<MacroContextSummary> {
  const kvKey = 'edge:market:macro:v1';
  if (!forceRefresh) {
    const cached = await readKvJson<MacroContextSummary>(env, kvKey);
    if (cached && cached.dataAvailable && Date.now() - cached.generatedAt <= 120_000) {
      return cached;
    }
  }

  const [dxy, us10y, sp500, ibit, fbtc, etha, treasuryAvgBillRatePct] = await Promise.all([
    fetchEdgeYahooQuote({
      yahooSymbol: 'DX-Y.NYB',
      displaySymbol: 'DXY',
      nameVi: 'Chỉ số USD (DXY)',
      category: 'FX_INDEX',
    }),
    fetchEdgeYahooQuote({
      yahooSymbol: '^TNX',
      displaySymbol: 'US10Y',
      nameVi: 'Lợi suất Trái phiếu Mỹ 10Y',
      category: 'YIELD',
    }),
    fetchEdgeYahooQuote({
      yahooSymbol: '^GSPC',
      displaySymbol: 'SP500',
      nameVi: 'Chỉ số S&P 500',
      category: 'EQUITY',
    }),
    fetchEdgeYahooQuote({
      yahooSymbol: 'IBIT',
      displaySymbol: 'IBIT',
      nameVi: 'BlackRock iShares Bitcoin Trust',
      category: 'SPOT_ETF',
    }),
    fetchEdgeYahooQuote({
      yahooSymbol: 'FBTC',
      displaySymbol: 'FBTC',
      nameVi: 'Fidelity Wise Origin Bitcoin',
      category: 'SPOT_ETF',
    }),
    fetchEdgeYahooQuote({
      yahooSymbol: 'ETHA',
      displaySymbol: 'ETHA',
      nameVi: 'BlackRock iShares Ethereum Trust',
      category: 'SPOT_ETF',
    }),
    fetchEdgeTreasuryBillRate(),
  ]);

  const summary = computeMacroContextSummary({
    dxy,
    us10y,
    sp500,
    etfProxies: [ibit, fbtc, etha],
    treasuryAvgBillRatePct,
    now: Date.now(),
  });

  if (summary.dataAvailable) {
    writeKvJson(env, ctx, kvKey, summary, 120);
  }
  return summary;
}

function resolveEdgeRequestId(request: Request): string {
  const incoming = request.headers.get('X-Request-Id')?.trim();
  if (incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

function attachRequestId(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  if (!headers.has('X-Request-Id')) {
    headers.set('X-Request-Id', requestId);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleEdgeRequest(
  request: Request,
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext
): Promise<Response> {
  const requestId = resolveEdgeRequestId(request);
  const res = await handleEdgeRequestInternal(request, env, ctx, requestId);
  return attachRequestId(res, requestId);
}

async function handleEdgeRequestInternal(
  request: Request,
  env: EdgeGatewayEnv,
  ctx: EdgeExecutionContext | undefined,
  requestId: string
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);
  if (corsHeaders === null) {
    return jsonResponse({ error: 'Cross-origin request blocked by CORS allowlist' }, 403);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders } });
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const maintenanceMode = env.NEXUS_MAINTENANCE_MODE === 'true';

  if (maintenanceMode && path !== '/api/health/live') {
    return jsonResponse(
      {
        status: 'maintenance',
        operationalState: 'MAINTENANCE',
        ready: false,
        error: 'Platform is temporarily in scheduled maintenance.',
      },
      503,
      corsHeaders
    );
  }

  // ==================== CLASS A: EDGE LOCAL STATELESS ROUTES ====================

  if (path === '/api/health/live') {
    return jsonResponse(
      { live: true, runtime: 'CLOUDFLARE_EDGE_WORKER', timestamp: Date.now() },
      200,
      corsHeaders
    );
  }

  if (path.startsWith('/api/execution/live')) {
    return jsonResponse(
      {
        error: 'LIVE EXECUTION NOT IMPLEMENTED: Signed real-money exchange execution is disabled.',
        code: 'LIVE_EXECUTION_NOT_IMPLEMENTED',
        routeClass: 'E_NOT_IMPLEMENTED',
        liveTradingEnabled: false,
        liveConnectorImplemented: false,
        liveReadinessState: 'LOCKED',
      },
      501,
      corsHeaders
    );
  }

  if (path.startsWith('/api/auth/')) {
    const authResponse = await handleEdgeAuthRoutes(
      request,
      path,
      env,
      jsonResponse,
      corsHeaders
    );
    if (authResponse) return authResponse;
  }

  if ((path === '/api/market/overview' || path === '/api/market/scanner') && request.method === 'GET') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const built = await buildEdgeScannerAndOverview(env, ctx, forceRefresh);
    if (!built) {
      return jsonResponse(
        {
          error: 'Upstream spot market feeds temporarily unavailable.',
          dataQuality: { status: 'ERROR', statusLevel: 'OFFLINE', isStale: true, completenessPct: 0 },
        },
        503,
        corsHeaders
      );
    }

    if (path === '/api/market/scanner') {
      return jsonResponse(
        {
          rows: built.scannerRows,
          tickersCount: built.tickersCount,
          regime: built.regime,
          dataQuality: built.dataQuality,
          runtime: 'CLOUDFLARE_EDGE_WORKER',
        },
        200,
        {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
        }
      );
    }

    const { tickers: _ignoredTickers, sourcesHealth: _ignoredHealth, ...overviewPayload } = built;
    return jsonResponse(
      {
        ...overviewPayload,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
      }
    );
  }

  if (path === '/api/market/coins' && request.method === 'GET') {
    const q = (url.searchParams.get('q') || '').slice(0, 40).trim();
    const rawLimit = Number(url.searchParams.get('limit') || 220);
    const limit = Number.isFinite(rawLimit) ? Math.min(300, Math.max(10, Math.round(rawLimit))) : 220;
    const includeJunk = url.searchParams.get('includeJunk') === '1';

    const tickerPayload = await fetchEdgeMultiExchangeTickers(env, ctx);
    if (!tickerPayload) {
      return jsonResponse(
        { error: 'Upstream spot market feeds temporarily unavailable.', coins: [], totalTickers: 0 },
        503,
        corsHeaders
      );
    }

    const liveCoins: CoinDirectoryItem[] = tickerPayload.tickers.map((tk) => {
      const base = tk.baseAsset.toUpperCase();
      const meta =
        POPULAR_COIN_BY_BASE.get(base) ?? POPULAR_COIN_BY_BASE.get(stripMultiplierPrefix(base));
      const cq = evaluateCoinQuality({
        ticker: tk,
        marketCapDirAvailable: false,
        futuresFeedOnline: false,
      });
      return {
        symbol: tk.symbol,
        baseAsset: base,
        name: meta?.name ?? base,
        sector: meta?.sector ?? 'MARKET',
        aliases: meta?.aliases ?? [],
        popularityRank: meta?.popularityRank ?? 9999,
        price: tk.price,
        priceChange24hPct: tk.priceChange24hPct,
        volume24hQuote: tk.volume24hQuote,
        consensusSources: tk.consensusSources,
        isJunk: cq.isJunk,
        qualityScore: cq.score,
        hasLiveFeed: true,
      };
    });

    const merged = buildCoinDirectoryFromSources({
      liveCoins,
      includeUnlistedPopular: q.length >= 2,
    });
    const ranked = searchCoinDirectory(merged, q, {
      limit,
      includeJunk: includeJunk || q.length >= 2,
    });

    return jsonResponse(
      {
        totalTickers: tickerPayload.tickers.length,
        coins: ranked,
        source: tickerPayload.quality.source,
        fetchedAt: tickerPayload.quality.fetchedAt,
        dataQuality: tickerPayload.quality,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
      }
    );
  }

  if (path === '/api/market/heatmap' && request.method === 'GET') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const heatmap = await fetchEdgeHeatmap(env, ctx, forceRefresh);
    if (!heatmap) {
      return jsonResponse(
        { error: 'Upstream spot market feeds temporarily unavailable.', coins: [] },
        503,
        corsHeaders
      );
    }
    return jsonResponse(heatmap, 200, {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=20, stale-while-revalidate=40',
    });
  }

  if (path.startsWith('/api/market/klines/') && request.method === 'GET') {
    const rawSym = decodeURIComponent(path.replace('/api/market/klines/', ''));
    const symbol = sanitizeEdgeSymbol(rawSym);
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const timeframe = normalizeEdgeTimeframe(url.searchParams.get('timeframe'), '15m');
    const rawLimit = Number(url.searchParams.get('limit') || 84);
    const limit = Number.isFinite(rawLimit) ? Math.min(240, Math.max(20, Math.round(rawLimit))) : 84;

    const klines = await fetchEdgeKlines(symbol, timeframe, limit, env, ctx);
    if (!klines) {
      return jsonResponse(
        {
          error: `Candlestick feeds temporarily unavailable for ${symbol} (${timeframe}).`,
          candles: [],
          quality: buildEdgeDataQuality('Edge Klines Failover', Date.now(), 0, 0, [
            'Binance/Bybit/OKX kline feeds unreachable.',
          ]),
        },
        503,
        corsHeaders
      );
    }
    return jsonResponse(klines, 200, {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=10, stale-while-revalidate=20',
    });
  }

  if (path.startsWith('/api/market/coin/') && request.method === 'GET') {
    const rawSym = decodeURIComponent(path.replace('/api/market/coin/', ''));
    const symbol = sanitizeEdgeSymbol(rawSym);
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const tf = normalizeEdgeTimeframe(url.searchParams.get('timeframe'), '1h');
    const higherTf: Timeframe =
      tf === '1m' || tf === '5m' ? '15m' : tf === '15m' || tf === '30m' ? '1h' : tf === '1h' ? '4h' : '1d';

    const [tickerPayload, kRes, hRes, btcRes, global] = await Promise.all([
      fetchEdgeMultiExchangeTickers(env, ctx),
      fetchEdgeKlines(symbol, tf, 200, env, ctx),
      fetchEdgeKlines(symbol, higherTf, 120, env, ctx),
      symbol !== 'BTCUSDT' ? fetchEdgeKlines('BTCUSDT', tf, 200, env, ctx) : Promise.resolve(null),
      fetchEdgeGlobalOverview(env, ctx),
    ]);

    if (!kRes) {
      return jsonResponse(
        { error: `Market kline data unavailable for ${symbol} (${tf}).` },
        503,
        corsHeaders
      );
    }

    const foundTicker = tickerPayload?.tickers.find((tk) => tk.symbol === symbol);
    const lastCandle = kRes.candles[kRes.candles.length - 1];
    const price = foundTicker?.price || lastCandle?.close || 0;
    const [deriv, perpRes] = await Promise.all([
      fetchEdgeOrderBookAndDerivatives(symbol, price),
      fetchEdgePerpKlines(symbol, tf, 48),
    ]);
    const syncedCandles =
      price > 0 && kRes.candles.length > 0
        ? applyLiveTickToCandles(kRes.candles, price, tf, Date.now(), 260)
        : kRes.candles;

    const primarySplit = splitClosedAndLiveCandle(syncedCandles, tf);
    const analysisCandles = primarySplit.analysisCandles;
    const higherSplit =
      hRes && hRes.candles.length >= 25 ? splitClosedAndLiveCandle(hRes.candles, higherTf) : null;

    const ticker: MarketTicker = foundTicker ?? {
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      exchange: kRes.quality.source,
      marketType: 'SPOT',
      price,
      priceChange24hPct: 0,
      high24h: lastCandle?.high || price,
      low24h: lastCandle?.low || price,
      volume24hQuote: (lastCandle?.volume || 0) * price,
      volume24hBase: lastCandle?.volume || 0,
    };
    if (deriv.openInterestUsd && !ticker.openInterestUsd) ticker.openInterestUsd = deriv.openInterestUsd;
    if (deriv.longShortRatio && !ticker.longShortRatio) ticker.longShortRatio = deriv.longShortRatio;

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
      perpCandles: perpRes.candles,
      liquidity,
      currentPrice: price,
      openInterestUsd: ticker.openInterestUsd,
      longShortRatio: ticker.longShortRatio,
      fundingRate: ticker.fundingRate,
      spotSource: kRes.quality.source,
      perpSource: perpRes.source,
    });
    const evaluatedMicro = evaluateSymbolMicrostructure({
      symbol,
      orderBook: deriv.orderBook,
      currentPrice: price,
      candles: syncedCandles,
      liquidity,
      cvdLiquidation,
    });
    const coinQuality = evaluateCoinQuality({
      ticker,
      marketCapDirAvailable: false,
      candles: analysisCandles,
      futuresFeedOnline: perpRes.candles.length >= 12 || Boolean(deriv.openInterestUsd),
    });

    const coinSpreadBps =
      ticker.crossExchangeSpreadBps ?? tickerPayload?.quality.crossExchangeSpreadBps ?? 0;
    const crossExchangeAnomaly = coinSpreadBps > 150;
    const isStaleFeed = Boolean(kRes.quality.isStale || tickerPayload?.quality.isStale);
    const combinedQuality: DataQualityReport = {
      ...kRes.quality,
      completenessPct: Math.min(
        kRes.quality.completenessPct,
        tickerPayload?.quality.completenessPct ?? 100
      ),
      consensusExchanges: tickerPayload?.quality.consensusExchanges,
      crossExchangeSpreadBps: coinSpreadBps,
      isStale: isStaleFeed,
      status: crossExchangeAnomaly ? 'ERROR' : isStaleFeed ? 'STALE' : kRes.quality.status,
      integrityClassification: crossExchangeAnomaly
        ? 'CROSS_EXCHANGE_ANOMALY'
        : kRes.quality.integrityClassification,
      isIntegrityVerified:
        !isStaleFeed &&
        kRes.quality.status !== 'ERROR' &&
        (kRes.quality.isIntegrityVerified ?? true) &&
        !crossExchangeAnomaly,
      timeframe: tf,
      candleConfirmationStatus: primarySplit.candleConfirmationStatus,
      sourcesHealth: tickerPayload?.sourcesHealth,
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

    return jsonResponse(
      {
        ticker,
        timeframe: tf,
        higherTimeframe: higherTf,
        candles: syncedCandles,
        orderBook: deriv.orderBook,
        microstructure: evaluatedMicro.microstructure,
        primaryTech,
        higherTech,
        quant,
        liquidity,
        global,
        macroContext: await fetchEdgeMacroContext(env, ctx),
        cvdLiquidation,
        coinQuality,
        preliminarySignal,
        relevantNews: [],
        dataQuality: combinedQuality,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/early-alpha' && request.method === 'GET') {
    const rawLimit = Number(url.searchParams.get('limit') || 12);
    const limit = Number.isFinite(rawLimit) ? Math.min(24, Math.max(3, Math.round(rawLimit))) : 12;
    const tickerPayload = await fetchEdgeMultiExchangeTickers(env, ctx);
    if (!tickerPayload) {
      return jsonResponse({ error: 'Market feeds unavailable.' }, 503, corsHeaders);
    }
    return jsonResponse(
      computeEarlyAlphaSnapshot({
        tickers: tickerPayload.tickers.slice(0, 80),
        streamHealth: tickerPayload.sourcesHealth,
        limit,
      }),
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/volatility-analysis-24h' && request.method === 'GET') {
    const rawLimit = Number(url.searchParams.get('limit') || 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(3, Math.round(rawLimit))) : 10;
    const tickerPayload = await fetchEdgeMultiExchangeTickers(env, ctx);
    if (!tickerPayload) {
      return jsonResponse({ error: 'Market feeds unavailable.' }, 503, corsHeaders);
    }
    const top = tickerPayload.tickers.slice(0, limit);
    const klines = await Promise.allSettled(
      top.map((tk) => fetchEdgeKlines(tk.symbol, '1h', 25, env, ctx))
    );
    const stats = top.map((tk, i) => {
      const r = klines[i];
      return computeCoinPriceStdDev24h(
        r.status === 'fulfilled' && r.value ? r.value.candles : [],
        tk
      );
    });
    return jsonResponse(
      summarizeMarketVolatility24h(stats, `${tickerPayload.quality.source} · Edge 1H Klines`),
      200,
      corsHeaders
    );
  }

  if (path.startsWith('/api/market/volatility-forecast/') && request.method === 'GET') {
    const rawSym = decodeURIComponent(path.replace('/api/market/volatility-forecast/', ''));
    const symbol = sanitizeEdgeSymbol(rawSym);
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const kRes = await fetchEdgeKlines(symbol, '1h', 96, env, ctx);
    if (!kRes) {
      return jsonResponse({ error: `Candles unavailable for ${symbol}` }, 503, corsHeaders);
    }
    return jsonResponse(
      buildQuantVolatilityForecast(symbol, kRes.candles, kRes.quality.source, kRes.quality.isStale),
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/correlation-matrix' && request.method === 'GET') {
    const winParam = url.searchParams.get('window');
    const window: CorrelationWindow = winParam === '24h' || winParam === '30d' ? winParam : '7d';
    const rawLimit = Number(url.searchParams.get('limit') || 8);
    const limit = Number.isFinite(rawLimit) ? Math.min(12, Math.max(3, Math.round(rawLimit))) : 8;
    const tickerPayload = await fetchEdgeMultiExchangeTickers(env, ctx);
    if (!tickerPayload) {
      return jsonResponse({ error: 'Market feeds unavailable.' }, 503, corsHeaders);
    }
    const top = tickerPayload.tickers.slice(0, limit);
    const tf: Timeframe = window === '24h' ? '1h' : window === '30d' ? '1d' : '4h';
    const bars = window === '24h' ? 25 : window === '30d' ? 31 : 43;
    const klines = await Promise.allSettled(
      top.map((tk) => fetchEdgeKlines(tk.symbol, tf, bars, env, ctx))
    );
    const seriesList = top.map((tk, i) => ({
      ticker: tk,
      candles: klines[i].status === 'fulfilled' && klines[i].value ? klines[i].value!.candles : [],
    }));
    return jsonResponse(
      buildCorrelationMatrix(seriesList, window, `${tickerPayload.quality.source} · Edge Klines`),
      200,
      corsHeaders
    );
  }

  if (path.startsWith('/api/market/long-term-forecast/') && request.method === 'GET') {
    const rawSym = decodeURIComponent(path.replace('/api/market/long-term-forecast/', ''));
    const symbol = sanitizeEdgeSymbol(rawSym);
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const mode: LongTermHorizonMode =
      (url.searchParams.get('mode') || 'MONTHLY').toUpperCase() === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const interval: '1d' | '1w' = mode === 'YEARLY' ? '1w' : '1d';
    const kRes = await fetchEdgeKlines(symbol, interval, mode === 'YEARLY' ? 200 : 240, env, ctx);
    if (!kRes) {
      return jsonResponse({ error: `Candles unavailable for ${symbol}` }, 503, corsHeaders);
    }
    return jsonResponse(
      buildLongTermRegressionForecast({
        symbol,
        mode,
        candles: kRes.candles,
        intervalUsed: interval,
        source: kRes.quality.source,
      }),
      200,
      corsHeaders
    );
  }

  if (path.startsWith('/api/market/price-forecast/') && request.method === 'GET') {
    const rawSym = decodeURIComponent(path.replace('/api/market/price-forecast/', ''));
    const symbol = sanitizeEdgeSymbol(rawSym);
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const tf = normalizeEdgeTimeframe(url.searchParams.get('timeframe'), '1h');
    const horizonSteps = Number(url.searchParams.get('horizon')) === 24 ? 24 : 12;
    const kRes = await fetchEdgeKlines(symbol, tf, 120, env, ctx);
    if (!kRes) {
      return jsonResponse({ error: `Candles unavailable for ${symbol}` }, 503, corsHeaders);
    }
    const split = splitClosedAndLiveCandle(kRes.candles, tf);
    const analysisCandles = split.analysisCandles.length >= 25 ? split.analysisCandles : kRes.candles;
    const tech = analyzeTechnicals(analysisCandles, tf);
    const quant = analyzeQuantMetrics(analysisCandles, tf, analysisCandles);
    const liquidity = analyzeLiquidityAndSMC(analysisCandles);
    return jsonResponse(
      buildQuantPriceForecastBaseline({
        symbol,
        timeframe: tf,
        candles: analysisCandles,
        tech,
        quant,
        liquidity,
        horizonSteps,
        source: kRes.quality.source,
        isStale: kRes.quality.isStale,
      }),
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/trend-prediction' && request.method === 'GET') {
    const symbol = sanitizeEdgeSymbol(url.searchParams.get('symbol') || 'BTCUSDT');
    if (!symbol) {
      return jsonResponse({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);
    }
    const rawHor = String(url.searchParams.get('horizon') || '24H').toUpperCase();
    const horizon = (rawHor in HORIZON_SPEC ? rawHor : '24H') as keyof typeof HORIZON_SPEC;
    const spec = HORIZON_SPEC[horizon];
    const [tickerPayload, global, kPrimary, k1h, k4h] = await Promise.all([
      fetchEdgeMultiExchangeTickers(env, ctx),
      fetchEdgeGlobalOverview(env, ctx),
      fetchEdgeKlines(symbol, spec.anchorTimeframe, 120, env, ctx),
      spec.anchorTimeframe !== '1h'
        ? fetchEdgeKlines(symbol, '1h', 90, env, ctx)
        : Promise.resolve(null),
      spec.anchorTimeframe !== '4h'
        ? fetchEdgeKlines(symbol, '4h', 80, env, ctx)
        : Promise.resolve(null),
    ]);
    if (!kPrimary) {
      return jsonResponse({ error: `Candles unavailable for ${symbol}` }, 503, corsHeaders);
    }
    const candlesByTf: Partial<Record<Timeframe, OHLCV[]>> = {
      [spec.anchorTimeframe]: kPrimary.candles,
    };
    if (k1h?.candles?.length) candlesByTf['1h'] = k1h.candles;
    if (k4h?.candles?.length) candlesByTf['4h'] = k4h.candles;

    const tickers = tickerPayload?.tickers ?? [];
    const ticker = tickers.find((tk) => tk.symbol === symbol) || null;
    const btcTicker = tickers.find((tk) => tk.symbol === 'BTCUSDT') || tickers[0] || null;
    const advancingPct =
      tickers.length > 0
        ? (tickers.filter((tk) => tk.priceChange24hPct > 0).length / tickers.length) * 100
        : 50;

    return jsonResponse(
      buildMarketTrendPrediction({
        symbol,
        horizon,
        candlesByTf,
        livePrice: ticker?.price,
        ticker,
        btcTicker,
        advancingPct,
        global,
        source: `${kPrimary.quality.source} · Edge`,
        isStale: Boolean(kPrimary.quality.isStale || tickerPayload?.quality.isStale),
      }),
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/sentiment' && request.method === 'GET') {
    const [tickerPayload, global, news] = await Promise.all([
      fetchEdgeMultiExchangeTickers(env, ctx),
      fetchEdgeGlobalOverview(env, ctx),
      fetchEdgeCryptoNews(env, ctx),
    ]);
    const tickers = tickerPayload?.tickers ?? [];
    const btc = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
    const eth = tickers.find((t) => t.symbol === 'ETHUSDT') || null;
    const adv =
      tickers.length > 0
        ? (tickers.filter((t) => t.priceChange24hPct > 0).length / tickers.length) * 100
        : 50;
    return jsonResponse(
      buildQuantMarketSentimentBaseline({
        global,
        btcTicker: btc,
        ethTicker: eth,
        advancingPct: adv,
        scannerRows: [],
        news,
      }),
      200,
      corsHeaders
    );
  }

  if (path === '/api/market/onchain-flow' && request.method === 'GET') {
    const [tickerPayload, global] = await Promise.all([
      fetchEdgeMultiExchangeTickers(env, ctx),
      fetchEdgeGlobalOverview(env, ctx),
    ]);
    const tickers = tickerPayload?.tickers ?? [];
    const btc = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0] || null;
    return jsonResponse(buildFallbackOnChainSummary(btc, global), 200, corsHeaders);
  }

  if (path === '/api/market/macro' && request.method === 'GET') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const macro = await fetchEdgeMacroContext(env, ctx, forceRefresh);
    return jsonResponse(macro, 200, {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
    });
  }

  if (path === '/api/signals/live-radar' && request.method === 'GET') {
    const tf = normalizeEdgeTimeframe(url.searchParams.get('timeframe'), '1h');
    const higherTf: Timeframe =
      tf === '1m' || tf === '5m' ? '15m' : tf === '15m' || tf === '30m' ? '1h' : tf === '1h' ? '4h' : '1d';
    const [tickerPayload, global, macro] = await Promise.all([
      fetchEdgeMultiExchangeTickers(env, ctx),
      fetchEdgeGlobalOverview(env, ctx),
      fetchEdgeMacroContext(env, ctx),
    ]);
    if (!tickerPayload) {
      return jsonResponse({ error: 'Market feeds unavailable.' }, 503, corsHeaders);
    }
    const majors = tickerPayload.tickers.slice(0, 8);
    const kRes = await Promise.allSettled(
      majors.map(async (tk) => {
        const [pRes, hRes] = await Promise.all([
          fetchEdgeKlines(tk.symbol, tf, 120, env, ctx),
          fetchEdgeKlines(tk.symbol, higherTf, 80, env, ctx),
        ]);
        return { tk, pRes, hRes };
      })
    );
    const candidates = kRes
      .filter(
        (
          r
        ): r is PromiseFulfilledResult<{
          tk: MarketTicker;
          pRes: EdgeKlinesPayload | null;
          hRes: EdgeKlinesPayload | null;
        }> => r.status === 'fulfilled' && Boolean(r.value.pRes)
      )
      .map(({ value: { tk, pRes, hRes } }) => {
        const primary = pRes!;
        const split = splitClosedAndLiveCandle(primary.candles, tf);
        const hSplit = hRes ? splitClosedAndLiveCandle(hRes.candles, higherTf) : null;
        const tech = analyzeTechnicals(split.analysisCandles, tf);
        const hTech =
          hSplit && hSplit.analysisCandles.length >= 25
            ? analyzeTechnicals(hSplit.analysisCandles, higherTf)
            : undefined;
        const quant = analyzeQuantMetrics(split.analysisCandles, tf, split.analysisCandles);
        const liq = analyzeLiquidityAndSMC(split.analysisCandles);
        const quality: DataQualityReport = {
          ...primary.quality,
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
        return scoreAndRankRadarCandidate(sig, { macro });
      });

    return jsonResponse(buildLiveRadarSummary(tf, candidates, 120, macro), 200, corsHeaders);
  }

  if (path === '/api/news' && request.method === 'GET') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const items = await fetchEdgeCryptoNews(env, ctx, forceRefresh);
    return jsonResponse(
      {
        items,
        fetchedAt: items[0]?.publishedAt || 0,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=120',
      }
    );
  }

  if (path === '/api/news/digest' && request.method === 'GET') {
    const items = await fetchEdgeCryptoNews(env, ctx);
    return jsonResponse(
      {
        digest: buildDeterministicNewsDigest(items),
        news: items,
      },
      200,
      corsHeaders
    );
  }

  // ==================== CLASS B: EDGE DB READ ROUTES ====================

  if (path === '/api/health' || path === '/api/health/ready') {
    const db = await pingEdgeDatabase(env);
    const dbDown = db.configured && !db.connected;
    const sessionSecretValid = Boolean(env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16);
    const sessionMissingWithDb = db.configured && !sessionSecretValid;
    const geminiKey = env.GEMINI_API_KEY?.trim() || '';
    const geminiConfigured =
      Boolean(geminiKey) && geminiKey.length >= 20 && !geminiKey.includes('MY_GEMINI_API_KEY');
    const state = dbDown || sessionMissingWithDb ? 'DEGRADED' : 'HEALTHY';
    const ready = !dbDown && !sessionMissingWithDb;
    const statusCode = path === '/api/health/ready' && !ready ? 503 : 200;
    return jsonResponse(
      {
        status: ready ? 'ok' : 'degraded',
        operationalState: state,
        environment: env.ENVIRONMENT || 'production',
        ready,
        requestId,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
        timestamp: Date.now(),
        storage: {
          adapterMode: db.connected ? 'SERVERLESS_PG_HTTP' : db.configured ? 'DEGRADED' : 'STATELESS_EDGE',
          dbConfigured: db.configured,
          dbConnected: db.connected,
          provider: db.provider,
          dbError: db.error,
          latencyMs: db.latencyMs,
        },
        diagnostics: {
          sessionSecretValid,
          adminClaimPasscodeConfigured: Boolean(env.ADMIN_CLAIM_PASSCODE?.trim()),
          geminiConfigured,
          kvBound: Boolean(env.NEXUS_CACHE_KV),
          queueBound: Boolean(env.NEXUS_EVENTS_QUEUE),
          testnetConnectorsConfigured: {
            binance: Boolean(env.BINANCE_TESTNET_API_KEY?.trim()),
            bybit: Boolean(env.BYBIT_TESTNET_API_KEY?.trim()),
            okx: Boolean(env.OKX_DEMO_API_KEY?.trim()),
          },
        },
        aiModelRegistry: updateSharedGeminiRegistryConfig(geminiConfigured),
      },
      statusCode,
      corsHeaders
    );
  }

  if (path === '/api/storage/status' && request.method === 'GET') {
    const db = await pingEdgeDatabase(env);
    return jsonResponse(
      {
        adapterMode: db.connected ? 'SERVERLESS_PG_HTTP' : db.configured ? 'DEGRADED' : 'STATELESS_EDGE',
        isDurableProductionDb: db.connected,
        dbConfigured: db.configured,
        dbConnected: db.connected,
        provider: db.provider,
        dbError: db.error,
        schemaFile: 'db/schema.sql',
        warning: db.connected
          ? null
          : 'Zero-VPS Edge stateless mode: configure NEON_HTTP_SQL_ENDPOINT or SUPABASE_URL to persist user accounts and paper ledger.',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/risk/kill-switch' && request.method === 'GET') {
    const killSwitch = await readEdgeKillSwitch(env, maintenanceMode);
    return jsonResponse({ killSwitch, runtime: 'CLOUDFLARE_EDGE_WORKER' }, 200, corsHeaders);
  }

  if (path === '/api/signals' && request.method === 'GET') {
    const [storedSignals, tickerPayload] = await Promise.all([
      readEdgeSignals(env, 100),
      fetchEdgeMultiExchangeTickers(env, ctx),
    ]);
    const priceMap: Record<string, number> = {};
    for (const tk of tickerPayload?.tickers ?? []) {
      priceMap[tk.symbol] = tk.price;
    }
    const evaluated = evaluateSignalsWithPrices(storedSignals, priceMap);
    return jsonResponse(
      {
        signals: evaluated.signals,
        stats: computeSignalPerformanceStats(evaluated.signals),
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/debates' && request.method === 'GET') {
    const debates = await readEdgeDebates(env, 25);
    return jsonResponse({ debates, runtime: 'CLOUDFLARE_EDGE_WORKER' }, 200, corsHeaders);
  }

  if (path === '/api/alerts' && request.method === 'GET') {
    const authCtx = await authenticateEdgeRequest(request, env);
    const verifiedUserId = authCtx.authenticated && authCtx.user ? authCtx.user.id : null;
    const [globalAlerts, userWs] = await Promise.all([
      readEdgeGlobalAlerts(env),
      verifiedUserId ? readEdgeUserWorkspace(env, verifiedUserId) : Promise.resolve(null),
    ]);
    const privateAlerts = Array.isArray(userWs?.alerts) ? userWs.alerts : [];
    const rules = verifiedUserId && Array.isArray(userWs?.priceAlertRules) ? userWs.priceAlertRules : [];
    return jsonResponse(
      {
        alerts: [...privateAlerts, ...globalAlerts].slice(0, 80),
        rules,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/bootstrap' && request.method === 'GET') {
    const authCtx = await authenticateEdgeRequest(request, env);
    const verifiedUser = authCtx.authenticated && authCtx.user ? authCtx.user : null;

    const [builtOverview, news, macro, storedSignals, debates, globalAlerts, killSwitch, userWs] =
      await Promise.all([
        buildEdgeScannerAndOverview(env, ctx),
        fetchEdgeCryptoNews(env, ctx),
        fetchEdgeMacroContext(env, ctx),
        readEdgeSignals(env, 100),
        readEdgeDebates(env, 25),
        readEdgeGlobalAlerts(env),
        readEdgeKillSwitch(env, maintenanceMode),
        verifiedUser ? readEdgeUserWorkspace(env, verifiedUser.id) : Promise.resolve(null),
      ]);

    if (!builtOverview) {
      return jsonResponse(
        { error: 'Upstream spot market feeds temporarily unavailable.' },
        503,
        corsHeaders
      );
    }

    const priceMap: Record<string, number> = {};
    for (const tk of builtOverview.tickers) {
      priceMap[tk.symbol] = tk.price;
    }

    const evaluatedSignals = evaluateSignalsWithPrices(storedSignals, priceMap);
    const stats = computeSignalPerformanceStats(evaluatedSignals.signals);

    const positions = (Array.isArray(userWs?.portfolio) ? userWs.portfolio : []) as PortfolioPosition[];
    const accountEquityUsd =
      typeof userWs?.accountEquityUsd === 'number' && Number.isFinite(userWs.accountEquityUsd)
        ? userWs.accountEquityUsd
        : 10000;
    const rawPaper = userWs?.paperAccount as PaperAccountState | undefined;
    const paperAccount: PaperAccountState =
      rawPaper && Array.isArray(rawPaper.orders)
        ? rawPaper
        : { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] };
    const priceAlertRules = (
      Array.isArray(userWs?.priceAlertRules) ? userWs.priceAlertRules : []
    ) as PriceAlertRule[];
    const privateAlerts = (Array.isArray(userWs?.alerts) ? userWs.alerts : []) as AlertEvent[];

    const { tickers: _t, sourcesHealth, ...overviewWithoutRawTickers } = builtOverview;

    return jsonResponse(
      {
        overview: overviewWithoutRawTickers,
        signals: evaluatedSignals.signals,
        stats,
        debates,
        news,
        macro,
        portfolio: {
          positions,
          accountEquityUsd,
          priceMap,
          riskSummary: analyzePortfolioRisk(positions, priceMap, accountEquityUsd),
        },
        paperTrading: {
          account: paperAccount,
          summary: computePaperAccountSummary(paperAccount),
        },
        priceAlertRules,
        alerts: [...privateAlerts, ...globalAlerts].slice(0, 80),
        sourcesHealth,
        authStatus: {
          authenticated: Boolean(verifiedUser),
          user: verifiedUser
            ? {
                id: verifiedUser.id,
                role: verifiedUser.role,
                displayName: verifiedUser.displayName,
              }
            : null,
          authTransport: verifiedUser ? authCtx.transport : null,
          activeSessionsCount: verifiedUser ? 1 : 0,
          killSwitch,
        },
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      {
        ...corsHeaders,
        'Cache-Control': 'private, no-cache, must-revalidate',
        Vary: 'Authorization, Cookie',
      }
    );
  }

  // ==================== CLASS D: FULL ZERO-VPS EDGE HANDLERS (AGENTS, L2, SSE, TRADING, PORTFOLIO, RISK, SECURITY) ====================

  const agentsBridge: EdgeAgentsMarketBridge = {
    fetchAllTickers: (force = false) => fetchEdgeMultiExchangeTickers(env, ctx, force),
    fetchKlines: (symbol, interval, limit) => fetchEdgeKlines(symbol, interval, limit, env, ctx),
    fetchGlobalOverview: () => fetchEdgeGlobalOverview(env, ctx),
    fetchNews: (force = false) => fetchEdgeCryptoNews(env, ctx, force),
    fetchMacroContext: () => fetchEdgeMacroContext(env, ctx),
    sanitizeSymbol: (raw) => sanitizeEdgeSymbol(typeof raw === 'string' ? raw : ''),
    normalizeTimeframe: (raw, fallback = '1h') =>
      normalizeEdgeTimeframe(typeof raw === 'string' ? raw : undefined, fallback),
  };

  const agentsOrMicroRes = await handleEdgeAgentsAndMicrostructureRoutes({
    request,
    env,
    path,
    corsHeaders,
    bridge: agentsBridge,
    json: jsonResponse,
  });
  if (agentsOrMicroRes) return agentsOrMicroRes;

  const tradingBridge: EdgeTradingMarketBridge = {
    fetchAllTickers: () => fetchEdgeMultiExchangeTickers(env, ctx, false),
    fetchKlines: (symbol, interval, limit) => fetchEdgeKlines(symbol, interval, limit, env, ctx),
    fetchOrderBookBestBidAsk: async (symbol) => {
      const deriv = await fetchEdgeOrderBookAndDerivatives(symbol, 0);
      return {
        bestBid: deriv.orderBook?.bestBid,
        bestAsk: deriv.orderBook?.bestAsk,
      };
    },
    fetchGlobalFearGreed: async () => {
      const g = await fetchEdgeGlobalOverview(env, ctx);
      return g.fearGreedValue;
    },
    sanitizeSymbol: (raw) => sanitizeEdgeSymbol(typeof raw === 'string' ? raw : ''),
    normalizeTimeframe: (raw, fallback = '1h') =>
      normalizeEdgeTimeframe(typeof raw === 'string' ? raw : undefined, fallback),
  };

  const tradingRes = await handleEdgeTradingRoutes(
    request,
    path,
    env,
    tradingBridge,
    jsonResponse,
    corsHeaders
  );
  if (tradingRes) return tradingRes;

  // ==================== OPTIONAL CUSTOM ORIGIN FORWARDING ====================

  if (env.ORIGIN_BACKEND_URL?.trim()) {
    try {
      const target = `${env.ORIGIN_BACKEND_URL.trim().replace(/\/+$/, '')}${path}${url.search}`;
      const forwardedHeaders = new Headers(request.headers);
      for (const h of [
        'host',
        'connection',
        'keep-alive',
        'transfer-encoding',
        'upgrade',
        'cf-connecting-ip',
      ]) {
        forwardedHeaders.delete(h);
      }
      const controller = new AbortController();
      const timeoutTimer = setTimeout(() => controller.abort(), 15_000);
      let proxied: Response;
      try {
        proxied = await fetch(target, {
          method: request.method,
          headers: forwardedHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutTimer);
      }
      const nextHeaders = new Headers(proxied.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) nextHeaders.set(k, v);
      for (const [k, v] of Object.entries(corsHeaders)) nextHeaders.set(k, v);
      return new Response(proxied.body, { status: proxied.status, headers: nextHeaders });
    } catch {
      return jsonResponse(
        {
          error: 'Origin backend unavailable',
          code: 'ORIGIN_PROXY_ERROR',
        },
        502,
        corsHeaders
      );
    }
  }

  return jsonResponse(
    {
      error: `Edge gateway route not found: ${path}.`,
      code: 'EDGE_ROUTE_NOT_FOUND',
    },
    404,
    corsHeaders
  );
}

export async function handleEdgeCronScheduled(env: EdgeGatewayEnv): Promise<void> {
  const tickerPayload = await fetchEdgeMultiExchangeTickers(env, undefined, true);
  if (!tickerPayload) return;

  const priceMap: Record<string, number> = {};
  for (const tk of tickerPayload.tickers) {
    priceMap[tk.symbol] = tk.price;
  }

  let updatedSignalsCount = 0;
  if (isEdgeDbConfigured(env)) {
    const storedSignals = await readEdgeSignals(env, 120);
    if (storedSignals.length > 0) {
      const evaluated = evaluateSignalsWithPrices(storedSignals, priceMap);
      if (evaluated.changed) {
        const changedList = evaluated.signals.filter((sig, idx) => {
          const prev = storedSignals[idx];
          return !prev || prev.status !== sig.status;
        });
        if (changedList.length > 0) {
          await upsertEdgeSignalsBatch(env, changedList);
          updatedSignalsCount = changedList.length;

          const existingAlerts = await readEdgeGlobalAlerts(env);
          const newAlerts: AlertEvent[] = changedList.map((sig) => ({
            id: `ALT-CRON-${sig.signalId}-${sig.status}`,
            type: 'SIGNAL_CONFIRMATION',
            priority: sig.status === 'SL đạt' ? 'CAO' : 'TRUNG BÌNH',
            symbol: sig.symbol,
            title: `Cron Monitor: ${sig.symbol} ${sig.direction} -> ${sig.status}`,
            message: `Tín hiệu ${sig.timeframe.toUpperCase()} cập nhật trạng thái ${sig.status} (MFE ${sig.mfePct ?? 0}%).`,
            timestamp: Date.now(),
            acknowledged: false,
            suggestedSide: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
          }));
          await upsertEdgeGlobalAlerts(env, [...newAlerts, ...existingAlerts].slice(0, 80));
        }
      }
    }
  }

  const snapshot = {
    source: tickerPayload.quality.source,
    fetchedAt: tickerPayload.quality.fetchedAt,
    count: tickerPayload.tickers.length,
    updatedSignalsCount,
    crossExchangeSpreadBps: tickerPayload.quality.crossExchangeSpreadBps,
    consensusExchanges: tickerPayload.quality.consensusExchanges,
    topSymbols: tickerPayload.tickers.slice(0, 15).map((t) => ({
      symbol: t.symbol,
      price: t.price,
      priceChange24hPct: t.priceChange24hPct,
      volume24hQuote: t.volume24hQuote,
    })),
  };

  if (env.NEXUS_CACHE_KV) {
    await env.NEXUS_CACHE_KV.put('edge:market:cron:latest', JSON.stringify(snapshot), {
      expirationTtl: 600,
    });
  }
  await upsertEdgeGlobalState(env, 'edge_cron_market_pulse', snapshot);
}

export async function handleEdgeQueueBatch(
  batch: EdgeQueueBatch<Record<string, unknown>>,
  env: EdgeGatewayEnv
): Promise<void> {
  for (const msg of batch.messages) {
    const attempts = typeof msg.attempts === 'number' ? msg.attempts : 1;
    try {
      const key = `edge_queue_event:${msg.id}`;
      const res = await upsertEdgeGlobalState(env, key, {
        queue: batch.queue,
        receivedAt: Date.now(),
        attempts,
        payload: msg.body,
      });
      if (res.ok || !isEdgeDbConfigured(env)) {
        msg.ack();
        continue;
      }

      if (attempts >= 3) {
        await appendEdgeDeadLetterEvent(env, {
          id: msg.id,
          queue: batch.queue,
          attempts,
          error: res.error || 'Persistent DB write failure after max retries',
          payload: msg.body,
          failedAt: Date.now(),
        });
        msg.ack();
      } else {
        msg.retry();
      }
    } catch (err) {
      if (attempts >= 3) {
        await appendEdgeDeadLetterEvent(env, {
          id: msg.id,
          queue: batch.queue,
          attempts,
          error: err instanceof Error ? err.message : 'Queue consumer exception',
          payload: msg.body,
          failedAt: Date.now(),
        }).catch(() => undefined);
        msg.ack();
      } else {
        msg.retry();
      }
    }
  }
}

export default {
  fetch: handleEdgeRequest,
  scheduled: (_event: unknown, env: EdgeGatewayEnv, ctx: EdgeExecutionContext) => {
    ctx.waitUntil(handleEdgeCronScheduled(env));
  },
  queue: (batch: EdgeQueueBatch<Record<string, unknown>>, env: EdgeGatewayEnv) =>
    handleEdgeQueueBatch(batch, env),
};
