import {
  ConfidenceBreakdown,
  SignalQualityTier,
  Timeframe,
  TradingSignal,
} from './types';

export type SignalDirectionFilter = 'ALL' | 'LONG' | 'SHORT' | 'WAIT';
export type SignalQualityFilter = 'ALL' | SignalQualityTier;
export type SignalStatusFilter =
  | 'ALL'
  | 'ACTIVE'
  | 'PENDING'
  | 'HIT_TP'
  | 'HIT_SL'
  | 'CANCELLED';
export type SignalTimeframeFilter = 'ALL' | Timeframe;
export type SignalSortBy = 'NEWEST' | 'HIGHEST_CONFIDENCE' | 'HIGHEST_RR' | 'BEST_MFE';

export interface SignalFilterCriteria {
  direction: SignalDirectionFilter;
  tier: SignalQualityFilter;
  status: SignalStatusFilter;
  timeframe: SignalTimeframeFilter;
  search: string;
  sortBy: SignalSortBy;
}

export interface SignalLedgerSummary {
  totalSignals: number;
  directionalSignals: number;
  longCount: number;
  shortCount: number;
  waitCount: number;
  activeCount: number;
  pendingCount: number;
  tpHitCount: number;
  slHitCount: number;
  cancelledCount: number;
  calibratedCount: number;
  highTierCount: number;
  avgConfidence: number;
  avgRiskReward: number;
  avgMfePct: number;
  avgMaePct: number;
  avgAgreeingAgents: number;
  bestMfeSignal: { symbol: string; mfePct: number; direction: TradingSignal['direction'] } | null;
}

export interface SignalPriceLadder {
  currentPrice: number;
  entryMid: number;
  isBullish: boolean;
  inEntryZone: boolean;
  slPct: number;
  entryMinPct: number;
  entryMaxPct: number;
  entryMidPct: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  currentPct: number;
  distToEntryPct: number;
  distToTp1Pct: number;
  distToSlPct: number;
}

export interface ConfidenceFactorRow {
  key: keyof ConfidenceBreakdown;
  labelVi: string;
  value: number;
  maxPoints: number;
  isPenalty: boolean;
}

export interface DirectionBreakdownRow {
  direction: 'LONG' | 'SHORT' | 'WAIT';
  label: string;
  count: number;
  avgConfidence: number;
  avgRiskReward: number;
  avgMfePct: number;
  avgMaePct: number;
}

export interface TierBreakdownRow {
  tier: SignalQualityTier;
  count: number;
  avgConfidence: number;
  avgRiskReward: number;
  avgMfePct: number;
}

export interface SignalChartPoint {
  name: string;
  symbol: string;
  timeframe: string;
  direction: string;
  confidence: number;
  riskReward: number;
  mfePct: number;
  maePct: number;
}

export function classifySignalStatusCategory(
  status: TradingSignal['status']
): Exclude<SignalStatusFilter, 'ALL'> {
  if (status === 'Đang hoạt động' || status === 'Mới phát hiện') return 'ACTIVE';
  if (status === 'Chờ xác nhận') return 'PENDING';
  if (status === 'TP1 đạt' || status === 'TP2 đạt' || status === 'TP3 đạt') return 'HIT_TP';
  if (status === 'SL đạt') return 'HIT_SL';
  return 'CANCELLED';
}

export function computeSignalLedgerSummary(signals: TradingSignal[]): SignalLedgerSummary {
  if (signals.length === 0) {
    return {
      totalSignals: 0,
      directionalSignals: 0,
      longCount: 0,
      shortCount: 0,
      waitCount: 0,
      activeCount: 0,
      pendingCount: 0,
      tpHitCount: 0,
      slHitCount: 0,
      cancelledCount: 0,
      calibratedCount: 0,
      highTierCount: 0,
      avgConfidence: 0,
      avgRiskReward: 0,
      avgMfePct: 0,
      avgMaePct: 0,
      avgAgreeingAgents: 0,
      bestMfeSignal: null,
    };
  }

  let longCount = 0;
  let shortCount = 0;
  let waitCount = 0;
  let activeCount = 0;
  let pendingCount = 0;
  let tpHitCount = 0;
  let slHitCount = 0;
    let cancelledCount = 0;
    let calibratedCount = 0;
    let highTierCount = 0;
    let sumConf = 0;
    let sumRR = 0;
    let rrCount = 0;
    let sumMfe = 0;
    let sumMae = 0;
    let sumAgents = 0;
    let bestMfeSignal: SignalLedgerSummary['bestMfeSignal'] = null;

    for (const s of signals) {
      if (s.direction === 'LONG') longCount += 1;
      else if (s.direction === 'SHORT') shortCount += 1;
      else waitCount += 1;

      const cat = classifySignalStatusCategory(s.status);
      if (cat === 'ACTIVE') activeCount += 1;
      else if (cat === 'PENDING') pendingCount += 1;
      else if (cat === 'HIT_TP') tpHitCount += 1;
      else if (cat === 'HIT_SL') slHitCount += 1;
      else cancelledCount += 1;

      if (s.isModelCalibrated) {
        calibratedCount += 1;
      }
      if (s.qualityTier === 'S3' || s.qualityTier === 'S4') {
        highTierCount += 1;
      }

    sumConf += Number.isFinite(s.confidenceScore) ? s.confidenceScore : 0;
    if (Number.isFinite(s.riskReward) && s.riskReward > 0) {
      sumRR += s.riskReward;
      rrCount += 1;
    }
    const mfe = Number.isFinite(s.mfePct) ? s.mfePct : 0;
    const mae = Number.isFinite(s.maePct) ? s.maePct : 0;
    sumMfe += mfe;
    sumMae += mae;
    sumAgents += Number.isFinite(s.agreeingAgents) ? s.agreeingAgents : 0;

    if (!bestMfeSignal || mfe > bestMfeSignal.mfePct) {
      bestMfeSignal = { symbol: s.symbol, mfePct: mfe, direction: s.direction };
    }
  }

  const total = signals.length;
  return {
    totalSignals: total,
    directionalSignals: longCount + shortCount,
    longCount,
    shortCount,
    waitCount,
    activeCount,
    pendingCount,
    tpHitCount,
    slHitCount,
    cancelledCount,
    calibratedCount,
    highTierCount,
    avgConfidence: Math.round((sumConf / total) * 10) / 10,
    avgRiskReward: rrCount > 0 ? Math.round((sumRR / rrCount) * 100) / 100 : 0,
    avgMfePct: Math.round((sumMfe / total) * 100) / 100,
    avgMaePct: Math.round((sumMae / total) * 100) / 100,
    avgAgreeingAgents: Math.round((sumAgents / total) * 10) / 10,
    bestMfeSignal,
  };
}

export interface SignalTelemetrySummary {
  inEntryZoneCount: number;
  inProfitCount: number;
  avgLivePnlPct: number;
}

export function computeSignalTelemetrySummary(
  signals: TradingSignal[],
  priceMap: Record<string, number>
): SignalTelemetrySummary {
  let inEntryZoneCount = 0;
  let inProfitCount = 0;
  let sumPnl = 0;
  let activeCount = 0;

  for (const s of signals) {
    if (s.direction !== 'LONG' && s.direction !== 'SHORT') continue;
    const cat = classifySignalStatusCategory(s.status);
    if (cat === 'HIT_SL' || cat === 'CANCELLED') continue;

    const livePrice = priceMap[s.symbol] || s.lastCheckedPrice || s.referencePrice;
    if (!Number.isFinite(livePrice) || livePrice <= 0) continue;

    const entryMin = Math.min(s.entryZone.min, s.entryZone.max);
    const entryMax = Math.max(s.entryZone.min, s.entryZone.max);
    const entryMid = (entryMin + entryMax) / 2;
    if (livePrice >= entryMin * 0.998 && livePrice <= entryMax * 1.002) {
      inEntryZoneCount += 1;
    }

    if (cat === 'ACTIVE' || cat === 'HIT_TP') {
      const anchor = s.referencePrice > 0 ? s.referencePrice : entryMid;
      const pnlPct =
        s.direction === 'LONG'
          ? ((livePrice - anchor) / anchor) * 100
          : ((anchor - livePrice) / anchor) * 100;
      sumPnl += pnlPct;
      activeCount += 1;
      if (pnlPct > 0) inProfitCount += 1;
    }
  }

  return {
    inEntryZoneCount,
    inProfitCount,
    avgLivePnlPct: activeCount > 0 ? Number((sumPnl / activeCount).toFixed(2)) : 0,
  };
}

export function filterAndSortSignals(
  signals: TradingSignal[],
  criteria: SignalFilterCriteria
): TradingSignal[] {
  const q = criteria.search.trim().toLowerCase();

  const filtered = signals.filter((s) => {
    if (criteria.direction === 'LONG' && s.direction !== 'LONG') return false;
    if (criteria.direction === 'SHORT' && s.direction !== 'SHORT') return false;
    if (
      criteria.direction === 'WAIT' &&
      s.direction !== 'WAIT' &&
      s.direction !== 'NO TRADE' &&
      s.direction !== 'HIGH RISK' &&
      s.direction !== 'DATA INSUFFICIENT'
    ) {
      return false;
    }

    if (criteria.tier !== 'ALL' && s.qualityTier !== criteria.tier) return false;

    if (
      criteria.status !== 'ALL' &&
      classifySignalStatusCategory(s.status) !== criteria.status
    ) {
      return false;
    }

    if (criteria.timeframe !== 'ALL' && s.timeframe !== criteria.timeframe) return false;

    if (q.length > 0) {
      const hay = `${s.symbol} ${s.asset} ${s.strategyName} ${s.mainThesis}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (criteria.sortBy === 'HIGHEST_CONFIDENCE') {
      if (b.confidenceScore !== a.confidenceScore) return b.confidenceScore - a.confidenceScore;
    } else if (criteria.sortBy === 'HIGHEST_RR') {
      if (b.riskReward !== a.riskReward) return b.riskReward - a.riskReward;
    } else if (criteria.sortBy === 'BEST_MFE') {
      if (b.mfePct !== a.mfePct) return b.mfePct - a.mfePct;
    }
    return b.detectedAt - a.detectedAt;
  });

  return sorted;
}

const clampPct = (val: number, min = 2, max = 98): number =>
  Math.max(min, Math.min(max, Math.round(val * 10) / 10));

export function computeSignalPriceLadder(
  signal: TradingSignal,
  livePrice?: number
): SignalPriceLadder {
  const currentPrice =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : signal.lastCheckedPrice > 0
      ? signal.lastCheckedPrice
      : signal.referencePrice;

  const entryMin = Math.min(signal.entryZone.min, signal.entryZone.max);
  const entryMax = Math.max(signal.entryZone.min, signal.entryZone.max);
  const entryMid = (entryMin + entryMax) / 2;

  const isShort = signal.direction === 'SHORT';
  const isBullish = !isShort;

  const sl = signal.stopLoss;
  const tp3 = signal.takeProfit3 || signal.takeProfit2 || signal.takeProfit1;

  // Map axis consistently from Stop Loss (left ~6%) to TP3 (right ~94%)
  const toAxisPct = (price: number): number => {
    if (!Number.isFinite(price) || !Number.isFinite(sl) || !Number.isFinite(tp3)) return 50;
    const span = isBullish ? tp3 - sl : sl - tp3;
    if (Math.abs(span) < 1e-12) return 50;
    const ratio = isBullish ? (price - sl) / span : (sl - price) / span;
    return clampPct(6 + ratio * 88);
  };

  const eMinPct = toAxisPct(entryMin);
  const eMaxPct = toAxisPct(entryMax);

  const safeDiv = (num: number, den: number): number =>
    den > 0 ? Math.round((num / den) * 10000) / 100 : 0;

  const distToEntryPct = safeDiv(currentPrice - entryMid, entryMid);
  const distToTp1Pct = isBullish
    ? safeDiv(signal.takeProfit1 - currentPrice, currentPrice)
    : safeDiv(currentPrice - signal.takeProfit1, currentPrice);
  const distToSlPct = isBullish
    ? safeDiv(currentPrice - sl, currentPrice)
    : safeDiv(sl - currentPrice, currentPrice);

  const inEntryZone = currentPrice >= entryMin && currentPrice <= entryMax;

  return {
    currentPrice,
    entryMid,
    isBullish,
    inEntryZone,
    slPct: toAxisPct(sl),
    entryMinPct: Math.min(eMinPct, eMaxPct),
    entryMaxPct: Math.max(eMinPct, eMaxPct),
    entryMidPct: toAxisPct(entryMid),
    tp1Pct: toAxisPct(signal.takeProfit1),
    tp2Pct: toAxisPct(signal.takeProfit2),
    tp3Pct: toAxisPct(tp3),
    currentPct: toAxisPct(currentPrice),
    distToEntryPct,
    distToTp1Pct,
    distToSlPct,
  };
}

export function getConfidenceFactorRows(breakdown: ConfidenceBreakdown): ConfidenceFactorRow[] {
  return [
    { key: 'dataQuality', labelVi: 'Chất lượng dữ liệu', value: breakdown.dataQuality, maxPoints: 15, isPenalty: false },
    { key: 'multiTimeframe', labelVi: 'Đa khung thời gian', value: breakdown.multiTimeframe, maxPoints: 15, isPenalty: false },
    { key: 'technicalStructure', labelVi: 'Cấu trúc kỹ thuật', value: breakdown.technicalStructure, maxPoints: 20, isPenalty: false },
    { key: 'quantitativeEvidence', labelVi: 'Định lượng (Quant)', value: breakdown.quantitativeEvidence, maxPoints: 15, isPenalty: false },
    { key: 'liquidityEvidence', labelVi: 'Thanh khoản (SMC)', value: breakdown.liquidityEvidence, maxPoints: 15, isPenalty: false },
    { key: 'derivativesConfirmation', labelVi: 'Phái sinh (OI/Funding)', value: breakdown.derivativesConfirmation, maxPoints: 10, isPenalty: false },
    { key: 'sentimentMacro', labelVi: 'Tâm lý & Vĩ mô', value: breakdown.sentimentMacro, maxPoints: 10, isPenalty: false },
    { key: 'contrarianPenalty', labelVi: 'Phạt phản biện', value: breakdown.contrarianPenalty, maxPoints: 20, isPenalty: true },
    { key: 'riskGateAdjustment', labelVi: 'Điều chỉnh Risk Gate', value: breakdown.riskGateAdjustment, maxPoints: 25, isPenalty: breakdown.riskGateAdjustment < 0 },
  ];
}

export function computePerformanceChartsData(signals: TradingSignal[]): {
  directionBreakdown: DirectionBreakdownRow[];
  tierBreakdown: TierBreakdownRow[];
  signalSeries: SignalChartPoint[];
} {
  const dirGroups: Record<'LONG' | 'SHORT' | 'WAIT', TradingSignal[]> = {
    LONG: [],
    SHORT: [],
    WAIT: [],
  };

  const tierOrder: SignalQualityTier[] = ['S4', 'S3', 'S2', 'S1', 'S0'];
  const tierGroups: Record<SignalQualityTier, TradingSignal[]> = {
    S4: [],
    S3: [],
    S2: [],
    S1: [],
    S0: [],
  };

  for (const s of signals) {
    if (s.direction === 'LONG') dirGroups.LONG.push(s);
    else if (s.direction === 'SHORT') dirGroups.SHORT.push(s);
    else dirGroups.WAIT.push(s);

    if (tierGroups[s.qualityTier]) {
      tierGroups[s.qualityTier].push(s);
    }
  }

  const avgOf = (arr: TradingSignal[], pick: (s: TradingSignal) => number, decimals = 2): number => {
    if (arr.length === 0) return 0;
    const sum = arr.reduce((acc, s) => acc + (Number.isFinite(pick(s)) ? pick(s) : 0), 0);
    const factor = 10 ** decimals;
    return Math.round((sum / arr.length) * factor) / factor;
  };

  const directionBreakdown: DirectionBreakdownRow[] = [
    {
      direction: 'LONG',
      label: 'LONG',
      count: dirGroups.LONG.length,
      avgConfidence: avgOf(dirGroups.LONG, (s) => s.confidenceScore, 1),
      avgRiskReward: avgOf(dirGroups.LONG, (s) => s.riskReward, 2),
      avgMfePct: avgOf(dirGroups.LONG, (s) => s.mfePct, 2),
      avgMaePct: avgOf(dirGroups.LONG, (s) => s.maePct, 2),
    },
    {
      direction: 'SHORT',
      label: 'SHORT',
      count: dirGroups.SHORT.length,
      avgConfidence: avgOf(dirGroups.SHORT, (s) => s.confidenceScore, 1),
      avgRiskReward: avgOf(dirGroups.SHORT, (s) => s.riskReward, 2),
      avgMfePct: avgOf(dirGroups.SHORT, (s) => s.mfePct, 2),
      avgMaePct: avgOf(dirGroups.SHORT, (s) => s.maePct, 2),
    },
    {
      direction: 'WAIT',
      label: 'WAIT / NO TRADE',
      count: dirGroups.WAIT.length,
      avgConfidence: avgOf(dirGroups.WAIT, (s) => s.confidenceScore, 1),
      avgRiskReward: avgOf(dirGroups.WAIT, (s) => s.riskReward, 2),
      avgMfePct: avgOf(dirGroups.WAIT, (s) => s.mfePct, 2),
      avgMaePct: avgOf(dirGroups.WAIT, (s) => s.maePct, 2),
    },
  ];

  const tierBreakdown: TierBreakdownRow[] = tierOrder.map((tier) => {
    const items = tierGroups[tier];
    return {
      tier,
      count: items.length,
      avgConfidence: avgOf(items, (s) => s.confidenceScore, 1),
      avgRiskReward: avgOf(items, (s) => s.riskReward, 2),
      avgMfePct: avgOf(items, (s) => s.mfePct, 2),
    };
  });

  const chronological = [...signals]
    .sort((a, b) => a.detectedAt - b.detectedAt)
    .slice(-12);

  const signalSeries: SignalChartPoint[] = chronological.map((s) => ({
    name: `${s.symbol.replace('USDT', '')} ${s.timeframe.toUpperCase()}`,
    symbol: s.symbol,
    timeframe: s.timeframe,
    direction: s.direction,
    confidence: s.confidenceScore,
    riskReward: s.riskReward,
    mfePct: s.mfePct,
    maePct: s.maePct,
  }));

  return { directionBreakdown, tierBreakdown, signalSeries };
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatSignalsToCsv(signals: TradingSignal[]): string {
  const headers = [
    'Signal ID',
    'Symbol',
    'Timeframe',
    'Direction',
    'Quality Tier',
    'Status',
    'Detected At (ISO)',
    'Reference Price',
    'Entry Min',
    'Entry Max',
    'Stop Loss',
    'TP1',
    'TP2',
    'TP3',
    'Risk Reward',
    'Confidence Score',
    'MFE %',
    'MAE %',
    'Risk Gate Verdict',
    'Strategy Name',
  ];

  const rows = signals.map((s) =>
    [
      s.signalId,
      s.symbol,
      s.timeframe,
      s.direction,
      s.qualityTier,
      s.status,
      new Date(s.detectedAt).toISOString(),
      s.referencePrice,
      s.entryZone.min,
      s.entryZone.max,
      s.stopLoss,
      s.takeProfit1,
      s.takeProfit2,
      s.takeProfit3,
      s.riskReward,
      s.confidenceScore,
      s.mfePct,
      s.maePct,
      s.riskGateVerdict,
      s.strategyName,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
}

export interface ChronologicalOosCalibrationResult {
  totalMatchingOutcomes: number;
  oosSampleCount: number;
  isOutOfSampleCalibrated: boolean;
  calibrationStatus: 'CALIBRATED_OOS' | 'NOT_CALIBRATED';
  modelVersionMatched: string | null;
  timeframeMatched: Timeframe | null;
  historicalStrategyWinRatePct: number | null;
  calibratedWinProbabilityPct: number | null;
  oosBrierScore: number | null;
  oosLogLoss: number | null;
  oosEcePct: number | null;
  calibrationNotice: string;
}

export function computeChronologicalOosCalibration(
  signals: TradingSignal[],
  opts?: {
    timeframe?: Timeframe;
    modelVersion?: string;
    candidateProbabilityPct?: number;
    minPrefixTrain?: number;
    minOosOutcomes?: number;
  }
): ChronologicalOosCalibrationResult {
  const minPrefixTrain = Math.max(10, opts?.minPrefixTrain ?? 20);
  const minOosOutcomes = Math.max(30, opts?.minOosOutcomes ?? 30);
  const targetModel = opts?.modelVersion?.trim() || null;
  const targetTf = opts?.timeframe || null;

  const matchingClosed = signals
    .filter((s) => {
      if (s.direction !== 'LONG' && s.direction !== 'SHORT') return false;
      if (
        s.status !== 'TP1 đạt' &&
        s.status !== 'TP2 đạt' &&
        s.status !== 'TP3 đạt' &&
        s.status !== 'SL đạt'
      ) {
        return false;
      }
      if (targetTf && s.timeframe !== targetTf) return false;
      if (targetModel && (s.modelVersion || 'NEXUS-QUANT-2.0') !== targetModel) return false;
      return true;
    })
    .sort((a, b) => a.detectedAt - b.detectedAt);

  const totalMatchingOutcomes = matchingClosed.length;
  if (totalMatchingOutcomes === 0) {
    return {
      totalMatchingOutcomes: 0,
      oosSampleCount: 0,
      isOutOfSampleCalibrated: false,
      calibrationStatus: 'NOT_CALIBRATED',
      modelVersionMatched: targetModel,
      timeframeMatched: targetTf,
      historicalStrategyWinRatePct: null,
      calibratedWinProbabilityPct: null,
      oosBrierScore: null,
      oosLogLoss: null,
      oosEcePct: null,
      calibrationNotice: `NOT CALIBRATED — chưa có dữ liệu đóng lệnh Out-of-Sample khớp khung ${targetTf ?? 'ALL'} (${targetModel ?? 'ANY'}).`,
    };
  }

  const winsTotal = matchingClosed.filter((s) => s.status !== 'SL đạt').length;
  const historicalStrategyWinRatePct = Number(((winsTotal / totalMatchingOutcomes) * 100).toFixed(1));

  if (totalMatchingOutcomes < minPrefixTrain + minOosOutcomes) {
    return {
      totalMatchingOutcomes,
      oosSampleCount: Math.max(0, totalMatchingOutcomes - minPrefixTrain),
      isOutOfSampleCalibrated: false,
      calibrationStatus: 'NOT_CALIBRATED',
      modelVersionMatched: targetModel,
      timeframeMatched: targetTf,
      historicalStrategyWinRatePct,
      calibratedWinProbabilityPct: null,
      oosBrierScore: null,
      oosLogLoss: null,
      oosEcePct: null,
      calibrationNotice: `NOT CALIBRATED — mới có ${totalMatchingOutcomes}/${minPrefixTrain + minOosOutcomes} mẫu đóng khớp ${targetTf ?? 'khung'} (${targetModel ?? 'model'}) cho kiểm định Out-of-Sample theo trình tự thời gian.`,
    };
  }

  const binSpecs = [
    { min: 0, max: 45 },
    { min: 45, max: 58 },
    { min: 58, max: 70 },
    { min: 70, max: 82 },
    { min: 82, max: 101 },
  ];
  const getBinIdx = (probPct: number) => {
    const idx = binSpecs.findIndex((b) => probPct >= b.min && probPct < b.max);
    return idx >= 0 ? idx : binSpecs.length - 1;
  };
  const getRawScore = (s: TradingSignal) => {
    const raw = s.forecastProbabilityPct ?? s.estimatedProbabilityPct ?? s.confidenceScore;
    return Math.max(5, Math.min(95, Number.isFinite(raw) ? raw : 50));
  };

  // Strict expanding-window chronological OOS evaluation:
  // outcome i is predicted using ONLY outcomes [0..i-1] (Bayesian Beta-smoothed bin calibration)
  let oosBrierSum = 0;
  let oosLogLossSum = 0;
  let oosCount = 0;
  const oosBuckets = binSpecs.map(() => ({ count: 0, predSum: 0, winSum: 0 }));

  const trainCounts = new Array<number>(binSpecs.length).fill(0);
  const trainWins = new Array<number>(binSpecs.length).fill(0);
  let totalTrainWins = 0;

  for (let i = 0; i < matchingClosed.length; i++) {
    const sig = matchingClosed[i];
    const y = sig.status === 'SL đạt' ? 0 : 1;
    const rawPct = getRawScore(sig);
    const bIdx = getBinIdx(rawPct);

    if (i >= minPrefixTrain) {
      const priorWeight = 8;
      const globalPrior = (totalTrainWins + 2) / (i + 4);
      const binWinRate =
        (trainWins[bIdx] + priorWeight * globalPrior) / (trainCounts[bIdx] + priorWeight);
      const pCal = Math.max(0.05, Math.min(0.95, binWinRate));

      oosBrierSum += Math.pow(pCal - y, 2);
      oosLogLossSum += -(y * Math.log(pCal) + (1 - y) * Math.log(1 - pCal));
      oosCount++;

      const pPct = pCal * 100;
      const oosBin = getBinIdx(pPct);
      oosBuckets[oosBin].count += 1;
      oosBuckets[oosBin].predSum += pPct;
      oosBuckets[oosBin].winSum += y * 100;
    }

    trainCounts[bIdx] += 1;
    trainWins[bIdx] += y;
    totalTrainWins += y;
  }

  let oosEceAccum = 0;
  for (const bucket of oosBuckets) {
    if (bucket.count === 0) continue;
    const avgPred = bucket.predSum / bucket.count;
    const actualWin = bucket.winSum / bucket.count;
    oosEceAccum += (bucket.count / Math.max(1, oosCount)) * Math.abs(actualWin - avgPred);
  }

  const oosBrierScore = Number((oosBrierSum / Math.max(1, oosCount)).toFixed(4));
  const oosLogLoss = Number((oosLogLossSum / Math.max(1, oosCount)).toFixed(4));
  const oosEcePct = Number(oosEceAccum.toFixed(2));

  // Require sufficient OOS count and bounded reliability error (ECE <= 18% and Brier <= 0.28)
  const passesReliability = oosCount >= minOosOutcomes && oosEcePct <= 18 && oosBrierScore <= 0.28;

  let calibratedWinProbabilityPct: number | null = null;
  if (passesReliability) {
    const queryProb = Math.max(
      5,
      Math.min(95, Number.isFinite(opts?.candidateProbabilityPct) ? opts!.candidateProbabilityPct! : 55)
    );
    const qBin = getBinIdx(queryProb);
    const globalPrior = (totalTrainWins + 2) / (matchingClosed.length + 4);
    const priorWeight = 8;
    const mapped =
      (trainWins[qBin] + priorWeight * globalPrior) / (trainCounts[qBin] + priorWeight);
    calibratedWinProbabilityPct = Number(Math.max(5, Math.min(95, mapped * 100)).toFixed(1));
  }

  return {
    totalMatchingOutcomes,
    oosSampleCount: oosCount,
    isOutOfSampleCalibrated: passesReliability,
    calibrationStatus: passesReliability ? 'CALIBRATED_OOS' : 'NOT_CALIBRATED',
    modelVersionMatched: targetModel,
    timeframeMatched: targetTf,
    historicalStrategyWinRatePct,
    calibratedWinProbabilityPct,
    oosBrierScore,
    oosLogLoss,
    oosEcePct,
    calibrationNotice: passesReliability
      ? `Đã hiệu chuẩn Out-of-Sample theo thời gian (${oosCount} mẫu OOS khớp ${targetTf ?? 'khung'}, ECE ${oosEcePct}%, Brier ${oosBrierScore}).`
      : `NOT CALIBRATED — sai số OOS chưa đạt ngưỡng tin cậy (OOS n=${oosCount}, ECE=${oosEcePct}%, Brier=${oosBrierScore}).`,
  };
}

export function computeCalibrationMetrics(signals: TradingSignal[]): {
  sampleCount: number;
  oosSampleCount: number;
  calibrationStatus: 'READY' | 'NOT_CALIBRATED' | 'INSUFFICIENT_SAMPLE';
  isOutOfSampleCalibrated: boolean;
  calibratedWinProbabilityPct: number | null;
  calibrationNotice: string;
  brierScore: number | null;
  logLoss: number | null;
  ecePct: number | null;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  recoveryFactor: number;
  reliabilityBins: Array<{
    label: string;
    predictedCenterPct: number;
    actualWinRatePct: number;
    count: number;
  }>;
} {
  const closedDirectional = signals.filter(
    (s) =>
      (s.direction === 'LONG' || s.direction === 'SHORT') &&
      (s.status === 'TP1 đạt' || s.status === 'TP2 đạt' || s.status === 'TP3 đạt' || s.status === 'SL đạt')
  );

  const sampleCount = closedDirectional.length;
  const binSpecs = [
    { label: '0–40%', min: 0, max: 40 },
    { label: '40–55%', min: 40, max: 55 },
    { label: '55–70%', min: 55, max: 70 },
    { label: '70–85%', min: 70, max: 85 },
    { label: '85–100%', min: 85, max: 101 },
  ];

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      oosSampleCount: 0,
      calibrationStatus: 'INSUFFICIENT_SAMPLE',
      isOutOfSampleCalibrated: false,
      calibratedWinProbabilityPct: null,
      calibrationNotice: 'NOT CALIBRATED — chưa có tín hiệu đã đóng để kiểm định.',
      brierScore: null,
      logLoss: null,
      ecePct: null,
      winRatePct: 0,
      profitFactor: 0,
      expectancyR: 0,
      recoveryFactor: 0,
      reliabilityBins: binSpecs.map((b) => ({
        label: b.label,
        predictedCenterPct: Number(((b.min + Math.min(100, b.max)) / 2).toFixed(1)),
        actualWinRatePct: 0,
        count: 0,
      })),
    };
  }

  let brierSum = 0;
  let logLossSum = 0;
  let winCount = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let totalR = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;

  const binBuckets = binSpecs.map(() => ({ count: 0, predSum: 0, winSum: 0 }));
  const chronological = [...closedDirectional].sort((a, b) => a.detectedAt - b.detectedAt);

  for (const s of chronological) {
    const isWin = s.status !== 'SL đạt';
    const y = isWin ? 1 : 0;
    const rawProb = s.calibratedWinProbabilityPct ?? s.forecastProbabilityPct ?? s.estimatedProbabilityPct ?? s.confidenceScore;
    const p = Math.max(0.01, Math.min(0.99, (Number.isFinite(rawProb) ? rawProb : 50) / 100));

    brierSum += Math.pow(p - y, 2);
    logLossSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    if (isWin) winCount++;

    const fallbackR =
      s.status === 'TP3 đạt'
        ? Math.max(1.5, (s.riskReward || 2.4) * 1.35)
        : s.status === 'TP2 đạt'
        ? Math.max(1.2, s.riskReward || 2.0)
        : s.status === 'TP1 đạt'
        ? Math.max(1.0, (s.riskReward || 1.8) * 0.7)
        : -1.0;
    const r = typeof s.realizedNetR === 'number' && Number.isFinite(s.realizedNetR) ? s.realizedNetR : fallbackR;

    totalR += r;
    if (r > 0) grossWinR += r;
    else grossLossR += Math.abs(r);

    cumR += r;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;

    const pPct = p * 100;
    const bIdx = binSpecs.findIndex((b) => pPct >= b.min && pPct < b.max);
    const safeIdx = bIdx >= 0 ? bIdx : binBuckets.length - 1;
    binBuckets[safeIdx].count += 1;
    binBuckets[safeIdx].predSum += pPct;
    binBuckets[safeIdx].winSum += y * 100;
  }

  let eceAccum = 0;
  const reliabilityBins = binSpecs.map((spec, idx) => {
    const bucket = binBuckets[idx];
    if (bucket.count === 0) {
      return {
        label: spec.label,
        predictedCenterPct: Number(((spec.min + Math.min(100, spec.max)) / 2).toFixed(1)),
        actualWinRatePct: 0,
        count: 0,
      };
    }
    const avgPred = bucket.predSum / bucket.count;
    const actualWin = bucket.winSum / bucket.count;
    eceAccum += (bucket.count / sampleCount) * Math.abs(actualWin - avgPred);
    return {
      label: spec.label,
      predictedCenterPct: Number(avgPred.toFixed(1)),
      actualWinRatePct: Number(actualWin.toFixed(1)),
      count: bucket.count,
    };
  });

  const oosCheck = computeChronologicalOosCalibration(chronological);
  const profitFactor = grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(2)) : grossWinR > 0 ? 99 : 0;
  const recoveryFactor = maxDdR > 0 ? Number((totalR / maxDdR).toFixed(2)) : totalR > 0 ? 99 : 0;

  return {
    sampleCount,
    oosSampleCount: oosCheck.oosSampleCount,
    calibrationStatus: oosCheck.isOutOfSampleCalibrated
      ? 'READY'
      : sampleCount >= 10
      ? 'NOT_CALIBRATED'
      : 'INSUFFICIENT_SAMPLE',
    isOutOfSampleCalibrated: oosCheck.isOutOfSampleCalibrated,
    calibratedWinProbabilityPct: oosCheck.calibratedWinProbabilityPct,
    calibrationNotice: oosCheck.calibrationNotice,
    brierScore: Number((brierSum / sampleCount).toFixed(4)),
    logLoss: Number((logLossSum / sampleCount).toFixed(4)),
    ecePct: Number(eceAccum.toFixed(2)),
    winRatePct: Number(((winCount / sampleCount) * 100).toFixed(1)),
    profitFactor,
    expectancyR: Number((totalR / sampleCount).toFixed(2)),
    recoveryFactor,
    reliabilityBins,
  };
}

