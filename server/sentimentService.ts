import { Type } from '@google/genai';
import {
  buildQuantMarketSentimentBaseline,
  mergeAiMarketSentiment,
} from '../src/engine/marketSentiment';
import { MarketSentimentAnalysis } from '../src/engine/types';
import {
  formatGeminiErrorVi,
  generateContentWithRetryFallback,
  getGeminiClient,
} from './geminiHelper';
import { buildScannerAndOverview, fetchCryptoNews } from './marketService';

interface CachedSentiment {
  data: MarketSentimentAnalysis;
  expiresAt: number;
}

let sentimentCache: CachedSentiment | null = null;

export async function generateAiMarketSentiment(
  forceRefresh = false
): Promise<MarketSentimentAnalysis> {
  const now = Date.now();
  if (!forceRefresh && sentimentCache && sentimentCache.expiresAt > now) {
    return sentimentCache.data;
  }

  let overview: Awaited<ReturnType<typeof buildScannerAndOverview>>;
  let news: Awaited<ReturnType<typeof fetchCryptoNews>>;

  try {
    [overview, news] = await Promise.all([
      buildScannerAndOverview(),
      fetchCryptoNews().catch(() => []),
    ]);
  } catch (err) {
    if (sentimentCache) return sentimentCache.data;
    throw err;
  }

  const baseline = buildQuantMarketSentimentBaseline({
    global: overview.global,
    btcTicker: overview.btcTicker,
    ethTicker: overview.ethTicker,
    advancingPct: overview.advancingPct,
    scannerRows: overview.scannerRows,
    news,
  });

  const ai = getGeminiClient();
  if (!ai) {
    sentimentCache = { data: baseline, expiresAt: now + 90_000 };
    return baseline;
  }

  const topNews = news.slice(0, 8).map((n) => ({
    title: n.title,
    source: n.source,
    impact: n.impact,
    category: n.category,
    ageMin: n.ageMinutes,
  }));

  const prompt = [
    `Bạn là AI Sentiment & Macro Strategist Agent (AG-07 & AG-08) của hệ thống NEXUS CRYPTO AI.`,
    `Hãy tổng hợp phân tích tâm lý thị trường Crypto (Fear & Greed Index & News Sentiment) từ các số liệu thực tế sau:`,
    `- Chỉ số Fear & Greed Index gốc: ${baseline.officialFearGreedValue ?? 'N/A'}/100 (${baseline.officialFearGreedLabel})`,
    `- Điểm Tâm lý Tổng hợp định lượng (baseline): ${baseline.compositeScore}/100 (${baseline.tierLabel})`,
    `- Vốn hóa toàn thị trường: $${Math.round(overview.global.totalMarketCapUsd / 1e9)}B (${overview.global.marketCapChange24hPct.toFixed(2)}% 24h) | BTC.D: ${overview.global.btcDominance}% | Altcoin Season Score: ${overview.global.altcoinSeasonScore !== null ? `${overview.global.altcoinSeasonScore}/100` : 'N/A'}`,
    `- Độ rộng thị trường: ${overview.advancingPct}% mã tăng giá | BTC 24h: ${overview.btcTicker ? `${overview.btcTicker.priceChange24hPct.toFixed(2)}% (Funding ${(overview.btcTicker.fundingRate ?? 0) * 100}%)` : 'N/A'}`,
    `- Thống kê Tin tức RSS: ${baseline.positiveNewsCount} Tích cực, ${baseline.negativeNewsCount} Tiêu cực, ${baseline.neutralNewsCount} Chưa rõ (Điểm tin tức: ${baseline.newsSentimentScore}/100)`,
    `- 8 Tiêu đề tin tức mới nhất: ${JSON.stringify(topNews)}`,
    `Yêu cầu JSON chuẩn: aiCompositeScore (0-100), summaryVi (2-3 câu tổng hợp súc tích tiếng Việt giải thích vì sao Fear & Greed + Tin tức đang ở vùng này), newsDrivers (3 gạch đầu dòng tóm tắt các luồng tin tức/sự kiện chi phối tâm lý hiện tại), tacticalGuidanceVi (1-2 câu khuyến nghị kỷ luật quản trị rủi ro theo tâm lý hiện tại).`,
  ].join('\n');

  try {
    const { response, modelUsed } = await generateContentWithRetryFallback(ai, {
      contents: prompt,
      config: {
        systemInstruction:
          'Bạn là Chuyên gia Phân tích Tâm lý Thị trường Crypto chuẩn định chế. Chỉ xuất JSON chuẩn theo schema tiếng Việt, không bịa số liệu.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiCompositeScore: {
              type: Type.NUMBER,
              description: 'Điểm tâm lý tổng hợp từ 0 (Sợ hãi cực độ) đến 100 (Tham lam cực độ).',
            },
            summaryVi: {
              type: Type.STRING,
              description: 'Nhận định tổng hợp 2-3 câu bằng tiếng Việt.',
            },
            newsDrivers: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 luồng thông tin/tin tức chính tác động tới tâm lý thị trường.',
            },
            tacticalGuidanceVi: {
              type: Type.STRING,
              description: 'Khuyến nghị chiến thuật quản trị rủi ro ngắn gọn.',
            },
          },
          required: ['aiCompositeScore', 'summaryVi', 'newsDrivers', 'tacticalGuidanceVi'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '').trim()) as {
      aiCompositeScore?: number;
      summaryVi?: string;
      newsDrivers?: string[];
      tacticalGuidanceVi?: string;
    };

    const merged = mergeAiMarketSentiment(baseline, parsed, modelUsed);
    sentimentCache = { data: merged, expiresAt: now + 120_000 };
    return merged;
  } catch (err) {
    const reasonVi = formatGeminiErrorVi(err);
    console.warn(`[SentimentService] Fallback to quant sentiment baseline: ${reasonVi}`);

    const fallback: MarketSentimentAnalysis = {
      ...baseline,
      aiSummaryVi: `${reasonVi} — ${baseline.aiSummaryVi}`,
    };
    sentimentCache = { data: fallback, expiresAt: now + 30_000 };
    return fallback;
  }
}
