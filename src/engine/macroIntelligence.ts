import {
  EtfFlowVerdict,
  MacroAssetQuote,
  MacroContextSummary,
  MacroRegimeLabel,
} from './types';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export interface ComputeMacroInput {
  dxy: MacroAssetQuote | null;
  us10y: MacroAssetQuote | null;
  sp500: MacroAssetQuote | null;
  etfProxies: MacroAssetQuote[];
  treasuryAvgBillRatePct?: number | null;
  stablecoinNet24hUsd?: number | null;
  now?: number;
}

/**
 * Pure deterministic macro & institutional ETF synthesizer.
 * Zero fabricated numbers: missing feeds gracefully degrade and reduce dataAvailable confidence.
 */
export function computeMacroContextSummary(input: ComputeMacroInput): MacroContextSummary {
  const {
    dxy,
    us10y,
    sp500,
    etfProxies,
    treasuryAvgBillRatePct = null,
    stablecoinNet24hUsd = null,
    now = Date.now(),
  } = input;

  const availableEtfs = etfProxies.filter((e) => e.available && e.price !== null && e.price > 0);
  const coreQuotes = [dxy, us10y, sp500].filter((q): q is MacroAssetQuote => Boolean(q && q.available && q.price !== null));
  const sourcesAvailableCount =
    coreQuotes.length + (availableEtfs.length > 0 ? 1 : 0) + (treasuryAvgBillRatePct !== null ? 1 : 0);

  const dataAvailable = coreQuotes.length > 0 || availableEtfs.length > 0;

  let etfTotalDollarVolumeUsd = 0;
  let weightedReturnNum = 0;
  for (const etf of availableEtfs) {
    const dv = etf.dollarVolumeUsd && etf.dollarVolumeUsd > 0 ? etf.dollarVolumeUsd : (etf.price ?? 0) * (etf.volume ?? 0);
    const weight = dv > 0 ? dv : 1;
    etfTotalDollarVolumeUsd += dv;
    weightedReturnNum += (etf.change1dPct ?? 0) * weight;
  }
  const denomWeight =
    availableEtfs.reduce((s, e) => {
      const dv = e.dollarVolumeUsd && e.dollarVolumeUsd > 0 ? e.dollarVolumeUsd : (e.price ?? 0) * (e.volume ?? 0);
      return s + (dv > 0 ? dv : 1);
    }, 0) || 1;
  const etfWeightedChange1dPct = availableEtfs.length > 0 ? Number((weightedReturnNum / denomWeight).toFixed(2)) : 0;

  let etfFlowVerdictVi: EtfFlowVerdict = 'CHƯA KẾT NỐI ETF';
  if (availableEtfs.length > 0) {
    if (etfWeightedChange1dPct >= 0.75) {
      etfFlowVerdictVi = 'DÒNG VỐN ETF HỖ TRỢ TĂNG';
    } else if (etfWeightedChange1dPct <= -0.75) {
      etfFlowVerdictVi = 'DÒNG VỐN ETF ÁP LỰC RÚT';
    } else {
      etfFlowVerdictVi = 'DÒNG VỐN ETF TRUNG TÍNH';
    }
  }

  if (!dataAvailable) {
    return {
      dataAvailable: false,
      sourcesAvailableCount: 0,
      macroRegime: 'CHƯA ĐỦ DỮ LIỆU VĨ MÔ',
      macroScore: 50,
      dxy,
      us10y,
      sp500,
      treasuryAvgBillRatePct,
      etfProxies,
      etfTotalDollarVolumeUsd: 0,
      etfWeightedChange1dPct: 0,
      etfFlowVerdictVi: 'CHƯA KẾT NỐI ETF',
      liquidityHeadwindVi: 'Chưa kết nối được nguồn DXY/US10Y/ETF trực tiếp — giữ trạng thái trung tính 50/100.',
      agentStance: 'WAIT',
      agentConfidence: 42,
      agentThesisVi: 'Nguồn dữ liệu vĩ mô trực tiếp tạm gián đoạn; AG-10 giữ lập trường trung tính và không suy đoán.',
      generatedAt: now,
      source: 'Yahoo Finance · US Treasury Fiscal Data (Unavailable)',
    };
  }

  // Compute Macro Liquidity Score centered at 50
  let score = 50;
  const reasons: string[] = [];

  if (dxy?.available && dxy.price !== null) {
    const dxy1d = dxy.change1dPct ?? 0;
    const dxy5d = dxy.change5dPct ?? 0;
    // Strong USD surge suppresses global crypto liquidity; falling USD unlocks risk appetite
    const dxyDeltaPts = clamp(-dxy1d * 14 - dxy5d * 4.5, -18, 18);
    score += dxyDeltaPts;
    if (dxy1d >= 0.35 || dxy5d >= 1.1) {
      reasons.push(`DXY (${dxy.price.toFixed(2)}) tăng ${dxy1d >= 0 ? '+' : ''}${dxy1d.toFixed(2)}% gây thắt chặt USD`);
    } else if (dxy1d <= -0.35 || dxy5d <= -1.0) {
      reasons.push(`DXY (${dxy.price.toFixed(2)}) hạ nhiệt ${dxy1d.toFixed(2)}% nới lỏng thanh khoản`);
    } else {
      reasons.push(`DXY ổn định quanh ${dxy.price.toFixed(2)}`);
    }
  }

  if (us10y?.available && us10y.price !== null) {
    const y1d = us10y.change1dPct ?? 0;
    const yieldPenalty = us10y.price >= 4.75 ? -5 : us10y.price <= 3.85 ? 4 : 0;
    const yDeltaPts = clamp(-y1d * 3.5 + yieldPenalty, -12, 12);
    score += yDeltaPts;
    if (y1d >= 1.5 || us10y.price >= 4.7) {
      reasons.push(`US10Y ${us10y.price.toFixed(2)}% tạo áp lực chi phí vốn`);
    } else if (y1d <= -1.5) {
      reasons.push(`US10Y giảm còn ${us10y.price.toFixed(2)}% hỗ trợ tài sản rủi ro`);
    }
  }

  if (sp500?.available && sp500.price !== null) {
    const spx1d = sp500.change1dPct ?? 0;
    score += clamp(spx1d * 6.5, -10, 10);
    if (Math.abs(spx1d) >= 0.6) {
      reasons.push(`S&P 500 ${spx1d >= 0 ? '+' : ''}${spx1d.toFixed(2)}%`);
    }
  }

  if (availableEtfs.length > 0) {
    const etfPts = clamp(etfWeightedChange1dPct * 4.2, -14, 14);
    score += etfPts;
    const volB = etfTotalDollarVolumeUsd / 1e9;
    reasons.push(
      `Rổ ETF (${availableEtfs.map((e) => e.symbol).join('/')}) ${etfWeightedChange1dPct >= 0 ? '+' : ''}${etfWeightedChange1dPct.toFixed(2)}% (GTGD ~$${volB.toFixed(2)}B)`
    );
  }

  if (stablecoinNet24hUsd !== null && Number.isFinite(stablecoinNet24hUsd)) {
    if (stablecoinNet24hUsd > 40_000_000) score += 4;
    else if (stablecoinNet24hUsd < -40_000_000) score -= 4;
  }

  const macroScore = clamp(Math.round(score), 5, 95);

  let macroRegime: MacroRegimeLabel = 'TRUNG TÍNH VĨ MÔ';
  if (macroScore >= 60) macroRegime = 'HỖ TRỢ TĂNG TRƯỞNG (RISK-ON)';
  else if (macroScore <= 40) macroRegime = 'THẮT CHẶT THANH KHOẢN (RISK-OFF)';

  const agentStance: MacroContextSummary['agentStance'] =
    macroScore >= 62 ? 'LONG' : macroScore <= 38 ? 'SHORT' : 'WAIT';

  const agentConfidence = clamp(
    Math.round(48 + Math.min(4, sourcesAvailableCount) * 5 + Math.abs(macroScore - 50) * 0.45),
    45,
    84
  );

  const liquidityHeadwindVi =
    macroScore >= 60
      ? `Bối cảnh vĩ mô & dòng vốn ETF đang hỗ trợ Risk-On (${reasons.join(' · ')}).`
      : macroScore <= 40
      ? `Cảnh báo ngược gió thanh khoản vĩ mô (${reasons.join(' · ')}). Cần giảm đòn bẩy và siết Risk Gate.`
      : `Vĩ mô ở trạng thái cân bằng (${reasons.join(' · ')}). Giá crypto chủ yếu dẫn dắt bởi nội tại sàn.`;

  const agentThesisVi = `Chế độ Vĩ mô ${macroRegime} (${macroScore}/100): ${reasons.join(' · ')}.`;

  return {
    dataAvailable: true,
    sourcesAvailableCount,
    macroRegime,
    macroScore,
    dxy,
    us10y,
    sp500,
    treasuryAvgBillRatePct,
    etfProxies,
    etfTotalDollarVolumeUsd: Math.round(etfTotalDollarVolumeUsd),
    etfWeightedChange1dPct,
    etfFlowVerdictVi,
    liquidityHeadwindVi,
    agentStance,
    agentConfidence,
    agentThesisVi,
    generatedAt: now,
    source: 'Yahoo Finance (DXY/US10Y/SPX/IBIT/FBTC/ETHA) · US Treasury',
  };
}
