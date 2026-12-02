import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Bot, Gauge, Newspaper, RefreshCw, ShieldAlert } from 'lucide-react';
import { buildQuantMarketSentimentBaseline } from '../engine/marketSentiment';
import {
  GlobalMarketOverview,
  MarketSentimentAnalysis,
  MarketTicker,
  NewsItem,
  ScannerRow,
} from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { formatRelativeTimeVi } from '../utils/format';

interface MarketSentimentAiPanelProps {
  global: GlobalMarketOverview | null;
  btcTicker: MarketTicker | null;
  ethTicker: MarketTicker | null;
  advancingPct: number;
  scannerRows: ScannerRow[];
  news: NewsItem[];
}

function getTierTextColor(score: number): string {
  if (score < 25) return 'text-rose-400';
  if (score < 45) return 'text-orange-400';
  if (score <= 55) return 'text-amber-300';
  if (score < 75) return 'text-emerald-300';
  return 'text-emerald-400';
}

function getPillarBarColor(score: number): string {
  if (score < 25) return 'bg-rose-500';
  if (score < 45) return 'bg-orange-400';
  if (score <= 55) return 'bg-amber-400';
  return 'bg-emerald-500';
}

export const MarketSentimentAiPanel: React.FC<MarketSentimentAiPanelProps> = ({
  global,
  btcTicker,
  ethTicker,
  advancingPct,
  scannerRows,
  news,
}) => {
  const localBaseline = useMemo(
    () =>
      buildQuantMarketSentimentBaseline({
        global,
        btcTicker,
        ethTicker,
        advancingPct,
        scannerRows,
        news,
      }),
    [global, btcTicker, ethTicker, advancingPct, scannerRows, news]
  );

  const [aiAnalysis, setAiAnalysis] = useState<MarketSentimentAnalysis | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const gaugeSvgRef = useRef<SVGSVGElement | null>(null);

  const loadAiSentiment = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJsonSafe<MarketSentimentAnalysis>(
        `/api/market/sentiment${forceRefresh ? '?refresh=1' : ''}`,
        undefined,
        'Không thể tải phân tích tâm lý AI'
      );
      setAiAnalysis(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi đồng bộ AI Sentiment');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAiSentiment(false);
  }, [loadAiSentiment]);

  const active = aiAnalysis ?? localBaseline;

  // Render D3 Semi-Circular Fear & Greed Gauge
  useEffect(() => {
    const svgEl = gaugeSvgRef.current;
    if (!svgEl) return;

    const width = 260;
    const height = 148;
    const cx = width / 2;
    const cy = 128;
    const outerR = 104;
    const innerR = 76;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', '100%').attr('height', height);

    const g = svg.append('g').attr('transform', `translate(${cx},${cy})`);

    const zones = [
      { from: 0, to: 25, color: '#F43F5E' },
      { from: 25, to: 45, color: '#FB923C' },
      { from: 45, to: 55, color: '#FACC15' },
      { from: 55, to: 75, color: '#34D399' },
      { from: 75, to: 100, color: '#10B981' },
    ];

    const scoreToAngle = (s: number) => -Math.PI / 2 + (Math.max(0, Math.min(100, s)) / 100) * Math.PI;

    const arcGen = d3
      .arc<{ from: number; to: number; color: string }>()
      .innerRadius(innerR)
      .outerRadius(outerR)
      .startAngle((d) => scoreToAngle(d.from) + 0.018)
      .endAngle((d) => scoreToAngle(d.to) - 0.018)
      .cornerRadius(4);

    g.selectAll('path.zone')
      .data(zones)
      .enter()
      .append('path')
      .attr('class', 'zone')
      .attr('d', (d) => arcGen(d) || '')
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', 0.85);

    // Optional subtle marker for Official Fear & Greed Index if different from composite
    if (active.officialFearGreedValue !== null) {
      const offAngle = scoreToAngle(active.officialFearGreedValue) - Math.PI / 2;
      const mx = Math.cos(offAngle) * (outerR + 7);
      const my = Math.sin(offAngle) * (outerR + 7);
      g.append('circle')
        .attr('cx', mx)
        .attr('cy', my)
        .attr('r', 3.5)
        .attr('fill', '#FBBF24')
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.5);
    }

    // Needle pointing to compositeScore
    const needleAngleRad = scoreToAngle(active.compositeScore) - Math.PI / 2;
    const needleLen = outerR - 14;
    const nx = Math.cos(needleAngleRad) * needleLen;
    const ny = Math.sin(needleAngleRad) * needleLen;

    g.append('line')
      .attr('x1', 0)
      .attr('y1', 0)
      .attr('x2', nx)
      .attr('y2', ny)
      .attr('stroke', '#F8FAFC')
      .attr('stroke-width', 2.6)
      .attr('stroke-linecap', 'round');

    g.append('circle').attr('cx', 0).attr('cy', 0).attr('r', 5.5).attr('fill', '#FBBF24').attr('stroke', '#0A0908').attr('stroke-width', 2);

    // Scale labels 0 / 50 / 100
    const labels = [
      { x: -outerR + 4, y: 14, text: '0' },
      { x: 0, y: -outerR - 8, text: '50' },
      { x: outerR - 4, y: 14, text: '100' },
    ];
    for (const lb of labels) {
      g.append('text')
        .attr('x', lb.x)
        .attr('y', lb.y)
        .attr('text-anchor', 'middle')
        .attr('fill', '#64748B')
        .attr('font-size', '10px')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .text(lb.text);
    }
  }, [active.compositeScore, active.officialFearGreedValue]);

  const tierTextColor = getTierTextColor(active.compositeScore);

  return (
    <section
      aria-label="Phân tích Tâm lý Thị trường AI & Fear & Greed Index"
      data-testid="ai-market-sentiment-panel"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Gauge className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              AI Tổng hợp Tâm lý Thị trường (Fear &amp; Greed &amp; Tin tức)
            </h3>
            <span className="text-[11px] font-mono text-amber-300">
              · {active.sourceMode === 'GEMINI_AI_SENTIMENT' ? `AI Agent (${active.modelName})` : active.modelName}
            </span>
          </div>
          <p className="text-xs text-stone-400 mt-1">
            Tổng hợp chỉ số Fear &amp; Greed gốc, độ rộng thị trường, vị thế phái sinh và sắc thái tin tức RSS theo thời gian thực.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-stone-500 hidden sm:inline">
            Cập nhật {formatRelativeTimeVi(active.generatedAt)}
          </span>
          <button
            type="button"
            onClick={() => void loadAiSentiment(true)}
            disabled={loading}
            aria-label="Phân tích lại tâm lý thị trường bằng AI"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50 whitespace-nowrap min-h-[34px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
            <span>AI Phân tích lại</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200">
          {error} — đang hiển thị kết quả tổng hợp định lượng trực tiếp.
        </div>
      )}

      {/* 3-Column Institutional Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Column 1: D3 Fear & Greed Gauge + Official vs Composite */}
        <div className="lg:col-span-4 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between">
          <div className="flex flex-col items-center">
            <svg
              ref={gaugeSvgRef}
              data-testid="d3-sentiment-gauge"
              role="img"
              aria-label={`Đồng hồ đo tâm lý thị trường đạt ${active.compositeScore}/100`}
              className="max-w-[260px] w-full overflow-visible"
            />
            <div className="-mt-2 text-center">
              <div className={`text-3xl font-bold font-mono tabular-nums ${tierTextColor}`}>
                {active.compositeScore}
                <span className="text-sm font-normal text-stone-500">/100</span>
              </div>
              <div className={`text-xs font-bold tracking-wide mt-0.5 ${tierTextColor}`}>
                {active.tierLabel}
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-stone-800/80 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2.5">
              <div className="text-stone-400 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" />
                <span>F&amp;G Gốc</span>
              </div>
              <div className="mt-1 text-sm font-bold text-stone-100">
                {active.officialFearGreedValue !== null ? `${active.officialFearGreedValue}/100` : 'N/A'}
              </div>
              <div className="text-[10px] text-stone-400 truncate">{active.officialFearGreedLabel}</div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2.5">
              <div className="text-stone-400 flex items-center gap-1">
                <Newspaper className="w-3 h-3 text-amber-400 shrink-0" />
                <span>Tin tức RSS</span>
              </div>
              <div className="mt-1 text-sm font-bold text-amber-300">{active.newsSentimentScore}/100</div>
              <div className="text-[10px] text-stone-400">
                +{active.positiveNewsCount} / -{active.negativeNewsCount} / ~{active.neutralNewsCount}
              </div>
            </div>
          </div>
        </div>

        {/* Column 2: 5 Quantitative Sentiment Pillars */}
        <div className="lg:col-span-4 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between space-y-3">
          <div>
            <div className="text-xs font-semibold text-stone-200 mb-3">
              5 Trụ cột Đo lường Tâm lý Thực tế
            </div>
            <div className="space-y-3">
              {active.pillars.map((pillar) => (
                <div key={pillar.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-stone-300 font-medium truncate">{pillar.labelVi}</span>
                    <span className="font-mono tabular-nums font-semibold text-stone-100 shrink-0">
                      {pillar.score}/100
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-stone-900 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${getPillarBarColor(pillar.score)}`}
                      style={{ width: `${Math.max(4, pillar.score)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-stone-400 font-mono">
                    <span className="truncate">{pillar.signalVi}</span>
                    <span
                      className={
                        pillar.status === 'TÍCH CỰC'
                          ? 'text-emerald-400 shrink-0 ml-2'
                          : pillar.status === 'CẢNH BÁO'
                          ? 'text-rose-400 shrink-0 ml-2'
                          : 'text-stone-400 shrink-0 ml-2'
                      }
                    >
                      {pillar.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Column 3: AI Synthesis, News Drivers & Tactical Guidance */}
        <div className="lg:col-span-4 rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 flex flex-col justify-between space-y-3 text-xs">
          <div className="space-y-3">
            <div>
              <div className="flex items-center gap-1.5 font-semibold text-amber-300 mb-1">
                <Bot className="w-4 h-4 shrink-0" />
                <span>Tổng hợp Tâm lý AI &amp; Vĩ mô</span>
              </div>
              <p className="text-stone-300 leading-relaxed">{active.aiSummaryVi}</p>
            </div>

            <div>
              <div className="font-semibold text-stone-200 mb-1">Luồng Tin tức Chi phối</div>
              <ul className="space-y-1 text-[11px] text-stone-400">
                {active.newsDrivers.map((drv, idx) => (
                  <li key={idx} className="leading-snug">
                    · {drv}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#12100E] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-[11px] mb-1">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Chiến thuật Kỷ luật theo Tâm lý</span>
            </div>
            <p className="text-[11px] text-stone-300 leading-relaxed">{active.tacticalGuidanceVi}</p>
          </div>
        </div>
      </div>
    </section>
  );
};
