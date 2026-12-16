import {
  ExchangeTakerFlowPoint,
  GlobalMarketOverview,
  MarketTicker,
  OnChainFlowRegime,
  OnChainFlowSummary,
  OnChainNetworkPulse,
  OnChainWhalePattern,
  OnChainWhaleTransfer,
  StablecoinSupplyMetric,
} from './types';

export function classifyWhaleTxPattern(
  vinCount: number,
  voutCount: number
): OnChainWhalePattern {
  if (vinCount >= 4 && voutCount <= 2) {
    return 'GOM VÍ LẠNH (CONSOLIDATION)';
  }
  if (voutCount >= 6) {
    return 'PHÂN PHỐI / RÚT HÀNG LOẠT';
  }
  return 'CHUYỂN KHOẢN CÁ VOI';
}

export function classifyOnChainFlowRegime(
  exchangeFlowRatio: number,
  stablecoinNet24hUsd: number
): OnChainFlowRegime {
  const score =
    (exchangeFlowRatio - 1) * 100 +
    (stablecoinNet24hUsd > 50_000_000 ? 6 : stablecoinNet24hUsd < -50_000_000 ? -6 : 0);

  if (score >= 4) return 'TÍCH LŨY RÒNG';
  if (score <= -4) return 'ÁP LỰC BÁN / NẠP SÀN';
  return 'CÂN BẰNG DÒNG TIỀN';
}

export function buildOnChainDecisionSummaryVi(params: {
  flowRegime: OnChainFlowRegime;
  exchangeFlowRatio: number;
  netExchangeFlow24hUsd: number;
  stablecoinNet24hUsd: number;
  whaleTransfers: OnChainWhaleTransfer[];
}): string {
  const {
    flowRegime,
    exchangeFlowRatio,
    netExchangeFlow24hUsd,
    stablecoinNet24hUsd,
    whaleTransfers,
  } = params;

  const netLabel =
    netExchangeFlow24hUsd >= 0
      ? `dòng tiền mua chủ động ròng dương (+$${(Math.abs(netExchangeFlow24hUsd) / 1e6).toFixed(1)}M)`
      : `áp lực xả chủ động ròng âm (-$${(Math.abs(netExchangeFlow24hUsd) / 1e6).toFixed(1)}M)`;

  const stableLabel =
    stablecoinNet24hUsd >= 0
      ? `cung Stablecoin 24h mở rộng +$${(stablecoinNet24hUsd / 1e6).toFixed(1)}M`
      : `cung Stablecoin 24h thu hẹp -$${(Math.abs(stablecoinNet24hUsd) / 1e6).toFixed(1)}M`;

  const topWhale = whaleTransfers[0];
  const whaleText = topWhale
    ? ` Giao dịch cá voi lớn nhất ghi nhận ${topWhale.btcAmount.toFixed(2)} BTC (${topWhale.pattern.toLowerCase()}).`
    : '';

  if (flowRegime === 'TÍCH LŨY RÒNG') {
    return `Tỷ lệ dòng tiền Mua/Rút so với Bán/Nạp đạt ${exchangeFlowRatio.toFixed(2)}x với ${netLabel} và ${stableLabel}.${whaleText} Ưu tiên tìm điểm Long theo xu hướng tại các vùng hỗ trợ thanh khoản.`;
  }
  if (flowRegime === 'ÁP LỰC BÁN / NẠP SÀN') {
    return `Tỷ lệ Mua/Rút chỉ đạt ${exchangeFlowRatio.toFixed(2)}x, xuất hiện ${netLabel} kèm ${stableLabel}.${whaleText} Cần thận trọng trước rủi ro quét thanh khoản giảm hoặc siết chặt Stop Loss cho vị thế Long.`;
  }
  return `Dòng tiền sàn đang ở trạng thái giằng co (${exchangeFlowRatio.toFixed(2)}x) với ${netLabel} và ${stableLabel}.${whaleText} Nên chờ xác nhận phá vỡ cấu trúc H1/H4 trước khi tăng đòn bẩy.`;
}

export function buildOnChainFlowSummary(input: {
  btcPriceUsd: number;
  hourlyFlowSeries: ExchangeTakerFlowPoint[];
  stablecoins: StablecoinSupplyMetric[];
  stablecoinTotalUsd: number;
  stablecoinNet24hUsd: number;
  stablecoinNet7dUsd: number;
  whaleTransfers: OnChainWhaleTransfer[];
  networkPulse: OnChainNetworkPulse;
  source?: string;
}): OnChainFlowSummary {
  const buyFlow24hUsd = input.hourlyFlowSeries.reduce((s, p) => s + p.buyUsd, 0);
  const sellFlow24hUsd = input.hourlyFlowSeries.reduce((s, p) => s + p.sellUsd, 0);
  const totalVol = buyFlow24hUsd + sellFlow24hUsd;
  const netExchangeFlow24hUsd = buyFlow24hUsd - sellFlow24hUsd;

  const exchangeFlowRatio =
    sellFlow24hUsd > 0
      ? Number((buyFlow24hUsd / sellFlow24hUsd).toFixed(2))
      : buyFlow24hUsd > 0
      ? 1.25
      : 1.0;

  const outflowDemandPct =
    totalVol > 0 ? Number(((buyFlow24hUsd / totalVol) * 100).toFixed(1)) : 50;
  const inflowSupplyPct = Number((100 - outflowDemandPct).toFixed(1));

  const sortedWhales = [...input.whaleTransfers]
    .sort((a, b) => b.btcAmount - a.btcAmount)
    .slice(0, 8);
  const whaleTotalBtc = Number(
    sortedWhales.reduce((s, w) => s + w.btcAmount, 0).toFixed(2)
  );
  const whaleTotalUsd = sortedWhales.reduce((s, w) => s + w.usdValue, 0);

  const flowRegime = classifyOnChainFlowRegime(
    exchangeFlowRatio,
    input.stablecoinNet24hUsd
  );

  const tradingDecisionVi = buildOnChainDecisionSummaryVi({
    flowRegime,
    exchangeFlowRatio,
    netExchangeFlow24hUsd,
    stablecoinNet24hUsd: input.stablecoinNet24hUsd,
    whaleTransfers: sortedWhales,
  });

  return {
    btcPriceUsd: input.btcPriceUsd,
    exchangeFlowRatio,
    netExchangeFlow24hUsd,
    buyFlow24hUsd,
    sellFlow24hUsd,
    outflowDemandPct,
    inflowSupplyPct,
    stablecoinTotalUsd: input.stablecoinTotalUsd,
    stablecoinNet24hUsd: input.stablecoinNet24hUsd,
    stablecoinNet7dUsd: input.stablecoinNet7dUsd,
    stablecoins: input.stablecoins,
    whaleTransfers: sortedWhales,
    whaleTotalBtc,
    whaleTotalUsd,
    hourlyFlowSeries: input.hourlyFlowSeries,
    networkPulse: input.networkPulse,
    flowRegime,
    tradingDecisionVi,
    provenanceNote:
      'Số liệu On-chain từ Mempool.space, Blockchain.info, DefiLlama Stablecoins kết hợp dòng lệnh Taker Buy/Sell đa sàn.',
    generatedAt: Date.now(),
    source: input.source || 'Mempool.space · DefiLlama · Binance Order Flow',
    dataAvailable: true,
  };
}

export function buildFallbackOnChainSummary(
  btcTicker: MarketTicker | null,
  global: GlobalMarketOverview | null
): OnChainFlowSummary {
  const btcPriceUsd = btcTicker?.price && btcTicker.price > 0 ? btcTicker.price : 0;
  return {
    btcPriceUsd,
    exchangeFlowRatio: 0,
    netExchangeFlow24hUsd: 0,
    buyFlow24hUsd: 0,
    sellFlow24hUsd: 0,
    outflowDemandPct: 0,
    inflowSupplyPct: 0,
    stablecoinTotalUsd: 0,
    stablecoinNet24hUsd: 0,
    stablecoinNet7dUsd: 0,
    stablecoins: [],
    whaleTransfers: [],
    whaleTotalBtc: 0,
    whaleTotalUsd: 0,
    hourlyFlowSeries: [],
    networkPulse: {
      latestBlockHeight: null,
      latestBlockTxCount: null,
      latestBlockPool: null,
      mempoolTxCount: null,
      mempoolVsizeMb: null,
      fastestFeeSat: global?.btcMempoolFastFeeSat ?? null,
      hashrateEh: global?.btcHashrateEh ?? null,
      onChainTx24h: null,
      estimatedBtcSent24h: null,
    },
    flowRegime: 'CÂN BẰNG DÒNG TIỀN',
    tradingDecisionVi:
      'Chưa kết nối được nguồn dữ liệu dòng tiền On-chain (Mempool, DefiLlama, Order Flow) — hệ thống không giả lập số liệu.',
    provenanceNote:
      'Chưa có dữ liệu On-chain trực tiếp từ Mempool.space, Blockchain.info hoặc DefiLlama.',
    generatedAt: Date.now(),
    source: 'Chưa kết nối On-chain API',
    dataAvailable: false,
  };
}
