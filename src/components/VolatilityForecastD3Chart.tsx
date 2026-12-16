import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity, Gauge, RefreshCw, TrendingUp } from 'lucide-react';
import { formatChartAxisPrice } from '../engine/candlestick';
import {
  buildSpotOverlaySeries,
  clampAxisBadgeY,
  computeDomainWithLivePrice,
  resolveEffectiveLivePrice,
  shouldHideAxisTickNearPrice,
} from '../engine/chartLiveOverlay';
import {
  MarketTicker,
  ScannerRow,
  VolatilityForecastPoint,
  VolatilityForecastResult,
} from '../engine/types';
import { AppLocale } from '../i18n/translations';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';
import { getSafeSvgPointerPos } from '../utils/svgPointer';
import { PriceFlashValue } from './PriceFlashValue';

interface VolatilityForecastD3ChartProps {
  symbol?: string;
  embedded?: boolean;
  livePrice?: number;
  priceMap?: Record<string, number>;
  btcTicker?: MarketTicker | null;
  ethTicker?: MarketTicker | null;
  scannerRows?: ScannerRow[];
  onSelectCoin?: (symbol: string) => void;
}

const FORECAST_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT'];

function formatClock(ts: number, locale: AppLocale): string {
  return new Date(ts).toLocaleTimeString(locale === 'en' ? 'en-US' : 'vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatOffsetLabel(offset: number, locale: AppLocale): string {
  if (offset === 0) return locale === 'en' ? 'Now (0h)' : 'Hiện tại (0h)';
  return offset > 0 ? `+${offset}h` : `${offset}h`;
}

export const VolatilityForecastD3Chart: React.FC<VolatilityForecastD3ChartProps> = ({
  symbol: propSymbol,
  embedded = false,
  livePrice,
  priceMap,
  btcTicker,
  ethTicker,
  scannerRows,
  onSelectCoin,
}) => {
  const { locale, t, td } = useLocale();
  const [selectedSymbol, setSelectedSymbol] = useState<string>(propSymbol || 'BTCUSDT');
  const [forecast, setForecast] = useState<VolatilityForecastResult | null>(null);
  const [showSpotOverlay, setShowSpotOverlay] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredPoint, setHoveredPoint] = useState<{
    point: VolatilityForecastPoint;
    x: number;
    y: number;
    width: number;
  } | null>(null);
  const lastAnimatedKeyRef = useRef<string>('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(860);

  useEffect(() => {
    if (propSymbol) {
      setSelectedSymbol(propSymbol);
    }
  }, [propSymbol]);

  const loadForecast = useCallback(
    async (sym: string, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const body = await fetchJsonSafe<VolatilityForecastResult>(
          `/api/market/volatility-forecast/${encodeURIComponent(sym)}${forceRefresh ? '?refresh=1' : ''}`,
          undefined,
          t('Không thể tải dữ liệu dự báo biến động 24h', 'Unable to load 24h volatility forecast')
        );
        setForecast(body);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('Lỗi kết nối máy chủ dự báo biến động', 'Volatility forecast server connection error'));
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    void loadForecast(selectedSymbol, false);
  }, [selectedSymbol, loadForecast]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.clientWidth));
      setChartWidth(next);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const liveResolution = useMemo(
    () =>
      resolveEffectiveLivePrice({
        symbol: selectedSymbol,
        livePrice,
        priceMap,
        btcTicker,
        ethTicker,
        scannerRows,
        fallbackPrice: forecast?.currentPrice,
      }),
    [selectedSymbol, livePrice, priceMap, btcTicker, ethTicker, scannerRows, forecast?.currentPrice]
  );
  const effectiveLivePrice = liveResolution.price;

  const spotOverlaySeries = useMemo(
    () =>
      forecast
        ? buildSpotOverlaySeries(forecast.historicalSeries, effectiveLivePrice)
        : [],
    [forecast, effectiveLivePrice]
  );

  const live24hPriceChangePct = useMemo(() => {
    if (selectedSymbol === 'BTCUSDT' && btcTicker && Number.isFinite(btcTicker.priceChange24hPct)) {
      return btcTicker.priceChange24hPct;
    }
    if (selectedSymbol === 'ETHUSDT' && ethTicker && Number.isFinite(ethTicker.priceChange24hPct)) {
      return ethTicker.priceChange24hPct;
    }
    const row = scannerRows?.find((r) => r.ticker.symbol === selectedSymbol);
    if (row && Number.isFinite(row.ticker.priceChange24hPct)) {
      return row.ticker.priceChange24hPct;
    }
    if (spotOverlaySeries.length >= 2 && spotOverlaySeries[0].price > 0) {
      const start = spotOverlaySeries[0].price;
      const end = effectiveLivePrice > 0 ? effectiveLivePrice : spotOverlaySeries[spotOverlaySeries.length - 1].price;
      return Number((((end - start) / start) * 100).toFixed(2));
    }
    return null;
  }, [selectedSymbol, btcTicker, ethTicker, scannerRows, spotOverlaySeries, effectiveLivePrice]);

  const combinedPoints = useMemo(() => {
    if (!forecast) return [] as VolatilityForecastPoint[];
    // Avoid duplicating hourOffset 0 in lookup bisect, keep FORECAST point at 0h so band renders smoothly
    const hist = forecast.historicalSeries.slice(0, -1);
    return [...hist, ...forecast.forecastSeries];
  }, [forecast]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !forecast || forecast.historicalSeries.length === 0 || forecast.forecastSeries.length === 0) {
      return;
    }

    const hasSpotOverlay = showSpotOverlay && spotOverlaySeries.length >= 2 && effectiveLivePrice > 0;
    const height = embedded ? 276 : 316;
    const rightMargin = hasSpotOverlay ? (chartWidth < 460 ? 60 : 66) : 20;
    const margin = { top: 22, right: rightMargin, bottom: 34, left: 46 };
    const innerW = Math.max(185, chartWidth - margin.left - margin.right);
    const innerH = Math.max(120, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${chartWidth} ${height}`).attr('width', chartWidth).attr('height', height);

    const defs = svg.append('defs');

    // Gradient for historical area fill
    const histAreaGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-vol-hist-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    histAreaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#D6D3D1').attr('stop-opacity', 0.22);
    histAreaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#D6D3D1').attr('stop-opacity', 0.01);

    // Gradient for AI forecast confidence band
    const bandGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-vol-band-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    bandGrad.append('stop').attr('offset', '0%').attr('stop-color', '#F59E0B').attr('stop-opacity', 0.25);
    bandGrad.append('stop').attr('offset', '100%').attr('stop-color', '#FB923C').attr('stop-opacity', 0.08);

    // Gradient for AI predicted line
    const aiLineGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-vol-ai-line')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '100%')
      .attr('y2', '0%');
    aiLineGrad.append('stop').attr('offset', '0%').attr('stop-color', '#FBBF24');
    aiLineGrad.append('stop').attr('offset', '100%').attr('stop-color', '#F59E0B');

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const allTimes = [
      ...forecast.historicalSeries.map((d) => d.timestamp),
      ...forecast.forecastSeries.map((d) => d.timestamp),
    ];
    const allVals = [
      ...forecast.historicalSeries.map((d) => d.volatilityPct),
      ...forecast.forecastSeries.map((d) => d.volatilityPct),
      ...forecast.forecastSeries.map((d) => d.upperBandPct ?? d.volatilityPct),
      ...forecast.forecastSeries.map((d) => d.lowerBandPct ?? d.volatilityPct),
    ];

    const xMin = d3.min(allTimes) ?? Date.now() - 24 * 3600_000;
    const xMax = d3.max(allTimes) ?? Date.now() + 24 * 3600_000;
    const yMinRaw = d3.min(allVals) ?? 10;
    const yMaxRaw = d3.max(allVals) ?? 80;
    const yPad = Math.max(4, (yMaxRaw - yMinRaw) * 0.16);

    const xScale = d3.scaleTime().domain([new Date(xMin), new Date(xMax)]).range([0, innerW]);
    const yScale = d3
      .scaleLinear()
      .domain([Math.max(0, yMinRaw - yPad * 0.7), yMaxRaw + yPad])
      .nice()
      .range([innerH, 0]);

    // Horizontal gridlines
    const yTicks = yScale.ticks(5);
    root
      .append('g')
      .attr('class', 'grid-y')
      .selectAll('line')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', '#26211B')
      .attr('stroke-dasharray', '3,4')
      .attr('stroke-width', 1);

    // Subtle shaded background for future forecast half (0h -> +24h)
    const nowAnchor = forecast.forecastSeries[0];
    const nowX = xScale(new Date(nowAnchor.timestamp));
    root
      .append('rect')
      .attr('x', nowX)
      .attr('y', 0)
      .attr('width', Math.max(0, innerW - nowX))
      .attr('height', innerH)
      .attr('fill', 'rgba(6, 182, 212, 0.04)');

    // Historical subtle under-area
    const histArea = d3
      .area<VolatilityForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0(innerH)
      .y1((d) => yScale(d.volatilityPct))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(forecast.historicalSeries)
      .attr('fill', 'url(#nexus-vol-hist-grad)')
      .attr('d', histArea);

    // AI confidence interval area (lowerBandPct .. upperBandPct)
    const bandArea = d3
      .area<VolatilityForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0((d) => yScale(d.lowerBandPct ?? d.volatilityPct))
      .y1((d) => yScale(d.upperBandPct ?? d.volatilityPct))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(forecast.forecastSeries)
      .attr('data-testid', 'd3-confidence-band')
      .attr('fill', 'url(#nexus-vol-band-grad)')
      .attr('stroke', 'rgba(245, 158, 11, 0.25)')
      .attr('stroke-width', 0.75)
      .attr('d', bandArea);

    // Historical Line (-24h -> 0h)
    const lineGen = d3
      .line<VolatilityForecastPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.volatilityPct))
      .curve(d3.curveMonotoneX);

    const histPath = root
      .append('path')
      .datum(forecast.historicalSeries)
      .attr('data-testid', 'd3-historical-line')
      .attr('fill', 'none')
      .attr('stroke', '#D6D3D1')
      .attr('stroke-width', 2.4)
      .attr('d', lineGen);

    const forecastPath = root
      .append('path')
      .datum(forecast.forecastSeries)
      .attr('data-testid', 'd3-forecast-line')
      .attr('fill', 'none')
      .attr('stroke', 'url(#nexus-vol-ai-line)')
      .attr('stroke-width', 2.8)
      .attr('stroke-dasharray', '6,4')
      .attr('d', lineGen);

    const animKey = `${forecast.symbol}-${forecast.generatedAt}-${showSpotOverlay ? 'spot' : 'vol'}`;
    const shouldAnimateIntro = lastAnimatedKeyRef.current !== animKey;
    if (shouldAnimateIntro) {
      lastAnimatedKeyRef.current = animKey;
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && shouldAnimateIntro) {
      const histNode = histPath.node();
      if (histNode && typeof histNode.getTotalLength === 'function') {
        const len = histNode.getTotalLength();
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

    // Optional Dual-Axis Real-Time Spot Price Overlay (-24h -> 0h + Live Horizontal Line + Right Y-Axis Pill)
    let yPriceScale: d3.ScaleLinear<number, number> | null = null;
    if (hasSpotOverlay) {
      const spotVals = spotOverlaySeries.map((pt) => pt.price);
      const minSpot = d3.min(spotVals) ?? effectiveLivePrice * 0.98;
      const maxSpot = d3.max(spotVals) ?? effectiveLivePrice * 1.02;
      const [pLo, pHi] = computeDomainWithLivePrice(minSpot, maxSpot, effectiveLivePrice, 0.14);
      yPriceScale = d3.scaleLinear().domain([pLo, pHi]).nice().range([innerH, 0]);

      const spotLineGen = d3
        .line<{ timestamp: number; price: number }>()
        .x((d) => xScale(new Date(d.timestamp)))
        .y((d) => (yPriceScale as d3.ScaleLinear<number, number>)(d.price))
        .curve(d3.curveMonotoneX);

      root
        .append('path')
        .datum(spotOverlaySeries)
        .attr('data-testid', 'd3-volatility-spot-line')
        .attr('fill', 'none')
        .attr('stroke', '#34D399')
        .attr('stroke-width', 2)
        .attr('stroke-opacity', 0.92)
        .attr('d', spotLineGen);

      const livePriceY = yPriceScale(effectiveLivePrice);
      const spotPositive = (live24hPriceChangePct ?? 0) >= 0;
      const badgeBg = spotPositive ? '#10B981' : '#F43F5E';

      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', livePriceY)
        .attr('y2', livePriceY)
        .attr('stroke', badgeBg)
        .attr('stroke-width', 1.1)
        .attr('stroke-dasharray', '4,3')
        .attr('opacity', 0.8);

      // Glowing live spot node at 0h
      root
        .append('circle')
        .attr('cx', nowX)
        .attr('cy', livePriceY)
        .attr('r', 8.5)
        .attr('fill', badgeBg)
        .attr('fill-opacity', 0.22);
      root
        .append('circle')
        .attr('cx', nowX)
        .attr('cy', livePriceY)
        .attr('r', 4)
        .attr('fill', badgeBg)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.8);

      // Right Price Y-Axis with tick collision guard
      const yPriceAxis = d3
        .axisRight<number>(yPriceScale)
        .ticks(4)
        .tickFormat((v) => formatChartAxisPrice(v));
      const yPriceAxisG = root.append('g').attr('transform', `translate(${innerW},0)`).call(yPriceAxis);
      yPriceAxisG.selectAll('path, line').attr('stroke', '#29241E');
      yPriceAxisG
        .selectAll<SVGTextElement, number>('text')
        .attr('fill', '#6EE7B7')
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .style('opacity', (d) =>
          shouldHideAxisTickNearPrice(
            (yPriceScale as d3.ScaleLinear<number, number>)(d),
            livePriceY,
            16
          )
            ? 0
            : 0.9
        );

      // Right-Axis Live Price Pill
      const clampedY = clampAxisBadgeY(livePriceY, innerH, 18);
      const pillW = Math.max(54, margin.right - 3);
      const tagG = root
        .append('g')
        .attr('data-testid', 'volatility-live-axis-pill')
        .attr('transform', `translate(${innerW + 2}, ${clampedY - 9})`);
      tagG
        .append('rect')
        .attr('width', pillW)
        .attr('height', 18)
        .attr('rx', 3)
        .attr('fill', badgeBg)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.2);
      tagG
        .append('text')
        .attr('x', 5)
        .attr('y', 12.5)
        .attr('text-anchor', 'start')
        .attr('fill', '#041016')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(formatChartAxisPrice(effectiveLivePrice));
    }

    // Vertical divider at 0h (Hiện tại)
    root
      .append('line')
      .attr('x1', nowX)
      .attr('x2', nowX)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#FBBF24')
      .attr('stroke-width', 1.25)
      .attr('stroke-dasharray', '4,3');

    root
      .append('text')
      .attr('x', nowX)
      .attr('y', -7)
      .attr('text-anchor', 'middle')
      .attr('fill', '#FBBF24')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .text(t('HIỆN TẠI (0h)', 'NOW (0h)'));

    // Anchor node at 0h
    root
      .append('circle')
      .attr('cx', nowX)
      .attr('cy', yScale(nowAnchor.volatilityPct))
      .attr('r', 4.5)
      .attr('fill', '#FBBF24')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 2);

    // Peak predicted marker (+Xh)
    const peakPoint = forecast.forecastSeries.find((p) => p.hourOffset === forecast.peakHourOffset);
    if (peakPoint) {
      const px = xScale(new Date(peakPoint.timestamp));
      const py = yScale(peakPoint.volatilityPct);
      root
        .append('circle')
        .attr('cx', px)
        .attr('cy', py)
        .attr('r', 4)
        .attr('fill', '#F59E0B')
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 2);

      const labelAnchor = px > innerW - 68 ? 'end' : 'start';
      const labelDx = px > innerW - 68 ? -8 : 8;
      root
        .append('text')
        .attr('x', px + labelDx)
        .attr('y', Math.max(12, py - 6))
        .attr('text-anchor', labelAnchor)
        .attr('fill', '#FBBF24')
        .attr('font-size', '10px')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .text(`${t('Đỉnh', 'Peak')} +${peakPoint.hourOffset}h (${peakPoint.volatilityPct.toFixed(1)}%)`);
    }

    // Axes
    const tickCountX = chartWidth < 540 ? 5 : 9;
    const xAxis = d3
      .axisBottom<Date>(xScale)
      .ticks(tickCountX)
      .tickFormat((d) => formatClock(d.getTime(), locale));

    const yAxis = d3
      .axisLeft<number>(yScale)
      .ticks(5)
      .tickFormat((v) => `${v}%`);

    const xAxisG = root
      .append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis);
    xAxisG.selectAll('path, line').attr('stroke', '#334155');
    xAxisG
      .selectAll('text')
      .attr('fill', '#CBD5E1')
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

    const yAxisG = root.append('g').call(yAxis);
    yAxisG.selectAll('path, line').attr('stroke', '#334155');
    yAxisG
      .selectAll('text')
      .attr('fill', '#CBD5E1')
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

    // Interactive hover layer (D3 bisector)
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

    const hoverSpotDot = root
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', '#34D399')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 2)
      .style('opacity', 0);

    const bisectTime = d3.bisector<VolatilityForecastPoint, number>((d) => d.timestamp).left;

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
        const cy = yScale(pt.volatilityPct);
        hoverGuide.attr('x1', cx).attr('x2', cx).style('opacity', 1);
        hoverDot
          .attr('cx', cx)
          .attr('cy', cy)
          .attr('fill', pt.kind === 'HISTORICAL' ? '#D6D3D1' : '#F59E0B')
          .style('opacity', 1);

        const ptPrice = pt.hourOffset === 0 && effectiveLivePrice > 0 ? effectiveLivePrice : pt.price;
        if (yPriceScale && typeof ptPrice === 'number' && ptPrice > 0 && pt.hourOffset <= 0) {
          hoverSpotDot.attr('cx', cx).attr('cy', yPriceScale(ptPrice)).style('opacity', 1);
        } else {
          hoverSpotDot.style('opacity', 0);
        }

        setHoveredPoint({
          point: pt.hourOffset === 0 && effectiveLivePrice > 0 ? { ...pt, price: effectiveLivePrice } : pt,
          x: margin.left + cx,
          y: margin.top + cy,
          width: chartWidth,
        });
      })
      .on('mouseleave', () => {
        hoverGuide.style('opacity', 0);
        hoverDot.style('opacity', 0);
        hoverSpotDot.style('opacity', 0);
        setHoveredPoint(null);
      });
  }, [
    forecast,
    chartWidth,
    embedded,
    combinedPoints,
    locale,
    t,
    showSpotOverlay,
    spotOverlaySeries,
    effectiveLivePrice,
    live24hPriceChangePct,
  ]);

  const regimeColor =
    forecast?.regimeLabel === 'BÙNG NỔ'
      ? 'text-rose-400'
      : forecast?.regimeLabel === 'BIẾN ĐỘNG CAO'
      ? 'text-amber-400'
      : forecast?.regimeLabel === 'NÉN BIẾN ĐỘNG'
      ? 'text-amber-300'
      : 'text-emerald-400';

  return (
    <section
      aria-label={t('Biểu đồ dự báo biến động giá 24 giờ D3.js', 'D3.js 24h Volatility Forecast Chart')}
      data-testid="d3-volatility-section"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('Dự báo Chỉ số Biến động Giá 24h (Volatility Index · D3.js & AI)', '24h Volatility Index Forecast (D3.js & AI)')}
            </h3>
            {forecast && (
              <span className="text-[11px] font-mono text-amber-300">
                · {forecast.sourceMode === 'GEMINI_AI_HYBRID' ? 'Gemini AI + Quant' : forecast.modelName}
              </span>
            )}
          </div>
          <p className="text-xs text-stone-400 mt-1">
            {t(
              'Đo lường biến động năm hóa thực tế 24h qua (-24h → 0h) kết hợp mô hình EWMA-Parkinson & AI dự báo 24h tới (0h → +24h).',
              'Realized annualized volatility over the past 24h (-24h → 0h) combined with EWMA-Parkinson & AI forecasting for the next 24h (0h → +24h).'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!propSymbol && (
            <div className="flex items-center gap-1 overflow-x-auto" role="group" aria-label={t('Chọn cặp coin dự báo biến động', 'Select pair for volatility forecast')}>
              {FORECAST_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSelectedSymbol(sym)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-medium transition-colors min-h-[34px] ${
                    selectedSymbol === sym
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                      : 'bg-[#0A0908] border border-stone-800 text-stone-400 hover:text-stone-100'
                  }`}
                >
                  {sym.replace('USDT', '')}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            data-testid="volatility-spot-overlay-toggle"
            onClick={() => setShowSpotOverlay((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap min-h-[34px] transition-colors ${
              showSpotOverlay
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
            }`}
          >
            {t('Lớp Giá Thực', 'Live Price Overlay')}
          </button>

          <button
            type="button"
            onClick={() => void loadForecast(selectedSymbol, true)}
            disabled={loading}
            aria-label={t('Làm mới dự báo biến động 24h', 'Refresh 24h volatility forecast')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50 min-h-[34px] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Làm mới dự báo', 'Refresh Forecast')}</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      {forecast && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400 flex items-center justify-between">
              <span>{t('Biến động hiện tại (0h)', 'Current Volatility (0h)')}</span>
              <span className="font-mono text-stone-500">{forecast.symbol.replace('USDT', '')}</span>
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-orange-400">
              {forecast.historicalSeries.length > 0 ? `${forecast.currentVolPct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[11px] font-mono text-stone-300 flex items-center gap-1.5">
              <span className="text-stone-400">{t('Giá:', 'Price:')}</span>
              <PriceFlashValue value={effectiveLivePrice} className="font-semibold text-emerald-300" />
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400">{t('Đỉnh dự báo 24h tới', '24h Forecast Peak')}</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-400">
              {forecast.forecastSeries.length > 0 ? `${forecast.peak24hVolPct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[11px] font-mono text-stone-400">
              {t('Mốc đỉnh dự kiến:', 'Projected Peak:')}{' '}
              {forecast.forecastSeries.length > 0 ? `+${forecast.peakHourOffset}h` : '—'}
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400">{t('Trung bình 24h tới vs 24h qua', 'Next 24h Avg vs Past 24h')}</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
              {forecast.forecastSeries.length > 0 ? `${forecast.avgForecastVolPct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[11px] font-mono text-stone-400">
              {t('Quá khứ 24h:', 'Past 24h:')}{' '}
              {forecast.historicalSeries.length > 0 ? `${forecast.historicalAvgVolPct.toFixed(1)}%` : '—'}
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
            <div className="text-stone-400">{t('Trạng thái Biến động', 'Volatility Regime')}</div>
            <div className={`mt-1 text-base font-bold ${forecast.historicalSeries.length > 0 ? regimeColor : 'text-stone-400'}`}>
              {forecast.historicalSeries.length > 0 ? td(forecast.regimeLabel) : t('Chưa đủ dữ liệu', 'Insufficient Data')}
            </div>
            <div className="text-[11px] font-mono text-stone-400">
              {forecast.dataQuality.candlesUsed} {t('nến 1h', '1h bars')} · {forecast.dataQuality.source}
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Spot Price Telemetry Bar */}
      {forecast && (
        <div
          data-testid="volatility-live-price-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/70 pb-2 text-xs font-mono tabular-nums"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] tracking-wider uppercase text-emerald-400 font-semibold">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
              {liveResolution.isLiveStream
                ? t('Giá thực tế Live (0h)', 'Live Spot (0h)')
                : t('Giá đóng nến (0h)', 'Spot Price (0h)')}
            </span>
            <PriceFlashValue value={effectiveLivePrice} className="text-sm sm:text-base font-bold text-stone-50" />
            {live24hPriceChangePct !== null && (
              <span
                className={`text-[11px] font-semibold ${
                  live24hPriceChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(live24hPriceChangePct)} (24h)
              </span>
            )}
          </div>
          <span className="text-[11px] text-stone-400">
            {t('Biên độ Vol:', 'Vol Spread:')} {forecast.currentVolPct.toFixed(1)}% → {forecast.peak24hVolPct.toFixed(1)}%
          </span>
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-stone-200 inline-block" />
            <span>{t('Thực tế 24h qua (-24h → 0h)', 'Realized Past 24h (-24h → 0h)')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-amber-400 inline-block" />
            <span>{t('AI Dự báo 24h tới (0h → +24h)', 'AI Forecast Next 24h (0h → +24h)')}</span>
          </span>
          {showSpotOverlay && (
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <span className="w-4 h-0.5 bg-emerald-400 inline-block" />
              <span>{t('Giá thực tế (-24h → Live)', 'Spot Price (-24h → Live)')}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-xs bg-amber-400/25 border border-amber-400/40 inline-block" />
            <span>{t('Vùng tin cậy (±1σ)', 'Confidence Band (±1σ)')}</span>
          </span>
        </div>

        {onSelectCoin && !propSymbol && (
          <button
            type="button"
            onClick={() => onSelectCoin(selectedSymbol)}
            className="text-amber-400 hover:text-amber-300 font-medium nexus-pressable"
          >
            {t(`Mở phân tích sâu ${selectedSymbol.replace('USDT', '')} →`, `Inspect ${selectedSymbol.replace('USDT', '')} →`)}
          </button>
        )}
      </div>

      {/* Chart Container */}
      <div
        ref={containerRef}
        className="relative w-full rounded-lg border border-stone-800/90 bg-[#0A0908] p-2 overflow-hidden"
      >
        {loading && !forecast && (
          <div className="h-[260px] flex items-center justify-center text-xs text-stone-400 nexus-skeleton rounded-md">
            {t('Đang tính toán chuỗi biến động lịch sử và tạo đường cong dự báo 24h...', 'Computing historical volatility series & generating 24h forecast curve...')}
          </div>
        )}

        {loading && forecast && forecast.symbol !== selectedSymbol && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0A0908]/75 backdrop-blur-[2px] text-xs font-medium text-amber-200">
            {t(`Đang tổng hợp dữ liệu & dự báo AI 24h cho ${selectedSymbol.replace('USDT', '')}...`, `Synthesizing 24h AI volatility forecast for ${selectedSymbol.replace('USDT', '')}...`)}
          </div>
        )}

        {error && (
          <div
            data-testid="d3-volatility-error"
            className="mb-2 flex flex-wrap items-center justify-between gap-2 p-3.5 text-xs text-rose-200 bg-rose-950/30 rounded-lg border border-rose-500/35"
          >
            <span className="leading-relaxed">{error}</span>
            <button
              type="button"
              onClick={() => void loadForecast(selectedSymbol, true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/40 bg-rose-900/40 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-800/50 transition-colors min-h-[36px]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('Thử lại ngay', 'Retry Now')}</span>
            </button>
          </div>
        )}

        {forecast && (forecast.historicalSeries.length === 0 || forecast.forecastSeries.length === 0) ? (
          <div
            data-testid="d3-volatility-empty"
            className="h-[240px] flex items-center justify-center text-xs text-stone-400 text-center px-4"
          >
            {td(forecast.aiRationaleVi)}
          </div>
        ) : forecast && (
          <>
            <svg
              ref={svgRef}
              data-testid="d3-volatility-chart"
              role="img"
              aria-label={t(`Biểu đồ đường D3.js dự báo chỉ số biến động 24 giờ cho ${forecast.symbol}`, `D3.js 24h volatility forecast chart for ${forecast.symbol}`)}
              className="block w-full select-none"
            />

            {hoveredPoint && (
              <div
                data-testid="d3-volatility-tooltip"
                style={{
                  left:
                    hoveredPoint.x > hoveredPoint.width * 0.62
                      ? Math.max(8, hoveredPoint.x - 196)
                      : Math.min(hoveredPoint.width - 204, hoveredPoint.x + 12),
                  top: Math.max(10, Math.min(180, hoveredPoint.y - 36)),
                }}
                className="pointer-events-none absolute z-10 w-[188px] rounded-lg border border-stone-700 bg-[#0B1220]/95 px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm"
              >
                <div className="flex items-center justify-between font-mono text-stone-300">
                  <span>{formatOffsetLabel(hoveredPoint.point.hourOffset, locale)}</span>
                  <span className="text-stone-400">{formatClock(hoveredPoint.point.timestamp, locale)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between font-mono tabular-nums">
                  <span className="text-stone-400">
                    {hoveredPoint.point.kind === 'HISTORICAL' ? t('Thực tế:', 'Realized:') : t('Dự báo AI:', 'AI Forecast:')}
                  </span>
                  <span
                    className={`font-bold ${
                      hoveredPoint.point.kind === 'HISTORICAL' ? 'text-orange-400' : 'text-amber-400'
                    }`}
                  >
                    {hoveredPoint.point.volatilityPct.toFixed(2)}%
                  </span>
                </div>
                {hoveredPoint.point.kind === 'FORECAST' &&
                  hoveredPoint.point.lowerBandPct !== undefined &&
                  hoveredPoint.point.upperBandPct !== undefined && (
                    <div className="mt-0.5 flex items-center justify-between font-mono tabular-nums text-[10px] text-stone-400">
                      <span>{t('Dải tin cậy:', 'Conf. Band:')}</span>
                      <span>
                        {hoveredPoint.point.lowerBandPct.toFixed(1)}% –{' '}
                        {hoveredPoint.point.upperBandPct.toFixed(1)}%
                      </span>
                    </div>
                  )}
                {hoveredPoint.point.price !== undefined && hoveredPoint.point.price > 0 && (
                  <div className="mt-0.5 flex items-center justify-between font-mono tabular-nums text-[10px] text-stone-400">
                    <span>{t('Giá đóng nến:', 'Close Price:')}</span>
                    <span>{formatPrice(hoveredPoint.point.price)}</span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* AI Quantitative Rationale & Drivers */}
      {forecast && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-7 rounded-lg border border-stone-800/80 bg-[#0A0908] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300 mb-1">
              <Gauge className="w-3.5 h-3.5 shrink-0" />
              <span>{t('Nhận định Mô hình Dự báo', 'Forecast Model Assessment')} ({forecast.modelName})</span>
            </div>
            <p className="text-stone-300 leading-relaxed">{td(forecast.aiRationaleVi)}</p>
          </div>
          <div className="lg:col-span-5 rounded-lg border border-stone-800/80 bg-[#0A0908] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-stone-200 mb-1">
              <Activity className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('Động lực Biến động chính', 'Key Volatility Drivers')}</span>
            </div>
            <ul className="space-y-1 text-stone-400">
              {forecast.drivers.map((drv, idx) => (
                <li key={idx} className="leading-snug">
                  · {td(drv)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
};
