import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { CandlestickChart as CandlestickIcon, RefreshCw } from 'lucide-react';
import { applyLiveTickToCandles, computeCandlestickDomain } from '../engine/candlestick';
import { calcEMA } from '../engine/quant';
import { DataQualityReport, MarketTicker, OHLCV, ScannerRow, Timeframe } from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { formatFullDateTimeVi, formatPct, formatPrice } from '../utils/format';
import { PriceFlashValue } from './PriceFlashValue';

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

function formatAxisTickTime(ts: number, timeframe: Timeframe): string {
  const d = new Date(ts);
  if (timeframe === '1d') {
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatCompactAxisPrice(v: number): string {
  if (!Number.isFinite(v)) return '0';
  if (v >= 1000) return `$${Math.round(v).toLocaleString('en-US')}`;
  if (v >= 10) return `$${v.toFixed(2)}`;
  if (v >= 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(4)}`;
}

export const RealtimeCandlestickD3Chart: React.FC<RealtimeCandlestickD3ChartProps> = ({
  priceMap,
  btcTicker,
  ethTicker,
  scannerRows,
  onOpenCoin,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [rawCandles, setRawCandles] = useState<OHLCV[]>([]);
  const [quality, setQuality] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<{
    candle: OHLCV;
    ema9?: number;
    ema21?: number;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(880);

  const loadKlines = useCallback(async (sym: string, tf: Timeframe) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJsonSafe<KlinesResponse>(
        `/api/market/klines/${encodeURIComponent(sym)}?timeframe=${tf}&limit=84`,
        undefined,
        'Không thể tải dữ liệu biểu đồ nến thời gian thực'
      );
      setRawCandles(res.candles || []);
      setQuality(res.quality || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối dữ liệu nến');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKlines(selectedSymbol, timeframe);
    const intervalId = setInterval(() => {
      void loadKlines(selectedSymbol, timeframe);
    }, 30_000);
    return () => clearInterval(intervalId);
  }, [selectedSymbol, timeframe, loadKlines]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(300, Math.floor(el.clientWidth));
      setChartWidth(next);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
  const domain = useMemo(
    () => computeCandlestickDomain(liveCandles, visibleCount),
    [liveCandles, visibleCount]
  );

  const { ema9Slice, ema21Slice } = useMemo(() => {
    if (liveCandles.length === 0 || domain.displayCandles.length === 0) {
      return { ema9Slice: [] as number[], ema21Slice: [] as number[] };
    }
    const closes = liveCandles.map((c) => c.close);
    const e9 = calcEMA(closes, 9).slice(-domain.displayCandles.length);
    const e21 = calcEMA(closes, 21).slice(-domain.displayCandles.length);
    return { ema9Slice: e9, ema21Slice: e21 };
  }, [liveCandles, domain.displayCandles.length]);

  useEffect(() => {
    const svgEl = svgRef.current;
    const candles = domain.displayCandles;
    if (!svgEl || candles.length === 0) return;

    const height = chartWidth < 540 ? 275 : 325;
    const margin = { top: 18, right: 72, bottom: 28, left: 10 };
    const innerW = Math.max(180, chartWidth - margin.left - margin.right);
    const innerH = Math.max(130, height - margin.top - margin.bottom);
    const priceH = Math.round(innerH * 0.76);
    const volTop = priceH + 10;
    const volH = Math.max(24, innerH - volTop);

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

    // Horizontal Price Gridlines
    const yTicks = yPriceScale.ticks(5);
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

    // Subtle divider between Price plot and Volume subplot
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', volTop - 4)
      .attr('y2', volTop - 4)
      .attr('stroke', '#26211B')
      .attr('stroke-width', 1);

    // Volume Bars (D3 data join)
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

    // Candlesticks: Wicks + Bodies (D3 data join)
    const candleGroup = root
      .append('g')
      .attr('data-testid', 'd3-candlestick-bars')
      .selectAll('g.candle-item')
      .data(candles)
      .enter()
      .append('g')
      .attr('class', 'candle-item');

    const halfBand = xScale.bandwidth() / 2;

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
        .attr('stroke', '#F59E0B')
        .attr('stroke-width', 1.4)
        .attr('opacity', 0.85)
        .attr('d', emaLineGen);
    }
    if (e9Pts.length > 1) {
      root
        .append('path')
        .datum(e9Pts)
        .attr('fill', 'none')
        .attr('stroke', '#F59E0B')
        .attr('stroke-width', 1.5)
        .attr('opacity', 0.92)
        .attr('d', emaLineGen);
    }

    // Right Y-Axis
    const yAxis = d3
      .axisRight<number>(yPriceScale)
      .ticks(5)
      .tickFormat((v) => formatCompactAxisPrice(v));

    const yAxisG = root.append('g').attr('transform', `translate(${innerW}, 0)`).call(yAxis);
    yAxisG.selectAll('path, line').attr('stroke', '#334155');
    yAxisG
      .selectAll('text')
      .attr('fill', '#94A3B8')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

    // Live Price Horizontal Guide Line + Right-Axis Badge (painted above Y-Axis ticks)
    const last = domain.lastCandle;
    if (last) {
      const liveY = yPriceScale(last.close);
      const isUp = last.close >= last.open;
      const lineColor = isUp ? '#10B981' : '#F43F5E';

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

      const tagG = root.append('g').attr('transform', `translate(${innerW + 1}, ${liveY - 9})`);
      tagG
        .append('rect')
        .attr('width', margin.right - 2)
        .attr('height', 18)
        .attr('rx', 3)
        .attr('fill', lineColor)
        .attr('stroke', '#0A0908')
        .attr('stroke-width', 1.2);
      tagG
        .append('text')
        .attr('x', 7)
        .attr('y', 12.5)
        .attr('text-anchor', 'start')
        .attr('fill', '#041016')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .text(formatCompactAxisPrice(last.close));
    }

    // Bottom Time Axis (sparse ticks)
    const desiredTicks = chartWidth < 540 ? 4 : 7;
    const step = Math.max(1, Math.floor(candles.length / desiredTicks));
    const tickIndices = indices.filter((idx) => idx % step === 0);

    const xAxis = d3
      .axisBottom<number>(xScale)
      .tickValues(tickIndices)
      .tickFormat((idx) => {
        const c = candles[idx];
        return c ? formatAxisTickTime(c.time, timeframe) : '';
      });

    const xAxisG = root.append('g').attr('transform', `translate(0, ${innerH})`).call(xAxis);
    xAxisG.selectAll('path, line').attr('stroke', '#334155');
    xAxisG
      .selectAll('text')
      .attr('fill', '#94A3B8')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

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
        x: margin.left + cx,
        y: margin.top + cy,
        width: chartWidth,
      });
    };

    root
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', function (event: MouseEvent) {
        const [mx] = d3.pointer(event, this);
        handlePointerMove(mx);
      })
      .on('touchmove', function (event: TouchEvent) {
        const [mx] = d3.pointer(event, this);
        handlePointerMove(mx);
      })
      .on('mouseleave', () => {
        crossV.style('opacity', 0);
        crossH.style('opacity', 0);
        setHoveredCandle(null);
      });
  }, [domain, ema9Slice, ema21Slice, chartWidth, timeframe]);

  const activeOhlc = hoveredCandle?.candle ?? domain.lastCandle;
  const displayLivePrice = livePrice ?? domain.lastCandle?.close ?? 0;
  const change24h = liveTicker?.priceChange24hPct ?? domain.periodChangePct;

  return (
    <section
      aria-label="Biểu đồ nến Candlestick D3.js thời gian thực"
      data-testid="d3-candlestick-section"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-3.5"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CandlestickIcon className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-semibold text-stone-100">
              Biểu đồ Nến Candlestick Thời gian thực (D3.js)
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
                Nguồn: {quality.source} · {domain.displayCandles.length} nến
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Major Symbol Switcher */}
          <div
            className="flex items-center gap-1 overflow-x-auto"
            role="group"
            aria-label="Chọn cặp tiền biểu đồ nến"
          >
            {MAJOR_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                data-testid={`candlestick-sym-${sym}`}
                aria-pressed={selectedSymbol === sym}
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

          {/* Timeframe Switcher */}
          <div
            className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label="Chọn khung thời gian biểu đồ nến"
          >
            {CHART_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                data-testid={`candlestick-tf-${tf.id}`}
                aria-pressed={timeframe === tf.id}
                onClick={() => setTimeframe(tf.id)}
                className={`px-2 py-1 rounded text-[11px] font-mono font-medium min-h-[30px] ${
                  timeframe === tf.id
                    ? 'bg-stone-800 text-amber-300'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadKlines(selectedSymbol, timeframe)}
            disabled={loading}
            aria-label="Làm mới biểu đồ nến"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 disabled:opacity-50 min-h-[34px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live OHLC + EMA Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
        {activeOhlc ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-stone-300">{formatFullDateTimeVi(activeOhlc.time)}</span>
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
            <span className="text-amber-300">EMA9</span>
            <span className="text-amber-400">EMA21</span>
          </div>
        ) : (
          <span>Đang nạp chuỗi nến...</span>
        )}

        <button
          type="button"
          onClick={() => onOpenCoin(selectedSymbol)}
          className="font-sans text-amber-400 hover:text-amber-300 font-medium nexus-pressable"
        >
          Phân tích sâu {selectedSymbol.replace('USDT', '')} →
        </button>
      </div>

      {/* Chart Container */}
      <div
        ref={containerRef}
        className="relative w-full rounded-lg border border-stone-800/90 bg-[#0A0908] p-2 overflow-hidden"
      >
        {loading && domain.displayCandles.length === 0 && (
          <div className="h-[280px] flex items-center justify-center text-xs text-stone-400 nexus-skeleton rounded-md">
            Đang tải dữ liệu nến Candlestick thời gian thực...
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
              Thử lại ngay
            </button>
          </div>
        )}

        {domain.displayCandles.length > 0 && (
          <>
            <svg
              ref={svgRef}
              data-testid="d3-candlestick-chart"
              role="img"
              aria-label={`Biểu đồ nến Candlestick D3.js thời gian thực cho ${selectedSymbol}`}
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
                className="pointer-events-none absolute z-10 w-[188px] rounded-lg border border-stone-700 bg-[#0B1220]/95 px-3 py-2 text-[11px] font-mono tabular-nums shadow-xl backdrop-blur-sm space-y-0.5"
              >
                <div className="text-[10px] text-stone-400">
                  {formatFullDateTimeVi(hoveredCandle.candle.time)}
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">Mở (O):</span>
                  <span className="text-stone-100">{formatPrice(hoveredCandle.candle.open)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">Cao (H):</span>
                  <span className="text-emerald-400">{formatPrice(hoveredCandle.candle.high)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">Thấp (L):</span>
                  <span className="text-rose-400">{formatPrice(hoveredCandle.candle.low)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">Đóng (C):</span>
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
                  <span className="text-stone-400">KL:</span>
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
