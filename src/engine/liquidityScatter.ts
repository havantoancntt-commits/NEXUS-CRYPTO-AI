import { computeOrdinaryLeastSquares } from './longTermRegression';
import { ScannerRow } from './types';

export type ScatterScaleMode = 'LOG' | 'LINEAR';
export type ScatterCohortFilter = 'ALL' | 'SURGE_ONLY' | 'MID_SMALL_CAP';

export type LiquidityAnomalyTier =
  | 'ĐỘT BIẾN THANH KHOẢN'
  | 'THANH KHOẢN TÍCH CỰC'
  | 'BÌNH THƯỜNG'
  | 'THANH KHOẢN MỎNG';

export type ScatterColorGroup =
  | 'SURGE_BULL'
  | 'SURGE_BEAR'
  | 'NORMAL_BULL'
  | 'NORMAL_BEAR'
  | 'THIN';

export interface LiquidityScatterPoint {
  symbol: string;
  baseAsset: string;
  price: number;
  priceChange24hPct: number;
  marketCapUsd: number;
  marketCapRank?: number;
  volume24hUsd: number;
  turnoverRatioPct: number;
  expectedVolumeUsd: number;
  liquiditySurgeRatio: number;
  liquidityZScore: number;
  anomalyTier: LiquidityAnomalyTier;
  colorGroup: ScatterColorGroup;
  isSurge: boolean;
  xLog10: number;
  yLog10: number;
  preliminaryBias: ScannerRow['preliminaryBias'];
  confidenceEstimate: number;
  breakoutScore: number;
  volatilityPct: number;
  isTopSurgeLabel: boolean;
}

export interface PlottedScatterPoint extends LiquidityScatterPoint {
  xPlot: number;
  yPlot: number;
  zPlot: number;
}

export interface LiquidityScatterAnalysis {
  points: LiquidityScatterPoint[];
  totalScannerCoins: number;
  plottedCount: number;
  missingCapCount: number;
  surgeCount: number;
  avgTurnoverPct: number;
  medianTurnoverPct: number;
  regressionSlopeBeta: number;
  regressionInterceptAlpha: number;
  regressionRSquared: number;
  residualStdLog10: number;
  logBaselineSegment: [{ x: number; y: number }, { x: number; y: number }] | null;
  logSurgeThresholdSegment: [{ x: number; y: number }, { x: number; y: number }] | null;
  topSurges: LiquidityScatterPoint[];
  highestTurnoverCoin: LiquidityScatterPoint | null;
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function analyzeScannerLiquidityScatter(rows: ScannerRow[]): LiquidityScatterAnalysis {
  const validRows = rows.filter(
    (r) =>
      typeof r.marketCapUsd === 'number' &&
      Number.isFinite(r.marketCapUsd) &&
      r.marketCapUsd > 0 &&
      Number.isFinite(r.ticker.volume24hQuote) &&
      r.ticker.volume24hQuote > 0
  );

  const missingCapCount = Math.max(0, rows.length - validRows.length);

  if (validRows.length === 0) {
    return {
      points: [],
      totalScannerCoins: rows.length,
      plottedCount: 0,
      missingCapCount,
      surgeCount: 0,
      avgTurnoverPct: 0,
      medianTurnoverPct: 0,
      regressionSlopeBeta: 0,
      regressionInterceptAlpha: 0,
      regressionRSquared: 0,
      residualStdLog10: 0,
      logBaselineSegment: null,
      logSurgeThresholdSegment: null,
      topSurges: [],
      highestTurnoverCoin: null,
    };
  }

  const xLogs = validRows.map((r) => Math.log10(r.marketCapUsd!));
  const yLogs = validRows.map((r) => Math.log10(r.ticker.volume24hQuote));

  const ols =
    validRows.length >= 3
      ? computeOrdinaryLeastSquares(xLogs, yLogs)
      : {
          slope: 1,
          intercept: yLogs[0] - xLogs[0],
          rSquared: 0,
          pearsonR: 0,
          residualStdDev: 0.25,
          mapePct: 0,
        };

  const residualStdLog10 = Math.max(0.18, ols.residualStdDev || 0.25);

  const rawPoints: LiquidityScatterPoint[] = validRows.map((r, idx) => {
    const marketCapUsd = r.marketCapUsd!;
    const volume24hUsd = r.ticker.volume24hQuote;
    const xLog10 = xLogs[idx];
    const yLog10 = yLogs[idx];

    const turnoverRatioPct = (volume24hUsd / marketCapUsd) * 100;
    const expectedLog10 = ols.intercept + ols.slope * xLog10;
    const expectedVolumeUsd = Math.pow(10, expectedLog10);
    const liquiditySurgeRatio = expectedVolumeUsd > 0 ? volume24hUsd / expectedVolumeUsd : 1;
    const liquidityZScore = (yLog10 - expectedLog10) / residualStdLog10;

    const isSurge =
      turnoverRatioPct >= 3.0 &&
      (liquidityZScore >= 1.0 || (liquiditySurgeRatio >= 2.0 && turnoverRatioPct >= 8));

    let anomalyTier: LiquidityAnomalyTier;
    if (isSurge) {
      anomalyTier = 'ĐỘT BIẾN THANH KHOẢN';
    } else if (turnoverRatioPct >= 8 || (liquidityZScore >= 0.45 && turnoverRatioPct >= 2.0)) {
      anomalyTier = 'THANH KHOẢN TÍCH CỰC';
    } else if (liquidityZScore <= -0.95 && turnoverRatioPct < 1.2) {
      anomalyTier = 'THANH KHOẢN MỎNG';
    } else {
      anomalyTier = 'BÌNH THƯỜNG';
    }

    let colorGroup: ScatterColorGroup;
    if (isSurge) {
      colorGroup = r.ticker.priceChange24hPct >= 0 ? 'SURGE_BULL' : 'SURGE_BEAR';
    } else if (anomalyTier === 'THANH KHOẢN MỎNG') {
      colorGroup = 'THIN';
    } else {
      colorGroup = r.ticker.priceChange24hPct >= 0 ? 'NORMAL_BULL' : 'NORMAL_BEAR';
    }

    return {
      symbol: r.ticker.symbol,
      baseAsset: r.ticker.baseAsset,
      price: r.ticker.price,
      priceChange24hPct: roundTo(r.ticker.priceChange24hPct, 2),
      marketCapUsd,
      marketCapRank: r.marketCapRank,
      volume24hUsd,
      turnoverRatioPct: roundTo(turnoverRatioPct, 2),
      expectedVolumeUsd,
      liquiditySurgeRatio: roundTo(liquiditySurgeRatio, 2),
      liquidityZScore: roundTo(liquidityZScore, 2),
      anomalyTier,
      colorGroup,
      isSurge,
      xLog10: roundTo(xLog10, 4),
      yLog10: roundTo(yLog10, 4),
      preliminaryBias: r.preliminaryBias,
      confidenceEstimate: r.confidenceEstimate,
      breakoutScore: r.breakoutScore,
      volatilityPct: r.volatilityPct,
      isTopSurgeLabel: false,
    };
  });

  const impulseScore = (p: LiquidityScatterPoint) =>
    p.liquidityZScore + Math.log10(Math.max(1, p.turnoverRatioPct)) * 0.75;

  const sortedByImpulse = [...rawPoints].sort((a, b) => {
    if (a.isSurge !== b.isSurge) return a.isSurge ? -1 : 1;
    return impulseScore(b) - impulseScore(a);
  });

  const topSurgeSymbols = new Set(
    sortedByImpulse
      .filter((p) => p.isSurge || (p.turnoverRatioPct >= 2.5 && p.liquidityZScore >= 0.4))
      .slice(0, 6)
      .map((p) => p.symbol)
  );
  if (topSurgeSymbols.size === 0 && sortedByImpulse.length > 0) {
    sortedByImpulse.slice(0, 3).forEach((p) => topSurgeSymbols.add(p.symbol));
  }

  const points = rawPoints.map((p) => ({
    ...p,
    isTopSurgeLabel: topSurgeSymbols.has(p.symbol),
  }));

  const topSurges = [...points]
    .sort((a, b) => {
      if (a.isSurge !== b.isSurge) return a.isSurge ? -1 : 1;
      return impulseScore(b) - impulseScore(a);
    })
    .slice(0, 6);

  const turnovers = points.map((p) => p.turnoverRatioPct).sort((a, b) => a - b);
  const avgTurnoverPct =
    turnovers.length > 0
      ? roundTo(turnovers.reduce((acc, v) => acc + v, 0) / turnovers.length, 2)
      : 0;
  const mid = Math.floor(turnovers.length / 2);
  const medianTurnoverPct =
    turnovers.length === 0
      ? 0
      : turnovers.length % 2 === 1
      ? turnovers[mid]
      : roundTo((turnovers[mid - 1] + turnovers[mid]) / 2, 2);

  const highestTurnoverCoin =
    [...points].sort((a, b) => b.turnoverRatioPct - a.turnoverRatioPct)[0] ?? null;

  const minXLog = Math.min(...xLogs);
  const maxXLog = Math.max(...xLogs);
  const padX = Math.max(0.18, (maxXLog - minXLog) * 0.05);
  const xStart = minXLog - padX;
  const xEnd = maxXLog + padX;

  const logBaselineSegment: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: roundTo(xStart, 4), y: roundTo(ols.intercept + ols.slope * xStart, 4) },
    { x: roundTo(xEnd, 4), y: roundTo(ols.intercept + ols.slope * xEnd, 4) },
  ];

  const surgeShift = 1.0 * residualStdLog10;
  const logSurgeThresholdSegment: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: roundTo(xStart, 4), y: roundTo(ols.intercept + ols.slope * xStart + surgeShift, 4) },
    { x: roundTo(xEnd, 4), y: roundTo(ols.intercept + ols.slope * xEnd + surgeShift, 4) },
  ];

  return {
    points,
    totalScannerCoins: rows.length,
    plottedCount: points.length,
    missingCapCount,
    surgeCount: points.filter((p) => p.isSurge).length,
    avgTurnoverPct,
    medianTurnoverPct,
    regressionSlopeBeta: roundTo(ols.slope, 3),
    regressionInterceptAlpha: roundTo(ols.intercept, 3),
    regressionRSquared: roundTo(ols.rSquared, 3),
    residualStdLog10: roundTo(residualStdLog10, 3),
    logBaselineSegment,
    logSurgeThresholdSegment,
    topSurges,
    highestTurnoverCoin,
  };
}

export function computeLogAxisTicks(domain: [number, number]): number[] {
  const [minVal, maxVal] = domain;
  const span = maxVal - minVal;
  const step = span <= 2.2 ? 0.5 : 1;
  const start = Math.ceil(minVal / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= maxVal + 1e-6; v += step) {
    ticks.push(roundTo(v, 2));
  }
  return ticks;
}

export function filterLiquidityScatterPoints(
  points: LiquidityScatterPoint[],
  filter: ScatterCohortFilter
): LiquidityScatterPoint[] {
  if (filter === 'SURGE_ONLY') {
    return points.filter((p) => p.isSurge || p.liquidityZScore >= 0.75);
  }
  if (filter === 'MID_SMALL_CAP') {
    return points.filter((p) => p.marketCapUsd < 10_000_000_000);
  }
  return points;
}

export function projectScatterPointsForScale(
  points: LiquidityScatterPoint[],
  scaleMode: ScatterScaleMode
): PlottedScatterPoint[] {
  return points.map((p) => ({
    ...p,
    xPlot: scaleMode === 'LOG' ? p.xLog10 : p.marketCapUsd,
    yPlot: scaleMode === 'LOG' ? p.yLog10 : p.volume24hUsd,
    zPlot: Math.min(48, Math.max(4, p.turnoverRatioPct)),
  }));
}

export function computeScatterAxesDomains(
  points: LiquidityScatterPoint[],
  scaleMode: ScatterScaleMode
): { xDomain: [number, number]; yDomain: [number, number] } {
  if (points.length === 0) {
    return scaleMode === 'LOG'
      ? { xDomain: [7, 12], yDomain: [6, 11] }
      : { xDomain: [0, 1e11], yDomain: [0, 1e10] };
  }

  if (scaleMode === 'LOG') {
    const xs = points.map((p) => p.xLog10);
    const ys = points.map((p) => p.yLog10);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const padX = Math.max(0.22, (maxX - minX) * 0.08);
    const padY = Math.max(0.22, (maxY - minY) * 0.1);
    return {
      xDomain: [roundTo(minX - padX, 2), roundTo(maxX + padX, 2)],
      yDomain: [roundTo(minY - padY, 2), roundTo(maxY + padY, 2)],
    };
  }

  const maxX = Math.max(...points.map((p) => p.marketCapUsd));
  const maxY = Math.max(...points.map((p) => p.volume24hUsd));
  return {
    xDomain: [0, Math.round(maxX * 1.08)],
    yDomain: [0, Math.round(maxY * 1.1)],
  };
}
