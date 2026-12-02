import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Crosshair, Layers, Magnet, PenLine, Plus, Sparkles, Trash2 } from 'lucide-react';
import { calcEMA } from '../engine/quant';
import {
  buildTargetsFromTechnicalLevels,
  computePriceTargetDistancePct,
  createPriceTarget,
  cyclePriceTargetRole,
  getPriceTargetRoleLabelVi,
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
import { LiquidationCluster, OHLCV, TradingSignal } from '../engine/types';
import { formatPrice, formatTimeVi } from '../utils/format';

interface CandlestickChartProps {
  candles: OHLCV[];
  signal?: TradingSignal | null;
  height?: number;
  symbol?: string;
  livePrice?: number;
  supportLevels?: number[];
  resistanceLevels?: number[];
  liquidationClusters?: LiquidationCluster[];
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
    dotClass: string;
  }
> = {
  SUPPORT: {
    stroke: '#34D399',
    textHex: '#6EE7B7',
    bandFill: 'rgba(16, 185, 129, 0.11)',
    badgeBorder: '#10B981',
    textClass: 'text-emerald-300',
    bgClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    dotClass: 'bg-emerald-400',
  },
  RESISTANCE: {
    stroke: '#FB7185',
    textHex: '#FDA4AF',
    bandFill: 'rgba(244, 63, 94, 0.11)',
    badgeBorder: '#F43F5E',
    textClass: 'text-rose-300',
    bgClass: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    dotClass: 'bg-rose-400',
  },
  TARGET: {
    stroke: '#FBBF24',
    textHex: '#FDE68A',
    bandFill: 'rgba(245, 158, 11, 0.12)',
    badgeBorder: '#F59E0B',
    textClass: 'text-amber-300',
    bgClass: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    dotClass: 'bg-amber-400',
  },
};

const DRAW_MODES: { value: PriceTargetDrawMode; label: string }[] = [
  { value: 'AUTO', label: 'Tự động S/R' },
  { value: 'SUPPORT', label: 'Hỗ trợ' },
  { value: 'RESISTANCE', label: 'Kháng cự' },
  { value: 'TARGET', label: 'Mục tiêu' },
];

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  signal,
  height = 330,
  symbol = 'ASSET',
  livePrice,
  supportLevels,
  resistanceLevels,
  liquidationClusters,
  onCreatePriceAlert,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverSvgY, setHoverSvgY] = useState<number | null>(null);
  const [isDrawMode, setIsDrawMode] = useState<boolean>(false);
  const [drawMode, setDrawMode] = useState<PriceTargetDrawMode>('AUTO');
  const [showLiquidationBands, setShowLiquidationBands] = useState<boolean>(true);
  const [targets, setTargets] = useState<PriceTargetLine[]>(() => loadStoredPriceTargets(symbol));
  const [manualPriceInput, setManualPriceInput] = useState<string>('');
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [editingTargetId, setEditingTargetId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState<string>('');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const didDragRef = useRef<boolean>(false);
  const dragStartYRef = useRef<number | null>(null);

  // Sync persisted targets cleanly whenever symbol changes
  useEffect(() => {
    setTargets(loadStoredPriceTargets(symbol));
    setDragTargetId(null);
    setEditingTargetId(null);
  }, [symbol]);

  const persistTargets = (next: PriceTargetLine[]) => {
    const sorted = sortPriceTargetsDesc(next);
    setTargets(sorted);
    saveStoredPriceTargets(symbol, sorted);
  };

  const displayCandles = useMemo(() => candles.slice(-72), [candles]);
  const currentPrice = useMemo(() => {
    if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0) {
      return livePrice;
    }
    const last = displayCandles[displayCandles.length - 1];
    return last?.close ?? 0;
  }, [livePrice, displayCandles]);

  const { minPrice, maxPrice, maxVol, ema9, ema21 } = useMemo(() => {
    if (displayCandles.length === 0) {
      return { minPrice: 0, maxPrice: 1, maxVol: 1, ema9: [], ema21: [] };
    }
    const closes = candles.map((c) => c.close);
    const fullEma9 = calcEMA(closes, 9).slice(-displayCandles.length);
    const fullEma21 = calcEMA(closes, 21).slice(-displayCandles.length);

    let min = Infinity;
    let max = -Infinity;
    let mVol = 1;
    for (const c of displayCandles) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (c.volume > mVol) mVol = c.volume;
    }
    if (signal && (signal.direction === 'LONG' || signal.direction === 'SHORT')) {
      min = Math.min(min, signal.stopLoss * 0.997);
      max = Math.max(max, signal.takeProfit1 * 1.003);
    }

    const withTargets = mergeTargetsIntoPriceDomain(min, max, targets);
    min = withTargets.min;
    max = withTargets.max;

    const pad = (max - min) * 0.08 || max * 0.01;
    return {
      minPrice: Math.max(0, min - pad),
      maxPrice: max + pad,
      maxVol: mVol,
      ema9: fullEma9,
      ema21: fullEma21,
    };
  }, [candles, displayCandles, signal, targets]);

  if (displayCandles.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-stone-800 bg-[#14120F] text-sm text-stone-400">
        Không có dữ liệu nến để hiển thị biểu đồ.
      </div>
    );
  }

  const width = 800;
  const chartHeight = height;
  const padLeft = 8;
  const padRight = 84;
  const padTop = 16;
  const padBottom = 36;
  const plotW = width - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const yOf = (price: number) => {
    const ratio = (price - minPrice) / Math.max(1e-9, maxPrice - minPrice);
    return padTop + plotH * (1 - ratio);
  };
  const xStep = plotW / displayCandles.length;
  const candleW = Math.max(2.5, Math.min(8, xStep * 0.68));

  const buildEmaPath = (arr: number[]) =>
    arr
      .map((v, i) => {
        if (!Number.isFinite(v)) return '';
        const x = padLeft + i * xStep + xStep / 2;
        const y = yOf(v);
        return `${i === 0 || !Number.isFinite(arr[i - 1]) ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .filter(Boolean)
      .join(' ');

  const ema9Path = buildEmaPath(ema9);
  const ema21Path = buildEmaPath(ema21);
  const activeBar = hoverIdx !== null ? displayCandles[hoverIdx] : displayCandles[displayCandles.length - 1];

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

    if (svgY >= padTop - 4 && svgY <= padTop + plotH + 4) {
      setHoverSvgY(Math.max(padTop, Math.min(padTop + plotH, svgY)));
    } else {
      setHoverSvgY(null);
    }

    if (dragTargetId) {
      if (dragStartYRef.current !== null && Math.abs(svgY - dragStartYRef.current) > 2) {
        didDragRef.current = true;
      }
      const nextPrice = svgYToPrice(svgY, padTop, plotH, minPrice, maxPrice, currentPrice);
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
    if (!isDrawMode || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const { svgX, svgY } = clientToSvgCoords(e.clientX, e.clientY, rect);
    if (svgX < padLeft || svgX > width - padRight || svgY < padTop || svgY > padTop + plotH) {
      return;
    }
    const price = svgYToPrice(svgY, padTop, plotH, minPrice, maxPrice, currentPrice);
    const created = createPriceTarget({
      symbol,
      price,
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

  const hoverPrice =
    isDrawMode && hoverSvgY !== null && !dragTargetId
      ? svgYToPrice(hoverSvgY, padTop, plotH, minPrice, maxPrice, currentPrice)
      : null;
  const hoverRole: PriceTargetRole =
    hoverPrice !== null ? resolvePriceTargetRole(hoverPrice, currentPrice, drawMode) : 'TARGET';
  const hoverStyle = ROLE_STYLES[hoverRole];
  const hasTechnicalSR = (supportLevels?.length ?? 0) > 0 || (resistanceLevels?.length ?? 0) > 0;

  return (
    <div className="rounded-xl border border-stone-800 bg-[#14120F] p-3 space-y-2.5">
      {/* Top OHLCV Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400 font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{formatTimeVi(activeBar.time)}</span>
          <span>O: <strong className="text-stone-200">{formatPrice(activeBar.open)}</strong></span>
          <span>H: <strong className="text-emerald-400">{formatPrice(activeBar.high)}</strong></span>
          <span>L: <strong className="text-rose-400">{formatPrice(activeBar.low)}</strong></span>
          <span>C: <strong className="text-stone-100">{formatPrice(activeBar.close)}</strong></span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-amber-300">EMA9</span>
          <span className="text-stone-400">EMA21</span>
        </div>
      </div>

      {/* Price Target Interactive Drawing Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/90 bg-[#0D0B09] px-2.5 py-2"
        data-testid="price-target-toolbar"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="toggle-price-target-draw"
            aria-pressed={isDrawMode}
            onClick={() => setIsDrawMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
              isDrawMode
                ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.2)]'
                : 'border-stone-700 bg-[#161310] text-stone-200 hover:border-amber-500/50 hover:text-amber-200'
            }`}
          >
            <PenLine className="w-3.5 h-3.5 text-amber-400" />
            <span>{isDrawMode ? 'Đang vẽ · Click lên chart' : 'Vẽ Price Target'}</span>
          </button>

          <div className="flex flex-wrap items-center rounded-md border border-stone-800 bg-[#12100D] p-0.5">
            {DRAW_MODES.map((m) => {
              const active = drawMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  data-testid={`draw-role-${m.value}`}
                  onClick={() => {
                    setDrawMode(m.value);
                    if (!isDrawMode) setIsDrawMode(true);
                  }}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors min-h-[28px] ${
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
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <form onSubmit={handleAddManualTarget} className="flex items-center gap-1">
            <input
              type="number"
              step="any"
              min="0"
              value={manualPriceInput}
              onChange={(e) => setManualPriceInput(e.target.value)}
              placeholder="Mức giá..."
              aria-label="Nhập mức giá Price Target"
              data-testid="manual-price-target-input"
              className="w-32 sm:w-36 rounded-md border border-stone-700 bg-[#14120F] px-2.5 py-1 text-xs font-mono tabular-nums text-stone-100 placeholder:text-stone-500 focus:border-amber-400 focus:outline-none min-h-[34px]"
            />
            <button
              type="submit"
              data-testid="add-manual-price-target"
              className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-[#161310] px-2 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-300 min-h-[34px]"
              title="Thêm mức Price Target thủ công"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>Thêm</span>
            </button>
          </form>

          {hasTechnicalSR && (
            <button
              type="button"
              data-testid="suggest-sr-targets"
              onClick={handleSeedTechnicalSR}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 min-h-[34px]"
              title="Tự động gắn các vùng Hỗ trợ & Kháng cự từ chỉ báo kỹ thuật"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Gợi ý S/R</span>
            </button>
          )}

          {liquidationClusters && liquidationClusters.length > 0 && (
            <button
              type="button"
              data-testid="toggle-liquidation-bands"
              aria-pressed={showLiquidationBands}
              onClick={() => setShowLiquidationBands((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors min-h-[34px] ${
                showLiquidationBands
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : 'border-stone-800 bg-[#161310] text-stone-400 hover:text-stone-200'
              }`}
              title="Bật/tắt các vùng Cụm Thanh lý đòn bẩy trên biểu đồ"
            >
              <Magnet className="w-3.5 h-3.5 text-amber-400" />
              <span>Cụm Thanh lý</span>
            </button>
          )}

          {targets.length > 0 && (
            <button
              type="button"
              data-testid="clear-price-targets"
              onClick={() => persistTargets([])}
              className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-[#161310] px-2 py-1.5 text-[11px] font-medium text-stone-400 hover:border-rose-500/40 hover:text-rose-300 min-h-[34px]"
              title="Xóa toàn bộ đường Price Target của cặp tiền này"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa hết</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Interactive Candlestick SVG */}
      <svg
        ref={svgRef}
        data-testid="candlestick-chart-svg"
        viewBox={`0 0 ${width} ${chartHeight}`}
        className={`w-full h-auto select-none touch-pan-y ${
          dragTargetId ? 'cursor-ns-resize' : isDrawMode ? 'cursor-crosshair' : 'cursor-default'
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
        {/* Horizontal Grid & Price Axis */}
        {[0, 0.25, 0.5, 0.75, 1].map((r) => {
          const p = minPrice + (maxPrice - minPrice) * (1 - r);
          const y = padTop + plotH * r;
          return (
            <g key={r}>
              <line x1={padLeft} x2={width - padRight} y1={y} y2={y} stroke="#26211B" strokeDasharray="3 3" strokeWidth="1" />
              <text x={width - padRight + 6} y={y + 4} fill="#78716C" fontSize="10" fontFamily="JetBrains Mono, monospace">
                {p >= 1000 ? p.toFixed(0) : p >= 1 ? p.toFixed(2) : p.toPrecision(4)}
              </text>
            </g>
          );
        })}

        {/* Liquidation Cluster Heatmap Bands (when within visible price range) */}
        {showLiquidationBands &&
          liquidationClusters &&
          liquidationClusters.map((c) => {
            if (c.bandMax < minPrice || c.bandMin > maxPrice) return null;
            const topY = Math.max(padTop, yOf(Math.min(maxPrice, c.bandMax)));
            const botY = Math.min(padTop + plotH, yOf(Math.max(minPrice, c.bandMin)));
            const bandH = Math.max(4, botY - topY);
            const isShortLiq = c.side === 'SHORT_LIQ';
            const fillHex = isShortLiq ? '#F43F5E' : '#10B981';
            const fillOpacity = 0.06 + (c.intensityScore / 100) * 0.14;
            const barW = Math.max(48, (plotW * 0.26 * c.intensityScore) / 100);
            return (
              <g key={c.id} pointerEvents="none" data-testid={`chart-liq-band-${c.id}`}>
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
                  strokeOpacity={0.45}
                  strokeWidth={0.8}
                  strokeDasharray="2 2"
                />
              </g>
            );
          })}

        {/* Current Live Price Dotted Guide */}
        {currentPrice >= minPrice && currentPrice <= maxPrice && (
          <g pointerEvents="none">
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={yOf(currentPrice)}
              y2={yOf(currentPrice)}
              stroke="#D6D3D1"
              strokeOpacity={0.35}
              strokeDasharray="2 3"
              strokeWidth="1"
            />
            <rect
              x={width - padRight + 2}
              y={Math.max(padTop, Math.min(padTop + plotH - 14, yOf(currentPrice) - 7))}
              width={padRight - 5}
              height={14}
              rx={3}
              fill="#292524"
              stroke="#78716C"
              strokeWidth={0.7}
            />
            <text
              x={width - padRight + 6}
              y={Math.max(padTop + 10, Math.min(padTop + plotH - 4, yOf(currentPrice) + 3))}
              fill="#F5F5F4"
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatPrice(currentPrice)}
            </text>
          </g>
        )}

        {/* Signal Level Dashed Lines */}
        {signal && (signal.direction === 'LONG' || signal.direction === 'SHORT') && (
          <g pointerEvents="none">
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={yOf(signal.stopLoss)}
              y2={yOf(signal.stopLoss)}
              stroke="#EF4444"
              strokeDasharray="4 4"
              strokeWidth="1.2"
              opacity={0.75}
            />
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={yOf(signal.takeProfit1)}
              y2={yOf(signal.takeProfit1)}
              stroke="#10B981"
              strokeDasharray="4 4"
              strokeWidth="1.2"
              opacity={0.75}
            />
          </g>
        )}

        {/* Volume Bars + Candlesticks */}
        {displayCandles.map((c, i) => {
          const x = padLeft + i * xStep + xStep / 2;
          const bull = c.close >= c.open;
          const color = bull ? '#10B981' : '#EF4444';
          const yHigh = yOf(c.high);
          const yLow = yOf(c.low);
          const yOpen = yOf(c.open);
          const yClose = yOf(c.close);
          const bodyTop = Math.min(yOpen, yClose);
          const bodyH = Math.max(1.5, Math.abs(yOpen - yClose));
          const volH = (c.volume / maxVol) * (plotH * 0.18);

          return (
            <g key={c.time} pointerEvents="none">
              <rect
                x={x - candleW / 2}
                y={padTop + plotH - volH}
                width={candleW}
                height={volH}
                fill={color}
                opacity={0.18}
              />
              <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.2" />
              <rect
                x={x - candleW / 2}
                y={bodyTop}
                width={candleW}
                height={bodyH}
                fill={color}
                rx="0.5"
              />
            </g>
          );
        })}

        {/* EMA Overlays */}
        {ema9Path && <path d={ema9Path} fill="none" stroke="#FBBF24" strokeWidth="1.4" opacity={0.9} pointerEvents="none" />}
        {ema21Path && <path d={ema21Path} fill="none" stroke="#A8A29E" strokeWidth="1.3" opacity={0.75} pointerEvents="none" />}

        {/* Signal Level Badges */}
        {signal && (signal.direction === 'LONG' || signal.direction === 'SHORT') && (() => {
          const clampBadgeY = (y: number) => Math.max(padTop + 15, Math.min(padTop + plotH - 4, y - 4));
          const slY = clampBadgeY(yOf(signal.stopLoss));
          const tpY = clampBadgeY(yOf(signal.takeProfit1));
          const boxW = 114;
          const boxX = width - padRight - boxW - 4;
          return (
            <g pointerEvents="none">
              <rect
                x={boxX}
                y={slY - 11}
                width={boxW}
                height={15}
                rx={3}
                fill="#0A0908"
                fillOpacity={0.92}
                stroke="#EF4444"
                strokeOpacity={0.55}
                strokeWidth={0.8}
              />
              <text
                x={width - padRight - 9}
                y={slY}
                textAnchor="end"
                fill="#FCA5A5"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                SL {formatPrice(signal.stopLoss)}
              </text>

              <rect
                x={boxX}
                y={tpY - 11}
                width={boxW}
                height={15}
                rx={3}
                fill="#0A0908"
                fillOpacity={0.92}
                stroke="#10B981"
                strokeOpacity={0.55}
                strokeWidth={0.8}
              />
              <text
                x={width - padRight - 9}
                y={tpY}
                textAnchor="end"
                fill="#6EE7B7"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                TP1 {formatPrice(signal.takeProfit1)}
              </text>
            </g>
          );
        })()}

        {/* Drawn Interactive Price Target Lines & Support/Resistance Zones */}
        {targets.map((target) => {
          const rawY = yOf(target.price);
          const inPlot = rawY >= padTop - 4 && rawY <= padTop + plotH + 4;
          if (!inPlot) return null;

          const y = Math.max(padTop + 2, Math.min(padTop + plotH - 2, rawY));
          const style = ROLE_STYLES[target.role];
          const distPct = computePriceTargetDistancePct(target.price, currentPrice);
          const distText = `${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`;
          const labelText = `${target.label} (${distText})`;
          const labelBoxW = Math.min(220, Math.max(106, labelText.length * 6.4 + 22));
          const badgeY = Math.max(padTop + 10, Math.min(padTop + plotH - 8, y - 9));
          const isDragging = dragTargetId === target.id;

          return (
            <g key={target.id} data-testid={`chart-target-line-${target.id}`}>
              {/* Subtle translucent S/R zone strip */}
              <rect
                x={padLeft}
                y={Math.max(padTop, y - 5)}
                width={plotW}
                height={10}
                fill={style.bandFill}
                pointerEvents="none"
              />

              {/* Primary Price Target Horizontal Line */}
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

              {/* Left Tag Pill inside plot (shows role, label, % distance, and drag handle) */}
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
                  y={badgeY - 8}
                  width={labelBoxW}
                  height={16}
                  rx={4}
                  fill="#0A0908"
                  fillOpacity={0.94}
                  stroke={style.badgeBorder}
                  strokeWidth={isDragging ? 1.4 : 0.9}
                />
                <text
                  x={padLeft + 13}
                  y={badgeY + 3}
                  fill={style.textHex}
                  fontSize="9.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  ⋮ {labelText}
                </text>
              </g>

              {/* Right Axis Price Tag */}
              <g pointerEvents="none">
                <rect
                  x={width - padRight + 2}
                  y={Math.max(padTop, Math.min(padTop + plotH - 16, y - 8))}
                  width={padRight - 4}
                  height={16}
                  rx={3}
                  fill="#0A0908"
                  fillOpacity={1}
                  stroke={style.badgeBorder}
                  strokeWidth={1}
                />
                <text
                  x={width - padRight + 6}
                  y={Math.max(padTop + 11, Math.min(padTop + plotH - 4, y + 3))}
                  fill={style.textHex}
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatPrice(target.price)}
                </text>
              </g>

              {/* Invisible 14px-tall vertical drag hit-target along the whole line */}
              <rect
                x={padLeft}
                y={Math.max(padTop, y - 7)}
                width={plotW}
                height={14}
                fill="transparent"
                className="cursor-ns-resize"
                onClick={(e) => {
                  // Prevent dropping another target right on top of an existing line when not dragging
                  if (!isDrawMode) e.stopPropagation();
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

        {/* Vertical Candle Hover Crosshair */}
        {hoverIdx !== null && (
          <line
            x1={padLeft + hoverIdx * xStep + xStep / 2}
            x2={padLeft + hoverIdx * xStep + xStep / 2}
            y1={padTop}
            y2={padTop + plotH}
            stroke="#57534E"
            strokeDasharray="2 2"
            strokeWidth="1"
            pointerEvents="none"
          />
        )}

        {/* Live Interactive Draw-Mode Horizontal Preview Crosshair + Price Badge */}
        {isDrawMode && hoverSvgY !== null && hoverPrice !== null && !dragTargetId && (
          <g pointerEvents="none" data-testid="draw-preview-crosshair">
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={hoverSvgY}
              y2={hoverSvgY}
              stroke={hoverStyle.stroke}
              strokeDasharray="4 3"
              strokeWidth="1.3"
              opacity={0.9}
            />
            <rect
              x={width - padRight + 2}
              y={Math.max(padTop, Math.min(padTop + plotH - 16, hoverSvgY - 8))}
              width={padRight - 5}
              height={16}
              rx={3}
              fill={hoverStyle.stroke}
            />
            <text
              x={width - padRight + 6}
              y={Math.max(padTop + 11, Math.min(padTop + plotH - 4, hoverSvgY + 3))}
              fill="#0A0908"
              fontSize="9.5"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatPrice(hoverPrice)}
            </text>
            <rect
              x={padLeft + 8}
              y={Math.max(padTop + 2, Math.min(padTop + plotH - 18, hoverSvgY - 17))}
              width={168}
              height={15}
              rx={3}
              fill="#0A0908"
              fillOpacity={0.92}
              stroke={hoverStyle.badgeBorder}
              strokeWidth={0.8}
            />
            <text
              x={padLeft + 14}
              y={Math.max(padTop + 12, Math.min(padTop + plotH - 7, hoverSvgY - 6.5))}
              fill={hoverStyle.textHex}
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
            >
              + {getPriceTargetRoleLabelVi(hoverRole)} ({computePriceTargetDistancePct(hoverPrice, currentPrice) >= 0 ? '+' : ''}
              {computePriceTargetDistancePct(hoverPrice, currentPrice).toFixed(2)}%)
            </text>
          </g>
        )}
      </svg>

      {/* Price Target Management Strip */}
      {targets.length > 0 ? (
        <div className="border-t border-stone-800/80 pt-2.5 space-y-1.5" data-testid="price-targets-list">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-stone-300">
              <Layers className="w-3.5 h-3.5 text-amber-400" />
              <span>Các vùng Price Target đang theo dõi ({targets.length})</span>
            </span>
            <span>Kéo đường kẻ trực tiếp trên biểu đồ để tinh chỉnh mức giá</span>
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
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-[#0D0B09] px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${style.dotClass}`} />
                    <button
                      type="button"
                      onClick={() => handleCycleRole(target.id)}
                      title="Nhấn để chuyển đổi Hỗ trợ / Kháng cự / Mục tiêu"
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${style.bgClass}`}
                    >
                      {getPriceTargetRoleLabelVi(target.role)}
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
                        title="Nhấn để đổi tên nhãn"
                      >
                        {target.label}
                      </button>
                    )}
                    {isOutOfView && (
                      <span className="text-[10px] text-stone-500 shrink-0" title="Mức giá nằm ngoài khung hiển thị hiện tại">
                        · Ngoài khung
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
                        title="Đặt cảnh báo giá tại mức Price Target này"
                        aria-label={`Đặt cảnh báo giá ${formatPrice(target.price)}`}
                      >
                        <Bell className="w-3 h-3" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleRemoveTarget(target.id)}
                      className="rounded border border-stone-800 bg-[#161310] p-1 text-stone-400 hover:border-rose-500/40 hover:text-rose-300"
                      title="Xóa Price Target"
                      aria-label={`Xóa ${target.label}`}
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/70 pt-2 text-[11px] text-stone-400">
          <span className="inline-flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-amber-400" />
            <span>
              Bật <strong className="text-stone-200">Vẽ Price Target</strong> rồi click lên biểu đồ (hoặc dùng{' '}
              <strong className="text-stone-200">Gợi ý S/R</strong>) để xác định vùng Hỗ trợ &amp; Kháng cự tiềm năng.
            </span>
          </span>
        </div>
      )}
    </div>
  );
};
