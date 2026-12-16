import { scoreHeadlineText } from './newsSentiment';
import {
  GlobalMarketOverview,
  MarketSentimentAnalysis,
  MarketSentimentTier,
  MarketTicker,
  NewsItem,
  ScannerRow,
  SentimentPillarScore,
} from './types';

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 50;
  return Math.round(Math.max(0, Math.min(100, v)));
}

export function classifySentimentTier(score: number): MarketSentimentTier {
  const s = clampScore(score);
  if (s < 25) return 'SỢ HÃI CỰC ĐỘ';
  if (s < 45) return 'SỢ HÃI';
  if (s <= 55) return 'TRUNG TÍNH';
  if (s < 75) return 'THAM LAM';
  return 'THAM LAM CỰC ĐỘ';
}

export function computeNewsPolarityStats(news: NewsItem[]): {
  newsSentimentScore: number;
  positiveNewsCount: number;
  negativeNewsCount: number;
  neutralNewsCount: number;
} {
  if (news.length === 0) {
    return {
      newsSentimentScore: 50,
      positiveNewsCount: 0,
      negativeNewsCount: 0,
      neutralNewsCount: 0,
    };
  }

  let positiveNewsCount = 0;
  let negativeNewsCount = 0;
  let neutralNewsCount = 0;
  let weightedSum = 0;
  let lexiconWeightedSum = 0;
  let lexiconWeightTotal = 0;
  let weightTotal = 0;

  for (const item of news) {
    const relWeight = item.relevance === 'CAO' ? 1.5 : item.relevance === 'TRUNG BÌNH' ? 1.0 : 0.6;
    const recencyWeight = item.ageMinutes <= 90 ? 1.25 : item.ageMinutes <= 360 ? 1.0 : 0.75;
    const w = relWeight * recencyWeight;

    let polarity = 0;
    if (item.impact === 'TÍCH CỰC') {
      polarity = 1;
      positiveNewsCount += 1;
    } else if (item.impact === 'TIÊU CỰC') {
      polarity = -1;
      negativeNewsCount += 1;
    } else {
      neutralNewsCount += 1;
    }

    const lex = scoreHeadlineText(item.title);
    if (lex.matchedTokens.length > 0 || lex.score !== 0) {
      lexiconWeightedSum += lex.score * w;
      lexiconWeightTotal += w;
    }

    weightedSum += polarity * w;
    weightTotal += w;
  }

  const normalizedTag = weightTotal > 0 ? weightedSum / weightTotal : 0; // -1 .. +1
  const normalizedLex = lexiconWeightTotal > 0 ? lexiconWeightedSum / lexiconWeightTotal : normalizedTag;
  const blended = normalizedTag * 0.72 + normalizedLex * 0.28;
  const newsSentimentScore = clampScore(50 + blended * 40);

  return {
    newsSentimentScore,
    positiveNewsCount,
    negativeNewsCount,
    neutralNewsCount,
  };
}

export interface BuildQuantSentimentInput {
  global: GlobalMarketOverview | null;
  btcTicker: MarketTicker | null;
  ethTicker: MarketTicker | null;
  advancingPct: number;
  scannerRows: ScannerRow[];
  news: NewsItem[];
}

export function buildQuantMarketSentimentBaseline(
  input: BuildQuantSentimentInput
): MarketSentimentAnalysis {
  const { global, btcTicker, ethTicker, advancingPct, scannerRows, news } = input;

  const officialFng =
    global?.fearGreedValue !== null && global?.fearGreedValue !== undefined
      ? clampScore(global.fearGreedValue)
      : null;
  const fngScore = officialFng ?? 0;

  const hasAltScore =
    global?.altcoinSeasonScore !== null &&
    global?.altcoinSeasonScore !== undefined &&
    Number.isFinite(global.altcoinSeasonScore);
  const altScore = hasAltScore ? clampScore(global!.altcoinSeasonScore!) : null;
  const breadthScore =
    altScore !== null ? clampScore(advancingPct * 0.68 + altScore * 0.32) : clampScore(advancingPct);

  const btcChg = btcTicker?.priceChange24hPct ?? 0;
  const ethChg = ethTicker?.priceChange24hPct ?? btcChg;
  const avgMajorsChg = (btcChg + ethChg) / 2;
  const momentumScore = clampScore(50 + avgMajorsChg * 5.2);

  const hasFunding =
    typeof btcTicker?.fundingRate === 'number' && Number.isFinite(btcTicker.fundingRate);
  const hasLsRatio =
    typeof btcTicker?.longShortRatio === 'number' && Number.isFinite(btcTicker.longShortRatio);
  const fundingPct = hasFunding ? btcTicker!.fundingRate! * 100 : 0;
  const lsRatio = hasLsRatio ? btcTicker!.longShortRatio! : 1.0;
  const fundingPart = hasFunding ? Math.max(-25, Math.min(25, fundingPct * 350)) : 0;
  const lsPart = hasLsRatio ? Math.max(-20, Math.min(20, (lsRatio - 1.0) * 18)) : 0;
  const derivativesScore = clampScore(50 + fundingPart * 0.6 + lsPart * 0.4);

  const newsStats = computeNewsPolarityStats(news);

  // Average scanner RSI if available to verify breadth overbought/oversold
  const validRsis = scannerRows.map((r) => r.rsi14).filter((v) => Number.isFinite(v) && v > 0);
  const avgRsi =
    validRsis.length > 0 ? validRsis.reduce((s, v) => s + v, 0) / validRsis.length : null;

  // Composite blends Official F&G (35%), News Sentiment (20%), Breadth (20%), Momentum (15%), Derivatives (10%)
  const rawComposite =
    (officialFng !== null ? officialFng * 0.35 : momentumScore * 0.35) +
    newsStats.newsSentimentScore * 0.2 +
    breadthScore * 0.2 +
    momentumScore * 0.15 +
    derivativesScore * 0.1;

  const compositeScore = clampScore(rawComposite);
  const tierLabel = classifySentimentTier(compositeScore);

  const pillarStatus = (s: number): SentimentPillarScore['status'] => {
    if (s >= 56) return 'TÍCH CỰC';
    if (s <= 35) return 'CẢNH BÁO';
    return 'TRUNG TÍNH';
  };

  const pillars: SentimentPillarScore[] = [
    {
      id: 'fear_greed_official',
      labelVi: 'Fear & Greed Index (Gốc)',
      score: officialFng ?? 0,
      signalVi:
        officialFng !== null
          ? `${officialFng}/100 · ${global?.fearGreedLabel || classifySentimentTier(officialFng)}`
          : 'Chưa có dữ liệu',
      status: officialFng !== null ? pillarStatus(officialFng) : 'TRUNG TÍNH',
    },
    {
      id: 'news_polarity',
      labelVi: 'Tâm lý Tin tức RSS',
      score: newsStats.newsSentimentScore,
      signalVi: `${newsStats.positiveNewsCount} tích cực · ${newsStats.negativeNewsCount} tiêu cực`,
      status: pillarStatus(newsStats.newsSentimentScore),
    },
    {
      id: 'market_breadth',
      labelVi: 'Độ rộng & Dòng tiền Altcoin',
      score: breadthScore,
      signalVi: `Tăng giá ${Math.round(advancingPct)}% · AltScore ${altScore !== null ? altScore : 'N/A'}`,
      status: pillarStatus(breadthScore),
    },
    {
      id: 'majors_momentum',
      labelVi: 'Động lượng BTC / ETH 24h',
      score: momentumScore,
      signalVi: `BTC ${btcChg >= 0 ? '+' : ''}${btcChg.toFixed(2)}% · RSI TB ${avgRsi !== null ? avgRsi.toFixed(0) : 'N/A'}`,
      status: pillarStatus(momentumScore),
    },
    {
      id: 'derivatives_crowding',
      labelVi: 'Vị thế Phái sinh (Funding/LS)',
      score: derivativesScore,
      signalVi: `${hasFunding ? `FR ${fundingPct >= 0 ? '+' : ''}${fundingPct.toFixed(4)}%` : 'FR N/A'} · ${hasLsRatio ? `L/S ${lsRatio.toFixed(2)}` : 'L/S N/A'}`,
      status:
        !hasFunding && !hasLsRatio
          ? 'TRUNG TÍNH'
          : derivativesScore >= 72 || derivativesScore <= 25
          ? 'CẢNH BÁO'
          : 'TRUNG TÍNH',
    },
  ];

  const topHeadlines = news
    .slice()
    .sort((a, b) => {
      const scoreA = (a.relevance === 'CAO' ? 2 : 1) - a.ageMinutes / 1000;
      const scoreB = (b.relevance === 'CAO' ? 2 : 1) - b.ageMinutes / 1000;
      return scoreB - scoreA;
    })
    .slice(0, 3);

  const newsDrivers =
    topHeadlines.length > 0
      ? topHeadlines.map((n) => `[${n.impact}] ${n.title} (${n.source})`)
      : ['Chưa có tiêu đề tin tức RSS nổi bật; tâm lý chủ yếu phản ánh từ dòng tiền sàn và Fear & Greed Index.'];

  const officialText =
    officialFng !== null
      ? `Chỉ số Fear & Greed gốc đang ở mức ${officialFng}/100 (${global?.fearGreedLabel || 'N/A'})`
      : 'Chỉ số Fear & Greed gốc đang chờ đồng bộ';

  const aiSummaryVi = `${officialText}, kết hợp với độ rộng thị trường (${Math.round(advancingPct)}% mã tăng) và ${news.length} tin tức RSS (${newsStats.positiveNewsCount} tích cực / ${newsStats.negativeNewsCount} tiêu cực) đưa Tâm lý Tổng hợp NEXUS về vùng ${compositeScore}/100 (${tierLabel}).`;

  let tacticalGuidanceVi =
    'Duy trì kỷ luật vị thế chuẩn và chờ xác nhận cấu trúc đa khung thời gian trước khi mở lệnh mới.';
  if (compositeScore <= 25) {
    tacticalGuidanceVi =
      'Tâm lý Sợ hãi Cực độ thường tạo vùng chiết khấu thanh khoản; ưu tiên quan sát phân kỳ đáy/quét thanh khoản (Sweep Low) thay vì bán tháo hoảng loạn, chia nhỏ vốn nếu giải ngân.';
  } else if (compositeScore <= 44) {
    tacticalGuidanceVi =
      'Thị trường còn thận trọng; ưu tiên các setup có R:R >= 2.0 và kiểm soát đòn bẩy thấp cho tới khi dòng tiền BTC/ETH xác nhận vượt kháng cự.';
  } else if (compositeScore >= 75) {
    tacticalGuidanceVi =
      'Tham lam Cực độ và đòn bẩy cao tiềm ẩn rủi ro quét Long (Long Squeeze); chủ động chốt lời từng phần và siết chặt Stop Loss theo ATR.';
  } else if (compositeScore >= 56) {
    tacticalGuidanceVi =
      'Tâm lý lạc quan hỗ trợ xu hướng tiếp diễn; ưu tiên bám theo sóng tăng trên khung 1H–4H và tránh FOMO ở các vùng quá mua.';
  }

  return {
    compositeScore,
    officialFearGreedValue: officialFng,
    officialFearGreedLabel: global?.fearGreedLabel || 'Chưa có dữ liệu',
    tierLabel,
    newsSentimentScore: newsStats.newsSentimentScore,
    positiveNewsCount: newsStats.positiveNewsCount,
    negativeNewsCount: newsStats.negativeNewsCount,
    neutralNewsCount: newsStats.neutralNewsCount,
    pillars,
    sourceMode: 'QUANT_SENTIMENT_BASELINE',
    modelName: 'NEXUS Sentiment Quant',
    generatedAt: Date.now(),
    aiSummaryVi,
    newsDrivers,
    tacticalGuidanceVi,
  };
}

export function mergeAiMarketSentiment(
  baseline: MarketSentimentAnalysis,
  aiPayload: {
    aiCompositeScore?: number;
    summaryVi?: string;
    newsDrivers?: string[];
    tacticalGuidanceVi?: string;
  },
  modelName = 'gemini-4-hydrogen'
): MarketSentimentAnalysis {
  const validAiScore =
    typeof aiPayload.aiCompositeScore === 'number' && Number.isFinite(aiPayload.aiCompositeScore)
      ? clampScore(aiPayload.aiCompositeScore)
      : baseline.compositeScore;

  // Blend 40% quantitative baseline + 60% AI synthesis so official F&G remains grounded
  const compositeScore = clampScore(baseline.compositeScore * 0.4 + validAiScore * 0.6);

  return {
    ...baseline,
    compositeScore,
    tierLabel: classifySentimentTier(compositeScore),
    sourceMode: 'GEMINI_AI_SENTIMENT',
    modelName,
    generatedAt: Date.now(),
    aiSummaryVi:
      aiPayload.summaryVi && aiPayload.summaryVi.trim().length > 15
        ? aiPayload.summaryVi.trim()
        : baseline.aiSummaryVi,
    newsDrivers:
      Array.isArray(aiPayload.newsDrivers) && aiPayload.newsDrivers.length > 0
        ? aiPayload.newsDrivers.slice(0, 4)
        : baseline.newsDrivers,
    tacticalGuidanceVi:
      aiPayload.tacticalGuidanceVi && aiPayload.tacticalGuidanceVi.trim().length > 10
        ? aiPayload.tacticalGuidanceVi.trim()
        : baseline.tacticalGuidanceVi,
  };
}
