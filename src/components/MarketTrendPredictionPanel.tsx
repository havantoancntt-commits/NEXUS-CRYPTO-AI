import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  ArrowRight,
  Compass,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatChartAxisPrice } from '../engine/candlestick';
import {
  clampAxisBadgeY,
  computeDomainWithLivePrice,
  resolveEffectiveLivePrice,
  shouldHideAxisTickNearPrice,
} from '../engine/chartLiveOverlay';
import {
  applyLivePriceToTrendPrediction,
  buildMarketTrendPrediction,
  HORIZON_SPEC,
} from '../engine/marketTrendPrediction';
import {
  GlobalMarketOverview,
  MacroContextSummary,
  MarketTicker,
  MarketTrendHorizon,
  MarketTrendPredictionResult,
  MarketTrendRegimePhase,
  ScannerRow,
  TrendHorizonPoint,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { fetchDirectKlines } from '../utils/directMarketFallback';
import { formatPct, formatPrice } from '../utils/format';
import { getSafeSvgPointerPos } from '../utils/svgPointer';
import { CoinSearchPicker } from './CoinSearchPicker';
import { PriceFlashValue } from './PriceFlashValue';

interface MarketTrendPredictionPanelProps {
  symbol?: string;
  allowSymbolSwitch?: boolean;
  priceMap?: Record<string, number>;
  btcTicker?: MarketTicker | null;
  ethTicker?: MarketTicker | null;
  scannerRows?: ScannerRow[];
  advancingPct?: number;
  global?: GlobalMarketOverview | null;
  macro?: MacroContextSummary | null;
  onOpenCoin?: (symbol: string) => void;
  onQuickDebate?: (symbol: string) => void;
}

const QUICK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];
const HORIZONS: MarketTrendHorizon[] = ['4H', '24H', '72H', '7D'];

function getRegimeLabel(phase: MarketTrendRegimePhase, locale: 'vi' | 'en'): string {
  switch (phase) {
    case 'TREND_CONTINUATION':
      return locale === 'en' ? 'Trend Continuation' : 'Tiếp diễn Xu hướng';
    case 'BREAKOUT_EXPANSION':
      return locale === 'en' ? 'Volatility Expansion' : 'Bùng nổ Sau Nén';
    case 'MEAN_REVERSION':
      return locale === 'en' ? 'Mean Reversion' : 'Hồi quy Về Cân bằng';
    case 'LIQUIDATION_SQUEEZE':
      return locale === 'en' ? 'Positioning Squeeze' : 'Ép Thanh lý Đòn bẩy';
    default:
      return locale === 'en' ? 'Range Equilibrium' : 'Tích lũy Biên độ';
  }
}

export const MarketTrendPredictionPanel: React.FC<MarketTrendPredictionPanelProps> = ({
  symbol: propSymbol = 'BTCUSDT',
  allowSymbolSwitch = true,
  priceMap,
  btcTicker,
  ethTicker,
  scannerRows,
  advancingPct,
  global,
  macro,
  onOpenCoin,
  onQuickDebate,
}) => {
  const { locale, t } = useLocale();
  const [selectedSymbol, setSelectedSymbol] = useState<string>(propSymbol);
  const [horizon, setHorizon] = useState<MarketTrendHorizon>('24H');
  const [rawPrediction, setRawPrediction] = useState<MarketTrendPredictionResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [hovered, setHovered] = useState<{
    point: TrendHorizonPoint;
    x: number;
    y: number;
    width: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(860);
  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    setSelectedSymbol(propSymbol);
  }, [propSymbol]);

  const activeSymbol = allowSymbolSwitch ? selectedSymbol : propSymbol;

  const loadPrediction = useCallback(
    async (sym: string, targetHorizon: MarketTrendHorizon, forceRefresh = false) => {
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      setRawPrediction((prev) => (prev && prev.symbol === sym ? prev : null));
      try {
        const res = await fetchJsonSafe<MarketTrendPredictionResult>(
          `/api/market/trend-prediction?symbol=${encodeURIComponent(sym)}&horizon=${targetHorizon}${
            forceRefresh ? '&refresh=1' : ''
          }`,
          undefined,
          t('Không thể tính toán dự đoán xu hướng thị trường', 'Unable to compute market trend prediction')
        );
        if (reqId === requestSeqRef.current) {
          setRawPrediction(res);
        }
      } catch (primaryErr) {
        // Pure client-side resilient computation from public exchange klines + current workspace state
        try {
          const spec = HORIZON_SPEC[targetHorizon];
          const [k15m, k1h, k4h, k1d] = await Promise.all([
            fetchDirectKlines(sym, '15m', spec.anchorTimeframe === '15m' ? 120 : 80).catch(() => null),
            fetchDirectKlines(sym, '1h', spec.anchorTimeframe === '1h' ? 120 : 90).catch(() => null),
            fetchDirectKlines(sym, '4h', spec.anchorTimeframe === '4h' ? 120 : 80).catch(() => null),
            fetchDirectKlines(sym, '1d', spec.anchorTimeframe === '1d' ? 120 : 80).catch(() => null),
          ]);
          const candlesByTf = {
            ...(k15m?.candles?.length ? { '15m': k15m.candles } : {}),
            ...(k1h?.candles?.length ? { '1h': k1h.candles } : {}),
            ...(k4h?.candles?.length ? { '4h': k4h.candles } : {}),
            ...(k1d?.candles?.length ? { '1d': k1d.candles } : {}),
          };
          if (Object.keys(candlesByTf).length === 0) {
            throw new Error('No direct klines available');
          }
          const row = scannerRows?.find((r) => r.ticker.symbol === sym);
          const ticker =
            sym === 'BTCUSDT' ? btcTicker ?? row?.ticker ?? null : sym === 'ETHUSDT' ? ethTicker ?? row?.ticker ?? null : row?.ticker ?? null;
          const anchorRes =
            spec.anchorTimeframe === '15m'
              ? k15m
              : spec.anchorTimeframe === '4h'
              ? k4h
              : spec.anchorTimeframe === '1d'
              ? k1d
              : k1h;
          const fallbackRes = buildMarketTrendPrediction({
            symbol: sym,
            horizon: targetHorizon,
            candlesByTf,
            livePrice: priceMap?.[sym] || ticker?.price,
            ticker,
            btcTicker,
            scannerRows,
            advancingPct,
            global,
            macro,
            source: `${anchorRes?.quality.source ?? 'Binance · Bybit'} · Edge Sync`,
            isStale: Boolean(anchorRes?.quality.isStale),
          });
          if (reqId === requestSeqRef.current) {
            setRawPrediction(fallbackRes);
            setError(null);
          }
        } catch {
          if (reqId === requestSeqRef.current) {
            setError(
              primaryErr instanceof Error
                ? primaryErr.message
                : t('Lỗi kết nối mô hình dự đoán xu hướng', 'Trend prediction connection error')
            );
          }
        }
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [advancingPct, btcTicker, ethTicker, global, macro, priceMap, scannerRows, t]
  );

  useEffect(() => {
    void loadPrediction(activeSymbol, horizon, false);
  }, [activeSymbol, horizon, loadPrediction]);

  const liveResolution = useMemo(
    () =>
      resolveEffectiveLivePrice({
        symbol: activeSymbol,
        priceMap,
        btcTicker,
        ethTicker,
        scannerRows,
        fallbackPrice: rawPrediction?.currentPrice,
      }),
    [activeSymbol, priceMap, btcTicker, ethTicker, scannerRows, rawPrediction?.currentPrice]
  );

  const syncedPrediction = useMemo(() => {
    if (!rawPrediction || rawPrediction.symbol !== activeSymbol) return null;
    return liveResolution.price > 0
      ? applyLivePriceToTrendPrediction(rawPrediction, liveResolution.price)
      : rawPrediction;
  }, [rawPrediction, activeSymbol, liveResolution.price]);

  const hasPredictionCanvas = Boolean(syncedPrediction);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const measured = Math.floor(el.getBoundingClientRect().width || el.clientWidth);
      if (measured > 0) {
        const clamped = Math.max(280, measured);
        setChartWidth((prev) => (prev !== clamped ? clamped : prev));
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', updateWidth);
    }
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [hasPredictionCanvas]);

  const combinedLookup = useMemo(() => {
    if (!syncedPrediction) return [] as TrendHorizonPoint[];
    const hist = syncedPrediction.historicalSeries.slice(0, -1);
    return [...hist, ...syncedPrediction.forecastSeries];
  }, [syncedPrediction]);

  // Render D3 interactive real-time trajectory + conformal confidence cone
  useEffect(() => {
    const svgEl = svgRef.current;
    const containerEl = containerRef.current;
    if (
      !svgEl ||
      !syncedPrediction ||
      syncedPrediction.historicalSeries.length === 0 ||
      syncedPrediction.forecastSeries.length < 2
    ) {
      return;
    }

    const domWidth = containerEl
      ? Math.floor(containerEl.getBoundingClientRect().width || containerEl.clientWidth)
      : 0;
    const renderWidth = Math.max(280, domWidth > 0 ? domWidth : chartWidth);
    const isCompact = renderWidth < 520;
    const height = isCompact ? 284 : 344;
    const rightMargin = isCompact ? 74 : 86;
    const margin = { top: 28, right: rightMargin, bottom: 32, left: isCompact ? 10 : 14 };
    const innerW = Math.max(160, renderWidth - margin.left - margin.right);
    const innerH = Math.max(140, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg
      .attr('viewBox', `0 0 ${renderWidth} ${height}`)
      .attr('width', renderWidth)
      .attr('height', height)
      .attr('preserveAspectRatio', 'xMidYMid meet')
      .style('width', '100%')
      .style('height', `${height}px`);

    const defs = svg.append('defs');

    // Conformal ±1σ inner gradient
    const innerBandGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-trend-band-1s')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '100%')
      .attr('y2', '0%');
    innerBandGrad.append('stop').attr('offset', '0%').attr('stop-color', '#F59E0B').attr('stop-opacity', 0.24);
    innerBandGrad.append('stop').attr('offset', '100%').attr('stop-color', '#F59E0B').attr('stop-opacity', 0.09);

    // Conformal ±2σ outer gradient
    const outerBandGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-trend-band-2s')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '100%')
      .attr('y2', '0%');
    outerBandGrad.append('stop').attr('offset', '0%').attr('stop-color', '#78716C').attr('stop-opacity', 0.14);
    outerBandGrad.append('stop').attr('offset', '100%').attr('stop-color', '#78716C').attr('stop-opacity', 0.04);

    // Historical subtle underfill
    const histFillGrad = defs
      .append('linearGradient')
      .attr('id', 'nexus-trend-hist-fill')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    histFillGrad.append('stop').attr('offset', '0%').attr('stop-color', '#E7E5E4').attr('stop-opacity', 0.13);
    histFillGrad.append('stop').attr('offset', '100%').attr('stop-color', '#E7E5E4').attr('stop-opacity', 0.0);

    const root = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const hist = syncedPrediction.historicalSeries;
    const fcst = syncedPrediction.forecastSeries;
    const allTimes = [...hist.map((d) => d.timestamp), ...fcst.map((d) => d.timestamp)];
    const allPrices: number[] = [];
    for (const d of hist) {
      allPrices.push(d.price);
      if (d.emaBaseline) allPrices.push(d.emaBaseline);
    }
    for (const d of fcst) {
      allPrices.push(d.price);
      if (d.upperSigma2) allPrices.push(d.upperSigma2);
      if (d.lowerSigma2) allPrices.push(d.lowerSigma2);
      if (d.bullPrice) allPrices.push(d.bullPrice);
      if (d.bearPrice) allPrices.push(d.bearPrice);
    }

    const xMin = d3.min(allTimes) ?? Date.now() - 24 * 3600_000;
    const xMax = d3.max(allTimes) ?? Date.now() + 24 * 3600_000;
    const yRawMin = d3.min(allPrices) ?? syncedPrediction.currentPrice * 0.96;
    const yRawMax = d3.max(allPrices) ?? syncedPrediction.currentPrice * 1.04;
    const [domMin, domMax] = computeDomainWithLivePrice(
      yRawMin,
      yRawMax,
      syncedPrediction.currentPrice,
      0.075
    );

    const xScale = d3.scaleTime().domain([new Date(xMin), new Date(xMax)]).range([0, innerW]);
    const yScale = d3.scaleLinear().domain([domMin, domMax]).range([innerH, 0]);

    const nowAnchorTs = fcst[0].timestamp;
    const nowX = xScale(new Date(nowAnchorTs));

    // Subtle forecast horizon canvas tint
    root
      .append('rect')
      .attr('x', nowX)
      .attr('y', 0)
      .attr('width', Math.max(0, innerW - nowX))
      .attr('height', innerH)
      .attr('fill', '#F59E0B')
      .attr('fill-opacity', 0.025);

    // Horizontal grid lines
    const yTicks = yScale.ticks(5);
    const liveY = yScale(syncedPrediction.currentPrice);

    root
      .append('g')
      .selectAll('line')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', '#26211B')
      .attr('stroke-dasharray', '2 3');

    // Right Y-axis ticks (auto-hidden when colliding with live price badge)
    const yAxisG = root.append('g').attr('transform', `translate(${innerW}, 0)`);
    yAxisG
      .append('line')
      .attr('x1', 0)
      .attr('x2', 0)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#29241E');

    for (const tickVal of yTicks) {
      const ty = yScale(tickVal);
      if (ty < 8 || ty > innerH - 8) continue;
      if (shouldHideAxisTickNearPrice(ty, liveY, 22)) continue;
      yAxisG
        .append('line')
        .attr('x1', 0)
        .attr('x2', 4)
        .attr('y1', ty)
        .attr('y2', ty)
        .attr('stroke', '#44403C');
      yAxisG
        .append('text')
        .attr('x', 8)
        .attr('y', ty + 4)
        .attr('fill', '#D6D3D1')
        .attr('font-size', isCompact ? 11 : 11.5)
        .attr('font-weight', 500)
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(formatChartAxisPrice(tickVal));
    }

    // Bottom X-axis timestamps (evenly balanced across history + forecast)
    const tickFractions = isCompact ? [0.14, 0.37, 0.64, 0.87] : [0.1, 0.27, 0.44, 0.63, 0.79, 0.93];
    const snapMs = horizon === '7D' ? 24 * 3600_000 : horizon === '72H' ? 3600_000 : 15 * 60_000;
    const xSpan = Math.max(1, xMax - xMin);
    const xTicks = tickFractions.map((frac) => {
      const rawTs = xMin + xSpan * frac;
      return new Date(Math.round(rawTs / snapMs) * snapMs);
    });
    const xAxisG = root.append('g').attr('transform', `translate(0, ${innerH})`);
    xAxisG
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', 0)
      .attr('y2', 0)
      .attr('stroke', '#29241E');

    let lastLabelX = -999;
    const minLabelGap = isCompact ? 52 : 76;
    for (const dt of xTicks) {
      const tx = xScale(dt);
      if (tx < 20 || tx > innerW - 20) continue;
      if (tx - lastLabelX < minLabelGap) continue;
      lastLabelX = tx;
      const label =
        horizon === '7D'
          ? dt.toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN', {
              day: '2-digit',
              month: '2-digit',
            })
          : horizon === '72H'
          ? `${dt.toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN', {
              day: '2-digit',
              month: '2-digit',
            })} ${String(dt.getHours()).padStart(2, '0')}h`
          : dt.toLocaleTimeString(locale === 'en' ? 'en-US' : 'vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            });
      xAxisG
        .append('line')
        .attr('x1', tx)
        .attr('x2', tx)
        .attr('y1', 0)
        .attr('y2', 4)
        .attr('stroke', '#44403C');
      xAxisG
        .append('text')
        .attr('x', tx)
        .attr('y', 19)
        .attr('text-anchor', 'middle')
        .attr('fill', '#A8A29E')
        .attr('font-size', isCompact ? 10.5 : 11)
        .attr('font-weight', 500)
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(label);
    }

    // Structural horizontal hairlines (Support / Resistance / Invalidation) — lines in background, badges queued for foreground layer
    const pendingStructuralTags: Array<{
      priceVal: number;
      strokeColor: string;
      tag: string;
      ly: number;
    }> = [];
    const placedTagYs: number[] = [];
    const queueStructuralLevel = (
      priceVal: number,
      strokeColor: string,
      tag: string,
      dash = '4 4'
    ) => {
      if (!Number.isFinite(priceVal) || priceVal <= domMin || priceVal >= domMax) return;
      const ly = yScale(priceVal);
      if (ly < 8 || ly > innerH - 8) return;
      root
        .append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', ly)
        .attr('y2', ly)
        .attr('stroke', strokeColor)
        .attr('stroke-opacity', 0.48)
        .attr('stroke-width', 1)
        .attr('stroke-dasharray', dash);

      const minGap = isCompact ? 24 : 20;
      const collides = placedTagYs.some((prevY) => Math.abs(prevY - ly) < minGap);
      if (!collides && Math.abs(ly - liveY) >= 14) {
        placedTagYs.push(ly);
        pendingStructuralTags.push({ priceVal, strokeColor, tag, ly });
      }
    };

    queueStructuralLevel(syncedPrediction.invalidationPrice, '#F43F5E', 'INV', '2 3');
    queueStructuralLevel(syncedPrediction.keyResistance, '#34D399', 'RES');
    queueStructuralLevel(syncedPrediction.keySupport, '#38BDF8', 'SUP');

    // Conformal ±2σ and ±1σ envelopes
    const area2Sigma = d3
      .area<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0((d) => yScale(d.lowerSigma2 ?? d.price))
      .y1((d) => yScale(d.upperSigma2 ?? d.price))
      .curve(d3.curveMonotoneX);

    root.append('path').datum(fcst).attr('d', area2Sigma).attr('fill', 'url(#nexus-trend-band-2s)');

    const area1Sigma = d3
      .area<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0((d) => yScale(d.lowerSigma1 ?? d.price))
      .y1((d) => yScale(d.upperSigma1 ?? d.price))
      .curve(d3.curveMonotoneX);

    root.append('path').datum(fcst).attr('d', area1Sigma).attr('fill', 'url(#nexus-trend-band-1s)');

    // Historical price fill + EMA21 + price line
    const histArea = d3
      .area<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y0(innerH)
      .y1((d) => yScale(d.price))
      .curve(d3.curveMonotoneX);

    root.append('path').datum(hist).attr('d', histArea).attr('fill', 'url(#nexus-trend-hist-fill)');

    const emaHist = hist.filter((d) => typeof d.emaBaseline === 'number' && Number.isFinite(d.emaBaseline));
    if (emaHist.length >= 2) {
      const emaLine = d3
        .line<TrendHorizonPoint>()
        .x((d) => xScale(new Date(d.timestamp)))
        .y((d) => yScale(d.emaBaseline as number))
        .curve(d3.curveMonotoneX);
      root
        .append('path')
        .datum(emaHist)
        .attr('fill', 'none')
        .attr('stroke', '#78716C')
        .attr('stroke-width', 1.2)
        .attr('stroke-dasharray', '3 3')
        .attr('d', emaLine);
    }

    const histLine = d3
      .line<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.price))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(hist)
      .attr('fill', 'none')
      .attr('stroke', '#E7E5E4')
      .attr('stroke-width', 2.2)
      .attr('d', histLine);

    // Bull & Bear scenario paths
    const bullLine = d3
      .line<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.bullPrice ?? d.price))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(fcst)
      .attr('fill', 'none')
      .attr('stroke', '#10B981')
      .attr('stroke-opacity', 0.8)
      .attr('stroke-width', 1.4)
      .attr('stroke-dasharray', '4 3')
      .attr('d', bullLine);

    const bearLine = d3
      .line<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.bearPrice ?? d.price))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(fcst)
      .attr('fill', 'none')
      .attr('stroke', '#F43F5E')
      .attr('stroke-opacity', 0.8)
      .attr('stroke-width', 1.4)
      .attr('stroke-dasharray', '4 3')
      .attr('d', bearLine);

    // Base trajectory line
    const baseLine = d3
      .line<TrendHorizonPoint>()
      .x((d) => xScale(new Date(d.timestamp)))
      .y((d) => yScale(d.price))
      .curve(d3.curveMonotoneX);

    root
      .append('path')
      .datum(fcst)
      .attr('fill', 'none')
      .attr('stroke', '#F59E0B')
      .attr('stroke-width', 2.6)
      .attr('d', baseLine);

    // NOW divider cursor
    root
      .append('line')
      .attr('x1', nowX)
      .attr('x2', nowX)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#F59E0B')
      .attr('stroke-opacity', 0.75)
      .attr('stroke-dasharray', '4 4');

    const nowLabelText = locale === 'en' ? 'NOW (0h)' : 'HIỆN TẠI (0h)';
    const nowLabelClampedX = Math.max(46, Math.min(innerW - 46, nowX));
    const nowPillW = nowLabelText.length * 6.5 + 14;
    const nowTagG = root
      .append('g')
      .attr('transform', `translate(${nowLabelClampedX - nowPillW / 2}, -23)`);
    nowTagG
      .append('rect')
      .attr('width', nowPillW)
      .attr('height', 18)
      .attr('rx', 3)
      .attr('fill', '#171411')
      .attr('stroke', '#F59E0B')
      .attr('stroke-opacity', 0.45)
      .attr('stroke-width', 0.9);
    nowTagG
      .append('text')
      .attr('x', nowPillW / 2)
      .attr('y', 12.5)
      .attr('text-anchor', 'middle')
      .attr('fill', '#FBBF24')
      .attr('font-size', 10)
      .attr('font-weight', 700)
      .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
      .text(nowLabelText);

    // Live spot horizontal line + high-contrast right-axis price pill
    const biasColor =
      syncedPrediction.predictedBias === 'BULLISH'
        ? '#10B981'
        : syncedPrediction.predictedBias === 'BEARISH'
        ? '#E11D48'
        : '#F59E0B';
    const livePillTextInk =
      syncedPrediction.predictedBias === 'NEUTRAL' ? '#09090B' : '#FFFFFF';

    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', liveY)
      .attr('y2', liveY)
      .attr('stroke', biasColor)
      .attr('stroke-opacity', 0.6)
      .attr('stroke-width', 1.2)
      .attr('stroke-dasharray', '3 3');

    const pillH = 22;
    const pillW = Math.max(66, rightMargin - 4);
    const badgeY = clampAxisBadgeY(liveY, innerH, pillH);
    const livePillG = root
      .append('g')
      .attr('transform', `translate(${innerW + 2}, ${badgeY - pillH / 2})`)
      .attr('data-testid', 'trend-live-axis-pill');
    livePillG
      .append('rect')
      .attr('width', pillW)
      .attr('height', pillH)
      .attr('rx', 4)
      .attr('fill', biasColor)
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.2);
    livePillG
      .append('text')
      .attr('x', 6)
      .attr('y', 15)
      .attr('fill', livePillTextInk)
      .attr('font-size', 11)
      .attr('font-weight', 700)
      .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
      .text(formatChartAxisPrice(syncedPrediction.currentPrice));

    // Anchor live node & terminal forecast dots + direct legible target callouts
    root
      .append('circle')
      .attr('cx', nowX)
      .attr('cy', liveY)
      .attr('r', 9)
      .attr('fill', biasColor)
      .attr('fill-opacity', 0.22);
    root
      .append('circle')
      .attr('cx', nowX)
      .attr('cy', liveY)
      .attr('r', 4.4)
      .attr('fill', biasColor)
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.8);

    const lastPt = fcst[fcst.length - 1];
    const termX = xScale(new Date(lastPt.timestamp));
    const placedEndpointYs: number[] = [];

    const drawTerminalCallout = (
      targetPrice: number,
      deltaPct: number,
      prefix: string,
      accent: string,
      textInk: string,
      priorityMinGap = 21
    ) => {
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) return;
      const rawY = yScale(targetPrice);
      const clampedY = clampAxisBadgeY(rawY, innerH, 18);
      if (placedEndpointYs.some((py) => Math.abs(py - clampedY) < priorityMinGap)) {
        return;
      }
      placedEndpointYs.push(clampedY);
      const signPct = `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`;
      const formattedPrice = formatChartAxisPrice(targetPrice);
      const labelStr = isCompact
        ? formattedPrice
        : `${prefix} ${formattedPrice} (${signPct})`;
      const boxW = labelStr.length * 6.3 + 12;
      const boxH = 18;
      const boxX = Math.max(nowX + 8, termX - boxW - 8);
      const g = root
        .append('g')
        .attr('transform', `translate(${boxX}, ${clampedY - boxH / 2})`);
      g.append('rect')
        .attr('width', boxW)
        .attr('height', boxH)
        .attr('rx', 3)
        .attr('fill', '#0A0908')
        .attr('fill-opacity', 0.94)
        .attr('stroke', accent)
        .attr('stroke-opacity', 0.55)
        .attr('stroke-width', 0.9);
      g.append('text')
        .attr('x', 6)
        .attr('y', 12.5)
        .attr('fill', textInk)
        .attr('font-size', isCompact ? 10 : 10.5)
        .attr('font-weight', 700)
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(labelStr);
    };

    root
      .append('circle')
      .attr('cx', termX)
      .attr('cy', yScale(lastPt.price))
      .attr('r', 4.4)
      .attr('fill', '#F59E0B')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.6);

    drawTerminalCallout(
      syncedPrediction.targetBasePrice,
      syncedPrediction.expectedDeltaPct,
      locale === 'en' ? 'Base' : 'Mục tiêu',
      '#F59E0B',
      '#FDE68A'
    );

    if (lastPt.bullPrice) {
      root
        .append('circle')
        .attr('cx', termX)
        .attr('cy', yScale(lastPt.bullPrice))
        .attr('r', 3.4)
        .attr('fill', '#10B981');
      drawTerminalCallout(
        syncedPrediction.targetBullPrice,
        syncedPrediction.bullDeltaPct,
        'Bull',
        '#10B981',
        '#6EE7B7'
      );
    }
    if (lastPt.bearPrice) {
      root
        .append('circle')
        .attr('cx', termX)
        .attr('cy', yScale(lastPt.bearPrice))
        .attr('r', 3.4)
        .attr('fill', '#F43F5E');
      drawTerminalCallout(
        syncedPrediction.targetBearPrice,
        syncedPrediction.bearDeltaPct,
        'Bear',
        '#F43F5E',
        '#FDA4AF'
      );
    }

    // Foreground structural level badges so opaque obsidian backing sits cleanly above price lines
    for (const st of pendingStructuralTags) {
      const labelText = `${st.tag} ${formatChartAxisPrice(st.priceVal)}`;
      const tagH = 18;
      const tagY = clampAxisBadgeY(st.ly, innerH, tagH);
      const tagW = labelText.length * 6.3 + 12;
      const tagG = root.append('g').attr('transform', `translate(4, ${tagY - tagH / 2})`);
      tagG
        .append('rect')
        .attr('width', tagW)
        .attr('height', tagH)
        .attr('rx', 3)
        .attr('fill', '#0A0908')
        .attr('fill-opacity', 0.95)
        .attr('stroke', st.strokeColor)
        .attr('stroke-opacity', 0.42)
        .attr('stroke-width', 0.85);
      tagG
        .append('text')
        .attr('x', 6)
        .attr('y', 12.5)
        .attr('fill', st.strokeColor)
        .attr('font-size', 10)
        .attr('font-weight', 600)
        .attr('font-family', 'JetBrains Mono, ui-monospace, monospace')
        .text(labelText);
    }

    // Hover / Touch crosshair & point lookup overlay
    const hoverLine = root
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#A8A29E')
      .attr('stroke-opacity', 0.55)
      .attr('stroke-dasharray', '2 2')
      .style('display', 'none');

    const hoverDot = root
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', '#FBBF24')
      .attr('stroke', '#0A0908')
      .attr('stroke-width', 1.8)
      .style('display', 'none');

    const bisectTs = d3.bisector<TrendHorizonPoint, number>((d) => d.timestamp).center;

    const inspectAtPointer = function (this: SVGRectElement, event: PointerEvent | TouchEvent) {
      if (combinedLookup.length === 0) return;
      const pos = getSafeSvgPointerPos(event, this, innerW);
      if (!pos) return;
      const [mx] = pos;
      const hoveredDate = xScale.invert(clampAxisBadgeY(mx, innerW, 2));
      const idx = Math.max(0, Math.min(combinedLookup.length - 1, bisectTs(combinedLookup, hoveredDate.getTime())));
      const pt = combinedLookup[idx];
      const px = xScale(new Date(pt.timestamp));
      const py = yScale(pt.price);
      hoverLine.attr('x1', px).attr('x2', px).style('display', null);
      hoverDot.attr('cx', px).attr('cy', py).style('display', null);
      setHovered({
        point: pt,
        x: margin.left + px,
        y: margin.top + py,
        width: renderWidth,
      });
    };

    root
      .append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('pointerdown', inspectAtPointer)
      .on('pointermove', inspectAtPointer)
      .on('touchmove', inspectAtPointer, { passive: true })
      .on('pointerleave', () => {
        hoverLine.style('display', 'none');
        hoverDot.style('display', 'none');
        setHovered(null);
      });
  }, [chartWidth, combinedLookup, horizon, locale, syncedPrediction]);

  const biasTone =
    syncedPrediction?.predictedBias === 'BULLISH'
      ? 'text-emerald-400'
      : syncedPrediction?.predictedBias === 'BEARISH'
      ? 'text-rose-400'
      : 'text-amber-300';

  const biasTitle =
    syncedPrediction?.predictedBias === 'BULLISH'
      ? t('XU HƯỚNG TĂNG (BULLISH)', 'BULLISH TREND')
      : syncedPrediction?.predictedBias === 'BEARISH'
      ? t('XU HƯỚNG GIẢM (BEARISH)', 'BEARISH TREND')
      : t('TÍCH LŨY / TRUNG TÍNH', 'NEUTRAL / RANGE');

  const tooltipLeftPx = hovered
    ? Math.max(8, Math.min(hovered.width - 208, hovered.x > hovered.width * 0.58 ? hovered.x - 210 : hovered.x + 14))
    : 0;

  return (
    <section
      data-testid="market-trend-prediction-panel"
      aria-label={t('Dự đoán Xu hướng Thị trường Thời gian thực', 'Real-Time Market Trend Prediction Engine')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-stone-800/80 pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base sm:text-lg font-bold text-stone-100">
              {t(
                `Dự đoán Xu hướng Thị trường AI (${activeSymbol.replace('USDT', '')}/USDT · ${horizon})`,
                `AI Market Trend Prediction (${activeSymbol.replace('USDT', '')}/USDT · ${horizon})`
              )}
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {syncedPrediction
              ? t(
                  `${syncedPrediction.dataQuality.source} · Hợp lưu ${syncedPrediction.timeframeAlignment.length} khung (15m–1D) · Hurst ${syncedPrediction.hurstExponent.toFixed(2)} · Độ rõ ${syncedPrediction.signalClarityScore}/100 · Kiểm định Walk-Forward`,
                  `${syncedPrediction.dataQuality.source} · ${syncedPrediction.timeframeAlignment.length}-TF Confluence (15m–1D) · Hurst ${syncedPrediction.hurstExponent.toFixed(2)} · Clarity ${syncedPrediction.signalClarityScore}/100 · Walk-Forward Verified`
                )
              : t(
                  'Đang tổng hợp nến đa khung, dòng tiền CVD, thanh khoản và kiểm định lịch sử...',
                  'Synthesizing multi-timeframe candles, CVD order flow, liquidity, and walk-forward validation...'
                )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Horizon Switcher */}
          <div
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label={t('Chọn khung thời gian dự đoán', 'Select prediction horizon')}
          >
            {HORIZONS.map((h) => (
              <button
                key={h}
                type="button"
                data-testid={`trend-horizon-${h}`}
                onClick={() => setHorizon(h)}
                className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                  horizon === h
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {h}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadPrediction(activeSymbol, horizon, true)}
            disabled={loading}
            data-testid="trend-refresh-btn"
            aria-label={t('Tính lại mô hình dự đoán xu hướng', 'Recalculate market trend prediction')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs text-stone-300 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 min-h-[36px] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t('Cập nhật', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {/* Coin Switcher + Full Market Search Picker */}
      {allowSymbolSwitch && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                data-testid={`trend-coin-${sym.replace('USDT', '')}`}
                onClick={() => setSelectedSymbol(sym)}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                  activeSymbol === sym
                    ? 'bg-amber-500/15 border border-amber-500/50 text-amber-200'
                    : 'bg-[#0A0908] border border-stone-800 text-stone-400 hover:text-stone-200'
                }`}
              >
                {sym.replace('USDT', '')}
              </button>
            ))}
            <CoinSearchPicker
              value={activeSymbol}
              onChange={setSelectedSymbol}
              scannerRows={scannerRows}
              priceMap={priceMap}
              compact
              testId="trend-coin-picker"
              className="w-[165px] sm:w-[190px] shrink-0"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {onOpenCoin && (
              <button
                type="button"
                onClick={() => onOpenCoin(activeSymbol)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
              >
                <span>{t(`Phân tích sâu ${activeSymbol.replace('USDT', '')}`, `Deep Analysis`)}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {onQuickDebate && (
              <button
                type="button"
                onClick={() => onQuickDebate(activeSymbol)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 whitespace-nowrap min-h-[34px]"
              >
                <Activity className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Chạy 15 AI Agents', 'Run 15 AI Agents')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          data-testid="trend-prediction-error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPrediction(activeSymbol, horizon, true)}
            className="rounded-md border border-rose-400/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/25 shrink-0"
          >
            {t('Thử lại', 'Retry')}
          </button>
        </div>
      )}

      {loading && !syncedPrediction ? (
        <div className="h-[340px] rounded-xl border border-stone-800 bg-[#0A0908] animate-pulse flex items-center justify-center text-xs text-stone-400">
          {t('Đang hiệu chỉnh mô hình dự đoán xu hướng đa nhân tố...', 'Calibrating multi-factor market trend ensemble...')}
        </div>
      ) : syncedPrediction ? (
        <>
          {/* Headline KPI Summary Strip (clean symmetric hairline grid) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-xl border border-stone-800 bg-stone-800/80">
            <div className="bg-[#0A0908] p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] text-stone-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                  </span>
                  {liveResolution.isLiveStream ? t('Giá Live', 'Live Spot') : t('Giá tham chiếu', 'Reference')}
                </span>
                <span className="font-mono tabular-nums text-stone-500">
                  {syncedPrediction.anchorTimeframe.toUpperCase()} Anchor
                </span>
              </div>
              <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-stone-50">
                <PriceFlashValue value={syncedPrediction.currentPrice} />
              </div>
              <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums">
                {syncedPrediction.predictedBias === 'BULLISH' ? (
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : syncedPrediction.predictedBias === 'BEARISH' ? (
                  <TrendingDown className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                ) : (
                  <Activity className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
                <span className={`font-semibold ${biasTone}`}>{biasTitle}</span>
              </div>
            </div>

            <div className="bg-[#0A0908] p-3.5 space-y-1">
              <div className="text-[11px] text-stone-400">
                {t(`Mục tiêu Cơ sở (${horizon})`, `Base Target (${horizon})`)}
              </div>
              <div
                className={`text-base sm:text-lg font-bold font-mono tabular-nums ${
                  syncedPrediction.expectedDeltaPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatPrice(syncedPrediction.targetBasePrice)} ({formatPct(syncedPrediction.expectedDeltaPct)})
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                {t('Điểm hợp lưu:', 'Composite:')}{' '}
                <span className="text-amber-300 font-semibold">
                  {syncedPrediction.compositeScore >= 0 ? '+' : ''}
                  {syncedPrediction.compositeScore}/100
                </span>{' '}
                · {t('Tin cậy', 'Conf')} {syncedPrediction.confidenceScore}%
              </div>
            </div>

            <div className="bg-[#0A0908] p-3.5 space-y-1">
              <div className="text-[11px] text-stone-400">
                {t('Biên Kịch bản (Bull / Bear)', 'Scenario Envelope (Bull / Bear)')}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-stone-100">
                <span className="text-emerald-400">{formatPrice(syncedPrediction.targetBullPrice)}</span>
                <span className="text-stone-600">/</span>
                <span className="text-rose-400">{formatPrice(syncedPrediction.targetBearPrice)}</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                Bull {formatPct(syncedPrediction.bullDeltaPct)} · Bear {formatPct(syncedPrediction.bearDeltaPct)}
              </div>
            </div>

            <div className="bg-[#0A0908] p-3.5 space-y-1">
              <div className="text-[11px] text-stone-400">
                {t('Chế độ & Vô hiệu hóa', 'Regime & Invalidation')}
              </div>
              <div className="text-xs sm:text-sm font-bold text-amber-300 truncate">
                {getRegimeLabel(syncedPrediction.regimePhase, locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-rose-300">
                INV {formatPrice(syncedPrediction.invalidationPrice)} ({formatPct(syncedPrediction.invalidationDistancePct)})
              </div>
            </div>
          </div>

          {/* 3-Way Calibrated Directional Probability Split + Adjacent Walk-Forward Proof */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-stone-800 bg-[#0A0908] px-3.5 py-3">
            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="text-emerald-400 font-semibold">
                  {t('Xác suất Tăng', 'Bull Prob')}: {syncedPrediction.bullProbPct}%
                </span>
                <span className="text-amber-300 font-semibold">
                  {t('Đi ngang', 'Sideways')}: {syncedPrediction.rangeProbPct}%
                </span>
                <span className="text-rose-400 font-semibold">
                  {t('Xác suất Giảm', 'Bear Prob')}: {syncedPrediction.bearProbPct}%
                </span>
              </div>
              <div
                className="flex h-2.5 w-full overflow-hidden rounded-sm bg-stone-900"
                role="img"
                aria-label={t('Phân bổ xác suất Bull / Đi ngang / Bear', 'Bull / Sideways / Bear probability split')}
              >
                <div
                  className="bg-emerald-500 transition-all duration-300"
                  style={{ width: `${syncedPrediction.bullProbPct}%` }}
                />
                <div
                  className="bg-amber-400 transition-all duration-300"
                  style={{ width: `${syncedPrediction.rangeProbPct}%` }}
                />
                <div
                  className="bg-rose-500 transition-all duration-300"
                  style={{ width: `${syncedPrediction.bearProbPct}%` }}
                />
              </div>
            </div>

            <div className="lg:border-l lg:border-stone-800 lg:pl-4 text-xs font-mono tabular-nums shrink-0 space-y-0.5">
              <div className="text-[11px] text-stone-400">
                {t('Kiểm định Thực chứng Walk-Forward', 'Out-of-Sample Walk-Forward Proof')}
              </div>
              {syncedPrediction.walkForward.status === 'CALIBRATED' &&
              syncedPrediction.walkForward.hitRatePct !== null ? (
                <div className="text-stone-100 font-semibold">
                  <span className="text-emerald-400">
                    {syncedPrediction.walkForward.hitRatePct}% {t('Đúng hướng', 'Hit-Rate')}
                  </span>
                  <span className="text-stone-500 mx-1.5">·</span>
                  <span>Brier {syncedPrediction.walkForward.brierScore}</span>
                  <span className="text-stone-500 mx-1.5">·</span>
                  <span className="text-stone-300">{syncedPrediction.walkForward.sampleCount} {t('mẫu', 'windows')}</span>
                </div>
              ) : (
                <div className="text-amber-300 text-[11px]">
                  {t(
                    `Đang tích lũy mẫu (${syncedPrediction.walkForward.sampleCount} cửa sổ < 12 chuẩn)`,
                    `Accumulating sample (${syncedPrediction.walkForward.sampleCount} < 12 windows)`
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Real-Time D3 Trajectory & Conformal Fan Canvas */}
          <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2">
            {/* Typographic Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs font-mono">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-stone-200">
                  <span className="inline-block w-3 h-0.5 bg-stone-200" />
                  {t('Thực tế', 'Realized')}
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <span className="inline-block w-3 h-0.5 bg-amber-500" />
                  {t('Quỹ đạo Cơ sở', 'Base Trajectory')}
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <span className="inline-block w-3 h-0.5 border-t border-dashed border-emerald-400" />
                  {t('Kịch bản Bull', 'Bull Path')}
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-400">
                  <span className="inline-block w-3 h-0.5 border-t border-dashed border-rose-400" />
                  {t('Kịch bản Bear', 'Bear Path')}
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-200/85">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500/25 border border-amber-400/50" />
                  {t('Dải Conformal ±1σ / ±2σ', '±1σ / ±2σ Cone')}
                </span>
              </div>
              <span className="text-stone-300 tabular-nums">
                Kalman Fair: <strong className="text-stone-100">{formatPrice(syncedPrediction.kalmanFairValue)}</strong>{' '}
                <span className="text-stone-400">
                  ({syncedPrediction.kalmanZScore >= 0 ? '+' : ''}
                  {syncedPrediction.kalmanZScore}σ)
                </span>
              </span>
            </div>

            <div
              ref={containerRef}
              data-testid="market-trend-d3-chart"
              className="relative w-full min-w-0 overflow-hidden"
            >
              <svg ref={svgRef} className="block w-full select-none" />

              {hovered && (
                <div
                  className="pointer-events-none absolute top-2 z-20 w-[200px] rounded-lg border border-stone-700 bg-[#0A0908]/95 px-2.5 py-2 text-[11px] font-mono tabular-nums shadow-xl space-y-1"
                  style={{ left: `${tooltipLeftPx}px` }}
                >
                  <div className="flex items-center justify-between border-b border-stone-800 pb-1 text-stone-300">
                    <span>
                      {new Date(hovered.point.timestamp).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      })}
                    </span>
                    <span className={hovered.point.kind === 'FORECAST' ? 'text-amber-300' : 'text-stone-400'}>
                      {hovered.point.kind === 'FORECAST' ? t('Dự đoán', 'Forecast') : t('Lịch sử', 'Actual')}
                    </span>
                  </div>
                  <div className="flex justify-between text-stone-100 font-bold">
                    <span>{hovered.point.kind === 'FORECAST' ? t('Cơ sở:', 'Base:') : t('Giá:', 'Price:')}</span>
                    <span>{formatPrice(hovered.point.price)}</span>
                  </div>
                  {hovered.point.kind === 'FORECAST' && hovered.point.bullPrice && hovered.point.bearPrice && (
                    <>
                      <div className="flex justify-between text-emerald-400">
                        <span>Bull:</span>
                        <span>{formatPrice(hovered.point.bullPrice)}</span>
                      </div>
                      <div className="flex justify-between text-rose-400">
                        <span>Bear:</span>
                        <span>{formatPrice(hovered.point.bearPrice)}</span>
                      </div>
                      {hovered.point.upperSigma1 && hovered.point.lowerSigma1 && (
                        <div className="flex justify-between text-stone-400 border-t border-stone-800/80 pt-1">
                          <span>±1σ:</span>
                          <span>
                            {formatChartAxisPrice(hovered.point.lowerSigma1)}–
                            {formatChartAxisPrice(hovered.point.upperSigma1)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 6-Pillar Factor Attribution & Multi-Timeframe Confluence */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between border-b border-stone-800/80 pb-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-300">
                  {t('Phân rã 6 Trụ cột Dự đoán (Factor Attribution)', '6-Pillar Factor Attribution')}
                </h4>
                <span className="text-[11px] font-mono text-stone-500">
                  {t('Trọng số = 100%', 'Weights = 100%')}
                </span>
              </div>

              <div className="space-y-2.5">
                {syncedPrediction.factors.map((f) => {
                  const pctWidth = Math.min(100, Math.abs(f.score));
                  const barColor =
                    f.score > 10 ? 'bg-emerald-500' : f.score < -10 ? 'bg-rose-500' : 'bg-amber-400';
                  const scoreColor =
                    f.score > 10 ? 'text-emerald-400' : f.score < -10 ? 'text-rose-400' : 'text-amber-300';
                  return (
                    <div key={f.id} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-stone-200 font-medium truncate">
                          {locale === 'en' ? f.labelEn : f.labelVi}{' '}
                          <span className="text-stone-500 font-mono">({f.weightPct}%)</span>
                        </span>
                        <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                          <span className="text-[11px] text-stone-400 hidden sm:inline">{f.readingText}</span>
                          <span className={`font-bold ${scoreColor}`}>
                            {f.score >= 0 ? '+' : ''}
                            {f.score}
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-stone-900 overflow-hidden">
                        <div className={`h-full ${barColor}`} style={{ width: `${pctWidth}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-300 whitespace-nowrap">
                    {t('Đồng thuận Đa khung & Chiến thuật', 'Multi-TF Confluence & Risks')}
                  </h4>
                  <span className="text-[11px] font-mono text-stone-500 truncate max-w-[160px] text-right">
                    {syncedPrediction.sourceMode === 'AI_HYBRID_QUANT' ? 'AI Hybrid Quant' : 'Quant Ensemble'}
                  </span>
                </div>

                {/* Timeframe Alignment Strip */}
                <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums text-center">
                  {syncedPrediction.timeframeAlignment.map((tf) => {
                    const cls =
                      tf.bias === 'BULLISH'
                        ? 'text-emerald-400 border-emerald-500/35'
                        : tf.bias === 'BEARISH'
                        ? 'text-rose-400 border-rose-500/35'
                        : 'text-amber-300 border-stone-700';
                    return (
                      <div key={tf.timeframe} className={`rounded-lg border bg-[#12100E] px-2 py-1.5 ${cls}`}>
                        <div className="text-[11px] font-bold uppercase">{tf.timeframe}</div>
                        <div className="text-[11px]">
                          {tf.trendScore >= 0 ? '+' : ''}
                          {tf.trendScore}
                        </div>
                        <div className="text-[10px] text-stone-400">RSI {tf.rsi14}</div>
                      </div>
                    );
                  })}
                </div>

                <p className="text-xs text-stone-300 leading-relaxed">
                  {locale === 'en' ? syncedPrediction.summaryEn : syncedPrediction.summaryVi}
                </p>

                <ul className="space-y-1 text-[11px] text-stone-400">
                  {(locale === 'en' ? syncedPrediction.risksEn : syncedPrediction.risksVi).map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-stone-800/80 pt-2 text-[11px] text-stone-500 leading-relaxed">
                {locale === 'en' ? syncedPrediction.walkForward.noteEn : syncedPrediction.walkForward.noteVi}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};
