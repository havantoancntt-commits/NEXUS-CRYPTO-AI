import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, ArrowDownUp, Layers, ShieldCheck } from 'lucide-react';
import {
  analyzeOrderBookMicrostructure,
  OrderBookDepthCurvePoint,
} from '../engine/orderbookDepth';
import { OrderBookSnapshot } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPrice } from '../utils/format';

interface OrderBookMicrostructurePanelProps {
  symbol: string;
  currentPrice: number;
  orderBook: OrderBookSnapshot | null;
}

interface DepthTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: OrderBookDepthCurvePoint }>;
}

const DepthChartTooltip: React.FC<DepthTooltipProps> = ({ active, payload }) => {
  const { t } = useLocale();
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const pt = payload[0].payload;
  const isBid = pt.cumBidUsd !== null;
  const depthUsd = isBid ? pt.cumBidUsd ?? 0 : pt.cumAskUsd ?? 0;
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl">
      <div className="font-mono font-semibold text-stone-100">{formatPrice(pt.price)}</div>
      <div className="mt-1 flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-stone-400">{t('Cách Mid:', 'Dist vs Mid:')}</span>
        <span className="text-stone-200">
          {pt.distancePct >= 0 ? '+' : ''}
          {pt.distancePct.toFixed(2)}%
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className={isBid ? 'text-emerald-400' : 'text-rose-400'}>
          {isBid ? t('Tích lũy Bid:', 'Cum. Bid:') : t('Tích lũy Ask:', 'Cum. Ask:')}
        </span>
        <span className="font-semibold text-stone-100">{formatCompactUsd(depthUsd)}</span>
      </div>
    </div>
  );
};

export const OrderBookMicrostructurePanel: React.FC<OrderBookMicrostructurePanelProps> = ({
  symbol,
  currentPrice,
  orderBook,
}) => {
  const { t, td } = useLocale();
  const analysis = useMemo(
    () => analyzeOrderBookMicrostructure(orderBook, currentPrice),
    [orderBook, currentPrice]
  );

  const pressureTone =
    analysis.pressureLabel === 'LỰC MUA CHỦ ĐỘNG ÁP ĐẢO'
      ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      : analysis.pressureLabel === 'ÁP LỰC BÁN ÁP ĐẢO'
      ? 'text-rose-400 border-rose-500/30 bg-rose-500/10'
      : 'text-amber-300 border-amber-500/30 bg-amber-500/10';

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

          {/* Cumulative L2 Depth AreaChart + Liquidity Walls & Slippage Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Cumulative Depth Curve */}
            <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5">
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

              <div className="h-[235px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={analysis.depthCurve}
                    margin={{ top: 8, right: 10, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid stroke="#26211B" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="priceLabel"
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={false}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      width={54}
                      tickFormatter={(v: number) =>
                        v >= 1_000_000
                          ? `$${(v / 1_000_000).toFixed(1)}M`
                          : v >= 1000
                          ? `$${(v / 1000).toFixed(0)}K`
                          : `$${v}`
                      }
                    />
                    <Tooltip content={<DepthChartTooltip />} />
                    {midPointLabel && (
                      <ReferenceLine
                        x={midPointLabel}
                        stroke="#F59E0B"
                        strokeDasharray="4 4"
                      />
                    )}
                    <Area
                      type="stepAfter"
                      dataKey="cumBidUsd"
                      stroke="#10B981"
                      strokeWidth={2}
                      fill="#10B981"
                      fillOpacity={0.22}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                    <Area
                      type="stepAfter"
                      dataKey="cumAskUsd"
                      stroke="#F43F5E"
                      strokeWidth={2}
                      fill="#F43F5E"
                      fillOpacity={0.22}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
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
        </>
      )}
    </section>
  );
};
