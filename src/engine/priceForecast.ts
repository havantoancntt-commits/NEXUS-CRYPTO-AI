import {
  LiquidityMetrics,
  OHLCV,
  PriceForecastBias,
  PriceForecastPoint,
  PriceForecastResult,
  QuantMetrics,
  TechnicalMetrics,
  Timeframe,
} from './types';

export function getTimeframeStepMs(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '30m':
      return 30 * 60_000;
    case '1h':
      return 3600_000;
    case '4h':
      return 4 * 3600_000;
    case '1d':
      return 24 * 3600_000;
    case '1w':
      return 7 * 24 * 3600_000;
    default:
      return 3600_000;
  }
}

export function roundPricePrecision(value: number, referencePrice: number): number {
  if (!Number.isFinite(value) || value <= 0) return Math.max(0, referencePrice || 0);
  const abs = Math.abs(referencePrice || value);
  const decimals = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 7;
  return Number(value.toFixed(decimals));
}

export function classifyPriceForecastBias(changePct: number, thresholdPct = 0.6): PriceForecastBias {
  if (changePct >= thresholdPct) return 'TĂNG GIÁ (BULLISH)';
  if (changePct <= -thresholdPct) return 'GIẢM GIÁ (BEARISH)';
  return 'TRUNG TÍNH (SIDEWAYS)';
}

export interface BuildQuantPriceForecastInput {
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCV[];
  tech: TechnicalMetrics;
  quant: QuantMetrics;
  liquidity: LiquidityMetrics;
  horizonSteps?: number;
  source?: string;
  isStale?: boolean;
}

export function buildQuantPriceForecastBaseline(
  input: BuildQuantPriceForecastInput
): PriceForecastResult {
  const {
    symbol,
    timeframe,
    candles,
    tech,
    quant,
    liquidity,
    horizonSteps = 12,
    source = 'Multi-Exchange',
    isStale = false,
  } = input;

  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const stepMs = getTimeframeStepMs(timeframe);
  const steps = Math.max(6, Math.min(36, Math.round(horizonSteps)));
  const currentPrice =
    sorted.length > 0 ? sorted[sorted.length - 1].close : tech.currentPrice || 1;
  const anchorTs =
    sorted.length > 0 ? sorted[sorted.length - 1].time : Date.now();

  const tail = sorted.slice(-36);
  const historicalSeries: PriceForecastPoint[] =
    tail.length > 0
      ? tail.map((c, idx) => ({
          stepIndex: idx - (tail.length - 1),
          timestamp: c.time,
          kind: 'HISTORICAL',
          price: roundPricePrecision(c.close, currentPrice),
        }))
      : [
          {
            stepIndex: 0,
            timestamp: anchorTs,
            kind: 'HISTORICAL',
            price: roundPricePrecision(currentPrice, currentPrice),
          },
        ];

  // Step volatility fraction from historical log-returns blended with ATR%
  const logReturns: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = Math.max(1e-12, sorted[i - 1].close);
    const curr = Math.max(1e-12, sorted[i].close);
    logReturns.push(Math.log(curr / prev));
  }
  const recentReturns = logReturns.slice(-24);
  const meanRet =
    recentReturns.length > 0
      ? recentReturns.reduce((s, r) => s + r, 0) / recentReturns.length
      : 0;
  const varRet =
    recentReturns.length > 1
      ? recentReturns.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) /
        (recentReturns.length - 1)
      : 0.0001;
  const empiricalStepVol = Math.sqrt(Math.max(1e-7, varRet));
  const atrStepVol = Math.max(0.002, (tech.atrPct || 1.2) / 100);
  const stepVol = Math.min(0.06, Math.max(0.0025, 0.55 * empiricalStepVol + 0.45 * atrStepVol));

  // Directional drift combining Kalman slope, technical trendScore, and Hurst regime
  const adv = quant.advanced;
  const hurst = adv?.hurstExponent ?? 0.5;
  const kalmanSlope = (adv?.kalmanSlopePct ?? 0) / 100;
  const trendBias = Math.max(-1, Math.min(1, (tech.trendScore || 0) / 100));
  const hurstScale = hurst > 0.54 ? 1.18 : hurst < 0.46 ? 0.65 : 0.9;

  // Mean reversion pull when stretched far from Kalman fair value or VWAP
  const kalmanPull =
    adv && Number.isFinite(adv.kalmanZScore)
      ? Math.max(-0.004, Math.min(0.004, -adv.kalmanZScore * 0.0012))
      : 0;

  const rawStepDrift =
    (0.45 * meanRet + 0.35 * kalmanSlope + 0.2 * trendBias * stepVol * 0.45) * hurstScale +
    kalmanPull;
  const clampedStepDrift = Math.max(-stepVol * 0.65, Math.min(stepVol * 0.65, rawStepDrift));

  // Support & resistance anchors
  const supportCandidates = [
    ...tech.supportLevels.filter((v) => v > 0 && v < currentPrice),
    tech.bbLower > 0 && tech.bbLower < currentPrice ? tech.bbLower : 0,
    ...(liquidity.sellSidePools.filter((v) => v > 0 && v < currentPrice)),
  ].filter((v) => v > 0);

  const resistanceCandidates = [
    ...tech.resistanceLevels.filter((v) => v > currentPrice),
    tech.bbUpper > currentPrice ? tech.bbUpper : 0,
    ...(liquidity.buySidePools.filter((v) => v > currentPrice)),
  ].filter((v) => v > 0);

  const keySupport = roundPricePrecision(
    supportCandidates.length > 0
      ? Math.max(...supportCandidates)
      : currentPrice * (1 - stepVol * Math.sqrt(steps) * 1.1),
    currentPrice
  );
  const keyResistance = roundPricePrecision(
    resistanceCandidates.length > 0
      ? Math.min(...resistanceCandidates)
      : currentPrice * (1 + stepVol * Math.sqrt(steps) * 1.1),
    currentPrice
  );

  const forecastSeries: PriceForecastPoint[] = [
    {
      stepIndex: 0,
      timestamp: anchorTs,
      kind: 'FORECAST',
      price: roundPricePrecision(currentPrice, currentPrice),
      lowerBand: roundPricePrecision(currentPrice, currentPrice),
      upperBand: roundPricePrecision(currentPrice, currentPrice),
      bullScenarioPrice: roundPricePrecision(currentPrice, currentPrice),
      bearScenarioPrice: roundPricePrecision(currentPrice, currentPrice),
    },
  ];

  let cumulativeReturn = 0;
  for (let h = 1; h <= steps; h++) {
    const decay = Math.exp(-0.09 * (h - 1));
    const microWave =
      Math.sin((h / Math.max(6, steps)) * Math.PI * 1.5) * stepVol * 0.14;
    cumulativeReturn += clampedStepDrift * decay + microWave;
    const boundedCum = Math.max(-0.35, Math.min(0.45, cumulativeReturn));

    const projected = Math.max(1e-9, currentPrice * Math.exp(boundedCum));
    const sigmaHorizon = stepVol * Math.sqrt(h);
    const bandMult = 1.64; // ~90-95% short-term confidence envelope

    const lowerBand = Math.max(1e-9, projected * Math.exp(-bandMult * sigmaHorizon));
    const upperBand = projected * Math.exp(bandMult * sigmaHorizon);
    const bullScenarioPrice = projected * Math.exp(0.95 * sigmaHorizon);
    const bearScenarioPrice = Math.max(1e-9, projected * Math.exp(-0.95 * sigmaHorizon));

    forecastSeries.push({
      stepIndex: h,
      timestamp: anchorTs + h * stepMs,
      kind: 'FORECAST',
      price: roundPricePrecision(projected, currentPrice),
      lowerBand: roundPricePrecision(lowerBand, currentPrice),
      upperBand: roundPricePrecision(upperBand, currentPrice),
      bullScenarioPrice: roundPricePrecision(bullScenarioPrice, currentPrice),
      bearScenarioPrice: roundPricePrecision(bearScenarioPrice, currentPrice),
    });
  }

  const terminal = forecastSeries[forecastSeries.length - 1];
  const expectedTargetPrice = terminal.price;
  const expectedChangePct =
    currentPrice > 0
      ? Number((((expectedTargetPrice - currentPrice) / currentPrice) * 100).toFixed(2))
      : 0;
  const upperTargetPrice = terminal.upperBand ?? expectedTargetPrice;
  const lowerTargetPrice = terminal.lowerBand ?? expectedTargetPrice;
  const biasLabel = classifyPriceForecastBias(expectedChangePct, 0.55);

  const clarity = adv?.signalClarityScore ?? 55;
  const adxBonus = Math.min(14, Math.max(0, (tech.adx14 - 15) * 0.45));
  const confidenceScore = Math.round(
    Math.max(36, Math.min(84, 42 + clarity * 0.32 + adxBonus - (isStale ? 15 : 0)))
  );

  const cleanCoin = symbol.replace('USDT', '');
  const aiRationaleVi = `Mô hình định lượng Kalman–Drift trên ${sorted.length} nến ${timeframe.toUpperCase()} lịch sử của ${cleanCoin} dự báo xu hướng ${
    biasLabel === 'TĂNG GIÁ (BULLISH)'
      ? 'nghiêng tăng'
      : biasLabel === 'GIẢM GIÁ (BEARISH)'
      ? 'nghiêng giảm'
      : 'tích lũy đi ngang'
  } (${expectedChangePct >= 0 ? '+' : ''}${expectedChangePct}%) quanh vùng hỗ trợ $${keySupport} và kháng cự $${keyResistance}.`;

  const catalysts = [
    `Cấu trúc ${timeframe.toUpperCase()} hiện tại: ${tech.structure} · RSI(14)=${tech.rsi14.toFixed(1)}, ADX=${tech.adx14.toFixed(1)}.`,
    adv
      ? `Hurst=${adv.hurstExponent.toFixed(2)} (${adv.hurstRegime}) · Kalman Z-Score=${adv.kalmanZScore.toFixed(2)}σ.`
      : `ATR%=${tech.atrPct.toFixed(2)}% · VWAP=$${roundPricePrecision(tech.vwap, currentPrice)}.`,
    `Biên độ tin cậy +${steps} nến: $${lowerTargetPrice} – $${upperTargetPrice}.`,
  ];

  const risks = [
    `Rủi ro phá vỡ vùng ${biasLabel === 'GIẢM GIÁ (BEARISH)' ? `kháng cự $${keyResistance}` : `hỗ trợ $${keySupport}`} khi thanh khoản biến động đột biến.`,
    liquidity.trapRisk !== 'THẤP'
      ? `Cảnh báo bẫy thanh khoản SMC (${liquidity.trapRisk}) gần các vùng pool giá.`
      : `CVaR 95% theo nến ở mức ${(adv?.cvar95Pct ?? tech.atrPct * 1.4).toFixed(2)}%, cần tuân thủ dừng lỗ.`,
  ];

  return {
    symbol,
    timeframe,
    horizonSteps: steps,
    currentPrice: roundPricePrecision(currentPrice, currentPrice),
    generatedAt: Date.now(),
    expectedTargetPrice,
    expectedChangePct,
    upperTargetPrice,
    lowerTargetPrice,
    keySupport,
    keyResistance,
    biasLabel,
    confidenceScore,
    sourceMode: 'QUANT_KALMAN_BASELINE',
    agentTitle: 'Quant Kalman–Drift Baseline',
    modelName: 'Kalman-ATR Forecaster',
    aiRationaleVi,
    catalysts,
    risks,
    historicalSeries,
    forecastSeries,
    dataQuality: {
      candlesUsed: sorted.length,
      source,
      isStale,
    },
  };
}

export interface AiPriceForecastPayload {
  stepDeltasPct: number[];
  biasLabel?: PriceForecastBias;
  confidenceScore?: number;
  keySupport?: number;
  keyResistance?: number;
  rationaleVi?: string;
  catalysts?: string[];
  risks?: string[];
}

export function mergeAiAgentPriceForecast(
  baseline: PriceForecastResult,
  aiPayload: AiPriceForecastPayload,
  modelName = 'gemini-4-hydrogen'
): PriceForecastResult {
  const steps = baseline.horizonSteps;
  const currentPrice = Math.max(1e-9, baseline.currentPrice);
  const rawDeltas = Array.isArray(aiPayload.stepDeltasPct) ? aiPayload.stepDeltasPct : [];

  // Derive realistic max cumulative excursion based on baseline envelope width
  const baselineTerminal = baseline.forecastSeries[baseline.forecastSeries.length - 1];
  const baseBandPct =
    baselineTerminal.upperBand && currentPrice > 0
      ? Math.max(3, ((baselineTerminal.upperBand - currentPrice) / currentPrice) * 100 * 1.65)
      : 12;

  const mergedForecast: PriceForecastPoint[] = [baseline.forecastSeries[0]];

  for (let h = 1; h <= steps; h++) {
    const basePt = baseline.forecastSeries[h];
    const baseDeltaPct = ((basePt.price - currentPrice) / currentPrice) * 100;
    const rawAiDelta = rawDeltas[h - 1];
    const maxStepCap = Math.min(38, baseBandPct * Math.sqrt(h / steps) + 1.5);

    const validAiDelta =
      typeof rawAiDelta === 'number' && Number.isFinite(rawAiDelta)
        ? Math.max(-maxStepCap, Math.min(maxStepCap, rawAiDelta))
        : baseDeltaPct;

    // Smoothly anchor first 2 steps so curve joins live candle seamlessly
    const aiWeight = h === 1 ? 0.55 : h === 2 ? 0.78 : 1;
    const blendedDeltaPct = baseDeltaPct * (1 - aiWeight) + validAiDelta * aiWeight;
    const blendedPrice = Math.max(1e-9, currentPrice * (1 + blendedDeltaPct / 100));

    // Preserve baseline statistical cone ratio around the AI Agent curve
    const baseLowerPct =
      basePt.lowerBand && basePt.price > 0 ? (basePt.price - basePt.lowerBand) / basePt.price : 0.015;
    const baseUpperPct =
      basePt.upperBand && basePt.price > 0 ? (basePt.upperBand - basePt.price) / basePt.price : 0.015;
    const bullDelta =
      basePt.bullScenarioPrice && basePt.price > 0
        ? (basePt.bullScenarioPrice - basePt.price) / basePt.price
        : 0.009;
    const bearDelta =
      basePt.bearScenarioPrice && basePt.price > 0
        ? (basePt.price - basePt.bearScenarioPrice) / basePt.price
        : 0.009;

    mergedForecast.push({
      stepIndex: h,
      timestamp: basePt.timestamp,
      kind: 'FORECAST',
      price: roundPricePrecision(blendedPrice, currentPrice),
      lowerBand: roundPricePrecision(Math.max(1e-9, blendedPrice * (1 - baseLowerPct)), currentPrice),
      upperBand: roundPricePrecision(blendedPrice * (1 + baseUpperPct), currentPrice),
      bullScenarioPrice: roundPricePrecision(blendedPrice * (1 + bullDelta), currentPrice),
      bearScenarioPrice: roundPricePrecision(
        Math.max(1e-9, blendedPrice * (1 - bearDelta)),
        currentPrice
      ),
    });
  }

  const terminal = mergedForecast[mergedForecast.length - 1];
  const expectedTargetPrice = terminal.price;
  const expectedChangePct = Number(
    (((expectedTargetPrice - currentPrice) / currentPrice) * 100).toFixed(2)
  );
  const upperTargetPrice = terminal.upperBand ?? expectedTargetPrice;
  const lowerTargetPrice = terminal.lowerBand ?? expectedTargetPrice;

  const validBiases: PriceForecastBias[] = [
    'TĂNG GIÁ (BULLISH)',
    'GIẢM GIÁ (BEARISH)',
    'TRUNG TÍNH (SIDEWAYS)',
  ];
  const biasLabel =
    aiPayload.biasLabel && validBiases.includes(aiPayload.biasLabel)
      ? aiPayload.biasLabel
      : classifyPriceForecastBias(expectedChangePct, 0.55);

  const confidenceScore =
    typeof aiPayload.confidenceScore === 'number' && Number.isFinite(aiPayload.confidenceScore)
      ? Math.round(Math.max(25, Math.min(92, aiPayload.confidenceScore)))
      : baseline.confidenceScore;

  const keySupport =
    typeof aiPayload.keySupport === 'number' &&
    Number.isFinite(aiPayload.keySupport) &&
    aiPayload.keySupport > 0 &&
    aiPayload.keySupport < currentPrice * 1.05
      ? roundPricePrecision(aiPayload.keySupport, currentPrice)
      : baseline.keySupport;

  const keyResistance =
    typeof aiPayload.keyResistance === 'number' &&
    Number.isFinite(aiPayload.keyResistance) &&
    aiPayload.keyResistance > currentPrice * 0.95
      ? roundPricePrecision(aiPayload.keyResistance, currentPrice)
      : baseline.keyResistance;

  return {
    ...baseline,
    generatedAt: Date.now(),
    expectedTargetPrice,
    expectedChangePct,
    upperTargetPrice,
    lowerTargetPrice,
    keySupport,
    keyResistance,
    biasLabel,
    confidenceScore,
    sourceMode: 'GEMINI_AI_AGENT',
    agentTitle: 'AI Price Forecast Agent (AG-02 · AG-03 · AG-15)',
    modelName,
    aiRationaleVi:
      aiPayload.rationaleVi && aiPayload.rationaleVi.trim().length > 10
        ? aiPayload.rationaleVi.trim()
        : baseline.aiRationaleVi,
    catalysts:
      Array.isArray(aiPayload.catalysts) && aiPayload.catalysts.length > 0
        ? aiPayload.catalysts.slice(0, 3)
        : baseline.catalysts,
    risks:
      Array.isArray(aiPayload.risks) && aiPayload.risks.length > 0
        ? aiPayload.risks.slice(0, 3)
        : baseline.risks,
    forecastSeries: mergedForecast,
  };
}

/**
 * Pure live-tick overlay for short-term PriceForecastResult.
 * Anchors the historical endpoint & step-0 forecast seamlessly to the latest live tick,
 * smoothly blends near-term trajectory without distortion, and keeps bias/delta/bands consistent.
 */
export function applyLivePriceToPriceForecast(
  forecast: PriceForecastResult,
  livePrice: number | null | undefined
): PriceForecastResult {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return forecast;
  }

  const syncedPrice = roundPricePrecision(livePrice, livePrice);
  const oldSpot = forecast.currentPrice > 0 ? forecast.currentPrice : syncedPrice;
  const rawRatio = syncedPrice / oldSpot;
  if (!Number.isFinite(rawRatio) || rawRatio < 0.65 || rawRatio > 1.35) {
    return forecast;
  }
  const clampedRatio = Math.max(0.85, Math.min(1.15, rawRatio));

  const historicalSeries = forecast.historicalSeries.map((pt, idx) =>
    idx === forecast.historicalSeries.length - 1 ? { ...pt, price: syncedPrice } : pt
  );

  const forecastSeries = forecast.forecastSeries.map((pt, idx) => {
    if (idx === 0) {
      return {
        ...pt,
        price: syncedPrice,
        lowerBand: syncedPrice,
        upperBand: syncedPrice,
        bullScenarioPrice: syncedPrice,
        bearScenarioPrice: syncedPrice,
      };
    }
    const anchorWeight = Math.max(0.3, 0.3 + 0.7 * Math.exp(-0.3 * idx));
    const mult = 1 + (clampedRatio - 1) * anchorWeight;

    const priceRounded = roundPricePrecision(pt.price * mult, syncedPrice);
    const rawLo = pt.lowerBand ? roundPricePrecision(pt.lowerBand * mult, syncedPrice) : priceRounded;
    const rawHi = pt.upperBand ? roundPricePrecision(pt.upperBand * mult, syncedPrice) : priceRounded;
    const rawBull = pt.bullScenarioPrice
      ? roundPricePrecision(pt.bullScenarioPrice * mult, syncedPrice)
      : priceRounded;
    const rawBear = pt.bearScenarioPrice
      ? roundPricePrecision(pt.bearScenarioPrice * mult, syncedPrice)
      : priceRounded;

    return {
      ...pt,
      price: priceRounded,
      lowerBand: Math.min(priceRounded, rawLo),
      upperBand: Math.max(priceRounded, rawHi),
      bullScenarioPrice: Math.max(priceRounded, rawBull),
      bearScenarioPrice: Math.min(priceRounded, rawBear),
    };
  });

  const terminal = forecastSeries[forecastSeries.length - 1];
  const expectedTargetPrice = terminal.price;
  const expectedChangePct =
    syncedPrice > 0 ? Number((((expectedTargetPrice - syncedPrice) / syncedPrice) * 100).toFixed(2)) : 0;
  const upperTargetPrice = Math.max(expectedTargetPrice, terminal.upperBand ?? expectedTargetPrice);
  const lowerTargetPrice = Math.min(expectedTargetPrice, terminal.lowerBand ?? expectedTargetPrice);
  const biasLabel = classifyPriceForecastBias(expectedChangePct, 0.55);

  return {
    ...forecast,
    currentPrice: syncedPrice,
    expectedTargetPrice,
    expectedChangePct,
    upperTargetPrice,
    lowerTargetPrice,
    biasLabel,
    historicalSeries,
    forecastSeries,
  };
}
