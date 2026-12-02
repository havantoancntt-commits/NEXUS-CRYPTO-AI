import { computeMacroContextSummary } from '../src/engine/macroIntelligence';
import { MacroAssetCategory, MacroAssetQuote, MacroContextSummary } from '../src/engine/types';

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketVolume?: number;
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

interface TreasuryRatesResponse {
  data?: Array<{
    record_date?: string;
    security_desc?: string;
    avg_interest_rate_amt?: string;
  }>;
}

interface MacroCacheEntry {
  summary: MacroContextSummary;
  latencyMs: number;
  fetchedAt: number;
}

const MACRO_FRESH_MS = 120_000;
const MACRO_STALE_MS = 600_000;
let macroCache: MacroCacheEntry | null = null;
let macroInFlight: Promise<MacroCacheEntry> | null = null;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NexusCryptoIntel/2.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} (${url})`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYahooQuote(params: {
  yahooSymbol: string;
  displaySymbol: string;
  nameVi: string;
  category: MacroAssetCategory;
}): Promise<MacroAssetQuote> {
  const now = Date.now();
  const encoded = encodeURIComponent(params.yahooSymbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=1mo&interval=1d`;

  try {
    const payload = await fetchJsonWithTimeout<YahooChartResponse>(url, 4200);
    const result = payload.chart?.result?.[0];
    const meta = result?.meta;
    const quote = result?.indicators?.quote?.[0];
    const rawCloses = (quote?.close ?? []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const rawVolumes = (quote?.volume ?? []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

    const latestPrice =
      typeof meta?.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0
        ? meta.regularMarketPrice
        : rawCloses[rawCloses.length - 1] ?? null;

    if (latestPrice === null) {
      throw new Error('No market price');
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
      rawCloses.length >= 6
        ? rawCloses[rawCloses.length - 6]
        : rawCloses.length >= 2
        ? rawCloses[0]
        : null;

    const change1dPct =
      prev1d && prev1d > 0 ? Number((((latestPrice - prev1d) / prev1d) * 100).toFixed(2)) : null;
    const change5dPct =
      prev5d && prev5d > 0 ? Number((((latestPrice - prev5d) / prev5d) * 100).toFixed(2)) : null;

    const latestVol =
      rawVolumes.length > 0 && rawVolumes[rawVolumes.length - 1] > 0
        ? rawVolumes[rawVolumes.length - 1]
        : typeof meta?.regularMarketVolume === 'number' && meta.regularMarketVolume > 0
        ? meta.regularMarketVolume
        : null;

    const dollarVolumeUsd =
      latestVol !== null && params.category === 'SPOT_ETF'
        ? Math.round(latestPrice * latestVol)
        : null;

    return {
      symbol: params.displaySymbol,
      nameVi: params.nameVi,
      category: params.category,
      price: Number(latestPrice.toFixed(latestPrice >= 100 ? 2 : 3)),
      change1dPct,
      change5dPct,
      volume: latestVol,
      dollarVolumeUsd,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    };
  } catch {
    return {
      symbol: params.displaySymbol,
      nameVi: params.nameVi,
      category: params.category,
      price: null,
      change1dPct: null,
      change5dPct: null,
      volume: null,
      dollarVolumeUsd: null,
      available: false,
      source: 'Yahoo Finance (Lỗi/Chặn)',
      updatedAt: now,
    };
  }
}

async function fetchTreasuryBillRate(): Promise<number | null> {
  try {
    const url =
      'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/avg_interest_rates?sort=-record_date&page[size]=6';
    const payload = await fetchJsonWithTimeout<TreasuryRatesResponse>(url, 4000);
    const rows = payload.data ?? [];
    const bill =
      rows.find((r) => (r.security_desc ?? '').toLowerCase().includes('treasury bills')) ?? rows[0];
    const parsed = bill?.avg_interest_rate_amt ? Number(bill.avg_interest_rate_amt) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(3)) : null;
  } catch {
    return null;
  }
}

async function loadFreshMacroContext(stablecoinNet24hUsd?: number | null): Promise<MacroCacheEntry> {
  const t0 = Date.now();
  const [dxy, us10y, sp500, ibit, fbtc, etha, treasuryAvgBillRatePct] = await Promise.all([
    fetchYahooQuote({
      yahooSymbol: 'DX-Y.NYB',
      displaySymbol: 'DXY',
      nameVi: 'Chỉ số USD (DXY)',
      category: 'FX_INDEX',
    }),
    fetchYahooQuote({
      yahooSymbol: '^TNX',
      displaySymbol: 'US10Y',
      nameVi: 'Lợi suất Trái phiếu Mỹ 10Y',
      category: 'YIELD',
    }),
    fetchYahooQuote({
      yahooSymbol: '^GSPC',
      displaySymbol: 'SP500',
      nameVi: 'Chỉ số S&P 500',
      category: 'EQUITY',
    }),
    fetchYahooQuote({
      yahooSymbol: 'IBIT',
      displaySymbol: 'IBIT',
      nameVi: 'BlackRock iShares Bitcoin Trust',
      category: 'SPOT_ETF',
    }),
    fetchYahooQuote({
      yahooSymbol: 'FBTC',
      displaySymbol: 'FBTC',
      nameVi: 'Fidelity Wise Origin Bitcoin',
      category: 'SPOT_ETF',
    }),
    fetchYahooQuote({
      yahooSymbol: 'ETHA',
      displaySymbol: 'ETHA',
      nameVi: 'BlackRock iShares Ethereum Trust',
      category: 'SPOT_ETF',
    }),
    fetchTreasuryBillRate(),
  ]);

  const summary = computeMacroContextSummary({
    dxy,
    us10y,
    sp500,
    etfProxies: [ibit, fbtc, etha],
    treasuryAvgBillRatePct,
    stablecoinNet24hUsd,
    now: Date.now(),
  });

  const entry: MacroCacheEntry = {
    summary,
    latencyMs: Date.now() - t0,
    fetchedAt: Date.now(),
  };
  macroCache = entry;
  return entry;
}

export async function fetchMacroContext(
  forceRefresh = false,
  stablecoinNet24hUsd?: number | null
): Promise<MacroContextSummary> {
  const age = macroCache ? Date.now() - macroCache.fetchedAt : Infinity;

  if (!forceRefresh && macroCache && age <= MACRO_FRESH_MS) {
    return macroCache.summary;
  }

  if (!forceRefresh && macroCache && age <= MACRO_STALE_MS) {
    if (!macroInFlight) {
      macroInFlight = loadFreshMacroContext(stablecoinNet24hUsd).finally(() => {
        macroInFlight = null;
      });
    }
    return macroCache.summary;
  }

  if (!macroInFlight) {
    macroInFlight = loadFreshMacroContext(stablecoinNet24hUsd).finally(() => {
      macroInFlight = null;
    });
  }

  const entry = await macroInFlight;
  return entry.summary;
}

export function getMacroServiceTelemetry(): {
  latencyMs: number;
  fetchedAt: number;
  summary: MacroContextSummary | null;
} {
  return {
    latencyMs: macroCache?.latencyMs ?? 0,
    fetchedAt: macroCache?.fetchedAt ?? 0,
    summary: macroCache?.summary ?? null,
  };
}
