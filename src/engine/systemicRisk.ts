import {
  CorrelationMatrixSummary,
  PaperOrder,
  PortfolioPosition,
  ScannerRow,
} from './types';

export type SystemicRiskRegime =
  | 'RỦI RO ĐỒNG LOẠT CAO'
  | 'LIÊN THÔNG TRUNG BÌNH'
  | 'PHÂN HÓA LÀNH MẠNH';

export interface SystemicHedgeCandidate {
  pairLabel: string;
  symbols: [string, string];
  correlation: number;
  hedgeNoteVi: string;
}

export interface SystemicRiskAssessment {
  systemicRiskScore: number; // 0..100
  regime: SystemicRiskRegime;
  diversificationEfficiencyPct: number; // 0..100
  effectiveIndependentBets: number; // N_eff = N / (1 + (N - 1) * avgPosCorr)
  totalAssetsCount: number;
  contagionHubAsset: {
    symbol: string;
    baseAsset: string;
    avgCorrelation: number;
    volatilityPct: number;
  } | null;
  hedgeCandidates: SystemicHedgeCandidate[];
  portfolioOverlapAlerts: string[];
  mitigationPlaybookVi: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

/**
 * Assesses cross-asset systemic risk from a CorrelationMatrixSummary and cross-references
 * active portfolio + paper trading positions to flag hidden directional cluster concentration.
 */
export function assessSystemicRisk(
  summary: CorrelationMatrixSummary,
  scannerRows: ScannerRow[] = [],
  positions: PortfolioPosition[] = [],
  paperOrders: PaperOrder[] = []
): SystemicRiskAssessment {
  const n = summary.assets.length;
  if (n < 2) {
    return {
      systemicRiskScore: 0,
      regime: 'PHÂN HÓA LÀNH MẠNH',
      diversificationEfficiencyPct: 100,
      effectiveIndependentBets: n,
      totalAssetsCount: n,
      contagionHubAsset: null,
      hedgeCandidates: [],
      portfolioOverlapAlerts: [],
      mitigationPlaybookVi: 'Chưa đủ chuỗi dữ liệu đa tài sản để định lượng rủi ro hệ thống.',
    };
  }

  const boundedAvgCorr = clamp(summary.avgMarketCorrelation, -1, 1);
  const posAvgCorr = Math.max(0, boundedAvgCorr);
  const strongPairRatio =
    summary.totalOffDiagonalPairs > 0
      ? summary.strongPairsCount / summary.totalOffDiagonalPairs
      : 0;

  // Classic variance-covariance effective number of independent bets: N / (1 + (N - 1)*rho_bar)
  const effectiveIndependentBets = roundTo(n / (1 + (n - 1) * posAvgCorr), 2);
  const diversificationEfficiencyPct = roundTo(clamp((1 - posAvgCorr) * 100, 5, 100), 1);

  // Systemic score combines mean cross-correlation (65%), strong-pair density (25%), and effective concentration (10%)
  const concentrationPenalty = n > 1 ? 1 - (effectiveIndependentBets - 1) / (n - 1) : 0;
  const rawScore =
    clamp((posAvgCorr / 0.9) * 65 + strongPairRatio * 25 + concentrationPenalty * 10, 0, 100);
  const systemicRiskScore = Math.round(rawScore);

  let regime: SystemicRiskRegime;
  if (systemicRiskScore >= 68 || boundedAvgCorr >= 0.65) {
    regime = 'RỦI RO ĐỒNG LOẠT CAO';
  } else if (systemicRiskScore >= 42 || boundedAvgCorr >= 0.38) {
    regime = 'LIÊN THÔNG TRUNG BÌNH';
  } else {
    regime = 'PHÂN HÓA LÀNH MẠNH';
  }

  const volMap = new Map(scannerRows.map((r) => [r.ticker.symbol, r.volatilityPct]));
  const sortedByHub = [...summary.assets].sort((a, b) => b.avgCorrelation - a.avgCorrelation);
  const topHub = sortedByHub[0] ?? null;
  const contagionHubAsset = topHub
    ? {
        symbol: topHub.symbol,
        baseAsset: topHub.baseAsset,
        avgCorrelation: topHub.avgCorrelation,
        volatilityPct: roundTo(volMap.get(topHub.symbol) ?? 0, 2),
      }
    : null;

  // Identify lowest / negative off-diagonal correlation pairs for diversification / hedging
  const offDiagPairs: Array<{
    a: string;
    b: string;
    aBase: string;
    bBase: string;
    r: number;
  }> = [];
  for (const cell of summary.cells) {
    if (cell.xIndex > cell.yIndex) {
      offDiagPairs.push({
        a: cell.rowSymbol,
        b: cell.colSymbol,
        aBase: cell.rowAsset,
        bBase: cell.colAsset,
        r: cell.correlation,
      });
    }
  }
  offDiagPairs.sort((p1, p2) => p1.r - p2.r);

  const hedgeCandidates: SystemicHedgeCandidate[] = offDiagPairs.slice(0, 3).map((pair) => ({
    pairLabel: `${pair.aBase} – ${pair.bBase}`,
    symbols: [pair.a, pair.b],
    correlation: pair.r,
    hedgeNoteVi:
      pair.r <= -0.2
        ? 'Nghịch pha: Giảm sốc danh mục khi biến động vĩ mô xảy ra'
        : pair.r < 0.3
        ? 'Độc lập: Hấp thụ tốt rủi ro lây lan giữa các nhóm vốn hóa lớn'
        : 'Đồng pha thấp nhất trong rổ hiện tại',
  }));

  // Audit active portfolio + open/partial paper positions against high-correlation pairs (r >= 0.7)
  const activePositions = [
    ...positions.map((p) => ({ symbol: p.symbol.toUpperCase(), side: p.side })),
    ...paperOrders
      .filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1')
      .map((o) => ({ symbol: o.symbol.toUpperCase(), side: o.side })),
  ];

  // Deduplicate by symbol+side
  const uniquePosMap = new Map<string, { symbol: string; side: 'LONG' | 'SHORT' }>();
  for (const pos of activePositions) {
    uniquePosMap.set(`${pos.symbol}:${pos.side}`, pos);
  }
  const uniquePositions = Array.from(uniquePosMap.values());

  const pairCorrLookup = new Map<string, number>();
  for (const cell of summary.cells) {
    if (!cell.isDiagonal) {
      pairCorrLookup.set(`${cell.rowSymbol}:${cell.colSymbol}`, cell.correlation);
    }
  }

  const portfolioOverlapAlerts: string[] = [];
  for (let i = 0; i < uniquePositions.length; i++) {
    for (let j = i + 1; j < uniquePositions.length; j++) {
      const p1 = uniquePositions[i];
      const p2 = uniquePositions[j];
      if (p1.symbol === p2.symbol) continue;
      const r = pairCorrLookup.get(`${p1.symbol}:${p2.symbol}`);
      if (typeof r === 'number' && p1.side === p2.side && r >= 0.7) {
        portfolioOverlapAlerts.push(
          `Rủi ro cộng hưởng ${p1.side}: ${p1.symbol.replace('USDT', '')} & ${p2.symbol.replace('USDT', '')} có tương quan r = +${r.toFixed(2)} — dễ bị quét Stop Loss đồng loạt.`
        );
      } else if (typeof r === 'number' && p1.side !== p2.side && r >= 0.78) {
        portfolioOverlapAlerts.push(
          `Vị thế đối nghịch ${p1.symbol.replace('USDT', '')} (${p1.side}) vs ${p2.symbol.replace('USDT', '')} (${p2.side}) có r = +${r.toFixed(2)} — có thể tự triệt tiêu lợi nhuận kỳ vọng.`
        );
      }
    }
  }

  let mitigationPlaybookVi: string;
  if (regime === 'RỦI RO ĐỒNG LOẠT CAO') {
    mitigationPlaybookVi = `Toàn rổ ${n} tài sản hàng đầu chỉ tạo ra ~${effectiveIndependentBets} vị thế độc lập thực chất. Nên thu gọn đòn bẩy danh mục, tránh mở cùng chiều nhiều Altcoin đồng pha với ${contagionHubAsset?.baseAsset ?? 'BTC'} và ưu tiên cặp phân hóa như ${hedgeCandidates[0]?.pairLabel ?? 'tài sản độc lập'}.`;
  } else if (regime === 'LIÊN THÔNG TRUNG BÌNH') {
    mitigationPlaybookVi = `Mức độ lây lan biến động ở ngưỡng trung bình (${effectiveIndependentBets}/${n} vị thế độc lập). Kiểm soát tổng rủi ro nhóm đồng pha r ≥ 0.70 không vượt quá 2 lần giới hạn rủi ro mỗi lệnh.`;
  } else {
    mitigationPlaybookVi = `Thị trường đang phân hóa lành mạnh (${diversificationEfficiencyPct}% hiệu suất phân tán). Dòng tiền luân chuyển chọn lọc giúp chiến lược đa tài sản và phòng hộ phát huy hiệu quả cao.`;
  }

  return {
    systemicRiskScore,
    regime,
    diversificationEfficiencyPct,
    effectiveIndependentBets,
    totalAssetsCount: n,
    contagionHubAsset,
    hedgeCandidates,
    portfolioOverlapAlerts: portfolioOverlapAlerts.slice(0, 4),
    mitigationPlaybookVi,
  };
}
