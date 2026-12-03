import {
  CvdDivergenceSummary,
  LiquidityMetrics,
  LiquiditySweepDetection,
  LiquidationClusterMap,
  OHLCV,
  OrderBookLevel,
  OrderBookSnapshot,
  OrderBookWallClassification,
  OrderBookWallPersistenceReport,
  PersistedLiquidityWall,
} from './types';

export interface TimedOrderBookSnapshot {
  timestamp: number;
  orderBook: OrderBookSnapshot;
}

function round(n: number, decimals = 2): number {
  if (!Number.isFinite(n)) return 0;
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function formatCompactPrice(p: number): string {
  if (p >= 1000) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  if (p >= 1) return `$${p.toFixed(3)}`;
  return `$${p.toPrecision(4)}`;
}

interface WallClusterBucket {
  side: 'BID' | 'ASK';
  repPrice: number;
  latestNotional: number;
  peakNotional: number;
  latestRatio: number;
  peakRatio: number;
  seenSnapIndices: Set<number>;
  firstSnapIdx: number;
  lastSnapIdx: number;
}

function sumSideNearPrice(
  levels: OrderBookLevel[],
  targetPrice: number,
  tolerancePct = 0.0008
): number {
  let sum = 0;
  for (const lvl of levels) {
    if (lvl.price <= 0) continue;
    if (Math.abs(lvl.price - targetPrice) / targetPrice <= tolerancePct) {
      sum += lvl.totalQuote;
    }
  }
  return sum;
}

/**
 * Tracks L2 order book walls across consecutive live snapshots and checks recent candle price prints
 * to separate genuine passive absorption (walls holding as price tests them) from transient spoofing
 * (large walls pulled before price trades through).
 */
export function analyzeOrderBookWallPersistence(
  snapshots: TimedOrderBookSnapshot[],
  recentCandles: OHLCV[] = []
): OrderBookWallPersistenceReport {
  const validSnaps = snapshots
    .filter((s) => s.orderBook && s.orderBook.bids.length > 0 && s.orderBook.asks.length > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (validSnaps.length === 0) {
    return {
      available: false,
      snapshotCount: 0,
      observationSpanSec: 0,
      absorptionScore: 0,
      spoofingRiskScore: 0,
      dominantVerdict: 'ĐANG QUAN SÁT L2',
      spoofAlertVi: 'Chưa có chuỗi sổ lệnh L2 để kiểm định độ bền tường thanh khoản.',
      trackedBidWalls: [],
      trackedAskWalls: [],
      spoofingEventsCount: 0,
    };
  }

  const latestSnap = validSnaps[validSnaps.length - 1];
  const latestMid =
    (latestSnap.orderBook.bestBid + latestSnap.orderBook.bestAsk) / 2 ||
    latestSnap.orderBook.bestBid ||
    1;
  const totalSnaps = validSnaps.length;
  const observationSpanSec =
    totalSnaps >= 2
      ? Math.max(1, Math.round((latestSnap.timestamp - validSnaps[0].timestamp) / 1000))
      : 0;

  // Relevant recent candles covering the observation window (at least last 2 bars)
  const relevantCandles =
    recentCandles.length > 0
      ? recentCandles.slice(-Math.max(2, Math.min(6, recentCandles.length)))
      : [];

  const priceTouchedLevel = (side: 'BID' | 'ASK', wallPrice: number): boolean => {
    if (relevantCandles.length === 0 || wallPrice <= 0) return false;
    for (const c of relevantCandles) {
      if (side === 'BID') {
        if (c.low <= wallPrice * 1.0018) return true;
      } else {
        if (c.high >= wallPrice * 0.9982) return true;
      }
    }
    return false;
  };

  const trackSide = (side: 'BID' | 'ASK'): PersistedLiquidityWall[] => {
    const buckets: WallClusterBucket[] = [];

    validSnaps.forEach((snap, snapIdx) => {
      const levels = side === 'BID' ? snap.orderBook.bids : snap.orderBook.asks;
      if (levels.length === 0) return;
      const totalQ = levels.reduce((s, l) => s + l.totalQuote, 0);
      const avgQ = totalQ / Math.max(1, levels.length);
      if (avgQ <= 0) return;

      // Consider top 5 heaviest concentrations per frame
      const majorLevels = [...levels]
        .sort((a, b) => b.totalQuote - a.totalQuote)
        .slice(0, 5)
        .filter((l) => l.totalQuote >= avgQ * 1.45);

      for (const lvl of majorLevels) {
        let bucket = buckets.find(
          (b) => Math.abs(b.repPrice - lvl.price) / Math.max(1e-9, b.repPrice) <= 0.0008
        );
        const ratio = lvl.totalQuote / avgQ;
        if (!bucket) {
          bucket = {
            side,
            repPrice: lvl.price,
            latestNotional: 0,
            peakNotional: lvl.totalQuote,
            latestRatio: ratio,
            peakRatio: ratio,
            seenSnapIndices: new Set([snapIdx]),
            firstSnapIdx: snapIdx,
            lastSnapIdx: snapIdx,
          };
          buckets.push(bucket);
        } else {
          bucket.seenSnapIndices.add(snapIdx);
          bucket.lastSnapIdx = snapIdx;
          if (lvl.totalQuote > bucket.peakNotional) {
            bucket.peakNotional = lvl.totalQuote;
            bucket.peakRatio = ratio;
          }
        }
      }
    });

    // Re-evaluate each bucket against the LATEST snapshot to detect silent cancellations (Spoofing)
    const latestLevels = side === 'BID' ? latestSnap.orderBook.bids : latestSnap.orderBook.asks;
    const latestAvg =
      latestLevels.reduce((s, l) => s + l.totalQuote, 0) / Math.max(1, latestLevels.length);

    const results: PersistedLiquidityWall[] = buckets.map((b) => {
      const latestAtBucket = sumSideNearPrice(latestLevels, b.repPrice, 0.0008);
      const latestRatio = latestAvg > 0 ? latestAtBucket / latestAvg : 0;
      const seenCount = b.seenSnapIndices.size;
      const persistencePct = round((seenCount / totalSnaps) * 100, 1);
      const distancePct =
        side === 'BID'
          ? round(Math.max(0, ((latestMid - b.repPrice) / latestMid) * 100), 3)
          : round(Math.max(0, ((b.repPrice - latestMid) / latestMid) * 100), 3);

      const touched = priceTouchedLevel(side, b.repPrice);
      const nearPriceNow = distancePct <= 0.35;
      const vanishedRatio = b.peakNotional > 0 ? latestAtBucket / b.peakNotional : 1;

      let classification: OrderBookWallClassification = 'FRESH_WALL';
      let statusNoteVi = 'Tường mới xuất hiện, đang ghi nhận độ bền L2.';

      if (totalSnaps === 1) {
        classification = 'FRESH_WALL';
        statusNoteVi = 'Nhịp L2 đầu tiên — cần ≥2 nhịp để xác minh tường thật/ảo.';
      } else if (
        b.peakRatio >= 1.8 &&
        b.lastSnapIdx < totalSnaps - 1 &&
        vanishedRatio < 0.28 &&
        !touched &&
        distancePct >= 0.12
      ) {
        classification = 'SPOOFING_SUSPECT';
        statusNoteVi = `Rút ${Math.round((1 - vanishedRatio) * 100)}% lệnh trước khi giá chạm vùng ${formatCompactPrice(b.repPrice)} — dấu hiệu tường ảo Spoofing.`;
      } else if (persistencePct >= 50 && (touched || nearPriceNow) && vanishedRatio >= 0.35) {
        classification = 'REAL_ABSORPTION';
        statusNoteVi = `Giữ vững ${persistencePct}% nhịp L2 ngay khi giá áp sát — dòng tiền hấp thụ thật.`;
      } else if (persistencePct >= 60 && latestAtBucket >= b.peakNotional * 0.45) {
        classification = 'PERSISTENT_WALL';
        statusNoteVi = `Tường neo bền vững qua ${seenCount}/${totalSnaps} nhịp quan sát.`;
      } else if (b.lastSnapIdx === totalSnaps - 1) {
        classification = 'FRESH_WALL';
        statusNoteVi = `Xuất hiện ${seenCount}/${totalSnaps} nhịp gần nhất.`;
      } else {
        // Disappeared near price (likely executed)
        classification = touched ? 'REAL_ABSORPTION' : 'SPOOFING_SUSPECT';
        statusNoteVi = touched
          ? 'Tường đã khớp trực tiếp khi giá quét qua vùng thanh khoản.'
          : 'Tường biến mất đột ngột khỏi sổ lệnh trước khi khớp.';
      }

      return {
        side,
        price: b.repPrice,
        notionalUsd: Math.round(latestAtBucket),
        peakNotionalUsd: Math.round(b.peakNotional),
        distancePct,
        concentrationRatio: round(Math.max(latestRatio, b.peakRatio), 2),
        persistencePct,
        seenCount,
        totalSnapshots: totalSnaps,
        classification,
        priceTouched: touched,
        statusNoteVi,
      };
    });

    // Prioritize spoofing suspects & strongest active walls
    return results
      .sort((a, b) => {
        const score = (w: PersistedLiquidityWall) =>
          (w.classification === 'SPOOFING_SUSPECT' ? 10 : w.classification === 'REAL_ABSORPTION' ? 8 : 4) *
            w.peakNotionalUsd;
        return score(b) - score(a);
      })
      .slice(0, 4);
  };

  const trackedBidWalls = trackSide('BID');
  const trackedAskWalls = trackSide('ASK');
  const allTracked = [...trackedBidWalls, ...trackedAskWalls];

  const spoofingWalls = allTracked.filter((w) => w.classification === 'SPOOFING_SUSPECT');
  const absorptionWalls = allTracked.filter((w) => w.classification === 'REAL_ABSORPTION');
  const persistentWalls = allTracked.filter((w) => w.classification === 'PERSISTENT_WALL');

  let spoofingRiskScore = 0;
  let absorptionScore = 40;

  if (totalSnaps === 1) {
    spoofingRiskScore = 15;
    absorptionScore = 50;
  } else {
    const avgPersistence =
      allTracked.length > 0
        ? allTracked.reduce((s, w) => s + w.persistencePct, 0) / allTracked.length
        : 50;
    const maxSpoofPullRatio = spoofingWalls.reduce((max, w) => {
      const pulled = w.peakNotionalUsd > 0 ? 1 - w.notionalUsd / w.peakNotionalUsd : 0;
      return Math.max(max, pulled);
    }, 0);
    const maxSpoofConcentration = spoofingWalls.reduce(
      (max, w) => Math.max(max, w.concentrationRatio),
      0
    );
    const spoofSeverityBonus =
      spoofingWalls.length > 0
        ? Math.round(maxSpoofPullRatio * 20 + Math.min(18, maxSpoofConcentration * 4))
        : 0;
    spoofingRiskScore = clamp(
      Math.round(spoofingWalls.length * 30 + spoofSeverityBonus + (100 - avgPersistence) * 0.25),
      0,
      98
    );
    absorptionScore = clamp(
      Math.round(avgPersistence * 0.65 + absorptionWalls.length * 22 + persistentWalls.length * 10 - spoofingWalls.length * 18),
      5,
      98
    );
  }

  let dominantVerdict: OrderBookWallPersistenceReport['dominantVerdict'] = 'ĐANG QUAN SÁT L2';
  let spoofAlertVi =
    'Đang ghi nhận nhịp L2 đầu tiên — hệ thống sẽ đối chiếu độ bền tường qua các chu kỳ tiếp theo.';

  if (totalSnaps >= 2) {
    if (spoofingWalls.length > 0 && spoofingRiskScore >= 55) {
      dominantVerdict = 'NGHI VẤN SPOOFING';
      const topSpoof = spoofingWalls[0];
      spoofAlertVi = `Phát hiện ${spoofingWalls.length} tường L2 nghi vấn rút lệnh ảo (Spoofing), nổi bật tường ${topSpoof.side} $${Math.round(topSpoof.peakNotionalUsd / 1000)}K tại ${formatCompactPrice(topSpoof.price)} đã biến mất khi giá chưa chạm.`;
    } else if (absorptionWalls.length > 0 && absorptionScore >= 60) {
      dominantVerdict = 'HẤP THỤ THẬT';
      const topAbs = absorptionWalls[0];
      spoofAlertVi = `Xác nhận tường hấp thụ thật bên ${topAbs.side} ($${Math.round(topAbs.notionalUsd / 1000)}K tại ${formatCompactPrice(topAbs.price)}, bền ${topAbs.persistencePct}%) bảo vệ vùng giá hiện tại.`;
    } else if (persistentWalls.length > 0) {
      dominantVerdict = 'TƯỜNG BỀN VỮNG';
      spoofAlertVi = `Các cụm tường Bid/Ask duy trì ổn định qua ${totalSnaps} nhịp (${observationSpanSec}s) với rủi ro Spoofing thấp (${spoofingRiskScore}/100).`;
    } else {
      dominantVerdict = 'ĐANG QUAN SÁT L2';
      spoofAlertVi = `Sổ lệnh luân chuyển nhanh qua ${totalSnaps} nhịp (${observationSpanSec}s) — chưa có tường đơn lẻ chi phối rõ.`;
    }
  }

  return {
    available: true,
    snapshotCount: totalSnaps,
    observationSpanSec,
    absorptionScore,
    spoofingRiskScore,
    dominantVerdict,
    spoofAlertVi,
    trackedBidWalls,
    trackedAskWalls,
    spoofingEventsCount: spoofingWalls.length,
  };
}

export interface DetectLiquiditySweepInput {
  candles: OHLCV[];
  liquidity: LiquidityMetrics;
  liquidationMap?: LiquidationClusterMap | null;
  cvdSummary?: CvdDivergenceSummary | null;
  wallPersistence?: OrderBookWallPersistenceReport | null;
}

/**
 * Detects institutional stop-hunt / liquidity sweep reversals across the latest 5 candles by combining
 * SMC structural pools + OI Liquidation Clusters + wick rejection + taker CVD & L2 absorption confirmation.
 */
export function detectInstitutionalLiquiditySweep(
  input: DetectLiquiditySweepInput
): LiquiditySweepDetection {
  const { candles, liquidity, liquidationMap, cvdSummary, wallPersistence } = input;
  if (!candles || candles.length < 10) {
    return {
      detected: false,
      direction: 'NONE',
      strengthScore: 0,
      sweptLevelPrice: 0,
      wickExtremePrice: 0,
      wickRecoveryPct: 0,
      candleTime: 0,
      barsAgo: 0,
      oiClusterMatched: null,
      cvdConfirmed: false,
      l2AbsorptionConfirmed: false,
      spoofingConflict: false,
      invalidationPrice: 0,
      verdictVi: 'Chưa đủ dữ liệu nến để kiểm định bẫy quét thanh khoản.',
    };
  }

  const supportPools = [
    ...liquidity.sellSidePools,
    ...liquidity.equalLows,
  ].filter((p) => Number.isFinite(p) && p > 0);
  const resistancePools = [
    ...liquidity.buySidePools,
    ...liquidity.equalHighs,
  ].filter((p) => Number.isFinite(p) && p > 0);

  const shortLiqClusters = (liquidationMap?.clusters ?? []).filter((c) => c.side === 'SHORT_LIQ');
  const longLiqClusters = (liquidationMap?.clusters ?? []).filter((c) => c.side === 'LONG_LIQ');

  let bestSweep: LiquiditySweepDetection | null = null;
  const maxLookback = Math.min(5, candles.length - 4);

  for (let offset = 0; offset < maxLookback; offset++) {
    const idx = candles.length - 1 - offset;
    const bar = candles[idx];
    const range = Math.max(1e-9, bar.high - bar.low);
    const bodyTop = Math.max(bar.open, bar.close);
    const bodyBot = Math.min(bar.open, bar.close);
    const lowerWick = Math.max(0, bodyBot - bar.low);
    const upperWick = Math.max(0, bar.high - bodyTop);
    const lowerWickPct = (lowerWick / range) * 100;
    const upperWickPct = (upperWick / range) * 100;

    // Bar taker confirmation
    const barQuoteVol =
      typeof bar.quoteVolume === 'number' && bar.quoteVolume > 0
        ? bar.quoteVolume
        : bar.volume * bar.close;
    const exactBullTaker =
      typeof bar.takerBuyQuoteVolume === 'number' && barQuoteVol > 0
        ? bar.takerBuyQuoteVolume / barQuoteVol >= 0.515
        : false;
    const exactBearTaker =
      typeof bar.takerBuyQuoteVolume === 'number' && barQuoteVol > 0
        ? bar.takerBuyQuoteVolume / barQuoteVol <= 0.485
        : false;

    // 1. Check Bullish Stop-Hunt Sweep below support pool or Long Liq cluster
    const sweptSupport = supportPools
      .filter((p) => bar.low < p * 0.9994 && bar.close > p * 1.0001)
      .sort((a, b) => a - b)[0];
    const matchedLongCluster = longLiqClusters.find(
      (c) => bar.low <= c.bandMax && bar.close > c.price * 0.999
    );

    if ((sweptSupport || matchedLongCluster) && lowerWickPct >= 34) {
      const refLevel = sweptSupport ?? matchedLongCluster!.price;
      const cvdOk =
        exactBullTaker ||
        bar.close >= bar.open ||
        cvdSummary?.regime === 'TÍCH LŨY SPOT DẪN DẮT' ||
        (cvdSummary?.spotSlopePct ?? 0) > 1.0;
      const l2Ok =
        Boolean(wallPersistence?.available && wallPersistence.absorptionScore >= 55) &&
        (wallPersistence?.trackedBidWalls.some((w) => w.classification === 'REAL_ABSORPTION' || w.classification === 'PERSISTENT_WALL') ?? false);
      const spoofingConflict = Boolean(
        wallPersistence?.trackedBidWalls.some((w) => w.classification === 'SPOOFING_SUSPECT')
      );

      let score = 48 + Math.min(22, Math.round((lowerWickPct - 30) * 0.6));
      if (matchedLongCluster) score += 12;
      if (cvdOk) score += 12;
      if (l2Ok) score += 10;
      if (offset === 0) score += 5;
      if (spoofingConflict) score -= 14;
      score = clamp(score, 20, 98);

      const candidate: LiquiditySweepDetection = {
        detected: true,
        direction: 'BULLISH_REVERSAL',
        strengthScore: score,
        sweptLevelPrice: Number(refLevel.toPrecision(6)),
        wickExtremePrice: bar.low,
        wickRecoveryPct: round(lowerWickPct, 1),
        candleTime: bar.time,
        barsAgo: offset,
        oiClusterMatched: matchedLongCluster ? `LONG_LIQ ${matchedLongCluster.leverageTier}` : null,
        cvdConfirmed: cvdOk,
        l2AbsorptionConfirmed: l2Ok,
        spoofingConflict,
        invalidationPrice: bar.low,
        verdictVi: `Quét thanh khoản đáy (Stop-Hunt LONG) dưới ${formatCompactPrice(refLevel)} với râu rút chân ${round(lowerWickPct, 0)}%${
          matchedLongCluster ? ` trúng cụm thanh lý ${matchedLongCluster.leverageTier}` : ''
        }${cvdOk ? ' · Taker Spot hấp thụ đảo chiều' : ''}.`,
      };
      if (!bestSweep || candidate.strengthScore > bestSweep.strengthScore) {
        bestSweep = candidate;
      }
    }

    // 2. Check Bearish Stop-Hunt Sweep above resistance pool or Short Liq cluster
    const sweptResistance = resistancePools
      .filter((p) => bar.high > p * 1.0006 && bar.close < p * 0.9999)
      .sort((a, b) => b - a)[0];
    const matchedShortCluster = shortLiqClusters.find(
      (c) => bar.high >= c.bandMin && bar.close < c.price * 1.001
    );

    if ((sweptResistance || matchedShortCluster) && upperWickPct >= 34) {
      const refLevel = sweptResistance ?? matchedShortCluster!.price;
      const cvdOk =
        exactBearTaker ||
        bar.close <= bar.open ||
        cvdSummary?.regime === 'PHÂN PHỐI SPOT ÂM THẦM' ||
        cvdSummary?.regime === 'ĐỒNG THUẬN BÁN RÒNG' ||
        (cvdSummary?.spotSlopePct ?? 0) < -1.0;
      const l2Ok =
        Boolean(wallPersistence?.available && wallPersistence.absorptionScore >= 55) &&
        (wallPersistence?.trackedAskWalls.some((w) => w.classification === 'REAL_ABSORPTION' || w.classification === 'PERSISTENT_WALL') ?? false);
      const spoofingConflict = Boolean(
        wallPersistence?.trackedAskWalls.some((w) => w.classification === 'SPOOFING_SUSPECT')
      );

      let score = 48 + Math.min(22, Math.round((upperWickPct - 30) * 0.6));
      if (matchedShortCluster) score += 12;
      if (cvdOk) score += 12;
      if (l2Ok) score += 10;
      if (offset === 0) score += 5;
      if (spoofingConflict) score -= 14;
      score = clamp(score, 20, 98);

      const candidate: LiquiditySweepDetection = {
        detected: true,
        direction: 'BEARISH_REVERSAL',
        strengthScore: score,
        sweptLevelPrice: Number(refLevel.toPrecision(6)),
        wickExtremePrice: bar.high,
        wickRecoveryPct: round(upperWickPct, 1),
        candleTime: bar.time,
        barsAgo: offset,
        oiClusterMatched: matchedShortCluster ? `SHORT_LIQ ${matchedShortCluster.leverageTier}` : null,
        cvdConfirmed: cvdOk,
        l2AbsorptionConfirmed: l2Ok,
        spoofingConflict,
        invalidationPrice: bar.high,
        verdictVi: `Quét thanh khoản đỉnh (Stop-Hunt SHORT) vượt ${formatCompactPrice(refLevel)} với râu xả ${round(upperWickPct, 0)}%${
          matchedShortCluster ? ` trúng cụm thanh lý ${matchedShortCluster.leverageTier}` : ''
        }${cvdOk ? ' · Taker bán áp đảo đảo chiều' : ''}.`,
      };
      if (!bestSweep || candidate.strengthScore > bestSweep.strengthScore) {
        bestSweep = candidate;
      }
    }
  }

  if (bestSweep) return bestSweep;

  return {
    detected: false,
    direction: 'NONE',
    strengthScore: 0,
    sweptLevelPrice: 0,
    wickExtremePrice: 0,
    wickRecoveryPct: 0,
    candleTime: candles[candles.length - 1].time,
    barsAgo: 0,
    oiClusterMatched: null,
    cvdConfirmed: false,
    l2AbsorptionConfirmed: false,
    spoofingConflict: false,
    invalidationPrice: 0,
    verdictVi: 'Chưa ghi nhận cú quét Stop-Hunt vượt cụm thanh khoản hay Swing High/Low gần đây.',
  };
}
