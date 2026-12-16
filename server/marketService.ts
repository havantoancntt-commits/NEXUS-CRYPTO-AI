import {
  deduplicateNews,
  fuseExchangePrices,
  isStablecoinPair,
  parseRssItems,
  VenuePriceQuote,
} from '../src/engine/dataFusion';
import {
  classifyDataStatus,
  splitClosedAndLiveCandle,
  validateOHLCVSeries,
} from '../src/engine/dataIntegrity';
import {
  analyzeLiquidityAndSMC,
  analyzeQuantMetrics,
  analyzeTechnicals,
} from '../src/engine/quant';
import { detectMarketRegime } from '../src/engine/regime';
import { buildDeterministicSignal } from '../src/engine/signals';
import {
  normalizeTop50HeatmapCoins,
  RawMarketCapCoin,
} from '../src/engine/heatmap';
import { applyLiveTickToCandles } from '../src/engine/candlestick';
import { computeCvdAndLiquidationMap } from '../src/engine/cvdLiquidation';
import { computeEarlyAlphaSnapshot, EarlyAlphaLiveTickOverlay } from '../src/engine/earlyAlpha';
import { computeCoinPriceStdDev24h } from '../src/engine/volatilityAnalysis24h';
import { evaluateCoinQuality } from '../src/engine/junkFilter';
import {
  buildCoinDirectoryFromSources,
  CoinDirectoryItem,
  POPULAR_COIN_BY_BASE,
  searchCoinDirectory,
  stripMultiplierPrefix,
} from '../src/engine/coinDirectory';
import {
  CoinQualityAssessment,
  CvdAndLiquidationOverview,
  DataQualityReport,
  DataSourceHealth,
  EarlyAlphaSnapshot,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketHeatmapResponse,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  OHLCV,
  OrderBookSnapshot,
  ScannerRow,
  Timeframe,
} from '../src/engine/types';
import {
  getAllLiveTicks,
  getMultiVenueStreamHealth,
  getStreamHealth,
  seedLiveTicksFromMarketTickers,
} from './liveStream';
import { fetchMacroContext, getMacroServiceTelemetry } from './macroService';
import { evaluateSymbolMicrostructure } from './microstructureService';
import { getSignalCalibrationStats } from './storage';

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
  latencyMs: number;
  source: string;
  qualityMeta?: Partial<DataQualityReport>;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const sourceHealthRegistry = new Map<string, DataSourceHealth>();

function recordSourceHealth(entry: DataSourceHealth) {
  sourceHealthRegistry.set(entry.id, entry);
}

export function getAllSourcesHealth(): DataSourceHealth[] {
  const ws = getStreamHealth();
  const venueWs = getMultiVenueStreamHealth();
  const macroTel = getMacroServiceTelemetry();
  if (macroTel.summary) {
    sourceHealthRegistry.set('macro_institutional', {
      id: 'macro_institutional',
      name: 'Vĩ mô & ETF Tổ chức',
      role: 'DXY · US10Y · SPX · Spot ETF',
      status: macroTel.summary.dataAvailable
        ? macroTel.summary.sourcesAvailableCount >= 3
          ? 'ONLINE'
          : 'DEGRADED'
        : 'OFFLINE',
      latencyMs: macroTel.latencyMs,
      lastUpdatedAt: macroTel.fetchedAt || macroTel.summary.generatedAt,
      recordsCount: macroTel.summary.sourcesAvailableCount,
      detail: `${macroTel.summary.macroRegime} (${macroTel.summary.macroScore}/100)`,
    });
  }
  const list = [ws, ...venueWs, ...Array.from(sourceHealthRegistry.values())];
  return list;
}

async function coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

async function fetchWithSWR<T>(
  key: string,
  freshMs: number,
  staleMs: number,
  fetcher: () => Promise<CacheEntry<T>>
): Promise<{ entry: CacheEntry<T>; fromCache: boolean; staleHit: boolean }> {
  const existing = cache.get(key) as CacheEntry<T> | undefined;
  const age = existing ? Date.now() - existing.fetchedAt : Infinity;

  if (existing && age <= freshMs) {
    return { entry: existing, fromCache: true, staleHit: false };
  }

  if (existing && age <= staleMs) {
    // Serve immediately and revalidate asynchronously without blocking caller
    void coalesce(`swr:${key}`, async () => {
      try {
        const fresh = await fetcher();
        cache.set(key, fresh);
        return fresh;
      } catch {
        return existing;
      }
    });
    return { entry: existing, fromCache: true, staleHit: true };
  }

  const fresh = await coalesce(`swr:${key}`, async () => {
    const res = await fetcher();
    cache.set(key, res);
    return res;
  });
  return { entry: fresh, fromCache: false, staleHit: false };
}

export interface VenueCircuitState {
  venueHost: string;
  consecutiveFailures: number;
  circuitOpen: boolean;
  openUntil: number;
  rateLimitedUntil: number;
  lastError: string | null;
  totalRequests: number;
  totalRetries: number;
  totalTrips: number;
}

export function parseRetryAfterMs(headerVal: string | null, now = Date.now()): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (!trimmed) return null;
  const numericSec = Number(trimmed);
  if (Number.isFinite(numericSec) && numericSec >= 0) {
    return Math.min(120_000, Math.round(numericSec * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(120_000, Math.max(0, dateMs - now));
  }
  return null;
}

export class ExchangeRestResilienceManager {
  private readonly states = new Map<string, VenueCircuitState>();
  private readonly failureThreshold: number;
  private readonly openDurationMs: number;
  private readonly halfOpenProbing = new Set<string>();

  constructor(failureThreshold = 4, openDurationMs = 25_000) {
    this.failureThreshold = Math.max(2, failureThreshold);
    this.openDurationMs = Math.max(1000, openDurationMs);
  }

  private getOrCreate(host: string): VenueCircuitState {
    const existing = this.states.get(host);
    if (existing) return existing;
    const created: VenueCircuitState = {
      venueHost: host,
      consecutiveFailures: 0,
      circuitOpen: false,
      openUntil: 0,
      rateLimitedUntil: 0,
      lastError: null,
      totalRequests: 0,
      totalRetries: 0,
      totalTrips: 0,
    };
    this.states.set(host, created);
    return created;
  }

  public canAttempt(host: string, now = Date.now()): { allowed: boolean; reason?: string; halfOpenProbe?: boolean } {
    const st = this.getOrCreate(host);
    if (st.rateLimitedUntil > now) {
      const waitSec = Math.ceil((st.rateLimitedUntil - now) / 1000);
      return { allowed: false, reason: `${host} rate-limit cooldown (${waitSec}s remaining)` };
    }
    if (st.circuitOpen) {
      if (now < st.openUntil) {
        const waitSec = Math.ceil((st.openUntil - now) / 1000);
        return { allowed: false, reason: `${host} circuit breaker open (${waitSec}s remaining)` };
      }
      // Cooldown elapsed: allow a single HALF-OPEN probe
      if (this.halfOpenProbing.has(host)) {
        return { allowed: false, reason: `${host} half-open probe already in progress` };
      }
      this.halfOpenProbing.add(host);
      return { allowed: true, halfOpenProbe: true };
    }
    return { allowed: true };
  }

  public recordSuccess(host: string): void {
    const st = this.getOrCreate(host);
    this.halfOpenProbing.delete(host);
    st.consecutiveFailures = 0;
    st.circuitOpen = false;
    st.openUntil = 0;
    st.lastError = null;
  }

  public recordFailure(
    host: string,
    errorMessage: string,
    opts?: { status?: number; retryAfterHeader?: string | null; now?: number }
  ): void {
    const now = opts?.now ?? Date.now();
    const st = this.getOrCreate(host);
    this.halfOpenProbing.delete(host);
    st.lastError = errorMessage;

    if (opts?.status === 429 || opts?.status === 418) {
      const retryMs = parseRetryAfterMs(opts.retryAfterHeader ?? null, now) ?? 12_000;
      st.rateLimitedUntil = Math.max(st.rateLimitedUntil, now + Math.max(2000, retryMs));
      st.consecutiveFailures += 1;
      return;
    }

    st.consecutiveFailures += 1;
    if (st.consecutiveFailures >= this.failureThreshold) {
      st.circuitOpen = true;
      st.openUntil = now + this.openDurationMs;
      st.totalTrips += 1;
    }
  }

  public markRequestAttempt(host: string, isRetry = false): void {
    const st = this.getOrCreate(host);
    st.totalRequests += 1;
    if (isRetry) st.totalRetries += 1;
  }

  public getSnapshot(): VenueCircuitState[] {
    return Array.from(this.states.values()).map((s) => ({ ...s }));
  }

  public reset(): void {
    this.states.clear();
    this.halfOpenProbing.clear();
  }
}

export const exchangeRestResilience = new ExchangeRestResilienceManager(4, 25_000);

export function getExchangeRestResilienceSnapshot(): VenueCircuitState[] {
  return exchangeRestResilience.getSnapshot();
}

async function sleepBackoffMs(attempt: number): Promise<void> {
  const base = 110 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 65);
  await new Promise((resolve) => setTimeout(resolve, base + jitter));
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4500,
  maxRetries = 1
): Promise<{ data: T; latencyMs: number }> {
  const host = new URL(url).hostname;
  const gate = exchangeRestResilience.canAttempt(host);
  if (!gate.allowed) {
    throw new Error(gate.reason || `Circuit open for ${host}`);
  }

  const start = Date.now();
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    exchangeRestResilience.markRequestAttempt(host, attempt > 0);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'NexusCryptoIntel/2.0',
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        const retryAfter = res.headers.get('retry-after');
        const msg = `HTTP ${res.status} từ ${host}`;
        if (res.status === 429 || res.status === 418) {
          exchangeRestResilience.recordFailure(host, msg, {
            status: res.status,
            retryAfterHeader: retryAfter,
          });
          throw new Error(msg);
        }
        const retryable = res.status >= 500 || res.status === 408;
        if (retryable && attempt < maxRetries) {
          lastError = new Error(msg);
          await sleepBackoffMs(attempt);
          continue;
        }
        throw new Error(msg);
      }
      const data = (await res.json()) as T;
      exchangeRestResilience.recordSuccess(host);
      return { data, latencyMs: Date.now() - start };
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : `Request error (${host})`;
      const isHttpRateLimit = errMsg.startsWith('HTTP 429') || errMsg.startsWith('HTTP 418');
      if (isHttpRateLimit) {
        throw err;
      }
      const isClientHttp = /^HTTP 4\d\d\s/.test(errMsg);
      if (!isClientHttp && attempt < maxRetries) {
        await sleepBackoffMs(attempt);
        continue;
      }
      exchangeRestResilience.recordFailure(host, errMsg);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Upstream ${host} unavailable`);
}

const BINANCE_SPOT_HOSTS = [
  'https://api.binance.com',
  'https://data-api.binance.vision',
] as const;

let preferredBinanceSpotIdx = 0;

async function fetchBinanceSpotJson<T>(
  pathAndQuery: string,
  timeoutMs = 3800
): Promise<{ data: T; latencyMs: number }> {
  let lastError: unknown;
  const order = [preferredBinanceSpotIdx, (preferredBinanceSpotIdx + 1) % BINANCE_SPOT_HOSTS.length];
  for (const idx of order) {
    const host = BINANCE_SPOT_HOSTS[idx];
    try {
      const res = await fetchJsonWithTimeout<T>(`${host}${pathAndQuery}`, timeoutMs);
      preferredBinanceSpotIdx = idx;
      return res;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Binance Spot mirror unavailable');
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 4500
): Promise<{ text: string; latencyMs: number }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'NexusCryptoIntel/2.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    return { text, latencyMs: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

export function buildDataQuality(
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
  const streamHealth = getStreamHealth();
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
    provenance: meta?.provenance ?? {
      source,
      marketType: source.toLowerCase().includes('perp') || source.toLowerCase().includes('futures')
        ? 'FUTURES_PERP'
        : 'SPOT',
      timestamp: fetchedAt,
      receivedAt: Date.now(),
      isStale: classified.isStale,
      qualityStatus: classified.legacyStatus,
    },
    consensusExchanges: meta?.consensusExchanges,
    crossExchangeSpreadBps: meta?.crossExchangeSpreadBps,
    outlierSymbols: meta?.outlierSymbols,
    sourcesHealth: getAllSourcesHealth(),
    streamMode: streamHealth.status === 'ONLINE' ? 'WEBSOCKET_SSE' : 'REST_SWR',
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

interface BinancePremium {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  lastFundingRate: string;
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

interface BybitLinearTicker {
  symbol: string;
  lastPrice: string;
  markPrice: string;
  indexPrice: string;
  fundingRate: string;
  openInterestValue: string;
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

function overlayLiveWsTicks(tickers: MarketTicker[]): MarketTicker[] {
  const liveMap = getAllLiveTicks();
  if (liveMap.size === 0) return tickers;
  const now = Date.now();
  return tickers.map((t) => {
    const live = liveMap.get(t.symbol);
    if (!live || now - live.updatedAt > 25_000) return t;
    // Only apply WS tick if it's consistent with fused reference (avoid replacing multi-venue if diverged > 2.5%)
    const diffPct = t.price > 0 ? Math.abs((live.price - t.price) / t.price) * 100 : 0;
    if (diffPct > 2.5) return t;

    const mergedVenuePrices: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>> = {
      ...(t.venuePrices ?? {}),
    };
    if (live.venuePrices) {
      (['Binance', 'Bybit', 'OKX'] as const).forEach((v) => {
        const vp = live.venuePrices?.[v];
        const vAge = live.venueUpdatedAt?.[v] ? now - live.venueUpdatedAt[v]! : now - live.updatedAt;
        if (typeof vp === 'number' && vp > 0 && vAge <= 45_000) {
          mergedVenuePrices[v] = vp;
        }
      });
    } else {
      mergedVenuePrices.Binance = live.price;
    }

    const quotes: VenuePriceQuote[] = Object.entries(mergedVenuePrices)
      .filter(([, p]) => typeof p === 'number' && p > 0)
      .map(([venue, price]) => ({
        venue: venue as VenuePriceQuote['venue'],
        price: price as number,
      }));
    const fused = fuseExchangePrices(quotes);
    return {
      ...t,
      receiveTimestamp: live.updatedAt,
      price: fused.consensusPrice || live.price,
      priceChange24hPct: Number.isFinite(live.priceChange24hPct) ? live.priceChange24hPct : t.priceChange24hPct,
      high24h: live.high24h > 0 ? Math.max(t.high24h, live.high24h, live.price) : Math.max(t.high24h, live.price),
      low24h:
        live.low24h > 0
          ? Math.min(t.low24h > 0 ? t.low24h : live.low24h, live.low24h, live.price)
          : t.low24h > 0
          ? Math.min(t.low24h, live.price)
          : live.price,
      volume24hQuote: Number.isFinite(live.volumeQuote) ? Math.max(t.volume24hQuote, live.volumeQuote) : t.volume24hQuote,
      exchange: fused.acceptedVenues.length > 0 ? fused.acceptedVenues.join(' + ') : t.exchange,
      consensusSources: fused.acceptedVenues.length || t.consensusSources,
      venuePrices: fused.venuePrices,
      crossExchangeSpreadBps: fused.spreadBps,
    };
  });
}

export async function fetchAllTickers(): Promise<{
  tickers: MarketTicker[];
  quality: DataQualityReport;
}> {
  try {
    const { entry } = await fetchWithSWR<MarketTicker[]>(
      'all_tickers',
      10_000, // 10s fresh (with live WS sub-second overlay)
      90_000, // 90s SWR window
      async () => {
        const warnings: string[] = [];
        const tStart = Date.now();

        const [bSpotRes, bFutRes, bybitSpotRes, bybitLinRes, okxSpotRes] =
          await Promise.allSettled([
            fetchBinanceSpotJson<Binance24hr[]>('/api/v3/ticker/24hr', 4200),
            fetchJsonWithTimeout<BinancePremium[]>(
              'https://fapi.binance.com/fapi/v1/premiumIndex',
              4000
            ),
            fetchJsonWithTimeout<{ result?: { list?: BybitSpotTicker[] } }>(
              'https://api.bybit.com/v5/market/tickers?category=spot',
              4200
            ),
            fetchJsonWithTimeout<{ result?: { list?: BybitLinearTicker[] } }>(
              'https://api.bybit.com/v5/market/tickers?category=linear',
              4200
            ),
            fetchJsonWithTimeout<{ data?: OkxSpotTicker[] }>(
              'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
              4200
            ),
          ]);

        const now = Date.now();
        const activeExchanges: string[] = [];

        // Record source health
        if (bSpotRes.status === 'fulfilled') {
          activeExchanges.push('Binance');
          recordSourceHealth({
            id: 'binance_spot',
            name: 'Binance Spot',
            role: 'Sổ giá & Thanh khoản chính',
            status: 'ONLINE',
            latencyMs: bSpotRes.value.latencyMs,
            lastUpdatedAt: now,
            recordsCount: bSpotRes.value.data.length,
          });
        } else {
          recordSourceHealth({
            id: 'binance_spot',
            name: 'Binance Spot',
            role: 'Sổ giá & Thanh khoản chính',
            status: 'OFFLINE',
            latencyMs: 0,
            lastUpdatedAt: now,
            detail: String(bSpotRes.reason),
          });
        }

        const binanceFundingMap = new Map<string, BinancePremium>();
        if (bFutRes.status === 'fulfilled') {
          for (const f of bFutRes.value.data) binanceFundingMap.set(f.symbol, f);
          recordSourceHealth({
            id: 'binance_futures',
            name: 'Binance Futures',
            role: 'Funding Rate & Mark Price',
            status: 'ONLINE',
            latencyMs: bFutRes.value.latencyMs,
            lastUpdatedAt: now,
            recordsCount: bFutRes.value.data.length,
          });
        } else {
          recordSourceHealth({
            id: 'binance_futures',
            name: 'Binance Futures',
            role: 'Funding Rate & Mark Price',
            status: 'OFFLINE',
            latencyMs: 0,
            lastUpdatedAt: now,
            detail: 'Chuyển dự phòng sang Bybit Linear',
          });
        }

        const bybitSpotMap = new Map<string, BybitSpotTicker>();
        if (bybitSpotRes.status === 'fulfilled' && bybitSpotRes.value.data.result?.list) {
          activeExchanges.push('Bybit');
          for (const item of bybitSpotRes.value.data.result.list) {
            if (item.symbol.endsWith('USDT')) bybitSpotMap.set(item.symbol, item);
          }
          recordSourceHealth({
            id: 'bybit_spot',
            name: 'Bybit Spot & Linear',
            role: 'Đối chiếu giá & Funding dự phòng',
            status: 'ONLINE',
            latencyMs: bybitSpotRes.value.latencyMs,
            lastUpdatedAt: now,
            recordsCount: bybitSpotMap.size,
          });
        } else {
          recordSourceHealth({
            id: 'bybit_spot',
            name: 'Bybit Spot & Linear',
            role: 'Đối chiếu giá & Funding dự phòng',
            status: 'OFFLINE',
            latencyMs: 0,
            lastUpdatedAt: now,
          });
        }

        const bybitLinearMap = new Map<string, BybitLinearTicker>();
        if (bybitLinRes.status === 'fulfilled' && bybitLinRes.value.data.result?.list) {
          for (const item of bybitLinRes.value.data.result.list) {
            if (item.symbol.endsWith('USDT')) bybitLinearMap.set(item.symbol, item);
          }
        }

        const okxSpotMap = new Map<string, OkxSpotTicker>();
        if (okxSpotRes.status === 'fulfilled' && okxSpotRes.value.data.data) {
          activeExchanges.push('OKX');
          for (const item of okxSpotRes.value.data.data) {
            if (item.instId.endsWith('-USDT')) {
              okxSpotMap.set(item.instId.replace('-USDT', 'USDT'), item);
            }
          }
          recordSourceHealth({
            id: 'okx_spot',
            name: 'OKX Spot',
            role: 'Đồng thuận 3 sàn & Klines dự phòng',
            status: 'ONLINE',
            latencyMs: okxSpotRes.value.latencyMs,
            lastUpdatedAt: now,
            recordsCount: okxSpotMap.size,
          });
        } else {
          recordSourceHealth({
            id: 'okx_spot',
            name: 'OKX Spot',
            role: 'Đồng thuận 3 sàn & Klines dự phòng',
            status: 'OFFLINE',
            latencyMs: 0,
            lastUpdatedAt: now,
          });
        }

        if (activeExchanges.length === 0) {
          throw new Error('Toàn bộ các nguồn sàn (Binance, Bybit, OKX) tạm thời không phản hồi.');
        }

        // Build primary symbol universe from Binance Spot, or failover to Bybit Spot
        const rawBaseList: Array<{
          symbol: string;
          price: number;
          changePct: number;
          high: number;
          low: number;
          volQuote: number;
          volBase: number;
          bid: number;
          ask: number;
          primaryVenue: 'Binance' | 'Bybit';
        }> = [];

        if (bSpotRes.status === 'fulfilled') {
          for (const t of bSpotRes.value.data) {
            if (!t.symbol.endsWith('USDT')) continue;
            rawBaseList.push({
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
        } else {
          warnings.push('Binance Spot gián đoạn — đã tự động chuyển sang Bybit + OKX.');
          for (const t of bybitSpotMap.values()) {
            rawBaseList.push({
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

        const outlierSymbols: string[] = [];
        let maxSpreadBps = 0;

        const fusedTickers: MarketTicker[] = rawBaseList
          .filter((base) => {
            if (!Number.isFinite(base.price) || base.price <= 0 || base.volQuote <= 250_000) {
              return false;
            }
            return !isStablecoinPair(base.symbol, base.price, base.high, base.low);
          })
          .map((base): MarketTicker => {
            const quotes: VenuePriceQuote[] = [{ venue: base.primaryVenue, price: base.price }];
            if (base.primaryVenue !== 'Bybit') {
              const by = bybitSpotMap.get(base.symbol);
              if (by) quotes.push({ venue: 'Bybit', price: Number(by.lastPrice) });
            }
            const okx = okxSpotMap.get(base.symbol);
            if (okx) quotes.push({ venue: 'OKX', price: Number(okx.last) });

            const fused = fuseExchangePrices(quotes);
            if (fused.hasOutlier) {
              outlierSymbols.push(base.symbol);
            }
            if (fused.spreadBps > maxSpreadBps && base.volQuote > 10_000_000) {
              maxSpreadBps = fused.spreadBps;
            }

            const spreadPct =
              base.price > 0 && base.bid > 0 && base.ask > 0
                ? ((base.ask - base.bid) / base.price) * 100
                : 0;

            const bFut = binanceFundingMap.get(base.symbol);
            const byLin = bybitLinearMap.get(base.symbol);
            const fundingRate = bFut
              ? Number(bFut.lastFundingRate)
              : byLin
              ? Number(byLin.fundingRate)
              : undefined;
            const markPrice = bFut
              ? Number(bFut.markPrice)
              : byLin
              ? Number(byLin.markPrice)
              : undefined;
            const indexPrice = bFut
              ? Number(bFut.indexPrice)
              : byLin
              ? Number(byLin.indexPrice)
              : undefined;
            const openInterestUsd = byLin?.openInterestValue
              ? Number(byLin.openInterestValue)
              : undefined;

            const nowTs = Date.now();
            return {
              symbol: base.symbol,
              baseAsset: base.symbol.replace('USDT', ''),
              quoteAsset: 'USDT',
              exchange: fused.acceptedVenues.join(' + '),
              marketType: 'SPOT',
              receiveTimestamp: nowTs,
              sourceTimestamp: nowTs,
              price: fused.consensusPrice || base.price,
              priceChange24hPct: base.changePct,
              high24h: base.high,
              low24h: base.low,
              volume24hQuote: base.volQuote,
              volume24hBase: base.volBase,
              fundingRate,
              openInterestUsd,
              markPrice,
              indexPrice,
              spreadPct: Number(spreadPct.toFixed(4)),
              consensusSources: fused.acceptedVenues.length,
              crossExchangeSpreadBps: fused.spreadBps,
              venuePrices: fused.venuePrices,
            };
          })
          .sort((a, b) => b.volume24hQuote - a.volume24hQuote);

        if (outlierSymbols.length > 0) {
          warnings.push(
            `Phát hiện & loại bỏ nhiễu giá chênh >1.2% trên: ${outlierSymbols.slice(0, 4).join(', ')}`
          );
        }

        seedLiveTicksFromMarketTickers(fusedTickers);

        const totalLatency = Date.now() - tStart;
        const completenessPct = Math.min(
          100,
          Math.round((activeExchanges.length / 3) * 85 + (bFutRes.status === 'fulfilled' || bybitLinRes.status === 'fulfilled' ? 15 : 0))
        );

        return {
          data: fusedTickers,
          fetchedAt: now,
          latencyMs: totalLatency,
          source: `${activeExchanges.join(' · ')} (Đồng thuận Đa sàn)`,
          qualityMeta: {
            completenessPct,
            warnings,
            hasOutliers: outlierSymbols.length > 0,
            outlierSymbols: outlierSymbols.slice(0, 8),
            consensusExchanges: activeExchanges,
            crossExchangeSpreadBps: maxSpreadBps,
          },
        };
      }
    );

    const liveTickers = overlayLiveWsTicks(entry.data);
    return {
      tickers: liveTickers,
      quality: buildDataQuality(
        entry.source,
        entry.fetchedAt,
        entry.latencyMs,
        entry.qualityMeta?.completenessPct ?? 100,
        entry.qualityMeta?.warnings ?? [],
        entry.qualityMeta
      ),
    };
  } catch (err) {
    const stale = cache.get('all_tickers') as CacheEntry<MarketTicker[]> | undefined;
    if (stale) {
      return {
        tickers: overlayLiveWsTicks(stale.data),
        quality: buildDataQuality(stale.source, stale.fetchedAt, stale.latencyMs, 75, [
          `Lỗi làm mới đa sàn: ${err instanceof Error ? err.message : 'Timeout'}. Đang dùng cache + WebSocket.`,
        ]),
      };
    }
    return {
      tickers: [],
      quality: buildDataQuality('Multi-Exchange Engine', Date.now(), 0, 0, [
        `Không thể kết nối các nguồn sàn: ${err instanceof Error ? err.message : 'Lỗi mạng'}`,
      ]),
    };
  }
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
  '1d': '1D',
  '1w': '1W',
};

export async function fetchKlines(
  symbol: string,
  interval: Timeframe,
  limit = 200
): Promise<{ candles: OHLCV[]; quality: DataQualityReport }> {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = `klines:${safeSym}:${interval}:${limit}`;
  const freshMs = interval === '1m' || interval === '5m' ? 10_000 : 22_000;
  const staleMs = 120_000;

  try {
    const { entry } = await fetchWithSWR<OHLCV[]>(key, freshMs, staleMs, async () => {
      // Primary: Binance Spot Klines (with automatic data-api.binance.vision mirror failover)
      try {
        const path = `/api/v3/klines?symbol=${safeSym}&interval=${interval}&limit=${limit}`;
        const { data, latencyMs } = await fetchBinanceSpotJson<
          Array<
            [
              number,
              string,
              string,
              string,
              string,
              string,
              number?,
              string?,
              number?,
              string?,
              string?
            ]
          >
        >(path, 3600);
        const rawCandles: OHLCV[] = data.map((k) => ({
          time: k[0],
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
          quoteVolume: k[7] !== undefined ? Number(k[7]) : undefined,
          takerBuyQuoteVolume: k[10] !== undefined ? Number(k[10]) : undefined,
        }));
        const report = validateOHLCVSeries(rawCandles, interval, { expectedBars: limit });
        if (report.validCandles.length >= 15) {
          return {
            data: report.validCandles,
            fetchedAt: Date.now(),
            latencyMs,
            source: 'Binance Klines',
            qualityMeta: {
              timeframe: interval,
              completenessPct: report.completenessPct,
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
              warnings: report.warnings,
            },
          };
        }
      } catch {
        // Failover to Bybit Spot Klines
      }

      // Failover 1: Bybit Spot Klines (newest-first, reverse to ascending)
      try {
        const bybitTf = BYBIT_INTERVAL_MAP[interval] || '60';
        const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=${safeSym}&interval=${bybitTf}&limit=${Math.min(limit, 240)}`;
        const { data, latencyMs } = await fetchJsonWithTimeout<{
          result?: { list?: Array<[string, string, string, string, string, string]> };
        }>(url, 3800);
        const list = data.result?.list || [];
        const rawCandles: OHLCV[] = [...list].reverse().map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        }));
        const report = validateOHLCVSeries(rawCandles, interval, { expectedBars: limit });
        if (report.validCandles.length >= 15) {
          return {
            data: report.validCandles,
            fetchedAt: Date.now(),
            latencyMs,
            source: 'Bybit Klines (Failover)',
            qualityMeta: {
              timeframe: interval,
              completenessPct: Math.min(95, report.completenessPct),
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
              warnings: ['Dùng nến Bybit dự phòng do Binance Klines chậm/gián đoạn.', ...report.warnings],
            },
          };
        }
      } catch {
        // Failover to OKX Candles
      }

      // Failover 2: OKX Spot Candles
      const base = safeSym.replace(/USDT$/, '');
      const okxTf = OKX_INTERVAL_MAP[interval] || '1H';
      const url = `https://www.okx.com/api/v5/market/candles?instId=${base}-USDT&bar=${okxTf}&limit=${Math.min(limit, 100)}`;
      const { data, latencyMs } = await fetchJsonWithTimeout<{
        data?: Array<[string, string, string, string, string, string]>;
      }>(url, 3800);
      const rawCandles: OHLCV[] = [...(data.data || [])].reverse().map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
      const report = validateOHLCVSeries(rawCandles, interval, { expectedBars: limit });

      if (report.validCandles.length === 0) {
        throw new Error(`Không có dữ liệu nến từ Binance/Bybit/OKX cho ${safeSym}`);
      }

      return {
        data: report.validCandles,
        fetchedAt: Date.now(),
        latencyMs,
        source: 'OKX Candles (Failover)',
        qualityMeta: {
          timeframe: interval,
          completenessPct: Math.min(90, report.completenessPct),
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
          warnings: ['Dùng nến OKX dự phòng.', ...report.warnings],
        },
      };
    });

    return {
      candles: entry.data,
      quality: buildDataQuality(
        entry.source,
        entry.fetchedAt,
        entry.latencyMs,
        entry.qualityMeta?.completenessPct ?? 100,
        entry.qualityMeta?.warnings ?? [],
        { ...entry.qualityMeta, timeframe: interval }
      ),
    };
  } catch (err) {
    const stale = cache.get(key) as CacheEntry<OHLCV[]> | undefined;
    if (stale) {
      return {
        candles: stale.data,
        quality: buildDataQuality(
          stale.source,
          stale.fetchedAt,
          stale.latencyMs,
          75,
          [`Dùng nến cache do lỗi API: ${err instanceof Error ? err.message : 'Lỗi mạng'}`],
          { timeframe: interval, isIntegrityVerified: false }
        ),
      };
    }
    return {
      candles: [],
      quality: buildDataQuality(
        'Multi-Exchange Klines',
        Date.now(),
        0,
        0,
        [`Không tải được biểu đồ ${safeSym} (${interval}): ${err instanceof Error ? err.message : 'Lỗi'}`],
        { timeframe: interval, isIntegrityVerified: false }
      ),
    };
  }
}

export async function fetchPerpKlines(
  symbol: string,
  interval: Timeframe,
  limit = 96
): Promise<{ candles: OHLCV[]; source: string }> {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = `perp_klines:${safeSym}:${interval}:${limit}`;
  const freshMs = interval === '1m' || interval === '5m' ? 12_000 : 25_000;
  const staleMs = 120_000;

  try {
    const { entry } = await fetchWithSWR<OHLCV[]>(key, freshMs, staleMs, async () => {
      try {
        const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${safeSym}&interval=${interval}&limit=${limit}`;
        const { data, latencyMs } = await fetchJsonWithTimeout<
          Array<
            [
              number,
              string,
              string,
              string,
              string,
              string,
              number?,
              string?,
              number?,
              string?,
              string?
            ]
          >
        >(url, 3600);
        const rawCandles: OHLCV[] = data.map((k) => ({
          time: k[0],
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
          quoteVolume: k[7] !== undefined ? Number(k[7]) : undefined,
          takerBuyQuoteVolume: k[10] !== undefined ? Number(k[10]) : undefined,
        }));
        const report = validateOHLCVSeries(rawCandles, interval, { expectedBars: limit });

        if (report.validCandles.length >= 12) {
          return {
            data: report.validCandles,
            fetchedAt: Date.now(),
            latencyMs,
            source: 'Binance Futures Perpetual',
          };
        }
      } catch {
        // Failover to Bybit Linear Perpetual Klines
      }

      const bybitTf = BYBIT_INTERVAL_MAP[interval] || '60';
      const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${safeSym}&interval=${bybitTf}&limit=${Math.min(limit, 240)}`;
      const { data, latencyMs } = await fetchJsonWithTimeout<{
        result?: { list?: Array<[string, string, string, string, string, string, string?]> };
      }>(url, 3600);
      const list = data.result?.list || [];
      const rawCandles: OHLCV[] = [...list].reverse().map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        quoteVolume: k[6] !== undefined ? Number(k[6]) : undefined,
      }));
      const report = validateOHLCVSeries(rawCandles, interval, { expectedBars: limit });

      return {
        data: report.validCandles,
        fetchedAt: Date.now(),
        latencyMs,
        source: report.validCandles.length > 0 ? 'Bybit Linear Perpetual (Failover)' : 'Không có dữ liệu Perp',
      };
    });

    return { candles: entry.data, source: entry.source };
  } catch {
    return { candles: [], source: 'Không có hợp đồng Perp' };
  }
}

export async function fetchOrderBookAndDerivatives(
  symbol: string,
  currentPrice: number,
  cacheTtlMs = 15_000
) {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = `deriv:${safeSym}`;
  const { entry } = await fetchWithSWR(key, cacheTtlMs, 60_000, async () => {
    const t0 = Date.now();
    const [depthRes, bybitBookRes, oiRes, lsRes, takerRes, bybitLinRes] = await Promise.allSettled([
      fetchBinanceSpotJson<{ bids: [string, string][]; asks: [string, string][] }>(
        `/api/v3/depth?symbol=${safeSym}&limit=100`,
        3600
      ),
      fetchJsonWithTimeout<{
        result?: { b?: [string, string][]; a?: [string, string][] };
      }>(
        `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${safeSym}&limit=50`,
        3800
      ),
      fetchJsonWithTimeout<{ openInterest: string }>(
        `https://fapi.binance.com/fapi/v1/openInterest?symbol=${safeSym}`,
        3500
      ),
      fetchJsonWithTimeout<Array<{ longShortRatio: string }>>(
        `https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${safeSym}&period=1h&limit=1`,
        3500
      ),
      fetchJsonWithTimeout<Array<{ buySellRatio: string }>>(
        `https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${safeSym}&period=1h&limit=1`,
        3500
      ),
      fetchJsonWithTimeout<{ result?: { list?: BybitLinearTicker[] } }>(
        `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${safeSym}`,
        3500
      ),
    ]);

    let orderBook: OrderBookSnapshot | null = null;
    const rawBinanceBids =
      depthRes.status === 'fulfilled' && Array.isArray(depthRes.value.data.bids)
        ? depthRes.value.data.bids
        : [];
    const rawBinanceAsks =
      depthRes.status === 'fulfilled' && Array.isArray(depthRes.value.data.asks)
        ? depthRes.value.data.asks
        : [];
    const rawBybitBids =
      bybitBookRes.status === 'fulfilled' && Array.isArray(bybitBookRes.value.data.result?.b)
        ? bybitBookRes.value.data.result.b
        : [];
    const rawBybitAsks =
      bybitBookRes.status === 'fulfilled' && Array.isArray(bybitBookRes.value.data.result?.a)
        ? bybitBookRes.value.data.result.a
        : [];

    const useBinanceBook = rawBinanceBids.length > 0 && rawBinanceAsks.length > 0;
    const rawBids = useBinanceBook ? rawBinanceBids : rawBybitBids;
    const rawAsks = useBinanceBook ? rawBinanceAsks : rawBybitAsks;

    if (rawBids.length > 0 && rawAsks.length > 0) {
      const bids = rawBids
        .slice(0, 50)
        .map(([p, q]) => {
          const price = Number(p);
          const qty = Number(q);
          return { price, qty, totalQuote: price * qty };
        })
        .filter((lvl) => Number.isFinite(lvl.price) && lvl.price > 0 && Number.isFinite(lvl.qty) && lvl.qty > 0);
      const asks = rawAsks
        .slice(0, 50)
        .map(([p, q]) => {
          const price = Number(p);
          const qty = Number(q);
          return { price, qty, totalQuote: price * qty };
        })
        .filter((lvl) => Number.isFinite(lvl.price) && lvl.price > 0 && Number.isFinite(lvl.qty) && lvl.qty > 0);
      const bestBid = bids[0]?.price ?? currentPrice;
      const bestAsk = asks[0]?.price ?? currentPrice;
      const spreadPct = bestBid > 0 ? ((bestAsk - bestBid) / bestBid) * 100 : 0;
      const bidVol = bids.reduce((a, b) => a + b.totalQuote, 0);
      const askVol = asks.reduce((a, b) => a + b.totalQuote, 0);
      const bidImbalancePct = bidVol + askVol > 0 ? (bidVol / (bidVol + askVol)) * 100 : 50;
      orderBook = {
        bids,
        asks,
        bestBid,
        bestAsk,
        spreadPct: Number(spreadPct.toFixed(4)),
        bidImbalancePct: Number(bidImbalancePct.toFixed(1)),
        source: useBinanceBook ? 'Binance Spot L2 (Top 50)' : 'Bybit Spot L2 (Top 50)',
      };
    }

    const binanceOi =
      oiRes.status === 'fulfilled' ? Number(oiRes.value.data.openInterest) * currentPrice : null;
    const bybitOi =
      bybitLinRes.status === 'fulfilled' && bybitLinRes.value.data.result?.list?.[0]?.openInterestValue
        ? Number(bybitLinRes.value.data.result.list[0].openInterestValue)
        : null;

    const openInterestUsd = binanceOi ?? bybitOi;
    const longShortRatio =
      lsRes.status === 'fulfilled' && lsRes.value.data[0]
        ? Number(lsRes.value.data[0].longShortRatio)
        : null;
    const takerBuySellRatio =
      takerRes.status === 'fulfilled' && takerRes.value.data[0]
        ? Number(takerRes.value.data[0].buySellRatio)
        : null;

    return {
      data: { orderBook, openInterestUsd, longShortRatio, takerBuySellRatio },
      fetchedAt: Date.now(),
      latencyMs: Date.now() - t0,
      source: 'Binance & Bybit Derivatives',
    };
  });

  return entry.data;
}

function translateFearGreed(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('extreme fear')) return 'Sợ hãi cực độ';
  if (lower.includes('fear')) return 'Sợ hãi';
  if (lower.includes('extreme greed')) return 'Tham lam cực độ';
  if (lower.includes('greed')) return 'Tham lam';
  return 'Trung tính';
}

export async function fetchGlobalOverview(): Promise<GlobalMarketOverview> {
  const { entry } = await fetchWithSWR<GlobalMarketOverview>(
    'global_overview',
    60_000,
    300_000,
    async () => {
      const t0 = Date.now();
      const warnings: string[] = [];
      const [cgRes, cpRes, fngRes, mempoolRes, bcStatsRes] = await Promise.allSettled([
        fetchJsonWithTimeout<{
          data: {
            total_market_cap: { usd: number };
            total_volume: { usd: number };
            market_cap_percentage: { btc: number; eth: number };
            market_cap_change_percentage_24h_usd: number;
          };
        }>('https://api.coingecko.com/api/v3/global', 4200),
        fetchJsonWithTimeout<{
          market_cap_usd: number;
          volume_24h_usd: number;
          bitcoin_dominance_percentage: number;
          market_cap_change_24h: number;
        }>('https://api.coinpaprika.com/v1/global', 3800),
        fetchJsonWithTimeout<{ data: Array<{ value: string; value_classification: string }> }>(
          'https://api.alternative.me/fng/?limit=1',
          4000
        ),
        fetchJsonWithTimeout<{ fastestFee: number; halfHourFee: number }>(
          'https://mempool.space/api/v1/fees/recommended',
          3500
        ),
        fetchJsonWithTimeout<{ hash_rate: number; n_tx: number }>(
          'https://api.blockchain.info/stats',
          3800
        ),
      ]);

      const now = Date.now();
      let totalMarketCapUsd = 0;
      let totalVolume24hUsd = 0;
      let btcDominance = 0;
      let ethDominance = 0;
      let marketCapChange24hPct = 0;
      const globalSources: string[] = [];

      if (cgRes.status === 'fulfilled' && cgRes.value.data?.data) {
        const d = cgRes.value.data.data;
        totalMarketCapUsd = d.total_market_cap?.usd ?? 0;
        totalVolume24hUsd = d.total_volume?.usd ?? 0;
        btcDominance = d.market_cap_percentage?.btc ?? 0;
        ethDominance = d.market_cap_percentage?.eth ?? 0;
        marketCapChange24hPct = d.market_cap_change_percentage_24h_usd ?? 0;
        globalSources.push('CoinGecko');
        recordSourceHealth({
          id: 'coingecko_global',
          name: 'CoinGecko Global',
          role: 'Vốn hóa & Dominance toàn thị trường',
          status: 'ONLINE',
          latencyMs: cgRes.value.latencyMs,
          lastUpdatedAt: now,
        });
      } else {
        recordSourceHealth({
          id: 'coingecko_global',
          name: 'CoinGecko Global',
          role: 'Vốn hóa & Dominance toàn thị trường',
          status: 'DEGRADED',
          latencyMs: 0,
          lastUpdatedAt: now,
          detail: 'Đang dùng CoinPaprika dự phòng',
        });
      }

      if (cpRes.status === 'fulfilled' && cpRes.value.data?.market_cap_usd) {
        const cp = cpRes.value.data;
        globalSources.push('CoinPaprika');
        recordSourceHealth({
          id: 'coinpaprika_global',
          name: 'CoinPaprika Global',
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
          warnings.push('CoinGecko giới hạn tốc độ — đã chuyển sang CoinPaprika Global.');
        }
      } else {
        recordSourceHealth({
          id: 'coinpaprika_global',
          name: 'CoinPaprika Global',
          role: 'Vốn hóa dự phòng tốc độ cao',
          status: 'OFFLINE',
          latencyMs: 0,
          lastUpdatedAt: now,
        });
      }

      const total3MarketCapUsd =
        totalMarketCapUsd > 0
          ? totalMarketCapUsd * Math.max(0, 1 - (btcDominance + ethDominance) / 100)
          : 0;

      let fearGreedValue: number | null = null;
      let fearGreedLabel = 'Chưa có dữ liệu';
      if (fngRes.status === 'fulfilled' && fngRes.value.data?.data?.[0]) {
        fearGreedValue = Number(fngRes.value.data.data[0].value);
        fearGreedLabel = translateFearGreed(fngRes.value.data.data[0].value_classification);
        globalSources.push('Alternative.me');
        recordSourceHealth({
          id: 'alternative_fng',
          name: 'Alternative.me F&G',
          role: 'Chỉ số Tâm lý Tham lam / Sợ hãi',
          status: 'ONLINE',
          latencyMs: fngRes.value.latencyMs,
          lastUpdatedAt: now,
        });
      } else {
        warnings.push('Fear & Greed Index tạm không phản hồi.');
        recordSourceHealth({
          id: 'alternative_fng',
          name: 'Alternative.me F&G',
          role: 'Chỉ số Tâm lý Tham lam / Sợ hãi',
          status: 'OFFLINE',
          latencyMs: 0,
          lastUpdatedAt: now,
        });
      }

      const btcMempoolFastFeeSat =
        mempoolRes.status === 'fulfilled' ? mempoolRes.value.data.fastestFee : null;
      const btcHashrateEh =
        bcStatsRes.status === 'fulfilled' && bcStatsRes.value.data.hash_rate
          ? Number((bcStatsRes.value.data.hash_rate / 1e9).toFixed(1))
          : null;
      const btcTx24h =
        bcStatsRes.status === 'fulfilled' ? bcStatsRes.value.data.n_tx ?? null : null;

      const onChainConnected = btcMempoolFastFeeSat !== null || btcHashrateEh !== null;
      if (onChainConnected) {
        globalSources.push('Mempool');
        recordSourceHealth({
          id: 'btc_onchain',
          name: 'Mempool.space & Blockchain.info',
          role: 'On-chain mạng Bitcoin thực tế',
          status: 'ONLINE',
          latencyMs:
            mempoolRes.status === 'fulfilled'
              ? mempoolRes.value.latencyMs
              : bcStatsRes.status === 'fulfilled'
              ? bcStatsRes.value.latencyMs
              : 0,
          lastUpdatedAt: now,
        });
      }

      const onChainNote = onChainConnected
        ? 'Đã kết nối dữ liệu mạng BTC thực tế (Mempool.space & Blockchain.info). Các chỉ số dòng tiền sàn (MVRV, SOPR, Exchange Netflow) cần API Glassnode/CryptoQuant nên hệ thống KHÔNG giả lập.'
        : 'Chưa kết nối API On-chain chuyên sâu — hệ thống không giả lập số liệu.';

      const altcoinSeasonScore =
        btcDominance > 0 ? Math.max(0, Math.min(100, Math.round((65 - btcDominance) * 3.2))) : null;
      const completeness =
        (totalMarketCapUsd > 0 ? 50 : 0) +
        (fearGreedValue !== null ? 30 : 0) +
        (onChainConnected ? 20 : 0);

      const totalLatency = Date.now() - t0;
      const sourceLabel = globalSources.join(' · ') || 'Global Multi-Source';

      const overview: GlobalMarketOverview = {
        totalMarketCapUsd,
        totalVolume24hUsd,
        btcDominance: Number(btcDominance.toFixed(2)),
        ethDominance: Number(ethDominance.toFixed(2)),
        total3MarketCapUsd,
        marketCapChange24hPct: Number(marketCapChange24hPct.toFixed(2)),
        fearGreedValue,
        fearGreedLabel,
        altcoinSeasonScore,
        btcMempoolFastFeeSat,
        btcHashrateEh,
        btcTx24h,
        onChainConnected,
        onChainNote,
        dataQuality: buildDataQuality(sourceLabel, now, totalLatency, completeness, warnings),
      };

      return {
        data: overview,
        fetchedAt: now,
        latencyMs: totalLatency,
        source: sourceLabel,
      };
    }
  );

  return entry.data;
}

export async function fetchCryptoNews(): Promise<NewsItem[]> {
  try {
    const { entry } = await fetchWithSWR<NewsItem[]>(
      'crypto_news',
      120_000,
      600_000,
      async () => {
        const t0 = Date.now();
        const feeds = [
          { name: 'CoinTelegraph RSS', url: 'https://cointelegraph.com/rss' },
          { name: 'CoinDesk RSS', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
          { name: 'Decrypt RSS', url: 'https://decrypt.co/feed' },
        ];

        const results = await Promise.allSettled(
          feeds.map((f) => fetchTextWithTimeout(f.url, 4200))
        );

        const rawItems: NewsItem[] = [];
        let okFeeds = 0;
        results.forEach((r, idx) => {
          if (r.status === 'fulfilled') {
            okFeeds++;
            rawItems.push(...parseRssItems(r.value.text, feeds[idx].name, 10));
          }
        });

        const deduped = deduplicateNews(rawItems, 20);
        const now = Date.now();
        recordSourceHealth({
          id: 'multi_rss_news',
          name: 'Multi-RSS News (CT/CD/Decrypt)',
          role: 'Tin tức thị trường & vĩ mô đã lọc trùng',
          status: okFeeds >= 2 ? 'ONLINE' : okFeeds === 1 ? 'DEGRADED' : 'OFFLINE',
          latencyMs: Date.now() - t0,
          lastUpdatedAt: now,
          recordsCount: deduped.length,
          detail: `${okFeeds}/3 nguồn RSS hoạt động`,
        });

        return {
          data: deduped,
          fetchedAt: now,
          latencyMs: Date.now() - t0,
          source: `Multi-RSS (${okFeeds}/3 nguồn)`,
        };
      }
    );
    return entry.data;
  } catch {
    return [];
  }
}

export async function buildScannerAndOverview() {
  return coalesce('build_scanner_overview', async () => {
    const [{ tickers, quality }, global, btcKlinesRes, marketCapDir] = await Promise.all([
      fetchAllTickers(),
      fetchGlobalOverview(),
      fetchKlines('BTCUSDT', '1h', 240),
      fetchMarketCapDirectory().catch(() => null),
    ]);

    const selectedTickersMap = new Map<string, MarketTicker>();
    for (const tk of tickers.slice(0, 100)) {
      selectedTickersMap.set(tk.symbol, tk);
    }
    for (const tk of tickers) {
      if (selectedTickersMap.size >= 140) break;
      if (selectedTickersMap.has(tk.symbol)) continue;
      const base = tk.baseAsset.toUpperCase();
      const capRank = marketCapDir?.get(base)?.marketCapRank ?? marketCapDir?.get(normalizeBaseAssetForCapLookup(base))?.marketCapRank;
      if (POPULAR_COIN_BY_BASE.has(base) || (capRank !== undefined && capRank <= 120)) {
        selectedTickersMap.set(tk.symbol, tk);
      }
    }
    const topTickers = Array.from(selectedTickersMap.values());
    const marketCapDirAvailable = Boolean(marketCapDir && marketCapDir.size >= 40);
    const futuresFeedOnline = tickers.some(
      (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
    );

    const btcTicker = tickers.find((t) => t.symbol === 'BTCUSDT') || tickers[0];
    const btcSplit = splitClosedAndLiveCandle(btcKlinesRes.candles, '1h');
    const btcAnalysisCandles = btcSplit.analysisCandles;
    const hasBtcHistory = btcAnalysisCandles.length >= 25;
    const btcTech = hasBtcHistory ? analyzeTechnicals(btcAnalysisCandles, '1h') : null;
    const btcQuant = hasBtcHistory ? analyzeQuantMetrics(btcAnalysisCandles, '1h', btcAnalysisCandles) : null;

    const fundingValues = topTickers
      .map((t) => t.fundingRate)
      .filter((v): v is number => typeof v === 'number');
    const avgFundingRate =
      fundingValues.length > 0
        ? fundingValues.reduce((a, b) => a + b, 0) / fundingValues.length
        : null;

    const klineTop = topTickers.slice(0, 14);
    const klineResults = await Promise.allSettled(
      klineTop.map((t) => fetchKlines(t.symbol, '1h', 65))
    );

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
      let hurstExponent: number | undefined;
      let hurstRegime: ScannerRow['hurstRegime'];
      let signalClarityScore: number | undefined;
      let kalmanZScore: number | undefined;
      let halfKellyPct: number | undefined;

      let atr1hPct: number | undefined;
      let priceStdDev24hPct: number | undefined;
      let volatilitySource: ScannerRow['volatilitySource'] = 'RANGE_ESTIMATE';
      let rowCandles: OHLCV[] | undefined;

      if (idx < klineTop.length && klineResults[idx].status === 'fulfilled') {
        const candles = klineResults[idx].value.candles;
        rowCandles = candles;
        const rowSplit = splitClosedAndLiveCandle(candles, '1h');
        const analysisCandles =
          rowSplit.analysisCandles.length >= 25 ? rowSplit.analysisCandles : candles;
        if (analysisCandles.length >= 25) {
          const tech = analyzeTechnicals(analysisCandles, '1h');
          const rowQuant = analyzeQuantMetrics(analysisCandles, '1h', btcAnalysisCandles);
          const volStat = computeCoinPriceStdDev24h(candles, t);
          atr1hPct = Number(tech.atrPct.toFixed(2));
          priceStdDev24hPct = volStat.priceStdDevPct;
          volatilitySource = 'KLINE_EXACT';
          rsi14 = Math.round(tech.rsi14);
          trend1h =
            tech.trendScore >= 20 ? 'TĂNG' : tech.trendScore <= -20 ? 'GIẢM' : 'ĐI NGANG';
          breakoutScore = Math.min(
            100,
            Math.max(
              0,
              Math.round(50 + tech.trendScore * 0.45 + (tech.bosDetected === 'TĂNG' ? 15 : 0))
            )
          );
          momentumScore = Math.min(100, Math.max(0, Math.round(50 + tech.trendScore * 0.5)));
          preliminaryBias =
            tech.trendScore >= 28 ? 'LONG' : tech.trendScore <= -28 ? 'SHORT' : 'WAIT';
          confidenceEstimate = Math.min(
            82,
            Math.max(35, Math.round(45 + Math.abs(tech.trendScore) * 0.35))
          );
          if (rowQuant.advanced) {
            hurstExponent = rowQuant.advanced.hurstExponent;
            hurstRegime = rowQuant.advanced.hurstRegime;
            signalClarityScore = rowQuant.advanced.signalClarityScore;
            kalmanZScore = rowQuant.advanced.kalmanZScore;
            halfKellyPct = rowQuant.advanced.halfKellyPct;
          }
        }
      } else {
        if (t.priceChange24hPct > 4 && posInRange > 0.72) {
          preliminaryBias = 'LONG';
          confidenceEstimate = 62;
        } else if (t.priceChange24hPct < -4 && posInRange < 0.28) {
          preliminaryBias = 'SHORT';
          confidenceEstimate = 60;
        }
      }

      const capLookupKey = normalizeBaseAssetForCapLookup(t.baseAsset);
      const capEntry = marketCapDir?.get(t.baseAsset.toUpperCase()) ?? marketCapDir?.get(capLookupKey);

      const coinQuality: CoinQualityAssessment = evaluateCoinQuality({
        ticker: t,
        marketCapUsd: capEntry?.marketCapUsd,
        marketCapRank: capEntry?.marketCapRank,
        marketCapDirAvailable,
        candles: rowCandles,
        futuresFeedOnline,
      });

      const riskFlag: ScannerRow['riskFlag'] =
        coinQuality.isJunk || rangePct > 11 || Math.abs(t.fundingRate ?? 0) > 0.0006
          ? 'CAO'
          : rangePct > 5.5 || coinQuality.verdict === 'CẢNH BÁO RỦI RO'
          ? 'TRUNG BÌNH'
          : 'THẤP';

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
        marketCapUsd: capEntry?.marketCapUsd,
        marketCapRank: capEntry?.marketCapRank,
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

    // Compute market breadth strictly over non-junk pairs so manipulated/illiquid micro-caps never skew regime
    const breadthPool = scannerRows.filter((r) => !r.coinQuality?.isJunk);
    const activeBreadthList = breadthPool.length > 0 ? breadthPool : scannerRows;
    const advancing = activeBreadthList.filter((r) => r.ticker.priceChange24hPct > 0).length;
    const advancingPct = activeBreadthList.length > 0 ? (advancing / activeBreadthList.length) * 100 : 50;

    const regime: MarketRegimeResult =
      btcTech && btcQuant
        ? detectMarketRegime({
            btcTech,
            btcQuant,
            global,
            avgFundingRate,
            advancingPct,
          })
        : {
            primaryRegime:
              advancingPct >= 60
                ? 'Xu hướng tăng (Bull)'
                : advancingPct <= 35
                ? 'Xu hướng giảm (Bear)'
                : 'Đi ngang (Sideways)',
            volatilityState: 'Biến động trung bình',
            riskAppetite:
              advancingPct >= 60 ? 'Risk-On' : advancingPct <= 35 ? 'Risk-Off' : 'Trung tính',
            recommendedStrategy:
              'Dữ liệu nến 1H BTC đang đồng bộ — tạm đánh giá theo độ rộng thị trường thực tế',
            positionSizeMultiplier: 0.75,
            summaryVi: `Độ rộng thị trường đạt ${advancingPct.toFixed(1)}% cặp tăng 24h (đang chờ đủ ≥25 nến 1H BTC để kích hoạt đầy đủ bộ định lượng).`,
            factors: [
              {
                name: 'Độ rộng thị trường',
                value: `${advancingPct.toFixed(1)}% cặp tăng 24h`,
                status:
                  advancingPct >= 55 ? 'TÍCH CỰC' : advancingPct <= 40 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
              },
              {
                name: 'Funding trung bình',
                value:
                  avgFundingRate !== null
                    ? `${(avgFundingRate * 100).toFixed(4)}% / 8h`
                    : 'Chưa có dữ liệu',
                status:
                  avgFundingRate !== null && Math.abs(avgFundingRate) > 0.0005
                    ? 'CẢNH BÁO'
                    : 'TRUNG TÍNH',
              },
              {
                name: 'Fear & Greed',
                value:
                  global.fearGreedValue !== null
                    ? `${global.fearGreedValue}/100 (${global.fearGreedLabel})`
                    : 'Chưa có dữ liệu',
                status:
                  global.fearGreedValue !== null &&
                  (global.fearGreedValue > 78 || global.fearGreedValue < 22)
                    ? 'CẢNH BÁO'
                    : 'TRUNG TÍNH',
              },
            ],
          };

    // Attach latest source health telemetry to global dataQuality too
    const enrichedGlobal: GlobalMarketOverview = {
      ...global,
      dataQuality: {
        ...global.dataQuality,
        consensusExchanges: quality.consensusExchanges,
        crossExchangeSpreadBps: quality.crossExchangeSpreadBps,
        outlierSymbols: quality.outlierSymbols,
        hasOutliers: quality.hasOutliers,
        sourcesHealth: getAllSourcesHealth(),
        streamMode: quality.streamMode,
      },
    };

    const liveTickOverlayRecord: Record<string, EarlyAlphaLiveTickOverlay> = {};
    for (const [sym, lt] of getAllLiveTicks().entries()) {
      liveTickOverlayRecord[sym] = {
        price: lt.price,
        velocity1mPct: lt.velocity1mPct,
        leadVenue: lt.leadVenue,
        consensusSources: lt.consensusSources,
        crossExchangeSpreadBps: lt.crossExchangeSpreadBps,
        venuePrices: lt.venuePrices,
        updatedAt: lt.updatedAt,
      };
    }

    const earlyAlpha = computeEarlyAlphaSnapshot({
      tickers: topTickers,
      scannerRows,
      liveTicks: liveTickOverlayRecord,
      streamHealth: getMultiVenueStreamHealth(),
    });

    return {
      tickersCount: tickers.length,
      btcTicker,
      ethTicker: tickers.find((t) => t.symbol === 'ETHUSDT') || null,
      global: enrichedGlobal,
      regime,
      dataQuality: quality,
      scannerRows,
      earlyAlpha,
      advancingPct: Number(advancingPct.toFixed(1)),
    };
  });
}

export async function buildEarlyAlphaOverview(limit = 12): Promise<EarlyAlphaSnapshot> {
  const { tickers } = await fetchAllTickers();
  const liveTickOverlayRecord: Record<string, EarlyAlphaLiveTickOverlay> = {};
  for (const [sym, lt] of getAllLiveTicks().entries()) {
    liveTickOverlayRecord[sym] = {
      price: lt.price,
      velocity1mPct: lt.velocity1mPct,
      leadVenue: lt.leadVenue,
      consensusSources: lt.consensusSources,
      crossExchangeSpreadBps: lt.crossExchangeSpreadBps,
      venuePrices: lt.venuePrices,
      updatedAt: lt.updatedAt,
    };
  }
  return computeEarlyAlphaSnapshot({
    tickers: tickers.slice(0, 80),
    liveTicks: liveTickOverlayRecord,
    streamHealth: getMultiVenueStreamHealth(),
    limit,
  });
}

export async function buildCoinDeepDive(symbol: string, timeframe: Timeframe = '1h') {
  const safeSym = symbol.toUpperCase().endsWith('USDT')
    ? symbol.toUpperCase()
    : `${symbol.toUpperCase()}USDT`;

  const higherTf: Timeframe =
    timeframe === '1m' || timeframe === '5m'
      ? '15m'
      : timeframe === '15m' || timeframe === '30m'
      ? '1h'
      : timeframe === '1h'
      ? '4h'
      : '1d';

  const [
    { tickers, quality: tickerQuality },
    klinesRes,
    higherKlinesRes,
    perpKlinesRes,
    btcBenchmarkRes,
    global,
    news,
    macroContext,
    marketCapDir,
  ] = await Promise.all([
    fetchAllTickers(),
    fetchKlines(safeSym, timeframe, 240),
    fetchKlines(safeSym, higherTf, 240),
    fetchPerpKlines(safeSym, timeframe, 96).catch(() => ({ candles: [] as OHLCV[], source: 'Không có Perp' })),
    safeSym !== 'BTCUSDT' ? fetchKlines('BTCUSDT', timeframe, 240).catch(() => null) : Promise.resolve(null),
    fetchGlobalOverview(),
    fetchCryptoNews(),
    fetchMacroContext().catch(() => null as MacroContextSummary | null),
    fetchMarketCapDirectory().catch(() => null),
  ]);

  const foundTicker = tickers.find((t) => t.symbol === safeSym);
  const lastCandle = klinesRes.candles[klinesRes.candles.length - 1];
  const price = foundTicker?.price || lastCandle?.close || 0;
  const syncedCandles =
    price > 0 && klinesRes.candles.length > 0
      ? applyLiveTickToCandles(klinesRes.candles, price, timeframe, Date.now(), 260)
      : klinesRes.candles;

  const primarySplit = splitClosedAndLiveCandle(syncedCandles, timeframe);
  const analysisCandles = primarySplit.analysisCandles;
  const syncedHigherRaw =
    higherKlinesRes.candles.length >= 25
      ? price > 0
        ? applyLiveTickToCandles(higherKlinesRes.candles, price, higherTf, Date.now(), 260)
        : higherKlinesRes.candles
      : [];
  const higherSplit =
    syncedHigherRaw.length >= 25 ? splitClosedAndLiveCandle(syncedHigherRaw, higherTf) : null;

  const deriv = await fetchOrderBookAndDerivatives(safeSym, price);
  const ticker: MarketTicker = foundTicker
    ? {
        ...foundTicker,
        openInterestUsd: deriv.openInterestUsd ?? foundTicker.openInterestUsd,
        longShortRatio: deriv.longShortRatio ?? undefined,
        takerBuySellRatio: deriv.takerBuySellRatio ?? undefined,
        spreadPct: deriv.orderBook?.spreadPct ?? foundTicker.spreadPct,
      }
    : {
        symbol: safeSym,
        baseAsset: safeSym.replace('USDT', ''),
        quoteAsset: 'USDT',
        exchange: 'Binance · Bybit · OKX',
        marketType: 'SPOT',
        price,
        priceChange24hPct: 0,
        high24h: lastCandle?.high || price,
        low24h: lastCandle?.low || price,
        volume24hQuote: (lastCandle?.volume || 0) * price,
        volume24hBase: lastCandle?.volume || 0,
        openInterestUsd: deriv.openInterestUsd ?? undefined,
        longShortRatio: deriv.longShortRatio ?? undefined,
        takerBuySellRatio: deriv.takerBuySellRatio ?? undefined,
        spreadPct: deriv.orderBook?.spreadPct,
      };

  const capLookupKey = normalizeBaseAssetForCapLookup(ticker.baseAsset);
  const capEntry = marketCapDir?.get(ticker.baseAsset.toUpperCase()) ?? marketCapDir?.get(capLookupKey);
  const futuresFeedOnline = tickers.some(
    (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
  );
  const coinQuality = evaluateCoinQuality({
    ticker,
    marketCapUsd: capEntry?.marketCapUsd,
    marketCapRank: capEntry?.marketCapRank,
    marketCapDirAvailable: Boolean(marketCapDir && marketCapDir.size >= 40),
    candles: analysisCandles,
    orderBook: deriv.orderBook,
    futuresFeedOnline,
  });

  const primaryTech = analyzeTechnicals(analysisCandles, timeframe);
  const higherTech = higherSplit ? analyzeTechnicals(higherSplit.analysisCandles, higherTf) : undefined;
  const btcBenchCandles = safeSym === 'BTCUSDT' ? analysisCandles : btcBenchmarkRes?.candles;
  const quant = analyzeQuantMetrics(analysisCandles, timeframe, btcBenchCandles);
  const liquidity = analyzeLiquidityAndSMC(analysisCandles);
  const cvdLiquidation: CvdAndLiquidationOverview = computeCvdAndLiquidationMap({
    spotCandles: analysisCandles,
    perpCandles: perpKlinesRes.candles,
    liquidity,
    currentPrice: price,
    openInterestUsd: ticker.openInterestUsd,
    longShortRatio: ticker.longShortRatio,
    fundingRate: ticker.fundingRate,
    spotSource: klinesRes.quality.source,
    perpSource: perpKlinesRes.source,
  });

  const coinSpreadBps = ticker.crossExchangeSpreadBps ?? tickerQuality.crossExchangeSpreadBps ?? 0;
  const crossExchangeAnomaly = coinSpreadBps > 150;
  const isIntegrityVerified =
    klinesRes.quality.status !== 'ERROR' &&
    klinesRes.quality.status !== 'STALE' &&
    (klinesRes.quality.isIntegrityVerified ?? true) &&
    !crossExchangeAnomaly;

  const combinedQuality: DataQualityReport = {
    ...klinesRes.quality,
    completenessPct: Math.min(klinesRes.quality.completenessPct, tickerQuality.completenessPct),
    warnings: [
      ...new Set([
        ...tickerQuality.warnings,
        ...klinesRes.quality.warnings,
        ...(crossExchangeAnomaly
          ? [`Chênh lệch giá liên sàn ${ticker.symbol} bất thường (${coinSpreadBps.toFixed(1)} bps > 150 bps).`]
          : []),
      ]),
    ],
    consensusExchanges: tickerQuality.consensusExchanges,
    crossExchangeSpreadBps: coinSpreadBps,
    integrityClassification: crossExchangeAnomaly
      ? 'CROSS_EXCHANGE_ANOMALY'
      : klinesRes.quality.integrityClassification,
    isIntegrityVerified,
    sourcesHealth: getAllSourcesHealth(),
    streamMode: tickerQuality.streamMode,
    timeframe,
    candleConfirmationStatus: primarySplit.candleConfirmationStatus,
  };

  const { microstructure, liquiditySweep } = evaluateSymbolMicrostructure({
    symbol: safeSym,
    orderBook: deriv.orderBook,
    currentPrice: price,
    candles: analysisCandles,
    liquidity,
    cvdLiquidation,
  });

  const calStats = getSignalCalibrationStats({
    timeframe,
    modelVersion: 'NEXUS-QUANT-2.0',
  });

  const preliminarySignal = buildDeterministicSignal({
    ticker,
    timeframe,
    primaryTech,
    higherTech,
    quant,
    liquidity,
    dataQuality: combinedQuality,
    fearGreedValue: global.fearGreedValue,
    macroContext,
    cvdLiquidation,
    coinQuality,
    microstructure,
    sweepSignal: liquiditySweep,
    candleCloseTime: primarySplit.lastClosedCandleTime,
    verifiedBacktestSample: calStats.sampleSize,
    verifiedBacktestWinRate: calStats.winRatePct,
    oosCalibration: calStats.oosCalibration,
  });

  const relevantNews = news
    .filter(
      (n) => n.title.toUpperCase().includes(ticker.baseAsset) || n.relevance === 'CAO'
    )
    .slice(0, 6);

  return {
    ticker,
    timeframe,
    higherTimeframe: higherTf,
    candles: syncedCandles,
    orderBook: deriv.orderBook,
    microstructure,
    primaryTech,
    higherTech,
    quant,
    liquidity,
    global,
    macroContext,
    cvdLiquidation,
    coinQuality,
    preliminarySignal,
    relevantNews,
    dataQuality: combinedQuality,
  };
}

export async function buildCvdLiquidationForSymbol(
  symbol: string,
  timeframe: Timeframe = '1h'
): Promise<CvdAndLiquidationOverview> {
  const safeSym = symbol.toUpperCase().endsWith('USDT')
    ? symbol.toUpperCase()
    : `${symbol.toUpperCase()}USDT`;
  const [{ tickers }, klinesRes, perpRes] = await Promise.all([
    fetchAllTickers(),
    fetchKlines(safeSym, timeframe, 160),
    fetchPerpKlines(safeSym, timeframe, 96).catch(() => ({ candles: [] as OHLCV[], source: 'Không có Perp' })),
  ]);
  const foundTicker = tickers.find((t) => t.symbol === safeSym);
  const price = foundTicker?.price || klinesRes.candles[klinesRes.candles.length - 1]?.close || 0;
  const deriv = await fetchOrderBookAndDerivatives(safeSym, price);
  const liquidity = analyzeLiquidityAndSMC(klinesRes.candles);
  return computeCvdAndLiquidationMap({
    spotCandles: klinesRes.candles,
    perpCandles: perpRes.candles,
    liquidity,
    currentPrice: price,
    openInterestUsd: deriv.openInterestUsd ?? foundTicker?.openInterestUsd,
    longShortRatio: deriv.longShortRatio ?? foundTicker?.longShortRatio,
    fundingRate: foundTicker?.fundingRate,
    spotSource: klinesRes.quality.source,
    perpSource: perpRes.source,
  });
}

interface CoinGeckoMarketRow {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  price_change_percentage_24h: number | null;
}

interface CoinPaprikaTickerRow {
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
}

export interface MarketCapDirectoryEntry {
  symbol: string;
  marketCapUsd: number;
  marketCapRank: number;
}

export function normalizeBaseAssetForCapLookup(baseAsset: string): string {
  const upper = baseAsset.toUpperCase().trim();
  return upper.replace(/^(10000|1000|1M)/, '');
}

function buildCapMapFromRows(
  rows: Array<{ symbol: string; marketCapUsd: number; marketCapRank: number }>
): Map<string, MarketCapDirectoryEntry> {
  const map = new Map<string, MarketCapDirectoryEntry>();
  const sorted = [...rows].sort((a, b) => a.marketCapRank - b.marketCapRank);
  for (const row of sorted) {
    const sym = row.symbol.toUpperCase().trim();
    if (!sym || !Number.isFinite(row.marketCapUsd) || row.marketCapUsd <= 0) continue;
    const prev = map.get(sym);
    if (!prev || row.marketCapUsd > prev.marketCapUsd) {
      map.set(sym, {
        symbol: sym,
        marketCapUsd: row.marketCapUsd,
        marketCapRank: row.marketCapRank,
      });
    }
  }
  return map;
}

export async function fetchMarketCapDirectory(): Promise<Map<string, MarketCapDirectoryEntry>> {
  const key = 'scanner_market_cap_directory';

  try {
    const { entry } = await fetchWithSWR<Record<string, MarketCapDirectoryEntry>>(
      key,
      120_000,
      900_000,
      async () => {
        const t0 = Date.now();
        // Primary: CoinGecko Top 250 by Market Cap
        try {
          const { data, latencyMs } = await fetchJsonWithTimeout<CoinGeckoMarketRow[]>(
            'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false',
            4800
          );
          const rows = (Array.isArray(data) ? data : [])
            .filter((r) => r && r.symbol && Number(r.market_cap) > 0)
            .map((r, idx) => ({
              symbol: r.symbol.toUpperCase(),
              marketCapUsd: Number(r.market_cap),
              marketCapRank: Number(r.market_cap_rank) || idx + 1,
            }));

          if (rows.length >= 40) {
            const capMap = buildCapMapFromRows(rows);
            return {
              data: Object.fromEntries(capMap.entries()),
              fetchedAt: Date.now(),
              latencyMs,
              source: 'CoinGecko Top 250 Market Cap',
            };
          }
        } catch {
          // Fall through to CoinPaprika
        }

        // Failover 1: CoinPaprika Top 250 tickers
        try {
          const { data, latencyMs } = await fetchJsonWithTimeout<CoinPaprikaTickerRow[]>(
            'https://api.coinpaprika.com/v1/tickers?limit=250',
            4800
          );
          const rows = (Array.isArray(data) ? data : [])
            .filter((r) => r?.quotes?.USD && Number(r.quotes.USD.market_cap) > 0)
            .map((r, idx) => ({
              symbol: r.symbol.toUpperCase(),
              marketCapUsd: Number(r.quotes!.USD!.market_cap),
              marketCapRank: Number(r.rank) || idx + 1,
            }));

          if (rows.length >= 40) {
            const capMap = buildCapMapFromRows(rows);
            return {
              data: Object.fromEntries(capMap.entries()),
              fetchedAt: Date.now(),
              latencyMs,
              source: 'CoinPaprika Top 250 Market Cap',
            };
          }
        } catch {
          // Fall through to real heatmap cache if available
        }

        // Failover 2: Reuse existing real heatmap cache only (never synthesize fake market caps)
        const heatmapCached = cache.get('top50_heatmap_raw') as CacheEntry<RawMarketCapCoin[]> | undefined;
        if (
          heatmapCached &&
          (heatmapCached.source.includes('CoinGecko') || heatmapCached.source.includes('CoinPaprika'))
        ) {
          const capMap = buildCapMapFromRows(
            heatmapCached.data.map((r) => ({
              symbol: r.symbol,
              marketCapUsd: r.marketCapUsd,
              marketCapRank: r.marketCapRank,
            }))
          );
          if (capMap.size > 0) {
            return {
              data: Object.fromEntries(capMap.entries()),
              fetchedAt: Date.now(),
              latencyMs: Date.now() - t0,
              source: `${heatmapCached.source} (Cached)`,
            };
          }
        }

        throw new Error('Không thể tải dữ liệu Vốn hóa từ CoinGecko/CoinPaprika');
      }
    );

    return new Map(Object.entries(entry.data));
  } catch {
    return new Map();
  }
}

export async function fetchTop50HeatmapCoins(forceRefresh = false): Promise<MarketHeatmapResponse> {
  const key = 'top50_heatmap_raw';
  if (forceRefresh) {
    cache.delete(key);
  }

  const [{ tickers, quality: tickerQuality }, capEntry] = await Promise.all([
    fetchAllTickers(),
    fetchWithSWR<RawMarketCapCoin[]>(key, 60_000, 600_000, async () => {
      const t0 = Date.now();
      const warnings: string[] = [];

      // Primary: CoinGecko Top 85 by Market Cap (filtered cleanly down to 50 non-stablecoin assets)
      try {
        const { data, latencyMs } = await fetchJsonWithTimeout<CoinGeckoMarketRow[]>(
          'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=85&page=1&sparkline=false&price_change_percentage=24h',
          4800
        );
        const mapped: RawMarketCapCoin[] = (Array.isArray(data) ? data : [])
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

        if (mapped.length >= 45) {
          return {
            data: mapped,
            fetchedAt: Date.now(),
            latencyMs,
            source: 'CoinGecko Top Market Cap + Multi-Exchange Live',
            qualityMeta: { completenessPct: 100, warnings },
          };
        }
      } catch (err) {
        warnings.push(
          `CoinGecko Markets chậm/giới hạn (${err instanceof Error ? err.message : 'Timeout'}) — chuyển sang CoinPaprika.`
        );
      }

      // Failover 1: CoinPaprika Top 90 tickers by Market Cap Rank
      try {
        const { data, latencyMs } = await fetchJsonWithTimeout<CoinPaprikaTickerRow[]>(
          'https://api.coinpaprika.com/v1/tickers?limit=90',
          4500
        );
        const mapped: RawMarketCapCoin[] = (Array.isArray(data) ? data : [])
          .filter((r) => r?.quotes?.USD && Number(r.quotes.USD.price) > 0 && Number(r.quotes.USD.market_cap) > 0)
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

        if (mapped.length >= 40) {
          return {
            data: mapped,
            fetchedAt: Date.now(),
            latencyMs,
            source: 'CoinPaprika Market Cap + Multi-Exchange Live',
            qualityMeta: { completenessPct: 95, warnings },
          };
        }
      } catch (err) {
        warnings.push(
          `CoinPaprika dự phòng lỗi (${err instanceof Error ? err.message : 'Timeout'}) — dùng danh sách Top 50 thanh khoản sàn.`
        );
      }

      // Failover 2: Live exchange tickers ranked by liquidity & blue-chip priority
      const { tickers: fallbackTickers } = await fetchAllTickers();
      const majorOrder = [
        'BTC', 'ETH', 'XRP', 'BNB', 'SOL', 'DOGE', 'ADA', 'TRX', 'TON', 'AVAX',
        'LINK', 'SUI', 'SHIB', 'XLM', 'DOT', 'BCH', 'HBAR', 'LTC', 'UNI', 'PEPE',
        'NEAR', 'APT', 'ICP', 'AAVE', 'ETC', 'POL', 'RENDER', 'VET', 'ARB', 'OP',
        'FET', 'FIL', 'ATOM', 'TIA', 'INJ', 'STX', 'IMX', 'SEI', 'WIF', 'BONK',
        'TAO', 'JUP', 'RUNE', 'GRT', 'ALGO', 'MKR', 'LDO', 'ENA', 'PYTH', 'GALA',
      ];
      const rankWeight = new Map<string, number>(majorOrder.map((s, idx) => [s, idx + 1]));
      const ranked = [...fallbackTickers].sort((a, b) => {
        const ra = rankWeight.get(a.baseAsset.toUpperCase()) ?? 999;
        const rb = rankWeight.get(b.baseAsset.toUpperCase()) ?? 999;
        if (ra !== rb) return ra - rb;
        return b.volume24hQuote - a.volume24hQuote;
      });

      const mapped: RawMarketCapCoin[] = ranked.slice(0, 65).map((t, idx) => ({
        id: t.symbol.toLowerCase(),
        symbol: t.baseAsset.toUpperCase(),
        name: t.baseAsset.toUpperCase(),
        marketCapRank: idx + 1,
        marketCapUsd: 0,
        price: t.price,
        priceChange24hPct: t.priceChange24hPct,
        volume24hUsd: t.volume24hQuote,
      }));

      return {
        data: mapped,
        fetchedAt: Date.now(),
        latencyMs: Date.now() - t0,
        source: 'Binance · Bybit · OKX Top 50 Liquidity',
        qualityMeta: { completenessPct: 85, warnings },
      };
    }),
  ]);

  const coins = normalizeTop50HeatmapCoins(capEntry.entry.data, tickers);
  const combinedWarnings = [
    ...new Set([...(capEntry.entry.qualityMeta?.warnings ?? []), ...tickerQuality.warnings]),
  ];

  return {
    coins,
    fetchedAt: Date.now(),
    source: capEntry.entry.source,
    dataQuality: buildDataQuality(
      capEntry.entry.source,
      capEntry.entry.fetchedAt,
      Math.max(capEntry.entry.latencyMs, tickerQuality.latencyMs),
      Math.min(capEntry.entry.qualityMeta?.completenessPct ?? 100, tickerQuality.completenessPct),
      combinedWarnings
    ),
  };
}

export async function searchMarketCoinDirectory(params?: {
  query?: string;
  limit?: number;
  includeJunk?: boolean;
}): Promise<{
  totalTickers: number;
  coins: CoinDirectoryItem[];
  source: string;
  fetchedAt: number;
}> {
  const query = (params?.query || '').trim();
  const limit = Math.max(10, Math.min(300, params?.limit ?? 200));

  const [{ tickers, quality }, marketCapDir] = await Promise.all([
    fetchAllTickers(),
    fetchMarketCapDirectory().catch(() => null),
  ]);
  const marketCapDirAvailable = Boolean(marketCapDir && marketCapDir.size >= 40);
  const futuresFeedOnline = tickers.some(
    (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
  );

  const liveCoins: CoinDirectoryItem[] = tickers.map((tk) => {
    const base = tk.baseAsset.toUpperCase();
    const meta = POPULAR_COIN_BY_BASE.get(base) ?? POPULAR_COIN_BY_BASE.get(stripMultiplierPrefix(base));
    const capLookupKey = normalizeBaseAssetForCapLookup(base);
    const capEntry = marketCapDir?.get(base) ?? marketCapDir?.get(capLookupKey);
    const cq = evaluateCoinQuality({
      ticker: tk,
      marketCapUsd: capEntry?.marketCapUsd,
      marketCapRank: capEntry?.marketCapRank,
      marketCapDirAvailable,
      futuresFeedOnline,
    });

    return {
      symbol: tk.symbol,
      baseAsset: base,
      name: meta?.name ?? base,
      sector: meta?.sector ?? 'MARKET',
      aliases: meta?.aliases ?? [],
      popularityRank: meta?.popularityRank ?? 9999,
      marketCapRank: capEntry?.marketCapRank,
      marketCapUsd: capEntry?.marketCapUsd,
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
    includeUnlistedPopular: query.length >= 2,
  });

  const ranked = searchCoinDirectory(merged, query, {
    limit,
    includeJunk: params?.includeJunk ?? query.length >= 2,
  });

  return {
    totalTickers: tickers.length,
    coins: ranked,
    source: quality.source,
    fetchedAt: quality.fetchedAt,
  };
}

let warmStarted = false;

export async function warmMarketCaches(): Promise<void> {
  if (warmStarted) return;
  warmStarted = true;
  await Promise.allSettled([
    buildScannerAndOverview(),
    fetchCryptoNews(),
    fetchMacroContext().catch(() => null),
  ]);
}

