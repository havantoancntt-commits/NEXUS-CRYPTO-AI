import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  Layers,
  Radar,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { analyzeOrderBookMicrostructure } from '../engine/orderbookDepth';
import {
  LiquiditySweepDetection,
  OrderBookSnapshot,
  OrderBookWallPersistenceReport,
  Timeframe,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd, formatPrice } from '../utils/format';

interface OrderBookMicrostructurePanelProps {
  symbol: string;
  timeframe?: Timeframe;
  currentPrice: number;
  orderBook: OrderBookSnapshot | null;
  initialWallPersistence?: OrderBookWallPersistenceReport | null;
  initialLiquiditySweep?: LiquiditySweepDetection | null;
  onMicrostructureUpdate?: (payload: {
    orderBook: OrderBookSnapshot | null;
    wallPersistence: OrderBookWallPersistenceReport | null;
    liquiditySweep: LiquiditySweepDetection | null;
  }) => void;
}

interface MicrostructurePulseResponse {
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  orderBook: OrderBookSnapshot | null;
  wallPersistence: OrderBookWallPersistenceReport | null;
  liquiditySweep: LiquiditySweepDetection | null;
  timestamp: number;
}

export const OrderBookMicrostructurePanel: React.FC<OrderBookMicrostructurePanelProps> = ({
  symbol,
  timeframe = '1h',
  currentPrice,
  orderBook,
  initialWallPersistence = null,
  initialLiquiditySweep = null,
  onMicrostructureUpdate,
}) => {
  const { t, td } = useLocale();
  const [liveBook, setLiveBook] = useState<OrderBookSnapshot | null>(orderBook);
  const [wallPersistence, setWallPersistence] = useState<OrderBookWallPersistenceReport | null>(
    initialWallPersistence
  );
  const [liquiditySweep, setLiquiditySweep] = useState<LiquiditySweepDetection | null>(
    initialLiquiditySweep
  );

  // Sync cleanly when parent loads a new coin or timeframe
  useEffect(() => {
    setLiveBook(orderBook);
    setWallPersistence(initialWallPersistence);
    setLiquiditySweep(initialLiquiditySweep);
  }, [symbol, timeframe, orderBook, initialWallPersistence, initialLiquiditySweep]);

  // Poll live L2 order book pulses every 6s so multi-frame Wall Persistence (Absorption vs Spoofing) tracks real stability
  useEffect(() => {
    let cancelled = false;
    const pollPulse = async () => {
      try {
        const res = await fetchJsonSafe<MicrostructurePulseResponse>(
          `/api/market/microstructure/${symbol}?timeframe=${timeframe}`,
          undefined,
          'Lỗi cập nhật nhịp L2'
        );
        if (cancelled) return;
        const nextBook = res.orderBook ?? orderBook;
        setLiveBook(nextBook);
        setWallPersistence(res.wallPersistence ?? null);
        setLiquiditySweep(res.liquiditySweep ?? null);
        onMicrostructureUpdate?.({
          orderBook: nextBook,
          wallPersistence: res.wallPersistence ?? null,
          liquiditySweep: res.liquiditySweep ?? null,
        });
      } catch {
        // Silently preserve latest valid snapshot on transient fetch error
      }
    };

    const warmupTimer = setTimeout(() => {
      void pollPulse();
    }, 4500);
    const interval = setInterval(() => {
      void pollPulse();
    }, 6000);

    return () => {
      cancelled = true;
      clearTimeout(warmupTimer);
      clearInterval(interval);
    };
  }, [symbol, timeframe]);

  const activeOrderBook = liveBook ?? orderBook;
  const analysis = useMemo(
    () =>
      analyzeOrderBookMicrostructure(
        activeOrderBook,
        currentPrice,
        wallPersistence,
        liquiditySweep
      ),
    [activeOrderBook, currentPrice, wallPersistence, liquiditySweep]
  );

  const pressureTone =
    analysis.pressureLabel === 'LỰC MUA CHỦ ĐỘNG ÁP ĐẢO'
      ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      : analysis.pressureLabel === 'ÁP LỰC BÁN ÁP ĐẢO'
      ? 'text-rose-400 border-rose-500/30 bg-rose-500/10'
      : 'text-amber-300 border-amber-500/30 bg-amber-500/10';

  const wp = analysis.wallPersistence;
  const sweep = analysis.liquiditySweep;

  const wpVerdictTone =
    wp?.dominantVerdict === 'NGHI VẤN SPOOFING'
      ? 'text-rose-400 border-rose-500/35 bg-rose-500/10'
      : wp?.dominantVerdict === 'HẤP THỤ THẬT'
      ? 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10'
      : wp?.dominantVerdict === 'TƯỜNG BỀN VỮNG'
      ? 'text-amber-300 border-amber-500/35 bg-amber-500/10'
      : 'text-stone-300 border-stone-700 bg-[#12100E]';

  const trackedWallsCombined = useMemo(() => {
    if (!wp) return [];
    return [...wp.trackedBidWalls.slice(0, 2), ...wp.trackedAskWalls.slice(0, 2)];
  }, [wp]);

  const midPointLabel = useMemo(() => {
    if (!analysis.depthCurve.length) return undefined;
    let closest = analysis.depthCurve[0];
    let bestDist = Math.abs(closest.price - analysis.midPrice);
    for (const pt of analysis.depthCurve) {
      const d = Math.abs(pt.price - analysis.midPrice);
      if (d < bestDist) {
        bestDist = d;
        closest = pt;
      }
    }
    return closest.priceLabel;
  }, [analysis.depthCurve, analysis.midPrice]);

  return (
    <section
      data-testid="orderbook-microstructure-panel"
      aria-label={t('Vi cấu trúc Sổ lệnh L2 và Trượt giá Thực thi', 'L2 Order Book Microstructure & Execution Slippage')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              {t(`Vi cấu trúc Sổ lệnh L2 & Mô phỏng Trượt giá (${symbol})`, `L2 Order Book Microstructure & Slippage (${symbol})`)}
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {analysis.available
              ? `${analysis.source} · ${analysis.levelsCount.bids} ${t('mức Bid', 'Bid lvls')} / ${analysis.levelsCount.asks} ${t('mức Ask', 'Ask lvls')} · Spread ${analysis.spreadBps} bps`
              : t('Đang chờ đồng bộ độ sâu L2 từ Binance / Bybit', 'Waiting for live L2 depth sync from Binance / Bybit')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${pressureTone}`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{td(analysis.pressureLabel)}</span>
          </span>
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-1 text-xs font-mono tabular-nums">
            <span className="text-stone-400">{t('Thực thi:', 'Execution:')} </span>
            <span className="font-bold text-amber-300">{analysis.executionQualityScore}/100</span>
          </div>
        </div>
      </div>

      {!analysis.available ? (
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-6 text-center text-xs text-stone-400">
          {td(analysis.summaryVi)}
        </div>
      ) : (
        <>
          {/* 4 Microstructure KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">Microprice (L1 Fair)</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-stone-100">
                {formatPrice(analysis.microprice)}
              </div>
              <div
                className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                  analysis.micropriceSkewBps >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {t('Lệch Mid:', 'Mid Skew:')} {analysis.micropriceSkewBps >= 0 ? '+' : ''}
                {analysis.micropriceSkewBps} bps
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Mất cân bằng L2 (OBI)', 'L2 Imbalance (OBI)')}</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-300">
                {analysis.obiFullPct}% Bid / {(100 - analysis.obiFullPct).toFixed(1)}% Ask
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                {t('Vùng sát giá ±0.5%:', 'Near-touch ±0.5%:')} {analysis.obi05Pct}% Bid
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Độ sâu L2 trong ±0.5%', 'L2 Depth within ±0.5%')}</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-stone-100">
                {formatCompactUsd(analysis.bidDepth05PctUsd + analysis.askDepth05PctUsd)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400 truncate">
                Bid {formatCompactUsd(analysis.bidDepth05PctUsd)} · Ask{' '}
                {formatCompactUsd(analysis.askDepth05PctUsd)}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Trượt giá Lệnh $100K', '$100K Clip Slippage')}</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-300">
                {analysis.slippage100k.buySlippageBps} / {analysis.slippage100k.sellSlippageBps} bps
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                $500K: {analysis.slippage500k.buySlippageBps} / {analysis.slippage500k.sellSlippageBps} bps
              </div>
            </div>
          </div>

          {/* Cumulative L2 Depth Visualization (Clean SVG Bid/Ask Staircase) + Walls & Slippage Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Cumulative Depth Staircase */}
            <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-stone-200">
                  {t('Đường cong Thanh khoản Tích lũy L2 (Bid vs Ask USD)', 'Cumulative L2 Depth Curve (Bid vs Ask USD)')}
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span className="flex items-center gap-1.5 text-emerald-400">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                    {t('Bid Tích lũy', 'Cum. Bids')}
                  </span>
                  <span className="flex items-center gap-1.5 text-rose-400">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-rose-500" />
                    {t('Ask Tích lũy', 'Cum. Asks')}
                  </span>
                </div>
              </div>

              {(() => {
                const curve = analysis.depthCurve;
                if (curve.length < 4) return null;
                const w = 640;
                const h = 210;
                const padL = 8;
                const padR = 52;
                const padT = 12;
                const padB = 22;
                const plotW = w - padL - padR;
                const plotH = h - padT - padB;
                const maxDepth = Math.max(
                  1,
                  ...curve.map((pt) => pt.cumBidUsd ?? pt.cumAskUsd ?? 0)
                );
                const xOfIdx = (idx: number) =>
                  padL + (idx / Math.max(1, curve.length - 1)) * plotW;
                const yOfUsd = (usd: number) =>
                  padT + plotH * (1 - Math.min(1, usd / maxDepth));

                const bidPts = curve
                  .map((pt, i) => (pt.cumBidUsd !== null ? { x: xOfIdx(i), y: yOfUsd(pt.cumBidUsd), pt } : null))
                  .filter((p): p is NonNullable<typeof p> => p !== null);
                const askPts = curve
                  .map((pt, i) => (pt.cumAskUsd !== null ? { x: xOfIdx(i), y: yOfUsd(pt.cumAskUsd), pt } : null))
                  .filter((p): p is NonNullable<typeof p> => p !== null);

                const buildArea = (pts: Array<{ x: number; y: number }>) => {
                  if (pts.length < 2) return { line: '', area: '' };
                  const line = pts
                    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                    .join(' ');
                  const baseY = (padT + plotH).toFixed(1);
                  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`;
                  return { line, area };
                };

                const bidSvg = buildArea(bidPts);
                const askSvg = buildArea(askPts);
                const midIdx = midPointLabel
                  ? curve.findIndex((c) => c.priceLabel === midPointLabel)
                  : Math.floor(curve.length / 2);
                const midX = xOfIdx(Math.max(0, midIdx));

                return (
                  <div className="w-full overflow-hidden">
                    <svg
                      viewBox={`0 0 ${w} ${h}`}
                      className="w-full h-[215px] block"
                      role="img"
                      aria-label={t('Đồ thị độ sâu sổ lệnh L2', 'L2 Order Book Depth Chart')}
                    >
                      {[0.25, 0.5, 0.75, 1].map((frac) => {
                        const val = maxDepth * frac;
                        const y = yOfUsd(val);
                        return (
                          <g key={frac}>
                            <line
                              x1={padL}
                              x2={w - padR}
                              y1={y}
                              y2={y}
                              stroke="#26211B"
                              strokeDasharray="3 3"
                              strokeWidth="1"
                            />
                            <text
                              x={w - padR + 5}
                              y={y + 3.5}
                              fill="#78716C"
                              fontSize="10"
                              fontFamily="JetBrains Mono, ui-monospace, monospace"
                            >
                              {val >= 1_000_000
                                ? `$${(val / 1_000_000).toFixed(1)}M`
                                : `$${Math.round(val / 1000)}K`}
                            </text>
                          </g>
                        );
                      })}

                      <line
                        x1={midX}
                        x2={midX}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="#F59E0B"
                        strokeDasharray="4 4"
                        strokeWidth="1"
                      />

                      {bidSvg.area && <path d={bidSvg.area} fill="rgba(16, 185, 129, 0.2)" />}
                      {bidSvg.line && <path d={bidSvg.line} fill="none" stroke="#10B981" strokeWidth="2" />}
                      {askSvg.area && <path d={askSvg.area} fill="rgba(244, 63, 94, 0.2)" />}
                      {askSvg.line && <path d={askSvg.line} fill="none" stroke="#F43F5E" strokeWidth="2" />}

                      <text
                        x={padL + 4}
                        y={h - 5}
                        fill="#78716C"
                        fontSize="10"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {formatPrice(curve[0].price)}
                      </text>
                      <text
                        x={midX}
                        y={h - 5}
                        textAnchor="middle"
                        fill="#FBBF24"
                        fontSize="10"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        Mid {formatPrice(analysis.midPrice)}
                      </text>
                      <text
                        x={w - padR - 4}
                        y={h - 5}
                        textAnchor="end"
                        fill="#78716C"
                        fontSize="10"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {formatPrice(curve[curve.length - 1].price)}
                      </text>
                    </svg>
                  </div>
                );
              })()}

              <p className="mt-2 text-[11px] text-stone-400 leading-relaxed">{td(analysis.summaryVi)}</p>
            </div>

            {/* Walls + Execution Simulator */}
            <div className="lg:col-span-5 space-y-3">
              {/* Institutional Walls */}
              <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t('Tường Thanh khoản Lớn (L2 Walls)', 'Major Liquidity Walls (L2)')}</span>
                  </span>
                  <span className="text-[11px] font-mono text-stone-400">{t('Tập trung đột biến', 'Dense Clusters')}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                  <div className="space-y-1.5">
                    <div className="text-emerald-400 font-semibold">{t('Hỗ trợ (Bid Walls)', 'Support (Bid Walls)')}</div>
                    {analysis.topBidWalls.map((w, i) => (
                      <div
                        key={`bid-w-${i}`}
                        className="flex items-center justify-between rounded border border-emerald-500/20 bg-emerald-500/5 px-2 py-1"
                      >
                        <span className="text-stone-100">{formatPrice(w.price)}</span>
                        <span className="text-emerald-300">
                          {formatCompactUsd(w.notionalUsd)} ({w.concentrationRatio}x)
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-rose-400 font-semibold">{t('Kháng cự (Ask Walls)', 'Resistance (Ask Walls)')}</div>
                    {analysis.topAskWalls.map((w, i) => (
                      <div
                        key={`ask-w-${i}`}
                        className="flex items-center justify-between rounded border border-rose-500/20 bg-rose-500/5 px-2 py-1"
                      >
                        <span className="text-stone-100">{formatPrice(w.price)}</span>
                        <span className="text-rose-300">
                          {formatCompactUsd(w.notionalUsd)} ({w.concentrationRatio}x)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Execution Slippage Matrix */}
              <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200">
                  <ArrowDownUp className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('Mô phỏng Trượt giá Thực thi (Market Impact)', 'Execution Slippage Simulator (Market Impact)')}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px] font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-stone-800 text-stone-400">
                        <th className="py-1.5 pr-2 font-medium">{t('Quy mô', 'Size')}</th>
                        <th className="py-1.5 px-2 font-medium">{t('Trượt Mua', 'Buy Slip')}</th>
                        <th className="py-1.5 px-2 font-medium">{t('Trượt Bán', 'Sell Slip')}</th>
                        <th className="py-1.5 pl-2 font-medium text-right">{t('Cấp L2', 'L2 Lvls')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800/70">
                      {[analysis.slippage100k, analysis.slippage500k].map((s) => (
                        <tr key={s.clipUsd}>
                          <td className="py-1.5 pr-2 text-stone-200 font-semibold">
                            {formatCompactUsd(s.clipUsd)}
                          </td>
                          <td className="py-1.5 px-2 text-emerald-300">
                            {s.buySlippageBps} bps
                            {!s.fullyFilledBuy ? ' *' : ''}
                          </td>
                          <td className="py-1.5 px-2 text-rose-300">
                            {s.sellSlippageBps} bps
                            {!s.fullyFilledSell ? ' *' : ''}
                          </td>
                          <td className="py-1.5 pl-2 text-right text-stone-400">
                            {s.buyLevelsConsumed}B / {s.sellLevelsConsumed}S
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-[10px] text-stone-500">
                  {t('* Nếu vượt 50 mức đầu tiên sẽ cần chia nhỏ lệnh TWAP / Limit.', '* Orders exceeding top 50 L2 levels require TWAP / Limit splitting.')}
                </div>
              </div>
            </div>
          </div>

          {/* L2 Wall Persistence Guard & Institutional Liquidity Sweep / Stop-Hunt Radar */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Wall Persistence Guard */}
            <div
              data-testid="l2-wall-persistence-card"
              className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-100">
                  {wp?.dominantVerdict === 'NGHI VẤN SPOOFING' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span>{t('Kiểm định Độ bền Tường L2 (Hấp thụ vs Spoofing)', 'L2 Wall Persistence Guard (Absorption vs Spoofing)')}</span>
                </div>
                {wp && (
                  <span className={`rounded border px-2 py-0.5 text-[10px] font-mono font-semibold ${wpVerdictTone}`}>
                    {td(wp.dominantVerdict)}
                  </span>
                )}
              </div>

              {wp ? (
                <>
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Chuỗi L2', 'L2 Pulses')}</div>
                      <div className="font-bold text-stone-100">
                        {wp.snapshotCount} {t('nhịp', 'frames')} · {wp.observationSpanSec}s
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Điểm Hấp thụ', 'Absorption')}</div>
                      <div className="font-bold text-emerald-400">{wp.absorptionScore}/100</div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Rủi ro Spoofing', 'Spoof Risk')}</div>
                      <div
                        className={`font-bold ${
                          wp.spoofingRiskScore >= 55 ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        {wp.spoofingRiskScore}/100
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-stone-300 leading-relaxed">{wp.spoofAlertVi}</p>

                  {trackedWallsCombined.length > 0 && (
                    <div className="space-y-1 text-[11px] font-mono tabular-nums">
                      {trackedWallsCombined.map((w, idx) => (
                        <div
                          key={`${w.side}-${w.price}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-stone-800/80 bg-[#12100E] px-2.5 py-1"
                        >
                          <div className="flex items-center gap-2">
                            <span className={w.side === 'BID' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                              {w.side}
                            </span>
                            <span className="text-stone-100">{formatPrice(w.price)}</span>
                            <span className="text-stone-400">
                              {formatCompactUsd(w.peakNotionalUsd)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-stone-400">
                              {w.seenCount}/{w.totalSnapshots} ({w.persistencePct}%)
                            </span>
                            <span
                              className={`font-sans text-[10px] font-semibold ${
                                w.classification === 'SPOOFING_SUSPECT'
                                  ? 'text-rose-400'
                                  : w.classification === 'REAL_ABSORPTION'
                                  ? 'text-emerald-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              {td(w.classification)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs text-stone-400 py-3">
                  {t('Đang đồng bộ nhịp sổ lệnh L2 để kiểm định tường thật/ảo...', 'Syncing live L2 pulses to verify wall persistence...')}
                </div>
              )}
            </div>

            {/* Institutional Liquidity Sweep & Stop-Hunt Reversal Engine */}
            <div
              data-testid="liquidity-sweep-card"
              className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-100">
                  <Radar className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{t('Phát hiện Quét Thanh khoản & Stop-Hunt Đảo chiều', 'Liquidity Sweep & Stop-Hunt Reversal Engine')}</span>
                </div>
                {sweep && (
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-mono font-semibold ${
                      sweep.direction === 'BULLISH_REVERSAL'
                        ? 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10'
                        : sweep.direction === 'BEARISH_REVERSAL'
                        ? 'text-rose-400 border-rose-500/35 bg-rose-500/10'
                        : 'text-stone-400 border-stone-700 bg-[#12100E]'
                    }`}
                  >
                    {td(sweep.direction)} {sweep.detected ? `· ${sweep.strengthScore}/100` : ''}
                  </span>
                )}
              </div>

              {sweep && sweep.detected ? (
                <>
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-xs">
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Mốc bị quét', 'Swept Pool')}</div>
                      <div className="font-bold text-amber-300">{formatPrice(sweep.sweptLevelPrice)}</div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Râu rút chân', 'Wick Recovery')}</div>
                      <div className="font-bold text-stone-100">
                        {sweep.wickRecoveryPct}% ({sweep.barsAgo === 0 ? t('Nến hiện tại', 'Live bar') : `-${sweep.barsAgo}`})
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#12100E] p-2">
                      <div className="font-sans text-[10px] text-stone-400">{t('Mức vô hiệu', 'Invalidation')}</div>
                      <div className="font-bold text-rose-300">{formatPrice(sweep.invalidationPrice)}</div>
                    </div>
                  </div>

                  <p className="text-[11px] text-stone-200 leading-relaxed">{sweep.verdictVi}</p>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span className={sweep.cvdConfirmed ? 'text-emerald-400' : 'text-stone-500'}>
                      {sweep.cvdConfirmed ? '✓' : '·'} Spot/Taker CVD
                    </span>
                    <span className="text-stone-700">·</span>
                    <span className={sweep.l2AbsorptionConfirmed ? 'text-emerald-400' : 'text-stone-500'}>
                      {sweep.l2AbsorptionConfirmed ? '✓' : '·'} L2 Absorption
                    </span>
                    {sweep.oiClusterMatched && (
                      <>
                        <span className="text-stone-700">·</span>
                        <span className="text-amber-300">⚡ {sweep.oiClusterMatched}</span>
                      </>
                    )}
                    {sweep.spoofingConflict && (
                      <>
                        <span className="text-stone-700">·</span>
                        <span className="text-rose-400 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          {t('Xung đột Spoofing', 'Spoofing Conflict')}
                        </span>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="space-y-2 py-2 text-xs">
                  <p className="text-stone-400 leading-relaxed">
                    {sweep?.verdictVi ||
                      t(
                        'Chưa phát hiện cú quét Stop-Hunt vượt cụm thanh lý hay Swing High/Low trong 5 nến gần nhất.',
                        'No Stop-Hunt liquidity sweep detected past recent Swing High/Low or OI Liquidation Clusters.'
                      )}
                  </p>
                  <div className="text-[11px] text-stone-500">
                    {t(
                      'Engine liên tục quét hợp lưu SMC Pools + OI Clusters + Râu nến + Taker CVD + Hấp thụ L2.',
                      'Continuously scanning SMC Pools + OI Clusters + Rejection Wicks + Taker CVD + L2 Absorption.'
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
};
