import {
  CvdAndLiquidationOverview,
  LiveSignalRadarResponse,
  MacroContextSummary,
  RadarSignalCandidate,
  Timeframe,
  TradingSignal,
} from './types';

function computeEntryMetrics(signal: TradingSignal, price: number): {
  inEntryZone: boolean;
  distanceToEntryPct: number;
} {
  const entryMin = Math.min(signal.entryZone.min, signal.entryZone.max);
  const entryMax = Math.max(signal.entryZone.min, signal.entryZone.max);
  const entryMid = (entryMin + entryMax) / 2;
  const tolMin = entryMin * 0.998;
  const tolMax = entryMax * 1.002;
  const inEntryZone = price > 0 && price >= tolMin && price <= tolMax;
  const distanceToEntryPct =
    entryMid > 0 && price > 0 ? Number((((price - entryMid) / entryMid) * 100).toFixed(2)) : 0;
  return { inEntryZone, distanceToEntryPct };
}

export function scoreAndRankRadarCandidate(
  signal: TradingSignal,
  opts?: {
    cvdOverview?: CvdAndLiquidationOverview | null;
    macro?: MacroContextSummary | null;
  }
): RadarSignalCandidate {
  const price = signal.lastCheckedPrice || signal.referencePrice;
  const { inEntryZone, distanceToEntryPct } = computeEntryMetrics(signal, price);
  const cvdRegime = opts?.cvdOverview?.cvd.available ? opts.cvdOverview.cvd.regime : null;
  const cvdSpreadUsd = opts?.cvdOverview?.cvd.available ? opts.cvdOverview.cvd.cvdGapUsd : null;
  const dominantMagnetSide = opts?.cvdOverview?.liquidation.available
    ? opts.cvdOverview.liquidation.dominantMagnetSide
    : null;
  const macroScore = opts?.macro?.dataAvailable ? opts.macro.macroScore : null;

  const isClosedBar = signal.candleConfirmationStatus === 'CLOSED_CANDLE';
  const isActionable = isClosedBar && (signal.direction === 'LONG' || signal.direction === 'SHORT');
  let rank = signal.confidenceScore;

  if (isActionable) rank += 30;
  else if (!isClosedBar) rank -= 15;
  else if (signal.direction === 'WAIT') rank += 5;
  else if (signal.direction === 'HIGH RISK') rank -= 10;
  else rank -= 30;

  if (signal.qualityTier === 'S4') rank += 18;
  else if (signal.qualityTier === 'S3') rank += 12;
  else if (signal.qualityTier === 'S2') rank += 4;

  if (inEntryZone) rank += 12;
  else if (Math.abs(distanceToEntryPct) <= 1.2) rank += 6;
  else rank -= Math.min(10, Math.abs(distanceToEntryPct) * 1.5);

  if (signal.riskReward >= 1.5) {
    rank += Math.min(10, (signal.riskReward - 1.5) * 6);
  }

  let cvdConfluence = false;
  if (signal.direction === 'LONG' && cvdRegime === 'TÍCH LŨY SPOT DẪN DẮT') {
    rank += 5;
    cvdConfluence = true;
  } else if (
    signal.direction === 'SHORT' &&
    (cvdRegime === 'ĐỒNG THUẬN BÁN RÒNG' || cvdRegime === 'PHÂN PHỐI SPOT ÂM THẦM')
  ) {
    rank += 5;
    cvdConfluence = true;
  }

  let setupTagVi = 'Chờ xác nhận đa khung';
  if (!isClosedBar || signal.candleConfirmationStatus === 'PREVIEW_ONLY') {
    setupTagVi = 'Nến chưa đóng (PREVIEW_ONLY · Không giao dịch)';
  } else if (signal.direction === 'NO TRADE') {
    setupTagVi = 'Risk Gate phủ quyết';
  } else if (signal.direction === 'HIGH RISK') {
    setupTagVi = 'Biến động cao · Thận trọng';
  } else if (isActionable && inEntryZone && cvdConfluence) {
    setupTagVi = 'Trong Entry · Hợp lưu CVD';
  } else if (isActionable && inEntryZone) {
    setupTagVi = 'Đang nằm trong Entry Zone';
  } else if (isActionable && Math.abs(distanceToEntryPct) <= 1.2) {
    setupTagVi = 'Áp sát Entry · Sẵn sàng';
  } else if (isActionable) {
    setupTagVi = 'Chờ hồi về vùng Entry';
  }

  return {
    signal,
    cvdRegime,
    cvdSpreadUsd,
    dominantMagnetSide,
    macroScore,
    distanceToEntryPct,
    inEntryZone,
    convictionRankScore: Number(Math.max(0, rank).toFixed(1)),
    setupTagVi,
  };
}

export function buildLiveRadarSummary(
  timeframe: Timeframe,
  candidates: RadarSignalCandidate[],
  scanLatencyMs: number,
  macro?: MacroContextSummary | null,
  generatedAt = Date.now(),
  junkFilterMeta?: { count: number; symbols: string[] }
): LiveSignalRadarResponse {
  const sorted = [...candidates].sort((a, b) => {
    if (b.convictionRankScore !== a.convictionRankScore) {
      return b.convictionRankScore - a.convictionRankScore;
    }
    if (b.signal.confidenceScore !== a.signal.confidenceScore) {
      return b.signal.confidenceScore - a.signal.confidenceScore;
    }
    return b.signal.riskReward - a.signal.riskReward;
  });

  const actionableCount = sorted.filter(
    (c) => c.signal.direction === 'LONG' || c.signal.direction === 'SHORT'
  ).length;
  const waitCount = sorted.filter(
    (c) => c.signal.direction === 'WAIT' || c.signal.direction === 'HIGH RISK'
  ).length;
  const vetoedCount = sorted.filter(
    (c) => c.signal.direction === 'NO TRADE' || c.signal.direction === 'DATA INSUFFICIENT'
  ).length;

  return {
    timeframe,
    generatedAt,
    scanLatencyMs: Math.max(0, Math.round(scanLatencyMs)),
    pairsScanned: sorted.length,
    junkFilteredCount: junkFilterMeta?.count ?? 0,
    junkFilteredSymbols: junkFilterMeta?.symbols ?? [],
    actionableCount,
    waitCount,
    vetoedCount,
    macroScore: macro?.dataAvailable ? macro.macroScore : null,
    macroRegime: macro?.dataAvailable ? macro.macroRegime : null,
    candidates: sorted,
  };
}

const NON_TERMINAL_STATUSES = new Set<TradingSignal['status']>([
  'Mới phát hiện',
  'Đang hoạt động',
  'Chờ xác nhận',
  'TP1 đạt',
  'TP2 đạt',
]);

export function selectNewSignalsToPublish(
  candidates: RadarSignalCandidate[],
  existingSignals: TradingSignal[],
  opts?: {
    maxPublish?: number;
    cooldownMs?: number;
    now?: number;
  }
): TradingSignal[] {
  const maxPublish = opts?.maxPublish ?? 3;
  const cooldownMs = opts?.cooldownMs ?? 4 * 3_600_000;
  const now = opts?.now ?? Date.now();

  const chosen: TradingSignal[] = [];

  for (const item of candidates) {
    if (chosen.length >= maxPublish) break;
    const sig = item.signal;
    if (sig.coinQuality?.isJunk) continue;
    // Priority 2: Never publish PREVIEW_ONLY / unconfirmed open-candle signals
    if (sig.candleConfirmationStatus !== 'CLOSED_CANDLE') continue;
    if (sig.direction !== 'LONG' && sig.direction !== 'SHORT') continue;
    if (sig.riskGateVerdict === 'KHÔNG GIAO DỊCH' || sig.riskGateVerdict === 'TẠM DỪNG PHÂN TÍCH') continue;

    const tierEligible =
      sig.qualityTier === 'S4' ||
      sig.qualityTier === 'S3' ||
      (sig.qualityTier === 'S2' && sig.confidenceScore >= 60);
    if (!tierEligible) continue;

    const hasDuplicate = existingSignals.some((ex) => {
      if (ex.symbol !== sig.symbol || ex.timeframe !== sig.timeframe || ex.direction !== sig.direction) {
        return false;
      }
      if (NON_TERMINAL_STATUSES.has(ex.status)) return true;
      return now - ex.detectedAt < cooldownMs;
    });

    if (hasDuplicate) continue;
    chosen.push(sig);
  }

  return chosen;
}

export function recomputeLiveRadarCandidateTick(
  candidate: RadarSignalCandidate,
  livePrice?: number
): RadarSignalCandidate {
  if (!Number.isFinite(livePrice) || !livePrice || livePrice <= 0) {
    return candidate;
  }
  const { inEntryZone, distanceToEntryPct } = computeEntryMetrics(candidate.signal, livePrice);
  return {
    ...candidate,
    inEntryZone,
    distanceToEntryPct,
    signal: {
      ...candidate.signal,
      lastCheckedPrice: livePrice,
    },
  };
}
