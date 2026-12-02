import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3, RefreshCw, Shield, TrendingUp } from 'lucide-react';
import {
  CoinVolatility24hStat,
  MarketVolatility24hSummary,
  ScannerRow,
  Volatility24hRegime,
} from '../engine/types';
import {
  buildFallbackVolatilityFromScanner,
  sortCoinVolatilityStats,
  Volatility24hSortBy,
} from '../engine/volatilityAnalysis24h';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';
import { useLocale } from '../i18n/LocaleContext';

interface VolatilityAnalysisRechartsPanelProps {
  scannerRows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
}

type VolatilityMetricMode = 'STD_DEV_PCT' | 'STD_DEV_USD' | 'RANGE_PCT';

function getRegimeColor(regime: Volatility24hRegime): string {
  switch (regime) {
    case 'BÙNG NỔ':
      return '#F43F5E'; // rose-500
    case 'BIẾN ĐỘNG CAO':
      return '#F59E0B'; // amber-500
    case 'ỔN ĐỊNH':
      return '#FBBF24'; // sky-400
    case 'NÉN BIẾN ĐỘNG':
    default:
      return '#10B981'; // emerald-500
  }
}

function getRegimeTextClass(regime: Volatility24hRegime): string {
  switch (regime) {
    case 'BÙNG NỔ':
      return 'text-rose-400';
    case 'BIẾN ĐỘNG CAO':
      return 'text-amber-300';
    case 'ỔN ĐỊNH':
      return 'text-orange-300';
    case 'NÉN BIẾN ĐỘNG':
    default:
      return 'text-emerald-400';
  }
}

function formatAxisUsd(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '$0';
  if (val >= 1000) return `$${(val / 1000).toFixed(1)}K`;
  if (val >= 1) return `$${val.toFixed(1)}`;
  return `$${val.toFixed(3)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CoinVolatility24hStat }>;
  metricMode: VolatilityMetricMode;
}

const VolatilityRechartsTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  metricMode,
}) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const coin = payload[0]?.payload;
  if (!coin) return null;

  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3.5 py-2.5 text-xs shadow-xl backdrop-blur-sm max-w-[260px]">
      <div className="flex items-center justify-between gap-3 border-b border-stone-800 pb-1.5 mb-2">
        <span className="font-bold text-stone-100">{coin.baseAsset}/USDT</span>
        <span className={`font-mono text-[11px] font-semibold ${getRegimeTextClass(coin.regime)}`}>
          {td(coin.regime)}
        </span>
      </div>
      <div className="space-y-1 font-mono tabular-nums text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Giá hiện tại:', 'Current Price:')}</span>
          <span className="text-stone-100 font-semibold">{formatPrice(coin.currentPrice)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Trung bình 24h (μ):', '24h Mean (μ):')}</span>
          <span className="text-stone-300">{formatPrice(coin.meanPrice24h)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Độ lệch chuẩn (σ %):', 'Std Dev (σ %):')}</span>
          <span
            className={
              metricMode === 'STD_DEV_PCT'
                ? 'text-amber-300 font-bold'
                : 'text-stone-200'
            }
          >
            {coin.priceStdDevPct.toFixed(2)}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Độ lệch chuẩn (σ $):', 'Std Dev (σ $):')}</span>
          <span
            className={
              metricMode === 'STD_DEV_USD'
                ? 'text-amber-300 font-bold'
                : 'text-stone-200'
            }
          >
            ±{formatPrice(coin.priceStdDevUsd)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">σ Log-Return 1H:</span>
          <span className="text-violet-300">{coin.returnStdDevPct.toFixed(2)}%</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Biên độ 24h:', '24h Range:')}</span>
          <span
            className={
              metricMode === 'RANGE_PCT'
                ? 'text-amber-300 font-bold'
                : 'text-stone-200'
            }
          >
            {coin.range24hPct.toFixed(2)}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">Z-Score vs μ 24h:</span>
          <span
            className={
              coin.zScoreFromMean >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }
          >
            {coin.zScoreFromMean >= 0 ? '+' : ''}
            {coin.zScoreFromMean.toFixed(2)}σ
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1 border-t border-stone-800/80">
          <span className="text-stone-400 font-sans">{t('Volume 24h:', '24h Volume:')}</span>
          <span className="text-stone-300">{formatCompactUsd(coin.volume24hQuote)}</span>
        </div>
      </div>
    </div>
  );
};

export const VolatilityAnalysisRechartsPanel: React.FC<VolatilityAnalysisRechartsPanelProps> = ({
  scannerRows,
  onOpenCoin,
}) => {
  const { t, td, fmtRelTime } = useLocale();
  const fallbackSummary = useMemo(
    () => buildFallbackVolatilityFromScanner(scannerRows, 10),
    [scannerRows]
  );

  const [serverSummary, setServerSummary] = useState<MarketVolatility24hSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [metricMode, setMetricMode] = useState<VolatilityMetricMode>('STD_DEV_PCT');
  const [sortBy, setSortBy] = useState<Volatility24hSortBy>('STD_DEV_DESC');
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    const onResize = () => setIsCompactViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const loadVolatility24h = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJsonSafe<MarketVolatility24hSummary>(
        `/api/market/volatility-analysis-24h?limit=10${forceRefresh ? '&refresh=1' : ''}`,
        undefined,
        t('Không thể tải dữ liệu độ lệch chuẩn biến động 24h', 'Unable to load 24h volatility dispersion data')
      );
      setServerSummary(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Lỗi kết nối dữ liệu độ lệch chuẩn 24h', '24h volatility feed connection error')
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadVolatility24h(false);
  }, [loadVolatility24h]);

  const activeSummary =
    serverSummary && serverSummary.coins.length > 0 ? serverSummary : fallbackSummary;

  const sortedCoins = useMemo(
    () => sortCoinVolatilityStats(activeSummary.coins, sortBy),
    [activeSummary.coins, sortBy]
  );

  const dataKey =
    metricMode === 'STD_DEV_USD'
      ? 'priceStdDevUsd'
      : metricMode === 'RANGE_PCT'
      ? 'range24hPct'
      : 'priceStdDevPct';

  const handleBarClick = (entry: unknown) => {
    const item = entry as { symbol?: string; payload?: { symbol?: string } } | null;
    const symbol = item?.symbol ?? item?.payload?.symbol;
    if (symbol) {
      onOpenCoin(symbol);
    }
  };

  return (
    <section
      data-testid="recharts-volatility-24h-panel"
      aria-label={t('Phân tích biến động giá 24h (Độ lệch chuẩn)', '24h Price Volatility Analysis (Standard Deviation)')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-stone-800/80 pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <BarChart3 className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t(
                'Phân tích Biến động 24h — Độ lệch chuẩn Giá (Recharts)',
                '24h Volatility Dispersion — Price Standard Deviation'
              )}
            </h3>
            <span className="text-[11px] font-mono text-stone-400">
              · {activeSummary.coins.length} {t('Top Coin thanh khoản', 'Top Liquid Coins')}
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {t(
              'Đo lường độ phân tán giá (σ) và biên độ dao động trên 24 nến 1H gần nhất ·',
              'Measures price dispersion (σ) and intraday range across the last 24 1H candles ·'
            )}{' '}
            <span className="text-stone-300">{activeSummary.source}</span> · {t('Cập nhật', 'Updated')}{' '}
            {fmtRelTime(activeSummary.generatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Metric Switcher */}
          <div
            role="group"
            aria-label={t('Chọn chỉ số biến động', 'Select volatility metric')}
            className="inline-flex flex-wrap rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            <button
              type="button"
              onClick={() => setMetricMode('STD_DEV_PCT')}
              data-testid="vol-metric-pct"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                metricMode === 'STD_DEV_PCT'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Độ lệch chuẩn (%)', 'Std Dev (%)')}
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('STD_DEV_USD')}
              data-testid="vol-metric-usd"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                metricMode === 'STD_DEV_USD'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Độ lệch chuẩn ($ USD)', 'Std Dev ($ USD)')}
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('RANGE_PCT')}
              data-testid="vol-metric-range"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                metricMode === 'RANGE_PCT'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Biên độ 24h (%)', '24h Range (%)')}
            </button>
          </div>

          {/* Sort Selector */}
          <div
            role="group"
            aria-label={t('Sắp xếp coin', 'Sort coins')}
            className="inline-flex rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            <button
              type="button"
              onClick={() => setSortBy('STD_DEV_DESC')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                sortBy === 'STD_DEV_DESC'
                  ? 'bg-stone-800 text-stone-100'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('σ Cao nhất', 'Highest σ')}
            </button>
            <button
              type="button"
              onClick={() => setSortBy('VOLUME_DESC')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                sortBy === 'VOLUME_DESC'
                  ? 'bg-stone-800 text-stone-100'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Volume
            </button>
            <button
              type="button"
              onClick={() => setSortBy('RANGE_DESC')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                sortBy === 'RANGE_DESC'
                  ? 'bg-stone-800 text-stone-100'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Biên độ', 'Range')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadVolatility24h(true)}
            disabled={loading}
            aria-label={t('Làm mới phân tích biến động 24h', 'Refresh 24h volatility analysis')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
            <span>{t('Làm mới', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {error} — {t('Đang hiển thị ước lượng tức thời từ bộ quét thị trường.', 'Showing live fallback estimates from market scanner.')}
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Biến động Mạnh nhất 24h', 'Most Volatile 24h')}</span>
            <TrendingUp className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-rose-300">
              {activeSummary.mostVolatile ? activeSummary.mostVolatile.baseAsset : '—'}
            </span>
            <span className="text-xs font-mono tabular-nums text-stone-200">
              {activeSummary.mostVolatile
                ? `σ ${activeSummary.mostVolatile.priceStdDevPct.toFixed(2)}%`
                : '—'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400 truncate">
            {activeSummary.mostVolatile
              ? `±${formatPrice(activeSummary.mostVolatile.priceStdDevUsd)} · ${t('Biên', 'Range')} ${activeSummary.mostVolatile.range24hPct.toFixed(1)}%`
              : t('Đang tính', 'Computing')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Ổn định Nhất 24h', 'Most Stable 24h')}</span>
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-300">
              {activeSummary.mostStable ? activeSummary.mostStable.baseAsset : '—'}
            </span>
            <span className="text-xs font-mono tabular-nums text-stone-200">
              {activeSummary.mostStable
                ? `σ ${activeSummary.mostStable.priceStdDevPct.toFixed(2)}%`
                : '—'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400 truncate">
            {activeSummary.mostStable
              ? `±${formatPrice(activeSummary.mostStable.priceStdDevUsd)} · ${td(activeSummary.mostStable.regime)}`
              : t('Đang tính', 'Computing')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Độ lệch chuẩn TB Top 10', 'Top 10 Mean Std Dev')}</span>
            <Activity className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
            {activeSummary.avgStdDevPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 truncate">
            {t('Trung bình σ giá 24h theo tỷ trọng %', 'Average 24h percentage price σ')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Coin Biến động Cao (≥1.5%)', 'High-Volatility Coins (≥1.5%)')}</span>
            <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
            {activeSummary.highVolCount}/{activeSummary.coins.length}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 truncate">
            {t('Số đồng có độ phân tán σ ≥ 1.5%', 'Assets with dispersion σ ≥ 1.5%')}
          </div>
        </div>
      </div>

      {/* Recharts Chart */}
      <div className="mt-4 rounded-lg border border-stone-800/90 bg-[#0A0908] p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F43F5E]" />
              <span>{t('Bùng nổ (≥3%)', 'Explosive (≥3%)')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
              <span>{t('Biến động cao (1.6–3%)', 'High Vol (1.6–3%)')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#FBBF24]" />
              <span>{t('Ổn định (0.75–1.6%)', 'Normal (0.75–1.6%)')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#10B981]" />
              <span>{t('Nén (<0.75%)', 'Compressed (<0.75%)')}</span>
            </span>
            {metricMode === 'STD_DEV_PCT' && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[#A78BFA]" />
                  <span>σ Log-Return 1H</span>
                </span>
                {activeSummary.avgStdDevPct > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-orange-300 font-mono">
                    <span className="w-3 border-t border-dashed border-orange-400" />
                    <span>{t('TB Top 10:', 'Top 10 Avg:')} {activeSummary.avgStdDevPct.toFixed(2)}%</span>
                  </span>
                )}
              </>
            )}
          </div>
          <span className="text-stone-500">{t('Nhấp vào cột hoặc thẻ bên dưới để phân tích chi tiết', 'Click any bar or card below to inspect asset')}</span>
        </div>

        {sortedCoins.length === 0 ? (
          <div className="h-[290px] flex items-center justify-center text-xs text-stone-400">
            {t('Đang tổng hợp nến 1H của 10 đồng coin thanh khoản cao nhất...', 'Aggregating 1H candles across top 10 liquid assets...')}
          </div>
        ) : (
          <div className="h-[290px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={sortedCoins}
                margin={{
                  top: 12,
                  right: isCompactViewport ? 8 : 16,
                  left: isCompactViewport ? -8 : 4,
                  bottom: isCompactViewport ? 14 : 6,
                }}
              >
                <CartesianGrid stroke="#26211B" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="baseAsset"
                  interval={0}
                  height={isCompactViewport ? 38 : 28}
                  stroke="#64748B"
                  tick={{
                    fill: '#CBD5E1',
                    fontSize: isCompactViewport ? 10 : 11,
                    fontFamily: 'monospace',
                    angle: isCompactViewport ? -32 : 0,
                    textAnchor: isCompactViewport ? 'end' : 'middle',
                    dy: isCompactViewport ? 4 : 2,
                  }}
                  axisLine={{ stroke: '#334155' }}
                  tickLine={false}
                />
                <YAxis
                  stroke="#64748B"
                  width={metricMode === 'STD_DEV_USD' ? 58 : 44}
                  tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'monospace' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) =>
                    metricMode === 'STD_DEV_USD' ? formatAxisUsd(v) : `${v.toFixed(1)}%`
                  }
                />
                <Tooltip
                  cursor={{ fill: 'rgba(56, 189, 248, 0.08)' }}
                  content={<VolatilityRechartsTooltip metricMode={metricMode} />}
                />
                {metricMode === 'STD_DEV_PCT' && activeSummary.avgStdDevPct > 0 && (
                  <ReferenceLine
                    y={activeSummary.avgStdDevPct}
                    stroke="#FBBF24"
                    strokeDasharray="4 4"
                    strokeOpacity={0.75}
                  />
                )}
                <Bar
                  dataKey={dataKey}
                  radius={[5, 5, 0, 0]}
                  maxBarSize={42}
                  minPointSize={4}
                  isAnimationActive={false}
                  className="cursor-pointer"
                  onClick={handleBarClick}
                >
                  {sortedCoins.map((coin) => (
                    <Cell
                      key={coin.symbol}
                      fill={getRegimeColor(coin.regime)}
                      fillOpacity={0.88}
                    />
                  ))}
                </Bar>
                {metricMode === 'STD_DEV_PCT' && (
                  <Line
                    type="monotone"
                    dataKey="returnStdDevPct"
                    stroke="#A78BFA"
                    strokeWidth={2}
                    isAnimationActive={false}
                    dot={{ r: 3, fill: '#A78BFA', strokeWidth: 0 }}
                    activeDot={{ r: 5, fill: '#C4B5FD' }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Bottom Interactive Dispersion Strip */}
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2">
        {sortedCoins.map((coin) => (
          <button
            key={coin.symbol}
            type="button"
            onClick={() => onOpenCoin(coin.symbol)}
            data-testid={`vol-coin-tile-${coin.baseAsset}`}
            className="nexus-interactive-card text-left rounded-lg border border-stone-800/90 bg-[#0A0908] px-3 py-2 hover:border-amber-500/50 transition-colors"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-bold text-stone-100">{coin.baseAsset}</span>
              <span
                className={`text-[10px] font-mono tabular-nums font-semibold ${
                  coin.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(coin.priceChange24hPct)}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
              <span className="text-xs font-bold text-amber-300">
                σ {coin.priceStdDevPct.toFixed(2)}%
              </span>
              <span className="text-[10px] text-stone-400 truncate">
                ±{formatPrice(coin.priceStdDevUsd)}
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px]">
              <span className={`font-medium truncate ${getRegimeTextClass(coin.regime)}`}>
                {td(coin.regime)}
              </span>
              <span className="font-mono tabular-nums text-stone-400 shrink-0">
                {coin.zScoreFromMean >= 0 ? '+' : ''}
                {coin.zScoreFromMean.toFixed(1)}σ
              </span>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
};
