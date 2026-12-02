import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  FlaskConical,
  Minus,
  Newspaper,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  analyzeNewsHeadlinesSentiment,
  HeadlineScoreResult,
  HeadlineSentimentTier,
  NewsSentimentChartPoint,
  scoreHeadlineText,
} from '../engine/newsSentiment';
import { NewsItem } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';

interface NewsSentimentDashboardPanelProps {
  news: NewsItem[];
  onNewsUpdated?: (items: NewsItem[]) => void;
}

type TierFilter = 'ALL' | 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';

function formatSignedScore(score: number): string {
  const fixed = Math.abs(score) < 0.005 ? '0.00' : score.toFixed(2);
  if (score > 0.005) return `+${fixed}`;
  return fixed;
}

function getScoreHexColor(score: number): string {
  if (score >= 0.6) return '#10B981';
  if (score >= 0.2) return '#34D399';
  if (score > -0.2) return '#D6D3D1';
  if (score > -0.6) return '#FB923C';
  return '#F43F5E';
}

function getScoreTextClass(score: number): string {
  if (score >= 0.6) return 'text-emerald-400';
  if (score >= 0.2) return 'text-emerald-300';
  if (score > -0.2) return 'text-amber-200';
  if (score > -0.6) return 'text-orange-400';
  return 'text-rose-400';
}

function getTierBarFillClass(tone: 'very_bullish' | 'bullish' | 'neutral' | 'bearish' | 'very_bearish'): string {
  switch (tone) {
    case 'very_bullish':
      return 'bg-emerald-500';
    case 'bullish':
      return 'bg-emerald-400';
    case 'neutral':
      return 'bg-stone-400';
    case 'bearish':
      return 'bg-orange-400';
    case 'very_bearish':
      return 'bg-rose-500';
  }
}

interface CustomBarTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: NewsSentimentChartPoint }>;
}

const DivergingSentimentTooltip: React.FC<CustomBarTooltipProps> = ({ active, payload }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="max-w-[290px] rounded-xl border border-stone-700 bg-[#12100E]/95 p-3 shadow-2xl backdrop-blur-sm text-xs space-y-1.5">
      <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-1.5">
        <span className="font-mono text-[11px] text-stone-400">
          {pt.source} · {td(pt.category)}
        </span>
        <span className={`font-mono tabular-nums font-bold ${getScoreTextClass(pt.score)}`}>
          {formatSignedScore(pt.score)}
        </span>
      </div>
      <p className="text-stone-100 font-medium leading-snug line-clamp-3">{pt.fullTitle}</p>
      <div className="flex items-center justify-between text-[11px] text-stone-400 pt-0.5">
        <span className={getScoreTextClass(pt.score)}>{td(pt.label)}</span>
        <span className="font-mono tabular-nums">
          {pt.ageMinutes} {t('phút trước', 'm ago')}
        </span>
      </div>
    </div>
  );
};

const SAMPLE_TEST_HEADLINES = [
  'Bitcoin surges to all-time high after SEC spot ETF approval and massive inflows',
  'Major exchange hack triggers flash crash and massive liquidations',
  'Bitcoin avoids market crash despite short-term macro volatility',
];

export const NewsSentimentDashboardPanel: React.FC<NewsSentimentDashboardPanelProps> = ({
  news,
  onNewsUpdated,
}) => {
  const { t, td } = useLocale();
  const [localNews, setLocalNews] = useState<NewsItem[] | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const [tierFilter, setTierFilter] = useState<TierFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [selectedHeadlineId, setSelectedHeadlineId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [customHeadline, setCustomHeadline] = useState<string>('');

  const activeNews = localNews ?? news;
  const summary = useMemo(() => analyzeNewsHeadlinesSentiment(activeNews), [activeNews]);

  const categories = useMemo(() => {
    const set = new Set<string>(summary.items.map((item) => item.category));
    return ['ALL', ...Array.from(set)];
  }, [summary.items]);

  const filteredItems = useMemo(() => {
    return summary.items.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (tierFilter === 'POSITIVE') return item.score >= 0.2;
      if (tierFilter === 'NEGATIVE') return item.score <= -0.2;
      if (tierFilter === 'NEUTRAL') return item.score > -0.2 && item.score < 0.2;
      return true;
    });
  }, [summary.items, tierFilter, categoryFilter]);

  const displayedItems = showAllRows ? filteredItems : filteredItems.slice(0, 7);

  const customEvaluation = useMemo(() => {
    if (!customHeadline.trim()) return null;
    return scoreHeadlineText(customHeadline);
  }, [customHeadline]);

  const handleRefreshRss = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetchJsonSafe<{ items?: NewsItem[] }>(
        '/api/news',
        undefined,
        t('Không thể làm mới dữ liệu tiêu đề RSS', 'Unable to refresh RSS headline feed')
      );
      const nextItems = Array.isArray(res.items) ? res.items : [];
      setLocalNews(nextItems);
      onNewsUpdated?.(nextItems);
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : t('Lỗi kết nối nguồn tin tức', 'News feed connection error'));
    } finally {
      setRefreshing(false);
    }
  };

  const markerLeftPct = Math.max(2, Math.min(98, ((summary.weightedScore + 1) / 2) * 100));
  const meanLeftPct = Math.max(2, Math.min(98, ((summary.meanScore + 1) / 2) * 100));

  const renderPolarityIcon = (score: number, sizeClass = 'w-3.5 h-3.5') => {
    if (score >= 0.2) return <ArrowUpRight className={`${sizeClass} text-emerald-400 shrink-0`} />;
    if (score <= -0.2) return <ArrowDownRight className={`${sizeClass} text-rose-400 shrink-0`} />;
    return <Minus className={`${sizeClass} text-amber-300 shrink-0`} />;
  };

  return (
    <section
      aria-label={t('Phân tích Tâm lý Thị trường từ Tiêu đề Tin tức thang điểm -1 đến +1', 'Headline Market Sentiment Analysis (-1 to +1 Scale)')}
      data-testid="news-sentiment-panel"
      className="scroll-mt-20 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Newspaper className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('Phân tích Tâm lý Tiêu đề Tin tức (Thang -1.00 đến +1.00)', 'Headline Sentiment Analysis (-1.00 to +1.00 Scale)')}
            </h3>
          </div>
          <p className="text-xs text-stone-400 mt-1">
            {t(
              `Chấm điểm NLP theo từ khóa định lượng, cụm ngữ cảnh & đảo dấu phủ định từ ${summary.totalCount} tiêu đề RSS đa nguồn · -1 Cực kỳ bi quan → +1 Cực kỳ lạc quan`,
              `Quantitative NLP scoring with contextual modifiers & negation inversion across ${summary.totalCount} multi-source RSS headlines · -1 Extremely Bearish → +1 Extremely Bullish`
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefreshRss()}
          disabled={refreshing}
          data-testid="refresh-news-sentiment-btn"
          className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[36px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? t('Đang quét RSS...', 'Scanning RSS...') : t('Làm mới RSS', 'Refresh RSS')}</span>
        </button>
      </div>

      {refreshError && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          {refreshError} — {t('vẫn giữ nguyên bộ tiêu đề hiện có.', 'retaining existing headlines.')}
        </div>
      )}

      {/* Top Row: Bipolar Scale Spectrum (-1..+1) + Summary KPIs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-5 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs text-stone-400">{t('Chỉ số Tâm lý Tiêu đề (Trọng số)', 'Weighted Headline Sentiment Index')}</div>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span
                  data-testid="news-sentiment-weighted-score"
                  className={`text-3xl font-bold font-mono tabular-nums ${getScoreTextClass(summary.weightedScore)}`}
                >
                  {formatSignedScore(summary.weightedScore)}
                </span>
                <span
                  data-testid="news-sentiment-overall-label"
                  className={`text-xs font-semibold ${getScoreTextClass(summary.weightedScore)}`}
                >
                  {td(summary.overallLabel)}
                </span>
              </div>
            </div>
            <div className="text-right font-mono tabular-nums text-[11px]">
              <div className="text-stone-400">{t('TB đơn giản', 'Simple Mean')}</div>
              <div className={`font-semibold mt-0.5 ${getScoreTextClass(summary.meanScore)}`}>
                {formatSignedScore(summary.meanScore)}
              </div>
            </div>
          </div>

          {/* Precision -1.00 .. +1.00 Spectrum Bar */}
          <div className="pt-2 pb-1">
            <div className="relative h-3.5 rounded-full overflow-hidden flex border border-stone-800 bg-stone-900">
              <div className="w-[20%] bg-rose-500/80" title={t('-1.00 đến -0.60: Cực kỳ bi quan', '-1.00 to -0.60: Extremely Bearish')} />
              <div className="w-[20%] bg-orange-400/80" title={t('-0.59 đến -0.20: Bi quan', '-0.59 to -0.20: Bearish')} />
              <div className="w-[20%] bg-stone-500/60" title={t('-0.19 đến +0.19: Trung tính', '-0.19 to +0.19: Neutral')} />
              <div className="w-[20%] bg-emerald-400/75" title={t('+0.20 đến +0.59: Lạc quan', '+0.20 to +0.59: Bullish')} />
              <div className="w-[20%] bg-emerald-500/85" title={t('+0.60 đến +1.00: Cực kỳ lạc quan', '+0.60 to +1.00: Extremely Bullish')} />

              {/* Center 0.00 reference hairline */}
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-stone-100/70 -translate-x-1/2" />
            </div>

            {/* Position Indicators */}
            <div className="relative h-5 mt-0.5">
              {/* Unweighted mean subtle dot */}
              <div
                className="absolute top-1 -translate-x-1/2 flex flex-col items-center pointer-events-none"
                style={{ left: `${meanLeftPct}%` }}
                title={`${t('Trung bình đơn giản:', 'Simple Mean:')} ${formatSignedScore(summary.meanScore)}`}
              >
                <span className="w-2 h-2 rounded-full border border-stone-200 bg-[#0A0908]" />
              </div>

              {/* Primary Weighted Score Gold Pin */}
              <div
                className="absolute top-0 -translate-x-1/2 flex flex-col items-center pointer-events-none transition-all duration-300"
                style={{ left: `${markerLeftPct}%` }}
              >
                <span className="w-0 h-0 border-l-[5px] border-r-[5px] border-b-[7px] border-l-transparent border-r-transparent border-b-amber-400" />
                <span className="mt-0.5 font-mono tabular-nums text-[10px] font-bold text-amber-300 whitespace-nowrap">
                  {formatSignedScore(summary.weightedScore)}
                </span>
              </div>
            </div>

            {/* Calibrated Scale Ticks */}
            <div className="flex items-center justify-between font-mono tabular-nums text-[10px] text-stone-500 mt-1">
              <span>-1.00</span>
              <span>-0.60</span>
              <span>-0.20</span>
              <span className="text-stone-300">0.00</span>
              <span>+0.20</span>
              <span>+0.60</span>
              <span>+1.00</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400 border-t border-stone-800/80 pt-2.5">
            <span>{t('Cực kỳ bi quan (-1)', 'Extremely Bearish (-1)')}</span>
            <span className="text-stone-300">{t('Trung tính (0)', 'Neutral (0)')}</span>
            <span>{t('Cực kỳ lạc quan (+1)', 'Extremely Bullish (+1)')}</span>
          </div>
        </div>

        {/* 4 Summary Metrics Grid */}
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 flex flex-col justify-between">
            <div className="text-xs text-stone-400">{t('Tổng tiêu đề quét', 'Headlines Scanned')}</div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-stone-100">
              {summary.totalCount}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
              +{summary.bullishCount} {t('tích cực', 'bullish')} · -{summary.bearishCount} {t('tiêu cực', 'bearish')}
            </div>
          </div>

          <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 flex flex-col justify-between">
            <div className="text-xs text-stone-400">{t('Tỷ lệ Lạc / Bi quan', 'Bull / Bear Ratio')}</div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-300">
              {summary.bullBearRatio !== null ? `${summary.bullBearRatio}x` : '—'}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
              {t('Trung tính:', 'Neutral:')} {summary.neutralCount} {t('tin', 'items')}
            </div>
          </div>

          <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 flex flex-col justify-between">
            <div className="text-xs text-stone-400">{t('Tiêu đề Lạc quan nhất', 'Most Bullish Headline')}</div>
            <div className="mt-2 text-xl font-bold font-mono tabular-nums text-emerald-400">
              {summary.strongestPositive ? formatSignedScore(summary.strongestPositive.score) : '0.00'}
            </div>
            <div className="mt-1 text-[11px] text-stone-400 line-clamp-2 leading-tight">
              {summary.strongestPositive?.title || t('Chưa ghi nhận tin tăng giá nổi bật', 'No standout bullish headlines yet')}
            </div>
          </div>

          <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 flex flex-col justify-between">
            <div className="text-xs text-stone-400">{t('Tiêu đề Bi quan nhất', 'Most Bearish Headline')}</div>
            <div className="mt-2 text-xl font-bold font-mono tabular-nums text-rose-400">
              {summary.strongestNegative ? formatSignedScore(summary.strongestNegative.score) : '0.00'}
            </div>
            <div className="mt-1 text-[11px] text-stone-400 line-clamp-2 leading-tight">
              {summary.strongestNegative?.title || t('Chưa ghi nhận tin rủi ro nổi bật', 'No standout bearish headlines yet')}
            </div>
          </div>
        </div>
      </div>

      {/* Middle Row: Recharts Diverging Sentiment Chart + 5-Tier Distribution & Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="text-xs font-semibold text-stone-200">
                {t('Biểu đồ Phân cực Tâm lý theo Chuỗi Tiêu đề Mới nhất', 'Diverging Sentiment Polarity Across Latest Headlines')}
              </h4>
              <p className="text-[11px] text-stone-400">
                {t('Di chuột hoặc chạm vào cột để xem chi tiết tiêu đề và chọn lọc nhanh', 'Hover or tap bars to inspect headline details and cross-filter')}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono text-stone-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-sm bg-emerald-400 inline-block" />
                <span>{t('Lạc quan (>0)', 'Bullish (>0)')}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-sm bg-rose-500 inline-block" />
                <span>{t('Bi quan (<0)', 'Bearish (<0)')}</span>
              </span>
            </div>
          </div>

          {summary.chartSeries.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-xs text-stone-400">
              {t('Chưa có dữ liệu tiêu đề tin tức để vẽ biểu đồ phân cực.', 'No headline data available for polarity chart.')}
            </div>
          ) : (
            <div className="h-[220px] w-full" data-testid="news-sentiment-diverging-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={summary.chartSeries}
                  margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  onClick={(state) => {
                    const activeIdx =
                      typeof state?.activeTooltipIndex === 'number' ? state.activeTooltipIndex : -1;
                    if (activeIdx >= 0 && summary.chartSeries[activeIdx]) {
                      setSelectedHeadlineId(summary.chartSeries[activeIdx].id);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#26211B" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fill: '#A8A29E', fontSize: 11 }}
                    axisLine={{ stroke: '#44403C' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[-1, 1]}
                    ticks={[-1, -0.6, -0.2, 0, 0.2, 0.6, 1]}
                    tick={{ fill: '#A8A29E', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1))}
                  />
                  <Tooltip content={<DivergingSentimentTooltip />} cursor={{ fill: 'rgba(245, 158, 11, 0.08)' }} />
                  <ReferenceLine y={0} stroke="#78716C" strokeWidth={1.25} />
                  <ReferenceLine y={0.6} stroke="#10B981" strokeDasharray="4 4" strokeOpacity={0.35} />
                  <ReferenceLine y={-0.6} stroke="#F43F5E" strokeDasharray="4 4" strokeOpacity={0.35} />
                  <Bar dataKey="score" radius={[3, 3, 3, 3]} maxBarSize={26}>
                    {summary.chartSeries.map((entry) => (
                      <Cell
                        key={entry.id}
                        fill={getScoreHexColor(entry.score)}
                        fillOpacity={selectedHeadlineId && selectedHeadlineId !== entry.id ? 0.45 : 0.92}
                        stroke={selectedHeadlineId === entry.id ? '#FBBF24' : 'none'}
                        strokeWidth={selectedHeadlineId === entry.id ? 1.5 : 0}
                        className="cursor-pointer"
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 5-Tier Distribution & Category Sentiment Breakdown */}
        <div className="lg:col-span-5 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-stone-200">
              {t('Phân bổ 5 Ngưỡng Tâm lý (-1.00 → +1.00)', '5-Tier Sentiment Distribution (-1.00 → +1.00)')}
            </h4>
            <div className="space-y-2">
              {summary.distribution.map((bucket) => (
                <div key={bucket.tier} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-stone-300 font-medium truncate">
                      {td(bucket.tier)}{' '}
                      <span className="font-mono text-[10px] text-stone-500">({bucket.rangeLabel})</span>
                    </span>
                    <span className="font-mono tabular-nums text-stone-200 shrink-0">
                      {bucket.count} <span className="text-stone-500">({bucket.pct}%)</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-stone-900 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${getTierBarFillClass(bucket.tone)}`}
                      style={{ width: `${bucket.count > 0 ? Math.max(4, bucket.pct) : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {summary.categoryBreakdown.length > 0 && (
            <div className="border-t border-stone-800/80 pt-3 space-y-2">
              <div className="text-xs font-semibold text-stone-300">{t('Tâm lý theo Nhóm chủ đề', 'Sentiment by Topic Category')}</div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                {summary.categoryBreakdown.slice(0, 4).map((cat) => (
                  <div
                    key={cat.category}
                    className="flex items-center justify-between rounded-lg border border-stone-800/80 bg-[#12100E] px-2.5 py-1.5"
                  >
                    <span className="text-stone-300 truncate">{td(cat.category)} ({cat.count})</span>
                    <span className={`font-mono tabular-nums font-semibold ml-1.5 ${getScoreTextClass(cat.avgScore)}`}>
                      {formatSignedScore(cat.avgScore)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Custom Headline Tester & Filter Toolbar */}
      <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 sm:p-4 space-y-3 min-w-0 max-w-full">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
          {/* Segmented Tier Filter */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <div
              className="flex flex-wrap items-center rounded-lg border border-stone-800 bg-[#12100E] p-1 gap-1 max-w-full"
              role="group"
              aria-label={t('Lọc tiêu đề theo mức tâm lý', 'Filter headlines by sentiment tier')}
            >
              {(
                [
                  { id: 'ALL', label: `${t('Tất cả', 'All')} (${summary.totalCount})` },
                  { id: 'POSITIVE', label: `${t('Lạc quan', 'Bullish')} (${summary.bullishCount})` },
                  { id: 'NEUTRAL', label: `${t('Trung tính', 'Neutral')} (${summary.neutralCount})` },
                  { id: 'NEGATIVE', label: `${t('Bi quan', 'Bearish')} (${summary.bearishCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`news-sentiment-filter-${tab.id.toLowerCase()}`}
                  onClick={() => setTierFilter(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                    tierFilter === tab.id
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45 font-semibold'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <label htmlFor="news-sentiment-category-select" className="sr-only">
              {t('Lọc theo danh mục tin tức', 'Filter by news category')}
            </label>
            <select
              id="news-sentiment-category-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-stone-800 bg-[#12100E] px-3 py-1.5 text-xs text-stone-200 min-h-[36px]"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'ALL' ? t('Mọi chủ đề', 'All Categories') : td(cat)}
                </option>
              ))}
            </select>

            {(tierFilter !== 'ALL' || categoryFilter !== 'ALL' || selectedHeadlineId) && (
              <button
                type="button"
                onClick={() => {
                  setTierFilter('ALL');
                  setCategoryFilter('ALL');
                  setSelectedHeadlineId(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-[#12100E] px-2.5 py-1.5 text-xs text-stone-300 hover:text-amber-300 min-h-[34px]"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('Đặt lại', 'Reset')}</span>
              </button>
            )}
          </div>

          {/* Inline Custom Headline Tester */}
          <div className="flex-1 lg:max-w-md">
            <label htmlFor="custom-headline-sentiment-input" className="sr-only">
              {t('Kiểm thử chấm điểm tiêu đề tùy chọn', 'Test custom headline sentiment scoring')}
            </label>
            <div className="relative flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-amber-400 absolute left-3 pointer-events-none" />
              <input
                id="custom-headline-sentiment-input"
                data-testid="custom-headline-sentiment-input"
                type="text"
                value={customHeadline}
                onChange={(e) => setCustomHeadline(e.target.value)}
                placeholder={t('Thử chấm điểm tiêu đề bất kỳ (Anh/Việt)...', 'Score any custom headline (EN/VI)...')}
                className="w-full rounded-lg border border-stone-700/80 bg-[#12100E] pl-9 pr-3 py-2 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none min-h-[38px]"
              />
              {customHeadline && (
                <button
                  type="button"
                  onClick={() => setCustomHeadline('')}
                  className="text-xs text-stone-400 hover:text-stone-200 px-2 py-1.5 whitespace-nowrap"
                >
                  {t('Xóa', 'Clear')}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sample quick-fill + Live Evaluation Readout */}
        {!customEvaluation ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-400 min-w-0 max-w-full">
            <span>{t('Mẫu thử nhanh:', 'Quick samples:')}</span>
            {SAMPLE_TEST_HEADLINES.map((sample, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCustomHeadline(sample)}
                className="text-left text-amber-300/90 hover:text-amber-200 underline decoration-stone-700 underline-offset-2 truncate max-w-full sm:max-w-[260px]"
              >
                {sample}
              </button>
            ))}
          </div>
        ) : (
          <div
            data-testid="custom-headline-sentiment-result"
            className="rounded-lg border border-amber-500/35 bg-[#12100E] p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-stone-400">{t('Kết quả chấm điểm NLP:', 'NLP Score Result:')}</span>
                <span className={`font-mono tabular-nums font-bold text-sm ${getScoreTextClass(customEvaluation.score)}`}>
                  {formatSignedScore(customEvaluation.score)}
                </span>
                <span className={`font-semibold ${getScoreTextClass(customEvaluation.score)}`}>
                  · {td(customEvaluation.label)}
                </span>
                <span className="font-mono text-[11px] text-stone-500">
                  ({t('Độ rõ tín hiệu', 'Signal Clarity')} {customEvaluation.confidence}%)
                </span>
              </div>
              {customEvaluation.matchedTokens.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-stone-400">
                  <span>{t('Từ khóa kích hoạt:', 'Matched Triggers:')}</span>
                  {customEvaluation.matchedTokens.slice(0, 6).map((tok, idx) => (
                    <span
                      key={`${tok.term}-${idx}`}
                      className={tok.polarity === 'positive' ? 'text-emerald-400' : 'text-rose-400'}
                    >
                      {tok.polarity === 'positive' ? '+' : '-'}
                      {tok.term} ({tok.weight > 0 ? `+${tok.weight}` : tok.weight})
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-stone-400">
                  {t('Không phát hiện từ khóa cực đoan; tiêu đề mang sắc thái trung tính (0.00).', 'No extreme keywords detected; headline scores as neutral (0.00).')}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Scored Headlines Feed */}
        {summary.totalCount === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-xs text-stone-400">
              {t('Chưa có tiêu đề tin tức RSS nào được nạp vào hệ thống.', 'No RSS news headlines loaded yet.')}
            </p>
            <button
              type="button"
              onClick={() => void handleRefreshRss()}
              className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-3.5 py-2 text-xs font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('Tải tin tức RSS ngay', 'Load RSS Feed Now')}</span>
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-6 text-center space-y-2 border-t border-stone-800/80">
            <p className="text-xs text-stone-400">
              {t('Không có tiêu đề nào khớp bộ lọc tâm lý / chủ đề hiện tại.', 'No headlines match the active sentiment or category filter.')}
            </p>
            <button
              type="button"
              onClick={() => {
                setTierFilter('ALL');
                setCategoryFilter('ALL');
              }}
              className="text-xs font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2"
            >
              {t(`Hiển thị lại tất cả ${summary.totalCount} tiêu đề`, `Show all ${summary.totalCount} headlines`)}
            </button>
          </div>
        ) : (
          <div className="divide-y divide-stone-800/80 border-t border-stone-800/80">
            {displayedItems.map((item: HeadlineScoreResult) => {
              const isSelected = selectedHeadlineId === item.id;
              const barWidthPct = Math.min(50, Math.abs(item.score) * 50);
              const isPositive = item.score >= 0;

              return (
                <div
                  key={item.id}
                  className={`py-3 px-2 rounded-lg transition-colors ${
                    isSelected ? 'bg-amber-500/10' : 'hover:bg-stone-800/25'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start gap-2">
                        {renderPolarityIcon(item.score, 'w-4 h-4 mt-0.5')}
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs sm:text-sm font-medium text-stone-100 hover:text-amber-300 transition-colors leading-snug inline-flex items-start gap-1.5"
                        >
                          <span>{item.title}</span>
                          <ExternalLink className="w-3 h-3 text-stone-500 shrink-0 mt-1" />
                        </a>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-400 pl-6">
                        <span className={`font-semibold ${getScoreTextClass(item.score)}`}>{td(item.label)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.source}</span>
                        <span aria-hidden="true">·</span>
                        <span>{td(item.category)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {item.ageMinutes} {t('phút trước', 'm ago')}
                        </span>
                        {item.matchedTokens.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[10px] text-stone-400 truncate max-w-full sm:max-w-[280px]">
                              {item.matchedTokens
                                .slice(0, 3)
                                .map((tok) => `${tok.polarity === 'positive' ? '+' : '-'}${tok.term}`)
                                .join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right Diverging Score Readout (-1 .. 0 .. +1) */}
                    <button
                      type="button"
                      onClick={() => setSelectedHeadlineId(isSelected ? null : item.id)}
                      aria-pressed={isSelected}
                      aria-label={t(`Đánh dấu tiêu đề ${item.title} với điểm ${formatSignedScore(item.score)}`, `Select headline ${item.title} scored ${formatSignedScore(item.score)}`)}
                      className="flex items-center gap-3 pl-6 sm:pl-0 shrink-0 rounded-md px-1.5 py-1 hover:bg-stone-800/50 transition-colors"
                    >
                      <div className="w-24 h-2 rounded-full bg-stone-900 border border-stone-800 relative overflow-hidden">
                        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-stone-500/60" />
                        {barWidthPct > 0 && (
                          <div
                            className={`absolute top-0 bottom-0 ${
                              item.score >= 0.6
                                ? 'bg-emerald-500'
                                : item.score >= 0.2
                                ? 'bg-emerald-400'
                                : item.score > -0.2
                                ? 'bg-stone-400'
                                : item.score > -0.6
                                ? 'bg-orange-400'
                                : 'bg-rose-500'
                            }`}
                            style={{
                              left: isPositive ? '50%' : `${50 - barWidthPct}%`,
                              width: `${barWidthPct}%`,
                            }}
                          />
                        )}
                      </div>
                      <span
                        className={`w-12 text-right font-mono tabular-nums text-xs font-bold ${getScoreTextClass(item.score)}`}
                      >
                        {formatSignedScore(item.score)}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredItems.length > 7 && (
          <div className="pt-1 flex justify-center">
            <button
              type="button"
              onClick={() => setShowAllRows((prev) => !prev)}
              className="text-xs font-medium text-amber-300 hover:text-amber-200 py-1.5 px-3 rounded-lg border border-stone-800 bg-[#12100E] hover:border-amber-500/40"
            >
              {showAllRows ? t('Thu gọn danh sách', 'Collapse List') : t(`Xem toàn bộ ${filteredItems.length} tiêu đề đã chấm điểm`, `View all ${filteredItems.length} scored headlines`)}
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
