import {
  classifyHeadlineSentiment,
  HeadlineSentimentTier,
  scoreHeadlineText,
} from './newsSentiment';
import { NewsItem } from './types';

export type DigestImpactTag = 'TÍCH CỰC' | 'TIÊU CỰC' | 'TRUNG TÍNH';

export interface NewsDigestBullet {
  rank: number; // 1..5
  newsId: string;
  headlineOriginal: string;
  bulletTitleVi: string;
  takeawayVi: string;
  source: string;
  url: string;
  category: string;
  ageMinutes: number;
  sentimentScore: number; // -1..+1
  sentimentLabel: HeadlineSentimentTier;
  impactTag: DigestImpactTag;
  importanceScore: number; // 0..100
}

export interface AiNewsDigestResult {
  headlineSummaryVi: string;
  dominantTheme: string;
  overallSentimentScore: number; // -1..+1
  bullets: NewsDigestBullet[];
  sourceMode: 'GEMINI_AI_DIGEST' | 'QUANT_DIGEST_BASELINE';
  modelName: string;
  generatedAt: number;
  totalScannedCount: number;
}

function computeImportanceScore(item: NewsItem, absSentiment: number): number {
  const relPts = item.relevance === 'CAO' ? 36 : item.relevance === 'TRUNG BÌNH' ? 22 : 10;
  const recencyPts =
    item.ageMinutes <= 60
      ? 30
      : item.ageMinutes <= 180
      ? 23
      : item.ageMinutes <= 360
      ? 16
      : item.ageMinutes <= 720
      ? 10
      : item.ageMinutes <= 1440
      ? 6
      : 2;
  const sentimentPts = Math.min(26, absSentiment * 28);
  const categoryPts =
    item.category === 'Vĩ mô' || item.category === 'Pháp lý' || item.category === 'Bảo mật' ? 8 : 3;

  return Math.round(Math.max(10, Math.min(99, relPts + recencyPts + sentimentPts + categoryPts)));
}

function mapImpactTag(score: number, fallbackImpact: NewsItem['impact']): DigestImpactTag {
  if (score >= 0.2) return 'TÍCH CỰC';
  if (score <= -0.2) return 'TIÊU CỰC';
  if (fallbackImpact === 'TÍCH CỰC') return 'TÍCH CỰC';
  if (fallbackImpact === 'TIÊU CỰC') return 'TIÊU CỰC';
  return 'TRUNG TÍNH';
}

function buildFallbackTakeawayVi(
  item: NewsItem,
  score: number,
  label: HeadlineSentimentTier
): string {
  const cat = item.category || 'Thị trường';
  const relText = item.relevance === 'CAO' ? 'mức độ ảnh hưởng cao' : 'đáng chú ý';
  if (score >= 0.55) {
    return `Tin ${cat.toLowerCase()} mang sắc thái ${label.toLowerCase()} (${score >= 0 ? '+' : ''}${score.toFixed(2)}) với ${relText}, hỗ trợ tâm lý ưa rủi ro ngắn hạn.`;
  }
  if (score <= -0.55) {
    return `Cảnh báo ${cat.toLowerCase()} ở ngưỡng ${label.toLowerCase()} (${score.toFixed(2)}) với ${relText}; cần siết chặt quản trị rủi ro và theo dõi thanh khoản.`;
  }
  if (score >= 0.2) {
    return `Diễn biến ${cat.toLowerCase()} nghiêng tích cực (${score >= 0 ? '+' : ''}${score.toFixed(2)}), góp phần củng cố lực cầu trên nhóm tài sản dẫn dắt.`;
  }
  if (score <= -0.2) {
    return `Thông tin ${cat.toLowerCase()} tạo áp lực thận trọng (${score.toFixed(2)}), nhà giao dịch nên hạn chế đòn bẩy cao trước biến động tin tức.`;
  }
  return `Sự kiện ${cat.toLowerCase()} mang tính cập nhật thông tin (${score >= 0 ? '+' : ''}${score.toFixed(2)}), chưa tạo lệch pha mạnh lên xu hướng chính.`;
}

/**
 * Selects up to `limit` (default 5) most impactful headlines from the current day,
 * balancing relevance, recency, sentiment extremity, and topic diversity.
 */
export function selectTopImportantNews(
  news: NewsItem[],
  limit = 5
): Array<{ item: NewsItem; score: number; label: HeadlineSentimentTier; importanceScore: number }> {
  if (!news || news.length === 0) return [];

  // Prefer news within the last 24h; fall back to full list if fewer than `limit` exist
  const todayItems = news.filter((n) => n.ageMinutes <= 1440);
  const pool = todayItems.length >= limit ? todayItems : news;

  const scoredPool = pool.map((item) => {
    const lexical = scoreHeadlineText(item.title);
    let score = lexical.score;
    if (lexical.matchedTokens.length === 0) {
      if (item.impact === 'TÍCH CỰC') score = 0.35;
      else if (item.impact === 'TIÊU CỰC') score = -0.35;
    }
    const label = classifyHeadlineSentiment(score);
    const importanceScore = computeImportanceScore(item, Math.abs(score));
    return { item, score, label, importanceScore };
  });

  // Sort by importance descending, breaking ties by newer age
  scoredPool.sort(
    (a, b) => b.importanceScore - a.importanceScore || a.item.ageMinutes - b.item.ageMinutes
  );

  // Greedy selection with mild topic-diversity bonus so one category doesn't crowd out macro/security alerts
  const selected: typeof scoredPool = [];
  const usedIds = new Set<string>();
  const categorySeenCount = new Map<string, number>();

  while (selected.length < Math.min(limit, scoredPool.length)) {
    let bestIdx = -1;
    let bestEffective = -Infinity;

    for (let i = 0; i < scoredPool.length; i++) {
      const candidate = scoredPool[i];
      if (usedIds.has(candidate.item.id)) continue;
      const seenCat = categorySeenCount.get(candidate.item.category) ?? 0;
      const effective = candidate.importanceScore - seenCat * 4;
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    const chosen = scoredPool[bestIdx];
    usedIds.add(chosen.item.id);
    categorySeenCount.set(
      chosen.item.category,
      (categorySeenCount.get(chosen.item.category) ?? 0) + 1
    );
    selected.push(chosen);
  }

  return selected;
}

export function buildDeterministicNewsDigest(news: NewsItem[]): AiNewsDigestResult {
  const top = selectTopImportantNews(news, 5);
  if (top.length === 0) {
    return {
      headlineSummaryVi:
        'Chưa ghi nhận tin tức mới trong ngày từ các nguồn RSS đa sàn; hệ thống sẽ tự động tổng hợp 5 điểm tin trọng tâm ngay khi có luồng dữ liệu.',
      dominantTheme: 'Chờ đồng bộ tin tức',
      overallSentimentScore: 0,
      bullets: [],
      sourceMode: 'QUANT_DIGEST_BASELINE',
      modelName: 'NEXUS News Quant',
      generatedAt: Date.now(),
      totalScannedCount: 0,
    };
  }

  const bullets: NewsDigestBullet[] = top.map((entry, idx) => ({
    rank: idx + 1,
    newsId: entry.item.id,
    headlineOriginal: entry.item.title,
    bulletTitleVi: entry.item.title,
    takeawayVi: buildFallbackTakeawayVi(entry.item, entry.score, entry.label),
    source: entry.item.source,
    url: entry.item.url,
    category: entry.item.category || 'Thị trường',
    ageMinutes: entry.item.ageMinutes,
    sentimentScore: entry.score,
    sentimentLabel: entry.label,
    impactTag: mapImpactTag(entry.score, entry.item.impact),
    importanceScore: entry.importanceScore,
  }));

  const avgScore = Number(
    (bullets.reduce((acc, b) => acc + b.sentimentScore, 0) / bullets.length).toFixed(2)
  );
  const posCount = bullets.filter((b) => b.impactTag === 'TÍCH CỰC').length;
  const negCount = bullets.filter((b) => b.impactTag === 'TIÊU CỰC').length;

  const categoryCounts = new Map<string, number>();
  for (const b of bullets) {
    categoryCounts.set(b.category, (categoryCounts.get(b.category) ?? 0) + 1);
  }
  const dominantTheme =
    [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Thị trường';

  const tonePhrase =
    avgScore >= 0.2
      ? 'nghiêng về lạc quan'
      : avgScore <= -0.2
      ? 'nghiêng về thận trọng / bi quan'
      : 'phân hóa cân bằng';

  const headlineSummaryVi = `Tổng hợp ${bullets.length} tâm điểm quan trọng nhất trong ngày từ ${news.length} bản tin RSS: dòng tin hiện ${tonePhrase} (điểm TB ${avgScore >= 0 ? '+' : ''}${avgScore.toFixed(2)}, ${posCount} tích cực / ${negCount} tiêu cực), nổi bật ở nhóm ${dominantTheme}.`;

  return {
    headlineSummaryVi,
    dominantTheme,
    overallSentimentScore: avgScore,
    bullets,
    sourceMode: 'QUANT_DIGEST_BASELINE',
    modelName: 'NEXUS News Quant',
    generatedAt: Date.now(),
    totalScannedCount: news.length,
  };
}

export interface AiDigestPayloadBullet {
  newsId?: string;
  bulletTitleVi?: string;
  takeawayVi?: string;
  impactTag?: string;
}

export interface AiDigestPayload {
  headlineSummaryVi?: string;
  dominantTheme?: string;
  bullets?: AiDigestPayloadBullet[];
}

export function mergeAiNewsDigest(
  baseline: AiNewsDigestResult,
  allNews: NewsItem[],
  aiPayload: AiDigestPayload,
  modelName = 'gemini-4-hydrogen'
): AiNewsDigestResult {
  const newsById = new Map<string, NewsItem>();
  for (const item of allNews) {
    newsById.set(item.id, item);
  }
  const baselineById = new Map<string, NewsDigestBullet>();
  for (const b of baseline.bullets) {
    baselineById.set(b.newsId, b);
  }

  const mergedBullets: NewsDigestBullet[] = [];
  const usedIds = new Set<string>();

  if (Array.isArray(aiPayload.bullets)) {
    for (const raw of aiPayload.bullets) {
      if (mergedBullets.length >= 5) break;
      const matchedId = raw.newsId && newsById.has(raw.newsId) ? raw.newsId : undefined;
      if (!matchedId || usedIds.has(matchedId)) continue;

      const sourceItem = newsById.get(matchedId)!;
      const baseBullet = baselineById.get(matchedId);
      const lexical = scoreHeadlineText(sourceItem.title);
      let sentimentScore = baseBullet?.sentimentScore ?? lexical.score;

      let normalizedImpact: DigestImpactTag =
        raw.impactTag === 'TÍCH CỰC' || raw.impactTag === 'TIÊU CỰC' || raw.impactTag === 'TRUNG TÍNH'
          ? raw.impactTag
          : mapImpactTag(sentimentScore, sourceItem.impact);

      // Align AI contextual polarity with lexical score so badge and number never contradict
      if (Math.abs(sentimentScore) < 0.15) {
        if (normalizedImpact === 'TÍCH CỰC') sentimentScore = 0.35;
        else if (normalizedImpact === 'TIÊU CỰC') sentimentScore = -0.35;
      } else if (sentimentScore >= 0.35 && normalizedImpact === 'TRUNG TÍNH') {
        normalizedImpact = 'TÍCH CỰC';
      } else if (sentimentScore <= -0.35 && normalizedImpact === 'TRUNG TÍNH') {
        normalizedImpact = 'TIÊU CỰC';
      }

      const sentimentLabel = classifyHeadlineSentiment(sentimentScore);

      const bulletTitleVi =
        raw.bulletTitleVi && raw.bulletTitleVi.trim().length >= 8
          ? raw.bulletTitleVi.trim()
          : sourceItem.title;
      const takeawayVi =
        raw.takeawayVi && raw.takeawayVi.trim().length >= 12
          ? raw.takeawayVi.trim()
          : buildFallbackTakeawayVi(sourceItem, sentimentScore, sentimentLabel);

      usedIds.add(matchedId);
      mergedBullets.push({
        rank: mergedBullets.length + 1,
        newsId: sourceItem.id,
        headlineOriginal: sourceItem.title,
        bulletTitleVi,
        takeawayVi,
        source: sourceItem.source,
        url: sourceItem.url,
        category: sourceItem.category || 'Thị trường',
        ageMinutes: sourceItem.ageMinutes,
        sentimentScore,
        sentimentLabel,
        impactTag: normalizedImpact,
        importanceScore:
          baseBullet?.importanceScore ?? computeImportanceScore(sourceItem, Math.abs(sentimentScore)),
      });
    }
  }

  // Pad up to 5 bullets from baseline if Gemini returned fewer matched IDs
  for (const base of baseline.bullets) {
    if (mergedBullets.length >= 5) break;
    if (usedIds.has(base.newsId)) continue;
    usedIds.add(base.newsId);
    mergedBullets.push({
      ...base,
      rank: mergedBullets.length + 1,
    });
  }

  const finalBullets = mergedBullets.slice(0, 5);
  const overallSentimentScore =
    finalBullets.length > 0
      ? Number(
          (finalBullets.reduce((s, b) => s + b.sentimentScore, 0) / finalBullets.length).toFixed(2)
        )
      : baseline.overallSentimentScore;

  return {
    headlineSummaryVi:
      aiPayload.headlineSummaryVi && aiPayload.headlineSummaryVi.trim().length >= 15
        ? aiPayload.headlineSummaryVi.trim()
        : baseline.headlineSummaryVi,
    dominantTheme:
      aiPayload.dominantTheme && aiPayload.dominantTheme.trim().length >= 2
        ? aiPayload.dominantTheme.trim()
        : baseline.dominantTheme,
    overallSentimentScore,
    bullets: finalBullets,
    sourceMode: 'GEMINI_AI_DIGEST',
    modelName,
    generatedAt: Date.now(),
    totalScannedCount: allNews.length,
  };
}

export function formatDigestAsClipboardText(digest: AiNewsDigestResult): string {
  if (!digest.bullets.length) {
    return 'NEXUS AI News Digest: Chưa có dữ liệu tin tức.';
  }
  const lines = [
    `NEXUS AI NEWS DIGEST (${digest.dominantTheme} · Điểm TB ${digest.overallSentimentScore >= 0 ? '+' : ''}${digest.overallSentimentScore.toFixed(2)})`,
    digest.headlineSummaryVi,
    '',
    ...digest.bullets.map(
      (b) =>
        `${b.rank}. [${b.impactTag} ${b.sentimentScore >= 0 ? '+' : ''}${b.sentimentScore.toFixed(2)}] ${b.bulletTitleVi}\n   → ${b.takeawayVi} (${b.source}, ${b.ageMinutes} phút trước)`
    ),
  ];
  return lines.join('\n');
}
