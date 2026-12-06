import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Crosshair } from 'lucide-react';
import { SmartEarlyWarningItem } from '../engine/smartEarlyWarning';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';

interface EarlyWarningImpulseMatrixChartProps {
  warnings: SmartEarlyWarningItem[];
  selectedSymbol: string;
  minScoreThreshold: number;
  onSelectSymbol: (symbol: string) => void;
  onOpenCoin: (symbol: string) => void;
}

export const EarlyWarningImpulseMatrixChart: React.FC<EarlyWarningImpulseMatrixChartProps> = ({
  warnings,
  selectedSymbol,
  minScoreThreshold,
  onSelectSymbol,
  onOpenCoin,
}) => {
  const { t } = useLocale();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(460);
  const [hoveredItem, setHoveredItem] = useState<{
    item: SmartEarlyWarningItem;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setChartWidth(Math.max(280, Math.floor(el.clientWidth)));
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleItems = useMemo(() => warnings.slice(0, 18), [warnings]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || visibleItems.length === 0) return;

    const isMobile = chartWidth < 420;
    const height = isMobile ? 280 : 340;
    const margin = { top: 28, right: 24, bottom: 34, left: 42 };
    const innerW = Math.max(180, chartWidth - margin.left - margin.right);
    const innerH = Math.max(160, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg
      .attr('viewBox', `0 0 ${chartWidth} ${height}`)
      .attr('width', chartWidth)
      .attr('height', height);

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const sortedAbsAlpha = visibleItems
      .map((d) => Math.abs(d.idiosyncraticAlphaPct))
      .sort((a, b) => a - b);
    const p85Alpha =
      sortedAbsAlpha[Math.min(sortedAbsAlpha.length - 1, Math.floor(sortedAbsAlpha.length * 0.85))] ?? 6;
    const alphaBound = Math.min(24, Math.max(6, Math.ceil(p85Alpha * 1.25)));
    const clampAlpha = (v: number) => Math.max(-alphaBound * 0.92, Math.min(alphaBound * 0.92, v));

    const xScale = d3.scaleLinear().domain([-alphaBound, alphaBound]).range([0, innerW]);
    const yScale = d3.scaleLinear().domain([42, 100]).range([innerH, 0]);

    const maxVol = d3.max(visibleItems, (d) => d.volume24hQuote) ?? 500_000_000;
    const minVol = d3.min(visibleItems, (d) => d.volume24hQuote) ?? 5_000_000;
    const rScale = d3
      .scaleSqrt()
      .domain([Math.max(1_000_000, minVol), Math.max(10_000_000, maxVol)])
      .range([isMobile ? 5.5 : 6.5, isMobile ? 14 : 17]);

    // Subtle Quadrant Backgrounds
    const zeroX = xScale(0);
    const threshY = yScale(minScoreThreshold);

    // Top-right Breakout Leader tint
    root
      .append('rect')
      .attr('x', zeroX)
      .attr('y', 0)
      .attr('width', Math.max(0, innerW - zeroX))
      .attr('height', Math.max(0, threshY))
      .attr('fill', 'rgba(16, 185, 129, 0.045)');

    // Top-left Bear/Contango risk tint
    root
      .append('rect')
      .attr('x', 0)
      .attr('y', 0)
      .attr('width', Math.max(0, zeroX))
      .attr('height', Math.max(0, threshY))
      .attr('fill', 'rgba(244, 63, 94, 0.045)');

    // Gridlines
    for (const yVal of [50, 65, 80, 95]) {
      const yy = yScale(yVal);
      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', yy)
        .attr('y2', yy)
        .attr('stroke', '#26211B')
        .attr('stroke-dasharray', '2,4')
        .attr('stroke-width', 1);
    }

    // Active threshold line
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', threshY)
      .attr('y2', threshY)
      .attr('stroke', 'rgba(245, 158, 11, 0.55)')
      .attr('stroke-dasharray', '4,3')
      .attr('stroke-width', 1.2);

    // Center X = 0% vertical split
    root
      .append('line')
      .attr('x1', zeroX)
      .attr('x2', zeroX)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#332D27')
      .attr('stroke-dasharray', '3,3')
      .attr('stroke-width', 1);

    // Quadrant Labels cleanly positioned in top margin so top-scoring bubbles never overlap
    root
      .append('text')
      .attr('x', innerW)
      .attr('y', -10)
      .attr('text-anchor', 'end')
      .attr('fill', '#6EE7B7')
      .attr('font-size', '9.5px')
      .attr('font-weight', '600')
      .text(t('Dẫn sóng Tăng / Squeeze', 'Breakout / Squeeze'));

    root
      .append('text')
      .attr('x', 0)
      .attr('y', -10)
      .attr('text-anchor', 'start')
      .attr('fill', '#FDA4AF')
      .attr('font-size', '9.5px')
      .attr('font-weight', '600')
      .text(t('Xả / Quá tải', 'Flush / Contango'));

    root
      .append('text')
      .attr('x', innerW - 4)
      .attr('y', threshY - 5)
      .attr('text-anchor', 'end')
      .attr('fill', '#FBBF24')
      .attr('font-size', '9px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(`${t('Ngưỡng', 'Alert')} >= ${minScoreThreshold}`);

    // Axes
    const xAxis = d3
      .axisBottom(xScale)
      .ticks(5)
      .tickFormat((v) => `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(0)}%`);
    const gx = root.append('g').attr('transform', `translate(0,${innerH})`).call(xAxis);
    gx.select('.domain').attr('stroke', '#292524');
    gx.selectAll('line').attr('stroke', '#292524');
    gx.selectAll('text')
      .attr('fill', '#78716C')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    const yAxis = d3.axisLeft(yScale).tickValues([50, 65, 75, 85, 95]);
    const gy = root.append('g').call(yAxis);
    gy.select('.domain').attr('stroke', '#292524');
    gy.selectAll('line').attr('stroke', '#292524');
    gy.selectAll('text')
      .attr('fill', '#78716C')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    // Axis titles
    root
      .append('text')
      .attr('x', innerW / 2)
      .attr('y', innerH + 28)
      .attr('text-anchor', 'middle')
      .attr('fill', '#A8A29E')
      .attr('font-size', '10px')
      .text(t('Alpha riêng biệt vs BTC (%)', 'Idiosyncratic Alpha vs BTC (%)'));

    // Plot asset bubbles
    const nodes = root
      .append('g')
      .selectAll('g.node')
      .data(visibleItems)
      .enter()
      .append('g')
      .attr('class', 'node')
      .attr(
        'transform',
        (d) => `translate(${xScale(clampAlpha(d.idiosyncraticAlphaPct))},${yScale(d.compositeScore)})`
      )
      .style('cursor', 'pointer')
      .on('click', (_ev, d) => {
        onSelectSymbol(d.symbol);
      })
      .on('dblclick', (_ev, d) => {
        onOpenCoin(d.symbol);
      })
      .on('pointerenter', (_ev, d) => {
        setHoveredItem({
          item: d,
          x: margin.left + xScale(clampAlpha(d.idiosyncraticAlphaPct)),
          y: margin.top + yScale(d.compositeScore),
          width: chartWidth,
        });
      })
      .on('pointerleave', () => {
        setHoveredItem(null);
      });

    nodes
      .append('circle')
      .attr('r', (d) => rScale(d.volume24hQuote))
      .attr('fill', (d) =>
        d.isAnomalyGuarded
          ? 'rgba(245, 158, 11, 0.25)'
          : d.bias === 'LONG'
          ? 'rgba(16, 185, 129, 0.35)'
          : 'rgba(244, 63, 94, 0.35)'
      )
      .attr('stroke', (d) => {
        if (d.symbol === selectedSymbol) return '#FDE68A';
        if (d.isAnomalyGuarded) return '#F59E0B';
        return d.bias === 'LONG' ? '#10B981' : '#F43F5E';
      })
      .attr('stroke-width', (d) => (d.symbol === selectedSymbol ? 2.4 : 1.3))
      .attr('stroke-dasharray', (d) => (d.isAnomalyGuarded ? '3,2' : null));

    // Selection outer halo
    nodes
      .filter((d) => d.symbol === selectedSymbol)
      .append('circle')
      .attr('r', (d) => rScale(d.volume24hQuote) + 4)
      .attr('fill', 'none')
      .attr('stroke', '#FBBF24')
      .attr('stroke-opacity', 0.7)
      .attr('stroke-width', 1.2);

    // Label top-ranked and selected symbols without heavy overlap
    const placedLabels: Array<{ x: number; y: number }> = [];
    visibleItems.forEach((d, idx) => {
      const cx = xScale(clampAlpha(d.idiosyncraticAlphaPct));
      const cy = yScale(d.compositeScore);
      const isSelected = d.symbol === selectedSymbol;
      if (!isSelected && idx > 9) return;
      const tooClose =
        !isSelected &&
        placedLabels.some((p) => Math.abs(p.x - cx) < 34 && Math.abs(p.y - cy) < 14);
      if (tooClose) return;

      placedLabels.push({ x: cx, y: cy });
      root
        .append('text')
        .attr('x', cx)
        .attr('y', cy - rScale(d.volume24hQuote) - 4)
        .attr('text-anchor', 'middle')
        .attr('fill', isSelected ? '#FDE68A' : '#E7E5E4')
        .attr('font-size', isSelected ? '10.5px' : '9.5px')
        .attr('font-weight', isSelected ? '700' : '600')
        .attr('font-family', 'JetBrains Mono, monospace')
        .style('pointer-events', 'none')
        .text(d.baseAsset);
    });
  }, [visibleItems, chartWidth, selectedSymbol, minScoreThreshold, onSelectSymbol, onOpenCoin, t]);

  return (
    <div
      data-testid="early-warning-impulse-matrix"
      className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 sm:p-4 flex flex-col justify-between gap-3"
    >
      <div className="flex items-center justify-between gap-2 border-b border-stone-800/80 pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Crosshair className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <h4 className="text-sm font-bold text-stone-100 truncate">
              {t('Ma trận Phân tầng Xung lực Sớm', 'Early Warning Impulse Matrix')}
            </h4>
          </div>
          <p className="mt-0.5 text-[11px] text-stone-400 truncate">
            {t('Chạm bong bóng để soi biểu đồ luồng trực tiếp bên cạnh', 'Click any bubble to focus its live stream chart')}
          </p>
        </div>
        <span className="font-mono tabular-nums text-[11px] text-stone-400 shrink-0">
          {visibleItems.length} {t('cặp', 'pairs')}
        </span>
      </div>

      <div ref={containerRef} className="relative w-full min-h-[280px] sm:min-h-[340px]">
        {visibleItems.length === 0 ? (
          <div className="flex h-[280px] sm:h-[340px] items-center justify-center text-xs text-stone-400 text-center px-4">
            {t(
              'Thị trường đang đi ngang ổn định — chưa có cặp coin nào phát sinh xung lực tách pha.',
              'Market range-bound — no asymmetric early warning impulse detected yet.'
            )}
          </div>
        ) : (
          <svg
            ref={svgRef}
            role="img"
            aria-label={t('Ma trận điểm cảnh báo sớm và Alpha vs BTC', 'Early warning composite score vs BTC alpha matrix')}
            className="block w-full overflow-visible select-none"
          />
        )}

        {hoveredItem && (
          <div
            style={{
              left:
                hoveredItem.x > hoveredItem.width * 0.56
                  ? Math.max(8, hoveredItem.x - 190)
                  : hoveredItem.x + 12,
              top: Math.max(8, Math.min(200, hoveredItem.y - 20)),
            }}
            className="pointer-events-none absolute z-20 w-[184px] rounded-lg border border-stone-700 bg-[#12100E]/95 p-2.5 text-[11px] font-mono tabular-nums text-stone-200 shadow-xl space-y-1"
          >
            <div className="flex items-center justify-between font-bold border-b border-stone-800 pb-1">
              <span>{hoveredItem.item.baseAsset}/USDT</span>
              <span
                className={
                  hoveredItem.item.isAnomalyGuarded
                    ? 'text-amber-300'
                    : hoveredItem.item.bias === 'LONG'
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                {hoveredItem.item.isAnomalyGuarded ? 'GUARD' : hoveredItem.item.bias}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">{t('Giá:', 'Price:')}</span>
              <span>{formatPrice(hoveredItem.item.price)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">{t('Điểm EW:', 'Score:')}</span>
              <span className="text-amber-300 font-bold">{hoveredItem.item.compositeScore}/100</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">α vs BTC:</span>
              <span>{formatPct(hoveredItem.item.idiosyncraticAlphaPct)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">Z-Score:</span>
              <span>
                {hoveredItem.item.velocityZScore >= 0 ? '+' : ''}
                {hoveredItem.item.velocityZScore}σ
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-400">Vol 24h:</span>
              <span>{formatCompactUsd(hoveredItem.item.volume24hQuote)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Explicit Color & Shape Key (Never Color-Only) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-400 border-t border-stone-800/70 pt-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/50 border border-emerald-400 inline-block" />
          <span>LONG {t('Sớm', 'Early')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-500/50 border border-rose-400 inline-block" />
          <span>SHORT {t('Rủi ro', 'Risk')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500/40 border border-dashed border-amber-400 inline-block" />
          <span>Anomaly Guard</span>
        </span>
      </div>
    </div>
  );
};
