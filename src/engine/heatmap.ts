import * as d3 from 'd3';
import {
  damerauLevenshtein,
  normalizeCoinQuery,
  normalizeSearchText,
  POPULAR_COIN_BY_BASE,
  stripMultiplierPrefix,
} from './coinDirectory';
import { MarketHeatmapCoin, MarketTicker, ScannerRow } from './types';

export type HeatmapFilterMode = 'ALL' | 'GAINERS' | 'LOSERS' | 'MOVERS_3PCT';
export type HeatmapAreaMetric = 'volume24hUsd' | 'marketCapUsd';

const STABLECOIN_SYMBOLS = new Set([
  'USDT',
  'USDC',
  'DAI',
  'FDUSD',
  'USDE',
  'SUSDE',
  'TUSD',
  'USDD',
  'PYUSD',
  'USDS',
  'SUSDS',
  'BUSD',
  'USD1',
  'RLUSD',
  'EURC',
  'FRAX',
  'LUSD',
  'CUSD',
  'GUSD',
  'USDP',
  'USDJ',
  'BSC-USD',
  'USDY',
  'OUSG',
]);

export function isHeatmapStablecoin(symbol: string, name = ''): boolean {
  const sym = symbol.toUpperCase().trim();
  if (STABLECOIN_SYMBOLS.has(sym)) return true;
  if (/^(USD|EUR)[A-Z0-9]{0,3}$/.test(sym) || /^[A-Z0-9]{0,3}USD$/.test(sym)) {
    return true;
  }
  const lower = name.toLowerCase();
  if (lower.includes('tether') || lower.includes('usd coin') || lower.includes('stablecoin')) {
    return true;
  }
  return false;
}

export interface RawMarketCapCoin {
  id: string;
  symbol: string;
  name: string;
  marketCapRank: number;
  marketCapUsd: number;
  price: number;
  priceChange24hPct: number;
  volume24hUsd: number;
}

export function normalizeTop50HeatmapCoins(
  rawCoins: RawMarketCapCoin[],
  exchangeTickers: MarketTicker[] = []
): MarketHeatmapCoin[] {
  const tickerByBase = new Map<string, MarketTicker>();
  for (const t of exchangeTickers) {
    const base = t.baseAsset.toUpperCase();
    const existing = tickerByBase.get(base);
    if (!existing || t.volume24hQuote > existing.volume24hQuote) {
      tickerByBase.set(base, t);
    }
  }

  const seenSymbols = new Set<string>();
  const cleaned: MarketHeatmapCoin[] = [];

  const sorted = [...rawCoins].sort((a, b) => {
    if (a.marketCapRank > 0 && b.marketCapRank > 0 && a.marketCapRank !== b.marketCapRank) {
      return a.marketCapRank - b.marketCapRank;
    }
    return b.marketCapUsd - a.marketCapUsd;
  });

  for (const c of sorted) {
    const sym = String(c.symbol || '').toUpperCase().trim();
    if (!sym || seenSymbols.has(sym) || isHeatmapStablecoin(sym, c.name)) continue;
    if (!Number.isFinite(c.price) || c.price <= 0) continue;

    const exch = tickerByBase.get(sym);
    const livePrice = exch && Number.isFinite(exch.price) && exch.price > 0 ? exch.price : c.price;
    const liveChange =
      exch && Number.isFinite(exch.priceChange24hPct)
        ? exch.priceChange24hPct
        : Number.isFinite(c.priceChange24hPct)
        ? c.priceChange24hPct
        : 0;
    const rawVol = Number.isFinite(c.volume24hUsd) && c.volume24hUsd > 0 ? c.volume24hUsd : 0;
    const exchVol = exch && Number.isFinite(exch.volume24hQuote) ? exch.volume24hQuote : 0;
    // Prefer total global 24h volume when available; never fabricate synthetic volume or market cap
    const volume24hUsd = Math.max(0, rawVol > 0 ? rawVol : exchVol, exchVol);
    const marketCapUsd = Number.isFinite(c.marketCapUsd) && c.marketCapUsd > 0 ? c.marketCapUsd : 0;

    seenSymbols.add(sym);
    cleaned.push({
      id: c.id || sym.toLowerCase(),
      symbol: sym,
      pairSymbol: exch ? exch.symbol : `${sym}USDT`,
      name: c.name || sym,
      marketCapRank: c.marketCapRank > 0 ? c.marketCapRank : cleaned.length + 1,
      marketCapUsd,
      price: livePrice,
      priceChange24hPct: Number(liveChange.toFixed(2)),
      volume24hUsd,
      isTradeablePair: Boolean(exch),
      exchangeSource: exch ? exch.exchange : 'Market Cap Feed',
    });

    if (cleaned.length >= 50) break;
  }

  return cleaned;
}

const negativeColorScale = d3
  .scaleLinear<string>()
  .domain([-10, -4, -1, 0])
  .range(['#7F1D1D', '#BE123C', '#9F1239', '#1E293B'])
  .clamp(true);

const positiveColorScale = d3
  .scaleLinear<string>()
  .domain([0, 1, 4, 10])
  .range(['#1E293B', '#065F46', '#059669', '#10B981'])
  .clamp(true);

export function getHeatmapTileColor(change24hPct: number): string {
  if (!Number.isFinite(change24hPct) || Math.abs(change24hPct) < 0.08) {
    return '#1E293B';
  }
  return change24hPct >= 0
    ? positiveColorScale(change24hPct)
    : negativeColorScale(change24hPct);
}

export function getHeatmapTileBorderColor(change24hPct: number, isHovered: boolean): string {
  if (isHovered) return '#22D3EE';
  if (!Number.isFinite(change24hPct) || Math.abs(change24hPct) < 0.08) return '#334155';
  return change24hPct >= 0 ? 'rgba(52, 211, 153, 0.35)' : 'rgba(251, 113, 133, 0.35)';
}

export interface HeatmapSummaryStats {
  totalCount: number;
  advancersCount: number;
  declinersCount: number;
  neutralCount: number;
  totalVolume24hUsd: number;
  totalMarketCapUsd: number;
  volumeWeightedChangePct: number;
  topGainer: MarketHeatmapCoin | null;
  topLoser: MarketHeatmapCoin | null;
}

export function filterAndSummarizeHeatmapCoins(
  coins: MarketHeatmapCoin[],
  filterMode: HeatmapFilterMode,
  searchQuery: string
): { filtered: MarketHeatmapCoin[]; summary: HeatmapSummaryStats } {
  const { cleaned, baseGuess } = normalizeCoinQuery(searchQuery);

  const filtered = coins.filter((c) => {
    if (cleaned) {
      const symNorm = c.symbol.toLowerCase();
      const pairNorm = c.pairSymbol.toLowerCase();
      const nameNorm = normalizeSearchText(c.name);
      const base = stripMultiplierPrefix(c.symbol.toUpperCase());
      const meta = POPULAR_COIN_BY_BASE.get(c.symbol.toUpperCase()) ?? POPULAR_COIN_BY_BASE.get(base);
      const aliasHit = meta?.aliases.some((a) => {
        const an = normalizeSearchText(a);
        return an.includes(cleaned) || an.includes(baseGuess);
      });
      const sectorHit = meta && normalizeSearchText(meta.sector).includes(cleaned);
      const directHit =
        symNorm.includes(baseGuess) ||
        pairNorm.includes(baseGuess) ||
        nameNorm.includes(cleaned) ||
        Boolean(aliasHit) ||
        Boolean(sectorHit);

      if (!directHit) {
        if (baseGuess.length < 4) return false;
        const maxDist = baseGuess.length >= 6 ? 2 : 1;
        const dSym = damerauLevenshtein(baseGuess, symNorm);
        const dName = damerauLevenshtein(baseGuess, nameNorm);
        if (Math.min(dSym, dName) > maxDist) return false;
      }
    }
    if (filterMode === 'GAINERS') return c.priceChange24hPct > 0;
    if (filterMode === 'LOSERS') return c.priceChange24hPct < 0;
    if (filterMode === 'MOVERS_3PCT') return Math.abs(c.priceChange24hPct) >= 3;
    return true;
  });

  const baseForStats = filtered;
  let advancersCount = 0;
  let declinersCount = 0;
  let neutralCount = 0;
  let totalVolume24hUsd = 0;
  let totalMarketCapUsd = 0;
  let weightedSum = 0;
  let topGainer: MarketHeatmapCoin | null = null;
  let topLoser: MarketHeatmapCoin | null = null;

  for (const c of baseForStats) {
    if (c.priceChange24hPct > 0.08) advancersCount++;
    else if (c.priceChange24hPct < -0.08) declinersCount++;
    else neutralCount++;

    totalVolume24hUsd += c.volume24hUsd;
    totalMarketCapUsd += c.marketCapUsd;
    weightedSum += c.priceChange24hPct * c.volume24hUsd;

    if (!topGainer || c.priceChange24hPct > topGainer.priceChange24hPct) {
      topGainer = c;
    }
    if (!topLoser || c.priceChange24hPct < topLoser.priceChange24hPct) {
      topLoser = c;
    }
  }

  return {
    filtered,
    summary: {
      totalCount: filtered.length,
      advancersCount,
      declinersCount,
      neutralCount,
      totalVolume24hUsd,
      totalMarketCapUsd,
      volumeWeightedChangePct:
        totalVolume24hUsd > 0 ? Number((weightedSum / totalVolume24hUsd).toFixed(2)) : 0,
      topGainer,
      topLoser,
    },
  };
}

export function applyLiveTicksToHeatmapCoins(
  coins: MarketHeatmapCoin[],
  priceMap: Record<string, number>,
  scannerRows: ScannerRow[]
): MarketHeatmapCoin[] {
  if (coins.length === 0) return coins;
  const rowMap = new Map<string, ScannerRow>();
  for (const r of scannerRows) {
    rowMap.set(r.ticker.symbol, r);
  }

  let changed = false;
  const updated = coins.map((c) => {
    const liveRow = rowMap.get(c.pairSymbol);
    const livePrice = priceMap[c.pairSymbol];
    const nextPrice =
      typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
        ? livePrice
        : liveRow?.ticker.price ?? c.price;
    const nextChange =
      liveRow && Number.isFinite(liveRow.ticker.priceChange24hPct)
        ? Number(liveRow.ticker.priceChange24hPct.toFixed(2))
        : c.priceChange24hPct;
    const nextVol =
      liveRow && Number.isFinite(liveRow.ticker.volume24hQuote)
        ? Math.max(c.volume24hUsd, liveRow.ticker.volume24hQuote)
        : c.volume24hUsd;

    if (
      nextPrice !== c.price ||
      nextChange !== c.priceChange24hPct ||
      nextVol !== c.volume24hUsd
    ) {
      changed = true;
      return {
        ...c,
        price: nextPrice,
        priceChange24hPct: nextChange,
        volume24hUsd: nextVol,
      };
    }
    return c;
  });

  return changed ? updated : coins;
}

export interface HeatmapTreemapNode {
  coin: MarketHeatmapCoin;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  height: number;
  volumeSharePct: number;
}

export function computeD3TreemapLayout(
  coins: MarketHeatmapCoin[],
  width: number,
  height: number,
  areaMetric: HeatmapAreaMetric = 'volume24hUsd'
): HeatmapTreemapNode[] {
  if (coins.length === 0 || width <= 0 || height <= 0) return [];

  interface HierarchyDatum {
    name: string;
    coin?: MarketHeatmapCoin;
    children?: HierarchyDatum[];
  }

  const rootData: HierarchyDatum = {
    name: 'TOP50',
    children: coins.map((coin) => ({
      name: coin.symbol,
      coin,
    })),
  };

  const root = d3
    .hierarchy<HierarchyDatum>(rootData)
    .sum((d) => {
      if (!d.coin) return 0;
      const val =
        areaMetric === 'marketCapUsd'
          ? d.coin.marketCapUsd > 0
            ? d.coin.marketCapUsd
            : d.coin.volume24hUsd
          : d.coin.volume24hUsd;
      return Number.isFinite(val) && val > 0 ? val : 1e-6;
    })
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  const totalValue = root.value ?? 1;

  const treemap = d3
    .treemap<HierarchyDatum>()
    .size([width, height])
    .paddingInner(2)
    .paddingOuter(2)
    .round(true)
    .tile(d3.treemapSquarify.ratio(1.22));

  const laidOut = treemap(root);

  return laidOut
    .leaves()
    .filter((leaf): leaf is d3.HierarchyRectangularNode<HierarchyDatum> & { data: { coin: MarketHeatmapCoin } } =>
      Boolean(leaf.data.coin)
    )
    .map((leaf) => {
      const w = Math.max(0, leaf.x1 - leaf.x0);
      const h = Math.max(0, leaf.y1 - leaf.y0);
      const val = leaf.value ?? 0;
      return {
        coin: leaf.data.coin,
        x0: leaf.x0,
        y0: leaf.y0,
        x1: leaf.x1,
        y1: leaf.y1,
        width: w,
        height: h,
        volumeSharePct: totalValue > 0 ? Number(((val / totalValue) * 100).toFixed(2)) : 0,
      };
    });
}
