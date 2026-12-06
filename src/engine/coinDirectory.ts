import { ScannerRow } from './types';

export type CoinSector =
  | 'MAJOR'
  | 'LAYER1'
  | 'LAYER2'
  | 'DEFI'
  | 'AI'
  | 'MEME'
  | 'RWA'
  | 'GAMING'
  | 'INFRA';

export interface CoinCatalogMetadata {
  baseAsset: string;
  symbol: string;
  name: string;
  sector: CoinSector;
  aliases: string[];
  popularityRank: number;
}

export interface CoinDirectoryItem {
  symbol: string;
  baseAsset: string;
  name: string;
  sector: CoinSector | 'MARKET';
  aliases: string[];
  popularityRank: number;
  marketCapRank?: number;
  marketCapUsd?: number;
  price?: number;
  priceChange24hPct?: number;
  volume24hQuote?: number;
  consensusSources?: number;
  isJunk?: boolean;
  qualityScore?: number;
  hasLiveFeed: boolean;
}

const RAW_POPULAR_CATALOG_LIST: Array<{
  base: string;
  name: string;
  sector: CoinSector;
  aliases?: string[];
}> = [
  // Top Market Cap & Major Layer 1
  { base: 'BTC', name: 'Bitcoin', sector: 'MAJOR', aliases: ['xbt', 'satoshi', 'vua coin'] },
  { base: 'ETH', name: 'Ethereum', sector: 'MAJOR', aliases: ['ether', 'vitalik'] },
  { base: 'SOL', name: 'Solana', sector: 'MAJOR', aliases: ['sol'] },
  { base: 'BNB', name: 'BNB Chain', sector: 'MAJOR', aliases: ['binance coin', 'bsc'] },
  { base: 'XRP', name: 'Ripple XRP', sector: 'MAJOR', aliases: ['ripple'] },
  { base: 'DOGE', name: 'Dogecoin', sector: 'MEME', aliases: ['doge', 'shiba meme'] },
  { base: 'ADA', name: 'Cardano', sector: 'LAYER1', aliases: ['cardano'] },
  { base: 'TRX', name: 'TRON', sector: 'LAYER1', aliases: ['tron', 'justin sun'] },
  { base: 'AVAX', name: 'Avalanche', sector: 'LAYER1', aliases: ['avalanche'] },
  { base: 'TON', name: 'Toncoin', sector: 'LAYER1', aliases: ['telegram', 'the open network'] },
  { base: 'SUI', name: 'Sui Network', sector: 'LAYER1', aliases: ['sui'] },
  { base: 'SHIB', name: 'Shiba Inu', sector: 'MEME', aliases: ['1000shib', 'shib'] },
  { base: 'LINK', name: 'Chainlink', sector: 'DEFI', aliases: ['oracle', 'chainlink'] },
  { base: 'XLM', name: 'Stellar Lumens', sector: 'LAYER1', aliases: ['stellar'] },
  { base: 'DOT', name: 'Polkadot', sector: 'LAYER1', aliases: ['polkadot'] },
  { base: 'HBAR', name: 'Hedera', sector: 'LAYER1', aliases: ['hedera hashgraph'] },
  { base: 'BCH', name: 'Bitcoin Cash', sector: 'LAYER1', aliases: ['bitcoin cash'] },
  { base: 'LTC', name: 'Litecoin', sector: 'LAYER1', aliases: ['litecoin'] },
  { base: 'UNI', name: 'Uniswap', sector: 'DEFI', aliases: ['dex', 'uniswap'] },
  { base: 'PEPE', name: 'Pepe', sector: 'MEME', aliases: ['1000pepe', 'frog'] },
  { base: 'NEAR', name: 'NEAR Protocol', sector: 'LAYER1', aliases: ['near'] },
  { base: 'APT', name: 'Aptos', sector: 'LAYER1', aliases: ['aptos'] },
  { base: 'ICP', name: 'Internet Computer', sector: 'LAYER1', aliases: ['dfinity'] },
  { base: 'ETC', name: 'Ethereum Classic', sector: 'LAYER1', aliases: ['ethereum classic'] },
  { base: 'POL', name: 'Polygon', sector: 'LAYER2', aliases: ['matic', 'polygon'] },
  { base: 'TAO', name: 'Bittensor', sector: 'AI', aliases: ['bittensor', 'ai subnet'] },
  { base: 'AAVE', name: 'Aave', sector: 'DEFI', aliases: ['lending', 'aave'] },
  { base: 'RENDER', name: 'Render Network', sector: 'AI', aliases: ['rndr', 'gpu ai'] },
  { base: 'VET', name: 'VeChain', sector: 'LAYER1', aliases: ['vechain'] },
  { base: 'KAS', name: 'Kaspa', sector: 'LAYER1', aliases: ['kaspa', 'pow'] },
  { base: 'FET', name: 'Artificial Superintelligence', sector: 'AI', aliases: ['agix', 'ocean', 'asi', 'fetch'] },
  { base: 'ONDO', name: 'Ondo Finance', sector: 'RWA', aliases: ['rwa', 'treasury'] },
  { base: 'ARB', name: 'Arbitrum', sector: 'LAYER2', aliases: ['arbitrum', 'l2'] },
  { base: 'FIL', name: 'Filecoin', sector: 'INFRA', aliases: ['storage', 'filecoin'] },
  { base: 'ATOM', name: 'Cosmos', sector: 'LAYER1', aliases: ['ibc', 'cosmos hub'] },
  { base: 'OP', name: 'Optimism', sector: 'LAYER2', aliases: ['optimism', 'superchain'] },
  { base: 'STX', name: 'Stacks', sector: 'LAYER2', aliases: ['bitcoin l2', 'stacks'] },
  { base: 'ALGO', name: 'Algorand', sector: 'LAYER1', aliases: ['algorand'] },
  { base: 'INJ', name: 'Injective', sector: 'DEFI', aliases: ['injective'] },
  { base: 'IMX', name: 'Immutable', sector: 'GAMING', aliases: ['immutable x', 'nft l2'] },
  { base: 'TIA', name: 'Celestia', sector: 'INFRA', aliases: ['modular', 'celestia'] },
  { base: 'SEI', name: 'Sei Network', sector: 'LAYER1', aliases: ['sei'] },
  { base: 'WIF', name: 'dogwifhat', sector: 'MEME', aliases: ['wif', 'solana meme'] },
  { base: 'BONK', name: 'Bonk', sector: 'MEME', aliases: ['1000bonk', 'bonk'] },
  { base: 'FLOKI', name: 'Floki Inu', sector: 'MEME', aliases: ['1000floki', 'floki'] },
  { base: 'ENA', name: 'Ethena', sector: 'DEFI', aliases: ['usde', 'ethena'] },
  { base: 'JUP', name: 'Jupiter', sector: 'DEFI', aliases: ['solana dex', 'jupiter'] },
  { base: 'WLD', name: 'Worldcoin', sector: 'AI', aliases: ['sam altman', 'world'] },
  { base: 'MKR', name: 'MakerDAO', sector: 'DEFI', aliases: ['sky', 'dai', 'maker'] },
  { base: 'GRT', name: 'The Graph', sector: 'INFRA', aliases: ['indexing', 'graph'] },
  { base: 'LDO', name: 'Lido DAO', sector: 'DEFI', aliases: ['liquid staking', 'lido'] },
  { base: 'RUNE', name: 'THORChain', sector: 'DEFI', aliases: ['thorchain'] },
  { base: 'PENDLE', name: 'Pendle Finance', sector: 'DEFI', aliases: ['yield', 'pendle'] },
  { base: 'AR', name: 'Arweave', sector: 'INFRA', aliases: ['permaweb', 'arweave'] },
  { base: 'THETA', name: 'Theta Network', sector: 'INFRA', aliases: ['theta'] },
  { base: 'STRK', name: 'Starknet', sector: 'LAYER2', aliases: ['starknet', 'zk'] },
  { base: 'ZK', name: 'ZKsync', sector: 'LAYER2', aliases: ['zksync', 'zero knowledge'] },
  { base: 'PYTH', name: 'Pyth Network', sector: 'INFRA', aliases: ['oracle', 'pyth'] },
  { base: 'GALA', name: 'Gala Games', sector: 'GAMING', aliases: ['gala'] },
  { base: 'SAND', name: 'The Sandbox', sector: 'GAMING', aliases: ['sandbox', 'metaverse'] },
  { base: 'MANA', name: 'Decentraland', sector: 'GAMING', aliases: ['decentraland', 'metaverse'] },
  { base: 'AXS', name: 'Axie Infinity', sector: 'GAMING', aliases: ['axie', 'gamefi'] },
  { base: 'EGLD', name: 'MultiversX', sector: 'LAYER1', aliases: ['elrond', 'multiversx'] },
  { base: 'FLOW', name: 'Flow', sector: 'LAYER1', aliases: ['flow'] },
  { base: 'CHZ', name: 'Chiliz', sector: 'GAMING', aliases: ['fan token', 'chiliz'] },
  { base: 'CRV', name: 'Curve DAO', sector: 'DEFI', aliases: ['curve'] },
  { base: 'ENS', name: 'Ethereum Name Service', sector: 'INFRA', aliases: ['ens domain'] },
  { base: 'DYDX', name: 'dYdX', sector: 'DEFI', aliases: ['perps', 'dydx'] },
  { base: 'SNX', name: 'Synthetix', sector: 'DEFI', aliases: ['synthetix'] },
  { base: 'COMP', name: 'Compound', sector: 'DEFI', aliases: ['compound'] },
  { base: 'CAKE', name: 'PancakeSwap', sector: 'DEFI', aliases: ['pancakeswap', 'bnb dex'] },
  { base: 'RAY', name: 'Raydium', sector: 'DEFI', aliases: ['raydium', 'solana dex'] },
  { base: 'NOT', name: 'Notcoin', sector: 'MEME', aliases: ['telegram meme', 'notcoin'] },
  { base: 'TRUMP', name: 'OFFICIAL TRUMP', sector: 'MEME', aliases: ['trump'] },
  { base: 'PENGU', name: 'Pudgy Penguins', sector: 'MEME', aliases: ['pudgy', 'pengu'] },
  { base: 'HYPE', name: 'Hyperliquid', sector: 'DEFI', aliases: ['hyperliquid'] },
  { base: 'VIRTUAL', name: 'Virtuals Protocol', sector: 'AI', aliases: ['ai agents', 'virtuals'] },
  { base: 'OM', name: 'MANTRA', sector: 'RWA', aliases: ['mantra', 'rwa'] },
  { base: 'PAXG', name: 'PAX Gold', sector: 'RWA', aliases: ['gold', 'vang', 'xaut'] },
  { base: 'S', name: 'Sonic', sector: 'LAYER1', aliases: ['ftm', 'fantom', 'sonic'] },
  { base: 'FTM', name: 'Fantom', sector: 'LAYER1', aliases: ['fantom', 'sonic'] },
  { base: 'XMR', name: 'Monero', sector: 'LAYER1', aliases: ['privacy', 'monero'] },
  { base: 'ZEC', name: 'Zcash', sector: 'LAYER1', aliases: ['privacy', 'zcash'] },
  { base: 'JASMY', name: 'JasmyCoin', sector: 'AI', aliases: ['iot', 'jasmy'] },
  { base: 'AKT', name: 'Akash Network', sector: 'AI', aliases: ['decloud', 'akash'] },
  { base: 'IO', name: 'io.net', sector: 'AI', aliases: ['gpu compute'] },
  { base: 'EIGEN', name: 'EigenLayer', sector: 'DEFI', aliases: ['restaking', 'eigen'] },
  { base: 'ETHFI', name: 'ether.fi', sector: 'DEFI', aliases: ['restaking', 'etherfi'] },
  { base: 'JTO', name: 'Jito', sector: 'DEFI', aliases: ['mev solana', 'jito'] },
  { base: 'W', name: 'Wormhole', sector: 'INFRA', aliases: ['bridge', 'wormhole'] },
  { base: 'MNT', name: 'Mantle', sector: 'LAYER2', aliases: ['mantle'] },
  { base: 'BERA', name: 'Berachain', sector: 'LAYER1', aliases: ['berachain'] },
  { base: 'MOVE', name: 'Movement', sector: 'LAYER2', aliases: ['movement'] },
  { base: 'KAITO', name: 'Kaito AI', sector: 'AI', aliases: ['kaito'] },
  { base: 'GRASS', name: 'Grass', sector: 'AI', aliases: ['depin ai', 'grass'] },
  { base: 'BOME', name: 'BOOK OF MEME', sector: 'MEME', aliases: ['bome'] },
  { base: 'POPCAT', name: 'Popcat', sector: 'MEME', aliases: ['popcat'] },
  { base: 'BRETT', name: 'Brett', sector: 'MEME', aliases: ['base meme', 'brett'] },
  { base: 'TURBO', name: 'Turbo', sector: 'MEME', aliases: ['ai meme', 'turbo'] },
  { base: 'NEIRO', name: 'Neiro', sector: 'MEME', aliases: ['neiro'] },
  { base: 'PNUT', name: 'Peanut the Squirrel', sector: 'MEME', aliases: ['pnut'] },
  { base: 'RON', name: 'Ronin', sector: 'GAMING', aliases: ['ronin', 'pixels'] },
  { base: 'PIXEL', name: 'Pixels', sector: 'GAMING', aliases: ['pixels'] },
  { base: 'BEAM', name: 'Beam', sector: 'GAMING', aliases: ['beam'] },
  { base: 'XTZ', name: 'Tezos', sector: 'LAYER1', aliases: ['tezos'] },
  { base: 'KAVA', name: 'Kava', sector: 'LAYER1', aliases: ['kava'] },
  { base: 'EOS', name: 'EOS Network', sector: 'LAYER1', aliases: ['eos'] },
  { base: 'IOTA', name: 'IOTA', sector: 'INFRA', aliases: ['iota'] },
  { base: '1INCH', name: '1inch Network', sector: 'DEFI', aliases: ['aggregator', '1inch'] },
  { base: 'SUSHI', name: 'SushiSwap', sector: 'DEFI', aliases: ['sushiswap'] },
  { base: 'GMX', name: 'GMX', sector: 'DEFI', aliases: ['arbitrum perps'] },
];

const RAW_POPULAR_CATALOG = RAW_POPULAR_CATALOG_LIST.filter(
  (row, idx, arr) => arr.findIndex((r) => r.base === row.base) === idx
);

export const POPULAR_COIN_METADATA: CoinCatalogMetadata[] = RAW_POPULAR_CATALOG.map((item, idx) => ({
  baseAsset: item.base,
  symbol: `${item.base}USDT`,
  name: item.name,
  sector: item.sector,
  aliases: item.aliases ?? [],
  popularityRank: idx + 1,
}));

export const POPULAR_COIN_BY_BASE = new Map<string, CoinCatalogMetadata>(
  POPULAR_COIN_METADATA.map((item) => [item.baseAsset, item])
);

export const POPULAR_COIN_SYMBOLS: string[] = POPULAR_COIN_METADATA.map((c) => c.symbol);

export function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function normalizeCoinQuery(raw: string): {
  cleaned: string;
  baseGuess: string;
  tokens: string[];
} {
  const cleaned = normalizeSearchText(raw);
  const compact = cleaned.replace(/[\s/_\-]+/g, '');
  const baseGuess = compact.endsWith('usdt') && compact.length > 4 ? compact.slice(0, -4) : compact;
  const tokens = cleaned.split(/[\s/_\-]+/).filter(Boolean);
  return { cleaned, baseGuess, tokens };
}

export function stripMultiplierPrefix(baseAsset: string): string {
  return baseAsset.toUpperCase().replace(/^(10000|1000|1M)/, '');
}

/**
 * Bounded Damerau-Levenshtein distance for typo-tolerant symbol/name search.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (Math.abs(la - lb) > 3) return Math.abs(la - lb);

  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[la][lb];
}

export function buildCoinDirectoryFromSources(params: {
  scannerRows?: ScannerRow[];
  liveCoins?: CoinDirectoryItem[];
  priceMap?: Record<string, number>;
  includeUnlistedPopular?: boolean;
}): CoinDirectoryItem[] {
  const map = new Map<string, CoinDirectoryItem>();

  const upsert = (incoming: CoinDirectoryItem) => {
    const sym = incoming.symbol.toUpperCase();
    const prev = map.get(sym);
    if (!prev) {
      map.set(sym, incoming);
      return;
    }
    map.set(sym, {
      ...prev,
      ...incoming,
      name:
        incoming.name && incoming.name !== incoming.baseAsset
          ? incoming.name
          : prev.name,
      sector: incoming.sector !== 'MARKET' ? incoming.sector : prev.sector,
      aliases: Array.from(new Set([...prev.aliases, ...incoming.aliases])),
      popularityRank: Math.min(prev.popularityRank, incoming.popularityRank),
      marketCapRank: incoming.marketCapRank ?? prev.marketCapRank,
      marketCapUsd: incoming.marketCapUsd ?? prev.marketCapUsd,
      price: incoming.price && incoming.price > 0 ? incoming.price : prev.price,
      priceChange24hPct:
        typeof incoming.priceChange24hPct === 'number'
          ? incoming.priceChange24hPct
          : prev.priceChange24hPct,
      volume24hQuote: incoming.volume24hQuote ?? prev.volume24hQuote,
      consensusSources: incoming.consensusSources ?? prev.consensusSources,
      isJunk: incoming.isJunk ?? prev.isJunk,
      qualityScore: incoming.qualityScore ?? prev.qualityScore,
      hasLiveFeed: prev.hasLiveFeed || incoming.hasLiveFeed,
    });
  };

  if (params.includeUnlistedPopular !== false) {
    for (const meta of POPULAR_COIN_METADATA) {
      upsert({
        symbol: meta.symbol,
        baseAsset: meta.baseAsset,
        name: meta.name,
        sector: meta.sector,
        aliases: meta.aliases,
        popularityRank: meta.popularityRank,
        hasLiveFeed: false,
      });
    }
  }

  for (const c of params.liveCoins ?? []) {
    const base = c.baseAsset.toUpperCase();
    const meta = POPULAR_COIN_BY_BASE.get(base) ?? POPULAR_COIN_BY_BASE.get(stripMultiplierPrefix(base));
    upsert({
      ...c,
      name: meta?.name ?? c.name ?? base,
      sector: meta?.sector ?? c.sector ?? 'MARKET',
      aliases: Array.from(new Set([...(meta?.aliases ?? []), ...(c.aliases ?? [])])),
      popularityRank: meta?.popularityRank ?? c.popularityRank ?? 9999,
      hasLiveFeed: Boolean(c.hasLiveFeed || (c.price && c.price > 0)),
    });
  }

  for (const row of params.scannerRows ?? []) {
    const base = row.ticker.baseAsset.toUpperCase();
    const meta = POPULAR_COIN_BY_BASE.get(base) ?? POPULAR_COIN_BY_BASE.get(stripMultiplierPrefix(base));
    const liveP = params.priceMap?.[row.ticker.symbol];
    upsert({
      symbol: row.ticker.symbol,
      baseAsset: base,
      name: meta?.name ?? base,
      sector: meta?.sector ?? 'MARKET',
      aliases: meta?.aliases ?? [],
      popularityRank: meta?.popularityRank ?? 9999,
      marketCapRank: row.marketCapRank,
      marketCapUsd: row.marketCapUsd,
      price: typeof liveP === 'number' && liveP > 0 ? liveP : row.ticker.price,
      priceChange24hPct: row.ticker.priceChange24hPct,
      volume24hQuote: row.ticker.volume24hQuote,
      consensusSources: row.ticker.consensusSources,
      isJunk: row.coinQuality?.isJunk,
      qualityScore: row.coinQuality?.score,
      hasLiveFeed: (typeof liveP === 'number' && liveP > 0) || row.ticker.price > 0,
    });
  }

  // Apply live WS prices cleanly onto all entries
  if (params.priceMap) {
    for (const [sym, item] of map.entries()) {
      const wsPrice = params.priceMap[sym];
      if (typeof wsPrice === 'number' && Number.isFinite(wsPrice) && wsPrice > 0) {
        map.set(sym, { ...item, price: wsPrice, hasLiveFeed: true });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => compareDirectoryItemsDefault(a, b));
}

function compareDirectoryItemsDefault(a: CoinDirectoryItem, b: CoinDirectoryItem): number {
  const aJunk = a.isJunk ? 1 : 0;
  const bJunk = b.isJunk ? 1 : 0;
  if (aJunk !== bJunk) return aJunk - bJunk;

  const aLive = a.hasLiveFeed ? 1 : 0;
  const bLive = b.hasLiveFeed ? 1 : 0;
  if (aLive !== bLive) return bLive - aLive;

  const aRank = a.marketCapRank ?? a.popularityRank;
  const bRank = b.marketCapRank ?? b.popularityRank;
  if (aRank !== bRank) return aRank - bRank;

  return (b.volume24hQuote ?? 0) - (a.volume24hQuote ?? 0);
}

const SECTOR_SYNONYMS: Record<CoinSector, string[]> = {
  MAJOR: ['major', 'bluechip', 'top', 'lon'],
  LAYER1: ['layer1', 'layer 1', 'l1', 'blockchain'],
  LAYER2: ['layer2', 'layer 2', 'l2', 'rollup', 'zk'],
  DEFI: ['defi', 'dex', 'lending', 'staking', 'tai chinh'],
  AI: ['ai', 'depin', 'tri tue nhan tao', 'gpu'],
  MEME: ['meme', 'memecoin', 'cho', 'ech'],
  RWA: ['rwa', 'real world', 'vang', 'gold', 'tai san thuc'],
  GAMING: ['gaming', 'gamefi', 'metaverse', 'nft'],
  INFRA: ['infra', 'ha tang', 'oracle', 'storage'],
};

export function scoreCoinMatch(item: CoinDirectoryItem, rawQuery: string): number {
  const { cleaned, baseGuess } = normalizeCoinQuery(rawQuery);
  if (!cleaned) return 1;

  const baseLower = item.baseAsset.toLowerCase();
  const strippedBaseLower = stripMultiplierPrefix(item.baseAsset).toLowerCase();
  const symLower = item.symbol.toLowerCase();
  const nameLower = normalizeSearchText(item.name);
  const aliasesLower = item.aliases.map((a) => normalizeSearchText(a));

  let matchScore = 0;

  if (
    baseLower === baseGuess ||
    strippedBaseLower === baseGuess ||
    symLower === cleaned.replace(/[\s/_\-]+/g, '') ||
    aliasesLower.includes(baseGuess)
  ) {
    matchScore = 1000;
  } else if (nameLower === cleaned) {
    matchScore = 920;
  } else if (
    baseLower.startsWith(baseGuess) ||
    strippedBaseLower.startsWith(baseGuess) ||
    aliasesLower.some((a) => a.startsWith(baseGuess))
  ) {
    matchScore = 760;
  } else if (nameLower.startsWith(cleaned)) {
    matchScore = 620;
  } else if (
    symLower.includes(baseGuess) ||
    nameLower.includes(cleaned) ||
    aliasesLower.some((a) => a.includes(cleaned) || a.includes(baseGuess))
  ) {
    matchScore = 440;
  } else if (
    item.sector !== 'MARKET' &&
    SECTOR_SYNONYMS[item.sector]?.some((kw) => kw === cleaned || (cleaned.length >= 2 && kw.includes(cleaned)))
  ) {
    matchScore = 360;
  } else if (baseGuess.length >= 4) {
    // Typo-tolerant fuzzy match against symbol and primary name words
    const nameWords = nameLower.split(/\s+/);
    const maxAllowedDist = baseGuess.length >= 6 ? 2 : 1;
    let bestDist = 99;
    bestDist = Math.min(bestDist, damerauLevenshtein(baseGuess, baseLower));
    bestDist = Math.min(bestDist, damerauLevenshtein(baseGuess, nameLower));
    for (const w of nameWords) {
      if (w.length >= 3) bestDist = Math.min(bestDist, damerauLevenshtein(baseGuess, w));
    }
    if (bestDist <= maxAllowedDist) {
      matchScore = 300 - bestDist * 45;
    }
  }

  if (matchScore === 0) return 0;

  // Popularity, market-cap rank & real liquidity tie-breaker (never overrides exact match)
  const capRank = item.marketCapRank ?? item.popularityRank;
  const popularityBonus = capRank <= 300 ? Math.max(0, 90 - capRank * 0.25) : 0;
  const liquidityBonus =
    item.volume24hQuote && item.volume24hQuote > 0
      ? Math.min(35, Math.max(0, Math.log10(item.volume24hQuote) * 3 - 15))
      : 0;
  const liveBonus = item.hasLiveFeed ? 25 : 0;
  const junkPenalty = item.isJunk ? -140 : 0;

  return matchScore + popularityBonus + liquidityBonus + liveBonus + junkPenalty;
}

export function searchCoinDirectory(
  items: CoinDirectoryItem[],
  rawQuery: string,
  options?: {
    sector?: CoinSector | 'ALL';
    limit?: number;
    includeJunk?: boolean;
  }
): CoinDirectoryItem[] {
  const q = rawQuery.trim();
  const limit = Math.max(1, Math.min(500, options?.limit ?? 80));
  const sectorFilter = options?.sector ?? 'ALL';
  const includeJunk = options?.includeJunk ?? q.length >= 2;

  const filteredBySector = items.filter((item) => {
    if (sectorFilter !== 'ALL' && item.sector !== sectorFilter) return false;
    if (!includeJunk && item.isJunk) return false;
    return true;
  });

  if (!q) {
    return [...filteredBySector].sort(compareDirectoryItemsDefault).slice(0, limit);
  }

  const scored: Array<{ item: CoinDirectoryItem; score: number }> = [];
  for (const item of filteredBySector) {
    const score = scoreCoinMatch(item, q);
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareDirectoryItemsDefault(a.item, b.item);
  });

  return scored.slice(0, limit).map((s) => s.item);
}
