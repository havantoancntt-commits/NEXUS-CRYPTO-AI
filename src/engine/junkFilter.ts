import { isStablecoinPair } from './dataFusion';
import {
  CoinQualityAssessment,
  CoinQualityVerdict,
  JunkCoinFlag,
  MarketTicker,
  OHLCV,
  OrderBookSnapshot,
  ScannerRow,
} from './types';

export type ScannerQualityFilterMode = 'HIDE_JUNK' | 'CLEAN_ONLY' | 'JUNK_ONLY' | 'ALL';

const WRAPPED_CLONE_BASES = new Set([
  'WBTC',
  'WETH',
  'WBETH',
  'BETH',
  'STETH',
  'WSTETH',
  'CBETH',
  'RETH',
  'HBTC',
  'RENBTC',
  'SBTC',
  'TBTC',
  'PAXG',
  'XAUT',
  'BFUSD',
]);

const LEVERAGED_SUFFIX_REGEX = /^(.+?)(UP|DOWN|BULL|BEAR|2L|2S|3L|3S|5L|5S)$/;

// Major tokens where a short name happens to end in UP/DOWN/etc. (e.g., JUP, SUP, etc.)
const LEVERAGED_WHITELIST_BASES = new Set([
  'JUP',
  'SUP',
  'PUP',
  'CUP',
  'BUSD',
  'SUI',
  'SUPER',
  'LUP',
]);

export function isLeveragedOrDecayToken(symbolOrBase: string): boolean {
  const base = symbolOrBase
    .toUpperCase()
    .trim()
    .replace(/USDT$/, '');
  if (!base || LEVERAGED_WHITELIST_BASES.has(base)) return false;
  const match = LEVERAGED_SUFFIX_REGEX.exec(base);
  if (!match) return false;
  const underlying = match[1];
  return underlying.length >= 2;
}

export function isWrappedOrPeggedClone(symbolOrBase: string): boolean {
  const base = symbolOrBase
    .toUpperCase()
    .trim()
    .replace(/USDT$/, '');
  return WRAPPED_CLONE_BASES.has(base);
}

export function analyzeCandleHygiene(candles?: OHLCV[]): {
  deadCandlePct: number;
  extremeWickPct: number;
  insufficientBars: boolean;
} {
  if (!candles || candles.length === 0) {
    return { deadCandlePct: 0, extremeWickPct: 0, insufficientBars: false };
  }
  const insufficientBars = candles.length < 24;
  let deadCount = 0;
  let extremeWickCount = 0;

  for (const c of candles) {
    const flat = c.high <= c.low || (c.close > 0 && (c.high - c.low) / c.close < 0.00015);
    if (c.volume <= 0 || flat) {
      deadCount++;
    }
    if (c.close > 0 && (c.high - c.low) / c.close > 0.15) {
      extremeWickCount++;
    }
  }

  return {
    deadCandlePct: Number(((deadCount / candles.length) * 100).toFixed(1)),
    extremeWickPct: Number(((extremeWickCount / candles.length) * 100).toFixed(1)),
    insufficientBars,
  };
}

export interface CoinQualityInput {
  ticker: MarketTicker;
  marketCapUsd?: number;
  marketCapRank?: number;
  marketCapDirAvailable?: boolean;
  candles?: OHLCV[];
  orderBook?: OrderBookSnapshot | null;
  futuresFeedOnline?: boolean;
}

export function evaluateCoinQuality(input: CoinQualityInput): CoinQualityAssessment {
  const {
    ticker,
    marketCapUsd,
    marketCapRank,
    marketCapDirAvailable = false,
    candles,
    orderBook,
    futuresFeedOnline = true,
  } = input;

  const base = (ticker.baseAsset || ticker.symbol.replace(/USDT$/, '')).toUpperCase().trim();
  const flags: JunkCoinFlag[] = [];
  const reasonsVi: string[] = [];
  let penalty = 0;
  let severeFlags = 0;

  const price = Number.isFinite(ticker.price) ? ticker.price : 0;
  const high24h = Number.isFinite(ticker.high24h) ? ticker.high24h : price;
  const low24h = Number.isFinite(ticker.low24h) ? ticker.low24h : price;
  const range24hPct = low24h > 0 ? Number((((high24h - low24h) / low24h) * 100).toFixed(2)) : 0;
  const volQuote = Number.isFinite(ticker.volume24hQuote) ? ticker.volume24hQuote : 0;
  const consensusSources =
    typeof ticker.consensusSources === 'number' && ticker.consensusSources > 0
      ? ticker.consensusSources
      : ticker.exchange
      ? ticker.exchange.split('+').length
      : 1;
  const crossExchangeSpreadBps = Number.isFinite(ticker.crossExchangeSpreadBps ?? 0)
    ? Number((ticker.crossExchangeSpreadBps ?? 0).toFixed(2))
    : 0;
  const spreadPct = Number.isFinite(ticker.spreadPct ?? 0)
    ? Number((ticker.spreadPct ?? 0).toFixed(4))
    : 0;
  const hasDerivatives =
    ticker.fundingRate !== undefined ||
    (ticker.openInterestUsd !== undefined && ticker.openInterestUsd > 0);
  const turnoverRatioPct =
    marketCapUsd && marketCapUsd > 0
      ? Number(((volQuote / marketCapUsd) * 100).toFixed(1))
      : null;

  // 1. Structural screening: leveraged/decay tokens or stablecoin-like pegs
  const isLeveraged = isLeveragedOrDecayToken(base);
  const isStable = isStablecoinPair(ticker.symbol, price, high24h, low24h);
  const isWrapped = isWrappedOrPeggedClone(base);

  if (isLeveraged) {
    flags.push('TOKEN ĐÒN BẨY');
    reasonsVi.push(`Token đòn bẩy (${base}) bị hao mòn cấu trúc — không phù hợp phân tích giao dịch chuẩn.`);
    penalty += 65;
    severeFlags += 2;
  }

  if (isWrapped) {
    flags.push('WRAPPED / CLONE');
    reasonsVi.push(`Tài sản neo/bọc (${base}) trùng lặp tài sản gốc và thanh khoản phân mảnh.`);
    penalty += 30;
    severeFlags += 1;
  }

  // 2. Multi-exchange consensus & arbitrage integrity
  if (consensusSources <= 1) {
    flags.push('ĐƠN SÀN (THIẾU ĐỒNG THUẬN)');
    reasonsVi.push('Chỉ niêm yết trên 1 sàn — thiếu đối chiếu thanh khoản liên sàn, rủi ro hủy niêm yết/làm giá.');
    penalty += 24;
    severeFlags += 1;
  } else if (consensusSources === 2) {
    penalty += 5;
  }

  if (crossExchangeSpreadBps > 120) {
    flags.push('LỆCH GIÁ ĐA SÀN');
    reasonsVi.push(`Chênh lệch giá giữa các sàn rất cao (${crossExchangeSpreadBps} bps) — nghi vấn nghẽn nạp rút hoặc bóp giá.`);
    penalty += 28;
    severeFlags += 1;
  } else if (crossExchangeSpreadBps > 60) {
    flags.push('LỆCH GIÁ ĐA SÀN');
    reasonsVi.push(`Chênh lệch giá đa sàn bất thường (${crossExchangeSpreadBps} bps).`);
    penalty += 15;
  }

  // 3. Market cap credibility (only penalize outside Top 250 when directory actually loaded)
  if (marketCapUsd && marketCapUsd > 0) {
    if (marketCapUsd < 40_000_000) {
      flags.push('VỐN HÓA SIÊU NHỎ');
      reasonsVi.push(`Vốn hóa siêu nhỏ ($${Math.round(marketCapUsd / 1e6)}M < $40M) — dễ bị thao túng sổ lệnh.`);
      penalty += 22;
      severeFlags += 1;
    } else if (marketCapUsd < 100_000_000) {
      penalty += 8;
    }
  } else if (marketCapDirAvailable) {
    flags.push('NGOÀI TOP 250 VỐN HÓA');
    reasonsVi.push('Không nằm trong Top 250 vốn hóa thị trường xác thực (CoinGecko/CoinPaprika).');
    penalty += 22;
    severeFlags += 1;
  }

  // 4. Wash trading & liquidity depth
  if (turnoverRatioPct !== null) {
    if (turnoverRatioPct > 200) {
      flags.push('NGHI VẤN WASH TRADING');
      reasonsVi.push(`Tỷ lệ xoay vòng Volume/Vốn hóa bất thường (${turnoverRatioPct}% > 200%) — nghi vấn wash trading hoặc xả hàng.`);
      penalty += 28;
      severeFlags += 1;
    } else if (turnoverRatioPct > 95) {
      flags.push('XOAY VÒNG VỐN BẤT THƯỜNG');
      reasonsVi.push(`Volume 24h đạt ${turnoverRatioPct}% vốn hóa — đầu cơ ngắn hạn quá mức.`);
      penalty += 12;
    }
  }

  if (volQuote < 4_500_000) {
    flags.push('THANH KHOẢN MỎNG');
    reasonsVi.push(`Thanh khoản 24h thấp ($${(volQuote / 1e6).toFixed(2)}M < $4.5M) — trượt giá cao.`);
    penalty += 24;
    severeFlags += 1;
  } else if (volQuote < 12_000_000) {
    flags.push('THANH KHOẢN MỎNG');
    reasonsVi.push(`Thanh khoản 24h trung bình yếu ($${(volQuote / 1e6).toFixed(1)}M).`);
    penalty += 10;
  }

  // 5. Spread & Orderbook L2 depth
  if (spreadPct > 0.35) {
    flags.push('SPREAD GIÃN RỘNG');
    reasonsVi.push(`Chênh lệch Bid/Ask quá rộng (${spreadPct.toFixed(2)}%) — thiếu Market Maker.`);
    penalty += 26;
    severeFlags += 1;
  } else if (spreadPct > 0.15) {
    flags.push('SPREAD GIÃN RỘNG');
    reasonsVi.push(`Spread Bid/Ask hơi cao (${spreadPct.toFixed(2)}%).`);
    penalty += 11;
  }

  if (orderBook && orderBook.bids.length > 0 && orderBook.asks.length > 0) {
    const bidDepth = orderBook.bids.reduce((s, b) => s + b.totalQuote, 0);
    const askDepth = orderBook.asks.reduce((s, a) => s + a.totalQuote, 0);
    if (bidDepth + askDepth < 40_000) {
      flags.push('SỔ LỆNH MỎNG');
      reasonsVi.push(`Độ sâu sổ lệnh Top 50 rất mỏng ($${Math.round(bidDepth + askDepth).toLocaleString('en-US')}).`);
      penalty += 20;
      severeFlags += 1;
    }
  }

  // 6. Pump-and-dump tail volatility
  if (range24hPct > 35 || Math.abs(ticker.priceChange24hPct) > 28) {
    flags.push('BIẾN ĐỘNG PUMP & DUMP');
    reasonsVi.push(`Biên độ 24h cực đoan (${range24hPct.toFixed(1)}% · ${ticker.priceChange24hPct.toFixed(1)}%) — rủi ro giật râu quét thanh khoản.`);
    penalty += 20;
    severeFlags += 1;
  } else if (range24hPct > 22) {
    penalty += 8;
  }

  // 7. Kline microstructure hygiene
  const hygiene = analyzeCandleHygiene(candles);
  if (hygiene.insufficientBars) {
    flags.push('NẾN CHẾT / THIẾU GIAO DỊCH');
    reasonsVi.push('Lịch sử nến quá ngắn (< 24 nến) — mới niêm yết hoặc thiếu dữ liệu kiểm định.');
    penalty += 22;
    severeFlags += 1;
  } else if (hygiene.deadCandlePct >= 15) {
    flags.push('NẾN CHẾT / THIẾU GIAO DỊCH');
    reasonsVi.push(`${hygiene.deadCandlePct}% cây nến bị đóng băng khối lượng hoặc không có biên độ.`);
    penalty += 24;
    severeFlags += 1;
  } else if (hygiene.extremeWickPct >= 8) {
    flags.push('BIẾN ĐỘNG PUMP & DUMP');
    reasonsVi.push('Nhiều nến có râu quét bất thường (> 15%/nến).');
    penalty += 12;
  }

  // 8. Derivatives & funding verification
  if (futuresFeedOnline && !hasDerivatives) {
    flags.push('KHÔNG CÓ PHÁI SINH KIỂM CHỨNG');
    reasonsVi.push('Không có hợp đồng Perpetual Futures trên Binance/Bybit để kiểm chứng OI & Funding.');
    penalty += 10;
  }

  if (ticker.fundingRate !== undefined && Math.abs(ticker.fundingRate) > 0.0015) {
    flags.push('FUNDING BẤT THƯỜNG');
    reasonsVi.push(`Funding Rate lệch cực đoan (${(ticker.fundingRate * 100).toFixed(3)}%/8h) — dễ bị ép thanh lý.`);
    penalty += 10;
  }

  if (isStable) {
    reasonsVi.push('Tài sản ổn định giá (Stablecoin) không có biên độ xu hướng giao dịch.');
    penalty += 60;
    severeFlags += 2;
  }

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const isJunk = isLeveraged || isStable || score < 50 || severeFlags >= 2;
  const verdict: CoinQualityVerdict = isJunk
    ? 'COIN RÁC'
    : score < 72 || flags.length > 0
    ? 'CẢNH BÁO RỦI RO'
    : 'ĐẠT CHUẨN';

  if (reasonsVi.length === 0) {
    reasonsVi.push('Đáp ứng đồng thuận đa sàn, thanh khoản sâu và cấu trúc nến sạch.');
  }

  return {
    score,
    verdict,
    isJunk,
    flags: [...new Set(flags)],
    reasonsVi,
    turnoverRatioPct,
    metrics: {
      consensusSources,
      crossExchangeSpreadBps,
      spreadPct,
      range24hPct,
      volume24hQuote: volQuote,
      marketCapUsd,
      marketCapRank,
      hasDerivatives,
      deadCandlePct: candles && candles.length > 0 ? hygiene.deadCandlePct : undefined,
    },
  };
}

export interface PartitionedScannerQuality {
  cleanRows: ScannerRow[];
  cautionRows: ScannerRow[];
  junkRows: ScannerRow[];
  safeRows: ScannerRow[];
  totalCount: number;
  cleanCount: number;
  cautionCount: number;
  junkCount: number;
  quarantinedSymbols: string[];
}

export function partitionScannerRowsByQuality(rows: ScannerRow[]): PartitionedScannerQuality {
  const cleanRows: ScannerRow[] = [];
  const cautionRows: ScannerRow[] = [];
  const junkRows: ScannerRow[] = [];

  for (const row of rows) {
    const verdict = row.coinQuality?.verdict;
    if (row.coinQuality?.isJunk || verdict === 'COIN RÁC') {
      junkRows.push(row);
    } else if (verdict === 'CẢNH BÁO RỦI RO') {
      cautionRows.push(row);
    } else {
      cleanRows.push(row);
    }
  }

  return {
    cleanRows,
    cautionRows,
    junkRows,
    safeRows: [...cleanRows, ...cautionRows],
    totalCount: rows.length,
    cleanCount: cleanRows.length,
    cautionCount: cautionRows.length,
    junkCount: junkRows.length,
    quarantinedSymbols: junkRows.map((r) => r.ticker.symbol),
  };
}

export function filterScannerRowsByQualityMode(
  rows: ScannerRow[],
  mode: ScannerQualityFilterMode
): ScannerRow[] {
  if (mode === 'ALL') return rows;
  if (mode === 'JUNK_ONLY') {
    return rows.filter((r) => Boolean(r.coinQuality?.isJunk || r.coinQuality?.verdict === 'COIN RÁC'));
  }
  if (mode === 'CLEAN_ONLY') {
    return rows.filter((r) => !r.coinQuality || r.coinQuality.verdict === 'ĐẠT CHUẨN');
  }
  // HIDE_JUNK (default): Đạt chuẩn + Cảnh báo rủi ro, loại bỏ hoàn toàn Coin rác
  return rows.filter((r) => !(r.coinQuality?.isJunk || r.coinQuality?.verdict === 'COIN RÁC'));
}

export function isTickerEligibleForInstitutionalScan(assessment: CoinQualityAssessment): boolean {
  return !assessment.isJunk;
}
