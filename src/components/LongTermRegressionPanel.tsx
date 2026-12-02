import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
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
import { fetchJsonSafe } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';

interface LongTermRegressionPanelProps {
  symbol?: string;
  allowSymbolSwitch?: boolean;
  onOpenCoin?: (symbol: string) => void;
}

const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

const CI_OPTIONS: Array<{ id: ConfidenceIntervalMode; label: string; shortLabel: string }> = [
  { id: 'HV_68', label: 'HV ±1σ (68%)', shortLabel: 'HV 68%' },
  { id: 'HV_95', label: 'HV ±1.96σ (95%)', shortLabel: 'HV 95%' },
  { id: 'FIXED_5', label: 'Biên ±5%', shortLabel: '±5%' },
  { id: 'FIXED_10', label: 'Biên ±10%', shortLabel: '±10%' },
];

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
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const pt = payload[0].payload;
  const modelLabel = modelType === 'LINEAR_OLS' ? 'Hồi quy Tuyến tính' : 'Hồi quy Log-OLS';
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl space-y-1">
      <div className="flex items-center justify-between gap-4 border-b border-stone-800 pb-1">
        <span className="font-semibold text-stone-100">{pt.dateLabel}</span>
        <span className={pt.kind === 'FORECAST' ? 'text-amber-300 font-mono' : 'text-stone-400 font-mono'}>
          {pt.kind === 'FORECAST' ? 'Dự báo' : 'Lịch sử'}
        </span>
      </div>
      {pt.actualPrice !== null && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
          <span className="text-stone-400">Giá thực tế:</span>
          <span className="font-bold text-stone-100">{formatPrice(pt.actualPrice)}</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-amber-400">{modelLabel}:</span>
        <span className="font-bold text-amber-300">{formatPrice(pt.activeMean)}</span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-emerald-300">Cận trên CI (+{pt.ciHalfWidthPct}%):</span>
        <span className="text-emerald-200">{formatPrice(pt.activeUpper)}</span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-amber-300">Cận dưới CI (-{pt.ciHalfWidthPct}%):</span>
        <span className="text-amber-200">{formatPrice(pt.activeLower)}</span>
      </div>
      {pt.activeCoreBand && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums border-t border-stone-800/80 pt-1">
          <span className="text-stone-400">Lõi 68% HV:</span>
          <span className="text-stone-300">
            {formatPrice(pt.activeCoreBand[0])} – {formatPrice(pt.activeCoreBand[1])}
          </span>
        </div>
      )}
    </div>
  );
};

function formatYPriceAxis(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '$0';
  if (v >= 1000) return `$${Math.round(v / 100) / 10}K`;
  if (v >= 10) return `$${Math.round(v)}`;
  if (v >= 1) return `$${v.toFixed(1)}`;
  return `$${v.toPrecision(3)}`;
}

export const LongTermRegressionPanel: React.FC<LongTermRegressionPanelProps> = ({
  symbol: propSymbol = 'BTCUSDT',
  allowSymbolSwitch = false,
  onOpenCoin,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<string>(propSymbol);
  const [mode, setMode] = useState<LongTermHorizonMode>('MONTHLY');
  const [modelType, setModelType] = useState<RegressionModelType>('LINEAR_OLS');
  const [ciMode, setCiMode] = useState<ConfidenceIntervalMode>('HV_68');
  const [data, setData] = useState<LongTermRegressionForecastResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedSymbol(propSymbol);
  }, [propSymbol]);

  const activeSymbol = allowSymbolSwitch ? selectedSymbol : propSymbol;

  const loadData = useCallback(
    async (sym: string, targetMode: LongTermHorizonMode, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchJsonSafe<LongTermRegressionForecastResult>(
          `/api/market/long-term-forecast/${encodeURIComponent(sym)}?mode=${targetMode}${
            forceRefresh ? '&refresh=1' : ''
          }`,
          undefined,
          'Không thể tính toán mô hình hồi quy dài hạn'
        );
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Lỗi kết nối dữ liệu lịch sử');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadData(activeSymbol, mode, false);
  }, [activeSymbol, mode, loadData]);

  const activeStats = useMemo(() => {
    if (!data) return null;
    return modelType === 'LINEAR_OLS' ? data.linearStats : data.logStats;
  }, [data, modelType]);

  const chartData = useMemo<ChartDatum[]>(() => {
    if (!data) return [];
    return data.series.map((pt) => {
      const ci = getConfidenceIntervalBandForPoint(pt, modelType, ciMode);
      return {
        ...pt,
        activeMean: ci.mean,
        activeBand: ci.band,
        activeUpper: ci.band[1],
        activeLower: ci.band[0],
        activeCoreBand: ciMode === 'HV_95' ? ci.outerBand : null,
        ciHalfWidthPct: ci.halfWidthPct,
        ciLabelVi: ci.labelVi,
      };
    });
  }, [data, modelType, ciMode]);

  const currentPoint = useMemo(() => {
    if (!data) return undefined;
    const histPts = data.series.filter((d) => d.kind === 'HISTORICAL');
    return histPts.length > 0 ? histPts[histPts.length - 1] : undefined;
  }, [data]);

  const boundaryLabel = currentPoint?.dateLabel;

  const currentCiStatus = useMemo(() => {
    if (!data) return null;
    return evaluatePriceInConfidenceInterval(data.currentPrice, currentPoint, modelType, ciMode);
  }, [data, currentPoint, modelType, ciMode]);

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
    const pad = Math.max(1e-6, (maxVal - minVal) * 0.08);
    return [Math.max(0, minVal - pad), maxVal + pad];
  }, [chartData]);

  const trendTone =
    data?.trendClass === 'XU HƯỚNG TĂNG BỀN VỮNG'
      ? 'text-emerald-400'
      : data?.trendClass === 'XU HƯỚNG TĂNG VỪA'
      ? 'text-amber-300'
      : data?.trendClass === 'XU HƯỚNG GIẢM DÀI HẠN'
      ? 'text-rose-400'
      : 'text-amber-300';

  const activeCiMeta = CI_OPTIONS.find((opt) => opt.id === ciMode) ?? CI_OPTIONS[0];
  const ciFillColor = ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? '#10B981' : '#06B6D4';
  const ciStrokeColor = ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? '#34D399' : '#38BDF8';

  return (
    <section
      data-testid="long-term-regression-panel"
      aria-label="Dự báo Xu hướng Dài hạn Hồi quy Tuyến tính"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarRange className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              Dự báo Xu hướng Dài hạn (Monthly / Yearly) · Hồi quy Tuyến tính ({activeSymbol})
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {data
              ? `${data.source} · ${data.historyCandlesCount} nến ${data.intervalUsed === '1w' ? 'tuần' : 'ngày'} (${data.historySpanDays} ngày lịch sử) · Phóng chiếu ${mode === 'MONTHLY' ? '1 – 6 Tháng' : '1 – 2 Năm'} · HV năm ${data.volatilityStats?.annualizedVolPct ?? 0}%`
              : 'Đang nạp chuỗi dữ liệu lịch sử để tính hồi quy OLS đa khung...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Horizon Mode Toggle */}
          <div
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label="Chu kỳ dự báo dài hạn"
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
              Theo Tháng (1M–6M)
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
              Theo Năm (1Y–2Y)
            </button>
          </div>

          {/* Model Toggle */}
          <div
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
            role="group"
            aria-label="Mô hình hồi quy"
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
              Tuyến tính OLS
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
            aria-label="Tính lại hồi quy dài hạn"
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
          </div>
          {onOpenCoin && (
            <button
              type="button"
              onClick={() => onOpenCoin(activeSymbol)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              <span>Mở phân tích {activeSymbol.replace('USDT', '')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="h-[320px] rounded-xl border border-stone-800 bg-[#0A0908] animate-pulse flex items-center justify-center text-xs text-stone-400">
          Đang chạy mô hình hồi quy tuyến tính dài hạn...
        </div>
      ) : data && activeStats ? (
        <>
          {/* 4 Regression & Confidence Interval Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">Chế độ Xu hướng Dài hạn</div>
              <div className="mt-1 flex items-center gap-1.5">
                {activeStats.cagrPct >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className={`text-xs sm:text-sm font-bold leading-snug ${trendTone}`}>
                  {data.trendClass}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                CAGR hồi quy: {formatPct(activeStats.cagrPct)}/năm
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">Độ khớp Hồi quy (R² & r)</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-300">
                R² = {activeStats.rSquared} · r = {activeStats.pearsonR}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-400">
                MAPE: {activeStats.mapePct}% · Hợp lý: {formatPrice(activeStats.fairValueNow)}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="text-[11px] text-stone-400">Biến động Lịch sử & Dải Tin cậy</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-stone-100">
                HV {data.volatilityStats.annualizedVolPct}%/năm · ±{data.volatilityStats.dailyVolPct}%/ngày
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
                {currentCiStatus?.labelVi ?? 'Trong Dải Tin cậy'} (±{currentCiStatus?.halfWidthPct ?? 5}%)
              </div>
            </div>

            {(() => {
              const lastMilestone = data.milestones[data.milestones.length - 1];
              const targetVal =
                modelType === 'LINEAR_OLS'
                  ? lastMilestone?.linearTarget ?? data.currentPrice
                  : lastMilestone?.logTarget ?? data.currentPrice;
              const deltaPct =
                modelType === 'LINEAR_OLS'
                  ? lastMilestone?.linearChangePct ?? 0
                  : lastMilestone?.logChangePct ?? 0;
              const lastCi = lastMilestone
                ? getConfidenceIntervalForMilestone(lastMilestone, modelType, ciMode)
                : null;
              return (
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-[11px] text-stone-400">
                    Mục tiêu Cuối kỳ ({lastMilestone?.labelVi})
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
                      : `Biên kỳ vọng: ${formatPct(deltaPct)}`}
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
                    Kênh Hồi quy &amp; Dải Tin cậy ({activeCiMeta.label})
                  </span>
                </div>

                <div
                  className="inline-flex flex-wrap items-center rounded-lg border border-stone-800 bg-[#12100E] p-0.5 gap-0.5"
                  role="group"
                  aria-label="Chọn Dải Tin cậy (Confidence Interval)"
                >
                  {CI_OPTIONS.map((opt) => (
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

              {/* Clean Typographic Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono border-b border-stone-800/70 pb-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex items-center gap-1.5 text-stone-200">
                    <span className="inline-block w-3 h-0.5 bg-stone-200" />
                    Giá lịch sử
                  </span>
                  <span className="flex items-center gap-1.5 text-amber-300">
                    <span className="inline-block w-3 h-0.5 border-t-2 border-dashed border-amber-400" />
                    Đường hồi quy
                  </span>
                  <span
                    className={`flex items-center gap-1.5 ${
                      ciMode === 'FIXED_5' || ciMode === 'FIXED_10' ? 'text-emerald-300' : 'text-amber-400'
                    }`}
                  >
                    <span
                      className={`inline-block w-2.5 h-2.5 rounded-sm border ${
                        ciMode === 'FIXED_5' || ciMode === 'FIXED_10'
                          ? 'bg-emerald-500/25 border-emerald-400/60'
                          : 'bg-amber-500/25 border-amber-400/60'
                      }`}
                    />
                    Dải Tin cậy ({activeCiMeta.label})
                  </span>
                  <span className="flex items-center gap-1.5 text-stone-400">
                    <span className="inline-block w-3 h-0.5 border-t border-dotted border-orange-400" />
                    Cận trên / Cận dưới CI
                  </span>
                </div>

                {currentCiStatus && (
                  <span className="text-stone-400 tabular-nums">
                    CI hiện tại: {formatPrice(currentCiStatus.bandRange[0])} – {formatPrice(currentCiStatus.bandRange[1])}
                  </span>
                )}
              </div>

              <div className="h-[260px] w-full" data-testid="regression-ci-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 20, right: 12, left: 0, bottom: 4 }}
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
                      domain={yDomain}
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                      tickFormatter={formatYPriceAxis}
                    />
                    <Tooltip content={<RegressionTooltip modelType={modelType} />} />
                    {boundaryLabel && (
                      <ReferenceLine
                        x={boundaryLabel}
                        stroke="#F59E0B"
                        strokeDasharray="4 4"
                        label={{
                          value: 'Hiện tại',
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
                      strokeWidth={2}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Historical Volatility & CI Diagnostics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-stone-800/80 pt-2.5 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-stone-500">Biến động ngày: </span>
                  <span className="text-stone-200 font-semibold">±{data.volatilityStats.dailyVolPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">Biến động tháng: </span>
                  <span className="text-stone-200 font-semibold">±{data.volatilityStats.monthlyVolPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">Dải HV chuẩn: </span>
                  <span className="text-amber-300 font-semibold">±{data.volatilityStats.recommendedCiPct}%</span>
                </div>
                <div>
                  <span className="text-stone-500">Chế độ HV: </span>
                  <span className="text-amber-300 font-semibold">{data.volatilityStats.hvRegimeVi}</span>
                </div>
              </div>

              <p className="text-[11px] text-stone-400 leading-relaxed">{data.summaryVi}</p>
            </div>

            {/* Milestone Projections Table */}
            <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-stone-200 border-b border-stone-800 pb-2">
                  <span>
                    Mục tiêu Phóng chiếu ({mode === 'MONTHLY' ? 'Chu kỳ Tháng' : 'Chu kỳ Năm'})
                  </span>
                  <span className="font-mono text-[11px] text-amber-300">{activeCiMeta.shortLabel}</span>
                </div>
                <div className="mt-2.5 space-y-2.5">
                  {data.milestones.map((m) => {
                    const target = modelType === 'LINEAR_OLS' ? m.linearTarget : m.logTarget;
                    const changePct = modelType === 'LINEAR_OLS' ? m.linearChangePct : m.logChangePct;
                    const ciRange = getConfidenceIntervalForMilestone(m, modelType, ciMode);
                    return (
                      <div
                        key={m.labelVi}
                        className="rounded-lg border border-stone-800 bg-[#12100E] p-2.5 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-stone-200">{m.labelVi}</span>
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatPct(changePct)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="text-stone-400 text-[11px]">Mục tiêu trung tâm:</span>
                          <span className="font-bold text-amber-300">{formatPrice(target)}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums text-[11px] text-stone-400">
                          <span className="whitespace-nowrap">
                            {ciRange.labelVi} (±{ciRange.halfWidthPct}%):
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
                Dải Tin cậy HV kết hợp biến động lợi suất lịch sử ({data.volatilityStats.annualizedVolPct}%/năm) và sai số hồi quy OLS, hoặc chuyển nhanh sang biên chuẩn ±5% / ±10% quanh quỹ đạo xu hướng.
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};

