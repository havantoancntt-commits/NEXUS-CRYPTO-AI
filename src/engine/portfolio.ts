import { PortfolioPosition } from './types';

export interface PositionSizingInput {
  accountEquityUsd: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  leverage: number;
  side: 'LONG' | 'SHORT';
}

export interface PositionSizingResult {
  riskAmountUsd: number;
  slDistancePct: number;
  positionSizeUnits: number;
  positionNotionalUsd: number;
  requiredMarginUsd: number;
  potentialProfitUsd: number;
  riskReward: number;
  estimatedLiquidationPrice: number;
  warnings: string[];
}

export function calculatePositionSizing(input: PositionSizingInput): PositionSizingResult {
  const { accountEquityUsd, riskPerTradePct, entryPrice, stopLossPrice, takeProfitPrice, leverage, side } = input;
  const warnings: string[] = [];

  if (accountEquityUsd <= 0 || entryPrice <= 0) {
    return {
      riskAmountUsd: 0,
      slDistancePct: 0,
      positionSizeUnits: 0,
      positionNotionalUsd: 0,
      requiredMarginUsd: 0,
      potentialProfitUsd: 0,
      riskReward: 0,
      estimatedLiquidationPrice: 0,
      warnings: ['Vốn tài khoản và giá vào lệnh phải lớn hơn 0.'],
    };
  }

  const slDist = Math.abs(entryPrice - stopLossPrice);
  const slDistancePct = (slDist / entryPrice) * 100;
  const tpDist = Math.abs(takeProfitPrice - entryPrice);
  const riskAmountUsd = accountEquityUsd * (riskPerTradePct / 100);
  const positionSizeUnits = slDist > 0 ? riskAmountUsd / slDist : 0;
  const positionNotionalUsd = positionSizeUnits * entryPrice;
  const safeLev = Math.max(1, leverage);
  const requiredMarginUsd = positionNotionalUsd / safeLev;
  const potentialProfitUsd = positionSizeUnits * tpDist;
  const riskReward = slDist > 0 ? tpDist / slDist : 0;

  // Approximate isolated liquidation price (~90% margin loss threshold)
  const maintFactor = 0.9 / safeLev;
  const estimatedLiquidationPrice =
    side === 'LONG' ? entryPrice * (1 - maintFactor) : entryPrice * (1 + maintFactor);

  if (riskPerTradePct <= 0) {
    warnings.push('Tỷ lệ rủi ro mỗi lệnh phải lớn hơn 0%.');
  }
  if (
    (side === 'LONG' && stopLossPrice >= entryPrice) ||
    (side === 'SHORT' && stopLossPrice <= entryPrice)
  ) {
    warnings.push(
      side === 'LONG'
        ? 'Stop Loss lệnh LONG phải thấp hơn giá vào lệnh.'
        : 'Stop Loss lệnh SHORT phải cao hơn giá vào lệnh.'
    );
  }
  if (
    (side === 'LONG' && takeProfitPrice <= entryPrice) ||
    (side === 'SHORT' && takeProfitPrice >= entryPrice)
  ) {
    warnings.push(
      side === 'LONG'
        ? 'Take Profit lệnh LONG phải cao hơn giá vào lệnh.'
        : 'Take Profit lệnh SHORT phải thấp hơn giá vào lệnh.'
    );
  }
  if (riskPerTradePct > 3) {
    warnings.push('Rủi ro mỗi lệnh vượt quá 3% tài khoản — nguy cơ Drawdown sâu khi gặp chuỗi thua.');
  }
  if (safeLev > 10) {
    warnings.push('Đòn bẩy > 10x làm khoảng cách thanh lý rất gần. Không tăng đòn bẩy chỉ vì Confidence cao.');
  }
  if (
    (side === 'LONG' && estimatedLiquidationPrice >= stopLossPrice) ||
    (side === 'SHORT' && estimatedLiquidationPrice <= stopLossPrice)
  ) {
    warnings.push('CẢNH BÁO NGUY HIỂM: Giá thanh lý ước tính chạm trước Stop Loss! Cần giảm đòn bẩy ngay.');
  }
  if (requiredMarginUsd > accountEquityUsd) {
    warnings.push('Ký quỹ yêu cầu vượt quá tổng số dư tài khoản hiện có.');
  }

  return {
    riskAmountUsd: Number(riskAmountUsd.toFixed(2)),
    slDistancePct: Number(slDistancePct.toFixed(2)),
    positionSizeUnits: Number(positionSizeUnits.toFixed(4)),
    positionNotionalUsd: Number(positionNotionalUsd.toFixed(2)),
    requiredMarginUsd: Number(requiredMarginUsd.toFixed(2)),
    potentialProfitUsd: Number(potentialProfitUsd.toFixed(2)),
    riskReward: Number(riskReward.toFixed(2)),
    estimatedLiquidationPrice: Number(Math.max(0, estimatedLiquidationPrice).toFixed(4)),
    warnings,
  };
}

export interface PortfolioRiskSummary {
  totalNotionalUsd: number;
  totalMarginUsd: number;
  totalRiskAtSlUsd: number;
  exposureRatio: number;
  btcExposurePct: number;
  ethExposurePct: number;
  altExposurePct: number;
  maxConcentrationSymbol: string;
  maxConcentrationPct: number;
  portfolioRiskScore: number; // 0..100 (higher = riskier)
  alerts: string[];
}

export function analyzePortfolioRisk(
  positions: PortfolioPosition[],
  priceMap: Record<string, number>,
  accountEquityUsd: number
): PortfolioRiskSummary {
  let totalNotionalUsd = 0;
  let totalMarginUsd = 0;
  let totalRiskAtSlUsd = 0;
  let btcNotional = 0;
  let ethNotional = 0;
  let altNotional = 0;
  const bySymbol: Record<string, number> = {};

  for (const p of positions) {
    const curPrice = priceMap[p.symbol] || p.entryPrice;
    const notional = curPrice * p.quantity;
    const margin = notional / Math.max(1, p.leverage);
    const slRisk = Math.abs(curPrice - p.stopLoss) * p.quantity;

    totalNotionalUsd += notional;
    totalMarginUsd += margin;
    totalRiskAtSlUsd += slRisk;
    bySymbol[p.symbol] = (bySymbol[p.symbol] || 0) + notional;

    if (p.symbol.startsWith('BTC')) btcNotional += notional;
    else if (p.symbol.startsWith('ETH')) ethNotional += notional;
    else altNotional += notional;
  }

  let maxConcentrationSymbol = 'Không có';
  let maxConcentrationVal = 0;
  for (const [sym, val] of Object.entries(bySymbol)) {
    if (val > maxConcentrationVal) {
      maxConcentrationVal = val;
      maxConcentrationSymbol = sym;
    }
  }

  const exposureRatio = accountEquityUsd > 0 ? totalNotionalUsd / accountEquityUsd : 0;
  const btcExposurePct = totalNotionalUsd > 0 ? (btcNotional / totalNotionalUsd) * 100 : 0;
  const ethExposurePct = totalNotionalUsd > 0 ? (ethNotional / totalNotionalUsd) * 100 : 0;
  const altExposurePct = totalNotionalUsd > 0 ? (altNotional / totalNotionalUsd) * 100 : 0;
  const maxConcentrationPct = totalNotionalUsd > 0 ? (maxConcentrationVal / totalNotionalUsd) * 100 : 0;

  const alerts: string[] = [];
  if (exposureRatio > 3) alerts.push(`Tổng đòn bẩy danh mục (${exposureRatio.toFixed(1)}x) vượt ngưỡng an toàn 3x.`);
  if (maxConcentrationPct > 55 && positions.length > 1) {
    alerts.push(`Rủi ro tập trung cao: ${maxConcentrationSymbol} chiếm ${maxConcentrationPct.toFixed(0)}% tổng vị thế.`);
  }
  if (accountEquityUsd > 0 && (totalRiskAtSlUsd / accountEquityUsd) * 100 > 10) {
    alerts.push(`Tổng rủi ro nếu toàn bộ vị thế chạm SL là ${((totalRiskAtSlUsd / accountEquityUsd) * 100).toFixed(1)}% vốn.`);
  }

  const riskFromExp = Math.min(45, exposureRatio * 12);
  const riskFromSl = accountEquityUsd > 0 ? Math.min(40, ((totalRiskAtSlUsd / accountEquityUsd) * 100) * 3) : 0;
  const riskFromConc = maxConcentrationPct > 60 ? 15 : 5;
  const portfolioRiskScore = positions.length === 0 ? 0 : Math.min(100, Math.round(riskFromExp + riskFromSl + riskFromConc));

  return {
    totalNotionalUsd: Number(totalNotionalUsd.toFixed(2)),
    totalMarginUsd: Number(totalMarginUsd.toFixed(2)),
    totalRiskAtSlUsd: Number(totalRiskAtSlUsd.toFixed(2)),
    exposureRatio: Number(exposureRatio.toFixed(2)),
    btcExposurePct: Number(btcExposurePct.toFixed(1)),
    ethExposurePct: Number(ethExposurePct.toFixed(1)),
    altExposurePct: Number(altExposurePct.toFixed(1)),
    maxConcentrationSymbol,
    maxConcentrationPct: Number(maxConcentrationPct.toFixed(1)),
    portfolioRiskScore,
    alerts,
  };
}

export interface PortfolioAllocationSlice {
  symbol: string;
  asset: string;
  notionalUsd: number;
  sharePct: number;
  color: string;
}

const ALLOCATION_PALETTE = [
  '#06B6D4', // cyan
  '#10B981', // emerald
  '#F59E0B', // amber
  '#6366F1', // indigo
  '#EC4899', // pink
  '#14B8A6', // teal
  '#8B5CF6', // violet
  '#F97316', // orange
];

export function computePortfolioAllocation(
  positions: PortfolioPosition[],
  priceMap: Record<string, number>
): PortfolioAllocationSlice[] {
  if (!positions || positions.length === 0) return [];

  const totalsBySymbol = new Map<string, number>();
  let grandTotal = 0;

  for (const pos of positions) {
    const sym = pos.symbol.toUpperCase();
    const live = priceMap[sym];
    const unitPrice = typeof live === 'number' && Number.isFinite(live) && live > 0 ? live : pos.entryPrice;
    const notional = Math.max(0, unitPrice * pos.quantity);
    if (notional <= 0) continue;
    totalsBySymbol.set(sym, (totalsBySymbol.get(sym) || 0) + notional);
    grandTotal += notional;
  }

  if (grandTotal <= 0) return [];

  return Array.from(totalsBySymbol.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([symbol, notional], idx) => ({
      symbol,
      asset: symbol.replace(/USDT$|USD$/i, '') || symbol,
      notionalUsd: Number(notional.toFixed(2)),
      sharePct: Number(((notional / grandTotal) * 100).toFixed(1)),
      color: ALLOCATION_PALETTE[idx % ALLOCATION_PALETTE.length],
    }));
}

export interface PortfolioRiskRadarPoint {
  axis: string;
  key: 'leverage' | 'slRisk' | 'concentration' | 'altExposure' | 'marginUsage' | 'overallScore';
  score: number;
  safeThreshold: number;
  rawDisplay: string;
  safeDisplay: string;
}

export interface PortfolioRiskRadarSummary {
  axes: PortfolioRiskRadarPoint[];
  severityLabel: 'THẤP' | 'TRUNG BÌNH' | 'CAO';
  severityTone: 'emerald' | 'amber' | 'rose';
  slRiskPct: number;
  marginUsagePct: number;
}

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(100, Math.max(0, Math.round(v)));
}

export function computePortfolioRiskRadarAxes(
  riskSummary: PortfolioRiskSummary,
  accountEquityUsd: number
): PortfolioRiskRadarSummary {
  const safeEquity = Number.isFinite(accountEquityUsd) && accountEquityUsd > 0 ? accountEquityUsd : 0;
  const slRiskPct = safeEquity > 0 ? Number(((riskSummary.totalRiskAtSlUsd / safeEquity) * 100).toFixed(1)) : 0;
  const marginUsagePct = safeEquity > 0 ? Number(((riskSummary.totalMarginUsd / safeEquity) * 100).toFixed(1)) : 0;

  const overallScore = clampScore(riskSummary.portfolioRiskScore);
  const severityLabel: 'THẤP' | 'TRUNG BÌNH' | 'CAO' =
    overallScore >= 70 ? 'CAO' : overallScore >= 36 ? 'TRUNG BÌNH' : 'THẤP';
  const severityTone: 'emerald' | 'amber' | 'rose' =
    overallScore >= 70 ? 'rose' : overallScore >= 36 ? 'amber' : 'emerald';

  const axes: PortfolioRiskRadarPoint[] = [
    {
      axis: 'Đòn bẩy',
      key: 'leverage',
      score: clampScore((riskSummary.exposureRatio / 5) * 100),
      safeThreshold: 60, // 3.0x / 5.0x
      rawDisplay: `${riskSummary.exposureRatio.toFixed(2)}x`,
      safeDisplay: '≤ 3.00x',
    },
    {
      axis: 'Rủi ro SL',
      key: 'slRisk',
      score: clampScore((slRiskPct / 15) * 100),
      safeThreshold: 67, // 10% / 15%
      rawDisplay: `${slRiskPct.toFixed(1)}% vốn`,
      safeDisplay: '≤ 10.0% vốn',
    },
    {
      axis: 'Tập trung',
      key: 'concentration',
      score: clampScore(riskSummary.maxConcentrationPct),
      safeThreshold: 55,
      rawDisplay: `${riskSummary.maxConcentrationPct.toFixed(1)}% (${riskSummary.maxConcentrationSymbol})`,
      safeDisplay: '≤ 55.0%',
    },
    {
      axis: 'Tỷ trọng Alt',
      key: 'altExposure',
      score: clampScore(riskSummary.altExposurePct),
      safeThreshold: 45,
      rawDisplay: `${riskSummary.altExposurePct.toFixed(1)}%`,
      safeDisplay: '≤ 45.0%',
    },
    {
      axis: 'Ký quỹ',
      key: 'marginUsage',
      score: clampScore(marginUsagePct),
      safeThreshold: 50,
      rawDisplay: `${marginUsagePct.toFixed(1)}% vốn`,
      safeDisplay: '≤ 50.0% vốn',
    },
    {
      axis: 'Tổng rủi ro',
      key: 'overallScore',
      score: overallScore,
      safeThreshold: 60,
      rawDisplay: `${overallScore}/100`,
      safeDisplay: '≤ 60/100',
    },
  ];

  return {
    axes,
    severityLabel,
    severityTone,
    slRiskPct,
    marginUsagePct,
  };
}

