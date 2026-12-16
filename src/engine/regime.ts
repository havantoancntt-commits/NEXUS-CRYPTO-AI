import { GlobalMarketOverview, MarketRegimeResult, MarketRegimeType, QuantMetrics, TechnicalMetrics } from './types';

export function detectMarketRegime(params: {
  btcTech: TechnicalMetrics;
  btcQuant: QuantMetrics;
  global: GlobalMarketOverview;
  avgFundingRate?: number | null;
  advancingPct?: number;
}): MarketRegimeResult {
  const { btcTech, btcQuant, global, avgFundingRate = null, advancingPct = 50 } = params;
  const hasFunding = typeof avgFundingRate === 'number' && Number.isFinite(avgFundingRate);
  const fng = global.fearGreedValue;
  const entropy = btcQuant.advanced?.shannonEntropy ?? 0.6;
  const hurstRegime = btcQuant.advanced?.hurstRegime ?? 'RANDOM_WALK';

  let volatilityState: MarketRegimeResult['volatilityState'] = 'Biến động trung bình';
  if (btcQuant.volatilityRegime === 'NÉN BIẾN ĐỘNG' || btcTech.atrPct < 1.2) {
    volatilityState = 'Biến động thấp';
  } else if (btcQuant.volatilityRegime === 'BÙNG NỔ BIẾN ĐỘNG' || btcTech.atrPct > 4.5) {
    volatilityState = 'Bùng nổ biến động';
  } else if (btcTech.atrPct > 3.0 || btcQuant.annualizedVolatilityPct > 75) {
    volatilityState = 'Biến động cao';
  }

  let primaryRegime: MarketRegimeType = 'Đi ngang (Sideways)';
  let riskAppetite: MarketRegimeResult['riskAppetite'] = 'Trung tính';
  let recommendedStrategy = 'Range Trading / Pullback chọn lọc tại vùng thanh khoản';
  let positionSizeMultiplier = 0.85;

  const isBreadthConflict =
    (btcTech.trendScore >= 30 && advancingPct <= 35) ||
    (btcTech.trendScore <= -30 && advancingPct >= 65);
  const isHighEntropyChaos = entropy > 0.9 && hurstRegime === 'RANDOM_WALK' && Math.abs(btcTech.trendScore) < 35;

  if (fng !== null && fng <= 22 && btcTech.trendScore < -25) {
    primaryRegime = 'Hoảng loạn (Panic)';
    riskAppetite = 'Risk-Off';
    recommendedStrategy = 'Phòng thủ vốn, chờ Liquidity Sweep tạo đáy, hạn chế đòn bẩy';
    positionSizeMultiplier = 0.4;
  } else if ((fng !== null && fng >= 80) || (hasFunding && avgFundingRate > 0.0006)) {
    primaryRegime = 'Đầu cơ cực độ (Extreme Speculation)';
    riskAppetite = 'Risk-On';
    recommendedStrategy = 'Cảnh giác Long Squeeze, thắt chặt Trailing Stop, không FOMO breakout';
    positionSizeMultiplier = 0.6;
  } else if (isBreadthConflict || isHighEntropyChaos) {
    primaryRegime = 'Bất định / Xung đột (Uncertain Regime)';
    riskAppetite = 'Risk-Off';
    recommendedStrategy = 'Độ nhiễu cao hoặc BTC lệch pha độ rộng thị trường — giảm size ≤ 0.45x, ưu tiên đứng ngoài';
    positionSizeMultiplier = 0.45;
  } else if (
    btcTech.bosDetected !== 'KHÔNG' &&
    (btcQuant.volatilityRegime === 'BÙNG NỔ BIẾN ĐỘNG' || btcTech.adx14 >= 22) &&
    Math.abs(btcTech.trendScore) >= 32
  ) {
    primaryRegime = 'Bứt phá xu hướng (Breakout)';
    riskAppetite = btcTech.trendScore > 0 ? 'Risk-On' : 'Risk-Off';
    recommendedStrategy = 'Giao dịch theo xung lực Break of Structure kết hợp xác nhận đóng nến & Volume';
    positionSizeMultiplier = 0.85;
  } else if (btcTech.trendScore >= 55 && btcTech.adx14 >= 25 && advancingPct >= 60) {
    primaryRegime = 'Tăng trưởng mạnh (Strong Bull)';
    riskAppetite = 'Risk-On';
    recommendedStrategy = 'Trend Following & Pullback theo EMA21/Order Block';
    positionSizeMultiplier = 1.0;
  } else if (btcTech.trendScore >= 22) {
    primaryRegime = 'Xu hướng tăng (Bull)';
    riskAppetite = 'Risk-On';
    recommendedStrategy = 'Buy Pullback tại hỗ trợ cấu trúc & Multi-Timeframe Confluence';
    positionSizeMultiplier = 0.9;
  } else if (btcTech.trendScore <= -55 && btcTech.adx14 >= 25 && advancingPct <= 40) {
    primaryRegime = 'Giảm sâu (Strong Bear)';
    riskAppetite = 'Risk-Off';
    recommendedStrategy = 'Short Rally tại vùng Supply / giảm tỷ trọng Spot';
    positionSizeMultiplier = 0.7;
  } else if (btcTech.trendScore <= -22) {
    primaryRegime = 'Xu hướng giảm (Bear)';
    riskAppetite = 'Risk-Off';
    recommendedStrategy = 'Ưu tiên phòng thủ hoặc Short theo cấu trúc LH/LL';
    positionSizeMultiplier = 0.75;
  } else if (volatilityState === 'Biến động thấp') {
    primaryRegime = 'Nén biến động (Volatility Compression)';
    riskAppetite = 'Trung tính';
    recommendedStrategy = 'Chờ phá vỡ nén Bollinger (Volatility Expansion) có xác nhận Volume';
    positionSizeMultiplier = 0.7;
  } else if (
    Math.abs(btcTech.trendScore) < 22 &&
    btcTech.adx14 < 20 &&
    (btcTech.obvTrend === 'UP' || btcTech.obvTrend === 'DOWN')
  ) {
    primaryRegime = 'Tích lũy / Phân phối (Accumulation / Distribution)';
    riskAppetite = 'Trung tính';
    recommendedStrategy = 'Theo dõi dòng tiền OBV/CVD tại biên Volume Profile VAH/VAL chờ xác nhận pha';
    positionSizeMultiplier = 0.7;
  } else if (volatilityState === 'Bùng nổ biến động' || volatilityState === 'Biến động cao') {
    primaryRegime = 'Biến động cao (High Volatility)';
    riskAppetite = 'Risk-Off';
    recommendedStrategy = 'Giảm size lệnh theo ATR, chỉ vào lệnh tại biên thanh khoản rõ ràng';
    positionSizeMultiplier = 0.55;
  } else if (btcTech.adx14 < 18) {
    primaryRegime = 'Dao động biên độ (Range-bound)';
    riskAppetite = 'Trung tính';
    recommendedStrategy = 'Mean Reversion tại biên Hỗ trợ/Kháng cự, tránh đánh Breakout giả';
    positionSizeMultiplier = 0.75;
  }

  const factors: MarketRegimeResult['factors'] = [
    {
      name: 'Cấu trúc BTC',
      value: `${btcTech.structure} (ADX ${btcTech.adx14.toFixed(1)})`,
      status: btcTech.trendScore > 20 ? 'TÍCH CỰC' : btcTech.trendScore < -20 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
    },
    {
      name: 'Độ rộng thị trường',
      value: `${advancingPct.toFixed(0)}% cặp tăng 24h`,
      status: advancingPct >= 58 ? 'TÍCH CỰC' : advancingPct <= 40 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
    },
    {
      name: 'Biến động năm hóa',
      value: `${btcQuant.annualizedVolatilityPct.toFixed(1)}% (ATR ${btcTech.atrPct.toFixed(2)}%)`,
      status: btcTech.atrPct > 3.5 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
    },
    {
      name: 'Entropy & Dòng tiền OBV',
      value: `Entropy ${entropy.toFixed(2)} · OBV ${btcTech.obvTrend ?? 'FLAT'}`,
      status: entropy > 0.9 ? 'CẢNH BÁO' : 'TRUNG TÍNH',
    },
    {
      name: 'Funding trung bình',
      value: hasFunding ? `${(avgFundingRate * 100).toFixed(4)}% / 8h` : 'Chưa có dữ liệu',
      status: hasFunding ? (Math.abs(avgFundingRate) > 0.0005 ? 'CẢNH BÁO' : 'TÍCH CỰC') : 'TRUNG TÍNH',
    },
    {
      name: 'Fear & Greed',
      value: fng !== null ? `${fng}/100 (${global.fearGreedLabel})` : 'Chưa có dữ liệu',
      status: fng !== null && (fng > 78 || fng < 22) ? 'CẢNH BÁO' : 'TRUNG TÍNH',
    },
  ];

  const summaryVi = `Thị trường đang ở trạng thái ${primaryRegime} với ${volatilityState.toLowerCase()}. Khẩu vị rủi ro ${riskAppetite}. Khuyến nghị điều chỉnh kích thước vị thế hệ số ${positionSizeMultiplier.toFixed(2)}x và ưu tiên chiến lược: ${recommendedStrategy}.`;

  return {
    primaryRegime,
    volatilityState,
    riskAppetite,
    recommendedStrategy,
    positionSizeMultiplier,
    summaryVi,
    factors,
  };
}
