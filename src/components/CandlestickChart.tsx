import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Camera,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Magnet,
  Maximize2,
  Minimize2,
  PenLine,
  Plus,
  Ruler,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  ChartDensityPreset,
  computeAnchoredLinearTrend,
  computeBollingerBands,
  computeRSI14Series,
  computeRulerMeasurement,
  computeSmartAxisTicks,
  computeVisibleSwingExtremes,
  detectRecentCandlestickPattern,
  detectUnmitigatedFVGs,
  formatChartAxisPrice,
  resolveChartVisibleCount,
} from '../engine/candlestick';
import { calcEMA } from '../engine/quant';
import {
  buildTargetsFromTechnicalLevels,
  computePriceTargetDistancePct,
  createPriceTarget,
  cyclePriceTargetRole,
  getPriceTargetRoleLabel,
  loadStoredPriceTargets,
  mergeTargetsIntoPriceDomain,
  PriceTargetDrawMode,
  PriceTargetLine,
  PriceTargetRole,
  resolvePriceTargetRole,
  saveStoredPriceTargets,
  sortPriceTargetsDesc,
  svgYToPrice,
  updatePriceTargetPrice,
} from '../engine/priceTargets';
import {
  LiquidationCluster,
  LiquiditySweepDetection,
  OHLCV,
  Timeframe,
  TradingSignal,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatDurationVi, formatPrice } from '../utils/format';

interface CandlestickChartProps {
  candles: OHLCV[];
  signal?: TradingSignal | null;
  height?: number;
  symbol?: string;
  timeframe?: Timeframe;
  livePrice?: number;
  vwap?: number;
  supportLevels?: number[];
  resistanceLevels?: number[];
  liquidationClusters?: LiquidationCluster[];
  liquiditySweep?: LiquiditySweepDetection | null;
  onCreatePriceAlert?: (target: PriceTargetLine) => void;
}

const ROLE_STYLES: Record<
  PriceTargetRole,
  {
    stroke: string;
    textHex: string;
    bandFill: string;
    badgeBorder: string;
    textClass: string;
    bgClass: string;
  }
> = {
  SUPPORT: {
    stroke: '#34D399',
    textHex: '#6EE7B7',
    bandFill: 'rgba(16, 185, 129, 0.10)',
    badgeBorder: '#10B981',
    textClass: 'text-emerald-300',
    bgClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  },
  RESISTANCE: {
    stroke: '#FB7185',
    textHex: '#FDA4AF',
    bandFill: 'rgba(244, 63, 94, 0.10)',
    badgeBorder: '#F43F5E',
    textClass: 'text-rose-300',
    bgClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  },
  TARGET: {
    stroke: '#FBBF24',
    textHex: '#FDE68A',
    bandFill: 'rgba(245, 158, 11, 0.12)',
    badgeBorder: '#F59E0B',
    textClass: 'text-amber-300',
    bgClass: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
};

function formatXAxisTimestamp(ts: number, timeframe?: Timeframe, locale: 'vi' | 'en' = 'vi'): string {
  const d = new Date(ts);
  const intlLocale = locale === 'en' ? 'en-US' : 'vi-VN';
  if (timeframe === '1d' || timeframe === '1w') {
    return d.toLocaleDateString(intlLocale, { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString(intlLocale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatAxisVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return vol.toFixed(1);
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  signal,
  height,
  symbol = 'ASSET',
  timeframe = '1h',
  livePrice,
  vwap,
  supportLevels,
  resistanceLevels,
  liquidationClusters,
  liquiditySweep,
  onCreatePriceAlert,
}) => {
  const { locale, t, fmtFullDateTime } = useLocale();

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverSvgY, setHoverSvgY] = useState<number | null>(null);
  const [isDrawMode, setIsDrawMode] = useState<boolean>(false);
  const [isMeasureMode, setIsMeasureMode] = useState<boolean>(false);
  const [rulerStart, setRulerStart] = useState<{ index: number; price: number } | null>(null);
  const [rulerEnd, setRulerEnd] = useState<{ index: number; price: number } | null>(null);
  const [drawMode, setDrawMode] = useState<PriceTargetDrawMode>('AUTO');
  const [showEmaOverlays, setShowEmaOverlays] = useState<boolean>(true);
  const [showBollinger, setShowBollinger] = useState<boolean>(false);
  const [showSmcOverlays, setShowSmcOverlays] = useState<boolean>(true);
  const [showRsiPane, setShowRsiPane] = useState<boolean>(true);
  const [showLiquidationBands, setShowLiquidationBands] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [densityPreset, setDensityPreset] = useState<ChartDensityPreset>('STANDARD');
  const [targets, setTargets] = useState<PriceTargetLine[]>(() => loadStoredPriceTargets(symbol));
  const [manualPriceInput, setManualPriceInput] = useState<string>('');
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [editingTargetId, setEditingTargetId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState<string>('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(760);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const didDragRef = useRef<boolean>(false);
  const dragStartYRef = useRef<number | null>(null);

  const isMobile = containerWidth < 560;
  const visibleCount = resolveChartVisibleCount(containerWidth, densityPreset);
  const displayCandles = useMemo(() => candles.slice(-visibleCount), [candles, visibleCount]);
  const hasDisplayCandles = displayCandles.length > 0;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(300, Math.floor(el.clientWidth));
      setContainerWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen, hasDisplayCandles]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  // Sync persisted targets & reset ruler cleanly whenever symbol changes
  useEffect(() => {
    setTargets(loadStoredPriceTargets(symbol));
    setDragTargetId(null);
    setEditingTargetId(null);
    setRulerStart(null);
    setRulerEnd(null);
  }, [symbol]);

  const persistTargets = (next: PriceTargetLine[]) => {
    const sorted = sortPriceTargetsDesc(next);
    setTargets(sorted);
    saveStoredPriceTargets(symbol, sorted);
  };

  const currentPrice = useMemo(() => {
    if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
      return livePrice;
    }
    const last = displayCandles[displayCandles.length - 1];
    return last?.close ?? 0;
  }, [livePrice, displayCandles]);

  const {
    minPrice,
    maxPrice,
    maxVol,
    ema9,
    ema21,
    bbSlice,
    rsiSlice,
    trendChannel,
    fvgZones,
    latestPattern,
    swingExtremes,
  } = useMemo(() => {
    if (displayCandles.length === 0) {
      return {
        minPrice: 0,
        maxPrice: 1,
        maxVol: 1,
        ema9: [] as number[],
        ema21: [] as number[],
        bbSlice: [],
        rsiSlice: [] as (number | null)[],
        trendChannel: null,
        fvgZones: [],
        latestPattern: null,
        swingExtremes: null,
      };
    }
    const closes = candles.map((c) => c.close);
    const fullEma9 = calcEMA(closes, 9).slice(-displayCandles.length);
    const fullEma21 = calcEMA(closes, 21).slice(-displayCandles.length);
    const fullBb = computeBollingerBands(closes, 20, 2).slice(-displayCandles.length);
    const fullRsi = computeRSI14Series(closes, 14).slice(-displayCandles.length);

    let min = Infinity;
    let max = -Infinity;
    let mVol = 1;
    for (let i = 0; i < displayCandles.length; i++) {
      const c = displayCandles[i];
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (c.volume > mVol) mVol = c.volume;
      if (showBollinger && fullBb[i]) {
        const up = fullBb[i].upper;
        const lo = fullBb[i].lower;
        if (up !== null && up > max) max = up;
        if (lo !== null && lo < min) min = lo;
      }
    }
    if (signal && (signal.direction === 'LONG' || signal.direction === 'SHORT')) {
      min = Math.min(min, signal.stopLoss * 0.997);
      max = Math.max(max, signal.takeProfit1 * 1.003);
    }

    const withTargets = mergeTargetsIntoPriceDomain(min, max, targets);
    min = withTargets.min;
    max = withTargets.max;

    const pad = (max - min) * 0.1 || max * 0.012;
    return {
      minPrice: Math.max(0, min - pad),
      maxPrice: max + pad,
      maxVol: mVol,
      ema9: fullEma9,
      ema21: fullEma21,
      bbSlice: fullBb,
      rsiSlice: fullRsi,
      trendChannel: computeAnchoredLinearTrend(displayCandles),
      fvgZones: detectUnmitigatedFVGs(displayCandles, 4),
      latestPattern: detectRecentCandlestickPattern(displayCandles),
      swingExtremes: computeVisibleSwingExtremes(displayCandles),
    };
  }, [candles, displayCandles, signal, targets, showBollinger]);

  if (displayCandles.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex h-64 items-center justify-center rounded-xl border border-stone-800 bg-[#14120F] text-sm text-stone-400"
      >
        {t('Không có dữ liệu nến để hiển thị biểu đồ.', 'No candlestick data available to display.')}
      </div>
    );
  }

  // 1:1 CSS Pixel SVG Coordinate Grid
  const width = containerWidth;
  const rsiHeight = showRsiPane ? (isMobile ? 54 : 66) : 0;
  const rsiGap = showRsiPane ? 10 : 0;
  const baseChartH = isFullscreen && typeof window !== 'undefined'
    ? Math.max(380, window.innerHeight - 255)
    : height ?? (isMobile ? (showRsiPane ? 375 : 320) : showRsiPane ? 455 : 395);
  const chartHeight = baseChartH;
  const padLeft = isMobile ? 6 : 10;
  const padRight = isMobile ? 68 : 82;
  const padTop = 18;
  const padBottom = 26;
  const plotW = Math.max(180, width - padLeft - padRight);
  const totalPlotH = Math.max(200, chartHeight - padTop - padBottom);
  const volH = isMobile ? 40 : 50;
  const pricePlotGap = 10;
  const priceH = Math.max(115, totalPlotH - volH - pricePlotGap - rsiHeight - rsiGap);
  const volTop = padTop + priceH + pricePlotGap;
  const rsiTop = volTop + volH + rsiGap;

  const yOf = (price: number) => {
    const ratio = (price - minPrice) / Math.max(1e-9, maxPrice - minPrice);
    return padTop + priceH * (1 - ratio);
  };

  const yOfRsi = (rsi: number) => {
    const clamped = Math.max(0, Math.min(100, rsi));
    return rsiTop + rsiHeight * (1 - clamped / 100);
  };

  const xStep = plotW / displayCandles.length;
  const candleW = Math.max(2.5, Math.min(10, xStep * 0.66));

  const buildEmaPath = (arr: (number | null)[]) =>
    arr
      .map((v, i) => {
        if (v === null || !Number.isFinite(v) || v <= 0) return '';
        const prev = i > 0 ? arr[i - 1] : null;
        const x = padLeft + i * xStep + xStep / 2;
        const y = Math.max(padTop, Math.min(padTop + priceH, yOf(v)));
        return `${i === 0 || prev === null || !Number.isFinite(prev) ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .filter(Boolean)
      .join(' ');

  const ema9Path = showEmaOverlays ? buildEmaPath(ema9) : '';
  const ema21Path = showEmaOverlays ? buildEmaPath(ema21) : '';
  const bbUpperPath = showBollinger ? buildEmaPath(bbSlice.map((b) => b.upper)) : '';
  const bbMidPath = showBollinger ? buildEmaPath(bbSlice.map((b) => b.middle)) : '';
  const bbLowerPath = showBollinger ? buildEmaPath(bbSlice.map((b) => b.lower)) : '';

  const bbAreaPath = (() => {
    if (!showBollinger) return '';
    const validPts: Array<{ x: number; upperY: number; lowerY: number }> = [];
    for (let i = 0; i < bbSlice.length; i++) {
      const pt = bbSlice[i];
      if (pt.upper !== null && pt.lower !== null) {
        validPts.push({
          x: padLeft + i * xStep + xStep / 2,
          upperY: Math.max(padTop, Math.min(padTop + priceH, yOf(pt.upper))),
          lowerY: Math.max(padTop, Math.min(padTop + priceH, yOf(pt.lower))),
        });
      }
    }
    if (validPts.length < 2) return '';
    const topStr = validPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.upperY.toFixed(1)}`)
      .join(' ');
    const botStr = [...validPts]
      .reverse()
      .map((p) => `L${p.x.toFixed(1)},${p.lowerY.toFixed(1)}`)
      .join(' ');
    return `${topStr} ${botStr} Z`;
  })();

  const rsiPath = showRsiPane
    ? rsiSlice
        .map((v, i) => {
          if (v === null || !Number.isFinite(v)) return '';
          const prev = i > 0 ? rsiSlice[i - 1] : null;
          const x = padLeft + i * xStep + xStep / 2;
          const y = yOfRsi(v);
          return `${i === 0 || prev === null ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .filter(Boolean)
        .join(' ')
    : '';

  const activeIdx = hoverIdx !== null ? hoverIdx : displayCandles.length - 1;
  const activeBar = displayCandles[activeIdx];
  const activeEma9 = ema9[activeIdx];
  const activeEma21 = ema21[activeIdx];
  const activeBb = bbSlice[activeIdx];
  const activeRsi = rsiSlice[activeIdx];
  const activeCandleChangePct =
    activeBar.open > 0 ? ((activeBar.close - activeBar.open) / activeBar.open) * 100 : 0;

  const axisTicks = computeSmartAxisTicks(minPrice, maxPrice, isMobile ? 4 : 5);
  const xTickDesired = isMobile ? 4 : 6;
  const xTickStep = Math.max(1, Math.floor(displayCandles.length / xTickDesired));
  const xTickIndices = displayCandles
    .map((_, idx) => idx)
    .filter((idx) => idx % xTickStep === 0 && idx < displayCandles.length - 2);

  const clientToSvgCoords = (clientX: number, clientY: number, rect: DOMRect) => {
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * width;
    const svgY = ((clientY - rect.top) / Math.max(1, rect.height)) * chartHeight;
    return { svgX, svgY };
  };

  const handleSvgPointerMove = (clientX: number, clientY: number, rect: DOMRect) => {
    const { svgX, svgY } = clientToSvgCoords(clientX, clientY, rect);
    const idx = Math.floor((svgX - padLeft) / xStep);
    if (idx >= 0 && idx < displayCandles.length) {
      setHoverIdx(idx);
    } else {
      setHoverIdx(null);
    }

    if (svgY >= padTop - 4 && svgY <= padTop + priceH + 4) {
      setHoverSvgY(Math.max(padTop, Math.min(padTop + priceH, svgY)));
    } else {
      setHoverSvgY(null);
    }

    if (dragTargetId) {
      if (dragStartYRef.current !== null && Math.abs(svgY - dragStartYRef.current) > 2) {
        didDragRef.current = true;
      }
      const nextPrice = svgYToPrice(svgY, padTop, priceH, minPrice, maxPrice, currentPrice);
      setTargets((prev) =>
        prev.map((t) =>
          t.id === dragTargetId
            ? updatePriceTargetPrice(t, nextPrice, currentPrice, t.source === 'USER' && drawMode === 'AUTO')
            : t
        )
      );
    }
  };

  const commitDragIfActive = () => {
    if (!dragTargetId) return;
    setDragTargetId(null);
    dragStartYRef.current = null;
    setTargets((prev) => {
      const sorted = sortPriceTargetsDesc(prev);
      saveStoredPriceTargets(symbol, sorted);
      return sorted;
    });
    window.setTimeout(() => {
      didDragRef.current = false;
    }, 60);
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const { svgX, svgY } = clientToSvgCoords(e.clientX, e.clientY, rect);
    if (svgX < padLeft || svgX > width - padRight || svgY < padTop || svgY > padTop + priceH) {
      return;
    }

    const clickedIdx = Math.max(0, Math.min(displayCandles.length - 1, Math.floor((svgX - padLeft) / xStep)));
    const clickedPrice = svgYToPrice(svgY, padTop, priceH, minPrice, maxPrice, currentPrice);

    if (isMeasureMode) {
      if (!rulerStart || (rulerStart && rulerEnd)) {
        setRulerStart({ index: clickedIdx, price: clickedPrice });
        setRulerEnd(null);
      } else {
        setRulerEnd({ index: clickedIdx, price: clickedPrice });
      }
      return;
    }

    if (!isDrawMode) return;
    const created = createPriceTarget({
      symbol,
      price: clickedPrice,
      currentPrice,
      mode: drawMode,
      existingTargets: targets,
    });
    if (created) {
      persistTargets([...targets, created]);
    }
  };

  const handleAddManualTarget = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(manualPriceInput.replace(/,/g, '').trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const created = createPriceTarget({
      symbol,
      price: parsed,
      currentPrice,
      mode: drawMode,
      existingTargets: targets,
    });
    if (created) {
      persistTargets([...targets, created]);
      setManualPriceInput('');
    }
  };

  const handleSeedTechnicalSR = () => {
    const next = buildTargetsFromTechnicalLevels({
      symbol,
      currentPrice,
      supportLevels,
      resistanceLevels,
      existingTargets: targets,
    });
    persistTargets(next);
  };

  const handleCycleRole = (id: string) => {
    const next = targets.map((t) =>
      t.id === id ? { ...t, role: cyclePriceTargetRole(t.role), updatedAt: Date.now() } : t
    );
    persistTargets(next);
  };

  const handleRemoveTarget = (id: string) => {
    persistTargets(targets.filter((t) => t.id !== id));
  };

  const handleCommitRename = (id: string) => {
    const clean = editingLabel.trim();
    if (clean) {
      persistTargets(
        targets.map((t) => (t.id === id ? { ...t, label: clean, updatedAt: Date.now() } : t))
      );
    }
    setEditingTargetId(null);
  };

  const handleExportPng = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = chartHeight * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0A0908';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, chartHeight);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `NEXUS-${symbol}-${timeframe}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const activeRuler = useMemo(() => {
    if (!isMeasureMode || !rulerStart) return null;
    const targetEnd =
      rulerEnd ??
      (hoverIdx !== null
        ? {
            index: hoverIdx,
            price:
              hoverSvgY !== null
                ? svgYToPrice(hoverSvgY, padTop, priceH, minPrice, maxPrice, currentPrice)
                : displayCandles[hoverIdx]?.close ?? rulerStart.price,
          }
        : null);
    if (!targetEnd) return null;
    return computeRulerMeasurement(
      displayCandles,
      rulerStart.index,
      targetEnd.index,
      rulerStart.price,
      targetEnd.price
    );
  }, [isMeasureMode, rulerStart, rulerEnd, hoverIdx, hoverSvgY, padTop, priceH, minPrice, maxPrice, currentPrice, displayCandles]);

  const hoverPrice =
    hoverSvgY !== null && !dragTargetId
      ? svgYToPrice(hoverSvgY, padTop, priceH, minPrice, maxPrice, currentPrice)
      : null;
  const hoverRole: PriceTargetRole =
    hoverPrice !== null ? resolvePriceTargetRole(hoverPrice, currentPrice, drawMode) : 'TARGET';
  const hoverStyle = ROLE_STYLES[hoverRole];
  const hasTechnicalSR = (supportLevels?.length ?? 0) > 0 || (resistanceLevels?.length ?? 0) > 0;
  const nearestLiqCluster = useMemo(() => {
    if (!liquidationClusters || liquidationClusters.length === 0 || currentPrice <= 0) return null;
    return [...liquidationClusters].sort(
      (a, b) => Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice)
    )[0];
  }, [liquidationClusters, currentPrice]);

  const axisFont = isMobile ? 10.5 : 11;
  const tagFont = isMobile ? 10 : 10.5;
  const swingHighLabel = t('Đỉnh', 'High');
  const swingLowLabel = t('Đáy', 'Low');
  const volLabel = t('KL', 'VOL');

  const drawModes: { value: PriceTargetDrawMode; label: string }[] = [
    { value: 'AUTO', label: t('Tự động S/R', 'Auto S/R') },
    { value: 'SUPPORT', label: t('Hỗ trợ', 'Support') },
    { value: 'RESISTANCE', label: t('Kháng cự', 'Resistance') },
    { value: 'TARGET', label: t('Mục tiêu', 'Target') },
  ];

  const densityOptions: { value: ChartDensityPreset; label: string }[] = [
    { value: 'COMPACT', label: t('Ngắn', 'Short') },
    { value: 'STANDARD', label: t('Chuẩn', 'Std') },
    { value: 'EXPANDED', label: t('Rộng', 'Wide') },
  ];

  return (
    <div
      ref={containerRef}
      data-testid="candlestick-chart-container"
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#0A0908] p-3 sm:p-5 overflow-y-auto space-y-2.5'
          : 'rounded-xl border border-stone-800 bg-[#12100E] p-3 sm:p-4 space-y-2.5'
      }
    >
      {/* 1. Crisp Live OHLCV + Indicator Numeric Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-sans font-bold text-stone-100">
            {symbol.replace('USDT', '')}/USDT
          </span>
          <span className="text-stone-500">·</span>
          <span className="text-amber-300 font-semibold">{timeframe.toUpperCase()}</span>
          <span className="text-stone-500">·</span>
          <span className="text-stone-400">{fmtFullDateTime(activeBar.time, false)}</span>
          <span
            className={`font-semibold ${
              activeCandleChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {activeCandleChangePct >= 0 ? '+' : ''}
            {activeCandleChangePct.toFixed(2)}%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs">
          <span className="text-stone-400">
            O <strong className="text-stone-200">{formatPrice(activeBar.open)}</strong>
          </span>
          <span className="text-stone-400">
            H <strong className="text-emerald-400">{formatPrice(activeBar.high)}</strong>
          </span>
          <span className="text-stone-400">
            L <strong className="text-rose-400">{formatPrice(activeBar.low)}</strong>
          </span>
          <span className="text-stone-400">
            C{' '}
            <strong className={activeCandleChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {formatPrice(activeBar.close)}
            </strong>
          </span>
          <span className="text-stone-400">
            {volLabel} <strong className="text-stone-200">{formatAxisVolume(activeBar.volume)}</strong>
          </span>
        </div>
      </div>

      {/* Indicator & Smart Quant Values Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {showEmaOverlays && Number.isFinite(activeEma9) && (
            <span className="text-amber-300">EMA9 {formatPrice(activeEma9)}</span>
          )}
          {showEmaOverlays && Number.isFinite(activeEma21) && (
            <span className="text-stone-300">EMA21 {formatPrice(activeEma21)}</span>
          )}
          {typeof vwap === 'number' && Number.isFinite(vwap) && vwap > 0 && (
            <span className="text-sky-300">VWAP {formatPrice(vwap)}</span>
          )}
          {showBollinger && activeBb && activeBb.bandwidthPct !== null && (
            <span className="text-amber-200/90">BBW {activeBb.bandwidthPct}%</span>
          )}
          {activeRsi !== null && Number.isFinite(activeRsi) && (
            <span
              className={
                activeRsi >= 70
                  ? 'text-rose-400'
                  : activeRsi <= 30
                  ? 'text-emerald-400'
                  : 'text-violet-300'
              }
            >
              RSI14 {activeRsi.toFixed(1)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          {latestPattern && (
            <span
              data-testid="chart-pattern-readout"
              className={
                latestPattern.bias === 'BULLISH'
                  ? 'text-emerald-400'
                  : latestPattern.bias === 'BEARISH'
                  ? 'text-rose-400'
                  : 'text-amber-300'
              }
            >
              {locale === 'en' ? latestPattern.labelEn : latestPattern.labelVi}
            </span>
          )}
          {swingExtremes && (
            <span className="text-stone-400">
              {t('Biên độ', 'Range')} {displayCandles.length}{t('n', 'b')}:{' '}
              <strong className="text-stone-200">{swingExtremes.rangePct}%</strong>
            </span>
          )}
        </div>
      </div>

      {/* 2. Sleek Single-Line Action Bar + Modern Quant & Drawing Tools */}
      <div
        className="border-y border-stone-800/80 py-2 space-y-2"
        data-testid="price-target-toolbar"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-0.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="toggle-price-target-draw"
              aria-pressed={isDrawMode}
              onClick={() => {
                setIsDrawMode((v) => {
                  const next = !v;
                  if (next) setIsMeasureMode(false);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                isDrawMode
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-stone-700 bg-[#0A0908] text-stone-200 hover:border-amber-500/50 hover:text-amber-200'
              }`}
            >
              <PenLine className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {isDrawMode
                  ? t('Đang vẽ · Chạm chart', 'Drawing · Tap chart')
                  : t('Vẽ Price Target', 'Price Target')}
              </span>
            </button>

            <button
              type="button"
              data-testid="toggle-chart-measure"
              aria-pressed={isMeasureMode}
              onClick={() => {
                setIsMeasureMode((v) => {
                  const next = !v;
                  if (next) setIsDrawMode(false);
                  if (!next) {
                    setRulerStart(null);
                    setRulerEnd(null);
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                isMeasureMode
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-300 hover:border-stone-600'
              }`}
              title={t('Thước đo % giá & thời gian giữa 2 điểm', 'Interactive Price & Time Ruler')}
            >
              <Ruler className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{t('Đo %', 'Measure')}</span>
            </button>

            {hasTechnicalSR && (
              <button
                type="button"
                data-testid="suggest-sr-targets"
                onClick={handleSeedTechnicalSR}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-amber-300 hover:bg-amber-500/20 whitespace-nowrap shrink-0 min-h-[34px]"
                title={t('Tự động gắn các vùng Hỗ trợ & Kháng cự từ chỉ báo kỹ thuật', 'Auto-plot Technical Support & Resistance levels')}
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>{t('Gợi ý S/R', 'Auto S/R')}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="toggle-chart-smc"
              aria-pressed={showSmcOverlays}
              onClick={() => setShowSmcOverlays((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                showSmcOverlays
                  ? 'border-amber-500/45 bg-amber-500/12 text-amber-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
              title={t('Vùng mất cân bằng FVG & Kênh hồi quy xu hướng AI', 'Smart Money FVG Zones & Regression Trend Channel')}
            >
              <TrendingUp className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>SMC</span>
            </button>

            <button
              type="button"
              data-testid="toggle-chart-bb"
              aria-pressed={showBollinger}
              onClick={() => setShowBollinger((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                showBollinger
                  ? 'border-sky-500/45 bg-sky-500/12 text-sky-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
              title="Bollinger Bands (20, 2)"
            >
              <span>BB</span>
            </button>

            <button
              type="button"
              data-testid="toggle-chart-rsi"
              aria-pressed={showRsiPane}
              onClick={() => setShowRsiPane((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                showRsiPane
                  ? 'border-violet-500/45 bg-violet-500/12 text-violet-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
              title={t('Bật/tắt khung chỉ báo động lượng RSI(14)', 'Toggle RSI(14) Oscillator Sub-pane')}
            >
              <Activity className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              <span>RSI</span>
            </button>

            {liquidationClusters && liquidationClusters.length > 0 && (
              <button
                type="button"
                data-testid="toggle-liquidation-bands"
                aria-pressed={showLiquidationBands}
                onClick={() => setShowLiquidationBands((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                  showLiquidationBands
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                    : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                }`}
                title={t('Bật/tắt Cụm Thanh lý đòn bẩy', 'Toggle Liquidation Clusters')}
              >
                <Magnet className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{t('Thanh lý', 'Liq')}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="toggle-chart-ema"
              aria-pressed={showEmaOverlays}
              onClick={() => setShowEmaOverlays((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                showEmaOverlays
                  ? 'border-stone-700 bg-[#0A0908] text-stone-200'
                  : 'border-stone-800 bg-[#0A0908] text-stone-500'
              }`}
              title={t('Bật/tắt đường EMA9, EMA21 và VWAP', 'Toggle EMA9, EMA21 & VWAP')}
            >
              {showEmaOverlays ? (
                <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>EMA</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <div className="flex items-center gap-1 rounded-md border border-stone-800 bg-[#0A0908] p-0.5 shrink-0">
              {densityOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`chart-density-${opt.value}`}
                  onClick={() => setDensityPreset(opt.value)}
                  className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors min-h-[26px] ${
                    densityPreset === opt.value
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="chart-export-png"
              onClick={handleExportPng}
              aria-label={t('Chụp ảnh biểu đồ PNG', 'Download PNG Chart Snapshot')}
              title={t('Tải ảnh biểu đồ PNG', 'Download PNG Snapshot')}
              className="inline-flex items-center justify-center rounded-md border border-stone-800 bg-[#0A0908] p-1.5 text-stone-300 hover:border-amber-500/45 hover:text-amber-200 min-h-[34px] min-w-[34px]"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-testid="chart-toggle-fullscreen"
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? t('Thu nhỏ biểu đồ', 'Exit Fullscreen') : t('Phóng to biểu đồ toàn màn hình', 'Fullscreen Chart')}
              title={isFullscreen ? t('Thu nhỏ (Esc)', 'Exit Fullscreen (Esc)') : t('Toàn màn hình', 'Fullscreen')}
              className="inline-flex items-center justify-center rounded-md border border-stone-800 bg-[#0A0908] p-1.5 text-stone-300 hover:border-amber-500/45 hover:text-amber-200 min-h-[34px] min-w-[34px]"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-amber-400" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Secondary Drawing Mode + Manual Price Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-md border border-stone-800 bg-[#0A0908] p-0.5">
            {drawModes.map((m) => {
              const active = drawMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  data-testid={`draw-role-${m.value}`}
                  onClick={() => {
                    setDrawMode(m.value);
                    setIsMeasureMode(false);
                    if (!isDrawMode) setIsDrawMode(true);
                  }}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors min-h-[28px] ${
                    active
                      ? m.value === 'SUPPORT'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : m.value === 'RESISTANCE'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-1 sm:flex-initial justify-end">
            <form onSubmit={handleAddManualTarget} className="flex items-center gap-1.5 flex-1 sm:flex-initial">
              <input
                type="number"
                step="any"
                min="0"
                value={manualPriceInput}
                onChange={(e) => setManualPriceInput(e.target.value)}
                placeholder={t('Nhập mức giá...', 'Enter price level...')}
                aria-label={t('Nhập mức giá Price Target', 'Enter Price Target value')}
                data-testid="manual-price-target-input"
                className="w-full sm:w-36 rounded-md border border-stone-700 bg-[#0A0908] px-2.5 py-1 text-xs font-mono tabular-nums text-stone-100 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none min-h-[34px]"
              />
              <button
                type="submit"
                data-testid="add-manual-price-target"
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-[#0A0908] px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-300 whitespace-nowrap shrink-0 min-h-[34px]"
                title={t('Thêm mức Price Target thủ công', 'Add manual Price Target')}
              >
                <Plus className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{t('Thêm', 'Add')}</span>
              </button>
            </form>

            {targets.length > 0 && (
              <button
                type="button"
                data-testid="clear-price-targets"
                onClick={() => persistTargets([])}
                className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs font-medium text-stone-400 hover:border-rose-500/40 hover:text-rose-300 whitespace-nowrap shrink-0 min-h-[34px]"
                title={t('Xóa toàn bộ đường Price Target', 'Clear all Price Targets')}
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>{t('Xóa', 'Clear')} ({targets.length})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 3. Main 1:1 Responsive Candlestick + Volume + Optional RSI(14) SVG */}
      {(() => {
        const hasLiveInPlot = currentPrice >= minPrice && currentPrice <= maxPrice;
        const liveY = hasLiveInPlot ? yOf(currentPrice) : -999;
        const liveTagY = hasLiveInPlot
          ? Math.max(padTop, Math.min(padTop + priceH - 19, liveY - 9.5))
          : -999;
        const occupiedRightCenters: number[] = hasLiveInPlot ? [liveTagY + 9.5] : [];
        const occupiedLeftCenters: number[] = [];

        const resolveNonOverlappingY = (desiredCenter: number, occupied: number[], minSpacing: number) => {
          const minCenter = padTop + 9;
          const maxCenter = padTop + priceH - 9;
          const clamped = Math.max(minCenter, Math.min(maxCenter, desiredCenter));
          const collides = (c: number) => occupied.some((o) => Math.abs(o - c) < minSpacing);
          if (!collides(clamped)) {
            occupied.push(clamped);
            return clamped;
          }
          for (let step = 1; step <= 12; step++) {
            const up = clamped - step * minSpacing;
            const down = clamped + step * minSpacing;
            if (up >= minCenter && !collides(up)) {
              occupied.push(up);
              return up;
            }
            if (down <= maxCenter && !collides(down)) {
              occupied.push(down);
              return down;
            }
          }
          occupied.push(clamped);
          return clamped;
        };

        const resolvedTargets = targets
          .map((target) => {
            const rawY = yOf(target.price);
            const inPlot = rawY >= padTop - 4 && rawY <= padTop + priceH + 4;
            if (!inPlot) return null;
            const y = Math.max(padTop + 2, Math.min(padTop + priceH - 2, rawY));
            const rightCenterY = resolveNonOverlappingY(y, occupiedRightCenters, 20);
            const leftCenterY = resolveNonOverlappingY(
              Math.max(padTop + 10, Math.min(padTop + priceH - 10, y - 10)),
              occupiedLeftCenters,
              20
            );
            return { target, y, rightCenterY, leftCenterY };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        const lastValidRsi = [...rsiSlice].reverse().find((v): v is number => v !== null && Number.isFinite(v)) ?? null;

        return (
          <div className="relative overflow-hidden rounded-lg bg-[#0A0908]">
            <svg
              ref={svgRef}
              data-testid="candlestick-chart-svg"
              width={width}
              height={chartHeight}
              viewBox={`0 0 ${width} ${chartHeight}`}
              className={`block w-full select-none touch-pan-y ${
                dragTargetId ? 'cursor-ns-resize' : 'cursor-crosshair'
              }`}
              onPointerMove={(e) => handleSvgPointerMove(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())}
              onPointerUp={commitDragIfActive}
              onPointerCancel={commitDragIfActive}
              onPointerLeave={() => {
                setHoverIdx(null);
                setHoverSvgY(null);
                commitDragIfActive();
              }}
              onClick={handleSvgClick}
            >
              <defs>
                <clipPath id={`price-clip-${symbol}`}>
                  <rect x={padLeft} y={padTop} width={plotW} height={priceH} />
                </clipPath>
              </defs>

              {/* Horizontal Gridlines & Non-Colliding Y-Axis Price Labels */}
              {axisTicks.map((tickPrice, i) => {
                const y = yOf(tickPrice);
                if (y < padTop + 4 || y > padTop + priceH - 4) return null;
                const collidesWithPill = occupiedRightCenters.some((c) => Math.abs(c - y) < 16);
                return (
                  <g key={`${tickPrice}-${i}`} pointerEvents="none">
                    <line
                      x1={padLeft}
                      x2={width - padRight}
                      y1={y}
                      y2={y}
                      stroke="#211D18"
                      strokeDasharray="3 4"
                      strokeWidth="1"
                    />
                    {!collidesWithPill && (
                      <text
                        x={width - padRight + 6}
                        y={y + 3.5}
                        fill="#A8A29E"
                        fontSize={axisFont}
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {formatChartAxisPrice(tickPrice)}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Vertical Gridlines & Edge-Safe X-Axis Time Labels */}
              {xTickIndices.map((idx) => {
                const c = displayCandles[idx];
                if (!c) return null;
                const x = padLeft + idx * xStep + xStep / 2;
                const anchor = x < padLeft + 24 ? 'start' : x > width - padRight - 24 ? 'end' : 'middle';
                const textX = anchor === 'start' ? Math.max(padLeft + 2, x - 6) : x;
                return (
                  <g key={`xtick-${c.time}`} pointerEvents="none">
                    <line
                      x1={x}
                      x2={x}
                      y1={padTop}
                      y2={padTop + totalPlotH}
                      stroke="#1C1814"
                      strokeDasharray="2 4"
                      strokeWidth="1"
                    />
                    <text
                      x={textX}
                      y={chartHeight - 7}
                      textAnchor={anchor}
                      fill="#78716C"
                      fontSize={axisFont - 0.5}
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {formatXAxisTimestamp(c.time, timeframe, locale)}
                    </text>
                  </g>
                );
              })}

              {/* Axis Hairline Borders */}
              <line
                x1={width - padRight}
                x2={width - padRight}
                y1={padTop}
                y2={padTop + totalPlotH}
                stroke="#29241E"
                strokeWidth="1"
              />
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={volTop - 5}
                y2={volTop - 5}
                stroke="#29241E"
                strokeWidth="1"
              />
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={padTop + totalPlotH}
                y2={padTop + totalPlotH}
                stroke="#29241E"
                strokeWidth="1"
              />
              <text
                x={padLeft + 4}
                y={volTop + 9}
                fill="#57534E"
                fontSize="9.5"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
                pointerEvents="none"
              >
                {volLabel}
              </text>

              {/* Smart Money FVG Zones & Anchored Linear Regression Trend Channel */}
              {showSmcOverlays && (
                <g clipPath={`url(#price-clip-${symbol})`} pointerEvents="none" data-testid="chart-smc-overlays">
                  {fvgZones.map((z) => {
                    const topY = yOf(z.high);
                    const botY = yOf(z.low);
                    const zoneX = padLeft + z.startIndex * xStep;
                    const zoneW = Math.max(12, width - padRight - zoneX);
                    const isBull = z.side === 'BULLISH';
                    return (
                      <g key={z.id}>
                        <rect
                          x={zoneX}
                          y={Math.min(topY, botY)}
                          width={zoneW}
                          height={Math.max(3, Math.abs(botY - topY))}
                          fill={isBull ? 'rgba(16, 185, 129, 0.09)' : 'rgba(244, 63, 94, 0.09)'}
                          stroke={isBull ? 'rgba(52, 211, 153, 0.25)' : 'rgba(251, 113, 133, 0.25)'}
                          strokeWidth={0.7}
                          strokeDasharray="2 3"
                        />
                        {!isMobile && Math.abs(botY - topY) >= 10 && (
                          <text
                            x={zoneX + 4}
                            y={Math.min(topY, botY) + 9}
                            fill={isBull ? '#6EE7B7' : '#FDA4AF'}
                            opacity={0.75}
                            fontSize="8.5"
                            fontFamily="JetBrains Mono, ui-monospace, monospace"
                          >
                            {isBull ? 'FVG+' : 'FVG-'}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {trendChannel && (() => {
                    const x1 = padLeft + trendChannel.startIndex * xStep + xStep / 2;
                    const x2 = padLeft + trendChannel.endIndex * xStep + xStep / 2;
                    return (
                      <g opacity={0.55}>
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yOf(trendChannel.upperStart)}
                          y2={yOf(trendChannel.upperEnd)}
                          stroke="#F59E0B"
                          strokeWidth="0.9"
                          strokeDasharray="3 4"
                        />
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yOf(trendChannel.startMid)}
                          y2={yOf(trendChannel.endMid)}
                          stroke="#FBBF24"
                          strokeWidth="1"
                          strokeDasharray="6 4"
                        />
                        <line
                          x1={x1}
                          x2={x2}
                          y1={yOf(trendChannel.lowerStart)}
                          y2={yOf(trendChannel.lowerEnd)}
                          stroke="#F59E0B"
                          strokeWidth="0.9"
                          strokeDasharray="3 4"
                        />
                      </g>
                    );
                  })()}
                </g>
              )}

              {/* Signal Risk / Reward Shaded Zones */}
              {signal && (signal.direction === 'LONG' || signal.direction === 'SHORT') && (() => {
                const entryMid = (signal.entryZone.min + signal.entryZone.max) / 2;
                if (!Number.isFinite(entryMid) || entryMid <= 0) return null;
                const entryY = yOf(entryMid);
                const slY = yOf(signal.stopLoss);
                const tpY = yOf(signal.takeProfit1);
                return (
                  <g clipPath={`url(#price-clip-${symbol})`} pointerEvents="none">
                    <rect
                      x={padLeft}
                      y={Math.min(entryY, tpY)}
                      width={plotW}
                      height={Math.max(2, Math.abs(tpY - entryY))}
                      fill="rgba(16, 185, 129, 0.055)"
                    />
                    <rect
                      x={padLeft}
                      y={Math.min(entryY, slY)}
                      width={plotW}
                      height={Math.max(2, Math.abs(slY - entryY))}
                      fill="rgba(244, 63, 94, 0.055)"
                    />
                  </g>
                );
              })()}

              {/* Bollinger Bands (20,2) Shaded Envelope */}
              {showBollinger && (
                <g clipPath={`url(#price-clip-${symbol})`} pointerEvents="none" data-testid="chart-bollinger-bands">
                  {bbAreaPath && <path d={bbAreaPath} fill="rgba(56, 189, 248, 0.065)" />}
                  {bbUpperPath && <path d={bbUpperPath} fill="none" stroke="#38BDF8" strokeWidth="1" opacity={0.55} />}
                  {bbMidPath && <path d={bbMidPath} fill="none" stroke="#38BDF8" strokeWidth="0.9" strokeDasharray="3 3" opacity={0.45} />}
                  {bbLowerPath && <path d={bbLowerPath} fill="none" stroke="#38BDF8" strokeWidth="1" opacity={0.55} />}
                </g>
              )}

              {/* Liquidation Cluster Heatmap Bands */}
              {showLiquidationBands && liquidationClusters && (
                <g clipPath={`url(#price-clip-${symbol})`} pointerEvents="none">
                  {liquidationClusters.map((c) => {
                    if (c.bandMax < minPrice || c.bandMin > maxPrice) return null;
                    const topY = Math.max(padTop, yOf(Math.min(maxPrice, c.bandMax)));
                    const botY = Math.min(padTop + priceH, yOf(Math.max(minPrice, c.bandMin)));
                    const bandH = Math.max(4, botY - topY);
                    const isShortLiq = c.side === 'SHORT_LIQ';
                    const fillHex = isShortLiq ? '#F43F5E' : '#10B981';
                    const fillOpacity = 0.08 + (c.intensityScore / 100) * 0.14;
                    const barW = Math.max(36, (plotW * 0.22 * c.intensityScore) / 100);
                    return (
                      <g key={c.id} data-testid={`chart-liq-band-${c.id}`}>
                        <rect
                          x={width - padRight - barW}
                          y={topY}
                          width={barW}
                          height={bandH}
                          fill={fillHex}
                          fillOpacity={fillOpacity}
                          rx={2}
                        />
                        <line
                          x1={width - padRight - barW}
                          x2={width - padRight}
                          y1={(topY + botY) / 2}
                          y2={(topY + botY) / 2}
                          stroke={fillHex}
                          strokeOpacity={0.5}
                          strokeWidth={0.9}
                          strokeDasharray="2 2"
                        />
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Volume Bars (Dedicated Bottom Subplot) */}
              {displayCandles.map((c, i) => {
                const x = padLeft + i * xStep + xStep / 2;
                const bull = c.close >= c.open;
                const color = bull ? '#10B981' : '#EF4444';
                const barH = Math.max(1.5, (c.volume / Math.max(1e-9, maxVol)) * (volH - 4));
                return (
                  <rect
                    key={`vol-${c.time}`}
                    x={x - candleW / 2}
                    y={volTop + volH - barH}
                    width={candleW}
                    height={barH}
                    fill={color}
                    opacity={hoverIdx === i ? 0.65 : 0.28}
                    rx={0.5}
                    pointerEvents="none"
                  />
                );
              })}

              {/* RSI(14) Oscillator Sub-Pane */}
              {showRsiPane && (
                <g data-testid="chart-rsi-pane" pointerEvents="none">
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={rsiTop - 5}
                    y2={rsiTop - 5}
                    stroke="#29241E"
                    strokeWidth="1"
                  />
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={yOfRsi(70)}
                    y2={yOfRsi(70)}
                    stroke="#44403C"
                    strokeDasharray="2 3"
                    strokeWidth="0.8"
                  />
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={yOfRsi(30)}
                    y2={yOfRsi(30)}
                    stroke="#44403C"
                    strokeDasharray="2 3"
                    strokeWidth="0.8"
                  />
                  <text
                    x={padLeft + 4}
                    y={rsiTop + 10}
                    fill="#A78BFA"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    RSI14
                  </text>
                  <text
                    x={width - padRight + 6}
                    y={yOfRsi(70) + 3}
                    fill="#78716C"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    70
                  </text>
                  <text
                    x={width - padRight + 6}
                    y={yOfRsi(30) + 3}
                    fill="#78716C"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    30
                  </text>
                  {rsiPath && (
                    <path d={rsiPath} fill="none" stroke="#A78BFA" strokeWidth="1.35" opacity={0.9} />
                  )}
                  {lastValidRsi !== null && (
                    <text
                      x={width - padRight + 6}
                      y={Math.max(rsiTop + 10, Math.min(rsiTop + rsiHeight - 3, yOfRsi(lastValidRsi) + 3.5))}
                      fill="#DDD6FE"
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {lastValidRsi.toFixed(0)}
                    </text>
                  )}
                </g>
              )}

              {/* Candlesticks */}
              <g clipPath={`url(#price-clip-${symbol})`} pointerEvents="none">
                {displayCandles.map((c, i) => {
                  const x = padLeft + i * xStep + xStep / 2;
                  const bull = c.close >= c.open;
                  const color = bull ? '#10B981' : '#F43F5E';
                  const yHigh = yOf(c.high);
                  const yLow = yOf(c.low);
                  const yOpen = yOf(c.open);
                  const yClose = yOf(c.close);
                  const bodyTop = Math.min(yOpen, yClose);
                  const bodyH = Math.max(1.8, Math.abs(yOpen - yClose));

                  return (
                    <g key={c.time} opacity={hoverIdx !== null && hoverIdx !== i ? 0.86 : 1}>
                      <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1.3} />
                      <rect
                        x={x - candleW / 2}
                        y={bodyTop}
                        width={candleW}
                        height={bodyH}
                        fill={color}
                        rx={0.8}
                      />
                    </g>
                  );
                })}

                {/* VWAP & EMA Overlays */}
                {showEmaOverlays && typeof vwap === 'number' && vwap >= minPrice && vwap <= maxPrice && (
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={yOf(vwap)}
                    y2={yOf(vwap)}
                    stroke="#38BDF8"
                    strokeWidth="1.1"
                    strokeDasharray="5 4"
                    opacity={0.7}
                  />
                )}
                {ema21Path && (
                  <path d={ema21Path} fill="none" stroke="#CBD5E1" strokeWidth="1.3" opacity={0.75} />
                )}
                {ema9Path && (
                  <path d={ema9Path} fill="none" stroke="#FBBF24" strokeWidth="1.5" opacity={0.92} />
                )}
              </g>

              {/* Swing High & Swing Low Auto Markers */}
              {swingExtremes && (() => {
                const hiX = padLeft + swingExtremes.highIndex * xStep + xStep / 2;
                const hiY = Math.max(padTop + 12, yOf(swingExtremes.highPrice) - 5);
                const loX = padLeft + swingExtremes.lowIndex * xStep + xStep / 2;
                const loY = Math.min(padTop + priceH - 4, yOf(swingExtremes.lowPrice) + 12);
                const hiAnchor = hiX > width - padRight - 70 ? 'end' : hiX < padLeft + 55 ? 'start' : 'middle';
                const loAnchor = loX > width - padRight - 70 ? 'end' : loX < padLeft + 55 ? 'start' : 'middle';
                return (
                  <g pointerEvents="none" data-testid="chart-swing-markers">
                    <text
                      x={hiX}
                      y={hiY}
                      textAnchor={hiAnchor}
                      fill="#6EE7B7"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {swingHighLabel} {formatChartAxisPrice(swingExtremes.highPrice)}
                    </text>
                    <text
                      x={loX}
                      y={loY}
                      textAnchor={loAnchor}
                      fill="#FDA4AF"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {swingLowLabel} {formatChartAxisPrice(swingExtremes.lowPrice)}
                    </text>
                  </g>
                );
              })()}

              {/* Institutional Stop-Hunt / Liquidity Sweep Reversal Marker */}
              {liquiditySweep?.detected && liquiditySweep.candleTime > 0 && (() => {
                const sweepIdx = displayCandles.findIndex((c) => c.time === liquiditySweep.candleTime);
                if (sweepIdx < 0) return null;
                const isBull = liquiditySweep.direction === 'BULLISH_REVERSAL';
                const x = padLeft + sweepIdx * xStep + xStep / 2;
                const yExt = yOf(liquiditySweep.wickExtremePrice);
                const rawY = isBull
                  ? Math.min(padTop + priceH - 12, yExt + 14)
                  : Math.max(padTop + 14, yExt - 12);
                const anchor = x > width - padRight - 72 ? 'end' : x < padLeft + 60 ? 'start' : 'middle';
                const strokeHex = isBull ? '#34D399' : '#FB7185';
                return (
                  <g pointerEvents="none" data-testid="chart-liquidity-sweep-marker">
                    <circle
                      cx={x}
                      cy={yExt}
                      r={4}
                      fill={strokeHex}
                      fillOpacity={0.28}
                      stroke={strokeHex}
                      strokeWidth={1.3}
                    />
                    <text
                      x={x}
                      y={rawY}
                      textAnchor={anchor}
                      fill={strokeHex}
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {isBull ? '⚡ Sweep Low' : '⚡ Sweep High'} ({liquiditySweep.strengthScore})
                    </text>
                  </g>
                );
              })()}

              {/* Interactive Price & Time Ruler Box */}
              {activeRuler && (() => {
                const x1 = padLeft + activeRuler.fromIndex * xStep + xStep / 2;
                const x2 = padLeft + activeRuler.toIndex * xStep + xStep / 2;
                const y1 = yOf(activeRuler.fromPrice);
                const y2 = yOf(activeRuler.toPrice);
                const leftX = Math.min(x1, x2);
                const topY = Math.min(y1, y2);
                const boxW = Math.max(4, Math.abs(x2 - x1));
                const boxH = Math.max(4, Math.abs(y2 - y1));
                const isUp = activeRuler.pctChange >= 0;
                const strokeHex = isUp ? '#10B981' : '#F43F5E';
                const fillHex = isUp ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)';
                const infoW = isMobile ? 164 : 210;
                const infoX = Math.max(padLeft + 4, Math.min(width - padRight - infoW - 4, (x1 + x2) / 2 - infoW / 2));
                const infoY = topY > padTop + 42 ? topY - 36 : Math.min(padTop + priceH - 36, topY + boxH + 6);
                return (
                  <g pointerEvents="none" data-testid="chart-ruler-overlay">
                    <rect
                      x={leftX}
                      y={topY}
                      width={boxW}
                      height={boxH}
                      fill={fillHex}
                      stroke={strokeHex}
                      strokeWidth="1.2"
                      strokeDasharray="3 3"
                    />
                    <rect
                      x={infoX}
                      y={infoY}
                      width={infoW}
                      height={32}
                      rx={4}
                      fill="#0A0908"
                      fillOpacity={0.95}
                      stroke={strokeHex}
                      strokeWidth="1"
                    />
                    <text
                      x={infoX + 8}
                      y={infoY + 13}
                      fill={isUp ? '#6EE7B7' : '#FDA4AF'}
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {activeRuler.pctChange >= 0 ? '+' : ''}
                      {activeRuler.pctChange}% ({activeRuler.priceDelta >= 0 ? '+' : ''}
                      {formatChartAxisPrice(Math.abs(activeRuler.priceDelta))})
                    </text>
                    <text
                      x={infoX + 8}
                      y={infoY + 26}
                      fill="#A8A29E"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {activeRuler.barsCount} {t('nến', 'bars')} · {formatDurationVi(activeRuler.durationMs, locale)}
                    </text>
                  </g>
                );
              })()}

              {/* Signal SL / TP1 Dashed Lines */}
              {signal && (signal.direction === 'LONG' || signal.direction === 'SHORT') && (() => {
                const slY = yOf(signal.stopLoss);
                const tpY = yOf(signal.takeProfit1);
                const slIn = slY >= padTop && slY <= padTop + priceH;
                const tpIn = tpY >= padTop && tpY <= padTop + priceH;
                const clampedSlY = Math.max(padTop + 14, Math.min(padTop + priceH - 4, slY - 4));
                const clampedTpY = Math.max(padTop + 14, Math.min(padTop + priceH - 4, tpY - 4));
                const boxW = isMobile ? 96 : 114;
                const boxX = width - padRight - boxW - 6;

                return (
                  <g pointerEvents="none">
                    {slIn && (
                      <>
                        <line
                          x1={padLeft}
                          x2={width - padRight}
                          y1={slY}
                          y2={slY}
                          stroke="#EF4444"
                          strokeDasharray="4 4"
                          strokeWidth="1.2"
                          opacity={0.8}
                        />
                        <rect
                          x={boxX}
                          y={clampedSlY - 12}
                          width={boxW}
                          height={16}
                          rx={3}
                          fill="#0A0908"
                          fillOpacity={0.94}
                          stroke="#EF4444"
                          strokeOpacity={0.65}
                          strokeWidth={0.9}
                        />
                        <text
                          x={width - padRight - 10}
                          y={clampedSlY}
                          textAnchor="end"
                          fill="#FCA5A5"
                          fontSize={tagFont}
                          fontWeight="600"
                          fontFamily="JetBrains Mono, ui-monospace, monospace"
                        >
                          SL {formatChartAxisPrice(signal.stopLoss)}
                        </text>
                      </>
                    )}

                    {tpIn && (
                      <>
                        <line
                          x1={padLeft}
                          x2={width - padRight}
                          y1={tpY}
                          y2={tpY}
                          stroke="#10B981"
                          strokeDasharray="4 4"
                          strokeWidth="1.2"
                          opacity={0.8}
                        />
                        <rect
                          x={boxX}
                          y={clampedTpY - 12}
                          width={boxW}
                          height={16}
                          rx={3}
                          fill="#0A0908"
                          fillOpacity={0.94}
                          stroke="#10B981"
                          strokeOpacity={0.65}
                          strokeWidth={0.9}
                        />
                        <text
                          x={width - padRight - 10}
                          y={clampedTpY}
                          textAnchor="end"
                          fill="#6EE7B7"
                          fontSize={tagFont}
                          fontWeight="600"
                          fontFamily="JetBrains Mono, ui-monospace, monospace"
                        >
                          TP1 {formatChartAxisPrice(signal.takeProfit1)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })()}

              {/* Drawn Interactive Price Target Lines & Support/Resistance Zones */}
              {resolvedTargets.map(({ target, y, rightCenterY, leftCenterY }) => {
                const style = ROLE_STYLES[target.role];
                const distPct = computePriceTargetDistancePct(target.price, currentPrice);
                const distText = `${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`;
                const compactName = target.label
                  .replace(/^Kháng cự KT\s*/i, '')
                  .replace(/^Hỗ trợ KT\s*/i, '')
                  .slice(0, 12);
                const labelText = isMobile ? `${compactName} ${distText}` : `${target.label} (${distText})`;
                const labelBoxW = isMobile
                  ? Math.min(118, Math.max(72, labelText.length * 6.3 + 16))
                  : Math.min(225, Math.max(112, labelText.length * 6.5 + 22));
                const isDragging = dragTargetId === target.id;
                const rightBoxTop = rightCenterY - 9;

                return (
                  <g key={target.id} data-testid={`chart-target-line-${target.id}`}>
                    <rect
                      x={padLeft}
                      y={Math.max(padTop, y - 5)}
                      width={plotW}
                      height={10}
                      fill={style.bandFill}
                      pointerEvents="none"
                    />
                    <line
                      x1={padLeft}
                      x2={width - padRight}
                      y1={y}
                      y2={y}
                      stroke={style.stroke}
                      strokeWidth={isDragging ? 2.2 : 1.6}
                      strokeDasharray={target.role === 'TARGET' ? '6 3' : undefined}
                      pointerEvents="none"
                    />
                    {Math.abs(rightCenterY - y) > 2 && (
                      <line
                        x1={width - padRight}
                        x2={width - padRight + 3}
                        y1={y}
                        y2={rightCenterY}
                        stroke={style.stroke}
                        strokeWidth={1}
                        opacity={0.7}
                        pointerEvents="none"
                      />
                    )}

                    <g
                      className="cursor-ns-resize"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (!svgRef.current) return;
                        const rect = svgRef.current.getBoundingClientRect();
                        const { svgY } = clientToSvgCoords(e.clientX, e.clientY, rect);
                        dragStartYRef.current = svgY;
                        didDragRef.current = false;
                        setDragTargetId(target.id);
                      }}
                    >
                      <rect
                        x={padLeft + 6}
                        y={leftCenterY - 9}
                        width={labelBoxW}
                        height={17}
                        rx={4}
                        fill="#0A0908"
                        fillOpacity={0.92}
                        stroke={style.badgeBorder}
                        strokeWidth={isDragging ? 1.4 : 0.85}
                      />
                      <text
                        x={padLeft + 11}
                        y={leftCenterY + 3}
                        fill={style.textHex}
                        fontSize={tagFont}
                        fontWeight="600"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {isMobile ? labelText : `⋮ ${labelText}`}
                      </text>
                    </g>

                    <g pointerEvents="none">
                      <rect
                        x={width - padRight + 2}
                        y={rightBoxTop}
                        width={padRight - 4}
                        height={18}
                        rx={3}
                        fill="#0A0908"
                        fillOpacity={1}
                        stroke={style.badgeBorder}
                        strokeWidth={1}
                      />
                      <text
                        x={width - padRight + 6}
                        y={rightCenterY + 3.5}
                        fill={style.textHex}
                        fontSize={axisFont}
                        fontWeight="700"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {formatChartAxisPrice(target.price)}
                      </text>
                    </g>

                    <rect
                      x={padLeft}
                      y={Math.max(padTop, y - 8)}
                      width={plotW}
                      height={16}
                      fill="transparent"
                      className="cursor-ns-resize"
                      onClick={(e) => {
                        if (!isDrawMode && !isMeasureMode) e.stopPropagation();
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (!svgRef.current) return;
                        const rect = svgRef.current.getBoundingClientRect();
                        const { svgY } = clientToSvgCoords(e.clientX, e.clientY, rect);
                        dragStartYRef.current = svgY;
                        didDragRef.current = false;
                        setDragTargetId(target.id);
                      }}
                    />
                  </g>
                );
              })}

              {/* Current Live Price Line & High-Contrast Axis Badge */}
              {hasLiveInPlot && (() => {
                const last = displayCandles[displayCandles.length - 1];
                const isBull = last ? last.close >= last.open : true;
                const liveBg = isBull ? '#10B981' : '#F43F5E';
                return (
                  <g pointerEvents="none">
                    <line
                      x1={padLeft}
                      x2={width - padRight}
                      y1={liveY}
                      y2={liveY}
                      stroke={liveBg}
                      strokeOpacity={0.55}
                      strokeDasharray="3 3"
                      strokeWidth="1.1"
                    />
                    <rect
                      x={width - padRight + 2}
                      y={liveTagY}
                      width={padRight - 4}
                      height={19}
                      rx={3}
                      fill={liveBg}
                    />
                    <text
                      x={width - padRight + 6}
                      y={liveTagY + 13}
                      fill="#0A0908"
                      fontSize={axisFont}
                      fontWeight="700"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {formatChartAxisPrice(currentPrice)}
                    </text>
                  </g>
                );
              })()}

              {/* Interactive Crosshair (X Time Pill + Y Price Pill) */}
              {hoverIdx !== null && displayCandles[hoverIdx] && (() => {
                const cx = padLeft + hoverIdx * xStep + xStep / 2;
                const hoveredBar = displayCandles[hoverIdx];
                const timeLabel = formatXAxisTimestamp(hoveredBar.time, timeframe, locale);
                const pillW = 46;
                const pillX = Math.max(padLeft, Math.min(width - padRight - pillW, cx - pillW / 2));

                return (
                  <g pointerEvents="none">
                    <line
                      x1={cx}
                      x2={cx}
                      y1={padTop}
                      y2={padTop + totalPlotH}
                      stroke="#78716C"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    <rect
                      x={pillX}
                      y={padTop + totalPlotH + 3}
                      width={pillW}
                      height={16}
                      rx={3}
                      fill="#292524"
                      stroke="#57534E"
                      strokeWidth={0.8}
                    />
                    <text
                      x={pillX + pillW / 2}
                      y={padTop + totalPlotH + 14}
                      textAnchor="middle"
                      fill="#F5F5F4"
                      fontSize="10"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {timeLabel}
                    </text>
                  </g>
                );
              })()}

              {/* Crosshair Horizontal Line & Right Axis Tag */}
              {hoverSvgY !== null && hoverPrice !== null && !dragTargetId && (
                <g pointerEvents="none" data-testid={isDrawMode ? 'draw-preview-crosshair' : 'chart-hover-crosshair'}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={hoverSvgY}
                    y2={hoverSvgY}
                    stroke={isDrawMode ? hoverStyle.stroke : '#78716C'}
                    strokeDasharray={isDrawMode ? '4 3' : '2 3'}
                    strokeWidth={isDrawMode ? '1.3' : '1'}
                    opacity={0.85}
                  />
                  <rect
                    x={width - padRight + 2}
                    y={Math.max(padTop, Math.min(padTop + priceH - 18, hoverSvgY - 9))}
                    width={padRight - 4}
                    height={18}
                    rx={3}
                    fill={isDrawMode ? hoverStyle.stroke : '#292524'}
                    stroke={isDrawMode ? hoverStyle.stroke : '#78716C'}
                    strokeWidth={0.8}
                  />
                  <text
                    x={width - padRight + 6}
                    y={Math.max(padTop + 12.5, Math.min(padTop + priceH - 5, hoverSvgY + 3.5))}
                    fill={isDrawMode ? '#0A0908' : '#F5F5F4'}
                    fontSize={axisFont}
                    fontWeight="700"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    {formatChartAxisPrice(hoverPrice)}
                  </text>

                  {isDrawMode && (
                    <>
                      <rect
                        x={padLeft + 8}
                        y={Math.max(padTop + 2, Math.min(padTop + priceH - 20, hoverSvgY - 20))}
                        width={176}
                        height={17}
                        rx={3}
                        fill="#0A0908"
                        fillOpacity={0.94}
                        stroke={hoverStyle.badgeBorder}
                        strokeWidth={0.9}
                      />
                      <text
                        x={padLeft + 14}
                        y={Math.max(padTop + 14, Math.min(padTop + priceH - 8, hoverSvgY - 8))}
                        fill={hoverStyle.textHex}
                        fontSize={tagFont}
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        + {getPriceTargetRoleLabel(hoverRole, locale)} (
                        {computePriceTargetDistancePct(hoverPrice, currentPrice) >= 0 ? '+' : ''}
                        {computePriceTargetDistancePct(hoverPrice, currentPrice).toFixed(2)}%)
                      </text>
                    </>
                  )}
                </g>
              )}
            </svg>
          </div>
        );
      })()}

      {/* 4. Smart Institutional Confluence Footer (Nearest Liquidation Magnet + Trend Channel + Swing Extremes) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {nearestLiqCluster ? (
            <span>
              {t('Nam châm thanh lý gần nhất:', 'Nearest Liquidation Magnet:')}{' '}
              <strong className={nearestLiqCluster.side === 'SHORT_LIQ' ? 'text-rose-400' : 'text-emerald-400'}>
                {formatChartAxisPrice(nearestLiqCluster.price)}
              </strong>{' '}
              ({nearestLiqCluster.distancePct >= 0 ? '+' : ''}
              {nearestLiqCluster.distancePct}% · {formatCompactUsd(nearestLiqCluster.estimatedUsd)})
            </span>
          ) : (
            <span>
              {isMeasureMode
                ? t('Chạm 2 điểm trên biểu đồ để đo biên độ giá & thời gian', 'Click 2 points on chart to measure price % & bars')
                : t('Di chuột hoặc chạm vào nến để soi OHLCV từng phiên', 'Hover or tap candles to inspect session OHLCV')}
            </span>
          )}

          {showSmcOverlays && trendChannel && (
            <span>
              {t('Kênh AI:', 'AI Channel:')}{' '}
              <strong
                className={
                  trendChannel.direction === 'UP'
                    ? 'text-emerald-400'
                    : trendChannel.direction === 'DOWN'
                    ? 'text-rose-400'
                    : 'text-amber-300'
                }
              >
                {trendChannel.direction === 'UP'
                  ? t('Tăng', 'Uptrend')
                  : trendChannel.direction === 'DOWN'
                  ? t('Giảm', 'Downtrend')
                  : t('Đi ngang', 'Range')}
              </strong>{' '}
              ({trendChannel.slopePctPerBar >= 0 ? '+' : ''}
              {trendChannel.slopePctPerBar.toFixed(2)}%/n)
            </span>
          )}

          {liquiditySweep?.detected && (
            <span className={liquiditySweep.direction === 'BULLISH_REVERSAL' ? 'text-emerald-400' : 'text-rose-400'}>
              ⚡ {liquiditySweep.direction === 'BULLISH_REVERSAL' ? t('Quét Đáy LONG', 'Bull Sweep') : t('Quét Đỉnh SHORT', 'Bear Sweep')} ({liquiditySweep.strengthScore}/100)
            </span>
          )}
        </div>

        {swingExtremes && (
          <span>
            {swingLowLabel} <strong className="text-rose-300">{formatChartAxisPrice(swingExtremes.lowPrice)}</strong>
            <span className="mx-1.5 text-stone-600">·</span>
            {swingHighLabel} <strong className="text-emerald-300">{formatChartAxisPrice(swingExtremes.highPrice)}</strong>
          </span>
        )}
      </div>

      {/* 5. Price Target Management Strip */}
      {targets.length > 0 ? (
        <div className="border-t border-stone-800/80 pt-2.5 space-y-1.5" data-testid="price-targets-list">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-stone-300">
              <Layers className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {t('Các vùng Price Target đang theo dõi', 'Active Price Targets')} ({targets.length})
              </span>
            </span>
            <span>{t('Kéo đường kẻ trực tiếp trên biểu đồ để tinh chỉnh mức giá', 'Drag lines directly on the chart to adjust price levels')}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {targets.map((target) => {
              const style = ROLE_STYLES[target.role];
              const distPct = computePriceTargetDistancePct(target.price, currentPrice);
              const isOutOfView = target.price < minPrice || target.price > maxPrice;
              const isEditing = editingTargetId === target.id;

              return (
                <div
                  key={target.id}
                  data-testid={`price-target-item-${target.id}`}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => handleCycleRole(target.id)}
                      title={t('Nhấn để đổi Hỗ trợ / Kháng cự / Mục tiêu', 'Click to cycle Support / Resistance / Target')}
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${style.bgClass}`}
                    >
                      {getPriceTargetRoleLabel(target.role, locale)}
                    </button>

                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleCommitRename(target.id);
                        }}
                        className="flex items-center gap-1 min-w-0 flex-1"
                      >
                        <input
                          type="text"
                          value={editingLabel}
                          onChange={(e) => setEditingLabel(e.target.value)}
                          onBlur={() => handleCommitRename(target.id)}
                          autoFocus
                          className="w-full max-w-[130px] rounded border border-amber-400 bg-[#14120F] px-1.5 py-0.5 text-xs text-stone-100 focus:outline-none"
                        />
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTargetId(target.id);
                          setEditingLabel(target.label);
                        }}
                        className="truncate text-stone-300 hover:text-amber-300 text-left min-w-0"
                        title={t('Nhấn để đổi tên nhãn', 'Click to rename target')}
                      >
                        {target.label}
                      </button>
                    )}
                    {isOutOfView && (
                      <span className="text-[10px] text-stone-500 shrink-0" title={t('Mức giá nằm ngoài khung hiển thị hiện tại', 'Price is outside current chart range')}>
                        · {t('Ngoài khung', 'Off-range')}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                    <span className={`font-semibold ${style.textClass}`}>
                      {formatPrice(target.price)}
                    </span>
                    <span className={`text-[11px] ${distPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {distPct >= 0 ? '+' : ''}
                      {distPct.toFixed(2)}%
                    </span>

                    {onCreatePriceAlert && (
                      <button
                        type="button"
                        onClick={() => onCreatePriceAlert(target)}
                        className="rounded border border-stone-700 bg-[#161310] p-1 text-amber-300 hover:border-amber-400 hover:bg-amber-500/15"
                        title={t('Đặt cảnh báo giá tại mức Price Target này', 'Create price alert at this target')}
                        aria-label={`${t('Đặt cảnh báo giá', 'Create price alert')} ${formatPrice(target.price)}`}
                      >
                        <Bell className="w-3 h-3" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleRemoveTarget(target.id)}
                      className="rounded border border-stone-800 bg-[#161310] p-1 text-stone-400 hover:border-rose-500/40 hover:text-rose-300"
                      title={t('Xóa Price Target', 'Remove Price Target')}
                      aria-label={`${t('Xóa', 'Delete')} ${target.label}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 border-t border-stone-800/70 pt-2 text-[11px] text-stone-400">
          <Crosshair className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            {locale === 'en' ? (
              <>
                Enable <strong className="text-stone-200">Price Target</strong> to draw levels, tap{' '}
                <strong className="text-stone-200">Auto S/R</strong>, or use{' '}
                <strong className="text-stone-200">Measure</strong> to inspect price &amp; time swings.
              </>
            ) : (
              <>
                Chọn <strong className="text-stone-200">Vẽ Price Target</strong> để đặt mốc giá, nhấn{' '}
                <strong className="text-stone-200">Gợi ý S/R</strong>, hoặc bật{' '}
                <strong className="text-stone-200">Đo %</strong> để đo biên độ trực tiếp trên nến.
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
};
