import { ThinkingLevel, Type } from '@google/genai';
import {
  AiDigestPayload,
  AiNewsDigestResult,
  buildDeterministicNewsDigest,
  mergeAiNewsDigest,
} from '../src/engine/newsDigest';
import { NewsItem } from '../src/engine/types';
import {
  formatGeminiErrorVi,
  generateContentWithRetryFallback,
  getGeminiClient,
} from './geminiHelper';
import { fetchCryptoNews } from './marketService';

interface CachedNewsDigest {
  data: AiNewsDigestResult;
  expiresAt: number;
}

let digestCache: CachedNewsDigest | null = null;

export async function generateAiNewsDigest(
  forceRefresh = false
): Promise<{ digest: AiNewsDigestResult; news: NewsItem[] }> {
  const now = Date.now();
  let news: NewsItem[] = [];

  try {
    news = await fetchCryptoNews();
  } catch {
    news = [];
  }

  if (!forceRefresh && digestCache && digestCache.expiresAt > now) {
    return { digest: digestCache.data, news };
  }

  const baseline = buildDeterministicNewsDigest(news);
  if (news.length === 0) {
    return { digest: baseline, news };
  }

  const ai = getGeminiClient();
  if (!ai) {
    digestCache = { data: baseline, expiresAt: now + 90_000 };
    return { digest: baseline, news };
  }

  const candidates = news.slice(0, 14).map((n) => ({
    newsId: n.id,
    title: n.title,
    source: n.source,
    category: n.category,
    relevance: n.relevance,
    ageMinutes: n.ageMinutes,
    impact: n.impact,
  }));

  const prompt = [
    'Bạn là Chuyên gia Tổng hợp Tin tức Tài chính & Crypto (AI News Digest Editor) của NEXUS CRYPTO AI.',
    'Từ danh sách tin tức RSS thực tế bên dưới, hãy chọn ra ĐÚNG 5 tin tức quan trọng nhất trong ngày và tóm tắt thành 5 bullet points sắc bén bằng tiếng Việt để trader nắm bắt nhanh.',
    `Danh sách tin tức ứng viên (${candidates.length} tin): ${JSON.stringify(candidates)}`,
    'Quy tắc bắt buộc:',
    '- Mỗi bullet phải gắn chính xác "newsId" từ danh sách ứng viên ở trên (không bịa newsId hoặc tin không có trong danh sách).',
    '- "bulletTitleVi": dịch/cô đọng tiêu đề thành 1 câu ngắn súc tích, rõ trọng tâm tiếng Việt (8-18 từ).',
    '- "takeawayVi": tóm tắt 1-2 câu ngắn giải thích tác động thị trường / dòng vốn / rủi ro (20-38 từ).',
    '- "impactTag": chỉ chọn 1 trong 3 giá trị "TÍCH CỰC", "TIÊU CỰC", "TRUNG TÍNH".',
    '- "headlineSummaryVi": 1-2 câu tóm lược bức tranh tin tức tổng thể trong ngày.',
    '- "dominantTheme": cụm từ ngắn (2-5 từ) nêu chủ đề nổi bật nhất (ví dụ: "Dòng vốn ETF & Vĩ mô", "Pháp lý & Bảo mật").',
  ].join('\n');

  try {
    const { response, modelUsed } = await generateContentWithRetryFallback(ai, {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        systemInstruction:
          'Bạn là Biên tập viên Tình báo Thị trường Crypto chuẩn định chế. Luôn xuất JSON chuẩn tiếng Việt, chính xác tuyệt đối theo newsId được cung cấp.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headlineSummaryVi: {
              type: Type.STRING,
              description: '1-2 câu tóm lược bức tranh tin tức nổi bật trong ngày bằng tiếng Việt.',
            },
            dominantTheme: {
              type: Type.STRING,
              description: 'Chủ đề chi phối dòng tin trong ngày (2-5 từ).',
            },
            bullets: {
              type: Type.ARRAY,
              description: 'Đúng 5 điểm tin quan trọng nhất trong ngày.',
              items: {
                type: Type.OBJECT,
                properties: {
                  newsId: { type: Type.STRING },
                  bulletTitleVi: { type: Type.STRING },
                  takeawayVi: { type: Type.STRING },
                  impactTag: {
                    type: Type.STRING,
                    enum: ['TÍCH CỰC', 'TIÊU CỰC', 'TRUNG TÍNH'],
                  },
                },
                required: ['newsId', 'bulletTitleVi', 'takeawayVi', 'impactTag'],
              },
            },
          },
          required: ['headlineSummaryVi', 'dominantTheme', 'bullets'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '').trim()) as AiDigestPayload;
    const merged = mergeAiNewsDigest(baseline, news, parsed, modelUsed);
    digestCache = { data: merged, expiresAt: now + 120_000 };
    return { digest: merged, news };
  } catch (err) {
    const reasonVi = formatGeminiErrorVi(err);
    console.warn(`[NewsDigestService] Fallback to deterministic digest: ${reasonVi}`);
    const fallback: AiNewsDigestResult = {
      ...baseline,
      headlineSummaryVi: `${reasonVi} — ${baseline.headlineSummaryVi}`,
    };
    digestCache = { data: fallback, expiresAt: now + 30_000 };
    return { digest: fallback, news };
  }
}
