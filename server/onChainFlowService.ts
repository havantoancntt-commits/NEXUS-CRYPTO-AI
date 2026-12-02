import {
  buildOnChainFlowSummary,
  classifyWhaleTxPattern,
} from '../src/engine/onChainFlow';
import {
  ExchangeTakerFlowPoint,
  OnChainFlowSummary,
  OnChainNetworkPulse,
  OnChainWhaleTransfer,
  StablecoinSupplyMetric,
} from '../src/engine/types';
import { fetchAllTickers } from './marketService';

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 5000
): Promise<{ data: T; latencyMs: number }> {
  const start = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  const data = (await res.json()) as T;
  return { data, latencyMs: Date.now() - start };
}

interface CachedOnChainFlow {
  data: OnChainFlowSummary;
  expiresAt: number;
}

let onChainCache: CachedOnChainFlow | null = null;

interface MempoolBlockRaw {
  id: string;
  height: number;
  timestamp: number;
  tx_count: number;
  extras?: {
    pool?: { name?: string };
  };
}

interface MempoolTxRaw {
  txid: string;
  fee?: number;
  vin?: Array<{ is_coinbase?: boolean }>;
  vout?: Array<{ value?: number }>;
}

interface MempoolStatsRaw {
  count?: number;
  vsize?: number;
}

interface MempoolFeesRaw {
  fastestFee?: number;
}

interface BlockchainStatsRaw {
  hash_rate?: number;
  n_tx?: number;
  estimated_btc_sent?: number;
  market_price_usd?: number;
}

interface BlockchainUnconfirmedRaw {
  txs?: Array<{
    hash: string;
    time: number;
    vin_sz?: number;
    vout_sz?: number;
    fee?: number;
    out?: Array<{ value?: number }>;
  }>;
}

interface DefiLlamaStablecoinAsset {
  symbol?: string;
  circulating?: { peggedUSD?: number };
  circulatingPrevDay?: { peggedUSD?: number };
  circulatingPrevWeek?: { peggedUSD?: number };
}

interface DefiLlamaStablecoinsRaw {
  peggedAssets?: DefiLlamaStablecoinAsset[];
}

interface BinanceTakerRatioRaw {
  buySellRatio: string;
  sellVol: string;
  buyVol: string;
  timestamp: number;
}

function formatHourVi(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:00`;
}

export async function fetchLiveOnChainFlow(
  forceRefresh = false
): Promise<OnChainFlowSummary> {
  const now = Date.now();
  if (!forceRefresh && onChainCache && onChainCache.expiresAt > now) {
    return onChainCache.data;
  }

  const [
    tickersRes,
    blocksRes,
    mempoolRes,
    feesRes,
    bcStatsRes,
    unconfirmedRes,
    stablesRes,
    btcTakerRes,
    ethTakerRes,
  ] = await Promise.allSettled([
    fetchAllTickers(),
    fetchJsonWithTimeout<MempoolBlockRaw[]>('https://mempool.space/api/v1/blocks', 4500),
    fetchJsonWithTimeout<MempoolStatsRaw>('https://mempool.space/api/mempool', 4000),
    fetchJsonWithTimeout<MempoolFeesRaw>('https://mempool.space/api/v1/fees/recommended', 4000),
    fetchJsonWithTimeout<BlockchainStatsRaw>('https://api.blockchain.info/stats', 4500),
    fetchJsonWithTimeout<BlockchainUnconfirmedRaw>(
      'https://blockchain.info/unconfirmed-transactions?format=json',
      4500
    ),
    fetchJsonWithTimeout<DefiLlamaStablecoinsRaw>(
      'https://stablecoins.llama.fi/stablecoins?includePrices=false',
      6500
    ),
    fetchJsonWithTimeout<BinanceTakerRatioRaw[]>(
      'https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=BTCUSDT&period=1h&limit=24',
      4500
    ),
    fetchJsonWithTimeout<BinanceTakerRatioRaw[]>(
      'https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=ETHUSDT&period=1h&limit=24',
      4500
    ),
  ]);

  let btcPriceUsd = 0;
  let ethPriceUsd = 0;
  if (tickersRes.status === 'fulfilled') {
    const btc = tickersRes.value.tickers.find((t) => t.symbol === 'BTCUSDT');
    const eth = tickersRes.value.tickers.find((t) => t.symbol === 'ETHUSDT');
    if (btc && btc.price > 0) btcPriceUsd = btc.price;
    if (eth && eth.price > 0) ethPriceUsd = eth.price;
  }
  if (btcPriceUsd <= 0 && bcStatsRes.status === 'fulfilled' && (bcStatsRes.value.data.market_price_usd ?? 0) > 0) {
    btcPriceUsd = Number(bcStatsRes.value.data.market_price_usd);
  }

  // 1. Parse tip block & fetch first 4 pages (100 txs) for confirmed BTC Whale Transfers
  const tipBlock =
    blocksRes.status === 'fulfilled' && Array.isArray(blocksRes.value.data)
      ? blocksRes.value.data[0] ?? null
      : null;

  const whaleCandidates: OnChainWhaleTransfer[] = [];
  const seenHashes = new Set<string>();

  if (tipBlock?.id) {
    const txPages = await Promise.allSettled([
      fetchJsonWithTimeout<MempoolTxRaw[]>(
        `https://mempool.space/api/block/${tipBlock.id}/txs/0`,
        4500
      ),
      fetchJsonWithTimeout<MempoolTxRaw[]>(
        `https://mempool.space/api/block/${tipBlock.id}/txs/25`,
        4500
      ),
      fetchJsonWithTimeout<MempoolTxRaw[]>(
        `https://mempool.space/api/block/${tipBlock.id}/txs/50`,
        4500
      ),
      fetchJsonWithTimeout<MempoolTxRaw[]>(
        `https://mempool.space/api/block/${tipBlock.id}/txs/75`,
        4500
      ),
    ]);

    for (const page of txPages) {
      if (page.status !== 'fulfilled' || !Array.isArray(page.value.data)) continue;
      for (const tx of page.value.data) {
        if (!tx?.txid || seenHashes.has(tx.txid)) continue;
        if (tx.vin?.[0]?.is_coinbase) continue;
        const totalSat = (tx.vout ?? []).reduce((s, o) => s + (o.value ?? 0), 0);
        const btcAmount = totalSat / 1e8;
        if (btcAmount < 0.25) continue;
        seenHashes.add(tx.txid);
        const vinCount = tx.vin?.length ?? 1;
        const voutCount = tx.vout?.length ?? 1;
        whaleCandidates.push({
          txid: tx.txid,
          shortHash: `${tx.txid.slice(0, 8)}…${tx.txid.slice(-6)}`,
          btcAmount: Number(btcAmount.toFixed(4)),
          usdValue: Math.round(btcAmount * btcPriceUsd),
          vinCount,
          voutCount,
          feeSats: tx.fee ?? 0,
          blockHeight: tipBlock.height,
          timestamp: (tipBlock.timestamp || Math.floor(now / 1000)) * 1000,
          pattern: classifyWhaleTxPattern(vinCount, voutCount),
          explorerUrl: `https://mempool.space/tx/${tx.txid}`,
        });
      }
    }
  }

  // Also merge live mempool unconfirmed whales from blockchain.info
  if (
    unconfirmedRes.status === 'fulfilled' &&
    Array.isArray(unconfirmedRes.value.data.txs)
  ) {
    for (const tx of unconfirmedRes.value.data.txs) {
      if (!tx?.hash || seenHashes.has(tx.hash)) continue;
      const totalSat = (tx.out ?? []).reduce((s, o) => s + (o.value ?? 0), 0);
      const btcAmount = totalSat / 1e8;
      if (btcAmount < 0.5) continue;
      seenHashes.add(tx.hash);
      const vinCount = tx.vin_sz ?? 1;
      const voutCount = tx.vout_sz ?? 1;
      whaleCandidates.push({
        txid: tx.hash,
        shortHash: `${tx.hash.slice(0, 8)}…${tx.hash.slice(-6)}`,
        btcAmount: Number(btcAmount.toFixed(4)),
        usdValue: Math.round(btcAmount * btcPriceUsd),
        vinCount,
        voutCount,
        feeSats: tx.fee ?? 0,
        blockHeight: null,
        timestamp: (tx.time || Math.floor(now / 1000)) * 1000,
        pattern: classifyWhaleTxPattern(vinCount, voutCount),
        explorerUrl: `https://mempool.space/tx/${tx.hash}`,
      });
    }
  }

  // 2. Parse DefiLlama Stablecoin Supply Flows
  let stablecoinTotalUsd = 0;
  let stablecoinNet24hUsd = 0;
  let stablecoinNet7dUsd = 0;
  const stablecoins: StablecoinSupplyMetric[] = [];
  const trackedSymbols = new Set(['USDT', 'USDC', 'USDe', 'DAI', 'FDUSD']);

  if (
    stablesRes.status === 'fulfilled' &&
    Array.isArray(stablesRes.value.data.peggedAssets)
  ) {
    for (const asset of stablesRes.value.data.peggedAssets) {
      const circ = asset.circulating?.peggedUSD ?? 0;
      const prevDay = asset.circulatingPrevDay?.peggedUSD ?? circ;
      const prevWeek = asset.circulatingPrevWeek?.peggedUSD ?? circ;
      if (!Number.isFinite(circ) || circ <= 0) continue;

      stablecoinTotalUsd += circ;
      const delta24h = circ - prevDay;
      const delta7d = circ - prevWeek;
      stablecoinNet24hUsd += delta24h;
      stablecoinNet7dUsd += delta7d;

      if (asset.symbol && trackedSymbols.has(asset.symbol)) {
        stablecoins.push({
          symbol: asset.symbol,
          circulatingUsd: circ,
          change24hUsd: delta24h,
          change7dUsd: delta7d,
        });
      }
    }
  }
  stablecoins.sort((a, b) => b.circulatingUsd - a.circulatingUsd);

  // 3. Parse 24h Hourly Exchange Taker Buy/Sell Flows (BTC + ETH)
  const btcList =
    btcTakerRes.status === 'fulfilled' && Array.isArray(btcTakerRes.value.data)
      ? btcTakerRes.value.data
      : [];
  const ethList =
    ethTakerRes.status === 'fulfilled' && Array.isArray(ethTakerRes.value.data)
      ? ethTakerRes.value.data
      : [];

  const ethByTs = new Map<number, BinanceTakerRatioRaw>();
  for (const row of ethList) {
    ethByTs.set(Number(row.timestamp), row);
  }

  const hourlyFlowSeries: ExchangeTakerFlowPoint[] = btcList
    .slice(-24)
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((btcRow) => {
      const ts = Number(btcRow.timestamp);
      const ethRow = ethByTs.get(ts);
      const btcBuyUsd = btcPriceUsd > 0 ? (Number(btcRow.buyVol) || 0) * btcPriceUsd : 0;
      const btcSellUsd = btcPriceUsd > 0 ? (Number(btcRow.sellVol) || 0) * btcPriceUsd : 0;
      const ethBuyUsd = ethPriceUsd > 0 ? (Number(ethRow?.buyVol) || 0) * ethPriceUsd : 0;
      const ethSellUsd = ethPriceUsd > 0 ? (Number(ethRow?.sellVol) || 0) * ethPriceUsd : 0;

      const buyUsd = Math.round(btcBuyUsd + ethBuyUsd);
      const sellUsd = Math.round(btcSellUsd + ethSellUsd);
      const netFlowUsd = buyUsd - sellUsd;
      const ratio = sellUsd > 0 ? Number((buyUsd / sellUsd).toFixed(2)) : 1;

      return {
        timestamp: ts,
        timeLabel: formatHourVi(ts),
        buyUsd,
        sellUsd,
        netFlowUsd,
        buySellRatio: ratio,
      };
    });

  // 4. Network Pulse
  const bcStats = bcStatsRes.status === 'fulfilled' ? bcStatsRes.value.data : null;
  const mempoolStats = mempoolRes.status === 'fulfilled' ? mempoolRes.value.data : null;
  const feesStats = feesRes.status === 'fulfilled' ? feesRes.value.data : null;

  const networkPulse: OnChainNetworkPulse = {
    latestBlockHeight: tipBlock?.height ?? null,
    latestBlockTxCount: tipBlock?.tx_count ?? null,
    latestBlockPool: tipBlock?.extras?.pool?.name ?? null,
    mempoolTxCount: mempoolStats?.count ?? null,
    mempoolVsizeMb: mempoolStats?.vsize
      ? Number((mempoolStats.vsize / 1_000_000).toFixed(1))
      : null,
    fastestFeeSat: feesStats?.fastestFee ?? null,
    hashrateEh: bcStats?.hash_rate
      ? Number((bcStats.hash_rate / 1e9).toFixed(1))
      : null,
    onChainTx24h: bcStats?.n_tx ?? null,
    estimatedBtcSent24h: bcStats?.estimated_btc_sent
      ? Math.round(bcStats.estimated_btc_sent / 1e8)
      : null,
  };

  const activeSources: string[] = [];
  if (tipBlock || mempoolStats) activeSources.push('Mempool.space');
  if (bcStats) activeSources.push('Blockchain.info');
  if (stablecoins.length > 0) activeSources.push('DefiLlama');
  if (hourlyFlowSeries.length > 0) activeSources.push('Binance Flow');

  const summary = buildOnChainFlowSummary({
    btcPriceUsd,
    hourlyFlowSeries,
    stablecoins,
    stablecoinTotalUsd,
    stablecoinNet24hUsd,
    stablecoinNet7dUsd,
    whaleTransfers: whaleCandidates,
    networkPulse,
    source:
      activeSources.length > 0
        ? activeSources.join(' · ')
        : 'Đang đồng bộ On-chain',
  });

  onChainCache = { data: summary, expiresAt: now + 45_000 };
  return summary;
}
