import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  Camera,
  CandlestickChart as CandlestickIcon,
  Maximize2,
  Minimize2,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  applyLiveTickToCandles,
  computeAnchoredLinearTrend,
  computeBollingerBands,
  computeCandlestickDomain,
  computeRSI14Series,
  computeVisibleSwingExtremes,
  detectRecentCandlestickPattern,
  detectUnmitigatedFVGs,
  formatChartAxisPrice,
} from '../engine/candlestick';
import { clampAxisBadgeY, formatCandleCountdown } from '../engine/chartLiveOverlay';
import { calcEMA } from '../engine/quant';
import { DataQualityReport, MarketTicker, OHLCV, ScannerRow, Timeframe } from '../engine/types';
import { useOnlineStatus, usePageVisibility } from '../hooks/usePWAInstall';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe, humanizeApiErrorMessage } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';
import { getSafeSvgPointerPos } from '../utils/svgPointer';
import { PriceFlashValue } from './PriceFlashValue';
import { CoinSearchPicker } from './CoinSearchPicker';

interface KlinesResponse {
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCV[];
  quality: DataQualityReport;
}

interface RealtimeCandlestickD3ChartProps {
  priceMap: Record<string, number>;
  btcTicker: MarketTicker | null;
  ethTicker: MarketTicker | null;
  scannerRows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
}

const MAJOR_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT'] as const;
const CHART_TIMEFRAMES: Array<{ id: Timeframe; label: string }> = [
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '4h', label: '4h' },
  { id: '1d', label: '1D' },
];

function formatAxisTickTime(ts: number, timeframe: Timeframe, locale: 'vi' | 'en'): string {
  const d = new Date(ts);
  const intl = locale === 'en' ? 'en-US' : 'vi-VN';
  if (timeframe === '1d') {
    return d.toLocaleDateString(intl, { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString(intl, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatCompactAxisPrice(v: number): string {
  return formatChartAxisPrice(v);
}

export const RealtimeCandlestickD3Chart: React.FC<RealtimeCandlestickD3ChartProps> = ({
  priceMap,
  btcTicker,
  ethTicker,
  scannerRows,
  onOpenCoin,
}) => {
  const { locale, t, fmtFullDateTime } = useLocale();
  const isOnline = useOnlineStatus();
  const isVisible = usePageVisibility();

  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [rawCandles, setRawCandles] = useState<OHLCV[]>([]);
  const [quality, setQuality] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [showBollinger, setShowBollinger] = useState<boolean>(false);
  const [showSmc, setShowSmc] = useState<boolean>(true);
  const [showRsiPane, setShowRsiPane] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [hoveredCandle, setHoveredCandle] = useState<{
    candle: OHLCV;
    ema9?: number;
    ema21?: number;
    rsi?: number | null;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(880);
  const lastRetryAtRef = useRef<number>(0);

  const hasCandlesRef = useRef(false);
  const requestSeqRef = useRef(0);
  useEffect(() => {
    hasCandlesRef.current = rawCandles.length > 0;
  }, [rawCandles.length]);

  const loadKlines = useCallback(async (sym: string, tf: Timeframe, silent = false) => {
    const reqId = ++requestSeqRef.current;
    if (!silent && !hasCandlesRef.current) setLoading(true);
    setError(null);
    try {
      const res = await fetchJsonSafe<KlinesResponse>(
        `/api/market/klines/${encodeURIComponent(sym)}?timeframe=${tf}&limit=84`,
        undefined,
        'Không thể tải dữ liệu biểu đồ nến thời gian thực'
      );
      if (reqId !== requestSeqRef.current) return;
      setRawCandles(res.candles || []);
      setQuality(res.quality || null);
    } catch (err) {
      if (reqId !== requestSeqRef.current) return;
      if (!hasCandlesRef.current) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối dữ liệu nến';
        setError(humanizeApiErrorMessage(msg, 0, 'Không thể tải dữ liệu biểu đồ nến'));
      }
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    hasCandlesRef.current = false;
    void loadKlines(selectedSymbol, timeframe, false);
    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void loadKlines(selectedSymbol, timeframe, true);
      }
    }, 30_000);
    return () => clearInterval(intervalId);
  }, [selectedSymbol, timeframe, loadKlines]);

  useEffect(() => {
    if (!isOnline || !isVisible || rawCandles.length > 0 || loading) return;
    const now = Date.now();
    if (now - lastRetryAtRef.current < 4_000) return;
    lastRetryAtRef.current = now;
    void loadKlines(selectedSymbol, timeframe, false);
  }, [isOnline, isVisible, rawCandles.length, loading, selectedSymbol, timeframe, loadKlines]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(300, Math.floor(el.clientWidth));
      setChartWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const liveTicker = useMemo(() => {
    if (selectedSymbol === 'BTCUSDT' && btcTicker) return btcTicker;
    if (selectedSymbol === 'ETHUSDT' && ethTicker) return ethTicker;
    return scannerRows.find((r) => r.ticker.symbol === selectedSymbol)?.ticker ?? null;
  }, [selectedSymbol, btcTicker, ethTicker, scannerRows]);

  const livePrice = priceMap[selectedSymbol] ?? liveTicker?.price;

  const liveCandles = useMemo(
    () => applyLiveTickToCandles(rawCandles, livePrice, timeframe),
    [rawCandles, livePrice, timeframe]
  );

  const visibleCount = chartWidth < 540 ? 40 : 64;
  const baseDomain = useMemo(
    () => computeCandlestickDomain(liveCandles, visibleCount),
    [liveCandles, visibleCount]
  );

  const { ema9Slice, ema21Slice, bbSlice, rsiSlice, trendChannel, fvgZones, latestPattern } = useMemo(() => {
    if (liveCandles.length === 0 || baseDomain.displayCandles.length === 0) {
      return {
        ema9Slice: [] as number[],
        ema21Slice: [] as number[],
        bbSlice: [],
        rsiSlice: [] as (number | null)[],
        trendChannel: null,
        fvgZones: [],
        latestPattern: null,
      };
    }
    const closes = liveCandles.map((c) => c.close);
    const len = baseDomain.displayCandles.length;
    return {
      ema9Slice: calcEMA(closes, 9).slice(-len),
      ema21Slice: calcEMA(closes, 21).slice(-len),
      bbSlice: computeBollingerBands(closes, 20, 2).slice(-len),
      rsiSlice: computeRSI14Series(closes, 14).slice(-len),
      trendChannel: computeAnchoredLinearTrend(baseDomain.displayCandles),
      fvgZones: detectUnmitigatedFVGs(baseDomain.displayCandles, 3),
      latestPattern: detectRecentCandlestickPattern(baseDomain.displayCandles),
    };
  }, [liveCandles, baseDomain.displayCandles]);

  const domain = useMemo(() => {
    if (!showBollinger || bbSlice.length === 0) return baseDomain;
    let min = baseDomain.minPrice;
    let max = baseDomain.maxPrice;
    for (const pt of bbSlice) {
      if (pt.upper !== null && pt.upper > max) max = pt.upper;
      if (pt.lower !== null && pt.lower < min) min = pt.lower;
    }
    const span = Math.max(1e-9, max - min);
    const pad = Math.max(span * 0.1, max * 0.0025);
    return {
      ...baseDomain,
      paddedMin: Math.max(0, min - pad),
      paddedMax: max + pad,
    };
  }, [baseDomain, showBollinger, bbSlice]);

  useEffect(() => {
    const svgEl = svgRef.current;
    const candles = domain.displayCandles;
    if (!svgEl || candles.length === 0) return;

    const isMobileChart = chartWidth < 540;
    const height = isFullscreen && typeof window !== 'undefined'
      ? Math.max(360, window.innerHeight - 230)
      : isMobileChart
      ? showRsiPane
        ? 355
        : 310
      : showRsiPane
      ? 410
      : 355;
    const margin = { top: 20, right: isMobileChart ? 68 : 76, bottom: 28, left: 8 };
    const innerW = Math.max(180, chartWidth - margin.left - margin.right);
    const innerH = Math.max(160, height - margin.top - margin.bottom);
    const rsiH = showRsiPane ? (isMobileChart ? 48 : 58) : 0;
    const rsiGap = showRsiPane ? 10 : 0;
    const volH = isMobileChart ? 40 : 48;
    const priceGap = 10;
    const priceH = Math.max(110, innerH - volH - priceGap - rsiH - rsiGap);
    const volTop = priceH + priceGap;
    const rsiTop = volTop + volH + rsiGap;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${chartWidth} ${height}`).attr('width', chartWidth).attr('height', height);

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const indices = candles.map((_, idx) => idx);
    const xScale = d3.scaleBand<number>().domain(indices).range([0, innerW]).padding(0.32);
    const yPriceScale = d3
      .scaleLinear()
      .domain([domain.paddedMin, domain.paddedMax])
      .nice()
      .range([priceH, 0]);
    const yVolScale = d3
      .scaleLinear()
      .domain([0, Math.max(1e-9, domain.maxVolume)])
      .range([volTop + volH, volTop]);

    const halfBand = xScale.bandwidth() / 2;

    // Horizontal Price Gridlines
    const yTicks = yPriceScale.ticks(isMobileChart ? 4 : 5);
    root
      .append('g')
      .selectAll('line')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yPriceScale(d))
      .attr('y2', (d) => yPriceScale(d))
      .attr('stroke', '#26211B')
      .attr('stroke-dasharray', '3,4')
      .attr('stroke-width', 1);

    // SMC Anchored Linear Regression Trend Channel
    if (showSmc && trendChannel) {
      const x1 = (xScale(trendChannel.startIndex) ?? 0) + halfBand;
      const x2 = (xScale(trendChannel.endIndex) ?? 0) + halfBand;
      const u1 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.upperStart)));
      const u2 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.upperEnd)));
      const l1 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.lowerStart)));
      const l2 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.lowerEnd)));
      const m1 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.startMid)));
      const m2 = Math.max(0, Math.min(priceH, yPriceScale(trendChannel.endMid)));

      const channelColor =
        trendChannel.direction === 'UP'
          ? '#10B981'
          : trendChannel.direction === 'DOWN'
          ? '#F43F5E'
          : '#F59E0B';
      const channelFill =
        trendChannel.direction === 'UP'
          ? 'rgba(16, 185, 129, 0.05)'
          : trendChannel.direction === 'DOWN'
          ? 'rgba(244, 63, 94, 0.05)'
          : 'rgba(245, 158, 11, 0.04)';

      root
        .append('polygon')
        .attr('points', `${x1},${u1} ${x2},${u2} ${x2},${l2} ${x1},${l1}`)
        .attr('fill', channelFill);

      root
        .append('line')
        .attr('x1', x1)
        .attr('x2', x2)
        .attr('y1', u1)
        .attr('y2', u2)
        .attr('stroke', channelColor)
        .attr('stroke-opacity', 0.4)
        .attr('stroke-dasharray', '4,4');

      root
        .append('line')
        .attr('x1', x1)
        .attr('x2', x2)
        .attr('y1', l1)
        .attr('y2', l2)
        .attr('stroke', channelColor)
        .attr('stroke-opacity', 0.4)
        .attr('stroke-dasharray', '4,4');

      root
        .append('line')
        .attr('x1', x1)
        .attr('x2', x2)
        .attr('y1', m1)
        .attr('y2', m2)
        .attr('stroke', channelColor)
        .attr('stroke-opacity', 0.55)
        .attr('stroke-dasharray', '2,4');
    }

    // SMC Unmitigated FVG Imbalance Zones
    if (showSmc && fvgZones.length > 0) {
      fvgZones.forEach((zone) => {
        const zx = xScale(zone.startIndex) ?? 0;
        const zyTop = Math.max(0, yPriceScale(zone.high));
        const zyBot = Math.min(priceH, yPriceScale(zone.low));
        const zh = Math.max(2, zyBot - zyTop);
        const zw = Math.max(12, innerW - zx);
        const fill =
          zone.side === 'BULLISH' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(244, 63, 94, 0.12)';
        const stroke =
          zone.side === 'BULLISH' ? 'rgba(52, 211, 153, 0.45)' : 'rgba(251, 113, 133, 0.45)';
        root
          .append('rect')
          .attr('x', zx)
          .attr('y', zyTop)
          .attr('width', zw)
          .attr('height', zh)
          .attr('fill', fill)
          .attr('stroke', stroke)
          .attr('stroke-width', 0.8)
          .attr('stroke-dasharray', '3,3');

        if (!isMobileChart && zh >= 10) {
          root
            .append('text')
            .attr('x', zx + 5)
            .attr('y', zyTop + 9)
            .attr('fill', zone.side === 'BULLISH' ? '#6EE7B7' : '#FDA4AF')
            .attr('font-size', '9px')
            .attr('font-weight', '600')
            .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
            .text(`FVG ${zone.sizePct}%`);
        }
      });
    }

    // Bollinger Bands (20, 2)
    if (showBollinger && bbSlice.length > 0) {
      const validBb = bbSlice
        .map((b, idx) => ({
          idx,
          upper: b.upper,
          middle: b.middle,
          lower: b.lower,
        }))
        .filter(
          (pt): pt is { idx: number; upper: number; middle: number; lower: number } =>
            pt.upper !== null && pt.middle !== null && pt.lower !== null
        );

      if (validBb.length > 1) {
        const areaGen = d3
          .area<{ idx: number; upper: number; lower: number }>()
          .x((d) => (xScale(d.idx) ?? 0) + halfBand)
          .y0((d) => yPriceScale(d.upper))
          .y1((d) => yPriceScale(d.lower))
          .curve(d3.curveMonotoneX);

        root
          .append('path')
          .datum(validBb)
          .attr('fill', 'rgba(56, 189, 248, 0.08)')
          .attr('d', areaGen);

        const bbLine = (key: 'upper' | 'middle' | 'lower', opacity: number, dash: string | null) => {
          const gen = d3
            .line<{ idx: number; upper: number; middle: number; lower: number }>()
            .x((d) => (xScale(d.idx) ?? 0) + halfBand)
            .y((d) => yPriceScale(d[key]))
            .curve(d3.curveMonotoneX);
          const p = root
            .append('path')
            .datum(validBb)
            .attr('fill', 'none')
            .attr('stroke', '#38BDF8')
            .attr('stroke-width', 1.1)
            .attr('opacity', opacity)
            .attr('d', gen);
          if (dash) p.attr('stroke-dasharray', dash);
        };

        bbLine('upper', 0.65, null);
        bbLine('middle', 0.45, '3,3');
        bbLine('lower', 0.65, null);
      }
    }

    // Subtle divider between Price plot and Volume subplot
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', volTop - 4)
      .attr('y2', volTop - 4)
      .attr('stroke', '#26211B')
      .attr('stroke-width', 1);

    // Volume Bars
    root
      .append('g')
      .attr('data-testid', 'd3-candlestick-volume')
      .selectAll('rect')
      .data(candles)
      .enter()
      .append('rect')
      .attr('x', (_d, i) => xScale(i) ?? 0)
      .attr('y', (d) => yVolScale(d.volume))
      .attr('width', Math.max(2, xScale.bandwidth()))
      .attr('height', (d) => Math.max(1, volTop + volH - yVolScale(d.volume)))
      .attr('fill', (d) => (d.close >= d.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)'))
      .attr('rx', 1);

    // Candlesticks: Wicks + Bodies
    const candleGroup = root
      .append('g')
      .attr('data-testid', 'd3-candlestick-bars')
      .selectAll('g.candle-item')
      .data(candles)
      .enter()
      .append('g')
      .attr('class', 'candle-item');

    candleGroup
      .append('line')
      .attr('x1', (_d, i) => (xScale(i) ?? 0) + halfBand)
      .attr('x2', (_d, i) => (xScale(i) ?? 0) + halfBand)
      .attr('y1', (d) => yPriceScale(d.high))
      .attr('y2', (d) => yPriceScale(d.low))
      .attr('stroke', (d) => (d.close >= d.open ? '#10B981' : '#F43F5E'))
      .attr('stroke-width', 1.35);

    candleGroup
      .append('rect')
      .attr('x', (_d, i) => xScale(i) ?? 0)
      .attr('y', (d) => yPriceScale(Math.max(d.open, d.close)))
      .attr('width', Math.max(2.5, xScale.bandwidth()))
      .attr('height', (d) =>
        Math.max(2, Math.abs(yPriceScale(d.open) - yPriceScale(d.close)))
      )
      .attr('fill', (d) => (d.close >= d.open ? '#10B981' : '#F43F5E'))
      .attr('rx', 1);

    // EMA 9 & EMA 21 Lines
    const buildEmaData = (arr: number[]) =>
      arr
        .map((value, idx) => ({ idx, value }))
        .filter((pt) => Number.isFinite(pt.value) && pt.value > 0);

    const emaLineGen = d3
      .line<{ idx: number; value: number }>()
      .x((d) => (xScale(d.idx) ?? 0) + halfBand)
      .y((d) => yPriceScale(d.value))
      .curve(d3.curveMonotoneX);

    const e9Pts = buildEmaData(ema9Slice);
    const e21Pts = buildEmaData(ema21Slice);

    if (e21Pts.length > 1) {
      root
        .append('path')
        .datum(e21Pts)
        .attr('fill', 'none')
        .attr('stroke', '#CBD5E1')
        .attr('stroke-width', 1.35)
        .attr('opacity', 0.8)
        .attr('d', emaLineGen);
    }
    if (e9Pts.length > 1) {
      root
        .append('path')
        .datum(e9Pts)
        .attr('fill', 'none')
        .attr('stroke', '#FBBF24')
        .attr('stroke-width', 1.55)
        .attr('opacity', 0.94)
        .attr('d', emaLineGen);
    }

    // Optional RSI(14) Sub-pane
    if (showRsiPane && rsiH > 0) {
      const yRsiScale = d3.scaleLinear().domain([0, 100]).range([rsiTop + rsiH, rsiTop]);
      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', rsiTop - 5)
        .attr('y2', rsiTop - 5)
        .attr('stroke', '#26211B')
        .attr('stroke-width', 1);

      root
        .append('rect')
        .attr('x', 0)
        .attr('y', yRsiScale(70))
        .attr('width', innerW)
        .attr('height', Math.max(1, yRsiScale(30) - yRsiScale(70)))
        .attr('fill', 'rgba(139, 92, 246, 0.05)');

      [70, 30].forEach((lvl) => {
        root
          .append('line')
          .attr('x1', 0)
          .attr('x2', innerW)
          .attr('y1', yRsiScale(lvl))
          .attr('y2', yRsiScale(lvl))
          .attr('stroke', '#44403C')
          .attr('stroke-dasharray', '2,3')
          .attr('stroke-width', 0.8);
      });

      const validRsi = rsiSlice
        .map((v, idx) => (v !== null && Number.isFinite(v) ? { idx, value: v } : null))
        .filter((pt): pt is { idx: number; value: number } => pt !== null);

      if (validRsi.length > 1) {
        const rsiLineGen = d3
          .line<{ idx: number; value: number }>()
          .x((d) => (xScale(d.idx) ?? 0) + halfBand)
          .y((d) => yRsiScale(d.value))
          .curve(d3.curveMonotoneX);

        root
          .append('path')
          .datum(validRsi)
          .attr('fill', 'none')
          .attr('stroke', '#A78BFA')
          .attr('stroke-width', 1.45)
          .attr('d', rsiLineGen);

        const lastRsiPt = validRsi[validRsi.length - 1];
        root
          .append('text')
          .attr('x', innerW + 5)
          .attr('y', yRsiScale(lastRsiPt.value) + 3)
          .attr('fill', lastRsiPt.value >= 70 ? '#FB7185' : lastRsiPt.value <= 30 ? '#34D399' : '#C4B5FD')
          .attr('font-size', '9.5px')
          .attr('font-weight', '600')
          .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
          .text(`RSI ${lastRsiPt.value.toFixed(0)}`);
      }
    }

    // Swing High & Low Markers
    const swing = computeVisibleSwingExtremes(candles);
    const highWord = locale === 'en' ? 'High' : 'Đỉnh';
    const lowWord = locale === 'en' ? 'Low' : 'Đáy';
    if (swing) {
      const hiX = (xScale(swing.highIndex) ?? 0) + halfBand;
      const hiY = Math.max(10, yPriceScale(swing.highPrice) - 5);
      const loX = (xScale(swing.lowIndex) ?? 0) + halfBand;
      const loY = Math.min(priceH - 3, yPriceScale(swing.lowPrice) + 11);
      root
        .append('text')
        .attr('x', hiX)
        .attr('y', hiY)
        .attr('text-anchor', hiX > innerW - 60 ? 'end' : hiX < 50 ? 'start' : 'middle')
        .attr('fill', '#6EE7B7')
        .attr('font-size', '10px')
        .attr('font-weight', '600')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(`${highWord} ${formatCompactAxisPrice(swing.highPrice)}`);
      root
        .append('text')
        .attr('x', loX)
        .attr('y', loY)
        .attr('text-anchor', loX > innerW - 60 ? 'end' : loX < 50 ? 'start' : 'middle')
        .attr('fill', '#FDA4AF')
        .attr('font-size', '10px')
        .attr('font-weight', '600')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(`${lowWord} ${formatCompactAxisPrice(swing.lowPrice)}`);
    }

    const last = domain.lastCandle;
    const livePriceY = last ? yPriceScale(last.close) : null;

    // Right Y-Axis
    const yAxis = d3
      .axisRight<number>(yPriceScale)
      .ticks(isMobileChart ? 4 : 5)
      .tickFormat((v) => formatCompactAxisPrice(v));

    const yAxisG = root.append('g').attr('transform', `translate(${innerW}, 0)`).call(yAxis);
    yAxisG.selectAll('path, line').attr('stroke', '#29241E');
    yAxisG
      .selectAll<SVGTextElement, number>('text')
      .attr('fill', '#A8A29E')
      .attr('font-size', '10.5px')
      .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
      .style('opacity', (d) =>
        livePriceY !== null && Math.abs(yPriceScale(d) - livePriceY) < 15 ? 0 : 1
      );

    // Live Price Horizontal Guide Line + Right-Axis Badge with Candle Countdown
    if (last) {
      const liveY = yPriceScale(last.close);
      const isUp = last.close >= last.open;
      const lineColor = isUp ? '#10B981' : '#F43F5E';
      const lastCandleX = (xScale(candles.length - 1) ?? 0) + halfBand;

      // Subtle glowing halo on live active candle close
      root
        .append('circle')
        .attr('cx', lastCandleX)
        .attr('cy', liveY)
        .attr('r', 7)
        .attr('fill', lineColor)
        .attr('fill-opacity', 0.24);
      root
        .append('circle')
        .attr('cx', lastCandleX)
        .attr('cy', liveY)
        .attr('r', 2.8)
        .attr('fill', lineColor)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.2);

      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', liveY)
        .attr('y2', liveY)
        .attr('stroke', lineColor)
        .attr('stroke-width', 1)
        .attr('stroke-dasharray', '4,3')
        .attr('opacity', 0.85);

      const clampedBadgeY = clampAxisBadgeY(liveY, priceH, 28);
      const tagG = root
        .append('g')
        .attr('data-testid', 'candlestick-live-axis-pill')
        .attr('transform', `translate(${innerW + 1}, ${clampedBadgeY - 14})`);
      tagG
        .append('rect')
        .attr('width', margin.right - 2)
        .attr('height', 28)
        .attr('rx', 3)
        .attr('fill', lineColor)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.2);
      tagG
        .append('text')
        .attr('x', 6)
        .attr('y', 12)
        .attr('text-anchor', 'start')
        .attr('fill', '#041016')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(formatCompactAxisPrice(last.close));
      tagG
        .append('text')
        .attr('data-testid', 'candlestick-countdown')
        .attr('x', 6)
        .attr('y', 23.5)
        .attr('text-anchor', 'start')
        .attr('fill', '#041016')
        .attr('fill-opacity', 0.85)
        .attr('font-size', '9px')
        .attr('font-weight', '600')
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(formatCandleCountdown(last.time, timeframe));
    }

    // Bottom Time Axis (sparse ticks, edge-safe)
    const desiredTicks = chartWidth < 540 ? 4 : 7;
    const step = Math.max(1, Math.floor(candles.length / desiredTicks));
    const tickIndices = indices.filter((idx) => idx % step === 0);

    const xAxis = d3
      .axisBottom<number>(xScale)
      .tickValues(tickIndices)
      .tickFormat((idx) => {
        const c = candles[idx];
        return c ? formatAxisTickTime(c.time, timeframe, locale) : '';
      });

    const xAxisG = root.append('g').attr('transform', `translate(0, ${innerH})`).call(xAxis);
    xAxisG.selectAll('path, line').attr('stroke', '#29241E');
    xAxisG
      .selectAll<SVGTextElement, number>('text')
      .attr('fill', '#78716C')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
      .attr('text-anchor', (idx) => {
        const xPos = (xScale(idx) ?? 0) + halfBand;
        return xPos < 24 ? 'start' : xPos > innerW - 24 ? 'end' : 'middle';
      });

    // Interactive Crosshair Overlay
    const crossV = root
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#94A3B8')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2,2')
      .style('opacity', 0);

    const crossH = root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('stroke', '#94A3B8')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2,2')
      .style('opacity', 0);

    const stepWidth = innerW / Math.max(1, candles.length);

    const handlePointerMove = (mx: number) => {
      const idx = Math.max(0, Math.min(candles.length - 1, Math.floor(mx / stepWidth)));
      const c = candles[idx];
      if (!c) return;
      const cx = (xScale(idx) ?? 0) + halfBand;
      const cy = yPriceScale(c.close);

      crossV.attr('x1', cx).attr('x2', cx).style('opacity', 0.8);
      crossH.attr('y1', cy).attr('y2', cy).style('opacity', 0.65);

      setHoveredCandle({
        candle: c,
        ema9: ema9Slice[idx],
        ema21: ema21Slice[idx],
        rsi: rsiSlice[idx],
        x: margin.left + cx,
        y: margin.top + cy,
        width: chartWidth,
      });
    };

    const handleSafePointerEvent = function (
      this: SVGRectElement,
      event: MouseEvent | TouchEvent | PointerEvent
    ) {
      const pos = getSafeSvgPointerPos(event, this, innerW);
      if (!pos) return;
      handlePointerMove(pos[0]);
    };

    root
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', handleSafePointerEvent)
      .on('touchstart', handleSafePointerEvent, { passive: true })
      .on('touchmove', handleSafePointerEvent, { passive: true })
      .on('mouseleave', () => {
        crossV.style('opacity', 0);
        crossH.style('opacity', 0);
        setHoveredCandle(null);
      });
  }, [
    domain,
    ema9Slice,
    ema21Slice,
    bbSlice,
    rsiSlice,
    trendChannel,
    fvgZones,
    showBollinger,
    showSmc,
    showRsiPane,
    isFullscreen,
    chartWidth,
    timeframe,
    locale,
  ]);

  // Lightweight 1-second candle countdown updater (updates only the SVG text node without redrawing chart)
  const lastCandleTime = domain.lastCandle?.time;
  useEffect(() => {
    if (!lastCandleTime || !svgRef.current) return;
    const updateCountdownText = () => {
      const el = svgRef.current?.querySelector('[data-testid="candlestick-countdown"]');
      if (el) {
        el.textContent = formatCandleCountdown(lastCandleTime, timeframe);
      }
    };
    updateCountdownText();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        updateCountdownText();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lastCandleTime, timeframe]);

  const handleExportPng = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const w = Number(svgEl.getAttribute('width') || chartWidth);
    const h = Number(svgEl.getAttribute('height') || 355);
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0A0908';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `NEXUS-${selectedSymbol}-${timeframe}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const activeOhlc = hoveredCandle?.candle ?? domain.lastCandle;
  const displayLivePrice = livePrice ?? domain.lastCandle?.close ?? 0;
  const change24h = liveTicker?.priceChange24hPct ?? domain.periodChangePct;
  const latestRsi = useMemo(
    () =>
      hoveredCandle?.rsi ??
      [...rsiSlice].reverse().find((v): v is number => v !== null && Number.isFinite(v)) ??
      null,
    [hoveredCandle, rsiSlice]
  );

  return (
    <section
      aria-label={t('Biểu đồ nến Candlestick D3.js thời gian thực', 'Real-time D3.js Candlestick Chart')}
      data-testid="d3-candlestick-section"
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#0A0908] p-4 sm:p-6 overflow-y-auto space-y-3.5'
          : 'rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-3.5'
      }
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CandlestickIcon className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('Biểu đồ Nến Thông minh Thời gian thực', 'Smart Real-Time Candlestick Chart')}
            </h3>
            <span className="font-mono text-xs text-emerald-400">
              · {selectedSymbol.replace('USDT', '/USDT')} ({timeframe})
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-base font-bold text-stone-50">
              <PriceFlashValue value={displayLivePrice} />
            </span>
            <span className={change24h >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {formatPct(change24h)} (24h)
            </span>
            {quality && (
              <span className="text-[11px] text-stone-400">
                {t('Nguồn', 'Source')}: {quality.source} · {domain.displayCandles.length}{' '}
                {t('nến', 'bars')}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Major Symbol Switcher */}
          <div
            className="flex items-center gap-1 overflow-x-auto max-w-full"
            role="group"
            aria-label={t('Chọn cặp tiền biểu đồ nến', 'Select candlestick pair')}
          >
            {MAJOR_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                data-testid={`candlestick-sym-${sym}`}
                aria-pressed={selectedSymbol === sym}
                onClick={() => setSelectedSymbol(sym)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-medium transition-colors min-h-[34px] whitespace-nowrap shrink-0 ${
                  selectedSymbol === sym
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'bg-[#0A0908] border border-stone-800 text-stone-400 hover:text-stone-100'
                }`}
              >
                {sym.replace('USDT', '')}
              </button>
            ))}
          </div>
          <CoinSearchPicker
            value={selectedSymbol}
            onChange={setSelectedSymbol}
            scannerRows={scannerRows}
            priceMap={priceMap}
            align="right"
            compact
            testId="candlestick-coin-picker"
            className="w-[155px] sm:w-[175px] shrink-0"
          />

          {/* Timeframe Switcher */}
          <div
            className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-0.5 shrink-0"
            role="group"
            aria-label={t('Chọn khung thời gian biểu đồ nến', 'Select chart timeframe')}
          >
            {CHART_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                data-testid={`candlestick-tf-${tf.id}`}
                aria-pressed={timeframe === tf.id}
                onClick={() => setTimeframe(tf.id)}
                className={`px-2 py-1 rounded text-[11px] font-mono font-medium min-h-[30px] whitespace-nowrap ${
                  timeframe === tf.id
                    ? 'bg-stone-800 text-amber-300'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          {/* Smart Quantitative Overlay Toggles */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="d3-toggle-smc"
              aria-pressed={showSmc}
              onClick={() => setShowSmc((v) => !v)}
              title={t('Bật/tắt SMC FVG & Kênh xu hướng hồi quy', 'Toggle SMC FVG & Trend Channel')}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-medium min-h-[34px] whitespace-nowrap ${
                showSmc
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>SMC</span>
            </button>

            <button
              type="button"
              data-testid="d3-toggle-bb"
              aria-pressed={showBollinger}
              onClick={() => setShowBollinger((v) => !v)}
              title="Bollinger Bands (20, 2)"
              className={`rounded-md border px-2 py-1.5 text-[11px] font-medium min-h-[34px] whitespace-nowrap ${
                showBollinger
                  ? 'border-sky-500/45 bg-sky-500/15 text-sky-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
            >
              BB
            </button>

            <button
              type="button"
              data-testid="d3-toggle-rsi"
              aria-pressed={showRsiPane}
              onClick={() => setShowRsiPane((v) => !v)}
              title={t('Bật/tắt chỉ báo động lượng RSI(14)', 'Toggle RSI(14) Sub-pane')}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-medium min-h-[34px] whitespace-nowrap ${
                showRsiPane
                  ? 'border-violet-500/45 bg-violet-500/15 text-violet-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              <span>RSI</span>
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              aria-label={t('Lưu ảnh biểu đồ PNG', 'Export chart PNG')}
              title={t('Lưu ảnh biểu đồ PNG', 'Export PNG')}
              className="inline-flex items-center justify-center rounded-md border border-stone-800 bg-[#0A0908] p-1.5 text-stone-300 hover:border-amber-500/45 hover:text-amber-200 min-h-[34px] min-w-[34px]"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? t('Thu nhỏ', 'Exit fullscreen') : t('Toàn màn hình', 'Fullscreen')}
              title={isFullscreen ? t('Thu nhỏ (Esc)', 'Exit fullscreen (Esc)') : t('Toàn màn hình', 'Fullscreen')}
              className="inline-flex items-center justify-center rounded-md border border-stone-800 bg-[#0A0908] p-1.5 text-stone-300 hover:border-amber-500/45 hover:text-amber-200 min-h-[34px] min-w-[34px]"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-amber-400" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void loadKlines(selectedSymbol, timeframe)}
              disabled={loading}
              aria-label={t('Làm mới biểu đồ nến', 'Refresh candlestick chart')}
              className="inline-flex items-center justify-center rounded-md border border-stone-700 bg-[#0A0908] p-1.5 text-stone-200 hover:bg-stone-800 disabled:opacity-50 min-h-[34px] min-w-[34px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Live OHLC + EMA + RSI + Pattern Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
        {activeOhlc ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-stone-300">{fmtFullDateTime(activeOhlc.time)}</span>
            <span>
              O: <strong className="text-stone-100">{formatPrice(activeOhlc.open)}</strong>
            </span>
            <span>
              H: <strong className="text-emerald-400">{formatPrice(activeOhlc.high)}</strong>
            </span>
            <span>
              L: <strong className="text-rose-400">{formatPrice(activeOhlc.low)}</strong>
            </span>
            <span>
              C:{' '}
              <strong className={activeOhlc.close >= activeOhlc.open ? 'text-emerald-400' : 'text-rose-400'}>
                {formatPrice(activeOhlc.close)}
              </strong>
            </span>
            <span className="text-amber-300">
              EMA9{' '}
              {(hoveredCandle?.ema9 ?? ema9Slice[ema9Slice.length - 1])
                ? formatPrice(hoveredCandle?.ema9 ?? ema9Slice[ema9Slice.length - 1])
                : '—'}
            </span>
            <span className="text-stone-300">
              EMA21{' '}
              {(hoveredCandle?.ema21 ?? ema21Slice[ema21Slice.length - 1])
                ? formatPrice(hoveredCandle?.ema21 ?? ema21Slice[ema21Slice.length - 1])
                : '—'}
            </span>
            {latestRsi !== null && (
              <span
                className={
                  latestRsi >= 70
                    ? 'text-rose-400'
                    : latestRsi <= 30
                    ? 'text-emerald-400'
                    : 'text-violet-300'
                }
              >
                RSI14 {latestRsi.toFixed(1)}
              </span>
            )}
            {latestPattern && (
              <span
                className={
                  latestPattern.bias === 'BULLISH'
                    ? 'text-emerald-400'
                    : latestPattern.bias === 'BEARISH'
                    ? 'text-rose-400'
                    : 'text-amber-300'
                }
              >
                · {locale === 'en' ? latestPattern.labelEn : latestPattern.labelVi}
              </span>
            )}
          </div>
        ) : (
          <span>{t('Đang nạp chuỗi nến...', 'Loading candle series...')}</span>
        )}

        <button
          type="button"
          onClick={() => {
            if (isFullscreen) setIsFullscreen(false);
            onOpenCoin(selectedSymbol);
          }}
          className="font-sans text-amber-400 hover:text-amber-300 font-medium nexus-pressable whitespace-nowrap"
        >
          {t(`Phân tích sâu ${selectedSymbol.replace('USDT', '')} →`, `Deep Dive ${selectedSymbol.replace('USDT', '')} →`)}
        </button>
      </div>

      {/* Chart Container */}
      <div
        ref={containerRef}
        className="relative w-full rounded-lg border border-stone-800/90 bg-[#0A0908] p-2 overflow-hidden"
      >
        {loading && domain.displayCandles.length === 0 && (
          <div className="h-[280px] flex items-center justify-center text-xs text-stone-400 nexus-skeleton rounded-md">
            {t('Đang tải dữ liệu nến Candlestick thời gian thực...', 'Loading real-time candlestick data...')}
          </div>
        )}

        {error && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-rose-200 bg-rose-950/30 rounded-lg border border-rose-500/35">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadKlines(selectedSymbol, timeframe)}
              className="rounded-md border border-rose-400/40 bg-rose-900/40 px-3 py-1 text-xs font-medium text-rose-100 hover:bg-rose-800/50"
            >
              {t('Thử lại ngay', 'Retry')}
            </button>
          </div>
        )}

        {domain.displayCandles.length > 0 && (
          <>
            <svg
              ref={svgRef}
              data-testid="d3-candlestick-chart"
              role="img"
              aria-label={t(
                `Biểu đồ nến Candlestick D3.js thời gian thực cho ${selectedSymbol}`,
                `Real-time D3.js Candlestick chart for ${selectedSymbol}`
              )}
              className="block w-full select-none"
            />

            {hoveredCandle && (
              <div
                data-testid="d3-candlestick-tooltip"
                style={{
                  left:
                    hoveredCandle.x > hoveredCandle.width * 0.6
                      ? Math.max(8, hoveredCandle.x - 196)
                      : Math.min(hoveredCandle.width - 204, hoveredCandle.x + 12),
                  top: Math.max(10, Math.min(180, hoveredCandle.y - 32)),
                }}
                className="pointer-events-none absolute z-10 w-[188px] rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-[11px] font-mono tabular-nums shadow-xl backdrop-blur-sm space-y-0.5"
              >
                <div className="text-[10px] text-stone-400">
                  {fmtFullDateTime(hoveredCandle.candle.time)}
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Mở (O):', 'Open (O):')}</span>
                  <span className="text-stone-100">{formatPrice(hoveredCandle.candle.open)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Cao (H):', 'High (H):')}</span>
                  <span className="text-emerald-400">{formatPrice(hoveredCandle.candle.high)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Thấp (L):', 'Low (L):')}</span>
                  <span className="text-rose-400">{formatPrice(hoveredCandle.candle.low)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Đóng (C):', 'Close (C):')}</span>
                  <span
                    className={`font-bold ${
                      hoveredCandle.candle.close >= hoveredCandle.candle.open
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {formatPrice(hoveredCandle.candle.close)}
                  </span>
                </div>
                <div className="flex justify-between text-[10px] pt-0.5 border-t border-stone-800">
                  <span className="text-stone-400">{t('KL:', 'Vol:')}</span>
                  <span className="text-stone-200">
                    {hoveredCandle.candle.volume.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
