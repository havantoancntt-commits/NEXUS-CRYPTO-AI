import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  BellPlus,
  Compass,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatChartAxisPrice } from '../engine/candlestick';
import {
  clampAxisBadgeY,
  computeDomainWithLivePrice,
  shouldHideAxisTickNearPrice,
} from '../engine/chartLiveOverlay';
import { applyLivePriceToPriceForecast } from '../engine/priceForecast';
import { PriceForecastPoint, PriceForecastResult, Timeframe } from '../engine/types';
import { AppLocale } from '../i18n/translations';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatPrice } from '../utils/format';
import { getSafeSvgPointerPos } from '../utils/svgPointer';
import { PriceAlertDraft } from './PriceAlertsManagerView';
import { PriceFlashValue } from './PriceFlashValue';

interface PriceForecastD3ChartProps {
  symbol: string;
  timeframe: Timeframe;
  livePrice?: number;
  onOpenPriceAlert?: (draft: PriceAlertDraft) => void;
}

function formatAxisTime(ts: number, tf: Timeframe, locale: AppLocale): string {
  const d = new Date(ts);
  const tag = locale === 'en' ? 'en-US' : 'vi-VN';
  if (tf === '1d' || tf === '1w') {
    return d.toLocaleDateString(tag, { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString(tag, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatStepOffset(step: number, tf: Timeframe, locale: AppLocale): string {
  if (step === 0) return locale === 'en' ? 'Now (0)' : 'Hiện tại (0)';
  const label = tf.toUpperCase();
  return step > 0 ? `+${step} (${label})` : `${step} (${label})`;
}

function formatYPriceTick(v: number): string {
  return formatChartAxisPrice(v);
}

export const PriceForecastD3Chart: React.FC<PriceForecastD3ChartProps> = ({
  symbol,
  timeframe,
  livePrice,
  onOpenPriceAlert,
}) => {
  const { locale, t, td } = useLocale();
  const [horizonSteps, setHorizonSteps] = useState<12 | 24>(12);
  const [showScenarios, setShowScenarios] = useState<boolean>(true);
  const [forecast, setForecast] = useState<PriceForecastResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<{
    point: PriceForecastPoint;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastAnimatedKeyRef = useRef<string>('');
  const [chartWidth, setChartWidth] = useState<number>(880);

  const loadForecast = useCallback(
    async (sym: string, tf: Timeframe, horizon: 12 | 24, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchJsonSafe<PriceForecastResult>(
          `/api/market/price-forecast/${encodeURIComponent(sym)}?timeframe=${tf}&horizon=${horizon}${
            forceRefresh ? '&refresh=1' : ''
          }`,
          undefined,
          t('Không thể tạo dự báo giá ngắn hạn từ AI Agent', 'Unable to generate short-term AI price forecast')
        );
        setForecast(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('Lỗi kết nối AI Agent dự báo giá', 'Price forecast AI Agent connection error'));
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    void loadForecast(symbol, timeframe, horizonSteps, false);
  }, [symbol, timeframe, horizonSteps, loadForecast]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setChartWidth(Math.max(300, Math.floor(el.clientWidth)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveLivePrice = useMemo(() => {
    if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
      return livePrice;
    }
    return forecast?.currentPrice ?? 0;
  }, [livePrice, forecast?.currentPrice]);

  const syncedForecast = useMemo(() => {
    if (!forecast) return null;
    return applyLivePriceToPriceForecast(forecast, effectiveLivePrice);
  }, [forecast, effectiveLivePrice]);

  const { syncedHistorical, syncedForecast: syncedForecastSeries, combinedPoints } = useMemo(() => {
    if (!syncedForecast) {
      return {
        syncedHistorical: [] as PriceForecastPoint[],
        syncedForecast: [] as PriceForecastPoint[],
        combinedPoints: [] as PriceForecastPoint[],
      };
    }
    return {
      syncedHistorical: syncedForecast.historicalSeries,
      syncedForecast: syncedForecast.forecastSeries,
      combinedPoints: [
        ...syncedForecast.historicalSeries.slice(0, -1),
        ...syncedForecast.forecastSeries,
      ],
    };
  }, [syncedForecast]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (
      !svgEl ||
      !syncedForecast ||
      syncedHistorical.length === 0 ||
      syncedForecastSeries.length === 0
    ) {
      return;
    }

    const height = 295;
    const margin = { top: 24, right: 68, bottom: 34, left: 14 };
    const innerW = Math.max(185, chartWidth - margin.left - margin.right);
    const innerH = Math.max(120, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg
      .attr('viewBox', `0 0 ${chartWidth} ${height}`)
      .attr('width', chartWidth)
      .attr('height', height);

    const defs = svg.append('defs');

    const histGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-price-hist-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    histGrad.append('stop').attr('offset', '0%').attr('stop-color', '#D6D3D1').attr('stop-opacity', 0.2);
    histGrad.append('stop').attr('offset', '100%').attr('stop-color', '#D6D3D1').attr('stop-opacity', 0.01);

    const isBull = syncedForecast.biasLabel === 'TĂNG GIÁ (BULLISH)';
    const isBear = syncedForecast.biasLabel === 'GIẢM GIÁ (BEARISH)';
    const aiStroke = isBull ? '#10B981' : isBear ? '#F43F5E' : '#F59E0B';
    const bandTopColor = isBull ? '#10B981' : isBear ? '#F43F5E' : '#F59E0B';

    const coneGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-price-cone-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    coneGrad.append('stop').attr('offset', '0%').attr('stop-color', bandTopColor).attr('stop-opacity', 0.22);
    coneGrad.append('stop').attr('offset', '100%').attr('stop-color', '#FB923C').attr('stop-opacity', 0.06);

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const allTimes = [
      ...syncedHistorical.map((d) => d.timestamp),
      ...syncedForecastSeries.map((d) => d.timestamp),
    ];
    const allPrices = [
      ...syncedHistorical.map((d) => d.price),
      ...syncedForecastSeries.map((d) => d.price),
      ...syncedForecastSeries.map((d) => d.upperBand ?? d.price),
      ...syncedForecastSeries.map((d) => d.lowerBand ?? d.price),
      syncedForecast.keySupport,
      syncedForecast.keyResistance,
    ].filter((v) => Number.isFinite(v) && v > 0);

    const xMin = d3.min(allTimes) ?? Date.now() - 36 * 3600_000;
    const xMax = d3.max(allTimes) ?? Date.now() + 12 * 3600_000;
    const yMinRaw = d3.min(allPrices) ?? (effectiveLivePrice || syncedForecast.currentPrice) * 0.95;
    const yMaxRaw = d3.max(allPrices) ?? (effectiveLivePrice || syncedForecast.currentPrice) * 1.05;
    const [yLo, yHi] = computeDomainWithLivePrice(yMinRaw, yMaxRaw, effectiveLivePrice, 0.1);

    const xScale = d3.scaleTime().domain([new Date(xMin), new Date(xMax)]).range([0, innerW]);
    const yScale = d3.scaleLinear().domain([yLo, yHi]).nice().range([innerH, 0]);

    // Gridlines
    root
      .append('g')
      .selectAll('line')
      .data(yScale.ticks(5))
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', '#26211B')
      .attr('stroke-dasharray', '3,4')
      .attr('stroke-width', 1);

    // Future shaded region
    const anchorPt = syncedForecastSeries[0];
    const anchorX = xScale(new Date(anchorPt.timestamp));
    root
      .append('rect')
      .attr('x', anchorX)
      .attr('y', 0)
      .attr('width', Math.max(0, innerW - anchorX))
      .attr('height', innerH)
      .attr('fill', 'rgba(6, 182, 212, 0.04)');

    // Key Support & Resistance Reference Lines
    if (syncedForecast.keyResistance > 0) {
      const ry = yScale(syncedForecast.keyResistance);
      if (ry >= 0 && ry <= innerH) {
        root
          .append('line')
          .attr('x1', 0)
          .attr('x2', innerW)
          .attr('y1', ry)
          .attr('y2', ry)
          .attr('stroke', 'rgba(244, 63, 94, 0.45)')
          .attr('stroke-dasharray', '4,4')
          .attr('stroke-width', 1);
      }
    }
    if (syncedForecast.keySupport > 0) {
      const sy = yScale(syncedForecast.keySupport);
      if (sy >= 0 && sy <= innerH) {
        root
          .append('line')
          .attr('x1', 0)
          .attr('x2', innerW)
          .attr('y1', sy)
          .attr('y2', sy)
          .attr('stroke', 'rgba(16, 185, 129, 0.45)')
          .attr('stroke-dasharray', '4,4')
          .attr('stroke-width', 1);
      }
    }

    // Historical price area
    const histArea = d3
      .area<PriceForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0(innerH)
      .y1((d) => yScale(d.price))
      .curve(d3.curveMonotoneX);

    root.append('path').datum(syncedHistorical).attr('fill', 'url(#nexus-price-hist-grad)').attr('d', histArea);

    // 95% AI Confidence Cone
    const coneArea = d3
      .area<PriceForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0((d) => yScale(d.lowerBand ?? d.price))
      .y1((d) => yScale(d.upperBand ?? d.price))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(syncedForecastSeries)
      .attr('data-testid', 'd3-price-forecast-band')
      .attr('fill', 'url(#nexus-price-cone-grad)')
      .attr('stroke', 'rgba(34, 211, 238, 0.22)')
      .attr('stroke-width', 0.75)
      .attr('d', coneArea);

    // Optional Bull / Bear Scenario envelope curves
    if (showScenarios) {
      const bullLine = d3
        .line<PriceForecastPoint>()
        .x((d) => xScale(new Date(d.timestamp)))
        .y((d) => yScale(d.bullScenarioPrice ?? d.price))
        .curve(d3.curveMonotoneX);
      const bearLine = d3
        .line<PriceForecastPoint>()
        .x((d) => xScale(new Date(d.timestamp)))
        .y((d) => yScale(d.bearScenarioPrice ?? d.price))
        .curve(d3.curveMonotoneX);

      root
        .append('path')
        .datum(syncedForecastSeries)
        .attr('fill', 'none')
        .attr('stroke', 'rgba(16, 185, 129, 0.5)')
        .attr('stroke-width', 1.2)
        .attr('stroke-dasharray', '2,3')
        .attr('d', bullLine);

      root
        .append('path')
        .datum(syncedForecastSeries)
        .attr('fill', 'none')
        .attr('stroke', 'rgba(244, 63, 94, 0.5)')
        .attr('stroke-width', 1.2)
        .attr('stroke-dasharray', '2,3')
        .attr('d', bearLine);
    }

    // Historical Line
    const priceLine = d3
      .line<PriceForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.price))
      .curve(d3.curveMonotoneX);

    const histPath = root
      .append('path')
      .datum(syncedHistorical)
      .attr('data-testid', 'd3-price-historical-line')
      .attr('fill', 'none')
      .attr('stroke', '#D6D3D1')
      .attr('stroke-width', 2.4)
      .attr('d', priceLine);

    const forecastPath = root
      .append('path')
      .datum(syncedForecastSeries)
      .attr('data-testid', 'd3-price-forecast-line')
      .attr('fill', 'none')
      .attr('stroke', aiStroke)
      .attr('stroke-width', 2.8)
      .attr('stroke-dasharray', '6,4')
      .attr('d', priceLine);

    const animKey = `${syncedForecast.symbol}-${syncedForecast.timeframe}-${syncedForecast.horizonSteps}-${syncedForecast.generatedAt}`;
    const shouldAnimateIntro = lastAnimatedKeyRef.current !== animKey;
    if (shouldAnimateIntro) {
      lastAnimatedKeyRef.current = animKey;
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && shouldAnimateIntro) {
      const node = histPath.node();
      if (node && typeof node.getTotalLength === 'function') {
        const len = node.getTotalLength();
        histPath
          .attr('stroke-dasharray', `${len} ${len}`)
          .attr('stroke-dashoffset', len)
          .transition()
          .duration(440)
          .ease(d3.easeCubicOut)
          .attr('stroke-dashoffset', 0)
          .on('end', () => {
            histPath.attr('stroke-dasharray', null);
          });
      }
      forecastPath
        .style('opacity', 0)
        .transition()
        .delay(120)
        .duration(340)
        .ease(d3.easeCubicOut)
        .style('opacity', 1);
    }

    // Vertical divider at 0 (Hiện tại)
    root
      .append('line')
      .attr('x1', anchorX)
      .attr('x2', anchorX)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#FBBF24')
      .attr('stroke-width', 1.25)
      .attr('stroke-dasharray', '4,3');

    root
      .append('text')
      .attr('x', anchorX)
      .attr('y', -8)
      .attr('text-anchor', 'middle')
      .attr('fill', '#FBBF24')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .text(t('HIỆN TẠI', 'NOW'));

    // Horizontal live spot guide + Glowing Anchor at 0
    const liveSpotY = yScale(anchorPt.price);
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', liveSpotY)
      .attr('y2', liveSpotY)
      .attr('stroke', '#FBBF24')
      .attr('stroke-width', 1.1)
      .attr('stroke-dasharray', '4,3')
      .attr('opacity', 0.8);

    root
      .append('circle')
      .attr('cx', anchorX)
      .attr('cy', liveSpotY)
      .attr('r', 9)
      .attr('fill', '#FBBF24')
      .attr('fill-opacity', 0.22);

    root
      .append('circle')
      .attr('cx', anchorX)
      .attr('cy', liveSpotY)
      .attr('r', 4.5)
      .attr('fill', '#FBBF24')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 2);

    // Terminal target node
    const terminal = syncedForecastSeries[syncedForecastSeries.length - 1];
    const tx = xScale(new Date(terminal.timestamp));
    const ty = yScale(terminal.price);
    root
      .append('circle')
      .attr('cx', tx)
      .attr('cy', ty)
      .attr('r', 4.5)
      .attr('fill', aiStroke)
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 2);

    // Axes (X bottom, Y right like trading chart)
    const tickCountX = chartWidth < 540 ? 5 : 8;
    const xAxis = d3
      .axisBottom<Date>(xScale)
      .ticks(tickCountX)
      .tickFormat((d) => formatAxisTime(d.getTime(), syncedForecast.timeframe, locale));

    const yAxis = d3
      .axisRight<number>(yScale)
      .ticks(5)
      .tickFormat((v) => formatYPriceTick(v));

    const xAxisG = root
      .append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis);
    xAxisG.selectAll('path, line').attr('stroke', '#334155');
    xAxisG
      .selectAll('text')
      .attr('fill', '#94A3B8')
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

    const yAxisG = root
      .append('g')
      .attr('transform', `translate(${innerW},0)`)
      .call(yAxis);
    yAxisG.selectAll('path, line').attr('stroke', '#334155');
    yAxisG
      .selectAll<SVGTextElement, number>('text')
      .attr('fill', '#CBD5E1')
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('opacity', (d) =>
        shouldHideAxisTickNearPrice(yScale(d), liveSpotY, 16) ? 0 : 1
      );

    // Right-Axis Live Price Pill
    const clampedLiveY = clampAxisBadgeY(liveSpotY, innerH, 18);
    const livePillG = root
      .append('g')
      .attr('data-testid', 'price-forecast-live-axis-pill')
      .attr('transform', `translate(${innerW + 2}, ${clampedLiveY - 9})`);
    livePillG
      .append('rect')
      .attr('width', Math.max(58, margin.right - 3))
      .attr('height', 18)
      .attr('rx', 3)
      .attr('fill', '#F59E0B')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.2);
    livePillG
      .append('text')
      .attr('x', 5)
      .attr('y', 12.5)
      .attr('text-anchor', 'start')
      .attr('fill', '#041016')
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
      .text(formatYPriceTick(anchorPt.price));

    // Interactive Crosshair Bisector
    const hoverGuide = root
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#94A3B8')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2,2')
      .style('opacity', 0);

    const hoverDot = root
      .append('circle')
      .attr('r', 5)
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 2)
      .style('opacity', 0);

    const bisectTime = d3.bisector<PriceForecastPoint, number>((d) => d.timestamp).left;

    root
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', function (event: MouseEvent) {
        if (combinedPoints.length === 0) return;
        const pos = getSafeSvgPointerPos(event, this, innerW);
        if (!pos) return;
        const [mx] = pos;
        const hoveredMs = xScale.invert(mx).getTime();
        const idx = bisectTime(combinedPoints, hoveredMs, 1);
        const d0 = combinedPoints[idx - 1];
        const d1 = combinedPoints[idx];
        const pt =
          !d1 || (d0 && hoveredMs - d0.timestamp < d1.timestamp - hoveredMs) ? d0 : d1;
        if (!pt) return;

        const cx = xScale(new Date(pt.timestamp));
        const cy = yScale(pt.price);
        hoverGuide.attr('x1', cx).attr('x2', cx).style('opacity', 1);
        hoverDot
          .attr('cx', cx)
          .attr('cy', cy)
          .attr('fill', pt.kind === 'HISTORICAL' ? '#D6D3D1' : aiStroke)
          .style('opacity', 1);

        setHovered({
          point: pt,
          x: margin.left + cx,
          y: margin.top + cy,
          width: chartWidth,
        });
      })
      .on('mouseleave', () => {
        hoverGuide.style('opacity', 0);
        hoverDot.style('opacity', 0);
        setHovered(null);
      });
  }, [syncedForecast, syncedHistorical, syncedForecastSeries, chartWidth, combinedPoints, showScenarios, locale, t, effectiveLivePrice]);

  const biasColor =
    syncedForecast?.biasLabel === 'TĂNG GIÁ (BULLISH)'
      ? 'text-emerald-400'
      : syncedForecast?.biasLabel === 'GIẢM GIÁ (BEARISH)'
      ? 'text-rose-400'
      : 'text-amber-300';

  const biasBorderColor =
    syncedForecast?.biasLabel === 'TĂNG GIÁ (BULLISH)'
      ? 'border-emerald-400'
      : syncedForecast?.biasLabel === 'GIẢM GIÁ (BEARISH)'
      ? 'border-rose-400'
      : 'border-amber-400';

  return (
    <section
      aria-label={t('Biểu đồ dự báo giá ngắn hạn AI Agent D3.js', 'D3.js AI Agent Short-Term Price Forecast Chart')}
      data-testid="d3-price-forecast-section"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t(`Dự báo Giá Ngắn hạn ${symbol}`, `Short-Term Price Forecast ${symbol}`)} ({timeframe.toUpperCase()} · D3.js &amp; AI Agent)
            </h3>
            {forecast && (
              <span className="text-[11px] font-mono text-amber-300">
                · {forecast.sourceMode === 'GEMINI_AI_AGENT' ? `AI Agent (${forecast.modelName})` : forecast.modelName}
              </span>
            )}
          </div>
          <p className="text-xs text-stone-400 mt-1">
            {t(
              `Tổng hợp ${forecast?.dataQuality.candlesUsed ?? 120} nến ${timeframe.toUpperCase()} lịch sử, lọc nhiễu Kalman–Hurst và mô hình AI Agent để dự phóng quỹ đạo giá ngắn hạn kèm vùng tin cậy 95%.`,
              `Synthesizes ${forecast?.dataQuality.candlesUsed ?? 120} historical ${timeframe.toUpperCase()} candles with Kalman–Hurst filtering & AI trajectory modeling plus a 95% confidence cone.`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('Chọn tầm nhìn dự báo giá', 'Select forecast horizon')}
            className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            {([12, 24] as const).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizonSteps(h)}
                className={`px-2.5 py-1 rounded-md text-xs font-mono font-medium whitespace-nowrap min-h-[30px] transition-colors ${
                  horizonSteps === h ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                +{h} {t('nến', 'bars')}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowScenarios((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap min-h-[34px] transition-colors ${
              showScenarios
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
            }`}
          >
            {t('Kịch bản Bull/Bear', 'Bull/Bear Scenarios')}
          </button>

          <button
            type="button"
            onClick={() => void loadForecast(symbol, timeframe, horizonSteps, true)}
            disabled={loading}
            aria-label={t('Chạy lại AI Agent dự báo giá ngắn hạn', 'Re-run AI short-term price forecast')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50 whitespace-nowrap min-h-[34px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('AI Dự báo lại', 'Re-run AI')}</span>
          </button>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      {syncedForecast && (() => {
        const refSpot = syncedForecast.currentPrice;
        const liveTargetDeltaPct = syncedForecast.expectedChangePct;
        return (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400 flex items-center justify-between">
              <span>{t(`Mục tiêu AI (+${syncedForecast.horizonSteps} nến)`, `AI Target (+${syncedForecast.horizonSteps} bars)`)}</span>
              {liveTargetDeltaPct >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              )}
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
              {formatPrice(syncedForecast.expectedTargetPrice)}
            </div>
            <div
              className={`text-[11px] font-mono tabular-nums flex flex-wrap items-center gap-1 ${
                liveTargetDeltaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              <span>
                {liveTargetDeltaPct >= 0 ? '+' : ''}
                {liveTargetDeltaPct}% {t('so với', 'vs')}
              </span>
              <PriceFlashValue value={refSpot} className="text-stone-200" />
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400">{t('Biên độ tin cậy 95%', '95% Confidence Range')}</div>
            <div className="mt-1 text-sm font-bold font-mono tabular-nums text-amber-300 flex flex-wrap gap-x-1">
              <span>{formatPrice(syncedForecast.lowerTargetPrice)}</span>
              <span className="text-stone-500">–</span>
              <span>{formatPrice(syncedForecast.upperTargetPrice)}</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-stone-400 mt-0.5">
              {t('Độ rộng:', 'Half-Width:')} ±
              {(
                ((syncedForecast.upperTargetPrice - syncedForecast.lowerTargetPrice) /
                  (2 * Math.max(1e-9, syncedForecast.expectedTargetPrice))) *
                100
              ).toFixed(2)}
              %
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 min-w-0">
            <div className="text-stone-400">{t('Hỗ trợ / Kháng cự AI', 'AI Support / Resistance')}</div>
            <div className="mt-1 text-sm font-bold font-mono tabular-nums flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="text-emerald-400">{formatPrice(syncedForecast.keySupport)}</span>
              <span className="text-stone-600">/</span>
              <span className="text-rose-400">{formatPrice(syncedForecast.keyResistance)}</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-stone-400 mt-0.5">
              {t('Vùng phản ứng giá trọng yếu', 'Key price reaction zones')}
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400 flex items-center justify-between">
              <span>{t('Xu hướng & Tin cậy Agent', 'Bias & Agent Confidence')}</span>
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            </div>
            <div className={`mt-1 text-sm font-bold ${biasColor}`}>{td(syncedForecast.biasLabel)}</div>
            <div className="text-[11px] font-mono tabular-nums text-stone-400 mt-0.5">
              {t('Tin cậy:', 'Confidence:')} {syncedForecast.confidenceScore}/100 · {syncedForecast.dataQuality.source}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Legend & Quick Alert Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-orange-400 inline-block" />
            <span>{t('Giá đóng cửa lịch sử', 'Historical Close')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-4 h-0.5 border-t-2 border-dashed ${biasBorderColor} inline-block`} />
            <span>{t('Quỹ đạo AI Agent', 'AI Agent Path')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-xs bg-emerald-500/20 border border-amber-400/40 inline-block" />
            <span>{t('Vùng tin cậy 95%', '95% Confidence Cone')}</span>
          </span>
          {showScenarios && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 border-t border-dotted border-emerald-400/80 inline-block" />
              <span>{t('Kịch bản Bull / Bear', 'Bull / Bear Envelope')}</span>
            </span>
          )}
        </div>

        {syncedForecast && onOpenPriceAlert && (
          <button
            type="button"
            onClick={() =>
              onOpenPriceAlert({
                symbol,
                condition:
                  syncedForecast.expectedTargetPrice >= syncedForecast.currentPrice ? 'ABOVE' : 'BELOW',
                targetPrice: syncedForecast.expectedTargetPrice,
                suggestedSide:
                  syncedForecast.expectedTargetPrice >= syncedForecast.currentPrice ? 'LONG' : 'SHORT',
                note: t(
                  `Mục tiêu AI Price Forecast (+${syncedForecast.horizonSteps} nến ${timeframe.toUpperCase()})`,
                  `AI Price Forecast Target (+${syncedForecast.horizonSteps} bars ${timeframe.toUpperCase()})`
                ),
              })
            }
            className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-medium whitespace-nowrap"
          >
            <BellPlus className="w-3.5 h-3.5" />
            <span>
              {t('Đặt cảnh báo tại Mục tiêu AI', 'Set Alert at AI Target')} ({formatPrice(syncedForecast.expectedTargetPrice)})
            </span>
          </button>
        )}
      </div>

      {/* D3 Chart Canvas */}
      <div
        ref={containerRef}
        className="relative w-full rounded-lg border border-stone-800/90 bg-[#0A0908] p-2 overflow-hidden"
      >
        {loading && !forecast && (
          <div className="h-[275px] flex items-center justify-center text-xs text-stone-400 nexus-skeleton rounded-md">
            {t('AI Agent đang phân tích dữ liệu lịch sử & tính toán quỹ đạo giá ngắn hạn...', 'AI Agent analyzing historical candles & computing short-term trajectory...')}
          </div>
        )}

        {loading && forecast && (forecast.symbol !== symbol || forecast.timeframe !== timeframe) && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0A0908]/75 backdrop-blur-[2px] text-xs font-medium text-amber-200">
            {t(`Đang tổng hợp nến lịch sử & dự báo giá AI cho ${symbol} (${timeframe.toUpperCase()})...`, `Synthesizing AI price forecast for ${symbol} (${timeframe.toUpperCase()})...`)}
          </div>
        )}

        {error && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-rose-200 bg-rose-950/30 rounded-lg border border-rose-500/35">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadForecast(symbol, timeframe, horizonSteps, true)}
              className="rounded-md border border-rose-400/40 bg-rose-900/40 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-800/50"
            >
              {t('Thử lại', 'Retry')}
            </button>
          </div>
        )}

        {syncedForecast && (
          <>
            <svg
              ref={svgRef}
              data-testid="d3-price-forecast-chart"
              role="img"
              aria-label={t(`Biểu đồ D3.js dự báo giá ngắn hạn AI Agent cho ${syncedForecast.symbol}`, `D3.js AI short-term price forecast chart for ${syncedForecast.symbol}`)}
              className="block w-full select-none"
            />

            {hovered && (
              <div
                data-testid="d3-price-forecast-tooltip"
                style={{
                  left:
                    hovered.x > hovered.width * 0.62
                      ? Math.max(8, hovered.x - 204)
                      : Math.min(hovered.width - 212, hovered.x + 12),
                  top: Math.max(10, Math.min(180, hovered.y - 38)),
                }}
                className="pointer-events-none absolute z-10 w-[198px] rounded-lg border border-stone-700 bg-[#0B1220]/95 px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm font-mono tabular-nums"
              >
                <div className="flex items-center justify-between text-stone-300">
                  <span>{formatStepOffset(hovered.point.stepIndex, syncedForecast.timeframe, locale)}</span>
                  <span className="text-stone-400">{formatAxisTime(hovered.point.timestamp, syncedForecast.timeframe, locale)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-stone-400">
                    {hovered.point.kind === 'HISTORICAL' ? t('Giá thực tế:', 'Actual Price:') : t('AI Dự phóng:', 'AI Projected:')}
                  </span>
                  <span
                    className={`font-bold ${
                      hovered.point.kind === 'HISTORICAL' ? 'text-orange-400' : 'text-emerald-300'
                    }`}
                  >
                    {formatPrice(hovered.point.price)}
                  </span>
                </div>
                {syncedForecast.currentPrice > 0 && (
                  <div className="mt-0.5 flex items-center justify-between text-[10px] text-stone-400">
                    <span>{t('Biến thiên:', 'Delta:')}</span>
                    <span
                      className={
                        hovered.point.price >= syncedForecast.currentPrice ? 'text-emerald-400' : 'text-rose-400'
                      }
                    >
                      {hovered.point.price >= syncedForecast.currentPrice ? '+' : ''}
                      {(((hovered.point.price - syncedForecast.currentPrice) / syncedForecast.currentPrice) * 100).toFixed(2)}%
                    </span>
                  </div>
                )}
                {hovered.point.kind === 'FORECAST' &&
                  hovered.point.lowerBand !== undefined &&
                  hovered.point.upperBand !== undefined && (
                    <div className="mt-0.5 flex items-center justify-between text-[10px] text-stone-400">
                      <span>{t('Vùng 95%:', '95% Range:')}</span>
                      <span>
                        {formatPrice(hovered.point.lowerBand)}–{formatPrice(hovered.point.upperBand)}
                      </span>
                    </div>
                  )}
              </div>
            )}
          </>
        )}
      </div>

      {/* AI Agent Thesis, Catalysts & Risks */}
      {forecast && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-5 rounded-lg border border-stone-800/80 bg-[#0A0908] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300 mb-1">
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>{t('Nhận định', 'Thesis')} · {td(forecast.agentTitle)}</span>
            </div>
            <p className="text-stone-300 leading-relaxed">{td(forecast.aiRationaleVi)}</p>
          </div>

          <div className="lg:col-span-4 rounded-lg border border-stone-800/80 bg-[#0A0908] p-3">
            <div className="font-semibold text-emerald-400 mb-1">{t('Động lực Dẫn dắt (Catalysts)', 'Key Bullish Catalysts')}</div>
            <ul className="space-y-1 text-stone-400">
              {forecast.catalysts.map((item, idx) => (
                <li key={idx} className="leading-snug">
                  · {td(item)}
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-3 rounded-lg border border-stone-800/80 bg-[#0A0908] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-amber-400 mb-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{t('Rủi ro Vô hiệu hóa', 'Invalidation Risks')}</span>
            </div>
            <ul className="space-y-1 text-stone-400">
              {forecast.risks.map((item, idx) => (
                <li key={idx} className="leading-snug">
                  · {td(item)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
};
