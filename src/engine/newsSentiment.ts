import { NewsItem } from './types';

export type HeadlineSentimentTier =
  | 'Cực kỳ bi quan'
  | 'Bi quan'
  | 'Trung tính'
  | 'Lạc quan'
  | 'Cực kỳ lạc quan';

export interface MatchedLexiconToken {
  term: string;
  polarity: 'positive' | 'negative';
  weight: number;
  negated?: boolean;
}

export interface HeadlineScoreBreakdown {
  score: number; // Strictly bounded [-1, +1]
  label: HeadlineSentimentTier;
  confidence: number; // 0..100 lexical signal strength
  matchedTokens: MatchedLexiconToken[];
}

export interface HeadlineScoreResult extends HeadlineScoreBreakdown {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  ageMinutes: number;
  category: string;
  relevance: NewsItem['relevance'];
  weight: number;
  shortLabel: string;
}

export interface SentimentTierBucket {
  tier: HeadlineSentimentTier;
  count: number;
  pct: number;
  rangeLabel: string;
  tone: 'very_bearish' | 'bearish' | 'neutral' | 'bullish' | 'very_bullish';
}

export interface CategorySentimentStat {
  category: string;
  count: number;
  avgScore: number;
  label: HeadlineSentimentTier;
}

export interface NewsSentimentChartPoint {
  index: number;
  id: string;
  shortLabel: string;
  fullTitle: string;
  source: string;
  ageMinutes: number;
  score: number;
  label: HeadlineSentimentTier;
  category: string;
}

export interface NewsSentimentSummary {
  weightedScore: number; // [-1, +1]
  meanScore: number; // [-1, +1]
  overallLabel: HeadlineSentimentTier;
  totalCount: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  bullBearRatio: number | null;
  strongestPositive: HeadlineScoreResult | null;
  strongestNegative: HeadlineScoreResult | null;
  distribution: SentimentTierBucket[];
  categoryBreakdown: CategorySentimentStat[];
  items: HeadlineScoreResult[];
  chartSeries: NewsSentimentChartPoint[];
  generatedAt: number;
}

interface PhraseRule {
  phrase: string;
  weight: number; // positive > 0, negative < 0
}

const PHRASE_RULES: PhraseRule[] = [
  // Strong Bullish Multi-Word Signals
  { phrase: 'all-time high', weight: 0.95 },
  { phrase: 'all time high', weight: 0.95 },
  { phrase: 'spot etf approval', weight: 0.95 },
  { phrase: 'etf approved', weight: 0.9 },
  { phrase: 'etf approval', weight: 0.88 },
  { phrase: 'institutional inflow', weight: 0.85 },
  { phrase: 'etf inflow', weight: 0.8 },
  { phrase: 'net inflow', weight: 0.72 },
  { phrase: 'rate cut', weight: 0.75 },
  { phrase: 'short squeeze', weight: 0.7 },
  { phrase: 'golden cross', weight: 0.68 },
  { phrase: 'strategic reserve', weight: 0.75 },
  { phrase: 'bull run', weight: 0.82 },
  { phrase: 'bull market', weight: 0.78 },
  { phrase: 'new high', weight: 0.7 },
  { phrase: 'record high', weight: 0.88 },
  { phrase: '10x annual growth', weight: 0.82 },
  { phrase: 'tăng mạnh', weight: 0.75 },
  { phrase: 'lạc quan cực độ', weight: 0.95 },
  { phrase: 'lập đỉnh', weight: 0.85 },
  { phrase: 'dòng vốn vào', weight: 0.72 },

  // Strong Bearish Multi-Word Signals
  { phrase: 'exchange hack', weight: -0.95 },
  { phrase: 'security breach', weight: -0.9 },
  { phrase: 'rug pull', weight: -0.95 },
  { phrase: 'bank run', weight: -0.9 },
  { phrase: 'worst month', weight: -0.88 },
  { phrase: 'flash crash', weight: -0.9 },
  { phrase: 'massive liquidation', weight: -0.88 },
  { phrase: 'long squeeze', weight: -0.75 },
  { phrase: 'sec lawsuit', weight: -0.85 },
  { phrase: 'sec sues', weight: -0.82 },
  { phrase: 'criminal charges', weight: -0.9 },
  { phrase: 'rate hike', weight: -0.72 },
  { phrase: 'etf outflow', weight: -0.78 },
  { phrase: 'net outflow', weight: -0.68 },
  { phrase: 'death cross', weight: -0.7 },
  { phrase: 'bear market', weight: -0.78 },
  { phrase: 'sell-off', weight: -0.75 },
  { phrase: 'sell off', weight: -0.75 },
  { phrase: 'market crash', weight: -0.92 },
  { phrase: 'price crashes', weight: -0.9 },
  { phrase: 'regulatory crackdown', weight: -0.8 },
  { phrase: 'bán tháo', weight: -0.82 },
  { phrase: 'sụp đổ', weight: -0.9 },
  { phrase: 'bi quan cực độ', weight: -0.95 },
  { phrase: 'lao dốc', weight: -0.82 },
];

const UNIGRAM_LEXICON: Record<string, number> = {
  // Positive English
  surge: 0.78,
  surges: 0.78,
  surged: 0.78,
  soar: 0.82,
  soars: 0.82,
  soaring: 0.82,
  rally: 0.74,
  rallies: 0.74,
  rallying: 0.74,
  breakout: 0.72,
  bull: 0.65,
  bullish: 0.76,
  inflow: 0.68,
  inflows: 0.68,
  approve: 0.72,
  approved: 0.76,
  approval: 0.74,
  adoption: 0.68,
  adopt: 0.62,
  adopted: 0.64,
  accumulate: 0.62,
  accumulation: 0.65,
  accumulates: 0.62,
  partnership: 0.58,
  upgrade: 0.55,
  upgraded: 0.55,
  milestone: 0.58,
  record: 0.55,
  growth: 0.56,
  gain: 0.52,
  gains: 0.54,
  rebound: 0.6,
  rebounds: 0.6,
  recovery: 0.62,
  recovers: 0.62,
  optimism: 0.7,
  optimistic: 0.7,
  euphoria: 0.84,
  boost: 0.58,
  boosts: 0.58,
  breakthrough: 0.7,
  safe: 0.45,
  outperform: 0.64,
  outperforms: 0.64,
  etf: 0.42,
  institutional: 0.46,
  treasury: 0.36,
  tokenized: 0.42,
  win: 0.6,
  wins: 0.6,
  victory: 0.72,
  launch: 0.38,
  launches: 0.38,
  expand: 0.45,
  expands: 0.45,
  expansion: 0.5,

  // Positive Vietnamese
  tăng: 0.5,
  bứt: 0.55,
  tích: 0.35,
  lạc: 0.45,
  bùng: 0.68,
  phê: 0.48,
  vượt: 0.56,
  hồi: 0.5,
  thuận: 0.46,

  // Negative English
  crash: -0.88,
  crashes: -0.88,
  crashed: -0.88,
  plunge: -0.85,
  plunges: -0.85,
  plunged: -0.85,
  collapse: -0.9,
  collapses: -0.9,
  collapsed: -0.9,
  hack: -0.88,
  hacked: -0.88,
  exploit: -0.85,
  exploited: -0.85,
  bankrupt: -0.92,
  bankruptcy: -0.92,
  insolvent: -0.9,
  insolvency: -0.9,
  fraud: -0.88,
  scam: -0.86,
  ponzi: -0.9,
  lawsuit: -0.76,
  sue: -0.72,
  sued: -0.74,
  ban: -0.78,
  banned: -0.78,
  crackdown: -0.76,
  liquidation: -0.78,
  liquidations: -0.82,
  liquidated: -0.78,
  outflow: -0.68,
  outflows: -0.68,
  dump: -0.75,
  dumps: -0.75,
  dumped: -0.75,
  panic: -0.84,
  fear: -0.66,
  bear: -0.64,
  bearish: -0.76,
  slump: -0.72,
  slumps: -0.72,
  drop: -0.6,
  drops: -0.6,
  dropped: -0.6,
  decline: -0.58,
  declines: -0.58,
  loss: -0.62,
  losses: -0.64,
  warning: -0.54,
  warn: -0.5,
  warns: -0.52,
  risk: -0.36,
  risks: -0.36,
  volatile: -0.32,
  volatility: -0.25,
  recession: -0.72,
  inflation: -0.45,
  sanction: -0.7,
  sanctions: -0.7,
  fine: -0.55,
  penalty: -0.6,
  breach: -0.8,
  stolen: -0.85,
  drained: -0.84,
  freeze: -0.64,
  halted: -0.62,
  suspend: -0.6,
  suspended: -0.62,
  tumble: -0.74,
  tumbles: -0.74,
  bleed: -0.68,
  bleeds: -0.68,
  worst: -0.74,
  selloff: -0.75,
  crisis: -0.8,
  threat: -0.56,
  sec: -0.28,

  // Negative Vietnamese
  giảm: -0.52,
  rủi: -0.42,
  hoảng: -0.78,
  kiện: -0.72,
  cấm: -0.76,
  phạt: -0.62,
  thanh: -0.28,
  thủng: -0.66,
  thất: -0.58,
  bi: -0.35,
  lỗ: -0.62,
};

const NEGATION_WORDS = new Set([
  'not',
  'no',
  'never',
  'neither',
  'nor',
  'without',
  'avoids',
  'avoid',
  'avoided',
  'fails',
  'fail',
  'failed',
  'rejects',
  'reject',
  'rejected',
  'denies',
  'deny',
  'disproves',
  'dismisses',
  'halts',
  'không',
  'chưa',
  'tránh',
  'ngăn',
]);

const INTENSIFIER_WORDS = new Set([
  'massive',
  'extreme',
  'extremely',
  'sharp',
  'sharply',
  'major',
  'historic',
  'huge',
  'significant',
  'significantly',
  'dramatic',
  'dramatically',
  'severe',
  'severely',
  '10x',
  'cực',
  'mạnh',
  'nghiêm',
  'kỷ',
]);

const DAMPENER_WORDS = new Set([
  'slight',
  'slightly',
  'mild',
  'mildly',
  'modest',
  'modestly',
  'minor',
  'small',
  'nhẹ',
]);

export function clampPolarityScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  const clamped = Math.max(-1, Math.min(1, score));
  return Number(clamped.toFixed(2));
}

export function classifyHeadlineSentiment(score: number): HeadlineSentimentTier {
  const s = clampPolarityScore(score);
  if (s <= -0.6) return 'Cực kỳ bi quan';
  if (s <= -0.2) return 'Bi quan';
  if (s < 0.2) return 'Trung tính';
  if (s < 0.6) return 'Lạc quan';
  return 'Cực kỳ lạc quan';
}

export function scoreHeadlineText(title: string): HeadlineScoreBreakdown {
  const cleaned = title.trim();
  if (!cleaned) {
    return {
      score: 0,
      label: 'Trung tính',
      confidence: 0,
      matchedTokens: [],
    };
  }

  let workingLower = cleaned.toLowerCase();
  const matchedTokens: MatchedLexiconToken[] = [];
  let totalSignal = 0;

  // 1. Multi-word phrase matching (highest contextual precision)
  for (const rule of PHRASE_RULES) {
    const idx = workingLower.indexOf(rule.phrase);
    if (idx !== -1) {
      // Check immediate preceding word for negation (e.g. "no rate cut", "avoids market crash")
      const prefix = workingLower.slice(Math.max(0, idx - 24), idx).trim().split(/\s+/);
      const prevWord = prefix[prefix.length - 1] || '';
      const isNegated = NEGATION_WORDS.has(prevWord);
      const effectiveWeight = isNegated ? -rule.weight * 0.7 : rule.weight;

      totalSignal += effectiveWeight;
      matchedTokens.push({
        term: rule.phrase,
        polarity: effectiveWeight >= 0 ? 'positive' : 'negative',
        weight: Number(effectiveWeight.toFixed(2)),
        negated: isNegated || undefined,
      });

      // Mask matched phrase so constituent words are not double-counted
      workingLower = workingLower.replace(rule.phrase, ' '.repeat(rule.phrase.length));
    }
  }

  // 2. Tokenize remaining text for unigram scoring with negation & intensifier window
  const tokens = workingLower
    .replace(/[^\p{L}\p{N}%+-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const baseWeight = UNIGRAM_LEXICON[token];
    if (baseWeight === undefined) continue;

    // Look back up to 2 tokens for negation / intensifier / dampener
    const w1 = i >= 1 ? tokens[i - 1] : '';
    const w2 = i >= 2 ? tokens[i - 2] : '';
    const isNegated = NEGATION_WORDS.has(w1) || NEGATION_WORDS.has(w2);
    const isIntensified = INTENSIFIER_WORDS.has(w1) || INTENSIFIER_WORDS.has(w2);
    const isDampened = DAMPENER_WORDS.has(w1) || DAMPENER_WORDS.has(w2);

    let weight = baseWeight;
    if (isIntensified) weight *= 1.3;
    if (isDampened) weight *= 0.65;
    if (isNegated) weight *= -0.75;

    totalSignal += weight;
    matchedTokens.push({
      term: token,
      polarity: weight >= 0 ? 'positive' : 'negative',
      weight: Number(weight.toFixed(2)),
      negated: isNegated || undefined,
    });
  }

  // 3. Quantitative percentage cues inside headline (e.g., "+12%", "-25%")
  const pctMatches = cleaned.match(/([+-]?\d+(?:\.\d+)?)\s*%/g);
  if (pctMatches) {
    for (const rawPct of pctMatches) {
      const val = parseFloat(rawPct.replace('%', ''));
      if (!Number.isFinite(val) || Math.abs(val) < 3) continue;
      const lower = cleaned.toLowerCase();
      // Only interpret unsigned percentages when clear directional verb exists
      if (rawPct.startsWith('+')) {
        const w = Math.min(0.65, val / 30);
        totalSignal += w;
        matchedTokens.push({ term: rawPct, polarity: 'positive', weight: Number(w.toFixed(2)) });
      } else if (rawPct.startsWith('-')) {
        const w = -Math.min(0.65, Math.abs(val) / 30);
        totalSignal += w;
        matchedTokens.push({ term: rawPct, polarity: 'negative', weight: Number(w.toFixed(2)) });
      } else if (/(crash|drop|plunge|down|loss|slump|giảm)/i.test(lower)) {
        const w = -Math.min(0.65, val / 30);
        totalSignal += w;
        matchedTokens.push({ term: `-${rawPct}`, polarity: 'negative', weight: Number(w.toFixed(2)) });
      } else if (/(surge|rally|gain|soar|up|jump|tăng)/i.test(lower)) {
        const w = Math.min(0.65, val / 30);
        totalSignal += w;
        matchedTokens.push({ term: `+${rawPct}`, polarity: 'positive', weight: Number(w.toFixed(2)) });
      }
    }
  }

  if (matchedTokens.length === 0) {
    return {
      score: 0,
      label: 'Trung tính',
      confidence: 18,
      matchedTokens: [],
    };
  }

  const normalized = totalSignal / Math.max(1.05, Math.sqrt(matchedTokens.length + 0.35));
  const boundedScore = clampPolarityScore(Math.tanh(normalized * 0.92));
  const label = classifyHeadlineSentiment(boundedScore);
  const confidence = Math.round(
    Math.min(98, 35 + matchedTokens.length * 14 + Math.abs(boundedScore) * 32)
  );

  // Deduplicate identical display terms keeping strongest magnitude
  const deduped = new Map<string, MatchedLexiconToken>();
  for (const tok of matchedTokens) {
    const existing = deduped.get(tok.term);
    if (!existing || Math.abs(tok.weight) > Math.abs(existing.weight)) {
      deduped.set(tok.term, tok);
    }
  }

  return {
    score: boundedScore,
    label,
    confidence,
    matchedTokens: [...deduped.values()].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)),
  };
}

function buildShortHeadlineLabel(title: string, idx: number): string {
  const words = title
    .replace(/[^a-zA-Z0-9\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return `#${idx + 1}`;
  const clip = words.slice(0, 2).join(' ');
  return clip.length > 14 ? `${clip.slice(0, 13)}…` : clip;
}

export function analyzeNewsHeadlinesSentiment(news: NewsItem[]): NewsSentimentSummary {
  if (!news || news.length === 0) {
    return {
      weightedScore: 0,
      meanScore: 0,
      overallLabel: 'Trung tính',
      totalCount: 0,
      bullishCount: 0,
      bearishCount: 0,
      neutralCount: 0,
      bullBearRatio: null,
      strongestPositive: null,
      strongestNegative: null,
      distribution: [
        { tier: 'Cực kỳ lạc quan', count: 0, pct: 0, rangeLabel: '+0.60 .. +1.00', tone: 'very_bullish' },
        { tier: 'Lạc quan', count: 0, pct: 0, rangeLabel: '+0.20 .. +0.59', tone: 'bullish' },
        { tier: 'Trung tính', count: 0, pct: 0, rangeLabel: '-0.19 .. +0.19', tone: 'neutral' },
        { tier: 'Bi quan', count: 0, pct: 0, rangeLabel: '-0.59 .. -0.20', tone: 'bearish' },
        { tier: 'Cực kỳ bi quan', count: 0, pct: 0, rangeLabel: '-1.00 .. -0.60', tone: 'very_bearish' },
      ],
      categoryBreakdown: [],
      items: [],
      chartSeries: [],
      generatedAt: Date.now(),
    };
  }

  const scored: HeadlineScoreResult[] = news.map((item, idx) => {
    const lexical = scoreHeadlineText(item.title);
    // Blend tiny prior if RSS parser already tagged a directional keyword not captured in unigrams
    let score = lexical.score;
    if (lexical.matchedTokens.length === 0) {
      if (item.impact === 'TÍCH CỰC') score = 0.35;
      else if (item.impact === 'TIÊU CỰC') score = -0.35;
    }
    const label = classifyHeadlineSentiment(score);

    const relWeight = item.relevance === 'CAO' ? 1.45 : item.relevance === 'TRUNG BÌNH' ? 1.0 : 0.7;
    const recencyWeight =
      item.ageMinutes <= 60 ? 1.35 : item.ageMinutes <= 240 ? 1.1 : item.ageMinutes <= 720 ? 0.85 : 0.65;
    const weight = Number((relWeight * recencyWeight).toFixed(2));

    return {
      id: item.id,
      title: item.title,
      source: item.source,
      url: item.url,
      publishedAt: item.publishedAt,
      ageMinutes: item.ageMinutes,
      category: item.category || 'Thị trường',
      relevance: item.relevance,
      score,
      label,
      confidence: lexical.confidence,
      weight,
      matchedTokens: lexical.matchedTokens,
      shortLabel: buildShortHeadlineLabel(item.title, idx),
    };
  });

  let weightedSum = 0;
  let totalWeight = 0;
  let simpleSum = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;

  const tierCounts: Record<HeadlineSentimentTier, number> = {
    'Cực kỳ lạc quan': 0,
    'Lạc quan': 0,
    'Trung tính': 0,
    'Bi quan': 0,
    'Cực kỳ bi quan': 0,
  };

  const categoryMap = new Map<string, { sum: number; count: number }>();

  for (const s of scored) {
    weightedSum += s.score * s.weight;
    totalWeight += s.weight;
    simpleSum += s.score;

    tierCounts[s.label] += 1;

    if (s.score >= 0.2) bullishCount += 1;
    else if (s.score <= -0.2) bearishCount += 1;
    else neutralCount += 1;

    const catEntry = categoryMap.get(s.category) ?? { sum: 0, count: 0 };
    catEntry.sum += s.score;
    catEntry.count += 1;
    categoryMap.set(s.category, catEntry);
  }

  const weightedScore = clampPolarityScore(totalWeight > 0 ? weightedSum / totalWeight : 0);
  const meanScore = clampPolarityScore(scored.length > 0 ? simpleSum / scored.length : 0);
  const overallLabel = classifyHeadlineSentiment(weightedScore);

  const bullBearRatio =
    bearishCount > 0 ? Number((bullishCount / bearishCount).toFixed(2)) : bullishCount > 0 ? bullishCount : null;

  const sortedByScoreDesc = [...scored].sort((a, b) => b.score - a.score);
  const strongestPositive = sortedByScoreDesc[0] && sortedByScoreDesc[0].score > 0 ? sortedByScoreDesc[0] : null;
  const strongestNegative =
    sortedByScoreDesc[sortedByScoreDesc.length - 1] &&
    sortedByScoreDesc[sortedByScoreDesc.length - 1].score < 0
      ? sortedByScoreDesc[sortedByScoreDesc.length - 1]
      : null;

  const total = scored.length;
  const pctOf = (count: number) => (total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0);

  const distribution: SentimentTierBucket[] = [
    {
      tier: 'Cực kỳ lạc quan',
      count: tierCounts['Cực kỳ lạc quan'],
      pct: pctOf(tierCounts['Cực kỳ lạc quan']),
      rangeLabel: '+0.60 .. +1.00',
      tone: 'very_bullish',
    },
    {
      tier: 'Lạc quan',
      count: tierCounts['Lạc quan'],
      pct: pctOf(tierCounts['Lạc quan']),
      rangeLabel: '+0.20 .. +0.59',
      tone: 'bullish',
    },
    {
      tier: 'Trung tính',
      count: tierCounts['Trung tính'],
      pct: pctOf(tierCounts['Trung tính']),
      rangeLabel: '-0.19 .. +0.19',
      tone: 'neutral',
    },
    {
      tier: 'Bi quan',
      count: tierCounts['Bi quan'],
      pct: pctOf(tierCounts['Bi quan']),
      rangeLabel: '-0.59 .. -0.20',
      tone: 'bearish',
    },
    {
      tier: 'Cực kỳ bi quan',
      count: tierCounts['Cực kỳ bi quan'],
      pct: pctOf(tierCounts['Cực kỳ bi quan']),
      rangeLabel: '-1.00 .. -0.60',
      tone: 'very_bearish',
    },
  ];

  const categoryBreakdown: CategorySentimentStat[] = [...categoryMap.entries()]
    .map(([category, stats]) => {
      const avgScore = clampPolarityScore(stats.sum / stats.count);
      return {
        category,
        count: stats.count,
        avgScore,
        label: classifyHeadlineSentiment(avgScore),
      };
    })
    .sort((a, b) => b.count - a.count || Math.abs(b.avgScore) - Math.abs(a.avgScore));

  // Chronological order (oldest -> newest on X-axis) for latest up to 14 headlines
  const chartSeries: NewsSentimentChartPoint[] = [...scored]
    .slice(0, 14)
    .sort((a, b) => b.ageMinutes - a.ageMinutes)
    .map((item, idx) => ({
      index: idx + 1,
      id: item.id,
      shortLabel: `#${idx + 1}`,
      fullTitle: item.title,
      source: item.source,
      ageMinutes: item.ageMinutes,
      score: item.score,
      label: item.label,
      category: item.category,
    }));

  return {
    weightedScore,
    meanScore,
    overallLabel,
    totalCount: scored.length,
    bullishCount,
    bearishCount,
    neutralCount,
    bullBearRatio,
    strongestPositive,
    strongestNegative,
    distribution,
    categoryBreakdown,
    items: scored,
    chartSeries,
    generatedAt: Date.now(),
  };
}
