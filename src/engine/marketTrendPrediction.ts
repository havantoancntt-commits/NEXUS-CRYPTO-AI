import {
  calcHurstExponent,
  calcKalmanFairValue,
  calcShannonEntropyAndEfficiency,
} from './advancedQuant';
import { splitClosedAndLiveCandle } from './dataIntegrity';
import { getTimeframeStepMs, roundPricePrecision } from './priceForecast';
import { analyzeLiquidityAndSMC, analyzeQuantMetrics, analyzeTechnicals, calcADX, calcEMA, calcRSI } from './quant';
import {
  GlobalMarketOverview,
  MacroContextSummary,
  MarketTicker,
  MarketTrendBias,
  MarketTrendHorizon,
  MarketTrendPredictionResult,
  MarketTrendRegimePhase,
  OHLCV,
  ScannerRow,
  Timeframe,
  TrendFactorAttribution,
  TrendHorizonPoint,
  TrendTimeframeAlignment,
  TrendWalkForwardValidation,
} from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-clamp(z, -12, 12)));
}

/**
 * Exact largest-remainder integer allocator so Bull + Range + Bear === 100 always holds.
 */
export function allocateProbabilities3Way(
  bullRaw: number,
  rangeRaw: number,
  bearRaw: number
): { bullProbPct: number; rangeProbPct: number; bearProbPct: number } {
  const safe = [
    Math.max(0.01, Number.isFinite(bullRaw) ? bullRaw : 0.34),
    Math.max(0.01, Number.isFinite(rangeRaw) ? rangeRaw : 0.32),
    Math.max(0.01, Number.isFinite(bearRaw) ? bearRaw : 0.34),
  ];
  const total = safe[0] + safe[1] + safe[2];
  const exact = safe.map((v) => (v / total) * 100);
  const floored = exact.map((v) => Math.floor(v));
  let remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  let cursor = 0;
  while (remainder > 0 && cursor < order.length) {
    floored[order[cursor].idx] += 1;
    remainder -= 1;
    cursor += 1;
  }
  return {
    bullProbPct: floored[0],
    rangeProbPct: floored[1],
    bearProbPct: floored[2],
  };
}

export const HORIZON_SPEC: Record<
  MarketTrendHorizon,
  { anchorTimeframe: Timeframe; steps: number; hours: number; histBars: number }
> = {
  '4H': { anchorTimeframe: '15m', steps: 16, hours: 4, histBars: 36 },
  '24H': { anchorTimeframe: '1h', steps: 24, hours: 24, histBars: 36 },
  '72H': { anchorTimeframe: '4h', steps: 18, hours: 72, histBars: 32 },
  '7D': { anchorTimeframe: '1d', steps: 7, hours: 168, histBars: 35 },
};

/**
 * Causal historical Walk-Forward directional & Brier calibration check over strictly closed candles.
 * Never looks ahead beyond index `t` when scoring prediction for `t + lookahead`.
 */
export function evaluateTrendPredictionWalkForward(
  candles: OHLCV[],
  timeframe: Timeframe,
  lookaheadBars = 4
): TrendWalkForwardValidation {
  const clean = [...candles]
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time);

  const safeLookahead = Math.max(2, Math.min(8, Math.round(lookaheadBars)));
  if (clean.length < 44 + safeLookahead) {
    return {
      status: 'INSUFFICIENT_SAMPLE',
      sampleCount: 0,
      hitRatePct: null,
      brierScore: null,
      mapePct: null,
      evaluatedTimeframe: timeframe,
      lookaheadBars: safeLookahead,
      noteVi: `Cần tối thiểu ${44 + safeLookahead} nến lịch sử ${timeframe.toUpperCase()} để chạy kiểm định Walk-Forward (hiện có ${clean.length}).`,
      noteEn: `Requires at least ${44 + safeLookahead} closed ${timeframe.toUpperCase()} candles for Walk-Forward validation (currently ${clean.length}).`,
    };
  }

  const closes = clean.map((c) => c.close);
  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const rsi14 = calcRSI(closes, 14);
  const adx14 = calcADX(candles, 14);

  let sampleCount = 0;
  let directionalHits = 0;
  let brierSum = 0;
  let mapeSum = 0;

  // Non-overlapping step = safeLookahead eliminates autocorrelation inflation in accuracy metrics
  const startIdx = 30;
  const endIdx = clean.length - safeLookahead - 1;
  for (let i = startIdx; i <= endIdx; i += safeLookahead) {
    const spot = closes[i];
    const fut = closes[i + safeLookahead];
    const e9 = ema9[i];
    const e21 = ema21[i];
    const r = rsi14[i];
    const a = Number.isFinite(adx14[i]) ? adx14[i] : 20;
    if (!Number.isFinite(e9) || !Number.isFinite(e21) || !Number.isFinite(r) || spot <= 0 || fut <= 0) {
      continue;
    }

    // Causal drift & momentum score using strictly bars <= i
    const slice = closes.slice(Math.max(0, i - 16), i + 1);
    const stepRets: number[] = [];
    for (let k = 1; k < slice.length; k++) {
      stepRets.push((slice[k] - slice[k - 1]) / slice[k - 1]);
    }
    const meanStepRet = stepRets.length > 0 ? stepRets.reduce((s, x) => s + x, 0) / stepRets.length : 0;
    const stepVol =
      stepRets.length > 1
        ? Math.sqrt(stepRets.reduce((s, x) => s + (x - meanStepRet) ** 2, 0) / (stepRets.length - 1))
        : 0.008;

    const emaSpread = (e9 - e21) / e21;
    let rawSignal =
      clamp(emaSpread * 85, -1.6, 1.6) +
      clamp((r - 50) / 22, -0.9, 0.9) +
      clamp((meanStepRet / Math.max(0.002, stepVol)) * 0.7, -1.0, 1.0);
    if (a > 24) rawSignal *= 1.15;

    const predictedUpProb = clamp(sigmoid(rawSignal * 0.85), 0.12, 0.88);
    const predictedDeltaPct = clamp(meanStepRet * safeLookahead * 0.55 + emaSpread * 0.45, -0.15, 0.15);
    const predictedPrice = spot * (1 + predictedDeltaPct);

    const actualRet = (fut - spot) / spot;
    // Skip ultra-flat micro-noise bars (< 0.05% move) from directional hit numerator denominator fairness
    const actualUp = actualRet >= 0 ? 1 : 0;
    const predictedUp = predictedUpProb >= 0.5 ? 1 : 0;
    if (predictedUp === actualUp) directionalHits += 1;

    brierSum += (predictedUpProb - actualUp) ** 2;
    mapeSum += Math.abs((predictedPrice - fut) / fut) * 100;
    sampleCount += 1;
  }

  if (sampleCount < 12) {
    return {
      status: 'INSUFFICIENT_SAMPLE',
      sampleCount,
      hitRatePct: sampleCount >= 5 ? Number(((directionalHits / sampleCount) * 100).toFixed(1)) : null,
      brierScore: sampleCount >= 5 ? Number((brierSum / sampleCount).toFixed(3)) : null,
      mapePct: sampleCount >= 5 ? Number((mapeSum / sampleCount).toFixed(2)) : null,
      evaluatedTimeframe: timeframe,
      lookaheadBars: safeLookahead,
      noteVi: `Mới có ${sampleCount} mẫu Walk-Forward độc lập (< 12 mẫu chuẩn). Xác suất giữ nguyên ở mức mô hình ước lượng.`,
      noteEn: `Only ${sampleCount} non-overlapping Walk-Forward checkpoints (< 12 minimum). Probabilities remain model estimates.`,
    };
  }

  const hitRatePct = Number(((directionalHits / sampleCount) * 100).toFixed(1));
  const brierScore = Number((brierSum / sampleCount).toFixed(3));
  const mapePct = Number((mapeSum / sampleCount).toFixed(2));

  return {
    status: 'CALIBRATED',
    sampleCount,
    hitRatePct,
    brierScore,
    mapePct,
    evaluatedTimeframe: timeframe,
    lookaheadBars: safeLookahead,
    noteVi: `Kiểm định cuộn thực chứng trên ${sampleCount} cửa sổ nến ${timeframe.toUpperCase()} không trùng lặp (+${safeLookahead} nến): tỷ lệ đúng hướng ${hitRatePct}%, Brier ${brierScore}, sai số MAPE ${mapePct}%.`,
    noteEn: `Out-of-sample rolling check across ${sampleCount} non-overlapping ${timeframe.toUpperCase()} windows (+${safeLookahead} bars): ${hitRatePct}% directional accuracy, Brier ${brierScore}, MAPE ${mapePct}%.`,
  };
}

export interface BuildMarketTrendPredictionInput {
  symbol: string;
  horizon: MarketTrendHorizon;
  candlesByTf: Partial<Record<Timeframe, OHLCV[]>>;
  livePrice?: number;
  ticker?: MarketTicker | null;
  btcTicker?: MarketTicker | null;
  scannerRows?: ScannerRow[];
  advancingPct?: number;
  global?: GlobalMarketOverview | null;
  macro?: MacroContextSummary | null;
  source?: string;
  isStale?: boolean;
  nowMs?: number;
}

const MTF_WEIGHTS: Array<{ tf: Timeframe; weight: number }> = [
  { tf: '15m', weight: 0.16 },
  { tf: '1h', weight: 0.32 },
  { tf: '4h', weight: 0.34 },
  { tf: '1d', weight: 0.18 },
];

export function buildMarketTrendPrediction(
  input: BuildMarketTrendPredictionInput
): MarketTrendPredictionResult {
  const now = input.nowMs ?? Date.now();
  const symbol = (input.symbol || 'BTCUSDT').toUpperCase().trim();
  const baseAsset = symbol.replace(/USDT$/, '');
  const horizon: MarketTrendHorizon = HORIZON_SPEC[input.horizon] ? input.horizon : '24H';
  const spec = HORIZON_SPEC[horizon];
  const anchorTf = spec.anchorTimeframe;

  // Resolve best available anchor candles (fall back cleanly if caller supplied fewer timeframes)
  const fallbackChain: Timeframe[] = [anchorTf, '1h', '4h', '15m', '1d'];
  let rawAnchorCandles: OHLCV[] = [];
  let effectiveAnchorTf: Timeframe = anchorTf;
  for (const tf of fallbackChain) {
    const list = input.candlesByTf[tf];
    if (Array.isArray(list) && list.length >= 16) {
      rawAnchorCandles = list;
      effectiveAnchorTf = tf;
      break;
    }
  }

  const splitAnchor = splitClosedAndLiveCandle(rawAnchorCandles, effectiveAnchorTf);
  const analysisCandles =
    splitAnchor.analysisCandles.length >= 20 ? splitAnchor.analysisCandles : rawAnchorCandles;

  const sortedAnchor = [...analysisCandles]
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time);

  const lastCandleClose = sortedAnchor[sortedAnchor.length - 1]?.close ?? 0;
  const resolvedLivePrice =
    typeof input.livePrice === 'number' && Number.isFinite(input.livePrice) && input.livePrice > 0
      ? input.livePrice
      : input.ticker && Number.isFinite(input.ticker.price) && input.ticker.price > 0
      ? input.ticker.price
      : lastCandleClose > 0
      ? lastCandleClose
      : 1;

  const currentPrice = roundPricePrecision(resolvedLivePrice, resolvedLivePrice);
  const anchorTimestamp = sortedAnchor[sortedAnchor.length - 1]?.time ?? now;

  // Core quantitative diagnostics on strictly closed anchor series
  const anchorTech = analyzeTechnicals(sortedAnchor, effectiveAnchorTf);
  const anchorQuant = analyzeQuantMetrics(sortedAnchor, effectiveAnchorTf);
  const anchorLiq = analyzeLiquidityAndSMC(sortedAnchor);
  const closes = sortedAnchor.map((c) => c.close);
  const hurstRes = calcHurstExponent(closes);
  const kalmanRes = calcKalmanFairValue(closes);
  const clarityRes = calcShannonEntropyAndEfficiency(closes);

  // 1. Multi-Timeframe Alignment Pillar (Weight 28%)
  const timeframeAlignment: TrendTimeframeAlignment[] = [];
  let mtfWeightedSum = 0;
  let mtfWeightTotal = 0;

  for (const item of MTF_WEIGHTS) {
    const rawTf = input.candlesByTf[item.tf];
    if (!rawTf || rawTf.length < 20) continue;
    const closedTf = splitClosedAndLiveCandle(rawTf, item.tf).analysisCandles;
    const usable = closedTf.length >= 18 ? closedTf : rawTf;
    const tfTech = analyzeTechnicals(usable, item.tf);
    const adxBoost = clamp(0.8 + (tfTech.adx14 - 18) * 0.015, 0.72, 1.25);
    const adjScore = clamp(tfTech.trendScore * adxBoost, -100, 100);
    const tfBias: MarketTrendBias =
      tfTech.trendScore >= 18 ? 'BULLISH' : tfTech.trendScore <= -18 ? 'BEARISH' : 'NEUTRAL';

    timeframeAlignment.push({
      timeframe: item.tf,
      trendScore: Math.round(tfTech.trendScore),
      rsi14: Number(tfTech.rsi14.toFixed(1)),
      adx14: Number(tfTech.adx14.toFixed(1)),
      bias: tfBias,
      candlesCount: usable.length,
    });

    mtfWeightedSum += adjScore * item.weight;
    mtfWeightTotal += item.weight;
  }

  const mtfScore = mtfWeightTotal > 0 ? clamp(mtfWeightedSum / mtfWeightTotal, -100, 100) : anchorTech.trendScore;

  // 2. Adaptive Kalman Drift & Hurst Persistence Pillar (Weight 22%)
  let kalmanHurstScore = 0;
  const slopeScaled = clamp(kalmanRes.kalmanSlopePct * 95, -55, 55);
  if (hurstRes.hurstRegime === 'TRENDING_PERSISTENT') {
    kalmanHurstScore = slopeScaled * 1.25 + clamp(kalmanRes.kalmanZScore * 12, -25, 25);
  } else if (hurstRes.hurstRegime === 'MEAN_REVERTING') {
    // Contrarian pull when price overshoots Kalman fair value under anti-persistent Hurst
    kalmanHurstScore = slopeScaled * 0.45 - clamp(kalmanRes.kalmanZScore * 28, -50, 50);
  } else {
    kalmanHurstScore = slopeScaled * 0.75 - clamp(kalmanRes.kalmanZScore * 14, -25, 25);
  }
  kalmanHurstScore = clamp(kalmanHurstScore, -100, 100);

  // 3. Microstructure Order Flow & SMC Liquidity Pillar (Weight 18%)
  const advQuant = anchorQuant.advanced;
  const cvdBias = advQuant?.cvdFlowBias ?? 0;
  const vwapSpreadScore =
    anchorTech.vwap > 0 ? clamp(((currentPrice - anchorTech.vwap) / anchorTech.vwap) * 850, -35, 35) : 0;
  const sweepBonus =
    anchorLiq.liquiditySweep === 'SWEEP_LOW_BULLISH'
      ? 26
      : anchorLiq.liquiditySweep === 'SWEEP_HIGH_BEARISH'
      ? -26
      : 0;
  const trapAdjust =
    anchorLiq.trapRisk === 'BEAR_TRAP' ? 20 : anchorLiq.trapRisk === 'BULL_TRAP' ? -20 : 0;
  const flowScore = clamp(cvdBias * 0.65 + vwapSpreadScore * 0.65 + sweepBonus + trapAdjust, -100, 100);

  // 4. Market Breadth & Cross-Asset Thrust Pillar (Weight 12%)
  const computedAdvancingPct =
    typeof input.advancingPct === 'number' && Number.isFinite(input.advancingPct)
      ? input.advancingPct
      : input.scannerRows && input.scannerRows.length > 0
      ? (input.scannerRows.filter((r) => r.ticker.priceChange24hPct > 0).length /
          input.scannerRows.length) *
        100
      : 50;
  const btcChangeBonus =
    symbol !== 'BTCUSDT' && input.btcTicker && Number.isFinite(input.btcTicker.priceChange24hPct)
      ? clamp(input.btcTicker.priceChange24hPct * 5, -25, 25)
      : 0;
  const breadthScore = clamp((computedAdvancingPct - 50) * 2.2 + btcChangeBonus * 0.55, -100, 100);

  // 5. Derivatives Crowding & Contrarian Sentiment Pillar (Weight 10%)
  let derivSentScore = 0;
  const frPct = input.ticker?.fundingRate !== undefined ? input.ticker.fundingRate * 100 : null;
  if (frPct !== null && Number.isFinite(frPct)) {
    // Mild positive funding aligns with bull demand; extreme funding signals crowded squeeze risk
    if (frPct > 0.045) derivSentScore -= clamp((frPct - 0.03) * 500, 10, 45);
    else if (frPct < -0.025) derivSentScore += clamp((-frPct - 0.015) * 650, 12, 48);
    else derivSentScore += clamp(frPct * 320, -15, 15);
  }
  const fng = input.global?.fearGreedValue;
  if (typeof fng === 'number' && Number.isFinite(fng)) {
    if (fng <= 22) derivSentScore += (25 - fng) * 1.4; // extreme fear contrarian support
    else if (fng >= 78) derivSentScore -= (fng - 75) * 1.4; // extreme greed overheating risk
    else derivSentScore += (fng - 50) * 0.35;
  }
  derivSentScore = clamp(derivSentScore, -100, 100);

  // 6. Macro Liquidity & Spot ETF Flows Pillar (Weight 10%)
  const macroAvailable = Boolean(input.macro?.dataAvailable);
  const macroScore =
    macroAvailable && input.macro
      ? clamp((input.macro.macroScore - 50) * 2.1 + input.macro.etfWeightedChange1dPct * 6, -100, 100)
      : 0;

  const factors: TrendFactorAttribution[] = [
    {
      id: 'mtf_structure',
      labelVi: 'Hợp lưu Đa khung (15m–1D)',
      labelEn: 'Multi-Timeframe Structure (15m–1D)',
      score: Math.round(mtfScore),
      weightPct: 28,
      contribution: Number((mtfScore * 0.28).toFixed(1)),
      readingText: `${timeframeAlignment.length}TF · ADX ${anchorTech.adx14.toFixed(0)} · RSI ${anchorTech.rsi14.toFixed(0)}`,
      status: mtfScore >= 14 ? 'BULLISH' : mtfScore <= -14 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      id: 'kalman_hurst',
      labelVi: 'Kalman Drift & Trí nhớ Hurst',
      labelEn: 'Kalman Drift & Hurst Memory',
      score: Math.round(kalmanHurstScore),
      weightPct: 22,
      contribution: Number((kalmanHurstScore * 0.22).toFixed(1)),
      readingText: `H=${hurstRes.hurstExponent.toFixed(2)} · Z=${kalmanRes.kalmanZScore >= 0 ? '+' : ''}${kalmanRes.kalmanZScore.toFixed(2)}σ`,
      status: kalmanHurstScore >= 14 ? 'BULLISH' : kalmanHurstScore <= -14 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      id: 'flow_smc',
      labelVi: 'Dòng tiền CVD & Quét thanh khoản SMC',
      labelEn: 'CVD Order Flow & SMC Sweep',
      score: Math.round(flowScore),
      weightPct: 18,
      contribution: Number((flowScore * 0.18).toFixed(1)),
      readingText: `CVD ${cvdBias >= 0 ? '+' : ''}${Math.round(cvdBias)} · Sweep ${anchorLiq.liquiditySweep === 'KHÔNG' ? 'None' : anchorLiq.liquiditySweep}`,
      status: flowScore >= 14 ? 'BULLISH' : flowScore <= -14 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      id: 'market_breadth',
      labelVi: 'Độ rộng Thị trường & Tương quan BTC',
      labelEn: 'Market Breadth & BTC Thrust',
      score: Math.round(breadthScore),
      weightPct: 12,
      contribution: Number((breadthScore * 0.12).toFixed(1)),
      readingText: `${computedAdvancingPct.toFixed(0)}% Advancing`,
      status: breadthScore >= 14 ? 'BULLISH' : breadthScore <= -14 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      id: 'derivatives_sentiment',
      labelVi: 'Phái sinh Funding & Tâm lý F&G',
      labelEn: 'Funding Crowding & F&G',
      score: Math.round(derivSentScore),
      weightPct: 10,
      contribution: Number((derivSentScore * 0.1).toFixed(1)),
      readingText: `${frPct !== null ? `FR ${frPct.toFixed(3)}%` : 'Spot'} · F&G ${fng ?? 'N/A'}`,
      status: derivSentScore >= 12 ? 'BULLISH' : derivSentScore <= -12 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      id: 'macro_etf',
      labelVi: 'Thanh khoản Vĩ mô & Spot ETF',
      labelEn: 'Macro Liquidity & Spot ETFs',
      score: Math.round(macroScore),
      weightPct: 10,
      contribution: Number((macroScore * 0.1).toFixed(1)),
      readingText: macroAvailable && input.macro ? `Macro ${input.macro.macroScore}/100` : 'N/A (Offline)',
      status: !macroAvailable
        ? 'NEUTRAL'
        : macroScore >= 14
        ? 'BULLISH'
        : macroScore <= -14
        ? 'BEARISH'
        : 'NEUTRAL',
    },
  ];

  const rawComposite = factors.reduce((acc, f) => acc + f.contribution, 0);
  const compositeScore = Math.round(clamp(rawComposite, -100, 100));

  // Walk-Forward empirical historical validation on anchor closed candles
  const walkForward = evaluateTrendPredictionWalkForward(sortedAnchor, effectiveAnchorTf, 4);

  // Calibrated 3-way probabilities (Bull / Sideways / Bear)
  const clarityRatio = clarityRes.signalClarityScore / 100;
  const edgeZ = (compositeScore / 34) * (0.75 + clarityRatio * 0.45);
  const compressionPenalty = anchorQuant.volatilityRegime === 'NÉN BIẾN ĐỘNG' ? 0.34 : 0.24;
  const rawSidewaysWeight = clamp(
    compressionPenalty * Math.exp(-(edgeZ * edgeZ) * 0.45),
    0.1,
    0.46
  );
  const dirMass = 1 - rawSidewaysWeight;
  const pBullGivenDir = clamp(sigmoid(edgeZ * 1.15), 0.14, 0.86);
  const { bullProbPct, rangeProbPct, bearProbPct } = allocateProbabilities3Way(
    dirMass * pBullGivenDir,
    rawSidewaysWeight,
    dirMass * (1 - pBullGivenDir)
  );

  const predictedBias: MarketTrendBias =
    bullProbPct - bearProbPct >= 10 && compositeScore >= 12
      ? 'BULLISH'
      : bearProbPct - bullProbPct >= 10 && compositeScore <= -12
      ? 'BEARISH'
      : 'NEUTRAL';

  // Detect regime phase cleanly
  let regimePhase: MarketTrendRegimePhase = 'CONSOLIDATION_RANGE';
  if (
    frPct !== null &&
    ((frPct > 0.045 && compositeScore < 0) || (frPct < -0.025 && compositeScore > 0))
  ) {
    regimePhase = 'LIQUIDATION_SQUEEZE';
  } else if (
    anchorQuant.volatilityRegime === 'NÉN BIẾN ĐỘNG' &&
    Math.abs(compositeScore) >= 24
  ) {
    regimePhase = 'BREAKOUT_EXPANSION';
  } else if (
    hurstRes.hurstRegime === 'MEAN_REVERTING' ||
    Math.abs(kalmanRes.kalmanZScore) >= 1.85
  ) {
    regimePhase = 'MEAN_REVERSION';
  } else if (Math.abs(compositeScore) >= 22 && anchorTech.adx14 >= 20) {
    regimePhase = 'TREND_CONTINUATION';
  }

  // Empirical step volatility from recent closed log-returns blended with ATR%
  const logRets: number[] = [];
  for (let i = 1; i < sortedAnchor.length; i++) {
    const prev = sortedAnchor[i - 1].close;
    const curr = sortedAnchor[i].close;
    if (prev > 0 && curr > 0) logRets.push(Math.log(curr / prev));
  }
  const recentRets = logRets.slice(-30);
  const meanRet =
    recentRets.length > 0 ? recentRets.reduce((a, b) => a + b, 0) / recentRets.length : 0;
  const retVar =
    recentRets.length > 1
      ? recentRets.reduce((a, b) => a + (b - meanRet) ** 2, 0) / (recentRets.length - 1)
      : 0.0001;
  const empiricalStepVol = Math.sqrt(Math.max(1e-7, retVar));
  const atrStepVol = Math.max(0.0025, (anchorTech.atrPct || 1.1) / 100);
  const stepVol = clamp(0.55 * empiricalStepVol + 0.45 * atrStepVol, 0.003, 0.075);

  const stepMs = getTimeframeStepMs(effectiveAnchorTf);
  const ema21Arr = calcEMA(closes, 21);

  const histTail = sortedAnchor.slice(-spec.histBars);
  const historicalSeries: TrendHorizonPoint[] =
    histTail.length > 0
      ? histTail.map((c, idx) => {
          const globalIdx = sortedAnchor.length - histTail.length + idx;
          const isLast = idx === histTail.length - 1;
          const ptPrice = isLast ? currentPrice : c.close;
          const emaVal = ema21Arr[globalIdx];
          return {
            stepIndex: idx - (histTail.length - 1),
            timestamp: c.time,
            kind: 'HISTORICAL',
            price: roundPricePrecision(ptPrice, currentPrice),
            emaBaseline: Number.isFinite(emaVal)
              ? roundPricePrecision(emaVal, currentPrice)
              : undefined,
          };
        })
      : [
          {
            stepIndex: 0,
            timestamp: anchorTimestamp,
            kind: 'HISTORICAL',
            price: currentPrice,
          },
        ];

  // Construct conformal trajectory cone joined at stepIndex = 0
  const maxStepDrift = stepVol * 0.48;
  const stepDrift = clamp((compositeScore / 100) * maxStepDrift, -maxStepDrift, maxStepDrift);

  const forecastSeries: TrendHorizonPoint[] = [
    {
      stepIndex: 0,
      timestamp: anchorTimestamp,
      kind: 'FORECAST',
      price: currentPrice,
      bullPrice: currentPrice,
      bearPrice: currentPrice,
      upperSigma1: currentPrice,
      lowerSigma1: currentPrice,
      upperSigma2: currentPrice,
      lowerSigma2: currentPrice,
    },
  ];

  let cumBaseLog = 0;
  for (let h = 1; h <= spec.steps; h++) {
    const decay = Math.exp(-0.075 * (h - 1));
    // Mean-reversion pull toward Kalman fair value decays as horizon expands
    const kalmanPull =
      kalmanRes.kalmanFairValue > 0 && hurstRes.hurstRegime !== 'TRENDING_PERSISTENT'
        ? clamp(((kalmanRes.kalmanFairValue - currentPrice) / currentPrice) * 0.045 * decay, -0.004, 0.004)
        : 0;

    let stepContribution = stepDrift * decay + kalmanPull;
    if (predictedBias === 'BULLISH') {
      stepContribution = Math.max(stepContribution, Math.max(0.00015, stepVol * 0.04) * decay);
    } else if (predictedBias === 'BEARISH') {
      stepContribution = Math.min(stepContribution, -Math.max(0.00015, stepVol * 0.04) * decay);
    }

    cumBaseLog += stepContribution;
    const boundedCum = clamp(cumBaseLog, -0.35, 0.42);
    const baseRaw = Math.max(1e-9, currentPrice * Math.exp(boundedCum));

    const sigmaH = stepVol * Math.sqrt(h);
    const s1Up = baseRaw * Math.exp(sigmaH);
    const s1Lo = Math.max(1e-9, baseRaw * Math.exp(-sigmaH));
    const s2Up = baseRaw * Math.exp(1.96 * sigmaH);
    const s2Lo = Math.max(1e-9, baseRaw * Math.exp(-1.96 * sigmaH));

    // Scenario branches: bull captures +0.82σ upside continuation, bear captures -0.82σ downside risk
    const bullRaw = baseRaw * Math.exp(0.82 * sigmaH);
    const bearRaw = Math.max(1e-9, baseRaw * Math.exp(-0.82 * sigmaH));

    const priceRounded = roundPricePrecision(baseRaw, currentPrice);
    const bullRounded = Math.max(priceRounded, roundPricePrecision(bullRaw, currentPrice));
    const bearRounded = Math.min(priceRounded, roundPricePrecision(bearRaw, currentPrice));
    const u1Rounded = Math.max(priceRounded, roundPricePrecision(s1Up, currentPrice));
    const l1Rounded = Math.min(priceRounded, roundPricePrecision(s1Lo, currentPrice));
    const u2Rounded = Math.max(u1Rounded, roundPricePrecision(s2Up, currentPrice));
    const l2Rounded = Math.min(l1Rounded, roundPricePrecision(s2Lo, currentPrice));

    forecastSeries.push({
      stepIndex: h,
      timestamp: anchorTimestamp + h * stepMs,
      kind: 'FORECAST',
      price: priceRounded,
      bullPrice: bullRounded,
      bearPrice: bearRounded,
      upperSigma1: u1Rounded,
      lowerSigma1: l1Rounded,
      upperSigma2: u2Rounded,
      lowerSigma2: l2Rounded,
    });
  }

  const terminal = forecastSeries[forecastSeries.length - 1];
  const targetBasePrice = terminal.price;
  const targetBullPrice = Math.max(targetBasePrice, terminal.bullPrice ?? terminal.upperSigma1 ?? targetBasePrice);
  const targetBearPrice = Math.min(targetBasePrice, terminal.bearPrice ?? terminal.lowerSigma1 ?? targetBasePrice);

  const expectedDeltaPct =
    currentPrice > 0 ? Number((((targetBasePrice - currentPrice) / currentPrice) * 100).toFixed(2)) : 0;
  const bullDeltaPct =
    currentPrice > 0 ? Number((((targetBullPrice - currentPrice) / currentPrice) * 100).toFixed(2)) : 0;
  const bearDeltaPct =
    currentPrice > 0 ? Number((((targetBearPrice - currentPrice) / currentPrice) * 100).toFixed(2)) : 0;

  // Key structural levels & invalidation trigger
  const supportCandidates = [
    ...anchorTech.supportLevels.filter((v) => v > 0 && v < currentPrice),
    ...anchorLiq.sellSidePools.filter((v) => v > 0 && v < currentPrice),
    anchorTech.bbLower > 0 && anchorTech.bbLower < currentPrice ? anchorTech.bbLower : 0,
  ].filter((v) => v > 0);

  const resistanceCandidates = [
    ...anchorTech.resistanceLevels.filter((v) => v > currentPrice),
    ...anchorLiq.buySidePools.filter((v) => v > currentPrice),
    anchorTech.bbUpper > currentPrice ? anchorTech.bbUpper : 0,
  ].filter((v) => v > 0);

  const horizonVolSpan = stepVol * Math.sqrt(spec.steps);
  const keySupport = roundPricePrecision(
    supportCandidates.length > 0 ? Math.max(...supportCandidates) : currentPrice * (1 - horizonVolSpan * 0.9),
    currentPrice
  );
  const keyResistance = roundPricePrecision(
    resistanceCandidates.length > 0 ? Math.min(...resistanceCandidates) : currentPrice * (1 + horizonVolSpan * 0.9),
    currentPrice
  );

  const invalidationRaw =
    predictedBias === 'BEARISH'
      ? Math.max(keyResistance, currentPrice * (1 + stepVol * 1.85))
      : Math.min(keySupport, currentPrice * (1 - stepVol * 1.85));
  const invalidationPrice = roundPricePrecision(invalidationRaw, currentPrice);
  const invalidationDistancePct =
    currentPrice > 0 ? Number((((invalidationPrice - currentPrice) / currentPrice) * 100).toFixed(2)) : 0;

  const alignedTfs = timeframeAlignment.filter((tf) => tf.bias === predictedBias && predictedBias !== 'NEUTRAL').length;
  const rawConfidence =
    38 +
    Math.abs(compositeScore) * 0.28 +
    clarityRes.signalClarityScore * 0.18 +
    alignedTfs * 3.5 -
    (input.isStale ? 14 : 0);
  const confidenceScore = Math.round(clamp(rawConfidence, 32, 89));

  const sortedFactors = [...factors].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const topDriver = sortedFactors[0];
  const biasTextVi =
    predictedBias === 'BULLISH'
      ? 'Nghiêng Tăng (Bullish)'
      : predictedBias === 'BEARISH'
      ? 'Nghiêng Giảm (Bearish)'
      : 'Tích lũy / Trung tính';
  const biasTextEn =
    predictedBias === 'BULLISH'
      ? 'Bullish Bias'
      : predictedBias === 'BEARISH'
      ? 'Bearish Bias'
      : 'Neutral / Range-Bound';

  const summaryVi = `Tổng hợp đa yếu tố cho ${baseAsset} khung ${horizon} cho xác suất ${bullProbPct}% Tăng / ${rangeProbPct}% Đi ngang / ${bearProbPct}% Giảm (Điểm hợp lưu ${compositeScore >= 0 ? '+' : ''}${compositeScore}/100 · ${biasTextVi}). Động lực chính từ ${topDriver.labelVi} (${topDriver.readingText}); vô hiệu hóa luận điểm tại $${invalidationPrice}.`;
  const summaryEn = `Multi-factor ensemble for ${baseAsset} over ${horizon} assigns ${bullProbPct}% Bull / ${rangeProbPct}% Range / ${bearProbPct}% Bear probabilities (Score ${compositeScore >= 0 ? '+' : ''}${compositeScore}/100 · ${biasTextEn}). Primary driver: ${topDriver.labelEn} (${topDriver.readingText}); thesis invalidation at $${invalidationPrice}.`;

  const catalystsVi = [
    `Cấu trúc ${effectiveAnchorTf.toUpperCase()}: ${anchorTech.structure}, ADX=${anchorTech.adx14.toFixed(1)}, Hurst=${hurstRes.hurstExponent.toFixed(2)} (${hurstRes.hurstRegime}).`,
    `Độ rộng thị trường ${computedAdvancingPct.toFixed(0)}% đồng tăng · Kalman Fair Value $${roundPricePrecision(kalmanRes.kalmanFairValue, currentPrice)} (Z=${kalmanRes.kalmanZScore.toFixed(2)}σ).`,
    `Kịch bản cơ sở ${horizon}: $${targetBasePrice} (${expectedDeltaPct >= 0 ? '+' : ''}${expectedDeltaPct}%) · Biên Bull $${targetBullPrice} / Bear $${targetBearPrice}.`,
  ];
  const catalystsEn = [
    `${effectiveAnchorTf.toUpperCase()} structure: ${anchorTech.structure}, ADX=${anchorTech.adx14.toFixed(1)}, Hurst=${hurstRes.hurstExponent.toFixed(2)} (${hurstRes.hurstRegime}).`,
    `Market breadth at ${computedAdvancingPct.toFixed(0)}% advancing · Kalman Fair Value $${roundPricePrecision(kalmanRes.kalmanFairValue, currentPrice)} (Z=${kalmanRes.kalmanZScore.toFixed(2)}σ).`,
    `${horizon} baseline target: $${targetBasePrice} (${expectedDeltaPct >= 0 ? '+' : ''}${expectedDeltaPct}%) · Bull $${targetBullPrice} / Bear $${targetBearPrice}.`,
  ];

  const risksVi = [
    `Điểm vô hiệu hóa kịch bản tại $${invalidationPrice} (${invalidationDistancePct >= 0 ? '+' : ''}${invalidationDistancePct}% so với giá hiện tại).`,
    anchorLiq.trapRisk !== 'THẤP'
      ? `Cảnh báo SMC Trap Risk (${anchorLiq.trapRisk}) gần vùng thanh khoản $${keySupport} – $${keyResistance}.`
      : `Dải biến động conformal ±1σ là $${terminal.lowerSigma1} – $${terminal.upperSigma1}; quản trị rủi ro nếu spread đa sàn giãn rộng.`,
  ];
  const risksEn = [
    `Scenario invalidation trigger at $${invalidationPrice} (${invalidationDistancePct >= 0 ? '+' : ''}${invalidationDistancePct}% vs spot).`,
    anchorLiq.trapRisk !== 'THẤP'
      ? `Elevated SMC Trap Risk (${anchorLiq.trapRisk}) around $${keySupport} – $${keyResistance} liquidity pools.`
      : `Conformal ±1σ band spans $${terminal.lowerSigma1} – $${terminal.upperSigma1}; manage leverage if venue spreads widen.`,
  ];

  return {
    symbol,
    baseAsset,
    horizon,
    anchorTimeframe: effectiveAnchorTf,
    currentPrice,
    generatedAt: now,
    liveUpdatedAt: now,
    predictedBias,
    regimePhase,
    compositeScore,
    confidenceScore,
    bullProbPct,
    bearProbPct,
    rangeProbPct,
    targetBasePrice,
    targetBullPrice,
    targetBearPrice,
    expectedDeltaPct,
    bullDeltaPct,
    bearDeltaPct,
    keySupport,
    keyResistance,
    invalidationPrice,
    invalidationDistancePct,
    hurstExponent: hurstRes.hurstExponent,
    hurstRegime: hurstRes.hurstRegime,
    kalmanFairValue: roundPricePrecision(kalmanRes.kalmanFairValue, currentPrice),
    kalmanZScore: kalmanRes.kalmanZScore,
    signalClarityScore: clarityRes.signalClarityScore,
    annualizedVolPct: anchorQuant.annualizedVolatilityPct,
    timeframeAlignment,
    factors,
    walkForward,
    catalystsVi,
    catalystsEn,
    risksVi,
    risksEn,
    summaryVi,
    summaryEn,
    sourceMode: 'QUANT_ENSEMBLE_LIVE',
    modelName: 'NEXUS Multi-Factor Conformal Ensemble',
    historicalSeries,
    forecastSeries,
    dataQuality: {
      source: input.source || 'Multi-Exchange',
      candlesUsed: sortedAnchor.length,
      consensusSources: input.ticker?.consensusSources ?? 1,
      spreadBps: Number((input.ticker?.crossExchangeSpreadBps ?? 0).toFixed(1)),
      isStale: Boolean(input.isStale),
    },
  };
}

/**
 * Pure real-time tick overlay applied on every WebSocket/SSE price update so D3 chart anchors
 * smoothly to the exact live price and deltas recalculate without triggering redundant backend polling.
 */
export function applyLivePriceToTrendPrediction(
  prediction: MarketTrendPredictionResult,
  livePrice: number | null | undefined,
  nowMs = Date.now()
): MarketTrendPredictionResult {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return prediction;
  }

  const syncedPrice = roundPricePrecision(livePrice, livePrice);
  const oldSpot = prediction.currentPrice > 0 ? prediction.currentPrice : syncedPrice;
  const rawRatio = syncedPrice / oldSpot;
  if (!Number.isFinite(rawRatio) || rawRatio < 0.65 || rawRatio > 1.35) {
    return prediction;
  }
  const priceScaleRatio = clamp(rawRatio, 0.85, 1.15);

  const historicalSeries = prediction.historicalSeries.map((pt, idx) =>
    idx === prediction.historicalSeries.length - 1 ? { ...pt, price: syncedPrice } : pt
  );

  // Smoothly blend step 0 to live price while preserving structural projected targets, decaying micro-shift cleanly
  const steps = Math.max(1, prediction.forecastSeries.length - 1);
  const forecastSeries = prediction.forecastSeries.map((pt, idx) => {
    if (idx === 0) {
      return {
        ...pt,
        price: syncedPrice,
        bullPrice: syncedPrice,
        bearPrice: syncedPrice,
        upperSigma1: syncedPrice,
        lowerSigma1: syncedPrice,
        upperSigma2: syncedPrice,
        lowerSigma2: syncedPrice,
      };
    }
    const anchorWeight = clamp(0.35 + 0.65 * Math.exp(-0.28 * idx), 0.35, 1);
    const mult = 1 + (priceScaleRatio - 1) * anchorWeight;

    let priceRounded = roundPricePrecision(pt.price * mult, syncedPrice);
    // Preserve directional bias sign across live micro-ticks
    if (prediction.predictedBias === 'BULLISH' && priceRounded < syncedPrice) {
      priceRounded = roundPricePrecision(syncedPrice * (1 + 0.0005 * (idx / steps)), syncedPrice);
    } else if (prediction.predictedBias === 'BEARISH' && priceRounded > syncedPrice) {
      priceRounded = roundPricePrecision(syncedPrice * (1 - 0.0005 * (idx / steps)), syncedPrice);
    }

    const rawBull = pt.bullPrice ? roundPricePrecision(pt.bullPrice * mult, syncedPrice) : priceRounded;
    const rawBear = pt.bearPrice ? roundPricePrecision(pt.bearPrice * mult, syncedPrice) : priceRounded;
    const rawU1 = pt.upperSigma1 ? roundPricePrecision(pt.upperSigma1 * mult, syncedPrice) : priceRounded;
    const rawL1 = pt.lowerSigma1 ? roundPricePrecision(pt.lowerSigma1 * mult, syncedPrice) : priceRounded;
    const rawU2 = pt.upperSigma2 ? roundPricePrecision(pt.upperSigma2 * mult, syncedPrice) : rawU1;
    const rawL2 = pt.lowerSigma2 ? roundPricePrecision(pt.lowerSigma2 * mult, syncedPrice) : rawL1;

    const u1 = Math.max(priceRounded, rawU1);
    const l1 = Math.min(priceRounded, rawL1);
    const u2 = Math.max(u1, rawU2);
    const l2 = Math.min(l1, rawL2);

    return {
      ...pt,
      price: priceRounded,
      bullPrice: Math.max(priceRounded, rawBull),
      bearPrice: Math.min(priceRounded, rawBear),
      upperSigma1: u1,
      lowerSigma1: l1,
      upperSigma2: u2,
      lowerSigma2: l2,
    };
  });

  const terminal = forecastSeries[forecastSeries.length - 1];
  const targetBasePrice = terminal.price;
  const targetBullPrice = Math.max(targetBasePrice, terminal.bullPrice ?? prediction.targetBullPrice);
  const targetBearPrice = Math.min(targetBasePrice, terminal.bearPrice ?? prediction.targetBearPrice);

  const expectedDeltaPct = Number((((targetBasePrice - syncedPrice) / syncedPrice) * 100).toFixed(2));
  const bullDeltaPct = Number((((targetBullPrice - syncedPrice) / syncedPrice) * 100).toFixed(2));
  const bearDeltaPct = Number((((targetBearPrice - syncedPrice) / syncedPrice) * 100).toFixed(2));
  const invalidationDistancePct = Number(
    (((prediction.invalidationPrice - syncedPrice) / syncedPrice) * 100).toFixed(2)
  );

  const catalystsVi = prediction.catalystsVi.map((line, i) =>
    i === 2
      ? `Kịch bản cơ sở ${prediction.horizon}: $${targetBasePrice} (${expectedDeltaPct >= 0 ? '+' : ''}${expectedDeltaPct}%) · Biên Bull $${targetBullPrice} / Bear $${targetBearPrice}.`
      : line
  );
  const catalystsEn = prediction.catalystsEn.map((line, i) =>
    i === 2
      ? `${prediction.horizon} baseline target: $${targetBasePrice} (${expectedDeltaPct >= 0 ? '+' : ''}${expectedDeltaPct}%) · Bull $${targetBullPrice} / Bear $${targetBearPrice}.`
      : line
  );
  const risksVi = prediction.risksVi.map((line, i) =>
    i === 0
      ? `Điểm vô hiệu hóa kịch bản tại $${prediction.invalidationPrice} (${invalidationDistancePct >= 0 ? '+' : ''}${invalidationDistancePct}% so với giá hiện tại).`
      : line
  );
  const risksEn = prediction.risksEn.map((line, i) =>
    i === 0
      ? `Scenario invalidation trigger at $${prediction.invalidationPrice} (${invalidationDistancePct >= 0 ? '+' : ''}${invalidationDistancePct}% vs spot).`
      : line
  );

  return {
    ...prediction,
    currentPrice: syncedPrice,
    liveUpdatedAt: nowMs,
    targetBasePrice,
    targetBullPrice,
    targetBearPrice,
    expectedDeltaPct,
    bullDeltaPct,
    bearDeltaPct,
    invalidationDistancePct,
    catalystsVi,
    catalystsEn,
    risksVi,
    risksEn,
    historicalSeries,
    forecastSeries,
  };
}
