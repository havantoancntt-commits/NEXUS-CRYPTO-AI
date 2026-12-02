import {
  CvdAndLiquidationOverview,
  CvdBarPoint,
  CvdDivergenceRegime,
  CvdDivergenceSummary,
  LeverageTier,
  LiquidityMetrics,
  LiquidationCluster,
  LiquidationClusterMap,
  OHLCV,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatShortTimeLabel(unixMs: number): string {
  const d = new Date(unixMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Computes exact taker buy vs taker sell bar delta in USD.
 * Uses exchange-reported `takerBuyQuoteVolume` and `quoteVolume` when present;
 * otherwise falls back transparently on that bar to CLV-weighted quote volume.
 */
function calcBarTakerDeltaUsd(bar: OHLCV): { deltaUsd: number; quoteVolUsd: number; exactTaker: boolean } {
  const quoteVol =
    typeof bar.quoteVolume === 'number' && Number.isFinite(bar.quoteVolume) && bar.quoteVolume > 0
      ? bar.quoteVolume
      : bar.volume * bar.close;

  if (
    typeof bar.takerBuyQuoteVolume === 'number' &&
    Number.isFinite(bar.takerBuyQuoteVolume) &&
    quoteVol > 0
  ) {
    const buyUsd = clamp(bar.takerBuyQuoteVolume, 0, quoteVol);
    const sellUsd = quoteVol - buyUsd;
    return {
      deltaUsd: buyUsd - sellUsd,
      quoteVolUsd: quoteVol,
      exactTaker: true,
    };
  }

  const range = Math.max(1e-9, bar.high - bar.low);
  const clv = clamp(((bar.close - bar.low) - (bar.high - bar.close)) / range, -1, 1);
  return {
    deltaUsd: quoteVol * clv * 0.55,
    quoteVolUsd: quoteVol,
    exactTaker: false,
  };
}

export interface ComputeCvdLiquidationInput {
  spotCandles: OHLCV[];
  perpCandles: OHLCV[];
  liquidity: LiquidityMetrics;
  currentPrice: number;
  openInterestUsd?: number | null;
  longShortRatio?: number | null;
  fundingRate?: number | null;
  spotSource?: string;
  perpSource?: string;
  now?: number;
}

export function computeCvdAndLiquidationMap(
  input: ComputeCvdLiquidationInput
): CvdAndLiquidationOverview {
  const {
    spotCandles,
    perpCandles,
    liquidity,
    currentPrice,
    openInterestUsd = null,
    longShortRatio = null,
    fundingRate = null,
    spotSource = 'Binance Spot',
    perpSource = 'Binance Futures',
    now = Date.now(),
  } = input;

  // 1. Align Spot & Perp Candles by timestamp for apples-to-apples CVD Divergence
  const perpByTime = new Map<number, OHLCV>();
  for (const p of perpCandles) {
    perpByTime.set(p.time, p);
  }

  const recentSpot = spotCandles.slice(-64);
  const matchedPairs: Array<{ spot: OHLCV; perp: OHLCV }> = [];
  for (const s of recentSpot) {
    const matchedPerp = perpByTime.get(s.time);
    if (matchedPerp) {
      matchedPairs.push({ spot: s, perp: matchedPerp });
    }
  }

  let cvd: CvdDivergenceSummary;
  if (matchedPairs.length >= 12) {
    let spotCum = 0;
    let perpCum = 0;
    const series: CvdBarPoint[] = [];
    let spotVolSumRecent = 0;
    let perpVolSumRecent = 0;
    let spotDeltaRecent = 0;
    let perpDeltaRecent = 0;
    const recentStartIdx = Math.max(0, matchedPairs.length - 12);

    matchedPairs.forEach((pair, idx) => {
      const sDelta = calcBarTakerDeltaUsd(pair.spot);
      const pDelta = calcBarTakerDeltaUsd(pair.perp);
      spotCum += sDelta.deltaUsd;
      perpCum += pDelta.deltaUsd;

      if (idx >= recentStartIdx) {
        spotVolSumRecent += sDelta.quoteVolUsd;
        perpVolSumRecent += pDelta.quoteVolUsd;
        spotDeltaRecent += sDelta.deltaUsd;
        perpDeltaRecent += pDelta.deltaUsd;
      }

      series.push({
        time: pair.spot.time,
        timeLabel: formatShortTimeLabel(pair.spot.time),
        spotBarDeltaUsd: Math.round(sDelta.deltaUsd),
        perpBarDeltaUsd: Math.round(pDelta.deltaUsd),
        spotCvdUsd: Math.round(spotCum),
        perpCvdUsd: Math.round(perpCum),
        cvdGapUsd: Math.round(spotCum - perpCum),
        close: pair.spot.close,
      });
    });

    const spotSlopePct =
      spotVolSumRecent > 0 ? Number(((spotDeltaRecent / spotVolSumRecent) * 100).toFixed(2)) : 0;
    const perpSlopePct =
      perpVolSumRecent > 0 ? Number(((perpDeltaRecent / perpVolSumRecent) * 100).toFixed(2)) : 0;

    const firstRecentClose = matchedPairs[recentStartIdx].spot.close;
    const lastRecentClose = matchedPairs[matchedPairs.length - 1].spot.close;
    const priceChangeWindowPct =
      firstRecentClose > 0
        ? Number((((lastRecentClose - firstRecentClose) / firstRecentClose) * 100).toFixed(2))
        : 0;

    let regime: CvdDivergenceRegime = 'CÂN BẰNG';
    let convictionDelta = 0;
    let verdictVi = 'Dòng tiền Taker Spot và Phái sinh (Perp) đang vận động đồng pha và cân bằng.';

    if (
      spotSlopePct >= 1.6 &&
      (perpSlopePct <= 0.6 || spotSlopePct - perpSlopePct >= 3.5) &&
      priceChangeWindowPct >= -2.5
    ) {
      regime = 'TÍCH LŨY SPOT DẪN DẮT';
      convictionDelta = 6;
      verdictVi = `Tích lũy Spot thực thụ (+${spotSlopePct.toFixed(1)}% dòng mua chủ động vs Perp ${perpSlopePct >= 0 ? '+' : ''}${perpSlopePct.toFixed(1)}%) — cấu trúc tăng lành mạnh.`;
    } else if (
      perpSlopePct >= 2.2 &&
      (spotSlopePct <= -1.2 || perpSlopePct - spotSlopePct >= 4.0) &&
      priceChangeWindowPct >= 0.3
    ) {
      regime = 'KÉO PHÁI SINH (SHORT SQUEEZE)';
      convictionDelta = -8;
      verdictVi = `Đà tăng kéo chủ yếu bởi đòn bẩy Perp (+${perpSlopePct.toFixed(1)}%) trong khi Spot yếu hơn (${spotSlopePct >= 0 ? '+' : ''}${spotSlopePct.toFixed(1)}%) — cảnh báo bẫy FOMO thiếu lực cầu thực.`;
    } else if (spotSlopePct <= -2.0 && priceChangeWindowPct >= -0.4) {
      regime = 'PHÂN PHỐI SPOT ÂM THẦM';
      convictionDelta = -10;
      verdictVi = `Spot bán chủ động mạnh (${spotSlopePct.toFixed(1)}%) dù giá đi ngang/giữ nhịp — dấu hiệu phân phối âm thầm, Risk Gate cảnh báo tránh đu đỉnh LONG.`;
    } else if (spotSlopePct <= -2.0 && perpSlopePct <= -2.0) {
      regime = 'ĐỒNG THUẬN BÁN RÒNG';
      convictionDelta = -4;
      verdictVi = `Cả Spot (${spotSlopePct.toFixed(1)}%) và Perp (${perpSlopePct.toFixed(1)}%) cùng xả ròng chủ động — lực cung áp đảo.`;
    }

    cvd = {
      available: true,
      spotSource,
      perpSource,
      spotCvdUsd: Math.round(spotCum),
      perpCvdUsd: Math.round(perpCum),
      cvdGapUsd: Math.round(spotCum - perpCum),
      spotSlopePct,
      perpSlopePct,
      priceChangeWindowPct,
      regime,
      convictionDelta,
      verdictVi,
      series,
    };
  } else {
    cvd = {
      available: false,
      spotSource,
      perpSource,
      spotCvdUsd: 0,
      perpCvdUsd: 0,
      cvdGapUsd: 0,
      spotSlopePct: 0,
      perpSlopePct: 0,
      priceChangeWindowPct: 0,
      regime: 'CÂN BẰNG',
      convictionDelta: 0,
      verdictVi: 'Không đủ cặp nến Spot & Perpetual Futures đồng thời để tính phân kỳ CVD.',
      series: [],
    };
  }

  // 2. Compute Liquidation Cluster Map anchored to real OI, L/S ratio, Funding & Structural Liquidity Pools
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
    return {
      cvd,
      liquidation: {
        available: false,
        currentPrice: 0,
        openInterestUsd,
        longShortRatio,
        fundingRate,
        clusters: [],
        nearestShortCluster: null,
        nearestLongCluster: null,
        dominantMagnetSide: 'CÂN BẰNG',
        shortLiqTotalUsd: 0,
        longLiqTotalUsd: 0,
        imbalanceRatio: 1,
        magnetSummaryVi: 'Chưa có giá tham chiếu hợp lệ để dựng bản đồ thanh lý.',
        source: perpSource,
      },
      generatedAt: now,
    };
  }

  // Long bias factor from real L/S ratio and funding rate (clamped symmetrically)
  const lsBias = longShortRatio !== null && Number.isFinite(longShortRatio) ? clamp(longShortRatio, 0.45, 2.6) : 1.0;
  const fundingBias =
    fundingRate !== null && Number.isFinite(fundingRate) ? clamp(fundingRate * 450, -0.25, 0.35) : 0;
  const longShare = clamp(lsBias / (1 + lsBias) + fundingBias * 0.25, 0.28, 0.72);
  const shortShare = 1 - longShare;

  const effectiveOi =
    openInterestUsd && Number.isFinite(openInterestUsd) && openInterestUsd > 0
      ? openInterestUsd
      : 0;

  const clusters: LiquidationCluster[] = [];
  const tiers: Array<{ tier: LeverageTier; offsetPct: number; weight: number }> = [
    { tier: '100x', offsetPct: 0.0095, weight: 0.16 },
    { tier: '50x', offsetPct: 0.0195, weight: 0.28 },
    { tier: '25x', offsetPct: 0.039, weight: 0.34 },
    { tier: '10x', offsetPct: 0.072, weight: 0.22 },
  ];

  // Structural liquidity anchor nudges leverage bands toward real Equal Highs/Lows when nearby
  const nearestBuyPool = liquidity.buySidePools.find((p) => p > currentPrice * 1.003);
  const nearestSellPool = liquidity.sellSidePools.find((p) => p < currentPrice * 0.997);

  for (const t of tiers) {
    // Short Liquidation cluster ABOVE price
    let shortTargetPrice = currentPrice * (1 + t.offsetPct);
    let structuralShortBoost = 1.0;
    if (nearestBuyPool && Math.abs(nearestBuyPool - shortTargetPrice) / currentPrice < 0.014) {
      shortTargetPrice = (shortTargetPrice * 0.55 + nearestBuyPool * 0.45);
      structuralShortBoost = 1.28;
    }
    const shortEstUsd = Math.round(effectiveOi * shortShare * t.weight * structuralShortBoost);
    const shortHalfBand = shortTargetPrice * 0.0022;
    clusters.push({
      id: `SHORT_LIQ_${t.tier}`,
      side: 'SHORT_LIQ',
      price: Number(shortTargetPrice.toPrecision(6)),
      bandMin: Number((shortTargetPrice - shortHalfBand).toPrecision(6)),
      bandMax: Number((shortTargetPrice + shortHalfBand).toPrecision(6)),
      estimatedUsd: shortEstUsd,
      leverageTier: t.tier,
      distancePct: Number((((shortTargetPrice - currentPrice) / currentPrice) * 100).toFixed(2)),
      intensityScore: 0, // normalized below
      labelVi: `Thanh lý Short ${t.tier}${structuralShortBoost > 1 ? ' · Hợp lưu Đỉnh' : ''}`,
    });

    // Long Liquidation cluster BELOW price
    let longTargetPrice = currentPrice * (1 - t.offsetPct);
    let structuralLongBoost = 1.0;
    if (nearestSellPool && Math.abs(longTargetPrice - nearestSellPool) / currentPrice < 0.014) {
      longTargetPrice = (longTargetPrice * 0.55 + nearestSellPool * 0.45);
      structuralLongBoost = 1.28;
    }
    const longEstUsd = Math.round(effectiveOi * longShare * t.weight * structuralLongBoost);
    const longHalfBand = longTargetPrice * 0.0022;
    clusters.push({
      id: `LONG_LIQ_${t.tier}`,
      side: 'LONG_LIQ',
      price: Number(longTargetPrice.toPrecision(6)),
      bandMin: Number((longTargetPrice - longHalfBand).toPrecision(6)),
      bandMax: Number((longTargetPrice + longHalfBand).toPrecision(6)),
      estimatedUsd: longEstUsd,
      leverageTier: t.tier,
      distancePct: Number((((longTargetPrice - currentPrice) / currentPrice) * 100).toFixed(2)),
      intensityScore: 0,
      labelVi: `Thanh lý Long ${t.tier}${structuralLongBoost > 1 ? ' · Hợp lưu Đáy' : ''}`,
    });
  }

  const maxEst = Math.max(1, ...clusters.map((c) => c.estimatedUsd));
  for (const c of clusters) {
    c.intensityScore =
      effectiveOi > 0
        ? clamp(Math.round((c.estimatedUsd / maxEst) * 100), 12, 100)
        : clamp(Math.round(c.leverageTier === '25x' ? 88 : c.leverageTier === '50x' ? 74 : 52), 15, 95);
  }

  // Sort high-to-low price like an orderbook / liquidation ladder
  clusters.sort((a, b) => b.price - a.price);

  const shortClusters = clusters
    .filter((c) => c.side === 'SHORT_LIQ')
    .sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));
  const longClusters = clusters
    .filter((c) => c.side === 'LONG_LIQ')
    .sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));

  const nearestShortCluster =
    shortClusters.find((c) => c.leverageTier === '50x' || c.leverageTier === '25x') ?? shortClusters[0] ?? null;
  const nearestLongCluster =
    longClusters.find((c) => c.leverageTier === '50x' || c.leverageTier === '25x') ?? longClusters[0] ?? null;

  const shortLiqTotalUsd = shortClusters.reduce((s, c) => s + c.estimatedUsd, 0);
  const longLiqTotalUsd = longClusters.reduce((s, c) => s + c.estimatedUsd, 0);
  const imbalanceRatio =
    longLiqTotalUsd > 0 ? Number((shortLiqTotalUsd / longLiqTotalUsd).toFixed(2)) : 1;

  let dominantMagnetSide: LiquidationClusterMap['dominantMagnetSide'] = 'CÂN BẰNG';
  if (longLiqTotalUsd > shortLiqTotalUsd * 1.18) dominantMagnetSide = 'LONG_LIQ';
  else if (shortLiqTotalUsd > longLiqTotalUsd * 1.18) dominantMagnetSide = 'SHORT_LIQ';

  const fmtOi = (v: number) =>
    v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : `$${(v / 1e6).toFixed(1)}M`;
  const fmtClusterPrice = (p?: number | null) =>
    p === undefined || p === null
      ? '—'
      : p >= 100
      ? `$${p.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
      : `$${p.toPrecision(4)}`;

  const oiText = effectiveOi > 0 ? ` trên nền OI ${fmtOi(effectiveOi)}` : '';
  const magnetSummaryVi =
    dominantMagnetSide === 'LONG_LIQ'
      ? `Cụm thanh lý Long dày hơn phía dưới (Long/Short pool ${(1 / Math.max(0.1, imbalanceRatio)).toFixed(2)}x${oiText}) — cẩn trọng nhịp quét râu xuống vùng ${fmtClusterPrice(nearestLongCluster?.price)}.`
      : dominantMagnetSide === 'SHORT_LIQ'
      ? `Cụm thanh lý Short tập trung mạnh phía trên (${imbalanceRatio.toFixed(2)}x${oiText}) — dễ kích hoạt Short Squeeze về ${fmtClusterPrice(nearestShortCluster?.price)} nếu Spot bứt phá.`
      : `Mật độ cụm thanh lý hai đầu cân bằng${oiText}; nam châm gần nhất tại ${fmtClusterPrice(nearestShortCluster?.price)} (trên) và ${fmtClusterPrice(nearestLongCluster?.price)} (dưới).`;

  return {
    cvd,
    liquidation: {
      available: effectiveOi > 0 || clusters.length > 0,
      currentPrice,
      openInterestUsd,
      longShortRatio,
      fundingRate,
      clusters,
      nearestShortCluster,
      nearestLongCluster,
      dominantMagnetSide,
      shortLiqTotalUsd,
      longLiqTotalUsd,
      imbalanceRatio,
      magnetSummaryVi,
      source: effectiveOi > 0 ? `${perpSource} OI · Funding · L/S + SMC Pools` : 'SMC Liquidity Pools (Không có OI Futures)',
    },
    generatedAt: now,
  };
}
