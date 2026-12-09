import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity, AlertTriangle, ArrowUpRight, Radio } from 'lucide-react';
import { EarlyAlphaLiveTickOverlay } from '../engine/earlyAlpha';
import { formatChartAxisPrice } from '../engine/candlestick';
import {
  buildRealtimeStreamSeries,
  computeRobustTickTelemetry,
  RealtimeStreamChartPoint,
  SmartEarlyWarningItem,
  SmartTickSample,
} from '../engine/smartEarlyWarning';
import { OHLCV, ScannerRow } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';
import { getSafeSvgPointerPos } from '../utils/svgPointer';

interface RealtimeEarlyWarningStreamChartProps {
  symbol: string;
  scannerRows: ScannerRow[];
  liveTicks?: Record<string, EarlyAlphaLiveTickOverlay>;
  tickSamples: SmartTickSample[];
  activeWarning?: SmartEarlyWarningItem | null;
  onOpenCoin: (symbol: string) => void;
}

interface KlinesResponse {
  candles?: OHLCV[];
}

export const RealtimeEarlyWarningStreamChart: React.FC<RealtimeEarlyWarningStreamChartProps> = ({
  symbol,
  scannerRows,
  liveTicks,
  tickSamples,
  activeWarning,
  onOpenCoin,
}) => {
  const { locale, t } = useLocale();
  const [klines, setKlines] = useState<OHLCV[]>([]);
  const [loadingKlines, setLoadingKlines] = useState<boolean>(true);
  const [hovered, setHovered] = useState<{
    point: RealtimeStreamChartPoint;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(640);
  const requestSeqRef = useRef(0);

  const loadAnchorKlines = useCallback(async (sym: string, silent = false) => {
    const reqId = ++requestSeqRef.current;
    if (!silent) setLoadingKlines(true);
    try {
      const res = await fetchJsonSafe<KlinesResponse>(
        `/api/market/klines/${encodeURIComponent(sym)}?timeframe=1m&limit=45`,
        undefined,
        'Không thể tải dữ liệu 1m thời gian thực'
      );
      if (reqId !== requestSeqRef.current) return;
      if (Array.isArray(res?.candles) && res.candles.length > 0) {
        setKlines(res.candles);
      } else {
        setKlines([]);
      }
    } catch {
      if (reqId !== requestSeqRef.current) return;
      if (!silent) setKlines([]);
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoadingKlines(false);
      }
    }
  }, []);

  useEffect(() => {
    setHovered(null);
    void loadAnchorKlines(symbol, false);
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void loadAnchorKlines(symbol, true);
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [symbol, loadAnchorKlines]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setChartWidth(Math.max(290, Math.floor(el.clientWidth)));
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const row = useMemo(
    () => scannerRows.find((r) => r.ticker.symbol === symbol),
    [scannerRows, symbol]
  );
  const liveOverlay = liveTicks?.[symbol];

  // Append latest live overlay if not already in tickSamples
  const mergedSamples = useMemo(() => {
    if (!liveOverlay || !Number.isFinite(liveOverlay.price) || liveOverlay.price <= 0) {
      return tickSamples;
    }
    const last = tickSamples[tickSamples.length - 1];
    const ts = liveOverlay.updatedAt ?? Date.now();
    if (last && Math.abs(ts - last.ts) < 500 && last.price === liveOverlay.price) {
      return tickSamples;
    }
    return [
      ...tickSamples,
      {
        ts,
        price: liveOverlay.price,
        velocity1mPct: liveOverlay.velocity1mPct,
        crossExchangeSpreadBps: liveOverlay.crossExchangeSpreadBps,
        consensusSources: liveOverlay.consensusSources,
        leadVenue: liveOverlay.leadVenue,
        venuePrices: liveOverlay.venuePrices,
      },
    ].slice(-72);
  }, [tickSamples, liveOverlay]);

  const series = useMemo(
    () => buildRealtimeStreamSeries(mergedSamples, klines, 150),
    [mergedSamples, klines]
  );

  const telemetry = useMemo(() => computeRobustTickTelemetry(mergedSamples), [mergedSamples]);

  const currentPrice =
    liveOverlay?.price ??
    mergedSamples[mergedSamples.length - 1]?.price ??
    row?.ticker.price ??
    series[series.length - 1]?.price ??
    0;

  const currentSpreadBps =
    liveOverlay?.crossExchangeSpreadBps ?? row?.ticker.crossExchangeSpreadBps ?? 0;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || series.length < 2) return;

    const isMobile = chartWidth < 500;
    const height = isMobile ? 310 : 340;
    const margin = { top: 16, right: isMobile ? 64 : 74, bottom: 26, left: 10 };
    const innerW = Math.max(160, chartWidth - margin.left - margin.right);
    const innerH = Math.max(180, height - margin.top - margin.bottom);

    const priceH = Math.round(innerH * 0.56);
    const gap1 = 14;
    const zH = Math.round(innerH * 0.22);
    const gap2 = 12;
    const spreadH = Math.max(36, innerH - priceH - gap1 - zH - gap2);

    const zTop = priceH + gap1;
    const spreadTop = zTop + zH + gap2;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg
      .attr('viewBox', `0 0 ${chartWidth} ${height}`)
      .attr('width', chartWidth)
      .attr('height', height);

    const defs = svg.append('defs');
    const areaGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-ew-price-area')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    areaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#F59E0B').attr('stop-opacity', 0.22);
    areaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#F59E0B').attr('stop-opacity', 0.01);

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const xExtent = d3.extent(series, (d) => d.ts) as [number, number];
    const xStart = xExtent[0];
    const xEnd = xExtent[1] > xStart ? xExtent[1] : xStart + 60_000;
    const xScale = d3.scaleTime().domain([new Date(xStart), new Date(xEnd)]).range([0, innerW]);

    const priceValues: number[] = [];
    for (const d of series) {
      priceValues.push(d.price, d.upper2Sigma, d.lower2Sigma);
      if (d.binancePrice) priceValues.push(d.binancePrice);
      if (d.bybitPrice) priceValues.push(d.bybitPrice);
      if (d.okxPrice) priceValues.push(d.okxPrice);
    }
    const pMinRaw = d3.min(priceValues) ?? 0;
    const pMaxRaw = d3.max(priceValues) ?? 1;
    const pSpan = Math.max(pMaxRaw * 0.0012, pMaxRaw - pMinRaw);
    const yPrice = d3
      .scaleLinear()
      .domain([Math.max(0, pMinRaw - pSpan * 0.14), pMaxRaw + pSpan * 0.14])
      .range([priceH, 0]);

    const zMax = Math.max(3.2, d3.max(series, (d) => Math.abs(d.zScore)) ?? 3.2);
    const yZ = d3.scaleLinear().domain([-zMax, zMax]).range([zTop + zH, zTop]);

    const spreadMax = Math.max(12, d3.max(series, (d) => d.spreadBps) ?? 12);
    const ySpread = d3
      .scaleLinear()
      .domain([0, Math.max(spreadMax * 1.18, 20)])
      .range([spreadTop + spreadH, spreadTop]);

    // Gridlines for Price pane
    const pTicks = yPrice.ticks(4);
    root
      .append('g')
      .selectAll('line')
      .data(pTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yPrice(d))
      .attr('y2', (d) => yPrice(d))
      .attr('stroke', '#26211B')
      .attr('stroke-dasharray', '2,4')
      .attr('stroke-width', 1);

    // Right Price Axis labels
    root
      .append('g')
      .attr('transform', `translate(${innerW + 6}, 0)`)
      .selectAll('text')
      .data(pTicks)
      .enter()
      .append('text')
      .attr('x', 0)
      .attr('y', (d) => yPrice(d) + 3)
      .attr('fill', '#A8A29E')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => formatChartAxisPrice(d));

    // ±2σ Envelope Band
    const sigmaBand = d3
      .area<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y0((d) => yPrice(d.lower2Sigma))
      .y1((d) => yPrice(d.upper2Sigma))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(series)
      .attr('fill', 'rgba(245, 158, 11, 0.07)')
      .attr('d', sigmaBand);

    const upperLine = d3
      .line<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y((d) => yPrice(d.upper2Sigma))
      .curve(d3.curveMonotoneX);
    const lowerLine = d3
      .line<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y((d) => yPrice(d.lower2Sigma))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(series)
      .attr('fill', 'none')
      .attr('stroke', 'rgba(245, 158, 11, 0.28)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3,3')
      .attr('d', upperLine);

    root
      .append('path')
      .datum(series)
      .attr('fill', 'none')
      .attr('stroke', 'rgba(245, 158, 11, 0.28)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3,3')
      .attr('d', lowerLine);

    // Consensus Price Area & Stroke
    const priceArea = d3
      .area<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y0(priceH)
      .y1((d) => yPrice(d.price))
      .curve(d3.curveMonotoneX);
    root.append('path').datum(series).attr('fill', 'url(#nexus-ew-price-area)').attr('d', priceArea);

    const priceLine = d3
      .line<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y((d) => yPrice(d.price))
      .curve(d3.curveMonotoneX);
    root
      .append('path')
      .datum(series)
      .attr('fill', 'none')
      .attr('stroke', '#FBBF24')
      .attr('stroke-width', 2)
      .attr('d', priceLine);

    // Optional live venue overlay traces where available
    const drawVenueTrace = (
      accessor: (d: RealtimeStreamChartPoint) => number | undefined,
      color: string
    ) => {
      const venuePts = series.filter((d) => {
        const v = accessor(d);
        return typeof v === 'number' && Number.isFinite(v) && v > 0;
      });
      if (venuePts.length < 2) return;
      const lineGen = d3
        .line<RealtimeStreamChartPoint>()
        .x((d) => xScale(new Date(d.ts)))
        .y((d) => yPrice(accessor(d) as number))
        .curve(d3.curveLinear);
      root
        .append('path')
        .datum(venuePts)
        .attr('fill', 'none')
        .attr('stroke', color)
        .attr('stroke-opacity', 0.72)
        .attr('stroke-width', 1.15)
        .attr('d', lineGen);
    };
    drawVenueTrace((d) => d.bybitPrice, '#34D399');
    drawVenueTrace((d) => d.okxPrice, '#38BDF8');

    // Early Warning Markers plotted along price trajectory
    const markers = series.filter((d) => Boolean(d.marker));
    for (const pt of markers) {
      const cx = xScale(new Date(pt.ts));
      const cy = yPrice(pt.price);
      const isAnom = pt.marker?.isAnomaly;
      const fill = isAnom
        ? '#F59E0B'
        : pt.marker?.bias === 'LONG'
        ? '#10B981'
        : '#F43F5E';
      root
        .append('circle')
        .attr('cx', cx)
        .attr('cy', cy)
        .attr('r', 4)
        .attr('fill', fill)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.5);
    }

    // Latest live terminal point + price tag
    const lastPt = series[series.length - 1];
    const lastX = xScale(new Date(lastPt.ts));
    const lastY = yPrice(lastPt.price);
    root
      .append('circle')
      .attr('cx', lastX)
      .attr('cy', lastY)
      .attr('r', 4.5)
      .attr('fill', '#FBBF24')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.5);

    root
      .append('rect')
      .attr('x', innerW + 3)
      .attr('y', Math.max(0, Math.min(priceH - 16, lastY - 8)))
      .attr('width', margin.right - 5)
      .attr('height', 16)
      .attr('rx', 3)
      .attr('fill', '#D97706');
    root
      .append('text')
      .attr('x', innerW + 7)
      .attr('y', Math.max(11, Math.min(priceH - 5, lastY + 3.5)))
      .attr('fill', '#0A0908')
      .attr('font-size', '9.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(formatChartAxisPrice(lastPt.price));

    // Middle Pane: Velocity Z-Score Impulse Bars
    root
      .append('text')
      .attr('x', 2)
      .attr('y', zTop - 3)
      .attr('fill', '#A8A29E')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text('Z-Score Impulse (±2.15σ)');

    const zeroZ = yZ(0);
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', zeroZ)
      .attr('y2', zeroZ)
      .attr('stroke', '#292524')
      .attr('stroke-width', 1);

    for (const thresh of [2.15, -2.15]) {
      const ty = yZ(thresh);
      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', ty)
        .attr('y2', ty)
        .attr('stroke', thresh > 0 ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)')
        .attr('stroke-dasharray', '2,3')
        .attr('stroke-width', 1);
    }

    const barW = Math.max(2, Math.min(8, innerW / Math.max(12, series.length) - 1.5));
    root
      .append('g')
      .selectAll('rect')
      .data(series)
      .enter()
      .append('rect')
      .attr('x', (d) => xScale(new Date(d.ts)) - barW / 2)
      .attr('y', (d) => (d.zScore >= 0 ? yZ(d.zScore) : zeroZ))
      .attr('width', barW)
      .attr('height', (d) => Math.max(1, Math.abs(yZ(d.zScore) - zeroZ)))
      .attr('rx', 1)
      .attr('fill', (d) => {
        if (Math.abs(d.zScore) >= 2.15) {
          return d.zScore >= 0 ? '#10B981' : '#F43F5E';
        }
        return d.zScore >= 0 ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)';
      });

    root
      .append('text')
      .attr('x', innerW + 6)
      .attr('y', zeroZ + 3)
      .attr('fill', '#A8A29E')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(`${telemetry.velocityZScore > 0 ? '+' : ''}${telemetry.velocityZScore.toFixed(2)}σ`);

    // Bottom Pane: Cross-Venue Spread (bps)
    root
      .append('text')
      .attr('x', 2)
      .attr('y', spreadTop - 3)
      .attr('fill', '#A8A29E')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(t('Độ lệch liên sàn (bps)', 'Cross-Venue Spread (bps)'));

    const spreadArea = d3
      .area<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y0(spreadTop + spreadH)
      .y1((d) => ySpread(d.spreadBps))
      .curve(d3.curveStepAfter);
    root
      .append('path')
      .datum(series)
      .attr('fill', 'rgba(56, 189, 248, 0.16)')
      .attr('d', spreadArea);

    const spreadLine = d3
      .line<RealtimeStreamChartPoint>()
      .x((d) => xScale(new Date(d.ts)))
      .y((d) => ySpread(d.spreadBps))
      .curve(d3.curveStepAfter);
    root
      .append('path')
      .datum(series)
      .attr('fill', 'none')
      .attr('stroke', currentSpreadBps > 150 ? '#F43F5E' : '#38BDF8')
      .attr('stroke-width', 1.4)
      .attr('d', spreadLine);

    root
      .append('text')
      .attr('x', innerW + 6)
      .attr('y', spreadTop + spreadH / 2 + 3)
      .attr('fill', currentSpreadBps > 150 ? '#FB7185' : '#38BDF8')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(`${currentSpreadBps.toFixed(1)}bps`);

    // Bottom Time Axis
    const xAxis = d3
      .axisBottom(xScale)
      .ticks(isMobile ? 4 : 6)
      .tickFormat((d) =>
        new Date(d as Date).toLocaleTimeString(locale === 'en' ? 'en-US' : 'vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );
    const gx = root
      .append('g')
      .attr('transform', `translate(0,${innerH + 2})`)
      .call(xAxis);
    gx.select('.domain').attr('stroke', '#292524');
    gx.selectAll('line').attr('stroke', '#292524');
    gx.selectAll('text')
      .attr('fill', '#78716C')
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    // Interactive Crosshair Overlay
    const bisectTs = d3.bisector<RealtimeStreamChartPoint, number>((d) => d.ts).left;
    const crosshairLine = root
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', 'rgba(251, 191, 36, 0.5)')
      .attr('stroke-dasharray', '3,3')
      .style('display', 'none');

    root
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('pointermove', function (event: PointerEvent) {
        const pos = getSafeSvgPointerPos(event, this, innerW);
        if (!pos) return;
        const [mx] = pos;
        const hoveredDate = xScale.invert(mx).getTime();
        const idx = Math.min(series.length - 1, Math.max(0, bisectTs(series, hoveredDate, 1)));
        const d0 = series[idx - 1];
        const d1 = series[idx];
        const chosen =
          d0 && d1
            ? hoveredDate - d0.ts > d1.ts - hoveredDate
              ? d1
              : d0
            : d1 ?? d0;
        if (!chosen) return;
        const cx = xScale(new Date(chosen.ts));
        const cy = yPrice(chosen.price);
        crosshairLine.attr('x1', cx).attr('x2', cx).style('display', null);
        setHovered({ point: chosen, x: margin.left + cx, y: margin.top + cy, width: chartWidth });
      })
      .on('pointerleave', () => {
        crosshairLine.style('display', 'none');
        setHovered(null);
      });
  }, [series, chartWidth, locale, telemetry.velocityZScore, currentSpreadBps, t]);

  const timeFmt = (ts: number) =>
    new Date(ts).toLocaleTimeString(locale === 'en' ? 'en-US' : 'vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });

  return (
    <div
      data-testid="realtime-early-warning-stream-chart"
      className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-3.5 sm:p-4 flex flex-col justify-between gap-3"
    >
      {/* Top Focused Pair Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-800/80 pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Radio className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-sm font-bold text-stone-100">{symbol.replace('USDT', '')}/USDT</span>
            <span className="font-mono tabular-nums text-sm font-bold text-amber-300">
              {currentPrice > 0 ? formatPrice(currentPrice) : '—'}
            </span>
            {row && (
              <span
                className={`font-mono tabular-nums text-xs font-semibold ${
                  row.ticker.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(row.ticker.priceChange24hPct)}
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-stone-400">
            <span>
              Z-Score:{' '}
              <strong
                className={
                  Math.abs(telemetry.velocityZScore) >= 2.15
                    ? telemetry.velocityZScore > 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                    : 'text-stone-200'
                }
              >
                {telemetry.velocityZScore > 0 ? '+' : ''}
                {telemetry.velocityZScore.toFixed(2)}σ
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              CUSUM:{' '}
              <strong className="text-stone-200">
                {telemetry.cusumMomentum > 0 ? '+' : ''}
                {telemetry.cusumMomentum.toFixed(2)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('Đệm Tick:', 'Buffer:')} {mergedSamples.length} ticks
            </span>
            {activeWarning && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    activeWarning.isAnomalyGuarded
                      ? 'text-amber-300 font-semibold'
                      : activeWarning.bias === 'LONG'
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {activeWarning.isAnomalyGuarded
                    ? t('Khóa Anomaly Guard', 'Anomaly Guarded')
                    : `${activeWarning.bias} ${activeWarning.compositeScore}/100`}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenCoin(symbol)}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-700/90 bg-[#12100E] px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 whitespace-nowrap shrink-0 min-h-[34px]"
        >
          <Activity className="w-3.5 h-3.5 text-amber-400" />
          <span>{t('Phân tích L2', 'Inspect L2')}</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* D3 SVG Canvas */}
      <div ref={containerRef} className="relative w-full min-h-[310px]">
        {series.length < 2 ? (
          <div className="flex h-[310px] flex-col items-center justify-center gap-2 text-xs text-stone-400">
            {loadingKlines ? (
              <span>{t(`Đang nạp luồng dữ liệu 1m & WS cho ${symbol}...`, `Loading 1m & live WS stream for ${symbol}...`)}</span>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <span>{t(`Chưa đủ điểm tick trực tiếp cho ${symbol}.`, `Insufficient live ticks buffered for ${symbol}.`)}</span>
              </>
            )}
          </div>
        ) : (
          <svg
            ref={svgRef}
            role="img"
            aria-label={t(`Biểu đồ cảnh báo sớm thời gian thực cho ${symbol}`, `Real-time early warning stream chart for ${symbol}`)}
            className="block w-full overflow-visible select-none"
          />
        )}

        {hovered && (
          <div
            style={{
              left: hovered.x > hovered.width * 0.62 ? Math.max(8, hovered.x - 210) : hovered.x + 12,
              top: 8,
            }}
            className="pointer-events-none absolute z-20 w-[198px] rounded-lg border border-stone-700 bg-[#12100E]/95 p-2.5 text-[11px] font-mono tabular-nums text-stone-200 shadow-xl backdrop-blur-sm space-y-1"
          >
            <div className="flex items-center justify-between text-stone-400 border-b border-stone-800 pb-1">
              <span>{timeFmt(hovered.point.ts)}</span>
              <span>{hovered.point.source === 'LIVE_TICK' ? 'WS LIVE' : '1m BAR'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">{t('Giá:', 'Price:')}</span>
              <span className="font-bold text-amber-300">{formatPrice(hovered.point.price)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">Z-Score:</span>
              <span
                className={
                  hovered.point.zScore >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'
                }
              >
                {hovered.point.zScore >= 0 ? '+' : ''}
                {hovered.point.zScore}σ
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-400">{t('Lệch sàn:', 'Spread:')}</span>
              <span className="text-sky-300">{hovered.point.spreadBps.toFixed(1)} bps</span>
            </div>
            {(hovered.point.binancePrice || hovered.point.bybitPrice || hovered.point.okxPrice) && (
              <div className="pt-1 border-t border-stone-800/80 text-[10px] text-stone-400 space-y-0.5">
                {hovered.point.binancePrice && <div>Binance: {formatPrice(hovered.point.binancePrice)}</div>}
                {hovered.point.bybitPrice && <div>Bybit: {formatPrice(hovered.point.bybitPrice)}</div>}
                {hovered.point.okxPrice && <div>OKX: {formatPrice(hovered.point.okxPrice)}</div>}
              </div>
            )}
            {hovered.point.marker && (
              <div className="pt-1 border-t border-stone-800/80 font-semibold text-amber-300">
                {hovered.point.marker.label}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Clean Unboxed Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-400 border-t border-stone-800/70 pt-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-amber-400 inline-block" />
          <span>{t('Giá Đồng thuận', 'Consensus Price')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t border-dashed border-amber-400/70 inline-block" />
          <span>{t('Dải ±2σ Động', 'Dynamic ±2σ Band')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" />
          <span>Bybit</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-0.5 bg-sky-400 inline-block" />
          <span>OKX</span>
        </span>
      </div>
    </div>
  );
};
