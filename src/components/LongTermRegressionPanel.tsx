import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  CalendarRange,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatChartAxisPrice } from '../engine/candlestick';
import {
  clampAxisBadgeY,
  computeDomainWithLivePrice,
  computeFairValueSpread,
  resolveEffectiveLivePrice,
} from '../engine/chartLiveOverlay';
import {
  ConfidenceIntervalMode,
  evaluatePriceInConfidenceInterval,
  getConfidenceIntervalBandForPoint,
  getConfidenceIntervalForMilestone,
  LongTermHorizonMode,
  LongTermRegressionForecastResult,
  LongTermRegressionPoint,
  RegressionModelType,
} from '../engine/longTermRegression';
import { MarketTicker, ScannerRow } from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';
import { useLocale } from '../i18n/LocaleContext';
import { CoinSearchPicker } from './CoinSearchPicker';
import { PriceFlashValue } from './PriceFlashValue';

interface LongTermRegressionPanelProps {
  symbol?: string;
  allowSymbolSwitch?: boolean;
  livePrice?: number;
  priceMap?: Record<string, number>;
  btcTicker?: MarketTicker | null;
  ethTicker?: MarketTicker | null;
  scannerRows?: ScannerRow[];
  onOpenCoin?: (symbol: string) => void;
}

const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

interface ChartDatum extends LongTermRegressionPoint {
  activeMean: number;
  activeBand: [number, number];
  activeUpper: number;
  activeLower: number;
  activeCoreBand: [number, number] | null;
  ciHalfWidthPct: number;
  ciLabelVi: string;
}

interface RegressionTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartDatum }>;
  modelType: RegressionModelType;
}

const RegressionTooltip: React.FC<RegressionTooltipProps> = ({ active, payload, modelType }) => {
  const { t } = useLocale();
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const pt = payload[0].payload;
  const modelLabel =
    modelType === 'LINEAR_OLS'
      ? t('Hồi quy Tuyến tính', 'Linear OLS Regression')
      : t('Hồi quy Log-OLS', 'Log-OLS Regression');
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl space-y-1">
      <div className="flex items-center justify-between gap-4 border-b border-stone-800 pb-1">
        <span className="font-semibold text-stone-100">{pt.dateLabel}</span>
        <span className={pt.kind === 'FORECAST' ? 'text-amber-300 font-mono' : 'text-stone-400 font-mono'}>
          {pt.kind === 'FORECAST' ? t('Dự báo', 'Forecast') : t('Lịch sử', 'Historical')}
        </span>
      </div>
      {pt.actualPrice !== null && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
          <span className="text-stone-400">{t('Giá thực tế:', 'Actual Price:')}</span>
          <span className="font-bold text-stone-100">{formatPrice(pt.actualPrice)}</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-amber-400">{modelLabel}:</span>
        <span className="font-bold text-amber-300">{formatPrice(pt.activeMean)}</span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-emerald-300">{t('Cận trên CI', 'Upper CI')} (+{pt.ciHalfWidthPct}%):</span>
        <span className="text-emerald-200">{formatPrice(pt.activeUpper)}</span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-amber-300">{t('Cận dưới CI', 'Lower CI')} (-{pt.ciHalfWidthPct}%):</span>
        <span className="text-amber-200">{formatPrice(pt.activeLower)}</span>
      </div>
      {pt.activeCoreBand && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums border-t border-stone-800/80 pt-1">
          <span className="text-stone-400">{t('Lõi 68% HV:', '68% HV Core:')}</span>
          <span className="text-stone-300">
            {formatPrice(pt.activeCoreBand[0])} – {formatPrice(pt.activeCoreBand[1])}
          </span>
        </div>
      )}
    </div>
  );
};

function formatYPriceAxis(v: number): string {
  return formatChartAxisPrice(v);
}

export const LongTermRegressionPanel: React.FC<LongTermRegressionPanelProps> = ({
  symbol: propSymbol = 'BTCUSDT',
  allowSymbolSwitch = false,
  livePrice,
  priceMap,
  btcTicker,
  ethTicker,
  scannerRows,
  onOpenCoin,
}) => {
  const { locale, t, td } = useLocale();
  const [selectedSymbol, setSelectedSymbol] = useState<string>(propSymbol);
  const [mode, setMode] = useState<LongTermHorizonMode>('MONTHLY');
  const [modelType, setModelType] = useState<RegressionModelType>('LINEAR_OLS');
  const [ciMode, setCiMode] = useState<ConfidenceIntervalMode>('HV_68');
  const [data, setData] = useState<LongTermRegressionForecastResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const ciOptions = useMemo<Array<{ id: ConfidenceIntervalMode; label: string; shortLabel: string }>>(
    () => [
      { id: 'HV_68', label: 'HV ±1σ (68%)', shortLabel: 'HV 68%' },
      { id: 'HV_95', label: 'HV ±1.96σ (95%)', shortLabel: 'HV 95%' },
      { id: 'FIXED_5', label: t('Biên ±5%', '±5% Band'), shortLabel: '±5%' },
      { id: 'FIXED_10', label: t('Biên ±10%', '±10% Band'), shortLabel: '±10%' },
    ],
    [t]
  );

  useEffect(() => {
    setSelectedSymbol(propSymbol);
  }, [propSymbol]);

  const activeSymbol = allowSymbolSwitch ? selectedSymbol : propSymbol;

  const requestSeqRef = useRef(0);

  const loadData = useCallback(
    async (sym: string, targetMode: LongTermHorizonMode, forceRefresh = false) => {
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchJsonSafe<LongTermRegressionForecastResult>(
          `/api/market/long-term-forecast/${encodeURIComponent(sym)}?mode=${targetMode}${
            forceRefresh ? '&refresh=1' : ''
          }`,
          undefined,
          t('Không thể tính toán mô hình hồi quy dài hạn', 'Unable to compute long-term regression model')
        );
        if (reqId === requestSeqRef.current) {
          setData(res);
        }
      } catch (err) {
        if (reqId === requestSeqRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : t('Lỗi kết nối dữ liệu lịch sử', 'Historical data connection error')
          );
        }
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [t]
  );

  useEffect(() => {
    void loadData(activeSymbol, mode, false);
  }, [activeSymbol, mode, loadData]);

  const activeStats = useMemo(() => {
    if (!data) return null;
    return modelType === 'LINEAR_OLS' ? data.linearStats : data.logStats;
  }, [data, modelType]);

  const liveResolution = useMemo(
    () =>
      resolveEffectiveLivePrice({
        symbol: activeSymbol,
        livePrice,
        priceMap,
        btcTicker,
        ethTicker,
        scannerRows,
        fallbackPrice: data?.currentPrice,
      }),
    [activeSymbol, livePrice, priceMap, btcTicker, ethTicker, scannerRows, data?.currentPrice]
  );
  const effectiveLivePrice = liveResolution.price;

  const lastHistoricalIndex = useMemo(() => {
    if (!data) return -1;
    let lastIdx = -1;
    data.series.forEach((pt, idx) => {
      if (pt.kind === 'HISTORICAL') lastIdx = idx;
    });
    return lastIdx;
  }, [data]);

  const chartData = useMemo<ChartDatum[]>(() => {
    if (!data) return [];
    return data.series.map((pt, idx) => {
      const ci = getConfidenceIntervalBandForPoint(pt, modelType, ciMode);
      const syncedPrice =
        idx === lastHistoricalIndex && effectiveLivePrice > 0 ? effectiveLivePrice : pt.actualPrice;
      return {
        ...pt,
        actualPrice: syncedPrice,
        activeMean: ci.mean,
        activeBand: ci.band,
        activeUpper: ci.band[1],
        activeLower: ci.band[0],
        activeCoreBand: ciMode === 'HV_95' ? ci.outerBand : null,
        ciHalfWidthPct: ci.halfWidthPct,
        ciLabelVi: ci.labelVi,
      };
    });
  }, [data, modelType, ciMode, lastHistoricalIndex, effectiveLivePrice]);

  const currentPoint = useMemo(() => {
    if (!data || lastHistoricalIndex < 0) return undefined;
    return data.series[lastHistoricalIndex];
  }, [data, lastHistoricalIndex]);

  const boundaryLabel = currentPoint?.dateLabel;

  const currentCiStatus = useMemo(() => {
    if (!data) return null;
    const refPrice = effectiveLivePrice > 0 ? effectiveLivePrice : data.currentPrice;
    return evaluatePriceInConfidenceInterval(refPrice, currentPoint, modelType, ciMode);
  }, [data, effectiveLivePrice, currentPoint, modelType, ciMode]);

  const liveFairSpread = useMemo(() => {
    const fairNow = activeStats?.fairValueNow ?? 0;
    return computeFairValueSpread(effectiveLivePrice, fairNow);
  }, [effectiveLivePrice, activeStats?.fairValueNow]);

  const yDomain = useMemo<[number, number]>(() => {
    if (!chartData.length) return [0, 100];
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const d of chartData) {
      if (d.actualPrice !== null) {
        minVal = Math.min(minVal, d.actualPrice);
        maxVal = Math.max(maxVal, d.actualPrice);
      }
      minVal = Math.min(minVal, d.activeBand[0]);
      maxVal = Math.max(maxVal, d.activeBand[1]);
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0, 100];
    return computeDomainWithLivePrice(minVal, maxVal, effectiveLivePrice, 0.08);
  }, [chartData, effectiveLivePrice]);

  const trendTone =
    data?.trendClass === 'XU HƯỚNG TĂNG BỀN VỮNG'
      ? 'text-emerald-400'
      : data?.trendClass === 'XU HƯỚNG TĂNG VỪA'
      ? 'text-amber-300'
      : data?.trendClass === 'XU HƯỚNG GIẢM DÀI HẠN'
      ? 'text-rose-400'
      : 'text-amber-300';

  const activeCiMeta = ciOptions.find((opt) => opt.id === ciMode) ?? ciOptions[0];
  const ciFillColor = ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? '#10B981' : '#06B6D4';
  const ciStrokeColor = ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? '#34D399' : '#38BDF8';

  return (
    <section
      data-testid="long-term-regression-panel"
      aria-label={t('Dự báo Xu hướng Dài hạn Hồi quy Tuyến tính', 'Long-Term Linear Regression Trend Forecast')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarRange className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              {t(
                `Dự báo Xu hướng Dài hạn (Monthly / Yearly) · Hồi quy Tuyến tính (${activeSymbol})`,
                `Long-Term Trend Forecast (Monthly / Yearly) · Linear Regression (${activeSymbol})`
              )}
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {data
              ? t(
                  `${data.source} · ${data.historyCandlesCount} nến ${data.intervalUsed === '1w' ? 'tuần' : 'ngày'} (${data.historySpanDays} ngày lịch sử) · Phóng chiếu ${mode === 'MONTHLY' ? '1 – 6 Tháng' : '1 – 2 Năm'} · HV năm ${data.volatilityStats?.annualizedVolPct ?? 0}%`,
                  `${data.source} · ${data.historyCandlesCount} ${data.intervalUsed === '1w' ? 'weekly' : 'daily'} candles (${data.historySpanDays}d lookback) · Horizon ${mode === 'MONTHLY' ? '1 – 6 Months' : '1 – 2 Years'} · Annual HV ${data.volatilityStats?.annualizedVolPct ?? 0}%`
                )
              : t(
                  'Đang nạp chuỗi dữ liệu lịch sử để tính hồi quy OLS đa khung...',
                  'Loading historical series for multi-horizon OLS regression...'
                )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Horizon Mode Toggle */}
          <div
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label={t('Chu kỳ dự báo dài hạn', 'Long-term forecast horizon')}
          >
            <button
              type="button"
              onClick={() => setMode('MONTHLY')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                mode === 'MONTHLY'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Theo Tháng (1M–6M)', 'Monthly (1M–6M)')}
            </button>
            <button
              type="button"
              onClick={() => setMode('YEARLY')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                mode === 'YEARLY'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Theo Năm (1Y–2Y)', 'Yearly (1Y–2Y)')}
            </button>
          </div>

          {/* Model Toggle */}
          <div
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label={t('Mô hình hồi quy', 'Regression model')}
          >
            <button
              type="button"
              onClick={() => setModelType('LINEAR_OLS')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                modelType === 'LINEAR_OLS'
                  ? 'bg-stone-800 text-amber-300 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Tuyến tính OLS', 'Linear OLS')}
            </button>
            <button
              type="button"
              onClick={() => setModelType('LOG_LINEAR')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                modelType === 'LOG_LINEAR'
                  ? 'bg-stone-800 text-amber-300 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Log-OLS (CAGR)
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData(activeSymbol, mode, true)}
            disabled={loading}
            aria-label={t('Tính lại hồi quy dài hạn', 'Recalculate long-term regression')}
            className="inline-flex items-center justify-center rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-300 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Optional quick symbol selector when shown on Dashboard */}
      {allowSymbolSwitch && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {DEFAULT_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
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
              compact
              testId="regression-coin-picker"
              className="w-[165px] sm:w-[185px] shrink-0"
            />
          </div>
          {onOpenCoin && (
            <button
              type="button"
              onClick={() => onOpenCoin(activeSymbol)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              <span>{t(`Mở phân tích ${activeSymbol.replace('USDT', '')}`, `Analyze ${activeSymbol.replace('USDT', '')}`)}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          data-testid="long-term-regression-error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData(activeSymbol, mode, true)}
            className="rounded-md border border-rose-400/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/25 shrink-0"
          >
            {t('Thử lại', 'Retry')}
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="h-[320px] rounded-xl border border-stone-800 bg-[#0A0908] animate-pulse flex items-center justify-center text-xs text-stone-400">
          {t('Đang chạy mô hình hồi quy tuyến tính dài hạn...', 'Running long-term linear regression model...')}
        </div>
      ) : data && activeStats ? (
        <>
          {/* 4 Regression & Confidence Interval Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Chế độ Xu hướng Dài hạn', 'Long-Term Trend Regime')}</div>
              <div className="mt-1 flex items-center gap-1.5">
                {activeStats.cagrPct >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className={`text-xs sm:text-sm font-bold leading-snug ${trendTone}`}>
                  {td(data.trendClass)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                {t('CAGR hồi quy:', 'Regression CAGR:')} {formatPct(activeStats.cagrPct)}/{t('năm', 'yr')}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Độ khớp Hồi quy (R² & r)', 'Regression Fit (R² & r)')}</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-300">
                R² = {activeStats.rSquared} · r = {activeStats.pearsonR}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                MAPE: {activeStats.mapePct}% · {t('Hợp lý:', 'Fair Value:')} {formatPrice(activeStats.fairValueNow)}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">{t('Biến động Lịch sử & Dải Tin cậy', 'Historical Vol & Confidence Band')}</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-stone-100">
                HV {data.volatilityStats.annualizedVolPct}%/{t('năm', 'yr')} · ±{data.volatilityStats.dailyVolPct}%/{t('ngày', 'd')}
              </div>
              <div
                className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                  currentCiStatus?.position === 'BELOW_LOWER'
                    ? 'text-emerald-400'
                    : currentCiStatus?.position === 'ABOVE_UPPER'
                    ? 'text-rose-400'
                    : 'text-amber-300'
                }`}
              >
                {td(currentCiStatus?.labelVi ?? 'Trong Dải Tin cậy')} (±{currentCiStatus?.halfWidthPct ?? 5}%)
              </div>
            </div>

            {(() => {
              const lastMilestone = data.milestones[data.milestones.length - 1];
              const targetVal =
                modelType === 'LINEAR_OLS'
                  ? lastMilestone?.linearTarget ?? data.currentPrice
                  : lastMilestone?.logTarget ?? data.currentPrice;
              const baseRef = effectiveLivePrice > 0 ? effectiveLivePrice : data.currentPrice;
              const deltaPct =
                baseRef > 0
                  ? Number((((targetVal - baseRef) / baseRef) * 100).toFixed(1))
                  : modelType === 'LINEAR_OLS'
                  ? lastMilestone?.linearChangePct ?? 0
                  : lastMilestone?.logChangePct ?? 0;
              const lastCi = lastMilestone
                ? getConfidenceIntervalForMilestone(lastMilestone, modelType, ciMode)
                : null;
              return (
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-[11px] text-stone-400">
                    {t('Mục tiêu Cuối kỳ', 'Terminal Target')} ({td(lastMilestone?.labelVi)})
                  </div>
                  <div
                    className={`mt-1 text-sm sm:text-base font-bold font-mono tabular-nums ${
                      deltaPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {formatPrice(targetVal)} ({formatPct(deltaPct)})
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                    {lastCi
                      ? `CI ${activeCiMeta.shortLabel}: ${formatPrice(lastCi.low)} – ${formatPrice(lastCi.high)}`
                      : `${t('Biên kỳ vọng:', 'Expected Range:')} ${formatPct(deltaPct)}`}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Chart + Milestone Projections */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5">
              {/* Chart Title + Confidence Interval Mode Selector */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200">
                  <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {t('Kênh Hồi quy & Dải Tin cậy', 'Regression Channel & Confidence Band')} ({activeCiMeta.label})
                  </span>
                </div>

                <div
                  className="inline-flex flex-wrap items-center rounded-lg border border-stone-800 bg-[#12100E] p-0.5 gap-0.5"
                  role="group"
                  aria-label={t('Chọn Dải Tin cậy (Confidence Interval)', 'Select Confidence Interval')}
                >
                  {ciOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`ci-mode-${opt.id}`}
                      onClick={() => setCiMode(opt.id)}
                      className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[30px] ${
                        ciMode === opt.id
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45 font-semibold'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Real-Time Spot Price Telemetry Bar */}
              <div
                data-testid="regression-live-price-bar"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/70 pb-2 text-xs font-mono tabular-nums"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="inline-flex items-center gap-1.5 text-[10px] tracking-wider uppercase text-emerald-400 font-semibold">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                    </span>
                    {liveResolution.isLiveStream
                      ? t('Giá thực tế Live', 'Live Spot')
                      : t('Giá tham chiếu', 'Reference Spot')}
                  </span>
                  <PriceFlashValue
                    value={effectiveLivePrice}
                    className="text-sm sm:text-base font-bold text-stone-50"
                  />
                  <span
                    className={`text-[11px] font-semibold ${
                      liveFairSpread.relation === 'DISCOUNT'
                        ? 'text-emerald-400'
                        : liveFairSpread.relation === 'PREMIUM'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {liveFairSpread.diffPct >= 0 ? '+' : ''}
                    {liveFairSpread.diffPct}% {t('vs Hợp lý', 'vs Fair Value')}
                  </span>
                </div>

                {currentCiStatus && (
                  <span className="text-[11px] text-stone-400">
                    {t('CI hiện tại:', 'Current CI:')} {formatPrice(currentCiStatus.bandRange[0])} – {formatPrice(currentCiStatus.bandRange[1])}
                  </span>
                )}
              </div>

              {/* Clean Typographic Legend */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono pb-1">
                <span className="flex items-center gap-1.5 text-stone-200">
                  <span className="inline-block w-3 h-0.5 bg-stone-200" />
                  {t('Giá lịch sử', 'Historical Price')}
                </span>
                <span className="flex items-center gap-1.5 text-emerald-300">
                  <span className="inline-block w-3 h-0.5 border-t border-dashed border-emerald-400" />
                  {t('Mức giá Live', 'Live Price Line')}
                </span>
                <span className="flex items-center gap-1.5 text-amber-300">
                  <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-amber-400" />
                  {t('Đường hồi quy', 'Regression Mean')}
                </span>
                <span
                  className={`flex items-center gap-1.5 ${
                    ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? 'text-emerald-300' : 'text-cyan-300'
                  }`}
                >
                  <span
                    className={`inline-block w-2.5 h-2.5 rounded-sm border ${
                      ciMode === 'FIXED_5' || ciMode === 'FIXED_10'
                        ? 'bg-emerald-500/25 border-emerald-400/60'
                        : 'bg-cyan-500/25 border-cyan-400/60'
                    }`}
                  />
                  {t('Dải Tin cậy', 'Confidence Band')} ({activeCiMeta.shortLabel})
                </span>
              </div>

              <div className="h-[268px] w-full" data-testid="regression-ci-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 20, right: 6, left: 6, bottom: 4 }}
                  >
                    <CartesianGrid stroke="#26211B" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="dateLabel"
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={false}
                      minTickGap={34}
                    />
                    <YAxis
                      orientation="right"
                      domain={yDomain}
                      axisLine={{ stroke: '#29241E' }}
                      tickLine={false}
                      width={66}
                      tickFormatter={formatYPriceAxis}
                      tick={(tickProps: { x?: number | string; y?: number | string; payload?: { value?: number } }) => {
                        const val = Number(tickProps.payload?.value);
                        const span = Math.max(1e-6, yDomain[1] - yDomain[0]);
                        const estPxGap =
                          effectiveLivePrice > 0 && Number.isFinite(val)
                            ? (Math.abs(val - effectiveLivePrice) / span) * 214
                            : Infinity;
                        if (estPxGap < 20) {
                          return <g />;
                        }
                        return (
                          <text
                            x={Number(tickProps.x ?? 0) + 4}
                            y={Number(tickProps.y ?? 0)}
                            dy={3.5}
                            textAnchor="start"
                            fill="#94A3B8"
                            fontSize={10}
                            fontFamily="JetBrains Mono, ui-monospace, monospace"
                          >
                            {formatYPriceAxis(val)}
                          </text>
                        );
                      }}
                    />
                    <Tooltip content={<RegressionTooltip modelType={modelType} />} />
                    {boundaryLabel && (
                      <ReferenceLine
                        x={boundaryLabel}
                        stroke="#F59E0B"
                        strokeDasharray="4 4"
                        label={{
                          value: t('Hiện tại', 'Now'),
                          position: 'top',
                          fill: '#F59E0B',
                          fontSize: 10,
                        }}
                      />
                    )}
                    {/* Active Confidence Interval Shaded Corridor */}
                    <Area
                      type="monotone"
                      dataKey="activeBand"
                      stroke="none"
                      fill={ciFillColor}
                      fillOpacity={ciMode === 'HV_95' ? 0.12 : 0.2}
                      isAnimationActive={false}
                    />
                    {/* Optional Inner 68% Core Envelope when viewing 95% CI */}
                    {ciMode === 'HV_95' && (
                      <Area
                        type="monotone"
                        dataKey="activeCoreBand"
                        stroke="none"
                        fill="#FBBF24"
                        fillOpacity={0.16}
                        isAnimationActive={false}
                      />
                    )}
                    {/* Crisp Upper & Lower Confidence Interval Boundary Lines */}
                    <Line
                      type="monotone"
                      dataKey="activeUpper"
                      stroke={ciStrokeColor}
                      strokeOpacity={0.7}
                      strokeWidth={1.25}
                      strokeDasharray="3 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="activeLower"
                      stroke={ciStrokeColor}
                      strokeOpacity={0.7}
                      strokeWidth={1.25}
                      strokeDasharray="3 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    {/* Central Regression Trajectory */}
                    <Line
                      type="monotone"
                      dataKey="activeMean"
                      stroke="#FBBF24"
                      strokeWidth={2}
                      strokeDasharray="5 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                    {/* Actual Historical Closing Prices */}
                    <Line
                      type="monotone"
                      dataKey="actualPrice"
                      stroke="#E2E8F0"
                      strokeWidth={2.2}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                    {/* Real-Time Spot Horizontal Reference Line + Right-Axis Live Price Pill */}
                    {effectiveLivePrice > 0 && (
                      <ReferenceLine
                        y={effectiveLivePrice}
                        stroke={liveFairSpread.relation === 'PREMIUM' ? '#F43F5E' : '#10B981'}
                        strokeWidth={1.25}
                        strokeDasharray="4 3"
                        ifOverflow="extendDomain"
                        label={(props: { viewBox?: { x?: number; y?: number; width?: number; height?: number } }) => {
                          const vb = props.viewBox;
                          if (!vb || typeof vb.x !== 'number' || typeof vb.y !== 'number' || typeof vb.width !== 'number') {
                            return <g />;
                          }
                          const badgeColor = liveFairSpread.relation === 'PREMIUM' ? '#F43F5E' : '#10B981';
                          const clampedY = clampAxisBadgeY(vb.y, 240, 20);
                          const pillX = vb.x + vb.width + 2;
                          return (
                            <g transform={`translate(${pillX}, ${clampedY - 10})`} data-testid="regression-live-axis-pill">
                              <rect
                                x={0}
                                y={0}
                                width={62}
                                height={20}
                                rx={3}
                                fill={badgeColor}
                                stroke="#0A0908"
                                strokeWidth={1.25}
                              />
                              <text
                                x={6}
                                y={13.5}
                                fill="#041016"
                                fontSize={10}
                                fontWeight={700}
                                fontFamily="JetBrains Mono, ui-monospace, monospace"
                              >
                                {formatChartAxisPrice(effectiveLivePrice)}
                              </text>
                            </g>
                          );
                        }}
                      />
                    )}
                    {/* Glowing Live Spot Node at Current Boundary */}
                    {boundaryLabel && effectiveLivePrice > 0 && (
                      <ReferenceDot
                        x={boundaryLabel}
                        y={effectiveLivePrice}
                        r={5}
                        shape={(dotProps: { cx?: number; cy?: number }) => {
                          if (typeof dotProps.cx !== 'number' || typeof dotProps.cy !== 'number') {
                            return <g />;
                          }
                          const nodeColor = liveFairSpread.relation === 'PREMIUM' ? '#F43F5E' : '#10B981';
                          return (
                            <g>
                              <circle cx={dotProps.cx} cy={dotProps.cy} r={10} fill={nodeColor} fillOpacity={0.22} />
                              <circle
                                cx={dotProps.cx}
                                cy={dotProps.cy}
                                r={4.5}
                                fill={nodeColor}
                                stroke="#0A0908"
                                strokeWidth={2}
                              />
                            </g>
                          );
                        }}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Historical Volatility & CI Diagnostics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-stone-800/80 pt-2.5 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-stone-500">{t('Biến động ngày:', 'Daily HV:')} </span>
                  <span className="text-stone-200 font-semibold">±{data.volatilityStats.dailyVolPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">{t('Biến động tháng:', 'Monthly HV:')} </span>
                  <span className="text-stone-200 font-semibold">±{data.volatilityStats.monthlyVolPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">{t('Dải HV chuẩn:', 'Target HV Band:')} </span>
                  <span className="text-amber-300 font-semibold">±{data.volatilityStats.recommendedCiPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">{t('Chế độ HV:', 'HV Regime:')} </span>
                  <span className="text-amber-300 font-semibold">{td(data.volatilityStats.hvRegimeVi)}</span>
                </div>
              </div>

              <p className="text-[11px] text-stone-400 leading-relaxed">
                {locale === 'en'
                  ? `${activeSymbol} regression (${modelType === 'LINEAR_OLS' ? 'Linear OLS' : 'Log-OLS'}) shows R² = ${activeStats.rSquared} and annualized drift CAGR of ${formatPct(activeStats.cagrPct)}, placing price ${td(currentCiStatus?.labelVi ?? 'Inside Confidence Band')}.`
                  : data.summaryVi}
              </p>
            </div>

            {/* Milestone Projections Table */}
            <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-stone-200 border-b border-stone-800 pb-2">
                  <span>
                    {t('Mục tiêu Phóng chiếu', 'Projected Targets')} ({mode === 'MONTHLY' ? t('Chu kỳ Tháng', 'Monthly Cycle') : t('Chu kỳ Năm', 'Yearly Cycle')})
                  </span>
                  <span className="font-mono text-[11px] text-amber-300">{activeCiMeta.shortLabel}</span>
                </div>
                <div className="mt-2.5 space-y-2.5">
                  {data.milestones.map((m) => {
                    const target = modelType === 'LINEAR_OLS' ? m.linearTarget : m.logTarget;
                    const basePrice = effectiveLivePrice > 0 ? effectiveLivePrice : data.currentPrice;
                    const changePct =
                      basePrice > 0
                        ? Number((((target - basePrice) / basePrice) * 100).toFixed(1))
                        : modelType === 'LINEAR_OLS'
                        ? m.linearChangePct
                        : m.logChangePct;
                    const ciRange = getConfidenceIntervalForMilestone(m, modelType, ciMode);
                    return (
                      <div
                        key={m.labelVi}
                        className="rounded-lg border border-stone-800 bg-[#12100E] p-2.5 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-stone-200">{td(m.labelVi)}</span>
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatPct(changePct)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="text-stone-400 text-[11px]">{t('Mục tiêu trung tâm:', 'Central Target:')}</span>
                          <span className="font-bold text-amber-300">{formatPrice(target)}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums text-[11px] text-stone-400">
                          <span className="whitespace-nowrap">
                            {td(ciRange.labelVi)} (±{ciRange.halfWidthPct}%):
                          </span>
                          <span className="text-stone-200 whitespace-nowrap">
                            {formatPrice(ciRange.low)} – {formatPrice(ciRange.high)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="text-[11px] text-stone-500 leading-relaxed border-t border-stone-800/80 pt-2">
                {t(
                  `Dải Tin cậy HV kết hợp biến động lợi suất lịch sử (${data.volatilityStats.annualizedVolPct}%/năm) và sai số hồi quy OLS, hoặc chuyển nhanh sang biên chuẩn ±5% / ±10% quanh quỹ đạo xu hướng.`,
                  `HV Confidence Bands blend historical return dispersion (${data.volatilityStats.annualizedVolPct}%/yr) with OLS residual error, or toggle fixed ±5% / ±10% corridors around the regression trajectory.`
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};

