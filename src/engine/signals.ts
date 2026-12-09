import { normalizeAgentVoteCounts } from './agentReconciliation';
import { OrderBookMicrostructureAnalysis } from './orderbookDepth';
import {
  CoinQualityAssessment,
  ConfidenceBreakdown,
  CvdAndLiquidationOverview,
  DataQualityReport,
  LiquidityMetrics,
  LiquiditySweepDetection,
  MacroContextSummary,
  MarketRegimeType,
  MarketTicker,
  QuantMetrics,
  SignalDirection,
  SignalQualityTier,
  TechnicalMetrics,
  Timeframe,
  TradingSignal,
} from './types';

export interface SignalBuildInput {
  ticker: MarketTicker;
  timeframe: Timeframe;
  primaryTech: TechnicalMetrics;
  higherTech?: TechnicalMetrics;
  quant: QuantMetrics;
  liquidity: LiquidityMetrics;
  dataQuality: DataQualityReport;
  fearGreedValue: number | null;
  macroContext?: MacroContextSummary | null;
  cvdLiquidation?: CvdAndLiquidationOverview | null;
  coinQuality?: CoinQualityAssessment | null;
  microstructure?: OrderBookMicrostructureAnalysis | null;
  sweepSignal?: LiquiditySweepDetection | null;
  marketRegime?: MarketRegimeType;
  candleCloseTime?: number;
  verifiedBacktestSample?: number;
  verifiedBacktestWinRate?: number;
  oosCalibration?: {
    isOutOfSampleCalibrated: boolean;
    oosSampleCount: number;
    modelVersionMatched?: string | null;
    timeframeMatched?: Timeframe | null;
    historicalStrategyWinRatePct?: number | null;
    calibratedWinProbabilityPct: number | null;
    calibrationNotice?: string;
  } | null;
  aiDirectionOverride?: SignalDirection;
  aiMainThesis?: string;
  aiContrarianThesis?: string;
  aiAgreeingAgents?: number;
  aiOpposingAgents?: number;
  aiConfirmations?: string[];
  aiInvalidations?: string[];
}

export function buildDeterministicSignal(input: SignalBuildInput): TradingSignal {
  const {
    ticker,
    timeframe,
    primaryTech,
    higherTech,
    quant,
    liquidity,
    dataQuality,
    fearGreedValue,
  } = input;

  const price = ticker.price || primaryTech.currentPrice;
  const now = Date.now();
  const modelVersion = 'NEXUS-QUANT-2.0';
  const signalId = `SIG-${ticker.baseAsset}-${timeframe.toUpperCase()}-${now.toString(36).toUpperCase()}`;
  const candleConfirmationStatus = dataQuality.candleConfirmationStatus ?? 'PREVIEW_ONLY';
  const integrityUnverified =
    dataQuality.status === 'ERROR' ||
    dataQuality.statusLevel === 'INVALID' ||
    dataQuality.statusLevel === 'OFFLINE' ||
    dataQuality.isStale ||
    price <= 0 ||
    dataQuality.completenessPct < 60 ||
    dataQuality.isIntegrityVerified === false ||
    (typeof dataQuality.crossExchangeSpreadBps === 'number' && dataQuality.crossExchangeSpreadBps > 150);

  // Fail-safe on bad, stale, corrupt, or cross-exchange-divergent data
  if (integrityUnverified) {
    return {
      signalId,
      strategyId: 'STR-FAILSAFE',
      strategyName: 'Bảo vệ Chất lượng Dữ liệu (Fail-Safe)',
      asset: ticker.baseAsset,
      symbol: ticker.symbol,
      exchange: ticker.exchange,
      detectedAt: now,
      referencePrice: price,
      direction: 'DATA INSUFFICIENT',
      timeframe,
      entryZone: { min: price, max: price },
      stopLoss: price,
      takeProfit1: price,
      takeProfit2: price,
      takeProfit3: price,
      riskReward: 0,
      grossRiskReward: 0,
      netRiskReward: 0,
      estimatedCostPct: 0,
      riskLevel: 'RẤT CAO',
      estimatedProbabilityPct: 0,
      trendContinuationFreqPct: 0,
      historicalWinRatePct: null,
      forecastProbabilityPct: null,
      calibratedWinProbabilityPct: null,
      confidenceScore: 0,
      confidenceBreakdown: {
        dataQuality: 0,
        multiTimeframe: 0,
        technicalStructure: 0,
        quantitativeEvidence: 0,
        liquidityEvidence: 0,
        derivativesConfirmation: 0,
        sentimentMacro: 0,
        contrarianPenalty: 0,
        riskGateAdjustment: -100,
      },
      qualityTier: 'S0',
      isModelCalibrated: false,
      calibrationStatus: 'NOT_CALIBRATED',
      calibrationNotice: 'NOT CALIBRATED / CHƯA ĐƯỢC KIỂM ĐỊNH — DỮ LIỆU KHÔNG ĐỦ HOẶC BỊ LỖI TOÀN VẸN',
      sampleSize: quant.sampleSize,
      agreeingAgents: 0,
      opposingAgents: 15,
      mainThesis: 'Dữ liệu thị trường đang thiếu, trễ hoặc chưa xác minh được tính toàn vẹn liên sàn. Hệ thống chặn phát hành tín hiệu.',
      contrarianThesis: 'Không thể giao dịch khi tính toàn vẹn dữ liệu chưa được xác minh.',
      confirmationConditions: ['Khôi phục kết nối API sàn với độ trễ < 30 giây và không có bất thường giá'],
      invalidationConditions: ['Dữ liệu tiếp tục gián đoạn hoặc sai lệch liên sàn'],
      riskGateVerdict: 'TẠM DỪNG PHÂN TÍCH',
      riskGateNotes: dataQuality.warnings.join('; ') || 'Chất lượng dữ liệu hoặc tính toàn vẹn không đạt ngưỡng an toàn.',
      status: 'Không đủ dữ liệu',
      dataFreshnessSec: dataQuality.freshnessSec,
      dataCompletenessPct: dataQuality.completenessPct,
      mfePct: 0,
      maePct: 0,
      lastCheckedPrice: price,
      lastCheckedAt: now,
      modelVersion,
      strategyVersion: 'STR-2.0',
      marketRegime: input.marketRegime,
      candleConfirmationStatus,
      candleCloseTime: input.candleCloseTime,
      dataTimestamp: dataQuality.fetchedAt,
      coinQuality: input.coinQuality ?? undefined,
    };
  }

  // Orthogonal evidence scoring & MTF role separation
  const techBias = primaryTech.trendScore; // -100..100
  const mtfScore = higherTech ? higherTech.trendScore : techBias * 0.7;
  const mtfAligned = Math.sign(techBias) === Math.sign(mtfScore) && Math.abs(mtfScore) > 15;
  const mtfConflict = Boolean(higherTech && Math.abs(mtfScore) >= 20 && Math.sign(techBias) !== Math.sign(mtfScore));

  let rawDir: 'LONG' | 'SHORT' | 'WAIT' = 'WAIT';
  if (techBias >= 24 && (!higherTech || mtfScore > -15)) rawDir = 'LONG';
  else if (techBias <= -24 && (!higherTech || mtfScore < 15)) rawDir = 'SHORT';

  // AI cannot unconditionally override deterministic direction against quantitative evidence / MTF
  let aiConflictDetected = false;
  if (input.aiDirectionOverride === 'WAIT' || input.aiDirectionOverride === 'NO TRADE') {
    rawDir = 'WAIT';
  } else if (input.aiDirectionOverride === 'LONG') {
    if (rawDir === 'LONG') {
      rawDir = 'LONG';
    } else if (rawDir === 'WAIT' && techBias >= 18 && (!higherTech || mtfScore > -10)) {
      rawDir = 'LONG';
    } else if (rawDir === 'SHORT') {
      aiConflictDetected = true;
      rawDir = 'WAIT';
    }
  } else if (input.aiDirectionOverride === 'SHORT') {
    if (rawDir === 'SHORT') {
      rawDir = 'SHORT';
    } else if (rawDir === 'WAIT' && techBias <= -18 && (!higherTech || mtfScore < 10)) {
      rawDir = 'SHORT';
    } else if (rawDir === 'LONG') {
      aiConflictDetected = true;
      rawDir = 'WAIT';
    }
  }

  const atr = Math.max(primaryTech.atr14, price * 0.004);
  const isLong = rawDir === 'LONG';
  const isShort = rawDir === 'SHORT';

  // Structure-aware Stop Loss & Structural + Cost-Adjusted Take Profits
  const nearestSupport = primaryTech.supportLevels[0];
  const nearestResistance = primaryTech.resistanceLevels[0];

  let entryMin = price * 0.997;
  let entryMax = price * 1.003;
  let stopLoss = isShort ? price + atr * 1.6 : price - atr * 1.6;
  let tp1 = isShort ? price - atr * 2.0 : price + atr * 2.0;
  let tp2 = isShort ? price - atr * 3.2 : price + atr * 3.2;
  let tp3 = isShort ? price - atr * 4.8 : price + atr * 4.8;

  if (isLong && nearestSupport && nearestSupport < price && price - nearestSupport < atr * 2.6) {
    stopLoss = nearestSupport - atr * 0.35;
    entryMax = price * 1.002;
    entryMin = Math.min(price * 0.999, Math.max(nearestSupport + atr * 0.15, price - atr * 0.45));
  } else if (isShort && nearestResistance && nearestResistance > price && nearestResistance - price < atr * 2.6) {
    stopLoss = nearestResistance + atr * 0.35;
    entryMin = price * 0.998;
    entryMax = Math.max(price * 1.001, Math.min(nearestResistance - atr * 0.15, price + atr * 0.45));
  }

  const midEntry = (entryMin + entryMax) / 2;
  const riskDist = Math.max(Math.abs(midEntry - stopLoss), price * 0.002);

  if (isLong) {
    const structAbove = [...primaryTech.resistanceLevels, ...liquidity.buySidePools]
      .filter((lvl) => Number.isFinite(lvl) && lvl > midEntry + riskDist * 1.15)
      .sort((a, b) => a - b);

    const tp1Struct = structAbove.find((lvl) => lvl >= midEntry + riskDist * 1.25 && lvl <= midEntry + riskDist * 2.1);
    tp1 = tp1Struct ? Math.max(midEntry + riskDist * 1.35, tp1Struct * 0.997) : midEntry + riskDist * 1.5;

    const tp2Struct = structAbove.find((lvl) => lvl > tp1 + riskDist * 0.35 && lvl <= midEntry + riskDist * 3.0);
    tp2 = tp2Struct ? Math.max(tp1 + riskDist * 0.55, tp2Struct * 0.997) : Math.max(tp1 + riskDist * 0.7, midEntry + riskDist * 2.4);

    const tp3Struct = structAbove.find((lvl) => lvl > tp2 + riskDist * 0.45 && lvl <= midEntry + riskDist * 4.5);
    tp3 = tp3Struct ? Math.max(tp2 + riskDist * 0.65, tp3Struct * 0.997) : Math.max(tp2 + riskDist * 0.9, midEntry + riskDist * 3.5);
  } else if (isShort) {
    const structBelow = [...primaryTech.supportLevels, ...liquidity.sellSidePools]
      .filter((lvl) => Number.isFinite(lvl) && lvl < midEntry - riskDist * 1.15 && lvl > 0)
      .sort((a, b) => b - a);

    const tp1Struct = structBelow.find((lvl) => lvl <= midEntry - riskDist * 1.25 && lvl >= midEntry - riskDist * 2.1);
    tp1 = tp1Struct ? Math.min(midEntry - riskDist * 1.35, tp1Struct * 1.003) : midEntry - riskDist * 1.5;

    const tp2Struct = structBelow.find((lvl) => lvl < tp1 - riskDist * 0.35 && lvl >= midEntry - riskDist * 3.0);
    tp2 = tp2Struct ? Math.min(tp1 - riskDist * 0.55, tp2Struct * 1.003) : Math.min(tp1 - riskDist * 0.7, midEntry - riskDist * 2.4);

    const tp3Struct = structBelow.find((lvl) => lvl < tp2 - riskDist * 0.45 && lvl >= midEntry - riskDist * 4.5);
    tp3 = tp3Struct ? Math.min(tp2 - riskDist * 0.65, tp3Struct * 1.003) : Math.min(tp2 - riskDist * 0.9, midEntry - riskDist * 3.5);
  }

  // Explicit round-trip transaction cost deduction for Net Risk/Reward
  const feeRoundTripPct = 0.1; // 0.05% entry + 0.05% exit
  const spreadCostPct = Math.min(0.6, Math.max(0.02, ticker.spreadPct ?? 0.04));
  const slipRoundTripPct = 0.06;
  const fundingDragPct = Math.min(0.15, Math.abs(ticker.fundingRate ?? 0) * 100 * 2);
  const estimatedCostPct = Number((feeRoundTripPct + spreadCostPct + slipRoundTripPct + fundingDragPct).toFixed(3));

  const riskPct = midEntry > 0 ? (riskDist / midEntry) * 100 : 1;
  const rewardDist = Math.abs(tp2 - midEntry);
  const grossRiskReward = Number((rewardDist / riskDist).toFixed(2));
  const costInR = riskPct > 0 ? estimatedCostPct / riskPct : 0;
  const netRiskReward = Number(Math.max(0, grossRiskReward - costInR).toFixed(2));
  const riskReward = netRiskReward;

  // Component scoring (0..100 scale cleanly normalized)
  const dataQualityPts = Math.round((dataQuality.completenessPct / 100) * 15); // max 15
  const multiTimeframePts = mtfAligned ? 15 : Math.abs(mtfScore) < 15 ? 8 : 3; // max 15
  const technicalStructurePts = Math.round((Math.min(100, Math.abs(techBias)) / 100) * 20); // max 20

  const quantProb = isLong
    ? quant.historicalBullContinuationProb
    : isShort
    ? quant.historicalBearContinuationProb
    : 50;
  const quantitativePts = quantProb >= 56 ? 15 : quantProb >= 50 ? 10 : 5; // max 15

  let liquidityPts = 6;
  if (isLong && (liquidity.liquiditySweep === 'SWEEP_LOW_BULLISH' || liquidity.nearestOrderBlock?.type === 'DEMAND')) {
    liquidityPts = 12;
  } else if (isShort && (liquidity.liquiditySweep === 'SWEEP_HIGH_BEARISH' || liquidity.nearestOrderBlock?.type === 'SUPPLY')) {
    liquidityPts = 12;
  }

  let derivativesPts = 7;
  const funding = ticker.fundingRate ?? 0;
  if (isLong && funding > 0.0007) derivativesPts = 2; // Crowded long warning
  else if (isShort && funding < -0.0005) derivativesPts = 2; // Crowded short warning
  else if (ticker.openInterestUsd && ticker.openInterestUsd > 0) derivativesPts = 10;

  const cvdRegime = input.cvdLiquidation?.cvd.available ? input.cvdLiquidation.cvd.regime : null;
  const liqMap = input.cvdLiquidation?.liquidation.available ? input.cvdLiquidation.liquidation : null;
  if (cvdRegime) {
    if (isLong && cvdRegime === 'TÍCH LŨY SPOT DẪN DẮT') {
      derivativesPts = Math.min(12, derivativesPts + 2);
      liquidityPts = Math.min(13, liquidityPts + 1);
    } else if (isLong && (cvdRegime === 'PHÂN PHỐI SPOT ÂM THẦM' || cvdRegime === 'KÉO PHÁI SINH (SHORT SQUEEZE)')) {
      derivativesPts = Math.max(1, derivativesPts - 5);
    } else if (isShort && (cvdRegime === 'ĐỒNG THUẬN BÁN RÒNG' || cvdRegime === 'PHÂN PHỐI SPOT ÂM THẦM')) {
      derivativesPts = Math.min(12, derivativesPts + 2);
    }
  }
  if (liqMap) {
    if (isLong && liqMap.dominantMagnetSide === 'SHORT_LIQ') {
      liquidityPts = Math.min(14, liquidityPts + 1);
    } else if (isShort && liqMap.dominantMagnetSide === 'LONG_LIQ') {
      liquidityPts = Math.min(14, liquidityPts + 1);
    }
  }

  const wallPers = input.microstructure?.wallPersistence ?? null;
  const sweepSig = input.sweepSignal ?? input.microstructure?.liquiditySweep ?? null;
  const alignedSweep =
    Boolean(sweepSig?.detected) &&
    ((isLong && sweepSig?.direction === 'BULLISH_REVERSAL') ||
      (isShort && sweepSig?.direction === 'BEARISH_REVERSAL'));
  const opposingSweep =
    Boolean(sweepSig?.detected && sweepSig.strengthScore >= 62) &&
    ((isLong && sweepSig?.direction === 'BEARISH_REVERSAL') ||
      (isShort && sweepSig?.direction === 'BULLISH_REVERSAL'));

  if (alignedSweep && sweepSig) {
    liquidityPts = Math.min(15, liquidityPts + (sweepSig.strengthScore >= 72 ? 3 : 2));
  }
  if (wallPers?.available && wallPers.dominantVerdict === 'HẤP THỤ THẬT' && wallPers.absorptionScore >= 62) {
    liquidityPts = Math.min(15, liquidityPts + 1);
  }

  let sentimentPts = 6;
  if (fearGreedValue !== null) {
    if (isLong && fearGreedValue > 82) sentimentPts = 2;
    else if (isShort && fearGreedValue < 18) sentimentPts = 2;
    else sentimentPts = 8;
  }
  const macro = input.macroContext;
  if (macro?.dataAvailable) {
    if (isLong && macro.macroScore >= 62) sentimentPts = Math.min(10, sentimentPts + 2);
    else if (isLong && macro.macroScore <= 38) sentimentPts = Math.max(1, sentimentPts - 4);
    else if (isShort && macro.macroScore <= 38) sentimentPts = Math.min(10, sentimentPts + 2);
  }

  let contrarianPenalty = 0;
  if (isLong && liquidity.trapRisk === 'BULL_TRAP') contrarianPenalty -= 15;
  if (isShort && liquidity.trapRisk === 'BEAR_TRAP') contrarianPenalty -= 15;
  if (opposingSweep) contrarianPenalty -= 9;
  if (wallPers?.available && wallPers.spoofingRiskScore >= 65) contrarianPenalty -= 8;
  if (primaryTech.atrPct > 5.5) contrarianPenalty -= 8;
  if ((ticker.spreadPct ?? 0) > 0.25) contrarianPenalty -= 10;
  if (isLong && cvdRegime === 'PHÂN PHỐI SPOT ÂM THẦM') contrarianPenalty -= 8;
  if (isLong && cvdRegime === 'KÉO PHÁI SINH (SHORT SQUEEZE)' && funding > 0.0003) contrarianPenalty -= 6;
  if (isLong && macro?.dataAvailable && macro.macroScore <= 35) contrarianPenalty -= 6;
  if (aiConflictDetected) contrarianPenalty -= 10;

  const adv = quant.advanced;
  if (adv) {
    if (isLong && adv.kalmanZScore > 2.6) contrarianPenalty -= 6;
    if (isShort && adv.kalmanZScore < -2.6) contrarianPenalty -= 6;
    if (adv.hurstRegime === 'RANDOM_WALK' && adv.signalClarityScore < 28) {
      contrarianPenalty -= 5;
    }
  }

  const coinQuality = input.coinQuality ?? null;
  if (coinQuality?.isJunk) {
    contrarianPenalty -= 18;
  } else if (coinQuality?.verdict === 'CẢNH BÁO RỦI RO') {
    contrarianPenalty -= 5;
  }

  let riskGateVerdict: TradingSignal['riskGateVerdict'] = 'CHẤP NHẬN TÍN HIỆU';
  let riskGateAdjustment = 0;
  let riskGateNotes = `Đạt tiêu chuẩn Net R:R (${netRiskReward}, sau phí/trượt giá ${estimatedCostPct}%) và biến động nằm trong ngưỡng kiểm soát.`;
  let finalDirection: SignalDirection = rawDir;

  // Risk Management Veto Gate
  if (coinQuality?.isJunk && (coinQuality.score < 32 || coinQuality.flags.includes('TOKEN ĐÒN BẨY'))) {
    riskGateVerdict = 'KHÔNG GIAO DỊCH';
    riskGateAdjustment = -30;
    finalDirection = 'NO TRADE';
    riskGateNotes = `Bộ lọc Chống Coin Rác chặn (${coinQuality.score}/100 · ${coinQuality.flags.join(', ')}): ${coinQuality.reasonsVi[0] || 'Thanh khoản hoặc cấu trúc không đạt chuẩn an toàn.'}`;
  } else if (rawDir === 'WAIT') {
    riskGateVerdict = 'CẦN XÁC NHẬN THÊM';
    riskGateNotes = aiConflictDetected
      ? 'Xung đột giữa đề xuất AI và bằng chứng kỹ thuật/đa khung — Risk Gate yêu cầu đứng ngoài chờ hợp lưu.'
      : 'Chưa đủ hợp lưu đa khung thời gian hoặc cấu trúc giá đang trung tính.';
  } else if (netRiskReward < 1.5) {
    riskGateVerdict = 'KHÔNG GIAO DỊCH';
    riskGateAdjustment = -25;
    finalDirection = 'NO TRADE';
    riskGateNotes = `Tỷ lệ Net R:R (${netRiskReward}, Gross ${grossRiskReward} sau trừ chi phí ${estimatedCostPct}%) thấp hơn ngưỡng tối thiểu 1.50 — Risk Agent phủ quyết.`;
  } else if (coinQuality?.isJunk) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -18;
    riskGateNotes = `Cảnh báo Coin Rác (${coinQuality.score}/100 · ${coinQuality.flags.join(', ')}) — Risk Gate hạ cấp tín hiệu & siết quản trị vốn.`;
  } else if (
    (isLong && liquidity.trapRisk === 'BULL_TRAP') ||
    (isShort && liquidity.trapRisk === 'BEAR_TRAP') ||
    (isLong && funding > 0.0008)
  ) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -15;
    riskGateNotes = 'Phát hiện rủi ro bẫy thanh khoản hoặc vị thế đòn bẩy quá đông đúc — Hạ cấp độ tin cậy.';
  } else if (isLong && cvdRegime === 'PHÂN PHỐI SPOT ÂM THẦM') {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -12;
    riskGateNotes = `Phát hiện phân kỳ CVD (PHÂN PHỐI SPOT ÂM THẦM, Spot slope ${input.cvdLiquidation?.cvd.spotSlopePct ?? 0}%) — Hạ cấp để tránh mua đuổi vào lực xả thực.`;
  } else if (isLong && cvdRegime === 'KÉO PHÁI SINH (SHORT SQUEEZE)' && funding > 0.0004) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -10;
    riskGateNotes = 'Đà tăng kéo bởi đòn bẩy Phái sinh thiếu Spot hậu thuẫn kèm Funding dương — Hạ cấp tín hiệu.';
  } else if (opposingSweep && sweepSig) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -14;
    riskGateNotes = `Phát hiện cú quét Stop-Hunt ngược chiều (${sweepSig.direction === 'BEARISH_REVERSAL' ? 'Quét đỉnh đảo chiều giảm' : 'Quét đáy rút chân tăng'}, lực ${sweepSig.strengthScore}/100) — Hạ cấp để tránh bẫy thanh khoản.`;
  } else if (wallPers?.available && wallPers.spoofingRiskScore >= 65) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -10;
    riskGateNotes = `Phát hiện tường ảo L2 Spoofing (${wallPers.spoofingRiskScore}/100): ${wallPers.spoofAlertVi}`;
  } else if (isLong && macro?.dataAvailable && macro.macroScore <= 30) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -10;
    riskGateNotes = `Áp lực vĩ mô thắt chặt mạnh (${macro.macroScore}/100 · DXY/US10Y/ETF Risk-Off) — Hạ cấp vị thế LONG.`;
  } else if (primaryTech.atrPct > 6.5) {
    riskGateVerdict = 'CẦN XÁC NHẬN THÊM';
    riskGateAdjustment = -12;
    finalDirection = 'HIGH RISK';
    riskGateNotes = `Biến động ATR (${primaryTech.atrPct.toFixed(2)}%) quá cao, rủi ro quét SL bất thường.`;
  } else if (adv && ((isLong && adv.kalmanZScore > 2.8) || (isShort && adv.kalmanZScore < -2.8))) {
    riskGateVerdict = 'HẠ CẤP TÍN HIỆU';
    riskGateAdjustment = -8;
    riskGateNotes = `Giá lệch xa Kalman Fair Value (${adv.kalmanZScore.toFixed(2)}σ) — rủi ro kéo hồi về cân bằng, ưu tiên chờ pullback.`;
  }

  // Priority 2: A signal with candleConfirmationStatus = PREVIEW_ONLY must NEVER be
  // generated or published as an actionable LONG or SHORT signal. Keep preview analytics visible.
  let previewDirection: SignalDirection | undefined;
  if (candleConfirmationStatus === 'PREVIEW_ONLY' && (finalDirection === 'LONG' || finalDirection === 'SHORT')) {
    previewDirection = finalDirection;
    finalDirection = 'WAIT';
    if (riskGateVerdict === 'CHẤP NHẬN TÍN HIỆU' || riskGateVerdict === 'HẠ CẤP TÍN HIỆU') {
      riskGateVerdict = 'CẦN XÁC NHẬN THÊM';
    }
    riskGateAdjustment = Math.min(riskGateAdjustment, -10);
    riskGateNotes = `[PREVIEW_ONLY · KHÔNG GIAO DỊCH] Nến ${timeframe} đang chạy chưa đóng — chặn phát hành lệnh ${previewDirection}. ${riskGateNotes}`;
  }

  const rawConfidence =
    dataQualityPts +
    multiTimeframePts +
    technicalStructurePts +
    quantitativePts +
    liquidityPts +
    derivativesPts +
    sentimentPts +
    contrarianPenalty +
    riskGateAdjustment;

  const confidenceScore = Math.max(0, Math.min(95, rawConfidence));

  // Priority 4: Strict chronological OOS calibration matching modelVersion & timeframe
  const oos = input.oosCalibration;
  const oosModelOk = !oos?.modelVersionMatched || oos.modelVersionMatched === modelVersion;
  const oosTfOk = !oos?.timeframeMatched || oos.timeframeMatched === timeframe;
  const isModelCalibrated = Boolean(
    oos?.isOutOfSampleCalibrated &&
      oos.oosSampleCount >= 30 &&
      oosModelOk &&
      oosTfOk &&
      typeof oos.calibratedWinProbabilityPct === 'number' &&
      Number.isFinite(oos.calibratedWinProbabilityPct)
  );
  const calibratedWinProbabilityPct =
    isModelCalibrated && oos?.calibratedWinProbabilityPct != null
      ? Number(Math.max(5, Math.min(95, oos.calibratedWinProbabilityPct)).toFixed(1))
      : null;
  const historicalWinRatePct =
    typeof oos?.historicalStrategyWinRatePct === 'number' && Number.isFinite(oos.historicalStrategyWinRatePct)
      ? oos.historicalStrategyWinRatePct
      : typeof input.verifiedBacktestWinRate === 'number' && Number.isFinite(input.verifiedBacktestWinRate)
      ? Number(input.verifiedBacktestWinRate.toFixed(1))
      : null;

  let qualityTier: SignalQualityTier = 'S1';
  if (dataQuality.completenessPct < 60) qualityTier = 'S0';
  else if (finalDirection === 'NO TRADE' || confidenceScore < 42) qualityTier = 'S1';
  else if (
    candleConfirmationStatus === 'PREVIEW_ONLY' ||
    coinQuality?.isJunk ||
    finalDirection === 'HIGH RISK' ||
    finalDirection === 'WAIT' ||
    confidenceScore < 62 ||
    riskGateVerdict === 'CẦN XÁC NHẬN THÊM' ||
    riskGateVerdict === 'HẠ CẤP TÍN HIỆU'
  ) {
    qualityTier = 'S2';
  } else if (confidenceScore >= 62 && (!isModelCalibrated || confidenceScore < 78 || coinQuality?.verdict === 'CẢNH BÁO RỦI RO')) {
    qualityTier = 'S3';
  } else if (confidenceScore >= 78 && isModelCalibrated) {
    qualityTier = 'S4';
  }

  const riskLevel: TradingSignal['riskLevel'] =
    finalDirection === 'HIGH RISK' || primaryTech.atrPct > 5 || riskGateVerdict === 'HẠ CẤP TÍN HIỆU'
      ? 'RẤT CAO'
      : primaryTech.atrPct > 3.2 || !mtfAligned
      ? 'CAO'
      : confidenceScore >= 68
      ? 'TRUNG BÌNH'
      : 'CAO';

  const calibrationStatus: TradingSignal['calibrationStatus'] = isModelCalibrated
    ? 'CALIBRATED_OOS'
    : 'NOT_CALIBRATED';

  const calibrationNotice = isModelCalibrated
    ? oos?.calibrationNotice ||
      `Đã kiểm định Out-of-Sample theo thời gian (${oos?.oosSampleCount} mẫu OOS khớp ${timeframe}, xác suất hiệu chuẩn ${calibratedWinProbabilityPct}%).`
    : oos?.calibrationNotice ||
      'NOT CALIBRATED / CHƯA ĐƯỢC KIỂM ĐỊNH — Tần suất tiếp diễn xu hướng chỉ là tham khảo mô hình, chưa đủ chuẩn Out-of-Sample theo khung & phiên bản.';

  const strategyName =
    quant.volatilityRegime === 'NÉN BIẾN ĐỘNG'
      ? 'Volatility Compression Breakout'
      : adv?.hurstRegime === 'MEAN_REVERTING'
      ? 'Kalman Mean-Reversion Alpha'
      : mtfAligned
      ? 'Multi-Timeframe Confluence'
      : 'Adaptive Mean-Structure Pullback';

  const advSuffix = adv
    ? ` Kalman Fair Value ~${adv.kalmanFairValue}, Hurst=${adv.hurstExponent}, Clarity=${adv.signalClarityScore}/100, Half-Kelly=${adv.halfKellyPct}%.`
    : '';

  const isFinalLong = finalDirection === 'LONG';
  const isFinalShort = finalDirection === 'SHORT';
  const baseDirectionalThesis = isLong
    ? `Cấu trúc ${primaryTech.structure} trên khung ${timeframe}, giá (${price.toFixed(2)}) giữ trên VWAP (${primaryTech.vwap.toFixed(2)}), RSI14=${primaryTech.rsi14.toFixed(1)}, tần suất tiếp diễn mẫu hình lịch sử ${quantProb}%.${advSuffix}`
    : isShort
    ? `Áp lực cung tại vùng ${primaryTech.structure}, MACD Histogram âm (${primaryTech.macdHistogram.toFixed(4)}), xu hướng ngắn hạn nghiêng về điều chỉnh giảm.${advSuffix}`
    : `Thị trường chưa có sự đồng thuận rõ ràng giữa khung ${timeframe} (Điểm xu hướng: ${techBias}) và cấu trúc thanh khoản. Ưu tiên đứng ngoài quan sát.${advSuffix}`;

  let mainThesis = input.aiMainThesis?.trim() || baseDirectionalThesis;
  if (finalDirection === 'NO TRADE') {
    mainThesis = `⛔ RISK GATE PHỦ QUYẾT (${riskGateVerdict}): ${riskGateNotes}${
      input.aiMainThesis ? ` (Bối cảnh tham khảo: ${input.aiMainThesis.trim()})` : ''
    }`;
  } else if (finalDirection === 'HIGH RISK') {
    mainThesis = `⚠️ CẢNH BÁO BIẾN ĐỘNG CAO (${primaryTech.atrPct.toFixed(2)}%): ${riskGateNotes} ${mainThesis}`;
  } else if (candleConfirmationStatus === 'PREVIEW_ONLY' && previewDirection) {
    mainThesis = `⏳ [PREVIEW_ONLY · KHÔNG GIAO DỊCH] Xu hướng tham khảo nến mở: ${previewDirection}. ${mainThesis}`;
  } else if (aiConflictDetected) {
    mainThesis = `⚠️ XUNG ĐỘT AI vs ĐỊNH LƯỢNG (${timeframe}): AI đề xuất ${
      input.aiDirectionOverride ?? 'ngược chiều'
    } nhưng chỉ báo kỹ thuật/MTF chưa đồng thuận (TrendScore=${techBias}). Hệ thống chuyển sang CHỜ XÁC NHẬN (WAIT) — ưu tiên đứng ngoài quan sát.${advSuffix}`;
  } else if (
    finalDirection === 'WAIT' &&
    (!input.aiMainThesis || input.aiDirectionOverride === 'LONG' || input.aiDirectionOverride === 'SHORT')
  ) {
    mainThesis = `Thị trường chưa có sự đồng thuận rõ ràng giữa khung ${timeframe} (Điểm xu hướng: ${techBias}) và cấu trúc thanh khoản. Ưu tiên đứng ngoài quan sát.${advSuffix}`;
  }

  const contrarianThesis =
    input.aiContrarianThesis?.trim() ||
    (isFinalLong
      ? `Cảnh giác vùng thanh khoản bán phía trên (${liquidity.buySidePools[0]?.toFixed(2) ?? 'N/A'}) có thể kích hoạt rút râu (Bull Trap); Funding hiện tại ${(funding * 100).toFixed(4)}%.`
      : isFinalShort
      ? `Nếu giá quét đáy ${liquidity.sellSidePools[0]?.toFixed(2) ?? 'N/A'} và đóng nến rút chân mạnh, kịch bản Short Squeeze sẽ vô hiệu hóa lệnh bán.`
      : finalDirection === 'NO TRADE'
      ? `Tỷ lệ Net R:R (${netRiskReward}) không đạt ngưỡng an toàn 1.50 — đứng ngoài giúp tránh giao dịch kỳ vọng âm.`
      : finalDirection === 'HIGH RISK'
      ? `Biến động ATR (${primaryTech.atrPct.toFixed(2)}%) vượt ngưỡng an toàn có thể quét Stop Loss hai đầu bất thường.`
      : `Không giao dịch khi biến động nén hoặc xung đột khung thời gian giúp tránh overtrading.`);

  const normalizedVotes = normalizeAgentVoteCounts({
    finalDirection,
    riskGateVerdict,
    aiAgreeingAgents: input.aiAgreeingAgents,
    aiOpposingAgents: input.aiOpposingAgents,
  });

  const supportingFactors: string[] = [];
  const opposingFactors: string[] = [];
  if (mtfAligned) supportingFactors.push(`Đồng pha đa khung (${higherTech?.timeframe ?? 'HTF'})`);
  if (mtfConflict) opposingFactors.push(`Xung đột xu hướng khung lớn (${higherTech?.timeframe ?? 'HTF'})`);
  if (alignedSweep) supportingFactors.push('Hợp lưu Liquidity Sweep đúng chiều');
  if (opposingSweep) opposingFactors.push('Xuất hiện Liquidity Sweep ngược chiều');
  if (primaryTech.ema200Ready) {
    supportingFactors.push(price > primaryTech.ema200 ? 'Giá nằm trên EMA200 thực' : 'Giá nằm dưới EMA200 thực');
  }
  if (aiConflictDetected) opposingFactors.push('AI đề xuất ngược chiều với định lượng kỹ thuật');
  if (wallPers?.available && wallPers.spoofingRiskScore >= 65) opposingFactors.push('Phát hiện L2 Spoofing');

  return {
    signalId,
    strategyId: `STR-${strategyName.replace(/\s+/g, '_').toUpperCase()}`,
    strategyName,
    asset: ticker.baseAsset,
    symbol: ticker.symbol,
    exchange: ticker.exchange,
    detectedAt: now,
    referencePrice: price,
    direction: finalDirection,
    timeframe,
    entryZone: {
      min: Number(Math.min(entryMin, entryMax).toPrecision(6)),
      max: Number(Math.max(entryMin, entryMax).toPrecision(6)),
    },
    stopLoss: Number(stopLoss.toPrecision(6)),
    takeProfit1: Number(tp1.toPrecision(6)),
    takeProfit2: Number(tp2.toPrecision(6)),
    takeProfit3: Number(tp3.toPrecision(6)),
    riskReward,
    grossRiskReward,
    netRiskReward,
    estimatedCostPct,
    riskLevel,
    estimatedProbabilityPct: quantProb,
    trendContinuationFreqPct: quantProb,
    historicalWinRatePct,
    forecastProbabilityPct: quantProb,
    calibratedWinProbabilityPct,
    confidenceScore,
    confidenceBreakdown: {
      dataQuality: dataQualityPts,
      multiTimeframe: multiTimeframePts,
      technicalStructure: technicalStructurePts,
      quantitativeEvidence: quantitativePts,
      liquidityEvidence: liquidityPts,
      derivativesConfirmation: derivativesPts,
      sentimentMacro: sentimentPts,
      contrarianPenalty,
      riskGateAdjustment,
    },
    qualityTier,
    isModelCalibrated,
    calibrationStatus,
    calibrationNotice,
    sampleSize: quant.sampleSize,
    agreeingAgents: normalizedVotes.agreeingAgents,
    opposingAgents: normalizedVotes.opposingAgents,
    mainThesis,
    contrarianThesis,
    confirmationConditions: input.aiConfirmations ?? [
      `Đóng nến ${timeframe} xác nhận giữ cấu trúc ngoài vùng nhiễu`,
      'Khối lượng giao dịch vượt trung bình 20 phiên khi chạm vùng Entry',
      ...(alignedSweep && sweepSig ? [`Hợp lưu Liquidity Sweep đảo chiều (${sweepSig.strengthScore}/100)`] : []),
    ],
    invalidationConditions: input.aiInvalidations ?? [
      `Giá phá vỡ dứt khoát mức Stop Loss ${Number(stopLoss.toPrecision(6))}`,
      'Risk Gate phát hiện đảo chiều đột ngột của Funding/OI hoặc tường L2 Spoofing rút thanh khoản',
    ],
    riskGateVerdict,
    riskGateNotes,
    status: finalDirection === 'WAIT' || finalDirection === 'NO TRADE' ? 'Chờ xác nhận' : 'Mới phát hiện',
    dataFreshnessSec: dataQuality.freshnessSec,
    dataCompletenessPct: dataQuality.completenessPct,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: price,
    lastCheckedAt: now,
    modelVersion,
    strategyVersion: 'STR-2.0',
    marketRegime: input.marketRegime,
    candleConfirmationStatus,
    previewDirection,
    candleCloseTime: input.candleCloseTime,
    dataTimestamp: dataQuality.fetchedAt,
    mtfRoles: {
      higherTf: higherTech?.timeframe,
      lowerTf: timeframe,
      alignment: mtfAligned ? 'ALIGNED' : mtfConflict ? 'CONFLICT' : 'NEUTRAL',
    },
    supportingFactors,
    opposingFactors,
    coinQuality: coinQuality ?? undefined,
    liquiditySweepEvent: sweepSig?.detected ? sweepSig : null,
    wallPersistenceStatus: wallPers?.available ? wallPers.dominantVerdict : null,
  };
}
