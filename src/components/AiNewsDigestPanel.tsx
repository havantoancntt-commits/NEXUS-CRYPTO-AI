import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Minus,
  RefreshCw,
} from 'lucide-react';
import {
  AiNewsDigestResult,
  buildDeterministicNewsDigest,
  formatDigestAsClipboardText,
  NewsDigestBullet,
} from '../engine/newsDigest';
import { NewsItem } from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { useLocale } from '../i18n/LocaleContext';

interface AiNewsDigestPanelProps {
  news: NewsItem[];
  onNewsUpdated?: (items: NewsItem[]) => void;
}

type DigestFilter = 'ALL' | 'POSITIVE' | 'RISK_MACRO';

function formatSignedScore(score: number): string {
  const fixed = Math.abs(score) < 0.005 ? '0.00' : score.toFixed(2);
  return score > 0.005 ? `+${fixed}` : fixed;
}

function getImpactTextClass(tag: NewsDigestBullet['impactTag']): string {
  if (tag === 'TÍCH CỰC') return 'text-emerald-400';
  if (tag === 'TIÊU CỰC') return 'text-rose-400';
  return 'text-amber-300';
}

export const AiNewsDigestPanel: React.FC<AiNewsDigestPanelProps> = ({
  news,
  onNewsUpdated,
}) => {
  const { locale, t, td, fmtRelTime } = useLocale();
  const localBaseline = useMemo(() => buildDeterministicNewsDigest(news), [news]);

  const [aiDigest, setAiDigest] = useState<AiNewsDigestResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DigestFilter>('ALL');
  const [copied, setCopied] = useState<boolean>(false);

  const loadAiDigest = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchJsonSafe<{ digest: AiNewsDigestResult; news?: NewsItem[] }>(
          `/api/news/digest${forceRefresh ? '?refresh=1' : ''}`,
          undefined,
          t('Không thể tổng hợp bản tin AI Digest', 'Unable to synthesize AI News Digest')
        );
        if (res?.digest) {
          setAiDigest(res.digest);
        }
        if (forceRefresh && Array.isArray(res?.news) && res.news.length > 0) {
          onNewsUpdated?.(res.news);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Lỗi kết nối dịch vụ AI Digest', 'AI Digest service connection error')
        );
      } finally {
        setLoading(false);
      }
    },
    [onNewsUpdated, locale]
  );

  useEffect(() => {
    void loadAiDigest(false);
  }, [loadAiDigest]);

  // Prefer AI digest once hydrated with bullets, otherwise instant deterministic baseline
  const activeDigest =
    aiDigest && aiDigest.bullets.length > 0 ? aiDigest : localBaseline;

  const filteredBullets = useMemo(() => {
    if (filter === 'POSITIVE') {
      return activeDigest.bullets.filter((b) => b.impactTag === 'TÍCH CỰC');
    }
    if (filter === 'RISK_MACRO') {
      return activeDigest.bullets.filter(
        (b) => b.impactTag === 'TIÊU CỰC' || b.category === 'Vĩ mô' || b.category === 'Pháp lý' || b.category === 'Bảo mật'
      );
    }
    return activeDigest.bullets;
  }, [activeDigest.bullets, filter]);

  const handleCopyDigest = async () => {
    try {
      const text = formatDigestAsClipboardText(activeDigest);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const renderImpactIcon = (tag: NewsDigestBullet['impactTag']) => {
    if (tag === 'TÍCH CỰC') return <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    if (tag === 'TIÊU CỰC') return <ArrowDownRight className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
    return <Minus className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  };

  return (
    <section
      aria-label={t('Tóm tắt 5 tin tức quan trọng nhất trong ngày bằng AI', 'AI Top 5 Daily Crypto News Digest')}
      data-testid="ai-news-digest-panel"
      className="scroll-mt-20 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('AI News Digest · 5 Tâm điểm Tin tức Trong ngày', 'AI News Digest · Top 5 Daily Market Headlines')}
            </h3>
            <span className="text-[11px] font-mono text-amber-300">
              · {activeDigest.sourceMode === 'GEMINI_AI_DIGEST' ? `AI (${activeDigest.modelName})` : activeDigest.modelName}
            </span>
          </div>
          <p className="text-xs text-stone-400 mt-1">
            {t(
              `Tự động chọn lọc và cô đọng 5 tin tức ảnh hưởng lớn nhất từ ${activeDigest.totalScannedCount} bản tin RSS đa nguồn · Cập nhật ${fmtRelTime(activeDigest.generatedAt)}`,
              `Curated top 5 market-moving stories across ${activeDigest.totalScannedCount} multi-source RSS headlines · Updated ${fmtRelTime(activeDigest.generatedAt)}`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            disabled={activeDigest.bullets.length === 0}
            data-testid="copy-news-digest-btn"
            className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-stone-700/90 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40 whitespace-nowrap min-h-[36px]"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-300">{t('Đã sao chép', 'Copied')}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-stone-400" />
                <span>{t('Sao chép 5 điểm tin', 'Copy 5 Takeaways')}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void loadAiDigest(true)}
            disabled={loading}
            data-testid="refresh-news-digest-btn"
            className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-400/20 disabled:opacity-50 whitespace-nowrap min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? t('Đang tóm tắt...', 'Summarizing...') : t('AI Tóm tắt lại', 'Regenerate AI Digest')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          {error} — {t('đang hiển thị bản tóm tắt định lượng trực tiếp.', 'showing live deterministic quantitative digest.')}
        </div>
      )}

      {/* Executive Macro Brief & Quick Filter */}
      <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 sm:p-4 space-y-3 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-amber-300">
                {t('Chủ đề chi phối:', 'Dominant Theme:')} {td(activeDigest.dominantTheme)}
              </span>
              <span aria-hidden="true" className="text-stone-600">·</span>
              <span className="font-mono tabular-nums text-stone-300">
                {t('Tâm lý trung bình', 'Avg Sentiment')}{' '}
                <span
                  className={
                    activeDigest.overallSentimentScore >= 0.2
                      ? 'text-emerald-400 font-semibold'
                      : activeDigest.overallSentimentScore <= -0.2
                      ? 'text-rose-400 font-semibold'
                      : 'text-amber-300 font-semibold'
                  }
                >
                  {formatSignedScore(activeDigest.overallSentimentScore)}
                </span>
              </span>
            </div>
            <p data-testid="ai-news-digest-summary" className="text-xs sm:text-sm text-stone-200 leading-relaxed">
              {locale === 'en'
                ? t(
                    '',
                    `Scanning ${activeDigest.totalScannedCount} headlines · Dominant theme: ${td(activeDigest.dominantTheme)} (${formatSignedScore(activeDigest.overallSentimentScore)} net sentiment).`
                  )
                : activeDigest.headlineSummaryVi}
            </p>
          </div>

          {/* Filter Control */}
          <div
            className="flex flex-wrap items-center rounded-lg border border-stone-800 bg-[#12100E] p-1 gap-1 self-start lg:self-center max-w-full shrink-0"
            role="group"
            aria-label={t('Lọc nhanh 5 tin trọng tâm', 'Quick filter top 5 digest items')}
          >
            {(
              [
                { id: 'ALL', label: t(`Tất cả (${activeDigest.bullets.length})`, `All (${activeDigest.bullets.length})`) },
                { id: 'POSITIVE', label: t('Tích cực', 'Bullish') },
                { id: 'RISK_MACRO', label: t('Rủi ro & Vĩ mô', 'Risk & Macro') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`digest-filter-${tab.id.toLowerCase()}`}
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                  filter === tab.id
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45 font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* 5 Prioritized Bullet Points */}
        {activeDigest.bullets.length === 0 ? (
          <div className="py-6 text-center space-y-2 border-t border-stone-800/80">
            <p className="text-xs text-stone-400">
              {t('Chưa có bản tin RSS nào khả dụng để AI tổng hợp 5 điểm tin trong ngày.', 'No RSS headlines available yet for AI digest synthesis.')}
            </p>
            <button
              type="button"
              onClick={() => void loadAiDigest(true)}
              className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-3.5 py-2 text-xs font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('Quét & Tóm tắt ngay', 'Scan & Summarize Now')}</span>
            </button>
          </div>
        ) : filteredBullets.length === 0 ? (
          <div className="py-5 text-center space-y-2 border-t border-stone-800/80">
            <p className="text-xs text-stone-400">
              {t('Không có điểm tin nào trong nhóm lọc này.', 'No digest items match this filter.')}
            </p>
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className="text-xs font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2"
            >
              {t(`Xem đủ ${activeDigest.bullets.length} điểm tin trong ngày`, `Show all ${activeDigest.bullets.length} daily takeaways`)}
            </button>
          </div>
        ) : (
          <ol
            data-testid="ai-news-digest-bullets"
            className="divide-y divide-stone-800/80 border-t border-stone-800/80"
          >
            {filteredBullets.map((bullet) => (
              <li
                key={bullet.newsId}
                data-testid={`digest-bullet-${bullet.rank}`}
                className="py-3.5 first:pt-3.5 last:pb-1 flex items-start gap-3 sm:gap-4"
              >
                {/* Editorial Numerical Bullet */}
                <span className="font-mono tabular-nums text-sm font-bold text-amber-400 pt-0.5 shrink-0 w-6">
                  0{bullet.rank}
                </span>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-xs sm:text-sm font-semibold text-stone-100 leading-snug">
                      {bullet.bulletTitleVi}
                    </h4>
                    <span
                      className={`inline-flex items-center gap-1 font-mono tabular-nums text-xs font-semibold shrink-0 ${getImpactTextClass(
                        bullet.impactTag
                      )}`}
                    >
                      {renderImpactIcon(bullet.impactTag)}
                      <span>
                        {td(bullet.impactTag)} · {formatSignedScore(bullet.sentimentScore)}
                      </span>
                    </span>
                  </div>

                  <p className="text-xs text-stone-300 leading-relaxed">{bullet.takeawayVi}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span>{bullet.source}</span>
                      <span aria-hidden="true">·</span>
                      <span>{td(bullet.category)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {locale === 'en' ? `${bullet.ageMinutes}m ago` : `${bullet.ageMinutes} phút trước`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-stone-400">
                        {t('Trọng số', 'Weight')} {bullet.importanceScore}/100
                      </span>
                    </div>

                    {bullet.url && (
                      <a
                        href={bullet.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-medium whitespace-nowrap shrink-0"
                      >
                        <span>{t('Đọc bài gốc', 'Read Source')}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
};
