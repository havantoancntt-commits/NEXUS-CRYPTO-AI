import React from 'react';
import { Flame, GitCompareArrows, Magnet } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CvdAndLiquidationOverview, CvdBarPoint } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPrice } from '../utils/format';

interface DerivativesCvdLiquidationPanelProps {
  symbol: string;
  data: CvdAndLiquidationOverview | null | undefined;
}

const CvdTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload?: CvdBarPoint }>;
}> = ({ active, payload }) => {
  const { t } = useLocale();
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const pt = payload[0].payload;
  const fmtM = (n: number) => `${n >= 0 ? '+' : '-'}$${(Math.abs(n) / 1e6).toFixed(2)}M`;
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl font-mono tabular-nums">
      <div className="text-stone-300 font-semibold">
        {pt.timeLabel} · {t('Giá', 'Price')} {formatPrice(pt.close)}
      </div>
      <div className="mt-1 text-emerald-400">Spot CVD: {fmtM(pt.spotCvdUsd)}</div>
      <div className="text-amber-300">Perp CVD: {fmtM(pt.perpCvdUsd)}</div>
      <div className="text-stone-400">{t('Chênh lệch (Spot-Perp):', 'Spread (Spot-Perp):')} {fmtM(pt.cvdGapUsd)}</div>
    </div>
  );
};

function formatSignedCompactUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val >= 0 ? '+' : '-';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export const DerivativesCvdLiquidationPanel: React.FC<DerivativesCvdLiquidationPanelProps> = ({
  symbol,
  data,
}) => {
  const { t, td } = useLocale();
  if (!data) return null;
  const { cvd, liquidation } = data;

  const cvdTone =
    cvd.regime === 'TÍCH LŨY SPOT DẪN DẮT'
      ? 'text-emerald-400'
      : cvd.regime === 'PHÂN PHỐI SPOT ÂM THẦM' || cvd.regime === 'ĐỒNG THUẬN BÁN RÒNG'
      ? 'text-rose-400'
      : 'text-amber-300';

  const magnetTone =
    liquidation.dominantMagnetSide === 'SHORT_LIQ'
      ? 'text-emerald-400'
      : liquidation.dominantMagnetSide === 'LONG_LIQ'
      ? 'text-rose-400'
      : 'text-amber-300';

  return (
    <section
      data-testid="cvd-liquidation-panel"
      aria-label={t(`Phân kỳ CVD và Bản đồ thanh lý ${symbol}`, `CVD Divergence & Liquidation Map ${symbol}`)}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              {t('Phân kỳ CVD Đa sàn (Spot vs Perp) & Bản đồ Cụm Thanh lý', 'Multi-Venue CVD Divergence (Spot vs Perp) & Liquidation Cluster Map')}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {cvd.spotSource} vs {cvd.perpSource} · {t('Nguồn thanh lý:', 'Liq Source:')} {liquidation.source}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 max-w-full text-xs font-mono tabular-nums">
          <div>
            <span className="text-stone-400">{t('Trạng thái CVD:', 'CVD Regime:')} </span>
            <span className={`font-bold ${cvdTone}`}>{td(cvd.regime)}</span>
          </div>
          <div>
            <span className="text-stone-400">{t('Nam châm OI:', 'OI Magnet:')} </span>
            <span className={`font-bold ${magnetTone}`}>{liquidation.dominantMagnetSide}</span>
          </div>
        </div>
      </div>

      {/* Main Split: 7 cols CVD Chart / 5 cols Liquidation Cluster Ladder */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Spot vs Perpetual CVD Chart */}
        <div className="lg:col-span-7 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
              <span>
                Spot CVD:{' '}
                <strong className={cvd.spotCvdUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatSignedCompactUsd(cvd.spotCvdUsd)}
                </strong>
              </span>
              <span>
                Perp CVD:{' '}
                <strong className="text-amber-300">
                  {formatSignedCompactUsd(cvd.perpCvdUsd)}
                </strong>
              </span>
              <span>
                {t('Chênh lệch:', 'Delta:')}{' '}
                <strong className={cvd.cvdGapUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatSignedCompactUsd(cvd.cvdGapUsd)}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-emerald-400">● Spot CVD</span>
              <span className="text-amber-400">● Perp CVD</span>
            </div>
          </div>

          {cvd.available && cvd.series.length > 0 ? (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={cvd.series} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid stroke="#26211B" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="timeLabel"
                    tick={{ fill: '#A8A29E', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={22}
                  />
                  <YAxis
                    tick={{ fill: '#A8A29E', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                    axisLine={false}
                    tickLine={false}
                    width={58}
                    tickFormatter={(v: number) => {
                      const m = v / 1e6;
                      return `${m >= 0 ? '' : '-'}$${Math.abs(m).toFixed(1)}M`;
                    }}
                  />
                  <ReferenceLine y={0} stroke="#44403C" strokeDasharray="3 3" />
                  <Tooltip content={<CvdTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="spotCvdUsd"
                    name="Spot CVD"
                    stroke="#10B981"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="perpCvdUsd"
                    name="Perp CVD"
                    stroke="#F59E0B"
                    strokeWidth={1.8}
                    strokeDasharray="4 2"
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[220px] flex items-center justify-center text-xs text-stone-400">
              {t(`Không đủ dữ liệu nến Futures Perpetual đồng bộ cho cặp ${symbol} ở khung này.`, `Insufficient synchronized Futures Perpetual candle data for ${symbol} on this timeframe.`)}
            </div>
          )}

          <div className="rounded-lg border border-stone-800/80 bg-[#12100E] px-3 py-2 text-xs text-stone-300 leading-relaxed flex flex-wrap items-center justify-between gap-2">
            <span>{td(cvd.verdictVi)}</span>
            {cvd.available && (
              <span className="font-mono tabular-nums text-[11px] text-stone-400 whitespace-nowrap">
                {t('Slope 12 nến:', '12-bar Slope:')} Spot {cvd.spotSlopePct >= 0 ? '+' : ''}
                {cvd.spotSlopePct}% · Perp {cvd.perpSlopePct >= 0 ? '+' : ''}
                {cvd.perpSlopePct}%
              </span>
            )}
          </div>
        </div>

        {/* Right: Liquidation Cluster Heatmap Ladder */}
        <div className="lg:col-span-5 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-stone-200">
              <Magnet className="w-4 h-4 text-amber-400" />
              <span>{t('Bản đồ Cụm Thanh lý Đòn bẩy', 'Leverage Liquidation Cluster Map')}</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-stone-400">
              S/L Ratio: {liquidation.imbalanceRatio.toFixed(2)}x
            </span>
          </div>

          {liquidation.clusters.length > 0 ? (
            <div className="space-y-1.5">
              {liquidation.clusters.map((cluster) => {
                const isShortLiq = cluster.side === 'SHORT_LIQ';
                const barColor = isShortLiq ? 'bg-rose-500/25' : 'bg-emerald-500/25';
                const textSide = isShortLiq ? 'text-rose-300' : 'text-emerald-300';
                return (
                  <div
                    key={cluster.id}
                    className="relative overflow-hidden rounded border border-stone-800/90 bg-[#12100E] px-2 sm:px-2.5 py-1.5 text-[10.5px] sm:text-[11px] font-mono tabular-nums"
                  >
                    <div
                      className={`pointer-events-none absolute inset-y-0 right-0 ${barColor}`}
                      style={{ width: `${cluster.intensityScore}%` }}
                    />
                    <div className="relative flex items-center justify-between gap-1.5 sm:gap-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className={`font-bold shrink-0 ${textSide}`}>
                          {isShortLiq ? 'SHORT' : 'LONG'} {cluster.leverageTier}
                        </span>
                        <span className="hidden sm:inline text-stone-400 truncate font-sans">
                          {cluster.labelVi.includes('Hợp lưu') ? t('· Hợp lưu SMC', '· SMC Confluence') : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <span className="text-stone-100 font-semibold">
                          {formatPrice(cluster.price)}
                        </span>
                        <span className={cluster.distancePct >= 0 ? 'text-rose-400' : 'text-emerald-400'}>
                          {cluster.distancePct >= 0 ? '+' : ''}
                          {cluster.distancePct.toFixed(2)}%
                        </span>
                        <span className="text-amber-300 min-w-[46px] sm:w-14 text-right">
                          {cluster.estimatedUsd > 0 ? formatCompactUsd(cluster.estimatedUsd) : `I:${cluster.intensityScore}`}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-stone-400">
              {t(`Chưa có dữ liệu Open Interest Futures cho ${symbol}.`, `No Futures Open Interest data available for ${symbol}.`)}
            </div>
          )}

          <div className="rounded-lg border border-stone-800/80 bg-[#12100E] px-3 py-2 text-xs text-stone-300 leading-relaxed flex items-start gap-2">
            <Flame className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{td(liquidation.magnetSummaryVi)}</span>
          </div>
        </div>
      </div>
    </section>
  );
};
