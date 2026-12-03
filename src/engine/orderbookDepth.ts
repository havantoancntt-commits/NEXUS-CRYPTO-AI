import {
  LiquiditySweepDetection,
  OrderBookLevel,
  OrderBookSnapshot,
  OrderBookWallPersistenceReport,
} from './types';

export interface LiquidityWall {
  side: 'BID' | 'ASK';
  price: number;
  qty: number;
  notionalUsd: number;
  distancePct: number;
  concentrationRatio: number;
}

export interface OrderBookDepthCurvePoint {
  price: number;
  priceLabel: string;
  distancePct: number;
  cumBidUsd: number | null;
  cumAskUsd: number | null;
}

export interface SlippageSimulation {
  clipUsd: number;
  buyVwap: number;
  sellVwap: number;
  buySlippageBps: number;
  sellSlippageBps: number;
  buyLevelsConsumed: number;
  sellLevelsConsumed: number;
  fullyFilledBuy: boolean;
  fullyFilledSell: boolean;
}

export type MicrostructurePressure =
  | 'LỰC MUA CHỦ ĐỘNG ÁP ĐẢO'
  | 'CÂN BẰNG THANH KHOẢN'
  | 'ÁP LỰC BÁN ÁP ĐẢO';

export interface OrderBookMicrostructureAnalysis {
  available: boolean;
  source: string;
  levelsCount: { bids: number; asks: number };
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  microprice: number;
  micropriceSkewBps: number;
  spreadBps: number;
  totalBidUsd: number;
  totalAskUsd: number;
  bidDepth05PctUsd: number;
  askDepth05PctUsd: number;
  obi05Pct: number;
  obiFullPct: number;
  topBidWalls: LiquidityWall[];
  topAskWalls: LiquidityWall[];
  depthCurve: OrderBookDepthCurvePoint[];
  slippage100k: SlippageSimulation;
  slippage500k: SlippageSimulation;
  executionQualityScore: number;
  pressureLabel: MicrostructurePressure;
  summaryVi: string;
  wallPersistence?: OrderBookWallPersistenceReport | null;
  liquiditySweep?: LiquiditySweepDetection | null;
}

function round(n: number, decimals = 2): number {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

export function estimateClipSlippageBps(
  levels: OrderBookLevel[],
  midPrice: number,
  clipUsd: number,
  side: 'BUY' | 'SELL'
): {
  vwap: number;
  slippageBps: number;
  levelsConsumed: number;
  fullyFilled: boolean;
} {
  if (!levels.length || midPrice <= 0 || clipUsd <= 0) {
    return { vwap: midPrice, slippageBps: 0, levelsConsumed: 0, fullyFilled: false };
  }

  let remainingUsd = clipUsd;
  let totalQty = 0;
  let totalSpentUsd = 0;
  let levelsConsumed = 0;

  for (const lvl of levels) {
    if (remainingUsd <= 0) break;
    if (lvl.price <= 0 || lvl.qty <= 0) continue;
    levelsConsumed += 1;
    const lvlUsd = lvl.totalQuote > 0 ? lvl.totalQuote : lvl.price * lvl.qty;
    const takeUsd = Math.min(remainingUsd, lvlUsd);
    const takeQty = takeUsd / lvl.price;
    totalSpentUsd += takeUsd;
    totalQty += takeQty;
    remainingUsd -= takeUsd;
  }

  if (totalQty <= 0) {
    return { vwap: midPrice, slippageBps: 0, levelsConsumed: 0, fullyFilled: false };
  }

  const vwap = totalSpentUsd / totalQty;
  const rawSlipBps =
    side === 'BUY'
      ? ((vwap - midPrice) / midPrice) * 10_000
      : ((midPrice - vwap) / midPrice) * 10_000;

  return {
    vwap,
    slippageBps: round(Math.max(0, rawSlipBps), 2),
    levelsConsumed,
    fullyFilled: remainingUsd <= 1e-6,
  };
}

function detectWalls(
  levels: OrderBookLevel[],
  midPrice: number,
  side: 'BID' | 'ASK'
): LiquidityWall[] {
  if (!levels.length || midPrice <= 0) return [];
  const totalNotional = levels.reduce((s, l) => s + l.totalQuote, 0);
  const avgNotional = totalNotional / levels.length;
  if (avgNotional <= 0) return [];

  return [...levels]
    .map((lvl) => {
      const distancePct =
        side === 'BID'
          ? ((midPrice - lvl.price) / midPrice) * 100
          : ((lvl.price - midPrice) / midPrice) * 100;
      return {
        side,
        price: lvl.price,
        qty: lvl.qty,
        notionalUsd: Math.round(lvl.totalQuote),
        distancePct: round(Math.max(0, distancePct), 3),
        concentrationRatio: round(lvl.totalQuote / avgNotional, 2),
      };
    })
    .sort((a, b) => b.notionalUsd - a.notionalUsd)
    .slice(0, 3);
}

export function analyzeOrderBookMicrostructure(
  orderBook: OrderBookSnapshot | null | undefined,
  fallbackPrice = 0,
  wallPersistence: OrderBookWallPersistenceReport | null = null,
  liquiditySweep: LiquiditySweepDetection | null = null
): OrderBookMicrostructureAnalysis {
  if (!orderBook || orderBook.bids.length === 0 || orderBook.asks.length === 0) {
    const emptySlip: SlippageSimulation = {
      clipUsd: 100_000,
      buyVwap: fallbackPrice,
      sellVwap: fallbackPrice,
      buySlippageBps: 0,
      sellSlippageBps: 0,
      buyLevelsConsumed: 0,
      sellLevelsConsumed: 0,
      fullyFilledBuy: false,
      fullyFilledSell: false,
    };
    return {
      available: false,
      source: 'Chưa có sổ lệnh L2',
      levelsCount: { bids: 0, asks: 0 },
      bestBid: fallbackPrice,
      bestAsk: fallbackPrice,
      midPrice: fallbackPrice,
      microprice: fallbackPrice,
      micropriceSkewBps: 0,
      spreadBps: 0,
      totalBidUsd: 0,
      totalAskUsd: 0,
      bidDepth05PctUsd: 0,
      askDepth05PctUsd: 0,
      obi05Pct: 50,
      obiFullPct: 50,
      topBidWalls: [],
      topAskWalls: [],
      depthCurve: [],
      slippage100k: emptySlip,
      slippage500k: { ...emptySlip, clipUsd: 500_000 },
      executionQualityScore: 0,
      pressureLabel: 'CÂN BẰNG THANH KHOẢN',
      summaryVi: 'Chưa nhận được sổ lệnh L2 theo thời gian thực cho tài sản này.',
      wallPersistence,
      liquiditySweep,
    };
  }

  const bids = [...orderBook.bids].sort((a, b) => b.price - a.price);
  const asks = [...orderBook.asks].sort((a, b) => a.price - b.price);

  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const midPrice = (bestBid + bestAsk) / 2;
  const spreadBps = midPrice > 0 ? round(((bestAsk - bestBid) / midPrice) * 10_000, 3) : 0;

  // Stoikov-style L1 Microprice weighted by opposite-side queue size
  const bQty = bids[0].qty;
  const aQty = asks[0].qty;
  const microprice =
    bQty + aQty > 0 ? (bestBid * aQty + bestAsk * bQty) / (bQty + aQty) : midPrice;
  const micropriceSkewBps =
    midPrice > 0 ? round(((microprice - midPrice) / midPrice) * 10_000, 3) : 0;

  const totalBidUsd = bids.reduce((s, l) => s + l.totalQuote, 0);
  const totalAskUsd = asks.reduce((s, l) => s + l.totalQuote, 0);
  const obiFullPct =
    totalBidUsd + totalAskUsd > 0 ? round((totalBidUsd / (totalBidUsd + totalAskUsd)) * 100, 1) : 50;

  const bidDepth05PctUsd = bids
    .filter((l) => midPrice > 0 && (midPrice - l.price) / midPrice <= 0.005)
    .reduce((s, l) => s + l.totalQuote, 0);
  const askDepth05PctUsd = asks
    .filter((l) => midPrice > 0 && (l.price - midPrice) / midPrice <= 0.005)
    .reduce((s, l) => s + l.totalQuote, 0);

  const obi05Pct =
    bidDepth05PctUsd + askDepth05PctUsd > 0
      ? round((bidDepth05PctUsd / (bidDepth05PctUsd + askDepth05PctUsd)) * 100, 1)
      : obiFullPct;

  const topBidWalls = detectWalls(bids, midPrice, 'BID');
  const topAskWalls = detectWalls(asks, midPrice, 'ASK');

  // Cumulative depth curve sorted ascending by price (full 50-level Bids reversed + Asks)
  let runningBid = 0;
  const bidPointsDesc: OrderBookDepthCurvePoint[] = [];
  for (const b of bids) {
    runningBid += b.totalQuote;
    bidPointsDesc.push({
      price: b.price,
      priceLabel: b.price >= 100 ? b.price.toFixed(1) : b.price.toPrecision(4),
      distancePct: round(((b.price - midPrice) / midPrice) * 100, 2),
      cumBidUsd: Math.round(runningBid),
      cumAskUsd: null,
    });
  }
  const bidPoints = bidPointsDesc.reverse();

  let runningAsk = 0;
  const askPoints: OrderBookDepthCurvePoint[] = [];
  for (const a of asks) {
    runningAsk += a.totalQuote;
    askPoints.push({
      price: a.price,
      priceLabel: a.price >= 100 ? a.price.toFixed(1) : a.price.toPrecision(4),
      distancePct: round(((a.price - midPrice) / midPrice) * 100, 2),
      cumBidUsd: null,
      cumAskUsd: Math.round(runningAsk),
    });
  }

  const depthCurve = [...bidPoints, ...askPoints];

  const buy100 = estimateClipSlippageBps(asks, midPrice, 100_000, 'BUY');
  const sell100 = estimateClipSlippageBps(bids, midPrice, 100_000, 'SELL');
  const slippage100k: SlippageSimulation = {
    clipUsd: 100_000,
    buyVwap: buy100.vwap,
    sellVwap: sell100.vwap,
    buySlippageBps: buy100.slippageBps,
    sellSlippageBps: sell100.slippageBps,
    buyLevelsConsumed: buy100.levelsConsumed,
    sellLevelsConsumed: sell100.levelsConsumed,
    fullyFilledBuy: buy100.fullyFilled,
    fullyFilledSell: sell100.fullyFilled,
  };

  const buy500 = estimateClipSlippageBps(asks, midPrice, 500_000, 'BUY');
  const sell500 = estimateClipSlippageBps(bids, midPrice, 500_000, 'SELL');
  const slippage500k: SlippageSimulation = {
    clipUsd: 500_000,
    buyVwap: buy500.vwap,
    sellVwap: sell500.vwap,
    buySlippageBps: buy500.slippageBps,
    sellSlippageBps: sell500.slippageBps,
    buyLevelsConsumed: buy500.levelsConsumed,
    sellLevelsConsumed: sell500.levelsConsumed,
    fullyFilledBuy: buy500.fullyFilled,
    fullyFilledSell: sell500.fullyFilled,
  };

  const avgSlip100 = (buy100.slippageBps + sell100.slippageBps) / 2;
  const depthBonus = Math.min(25, Math.round((totalBidUsd + totalAskUsd) / 400_000));
  const rawScore = 100 - spreadBps * 2.2 - avgSlip100 * 1.4 + (depthBonus - 12);
  const executionQualityScore = Math.max(10, Math.min(99, Math.round(rawScore)));

  const pressureLabel: MicrostructurePressure =
    obiFullPct >= 58 || micropriceSkewBps >= 0.4
      ? 'LỰC MUA CHỦ ĐỘNG ÁP ĐẢO'
      : obiFullPct <= 42 || micropriceSkewBps <= -0.4
      ? 'ÁP LỰC BÁN ÁP ĐẢO'
      : 'CÂN BẰNG THANH KHOẢN';

  const topBidWallStr = topBidWalls[0]
    ? `tường Bid $${(topBidWalls[0].notionalUsd / 1000).toFixed(0)}K tại ${topBidWalls[0].price}`
    : 'thanh khoản Bid phân tán';
  const topAskWallStr = topAskWalls[0]
    ? `tường Ask $${(topAskWalls[0].notionalUsd / 1000).toFixed(0)}K tại ${topAskWalls[0].price}`
    : 'thanh khoản Ask phân tán';

  const summaryVi = `Microprice lệch ${micropriceSkewBps >= 0 ? '+' : ''}${micropriceSkewBps} bps so với Mid; mất cân bằng sổ lệnh Bid đạt ${obiFullPct}% (${topBidWallStr} vs ${topAskWallStr}). Lệnh $100K dự kiến trượt giá Mua ${buy100.slippageBps} bps / Bán ${sell100.slippageBps} bps.`;

  return {
    available: true,
    source: orderBook.source || 'Spot Order Book L2',
    levelsCount: { bids: bids.length, asks: asks.length },
    bestBid,
    bestAsk,
    midPrice,
    microprice,
    micropriceSkewBps,
    spreadBps,
    totalBidUsd: Math.round(totalBidUsd),
    totalAskUsd: Math.round(totalAskUsd),
    bidDepth05PctUsd: Math.round(bidDepth05PctUsd),
    askDepth05PctUsd: Math.round(askDepth05PctUsd),
    obi05Pct,
    obiFullPct,
    topBidWalls,
    topAskWalls,
    depthCurve,
    slippage100k,
    slippage500k,
    executionQualityScore,
    pressureLabel,
    summaryVi,
    wallPersistence,
    liquiditySweep,
  };
}
