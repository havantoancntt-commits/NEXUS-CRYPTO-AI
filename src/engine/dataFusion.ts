import { NewsItem } from './types';

export type VenueName = 'Binance' | 'Bybit' | 'OKX';

export interface VenuePriceQuote {
  venue: VenueName;
  price: number;
}

export interface FusedPriceResult {
  consensusPrice: number;
  acceptedVenues: VenueName[];
  rejectedVenues: VenueName[];
  spreadBps: number;
  hasOutlier: boolean;
  venuePrices: Partial<Record<VenueName, number>>;
}

export const EXCLUDED_STABLES = new Set([
  'USDCUSDT',
  'FDUSDUSDT',
  'TUSDUSDT',
  'USDPUSDT',
  'DAIUSDT',
  'EURUSDT',
  'BUSDUSDT',
  'USD1USDT',
  'USDEUSDT',
  'RLUSDUSDT',
  'UUSDT',
  'BFUSDUSDT',
  'XUSDUSDT',
  'EURIUSDT',
  'AEURUSDT',
  'EURCUSDT',
  'USDDUSDT',
  'PYUSDUSDT',
  'GUSDUSDT',
  'USDJUSDT',
  'USTCUSDT',
]);

export function isStablecoinPair(
  symbol: string,
  price: number,
  high24h: number,
  low24h: number
): boolean {
  if (EXCLUDED_STABLES.has(symbol.toUpperCase())) return true;
  if (!Number.isFinite(price) || price <= 0) return false;
  const range24h = low24h > 0 ? (high24h - low24h) / low24h : 0;
  return price >= 0.985 && price <= 1.015 && range24h < 0.008;
}

/**
 * Pure multi-exchange price fusion using median consensus & outlier rejection.
 * Rejects any venue quote deviating beyond `outlierThresholdPct` from the median
 * when 3+ venues exist, or flags divergence when 2 venues disagree significantly.
 */
export function fuseExchangePrices(
  quotes: VenuePriceQuote[],
  outlierThresholdPct = 1.2
): FusedPriceResult {
  const valid = quotes.filter((q) => Number.isFinite(q.price) && q.price > 0);
  const venuePrices: Partial<Record<VenueName, number>> = {};
  for (const q of valid) {
    venuePrices[q.venue] = q.price;
  }

  if (valid.length === 0) {
    return {
      consensusPrice: 0,
      acceptedVenues: [],
      rejectedVenues: [],
      spreadBps: 0,
      hasOutlier: false,
      venuePrices,
    };
  }

  if (valid.length === 1) {
    return {
      consensusPrice: valid[0].price,
      acceptedVenues: [valid[0].venue],
      rejectedVenues: [],
      spreadBps: 0,
      hasOutlier: false,
      venuePrices,
    };
  }

  const sortedPrices = [...valid].sort((a, b) => a.price - b.price);
  const midIdx = Math.floor(sortedPrices.length / 2);
  const median =
    sortedPrices.length % 2 === 1
      ? sortedPrices[midIdx].price
      : (sortedPrices[midIdx - 1].price + sortedPrices[midIdx].price) / 2;

  const accepted: VenuePriceQuote[] = [];
  const rejected: VenueName[] = [];

  for (const q of valid) {
    const devPct = (Math.abs(q.price - median) / Math.max(1e-12, median)) * 100;
    if (valid.length >= 3 && devPct > outlierThresholdPct) {
      rejected.push(q.venue);
    } else {
      accepted.push(q);
    }
  }

  const finalPool = accepted.length > 0 ? accepted : valid;
  const acceptedSorted = [...finalPool].sort((a, b) => a.price - b.price);
  const consensusPrice =
    acceptedSorted.length % 2 === 1
      ? acceptedSorted[Math.floor(acceptedSorted.length / 2)].price
      : (acceptedSorted[acceptedSorted.length / 2 - 1].price +
          acceptedSorted[acceptedSorted.length / 2].price) /
        2;

  const minAll = sortedPrices[0].price;
  const maxAll = sortedPrices[sortedPrices.length - 1].price;
  const spreadAllPct = ((maxAll - minAll) / Math.max(1e-12, median)) * 100;

  const minAcc = acceptedSorted[0].price;
  const maxAcc = acceptedSorted[acceptedSorted.length - 1].price;
  const spreadBps = Number(
    (((maxAcc - minAcc) / Math.max(1e-12, consensusPrice)) * 10_000).toFixed(2)
  );

  return {
    consensusPrice,
    acceptedVenues: finalPool.map((q) => q.venue),
    rejectedVenues: rejected,
    spreadBps,
    hasOutlier: rejected.length > 0 || (valid.length === 2 && spreadAllPct > outlierThresholdPct),
    venuePrices,
  };
}

function stripCdata(val: string): string {
  return val.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1').trim();
}

function decodeXmlEntities(val: string): string {
  return val
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#8217;|&#x2019;/g, '’')
    .replace(/&#8216;|&#x2018;/g, '‘')
    .replace(/&#8220;|&#x201C;/g, '“')
    .replace(/&#8221;|&#x201D;/g, '”')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function parseRssItems(xml: string, sourceName: string, limit = 12): NewsItem[] {
  const items: NewsItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link>([\s\S]*?)<\/link>/i.exec(block);
    const pubMatch = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(block);

    const rawTitle = decodeXmlEntities(stripCdata(titleMatch?.[1] || ''));
    const rawUrl = stripCdata(linkMatch?.[1] || '');
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
    const pubDateStr = stripCdata(pubMatch?.[1] || '');
    if (!rawTitle || !url) continue;

    const parsedMs = pubDateStr ? Date.parse(pubDateStr) : Date.now();
    const pubMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
    const ageMinutes = Math.max(1, Math.round((Date.now() - pubMs) / 60000));
    const lower = rawTitle.toLowerCase();

    let impact: NewsItem['impact'] = 'CHƯA RÕ';
    if (/\b(etf|inflow|surge|rally|approve|adoption|record|bull|partnership|upgrade|gain|soar)\b/.test(lower)) {
      impact = 'TÍCH CỰC';
    } else if (/\b(hack|exploit|sec|lawsuit|ban|crash|bankrupt|sell-off|outflow|warning|liquidation|drop|plunge)\b/.test(lower)) {
      impact = 'TIÊU CỰC';
    }

    const relevance: NewsItem['relevance'] =
      /\b(bitcoin|btc|ethereum|eth|fed|sec|etf|binance|rate|cpi|solana|sol)\b/.test(lower)
        ? 'CAO'
        : 'TRUNG BÌNH';

    items.push({
      id: `NEWS-${sourceName.replace(/\s+/g, '').slice(0, 4)}-${items.length + 1}-${pubMs}`,
      title: rawTitle,
      source: sourceName,
      url,
      publishedAt: new Date(pubMs).toISOString(),
      ageMinutes,
      impact,
      horizon: /\b(fed|sec|regulation|etf|cpi|halving|policy)\b/.test(lower) ? 'DÀI HẠN' : 'NGẮN HẠN',
      relevance,
      category: /\b(sec|cftc|lawsuit|regulation|bill|senate)\b/.test(lower)
        ? 'Pháp lý'
        : /fed|cpi|macro|rate|inflation|treasury/.test(lower)
        ? 'Vĩ mô'
        : /hack|exploit|security|breach|scam/.test(lower)
        ? 'Bảo mật'
        : 'Thị trường',
    });
  }

  return items;
}

function tokenizeTitle(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(words);
}

/**
 * Merges multi-source RSS news items, sorts newest first, and removes near-duplicate headlines.
 */
export function deduplicateNews(items: NewsItem[], maxItems = 20): NewsItem[] {
  const sorted = [...items].sort((a, b) => a.ageMinutes - b.ageMinutes);
  const kept: NewsItem[] = [];
  const tokenSets: Set<string>[] = [];

  for (const item of sorted) {
    const tokens = tokenizeTitle(item.title);
    let isDup = false;
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].url === item.url) {
        isDup = true;
        break;
      }
      const prev = tokenSets[i];
      if (tokens.size > 0 && prev.size > 0) {
        let overlap = 0;
        for (const w of tokens) {
          if (prev.has(w)) overlap++;
        }
        const union = tokens.size + prev.size - overlap;
        if (union > 0 && overlap / union >= 0.6) {
          isDup = true;
          break;
        }
      }
    }
    if (!isDup) {
      kept.push(item);
      tokenSets.push(tokens);
      if (kept.length >= maxItems) break;
    }
  }

  return kept;
}
