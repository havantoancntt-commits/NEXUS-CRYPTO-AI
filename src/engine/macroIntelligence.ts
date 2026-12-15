import {
  EtfAumMetric,
  EtfCreationRedemptionFlowMetric,
  EtfFlowVerdict,
  EtfNetInflowOutflowMetric,
  EtfNetInflowsMetric,
  EtfNetOutflowsMetric,
  MacroAssetCategory,
  MacroAssetQuote,
  MacroContextSummary,
  MacroFreshnessStatus,
  MacroQuoteUnit,
  MacroRegimeLabel,
} from './types';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const DEFAULT_MACRO_STALE_AFTER_MS = 4 * 24 * 60 * 60 * 1000; // 96h covers weekend/holiday closes cleanly

export function getUnavailableEtfCreationRedemptionMetric(): EtfCreationRedemptionFlowMetric {
  return {
    status: 'UNAVAILABLE',
    netSharesDelta: null,
    netFlowUsd: null,
    source: 'Chưa nối nguồn Issuer/Farside/SoSoValue',
    verified: false,
  };
}

export function getUnavailableEtfNetInflowMetric(): EtfNetInflowOutflowMetric {
  return {
    status: 'UNAVAILABLE',
    netInflowUsd: null,
    noteVi: 'Chỉ có giá & khối lượng giao dịch thứ cấp — KHÔNG phải Net Creation/Redemption Inflow sơ cấp',
    verified: false,
  };
}

export function getUnavailableEtfNetInflowsMetric(): EtfNetInflowsMetric {
  return {
    status: 'UNAVAILABLE',
    netInflowUsd: null,
    noteVi: 'Chưa nối nguồn phát hành sơ cấp (Farside/SoSoValue/Issuer) — Net Inflows = UNAVAILABLE',
    verified: false,
  };
}

export function getUnavailableEtfNetOutflowsMetric(): EtfNetOutflowsMetric {
  return {
    status: 'UNAVAILABLE',
    netOutflowUsd: null,
    noteVi: 'Chưa nối nguồn phát hành sơ cấp (Farside/SoSoValue/Issuer) — Net Outflows = UNAVAILABLE',
    verified: false,
  };
}

export function getUnavailableEtfAumMetric(): EtfAumMetric {
  return {
    status: 'UNAVAILABLE',
    aumUsd: null,
    noteVi: 'Chưa nối nguồn NAV & Shares Outstanding từ tổ chức phát hành — AUM = UNAVAILABLE',
    verified: false,
  };
}

export function normalizeUs10yYieldPct(rawValue: number | null | undefined): {
  yieldPct: number | null;
  rawUnit: string;
  scaled: boolean;
} {
  if (typeof rawValue !== 'number' || !Number.isFinite(rawValue) || rawValue <= 0 || rawValue > 200) {
    return { yieldPct: null, rawUnit: 'INVALID', scaled: false };
  }
  if (rawValue > 20) {
    return {
      yieldPct: Number((rawValue / 10).toFixed(3)),
      rawUnit: 'INDEX_TENTHS_PCT_POINTS',
      scaled: true,
    };
  }
  return {
    yieldPct: Number(rawValue.toFixed(3)),
    rawUnit: 'PERCENT_YIELD',
    scaled: false,
  };
}

function normalizeYieldRef(rawRef: number | null | undefined, latestYieldPct: number): number | null {
  if (typeof rawRef !== 'number' || !Number.isFinite(rawRef) || rawRef <= 0 || rawRef > 200) {
    return null;
  }
  const direct = rawRef <= 20 ? rawRef : null;
  const scaled = rawRef / 10 <= 20 ? rawRef / 10 : null;
  if (direct !== null && scaled !== null) {
    return Math.abs(scaled - latestYieldPct) < Math.abs(direct - latestYieldPct) ? scaled : direct;
  }
  return scaled ?? direct;
}

export interface NormalizeMacroAssetQuoteInput {
  symbol: string;
  nameVi: string;
  category: MacroAssetCategory;
  latestRawPrice: number | null | undefined;
  prev1dRawPrice?: number | null | undefined;
  prev5dRawPrice?: number | null | undefined;
  latestVolume?: number | null | undefined;
  regularMarketTimeSec?: number | null | undefined;
  source: string;
  now?: number;
  staleAfterMs?: number;
}

export function defaultUnitForCategory(category: MacroAssetCategory): MacroQuoteUnit {
  switch (category) {
    case 'YIELD':
      return 'PERCENT_YIELD';
    case 'SPOT_ETF':
      return 'USD';
    case 'FX_INDEX':
    case 'EQUITY':
      return 'INDEX_POINTS';
    default:
      return 'UNKNOWN';
  }
}

export function normalizeMacroAssetQuote(input: NormalizeMacroAssetQuoteInput): MacroAssetQuote {
  const now = input.now ?? Date.now();
  const staleAfterMs = input.staleAfterMs ?? DEFAULT_MACRO_STALE_AFTER_MS;
  const unit = defaultUnitForCategory(input.category);

  const marketTimeMs =
    typeof input.regularMarketTimeSec === 'number' &&
    Number.isFinite(input.regularMarketTimeSec) &&
    input.regularMarketTimeSec > 0
      ? Math.round(input.regularMarketTimeSec * 1000)
      : null;

  const isStale = marketTimeMs !== null && now - marketTimeMs > staleAfterMs;

  if (
    typeof input.latestRawPrice !== 'number' ||
    !Number.isFinite(input.latestRawPrice) ||
    input.latestRawPrice <= 0
  ) {
    return {
      symbol: input.symbol,
      nameVi: input.nameVi,
      category: input.category,
      price: null,
      change1dPct: null,
      change5dPct: null,
      change1dBps: null,
      unit,
      rawUnit: 'INVALID',
      freshnessStatus: 'UNAVAILABLE',
      verified: false,
      marketTimeMs,
      volume: null,
      dollarVolumeUsd: null,
      available: false,
      source: input.source,
      updatedAt: now,
    };
  }

  let normalizedPrice = input.latestRawPrice;
  let prev1d: number | null =
    typeof input.prev1dRawPrice === 'number' && Number.isFinite(input.prev1dRawPrice) && input.prev1dRawPrice > 0
      ? input.prev1dRawPrice
      : null;
  let prev5d: number | null =
    typeof input.prev5dRawPrice === 'number' && Number.isFinite(input.prev5dRawPrice) && input.prev5dRawPrice > 0
      ? input.prev5dRawPrice
      : null;
  let rawUnit: string = unit;

  if (input.category === 'YIELD') {
    const yieldNorm = normalizeUs10yYieldPct(input.latestRawPrice);
    if (yieldNorm.yieldPct === null) {
      return {
        symbol: input.symbol,
        nameVi: input.nameVi,
        category: input.category,
        price: null,
        change1dPct: null,
        change5dPct: null,
        change1dBps: null,
        unit: 'PERCENT_YIELD',
        rawUnit: yieldNorm.rawUnit,
        freshnessStatus: 'UNAVAILABLE',
        verified: false,
        marketTimeMs,
        volume: null,
        dollarVolumeUsd: null,
        available: false,
        source: `${input.source} (Invalid Yield Rejected)`,
        updatedAt: now,
      };
    }
    normalizedPrice = yieldNorm.yieldPct;
    rawUnit = yieldNorm.rawUnit;
    prev1d = normalizeYieldRef(prev1d, normalizedPrice);
    prev5d = normalizeYieldRef(prev5d, normalizedPrice);
  }

  const price = Number(normalizedPrice.toFixed(normalizedPrice >= 100 ? 2 : 3));
  const change1dPct =
    prev1d !== null && prev1d > 0 ? Number((((normalizedPrice - prev1d) / prev1d) * 100).toFixed(2)) : null;
  const change5dPct =
    prev5d !== null && prev5d > 0 ? Number((((normalizedPrice - prev5d) / prev5d) * 100).toFixed(2)) : null;
  const change1dBps =
    input.category === 'YIELD' && prev1d !== null && prev1d > 0
      ? Number(((normalizedPrice - prev1d) * 100).toFixed(1))
      : null;

  const latestVol =
    typeof input.latestVolume === 'number' && Number.isFinite(input.latestVolume) && input.latestVolume > 0
      ? Math.round(input.latestVolume)
      : null;

  const dollarVolumeUsd =
    latestVol !== null && input.category === 'SPOT_ETF' ? Math.round(price * latestVol) : null;

  const freshnessStatus: MacroFreshnessStatus = isStale ? 'STALE' : 'LIVE';

  return {
    symbol: input.symbol,
    nameVi: input.nameVi,
    category: input.category,
    price,
    change1dPct,
    change5dPct,
    change1dBps,
    unit,
    rawUnit,
    freshnessStatus,
    verified: !isStale,
    marketTimeMs,
    volume: latestVol,
    dollarVolumeUsd,
    available: true,
    source: input.source,
    updatedAt: now,
  };
}

function sanitizePassedUs10yQuote(us10y: MacroAssetQuote | null): MacroAssetQuote | null {
  if (!us10y) return null;
  if (!us10y.available || us10y.price === null) return us10y;
  const norm = normalizeUs10yYieldPct(us10y.price);
  if (norm.yieldPct === null) {
    return {
      ...us10y,
      price: null,
      change1dPct: null,
      change5dPct: null,
      change1dBps: null,
      unit: 'PERCENT_YIELD',
      rawUnit: norm.rawUnit,
      freshnessStatus: 'UNAVAILABLE',
      verified: false,
      available: false,
    };
  }
  const change1dBps =
    us10y.change1dBps ??
    (us10y.change1dPct !== null && Number.isFinite(us10y.change1dPct)
      ? Number((norm.yieldPct * (us10y.change1dPct / (100 + us10y.change1dPct)) * 100).toFixed(1))
      : null);

  return {
    ...us10y,
    price: norm.yieldPct,
    change1dBps,
    unit: us10y.unit ?? 'PERCENT_YIELD',
    rawUnit: us10y.rawUnit ?? norm.rawUnit,
    freshnessStatus: us10y.freshnessStatus ?? 'LIVE',
    verified: us10y.verified ?? true,
  };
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
 * Secondary ETF share volume & price change NEVER masquerade as primary creation/redemption net inflows.
 */
export function computeMacroContextSummary(input: ComputeMacroInput): MacroContextSummary {
  const {
    dxy,
    us10y: rawUs10y,
    sp500,
    etfProxies,
    treasuryAvgBillRatePct = null,
    stablecoinNet24hUsd = null,
    now = Date.now(),
  } = input;

  const us10y = sanitizePassedUs10yQuote(rawUs10y);

  const availableEtfs = etfProxies.filter(
    (e) => e.available && e.price !== null && Number.isFinite(e.price) && e.price > 0
  );
  const coreQuotes = [dxy, us10y, sp500].filter(
    (q): q is MacroAssetQuote => Boolean(q && q.available && q.price !== null && Number.isFinite(q.price) && q.price > 0)
  );
  const sourcesAvailableCount =
    coreQuotes.length + (availableEtfs.length > 0 ? 1 : 0) + (treasuryAvgBillRatePct !== null ? 1 : 0);

  const dataAvailable = coreQuotes.length > 0 || availableEtfs.length > 0;

  let etfTotalShareVolume = 0;
  let etfTotalDollarVolumeUsd = 0;
  let weightedReturnNum = 0;
  for (const etf of availableEtfs) {
    const shareVol = typeof etf.volume === 'number' && Number.isFinite(etf.volume) && etf.volume > 0 ? etf.volume : 0;
    etfTotalShareVolume += Math.round(shareVol);
    const dv =
      etf.dollarVolumeUsd && etf.dollarVolumeUsd > 0 ? etf.dollarVolumeUsd : (etf.price ?? 0) * shareVol;
    const weight = dv > 0 ? dv : 1;
    etfTotalDollarVolumeUsd += dv;
    weightedReturnNum += (etf.change1dPct ?? 0) * weight;
  }
  const denomWeight =
    availableEtfs.reduce((s, e) => {
      const shareVol = typeof e.volume === 'number' && Number.isFinite(e.volume) && e.volume > 0 ? e.volume : 0;
      const dv = e.dollarVolumeUsd && e.dollarVolumeUsd > 0 ? e.dollarVolumeUsd : (e.price ?? 0) * shareVol;
      return s + (dv > 0 ? dv : 1);
    }, 0) || 1;
  const etfWeightedChange1dPct = availableEtfs.length > 0 ? Number((weightedReturnNum / denomWeight).toFixed(2)) : 0;

  let etfFlowVerdictVi: EtfFlowVerdict = 'CHƯA KẾT NỐI ETF';
  if (availableEtfs.length > 0) {
    if (etfWeightedChange1dPct >= 0.75) {
      etfFlowVerdictVi = 'RỔ ETF TĂNG GIÁ THỨ CẤP';
    } else if (etfWeightedChange1dPct <= -0.75) {
      etfFlowVerdictVi = 'RỔ ETF GIẢM GIÁ THỨ CẤP';
    } else {
      etfFlowVerdictVi = 'RỔ ETF ĐI NGANG THỨ CẤP';
    }
  }

  const etfCreationRedemptionFlow = getUnavailableEtfCreationRedemptionMetric();
  const etfNetInflowOutflow = getUnavailableEtfNetInflowMetric();
  const etfNetInflows = getUnavailableEtfNetInflowsMetric();
  const etfNetOutflows = getUnavailableEtfNetOutflowsMetric();
  const etfAssetsUnderManagement = getUnavailableEtfAumMetric();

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
      etfTotalShareVolume: 0,
      etfTotalDollarVolumeUsd: 0,
      etfWeightedChange1dPct: 0,
      etfFlowVerdictVi: 'CHƯA KẾT NỐI ETF',
      etfCreationRedemptionFlow,
      etfNetInflowOutflow,
      etfNetInflows,
      etfNetOutflows,
      etfAssetsUnderManagement,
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
    const bpsLabel =
      us10y.change1dBps !== null && us10y.change1dBps !== undefined
        ? ` (${us10y.change1dBps >= 0 ? '+' : ''}${us10y.change1dBps.toFixed(1)} bps)`
        : '';
    if (y1d >= 1.5 || us10y.price >= 4.7) {
      reasons.push(`US10Y ${us10y.price.toFixed(2)}%${bpsLabel} tạo áp lực chi phí vốn`);
    } else if (y1d <= -1.5) {
      reasons.push(`US10Y giảm còn ${us10y.price.toFixed(2)}%${bpsLabel} hỗ trợ tài sản rủi ro`);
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
      `Rổ ETF thứ cấp (${availableEtfs.map((e) => e.symbol).join('/')}) ${etfWeightedChange1dPct >= 0 ? '+' : ''}${etfWeightedChange1dPct.toFixed(2)}% (GTGD thứ cấp ~$${volB.toFixed(2)}B; Net Inflow sơ cấp: UNAVAILABLE)`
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
      ? `Bối cảnh vĩ mô & giá thứ cấp rổ ETF đang hỗ trợ Risk-On (${reasons.join(' · ')}).`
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
    etfTotalShareVolume,
    etfTotalDollarVolumeUsd: Math.round(etfTotalDollarVolumeUsd),
    etfWeightedChange1dPct,
    etfFlowVerdictVi,
    etfCreationRedemptionFlow,
    etfNetInflowOutflow,
    etfNetInflows,
    etfNetOutflows,
    etfAssetsUnderManagement,
    liquidityHeadwindVi,
    agentStance,
    agentConfidence,
    agentThesisVi,
    generatedAt: now,
    source: 'Yahoo Finance (DXY/US10Y/SPX/IBIT/FBTC/ETHA) · US Treasury',
  };
}
