import {
  DataQualityReport,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketRegimeResult,
  MarketSentimentAnalysis,
  OnChainFlowSummary,
  ScannerRow,
} from './types';

export interface NexusCommandPillar {
  key: 'price' | 'quant' | 'onchain' | 'sentiment' | 'volatility' | 'execution';
  axisLabel: string;
  fullNameVi: string;
  score: number; // 0..100
  weightPct: number;
  signalVi: string;
  status: 'TỐI ƯU' | 'TRUNG TÍNH' | 'PHÒNG THỦ';
}

export interface AsymmetricAlphaSetup {
  symbol: string;
  baseAsset: string;
  bias: 'LONG' | 'SHORT' | 'WAIT';
  asymmetryScore: number; // 0..100
  price: number;
  priceChange24hPct: number;
  confidenceEstimate: number;
  signalClarityScore: number;
  hurstExponent: number;
  kalmanZScore: number;
  halfKellyPct: number;
  spreadBpsEstimate: number;
  rationaleVi: string;
}

export type InstitutionalPosture =
  | 'TẤN CÔNG CÓ KỶ LUẬT (RISK-ON)'
  | 'CHỌN LỌC ĐỘNG LƯỢNG (SELECTIVE)'
  | 'CÂN BẰNG TRUNG LẬP (NEUTRAL)'
  | 'PHÒNG THỦ BẢO TOÀN VỐN (RISK-OFF)';

export interface NexusAlphaCommandSummary {
  convictionIndex: number; // 0..100
  posture: InstitutionalPosture;
  directionalEdgeVi: 'ƯU TIÊN LONG THEO XU HƯỚNG' | 'ƯU TIÊN SHORT / PHÒNG VỆ' | 'QUAN SÁT HAI CHIỀU';
  suggestedLeverageCap: string;
  suggestedRiskPerTradePct: number;
  capitalDeploymentPct: number;
  pillars: NexusCommandPillar[];
  topAsymmetricSetups: AsymmetricAlphaSetup[];
  executiveBriefingVi: string;
  actionChecklistVi: string[];
  generatedAt: number;
}

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, n));
}

export function computeNexusAlphaCommand(input: {
  global: GlobalMarketOverview | null;
  regime: MarketRegimeResult | null;
  dataQuality: DataQualityReport | null;
  advancingPct: number;
  scannerRows: ScannerRow[];
  onChain?: OnChainFlowSummary | null;
  sentiment?: MarketSentimentAnalysis | null;
  macro?: MacroContextSummary | null;
}): NexusAlphaCommandSummary {
  const { global, regime, dataQuality, advancingPct, scannerRows: rawScannerRows, onChain, sentiment, macro } = input;
  const nonJunkRows = rawScannerRows.filter((r) => !r.coinQuality?.isJunk);
  const scannerRows = nonJunkRows.length > 0 ? nonJunkRows : rawScannerRows;

  // 1. Price Structure & Breadth Pillar (20%)
  const bullishRows = scannerRows.filter((r) => r.preliminaryBias === 'LONG').length;
  const bearishRows = scannerRows.filter((r) => r.preliminaryBias === 'SHORT').length;
  const totalRows = Math.max(1, scannerRows.length);
  const directionalDominance = Math.abs(bullishRows - bearishRows) / totalRows;
  const breadthEdge = Math.abs(advancingPct - 50) * 1.1;
  const avgBreakout =
    scannerRows.length > 0
      ? scannerRows.reduce((s, r) => s + r.breakoutScore, 0) / scannerRows.length
      : 50;
  const priceScore = clamp(
    Math.round(42 + directionalDominance * 48 + breadthEdge * 0.45 + (avgBreakout - 50) * 0.35)
  );

  // 2. Quant Algorithmic Pillar (20%): Hurst persistence + Kalman clarity
  const quantRows = scannerRows.filter((r) => r.signalClarityScore !== undefined);
  const avgClarity =
    quantRows.length > 0
      ? quantRows.reduce((s, r) => s + (r.signalClarityScore ?? 55), 0) / quantRows.length
      : 55;
  const trendingCount = scannerRows.filter((r) => r.hurstRegime === 'TRENDING_PERSISTENT').length;
  const trendingShare = quantRows.length > 0 ? trendingCount / quantRows.length : 0.4;
  const quantScore = clamp(Math.round(avgClarity * 0.72 + trendingShare * 38));

  // 3. On-Chain & Capital Flow Pillar (20%)
  let onChainScore = 50;
  let onChainSignalVi = 'Chưa kết nối On-chain';
  if (onChain && onChain.dataAvailable !== false && (onChain.buyFlow24hUsd > 0 || onChain.sellFlow24hUsd > 0)) {
    const ratioEdge = (onChain.exchangeFlowRatio - 1) * 115;
    const stableEdge =
      onChain.stablecoinNet24hUsd > 40_000_000
        ? 14
        : onChain.stablecoinNet24hUsd > 0
        ? 6
        : onChain.stablecoinNet24hUsd < -40_000_000
        ? -14
        : -4;
    onChainScore = clamp(Math.round(52 + ratioEdge + stableEdge));
    onChainSignalVi = `${onChain.flowRegime} (${onChain.exchangeFlowRatio.toFixed(2)}x)`;
  } else if (global?.onChainConnected) {
    onChainScore = 55;
    onChainSignalVi = `Mempool ${global.btcMempoolFastFeeSat ?? '—'} sat/vB`;
  }

  // 4. Sentiment & Institutional Macro Pillar (15%)
  const rawFg = sentiment?.compositeScore ?? global?.fearGreedValue ?? null;
  const fg = rawFg !== null && Number.isFinite(rawFg) ? rawFg : 50;
  const baseSentScore =
    rawFg === null
      ? 50
      : fg >= 25 && fg <= 72
      ? clamp(Math.round(62 + (fg - 45) * 0.45))
      : fg < 25
      ? clamp(Math.round(48 + fg * 0.5)) // contrarian value zone
      : clamp(Math.round(85 - (fg - 72) * 1.4)); // overheated euphoria penalty
  const sentimentScore = macro?.dataAvailable
    ? clamp(Math.round(baseSentScore * 0.55 + macro.macroScore * 0.45))
    : baseSentScore;
  const sentFgText = rawFg !== null ? `${fg}/100` : 'N/A';
  const sentimentSignalVi = macro?.dataAvailable
    ? `${sentiment ? sentiment.tierLabel : global?.fearGreedLabel || 'Chưa có dữ liệu'} (${rawFg !== null ? fg : 'N/A'}) · Vĩ mô ${macro.macroScore}/100`
    : sentiment
    ? `${sentiment.tierLabel} (${sentFgText})`
    : `${global?.fearGreedLabel || 'Chưa có dữ liệu'} (${sentFgText})`;

  // 5. Volatility & Correlation Regime Pillar (10%) — use median so tail altcoins don't distort
  const sortedVols = [...scannerRows]
    .map((r) => r.volatilityPct)
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const hasVols = sortedVols.length > 0;
  const medianVol = hasVols ? sortedVols[Math.floor(sortedVols.length / 2)] : 0;
  let volatilityScore = hasVols
    ? clamp(Math.round(84 - Math.max(0, Math.abs(medianVol - 4.0) - 1.5) * 6.5))
    : 50;
  if (regime?.riskAppetite === 'Risk-Off') volatilityScore = clamp(volatilityScore - 18);
  const volatilitySignalVi =
    regime?.volatilityState ?? (hasVols ? `Biến động TV ${medianVol.toFixed(1)}%` : 'Chưa có dữ liệu');

  // 6. Execution Quality & Cross-Exchange Consensus Pillar (15%)
  const completeness = dataQuality?.completenessPct ?? global?.dataQuality.completenessPct ?? 0;
  const sortedSpreads = [...scannerRows]
    .map((r) => r.ticker.crossExchangeSpreadBps)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const medianCrossBps =
    sortedSpreads.length > 0
      ? sortedSpreads[Math.floor(sortedSpreads.length / 2)]
      : dataQuality?.crossExchangeSpreadBps ?? global?.dataQuality.crossExchangeSpreadBps ?? 0;
  const avgLiquidity =
    scannerRows.length > 0
      ? scannerRows.reduce((s, r) => s + r.liquidityScore, 0) / scannerRows.length
      : 0;
  const executionScore = clamp(
    Math.round(completeness * 0.45 + avgLiquidity * 0.42 - Math.min(18, medianCrossBps * 0.65) + 12)
  );

  const mkStatus = (s: number): NexusCommandPillar['status'] =>
    s >= 68 ? 'TỐI ƯU' : s >= 48 ? 'TRUNG TÍNH' : 'PHÒNG THỦ';

  const pillars: NexusCommandPillar[] = [
    {
      key: 'price',
      axisLabel: 'Cấu trúc Giá',
      fullNameVi: 'Cấu trúc Giá & Độ rộng',
      score: priceScore,
      weightPct: 20,
      signalVi: `${bullishRows} Long / ${bearishRows} Short · Độ rộng ${Math.round(advancingPct)}%`,
      status: mkStatus(priceScore),
    },
    {
      key: 'quant',
      axisLabel: 'Quant Alpha',
      fullNameVi: 'Thuật toán Hurst & Kalman',
      score: quantScore,
      weightPct: 20,
      signalVi: `Clarity TB ${Math.round(avgClarity)}/100 · ${trendingCount} xu hướng bền`,
      status: mkStatus(quantScore),
    },
    {
      key: 'onchain',
      axisLabel: 'On-chain',
      fullNameVi: 'Dòng tiền On-chain & Stablecoin',
      score: onChainScore,
      weightPct: 20,
      signalVi: onChainSignalVi,
      status: mkStatus(onChainScore),
    },
    {
      key: 'sentiment',
      axisLabel: 'Tâm lý',
      fullNameVi: 'Tâm lý & Tin tức AI',
      score: sentimentScore,
      weightPct: 15,
      signalVi: sentimentSignalVi,
      status: mkStatus(sentimentScore),
    },
    {
      key: 'volatility',
      axisLabel: 'Biến động',
      fullNameVi: 'Chế độ Biến động & Rủi ro',
      score: volatilityScore,
      weightPct: 10,
      signalVi: volatilitySignalVi,
      status: mkStatus(volatilityScore),
    },
    {
      key: 'execution',
      axisLabel: 'Thực thi L2',
      fullNameVi: 'Độ sâu Thanh khoản & Đồng thuận Sàn',
      score: executionScore,
      weightPct: 15,
      signalVi: `Độ đầy đủ ${completeness}% · Lệch TV ${medianCrossBps.toFixed(1)} bps`,
      status: mkStatus(executionScore),
    },
  ];

  const convictionIndex = clamp(
    Math.round(
      pillars.reduce((sum, p) => sum + p.score * (p.weightPct / 100), 0)
    )
  );

  let posture: InstitutionalPosture = 'CÂN BẰNG TRUNG LẬP (NEUTRAL)';
  let suggestedLeverageCap = '2x – 3x';
  let suggestedRiskPerTradePct = 1.0;
  let capitalDeploymentPct = 45;

  if (convictionIndex >= 72 && regime?.riskAppetite !== 'Risk-Off') {
    posture = 'TẤN CÔNG CÓ KỶ LUẬT (RISK-ON)';
    suggestedLeverageCap = '3x – 5x';
    suggestedRiskPerTradePct = 1.5;
    capitalDeploymentPct = 75;
  } else if (convictionIndex >= 58 && regime?.riskAppetite !== 'Risk-Off') {
    posture = 'CHỌN LỌC ĐỘNG LƯỢNG (SELECTIVE)';
    suggestedLeverageCap = '2x – 4x';
    suggestedRiskPerTradePct = 1.25;
    capitalDeploymentPct = 60;
  } else if (convictionIndex < 44 || regime?.riskAppetite === 'Risk-Off') {
    posture = 'PHÒNG THỦ BẢO TOÀN VỐN (RISK-OFF)';
    suggestedLeverageCap = '1x (Spot)';
    suggestedRiskPerTradePct = 0.5;
    capitalDeploymentPct = 20;
  }

  const directionalGapThreshold = Math.max(2, Math.round(totalRows * 0.08));
  const directionalEdgeVi: NexusAlphaCommandSummary['directionalEdgeVi'] =
    bullishRows >= bearishRows + directionalGapThreshold && (onChain ? onChain.exchangeFlowRatio >= 0.96 : true)
      ? 'ƯU TIÊN LONG THEO XU HƯỚNG'
      : bearishRows >= bullishRows + directionalGapThreshold && (onChain ? onChain.exchangeFlowRatio <= 1.02 : true)
      ? 'ƯU TIÊN SHORT / PHÒNG VỆ'
      : 'QUAN SÁT HAI CHIỀU';

  // Rank Top 3 Asymmetric Alpha Setups: combine Clarity, Confidence, Liquidity, Hurst > 0.52, and Non-overextended Kalman Z
  const topAsymmetricSetups: AsymmetricAlphaSetup[] = [...scannerRows]
    .filter((r) => r.ticker.price > 0)
    .map((r) => {
      const clarity = r.signalClarityScore ?? 55;
      const hurst = r.hurstExponent ?? 0.5;
      const z = r.kalmanZScore ?? 0;
      const kelly = r.halfKellyPct ?? 1.5;
      const hurstBonus = hurst > 0.54 ? 12 : hurst < 0.45 ? 6 : 0;
      const zEfficiency = clamp(18 - Math.abs(Math.abs(z) - 1.0) * 8, 0, 18);
      const spreadBps = r.ticker.crossExchangeSpreadBps ?? (r.ticker.spreadPct ? r.ticker.spreadPct * 100 : 2.5);
      const riskPenalty = r.riskFlag === 'CAO' ? 8 : 0;

      const asymmetryScore = clamp(
        Math.round(
          r.confidenceEstimate * 0.42 +
            clarity * 0.28 +
            r.liquidityScore * 0.16 +
            hurstBonus +
            zEfficiency -
            riskPenalty
        )
      );

      const biasLabel = r.preliminaryBias === 'LONG' ? 'Long thuận pha' : r.preliminaryBias === 'SHORT' ? 'Short phòng vệ' : 'Theo dõi nén';
      const rationaleVi = `${biasLabel} · Clarity ${clarity}/100 · Hurst ${hurst.toFixed(2)} · Kalman Z ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ · Half-Kelly ${kelly.toFixed(1)}%`;

      return {
        symbol: r.ticker.symbol,
        baseAsset: r.ticker.baseAsset,
        bias: r.preliminaryBias,
        asymmetryScore,
        price: r.ticker.price,
        priceChange24hPct: r.ticker.priceChange24hPct,
        confidenceEstimate: r.confidenceEstimate,
        signalClarityScore: clarity,
        hurstExponent: hurst,
        kalmanZScore: z,
        halfKellyPct: kelly,
        spreadBpsEstimate: Math.round(spreadBps * 10) / 10,
        rationaleVi,
      };
    })
    .sort((a, b) => b.asymmetryScore - a.asymmetryScore)
    .slice(0, 3);

  const strongestPillar = [...pillars].sort((a, b) => b.score - a.score)[0];
  const weakestPillar = [...pillars].sort((a, b) => a.score - b.score)[0];

  const executiveBriefingVi = `Chỉ số Hội tụ NEXUS Alpha đạt ${convictionIndex}/100 (${posture}). Động lực mạnh nhất đến từ ${strongestPillar.fullNameVi} (${strongestPillar.score}/100), trong khi điểm cần kiểm soát là ${weakestPillar.fullNameVi} (${weakestPillar.score}/100). Định hướng ưu tiên: ${directionalEdgeVi}, phân bổ tối đa ${capitalDeploymentPct}% vốn khả dụng với trần đòn bẩy ${suggestedLeverageCap}.`;

  const actionChecklistVi = [
    `Giới hạn rủi ro tối đa ${suggestedRiskPerTradePct}% NAV mỗi vị thế, tuân thủ trần đòn bẩy ${suggestedLeverageCap}.`,
    topAsymmetricSetups[0]
      ? `Ưu tiên kiểm định sổ lệnh L2 & tranh luận 7 vòng cho ${topAsymmetricSetups[0].baseAsset} (Alpha ${topAsymmetricSetups[0].asymmetryScore}/100).`
      : 'Quét thêm cơ hội có thanh khoản cao trước khi giải ngân.',
    onChain && onChain.flowRegime === 'ÁP LỰC BÁN / NẠP SÀN'
      ? 'Dòng tiền On-chain cảnh báo áp lực nạp sàn — tuyệt đối không fomo mua đuổi trên kháng cự.'
      : macro?.dataAvailable && macro.macroScore <= 38
      ? `Vĩ mô & ETF (${macro.macroScore}/100) đang thắt chặt thanh khoản — ưu tiên giảm quy mô lệnh và siết Stop Loss.`
      : 'Chỉ vào lệnh bằng Limit trong Entry Zone để tối ưu trượt giá theo độ sâu L2 thực tế.',
  ];

  return {
    convictionIndex,
    posture,
    directionalEdgeVi,
    suggestedLeverageCap,
    suggestedRiskPerTradePct,
    capitalDeploymentPct,
    pillars,
    topAsymmetricSetups,
    executiveBriefingVi,
    actionChecklistVi,
    generatedAt: Date.now(),
  };
}
