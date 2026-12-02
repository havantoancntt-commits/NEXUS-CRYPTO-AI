import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Crosshair,
  Flame,
  Layers,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  analyzeScannerLiquidityScatter,
  computeLogAxisTicks,
  computeScatterAxesDomains,
  filterLiquidityScatterPoints,
  LiquidityScatterPoint,
  PlottedScatterPoint,
  projectScatterPointsForScale,
  ScatterCohortFilter,
  ScatterScaleMode,
} from '../engine/liquidityScatter';
import { ScannerRow } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';

interface ScannerLiquidityScatterPanelProps {
  rows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: PlottedScatterPoint }>;
}

const ScatterTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  const isUp = pt.priceChange24hPct >= 0;

  return (
    <div className="min-w-[235px] rounded-xl border border-stone-700 bg-[#12100E]/95 p-3 shadow-2xl backdrop-blur-sm text-xs">
      <div className="flex items-center justify-between gap-3 border-b border-stone-800 pb-2">
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm text-stone-100">{pt.baseAsset}/USDT</span>
          {pt.marketCapRank && (
            <span className="rounded border border-stone-700 bg-stone-800/80 px-1.5 py-0.5 font-mono text-[10px] text-stone-300">
              #{pt.marketCapRank}
            </span>
          )}
        </div>
        <span
          className={`font-mono tabular-nums font-semibold ${
            isUp ? 'text-emerald-400' : 'text-rose-400'
          }`}
        >
          {formatPct(pt.priceChange24hPct)}
        </span>
      </div>

      <div className="mt-2 space-y-1.5 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Giá hiện tại', 'Current Price')}</span>
          <span className="text-stone-100 font-semibold">{formatPrice(pt.price)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Vốn hóa (MCap)', 'Market Cap')}</span>
          <span className="text-stone-200">{formatCompactUsd(pt.marketCapUsd)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Khối lượng 24h', '24h Volume')}</span>
          <span className="text-amber-300 font-semibold">{formatCompactUsd(pt.volume24hUsd)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Vol 24h / Vốn hóa', 'Vol 24h / MCap')}</span>
          <span className="text-amber-300 font-semibold">{pt.turnoverRatioPct.toFixed(2)}%</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('So với kỳ vọng OLS', 'vs OLS Expected')}</span>
          <span className={pt.isSurge ? 'text-emerald-400 font-bold' : 'text-stone-200'}>
            {pt.liquiditySurgeRatio.toFixed(2)}x ({pt.liquidityZScore >= 0 ? '+' : ''}
            {pt.liquidityZScore.toFixed(2)}σ)
          </span>
        </div>
      </div>

      <div className="mt-2.5 pt-2 border-t border-stone-800 flex items-center justify-between gap-2">
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${
            pt.isSurge
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              : pt.anomalyTier === 'THANH KHOẢN TÍCH CỰC'
              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
              : pt.anomalyTier === 'THANH KHOẢN MỎNG'
              ? 'bg-stone-800 text-stone-400 border border-stone-700'
              : 'bg-stone-800/70 text-stone-300 border border-stone-700'
          }`}
        >
          {td(pt.anomalyTier)}
        </span>
        <span className="text-[10px] text-amber-400">{t('Nhấp chấm để phân tích sâu', 'Click dot to inspect')}</span>
      </div>
    </div>
  );
};

const renderSurgePointLabel = (points: PlottedScatterPoint[]) => {
  return (props: {
    x?: number | string;
    y?: number | string;
    index?: number;
  }) => {
    const idx = typeof props.index === 'number' ? props.index : -1;
    const item = idx >= 0 ? points[idx] : undefined;
    if (!item || !item.isTopSurgeLabel) return null;

    const nx = Number(props.x);
    const ny = Number(props.y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;

    const fill =
      item.colorGroup === 'SURGE_BEAR'
        ? '#fcd34d'
        : item.colorGroup === 'SURGE_BULL'
        ? '#6ee7b7'
        : '#bae6fd';

    return (
      <text
        x={nx}
        y={ny - 10}
        textAnchor="middle"
        fill={fill}
        fontSize={10}
        fontWeight={700}
        fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
        style={{ pointerEvents: 'none' }}
      >
        {item.baseAsset}
      </text>
    );
  };
};

export const ScannerLiquidityScatterPanel: React.FC<ScannerLiquidityScatterPanelProps> = ({
  rows,
  onOpenCoin,
}) => {
  const { t } = useLocale();
  const [scaleMode, setScaleMode] = useState<ScatterScaleMode>('LOG');
  const [cohortFilter, setCohortFilter] = useState<ScatterCohortFilter>('ALL');

  const analysis = useMemo(() => analyzeScannerLiquidityScatter(rows), [rows]);

  const filteredPoints = useMemo(
    () => filterLiquidityScatterPoints(analysis.points, cohortFilter),
    [analysis.points, cohortFilter]
  );

  const plottedPoints = useMemo(
    () => projectScatterPointsForScale(filteredPoints, scaleMode),
    [filteredPoints, scaleMode]
  );

  const axesDomains = useMemo(
    () => computeScatterAxesDomains(filteredPoints, scaleMode),
    [filteredPoints, scaleMode]
  );

  const logXTicks = useMemo(
    () => (scaleMode === 'LOG' ? computeLogAxisTicks(axesDomains.xDomain) : undefined),
    [axesDomains.xDomain, scaleMode]
  );
  const logYTicks = useMemo(
    () => (scaleMode === 'LOG' ? computeLogAxisTicks(axesDomains.yDomain) : undefined),
    [axesDomains.yDomain, scaleMode]
  );

  const groupedSeries = useMemo(() => {
    return {
      surgeBull: plottedPoints.filter((p) => p.colorGroup === 'SURGE_BULL'),
      surgeBear: plottedPoints.filter((p) => p.colorGroup === 'SURGE_BEAR'),
      normalBull: plottedPoints.filter((p) => p.colorGroup === 'NORMAL_BULL'),
      normalBear: plottedPoints.filter((p) => p.colorGroup === 'NORMAL_BEAR'),
      thin: plottedPoints.filter((p) => p.colorGroup === 'THIN'),
    };
  }, [plottedPoints]);

  const handleDotClick = (node: unknown) => {
    const candidate = node as { payload?: LiquidityScatterPoint } & Partial<LiquidityScatterPoint>;
    const sym = candidate?.payload?.symbol ?? candidate?.symbol;
    if (sym) {
      onOpenCoin(sym);
    }
  };

  const formatXAxisTick = (val: number) => {
    if (scaleMode === 'LOG') {
      return formatCompactUsd(Math.pow(10, val));
    }
    return formatCompactUsd(val);
  };

  const formatYAxisTick = (val: number) => {
    if (scaleMode === 'LOG') {
      return formatCompactUsd(Math.pow(10, val));
    }
    return formatCompactUsd(val);
  };

  const leadSurge = analysis.topSurges[0] ?? null;

  return (
    <section
      data-testid="scanner-liquidity-scatter-panel"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Crosshair className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              {t('Phân tán Vốn hóa vs. Khối lượng 24h — Phát hiện Đột biến Thanh khoản', 'Market Cap vs. 24h Volume Scatter — Liquidity Surge Detector')}
            </h3>
          </div>
          <p className="text-xs text-stone-400">
            {t(
              'Đối chiếu tỷ lệ xoay vòng vốn (Vol 24h / MCap) và độ lệch chuẩn hồi quy Log-Log OLS để bắt sớm dòng tiền đổ vào trước khi giá bứt phá.',
              'Contrasts turnover ratio (24h Vol / MCap) against Log-Log OLS regression Z-score to detect early institutional inflows before price breakouts.'
            )}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 max-w-full">
          {/* Scale toggle */}
          <div className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-1 self-start max-w-full overflow-x-auto">
            {(
              [
                { id: 'LOG', label: t('Log-Log (Chuẩn)', 'Log-Log (Std)') },
                { id: 'LINEAR', label: t('Tuyến tính', 'Linear') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`scatter-scale-${opt.id.toLowerCase()}`}
                onClick={() => setScaleMode(opt.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  scaleMode === opt.id
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Cohort filter */}
          <div className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-1 self-start max-w-full overflow-x-auto">
            {(
              [
                { id: 'ALL', label: t('Tất cả', 'All') },
                { id: 'SURGE_ONLY', label: t('Đột biến', 'Surge Only') },
                { id: 'MID_SMALL_CAP', label: t('Vốn hóa <$10B', 'MCap <$10B') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`scatter-filter-${opt.id.toLowerCase()}`}
                onClick={() => setCohortFilter(opt.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  cohortFilter === opt.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Tài sản Khớp Vốn hóa', 'Cap-Matched Assets')}</span>
            <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          </div>
          <div className="mt-1 font-mono tabular-nums">
            <div className="text-base sm:text-lg font-bold text-stone-100 whitespace-nowrap">
              {analysis.plottedCount}
              <span className="text-xs font-normal text-stone-500">/{analysis.totalScannerCoins}</span>
            </div>
            <div className="text-[11px] text-stone-400 truncate">
              {t('TB Vol/MCap', 'Avg Vol/MCap')} {analysis.avgTurnoverPct.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Đột biến (>+1.0σ · ≥3%)', 'Surge (>+1.0σ · ≥3%)')}</span>
            <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          </div>
          <div className="mt-1 font-mono tabular-nums">
            <div
              className={`text-base sm:text-lg font-bold whitespace-nowrap ${
                analysis.surgeCount > 0 ? 'text-emerald-400' : 'text-stone-200'
              }`}
            >
              {analysis.surgeCount} {t('coin', 'coins')}
            </div>
            <div className="text-[11px] text-stone-400 truncate">
              {t('Trung vị', 'Median')} {analysis.medianTurnoverPct.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Dòng tiền Dẫn đầu', 'Top Inflow Leader')}</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          </div>
          {leadSurge ? (
            <div className="mt-1 font-mono tabular-nums">
              <button
                type="button"
                onClick={() => onOpenCoin(leadSurge.symbol)}
                className="text-base sm:text-lg font-bold text-emerald-300 hover:underline whitespace-nowrap block"
              >
                {leadSurge.baseAsset}
              </button>
              <div className="text-[11px] text-amber-300 font-semibold truncate">
                {leadSurge.liquiditySurgeRatio.toFixed(2)}x · {leadSurge.turnoverRatioPct.toFixed(1)}% MCap
              </div>
            </div>
          ) : (
            <div className="mt-1 text-sm font-mono text-stone-500">—</div>
          )}
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Hồi quy Log-Log OLS', 'Log-Log OLS Fit')}</span>
            <Activity className="w-3.5 h-3.5 text-orange-400 shrink-0" />
          </div>
          <div className="mt-1 font-mono tabular-nums">
            <div className="text-base sm:text-lg font-bold text-orange-300 whitespace-nowrap">
              R² {analysis.regressionRSquared.toFixed(2)}
            </div>
            <div className="text-[11px] text-stone-400 truncate">
              {t('Độ dốc', 'Slope')} β = {analysis.regressionSlopeBeta.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* Main Chart + Top Surges Panel */}
      {analysis.plottedCount === 0 ? (
        <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-8 text-center text-xs text-stone-400">
          {t(
            'Chưa đủ dữ liệu Vốn hóa thực tế từ CoinGecko / CoinPaprika để dựng biểu đồ phân tán. Vui lòng thử làm mới dữ liệu sàn sau ít giây.',
            'Insufficient live Market Cap data from CoinGecko / CoinPaprika to render scatter plot. Please refresh shortly.'
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left: Scatter Chart */}
          <div className="xl:col-span-8 rounded-xl border border-stone-800 bg-[#0A0908] p-3 sm:p-4 flex flex-col justify-between">
            <div className="h-[340px] sm:h-[400px] w-full">
              {plottedPoints.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-stone-400">
                  {t('Không có đồng coin nào thỏa điều kiện lọc hiện tại. Hãy chọn “Tất cả” để xem toàn cảnh.', 'No assets match the current filter. Select “All” to view all plotted pairs.')}
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 20, right: 24, bottom: 26, left: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis
                      type="number"
                      dataKey="xPlot"
                      name={t('Vốn hóa thị trường', 'Market Cap')}
                      domain={axesDomains.xDomain}
                      ticks={logXTicks}
                      tickFormatter={formatXAxisTick}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={{ stroke: '#334155' }}
                      label={{
                        value:
                          scaleMode === 'LOG'
                            ? t('Vốn hóa thị trường (USD · Thang Log10)', 'Market Cap (USD · Log10 Scale)')
                            : t('Vốn hóa thị trường (USD · Tuyến tính)', 'Market Cap (USD · Linear Scale)'),
                        position: 'insideBottom',
                        offset: -14,
                        fill: '#64748b',
                        fontSize: 11,
                      }}
                    />
                    <YAxis
                      type="number"
                      dataKey="yPlot"
                      name={t('Khối lượng 24h', '24h Volume')}
                      domain={axesDomains.yDomain}
                      ticks={logYTicks}
                      tickFormatter={formatYAxisTick}
                      width={66}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={{ stroke: '#334155' }}
                    />
                    <ZAxis type="number" dataKey="zPlot" range={[52, 390]} name="Turnover %" />
                    <Tooltip
                      content={<ScatterTooltip />}
                      cursor={{ strokeDasharray: '3 3', stroke: '#475569' }}
                    />

                    {scaleMode === 'LOG' && analysis.logBaselineSegment && (
                      <ReferenceLine
                        segment={analysis.logBaselineSegment}
                        stroke="#38bdf8"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                      />
                    )}
                    {scaleMode === 'LOG' && analysis.logSurgeThresholdSegment && (
                      <ReferenceLine
                        segment={analysis.logSurgeThresholdSegment}
                        stroke="#f59e0b"
                        strokeDasharray="6 3"
                        strokeWidth={1.5}
                      />
                    )}

                    <Scatter
                      name={t('Đột biến + Giá tăng', 'Surge + Up')}
                      data={groupedSeries.surgeBull}
                      fill="#10b981"
                      fillOpacity={0.9}
                      stroke="#a7f3d0"
                      strokeWidth={1.5}
                      onClick={handleDotClick}
                      className="cursor-pointer"
                    >
                      <LabelList dataKey="baseAsset" content={renderSurgePointLabel(groupedSeries.surgeBull)} />
                    </Scatter>

                    <Scatter
                      name={t('Đột biến + Áp lực bán', 'Surge + Sell Pressure')}
                      data={groupedSeries.surgeBear}
                      fill="#f59e0b"
                      fillOpacity={0.9}
                      stroke="#fde68a"
                      strokeWidth={1.5}
                      onClick={handleDotClick}
                      className="cursor-pointer"
                    >
                      <LabelList dataKey="baseAsset" content={renderSurgePointLabel(groupedSeries.surgeBear)} />
                    </Scatter>

                    <Scatter
                      name={t('Ổn định · Xanh', 'Balanced · Up')}
                      data={groupedSeries.normalBull}
                      fill="#06b6d4"
                      fillOpacity={0.72}
                      stroke="#67e8f9"
                      strokeWidth={1}
                      onClick={handleDotClick}
                      className="cursor-pointer"
                    >
                      <LabelList dataKey="baseAsset" content={renderSurgePointLabel(groupedSeries.normalBull)} />
                    </Scatter>

                    <Scatter
                      name={t('Ổn định · Đỏ', 'Balanced · Down')}
                      data={groupedSeries.normalBear}
                      fill="#f43f5e"
                      fillOpacity={0.68}
                      stroke="#fda4af"
                      strokeWidth={1}
                      onClick={handleDotClick}
                      className="cursor-pointer"
                    />

                    <Scatter
                      name={t('Thanh khoản mỏng', 'Thin Liquidity')}
                      data={groupedSeries.thin}
                      fill="#64748b"
                      fillOpacity={0.55}
                      stroke="#94a3b8"
                      strokeWidth={1}
                      onClick={handleDotClick}
                      className="cursor-pointer"
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Compact Chart Legend */}
            <div className="mt-3 pt-2.5 border-t border-stone-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-emerald-200 inline-block" />
                  <span className="text-stone-300">{t('Đột biến · Tăng', 'Surge · Up')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-amber-200 inline-block" />
                  <span className="text-stone-300">{t('Đột biến · Xả/Biến động', 'Surge · Volatile')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
                  <span>{t('Cân bằng · Xanh', 'Balanced · Green')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
                  <span>{t('Cân bằng · Đỏ', 'Balanced · Red')}</span>
                </span>
                {scaleMode === 'LOG' && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t-2 border-dashed border-orange-400 inline-block" />
                      <span>{t('Kỳ vọng OLS', 'OLS Baseline')}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-4 border-t-2 border-dashed border-amber-400 inline-block" />
                      <span>{t('Ngưỡng +1.0σ', '+1.0σ Threshold')}</span>
                    </span>
                  </>
                )}
              </div>
              {analysis.missingCapCount > 0 && (
                <span className="text-[10px] text-stone-500">
                  {t(
                    `Kích thước chấm tỷ lệ với Vol/MCap · ${analysis.missingCapCount} cặp chưa có Vốn hóa ngoài Top 250`,
                    `Bubble size scales with Vol/MCap · ${analysis.missingCapCount} pairs outside Top 250 MCap omitted`
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Right: Early Liquidity Surge Watchlist */}
          <div className="xl:col-span-4 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-200">
                    {t('Top Phát hiện Đột biến Sớm', 'Early Liquidity Surge Watchlist')}
                  </h4>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    {t('Xếp hạng theo độ lệch Z-score thanh khoản & Turnover %', 'Ranked by liquidity Z-score & Turnover %')}
                  </p>
                </div>
                <span className="rounded border border-stone-700 bg-stone-800/80 px-2 py-0.5 font-mono text-[10px] text-stone-300 whitespace-nowrap">
                  Top {analysis.topSurges.length}
                </span>
              </div>

              <div className="mt-2.5 space-y-2">
                {analysis.topSurges.map((coin, idx) => {
                  const up = coin.priceChange24hPct >= 0;
                  return (
                    <button
                      key={coin.symbol}
                      type="button"
                      data-testid={`scatter-surge-row-${coin.baseAsset.toLowerCase()}`}
                      onClick={() => onOpenCoin(coin.symbol)}
                      className="w-full rounded-lg border border-stone-800/90 bg-[#12100E] px-3 py-2.5 text-left hover:border-amber-500/50 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[11px] text-stone-500 w-4 shrink-0">
                            {idx + 1}.
                          </span>
                          <span className="font-bold text-sm text-stone-100 group-hover:text-amber-300 transition-colors">
                            {coin.baseAsset}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold whitespace-nowrap ${
                              coin.isSurge
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                : 'bg-amber-500/10 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            +{coin.liquidityZScore.toFixed(2)}σ · {coin.liquiditySurgeRatio.toFixed(1)}x
                          </span>
                        </div>
                        <div className="flex items-center gap-1 font-mono tabular-nums text-xs shrink-0">
                          <span className={up ? 'text-emerald-400' : 'text-rose-400'}>
                            {formatPct(coin.priceChange24hPct)}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-stone-500 group-hover:text-amber-300" />
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
                        <span>
                          MCap {formatCompactUsd(coin.marketCapUsd)} · Vol {formatCompactUsd(coin.volume24hUsd)}
                        </span>
                        <span className="text-amber-300 font-semibold whitespace-nowrap">
                          {coin.turnoverRatioPct.toFixed(1)}% MCap
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800/80 bg-[#12100E]/70 px-3 py-2 text-[11px] text-stone-400">
              <span className="text-stone-200 font-semibold">{t('Mẹo đọc nhanh:', 'Quick Read:')}</span>{' '}
              {t(
                'Các chấm nằm cao phía trên đường nét đứt vàng (+1.15σ) có khối lượng giao dịch 24h vượt xa quy mô vốn hóa chuẩn — dấu hiệu sớm của dòng tiền đầu cơ hoặc tích lũy tổ chức.',
                'Dots well above the amber dashed threshold (+1.15σ) show 24h volume far exceeding market-cap peers — an early tell of speculative rotation or institutional accumulation.'
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
