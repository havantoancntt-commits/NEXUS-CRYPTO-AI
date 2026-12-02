import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  BellPlus,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  ExternalLink,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  computePerformanceChartsData,
  computeSignalLedgerSummary,
  computeSignalPriceLadder,
  computeSignalTelemetrySummary,
  filterAndSortSignals,
  formatSignalsToCsv,
  getConfidenceFactorRows,
  SignalDirectionFilter,
  SignalQualityFilter,
  SignalSortBy,
  SignalStatusFilter,
  SignalTimeframeFilter,
} from '../engine/signalAnalytics';
import { Timeframe, TradingSignal } from '../engine/types';
import {
  DateRangePreset,
  filterByDateRange,
  formatDateOnlyVi,
  formatDurationVi,
  formatFullDateTimeVi,
  formatPrice,
  formatRelativeTimeVi,
  getTradingSessionVi,
  groupByDateVi,
} from '../utils/format';
import { BacktestView } from './BacktestView';
import { DateRangeFilterBar } from './DateRangeFilterBar';
import { LiveSignalRadarPanel } from './LiveSignalRadarPanel';
import { PaperOrderDraft } from './PaperTradingView';
import { PriceAlertDraft } from './PriceAlertsManagerView';
import { PriceFlashValue } from './PriceFlashValue';

export interface SignalStats {
  totalSignals: number;
  directionalSignals: number;
  closedSampleSize: number;
  overallWinRatePct: number | null;
  longWinRatePct: number | null;
  shortWinRatePct: number | null;
  avgConfidence: number;
  sampleWarning: string | null;
}

interface SignalsPerformanceViewProps {
  signals: TradingSignal[];
  stats: SignalStats | null;
  priceMap?: Record<string, number>;
  onCancelSignal: (id: string) => void;
  onOpenCoin: (symbol: string) => void;
  onOpenPaperTrade?: (draft: PaperOrderDraft) => void;
  onOpenPriceAlert?: (draft: PriceAlertDraft) => void;
  onLockSignal?: (symbol: string, timeframe: Timeframe) => Promise<{ ok: boolean; message: string }>;
  onScanAndPublish?: (timeframe: Timeframe) => Promise<{ ok: boolean; message: string }>;
  onRunAgentDebate?: (symbol: string, timeframe: Timeframe) => Promise<void>;
  isRunningAgentDebate?: boolean;
}

const DIRECTION_TABS: Array<{ id: SignalDirectionFilter; label: string }> = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'LONG', label: 'LONG' },
  { id: 'SHORT', label: 'SHORT' },
  { id: 'WAIT', label: 'WAIT / NO TRADE' },
];

export const SignalsPerformanceView: React.FC<SignalsPerformanceViewProps> = ({
  signals,
  stats,
  priceMap = {},
  onCancelSignal,
  onOpenCoin,
  onOpenPaperTrade,
  onOpenPriceAlert,
  onLockSignal,
  onScanAndPublish,
  onRunAgentDebate,
  isRunningAgentDebate = false,
}) => {
  const [tab, setTab] = useState<'signals' | 'performance' | 'backtest'>('signals');
  const [dirFilter, setDirFilter] = useState<SignalDirectionFilter>('ALL');
  const [tierFilter, setTierFilter] = useState<SignalQualityFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<SignalStatusFilter>('ALL');
  const [tfFilter, setTfFilter] = useState<SignalTimeframeFilter>('ALL');
  const [sortBy, setSortBy] = useState<SignalSortBy>('NEWEST');
  const [searchQuery, setSearchQuery] = useState('');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('ALL');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [expandedSignalIds, setExpandedSignalIds] = useState<Record<string, boolean>>({});

  const ledgerSummary = useMemo(() => computeSignalLedgerSummary(signals), [signals]);
  const liveTelemetry = useMemo(
    () => computeSignalTelemetrySummary(signals, priceMap),
    [signals, priceMap]
  );

  const filtered = useMemo(() => {
    const byCriteria = filterAndSortSignals(signals, {
      direction: dirFilter,
      tier: tierFilter,
      status: statusFilter,
      timeframe: tfFilter,
      search: searchQuery,
      sortBy,
    });
    return filterByDateRange(byCriteria, (s) => s.detectedAt, datePreset, customFrom, customTo);
  }, [signals, dirFilter, tierFilter, statusFilter, tfFilter, searchQuery, sortBy, datePreset, customFrom, customTo]);

  const groupedSignals = useMemo(
    () => groupByDateVi(filtered, (s) => s.detectedAt),
    [filtered]
  );

  const signalSpanStats = useMemo(() => {
    if (signals.length === 0) return null;
    const times = signals.map((s) => s.detectedAt).filter((t) => Number.isFinite(t) && t > 0);
    if (times.length === 0) return null;
    const minTs = Math.min(...times);
    const maxTs = Math.max(...times);
    const avgAgeMs =
      signals.reduce((acc, s) => acc + Math.max(0, (s.lastCheckedAt || Date.now()) - s.detectedAt), 0) /
      signals.length;
    return { minTs, maxTs, avgAgeMs };
  }, [signals]);

  const perfCharts = useMemo(() => computePerformanceChartsData(signals), [signals]);

  const hasActiveFilters =
    dirFilter !== 'ALL' ||
    tierFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    tfFilter !== 'ALL' ||
    sortBy !== 'NEWEST' ||
    searchQuery.trim() !== '' ||
    datePreset !== 'ALL';

  const handleResetFilters = () => {
    setDirFilter('ALL');
    setTierFilter('ALL');
    setStatusFilter('ALL');
    setTfFilter('ALL');
    setSortBy('NEWEST');
    setSearchQuery('');
    setDatePreset('ALL');
    setCustomFrom('');
    setCustomTo('');
  };

  const handleExportCsv = () => {
    const target = filtered.length > 0 ? filtered : signals;
    if (target.length === 0) return;
    const csv = formatSignalsToCsv(target);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-signals-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleExpand = (signalId: string) => {
    setExpandedSignalIds((prev) => ({ ...prev, [signalId]: !prev[signalId] }));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-stone-100">Hệ thống Tín hiệu, Theo dõi Thực tế & Backtest</h2>
          <p className="text-xs text-stone-400">
            Lưu trữ bất biến theo dấu thời gian thực, đo lường MFE/MAE, kiểm định Risk Gate 9 nhân tố và đối chiếu giá sàn trực tiếp
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-stone-800 bg-[#12100E] p-1 max-w-full">
          {[
            { id: 'signals' as const, label: `Tín hiệu (${signals.length})` },
            { id: 'performance' as const, label: 'Hiệu suất AI' },
            { id: 'backtest' as const, label: 'Backtest Engine' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap min-h-[36px] transition-colors ${
                tab === t.id ? 'text-amber-200 font-semibold' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="signals-subtab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded-md bg-amber-500/20 border border-amber-400/45"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === 'backtest' && <BacktestView />}

      {tab === 'performance' && (
        <div className="space-y-4">
          {stats?.sampleWarning && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 text-xs text-amber-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{stats.sampleWarning}</span>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
              <div className="text-stone-400">Tổng tín hiệu lưu</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-stone-100">
                {stats?.totalSignals ?? 0}
              </div>
              <div className="mt-1 text-stone-500 font-mono tabular-nums">
                Đã đóng: {stats?.closedSampleSize ?? 0} · Calibrated: {ledgerSummary.calibratedCount}
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
              <div className="text-stone-400">Tỷ lệ thắng thực tế</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-amber-300">
                {stats?.overallWinRatePct !== null && stats?.overallWinRatePct !== undefined
                  ? `${stats.overallWinRatePct}%`
                  : 'Chưa đủ mẫu'}
              </div>
              <div className="mt-1 text-stone-500">Không giả lập win rate</div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
              <div className="text-stone-400">Long / Short Win Rate</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-stone-100">
                {stats?.longWinRatePct !== null ? `${stats?.longWinRatePct}%` : '—'} /{' '}
                {stats?.shortWinRatePct !== null ? `${stats?.shortWinRatePct}%` : '—'}
              </div>
              <div className="mt-1 text-stone-500 font-mono tabular-nums">
                Lệnh có hướng: {stats?.directionalSignals ?? 0} · R:R TB 1:{ledgerSummary.avgRiskReward}
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
              <div className="text-stone-400">Confidence & Chu kỳ</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-stone-100">
                {stats?.avgConfidence ?? 0}/100
              </div>
              <div className="mt-1 text-stone-500 font-mono tabular-nums">
                {signalSpanStats
                  ? `${formatDateOnlyVi(signalSpanStats.minTs)} → ${formatDateOnlyVi(signalSpanStats.maxTs)}`
                  : 'Chưa có dữ liệu'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-stone-100">Biên độ MFE vs MAE theo Tín hiệu</h3>
                  <p className="text-[11px] text-stone-400">
                    Đo mức thuận lợi tối đa (MFE) và bất lợi tối đa (MAE) trên 12 tín hiệu gần nhất
                  </p>
                </div>
                <span className="font-mono tabular-nums text-[11px] text-amber-300">
                  TB: +{ledgerSummary.avgMfePct}% / {ledgerSummary.avgMaePct}%
                </span>
              </div>
              {perfCharts.signalSeries.length === 0 ? (
                <div className="h-[240px] flex items-center justify-center text-xs text-stone-500">
                  Chưa có dữ liệu MFE/MAE để hiển thị biểu đồ.
                </div>
              ) : (
                <div className="h-[240px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={perfCharts.signalSeries}
                      margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#26211B" vertical={false} />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: '#94A3B8', fontSize: 10 }}
                        axisLine={{ stroke: '#26211B' }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: '#94A3B8', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        unit="%"
                      />
                      <ReferenceLine y={0} stroke="#475569" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0A0908',
                          borderColor: '#26211B',
                          borderRadius: '8px',
                          fontSize: '11px',
                          color: '#E2E8F0',
                        }}
                        formatter={(val: unknown, name: unknown) => [
                          `${Number(val).toFixed(2)}%`,
                          name === 'mfePct' ? 'MFE (%)' : 'MAE (%)',
                        ]}
                      />
                      <Bar dataKey="mfePct" name="mfePct" fill="#10B981" radius={[3, 3, 0, 0]} maxBarSize={24} />
                      <Bar dataKey="maePct" name="maePct" fill="#F43F5E" radius={[0, 0, 3, 3]} maxBarSize={24} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-stone-100">Phân bổ Confidence & Chiều Tín hiệu</h3>
                  <p className="text-[11px] text-stone-400">
                    So sánh điểm tin cậy trung bình và số lượng theo từng hướng & phân hạng S0–S4
                  </p>
                </div>
                <span className="font-mono tabular-nums text-[11px] text-stone-400">
                  Đồng thuận TB: {ledgerSummary.avgAgreeingAgents}/15 Agents
                </span>
              </div>

              <div className="h-[145px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={perfCharts.directionBreakdown}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#26211B" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={{ stroke: '#26211B' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A0908',
                        borderColor: '#26211B',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#E2E8F0',
                      }}
                    />
                    <Bar dataKey="avgConfidence" name="Confidence TB" radius={[4, 4, 0, 0]} maxBarSize={36}>
                      {perfCharts.directionBreakdown.map((row) => (
                        <Cell
                          key={row.direction}
                          fill={
                            row.direction === 'LONG'
                              ? '#10B981'
                              : row.direction === 'SHORT'
                              ? '#F43F5E'
                              : '#F59E0B'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="overflow-x-auto border-t border-stone-800/80 pt-2">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead>
                    <tr className="text-stone-500 border-b border-stone-800/80">
                      <th className="text-left py-1 font-medium">Hạng</th>
                      <th className="text-right py-1 font-medium">Số lượng</th>
                      <th className="text-right py-1 font-medium">Conf. TB</th>
                      <th className="text-right py-1 font-medium">R:R TB</th>
                      <th className="text-right py-1 font-medium">MFE TB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/60">
                    {perfCharts.tierBreakdown.map((t) => (
                      <tr key={t.tier} className="text-stone-300">
                        <td className="py-1 font-semibold text-amber-300">{t.tier}</td>
                        <td className="py-1 text-right">{t.count}</td>
                        <td className="py-1 text-right">{t.count > 0 ? `${t.avgConfidence}/100` : '—'}</td>
                        <td className="py-1 text-right">{t.count > 0 ? `1:${t.avgRiskReward}` : '—'}</td>
                        <td className="py-1 text-right text-emerald-400">
                          {t.count > 0 ? `+${t.avgMfePct}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-5 text-xs text-stone-300 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-stone-100">
                <BarChart3 className="w-4 h-4 text-amber-400" />
                <span>Nguyên tắc Minh bạch Hiệu suất & Dấu thời gian</span>
              </div>
              {signalSpanStats && (
                <span className="font-mono tabular-nums text-[11px] text-amber-300">
                  Thời lượng theo dõi TB: {formatDurationVi(signalSpanStats.avgAgeMs)}
                </span>
              )}
            </div>
            <p className="text-stone-400 leading-relaxed">
              Hệ thống lưu trữ bất biến mọi tín hiệu kèm ngày giờ phát hành theo chuẩn thời gian thực và theo dõi MFE (Biên độ có lợi tối đa), MAE (Biên độ bất lợi tối đa) theo giá thị trường thực tế. Không tự sửa Entry/SL sau khi phát hành để làm đẹp báo cáo.
            </p>
          </div>
        </div>
      )}

      {tab === 'signals' && (
        <div className="space-y-4">
          {onLockSignal && onScanAndPublish && (
            <LiveSignalRadarPanel
              priceMap={priceMap}
              existingSignals={signals}
              onOpenCoin={onOpenCoin}
              onOpenPaperTrade={onOpenPaperTrade}
              onLockSignal={onLockSignal}
              onScanAndPublish={onScanAndPublish}
              onRunAgentDebate={onRunAgentDebate}
              isRunningAgentDebate={isRunningAgentDebate}
            />
          )}

          {/* Institutional 4-Card KPI Strip */}
          <div
            data-testid="signals-kpi-strip"
            className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
          >
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="flex items-center justify-between text-stone-400">
                <span>Sổ cái &amp; Trong Entry</span>
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {ledgerSummary.totalSignals}{' '}
                <span className="text-xs font-normal text-amber-300">
                  ({ledgerSummary.calibratedCount} S3/S4 · {liveTelemetry.inEntryZoneCount} Entry)
                </span>
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-500">
                L: {ledgerSummary.longCount} · S: {ledgerSummary.shortCount} · W: {ledgerSummary.waitCount}
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="flex items-center justify-between text-stone-400">
                <span>Trạng thái &amp; Đang lãi</span>
                <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {ledgerSummary.activeCount}{' '}
                <span className="text-xs font-normal text-stone-400">
                  chạy ({liveTelemetry.inProfitCount} lãi) · {ledgerSummary.pendingCount} chờ
                </span>
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-500">
                TP: {ledgerSummary.tpHitCount} · SL: {ledgerSummary.slHitCount} · Hủy: {ledgerSummary.cancelledCount}
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="flex items-center justify-between text-stone-400">
                <span>Confidence &amp; R:R TB</span>
                <BarChart3 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
                <span className="text-lg font-bold text-amber-300">{ledgerSummary.avgConfidence}/100</span>
                <span className="text-xs font-medium text-stone-300">R:R 1:{ledgerSummary.avgRiskReward}</span>
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-500">
                Đồng thuận TB: {ledgerSummary.avgAgreeingAgents}/15 · Live TB:{' '}
                <span className={liveTelemetry.avgLivePnlPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {liveTelemetry.avgLivePnlPct >= 0 ? '+' : ''}
                  {liveTelemetry.avgLivePnlPct}%
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="flex items-center justify-between text-stone-400">
                <span>Biên độ MFE / MAE TB</span>
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                <span className="text-emerald-400">+{ledgerSummary.avgMfePct}%</span>
                <span className="text-stone-600 mx-1">/</span>
                <span className="text-rose-400">{ledgerSummary.avgMaePct}%</span>
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-500">
                {ledgerSummary.bestMfeSignal
                  ? `Đỉnh: ${ledgerSummary.bestMfeSignal.symbol} (+${ledgerSummary.bestMfeSignal.mfePct}%)`
                  : 'Chưa có dữ liệu MFE'}
              </div>
            </div>
          </div>

          {/* Multi-Dimensional Filter, Search, Sort & Export Bar */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-stone-800 bg-[#12100E] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {DIRECTION_TABS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setDirFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] whitespace-nowrap transition-colors ${
                      dirFilter === f.id
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                        : 'bg-[#0A0908] border border-stone-800 text-stone-300 hover:text-stone-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-52 min-w-[160px]">
                  <Search className="w-3.5 h-3.5 text-stone-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm coin, chiến lược..."
                    aria-label="Tìm kiếm tín hiệu theo mã coin hoặc chiến lược"
                    className="w-full rounded-lg border border-stone-800 bg-[#0A0908] pl-8 pr-2.5 py-1.5 text-xs text-stone-100 placeholder:text-stone-500 min-h-[34px] focus:outline-none focus:border-amber-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={signals.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 whitespace-nowrap min-h-[34px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất CSV</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-stone-800/80 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-stone-500 uppercase tracking-wider">Hạng chất lượng</span>
                <select
                  aria-label="Lọc theo hạng chất lượng"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value as SignalQualityFilter)}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-200 min-h-[34px]"
                >
                  <option value="ALL">Tất cả hạng (S0–S4)</option>
                  <option value="S4">S4 · Institutional</option>
                  <option value="S3">S3 · Calibrated</option>
                  <option value="S2">S2 · Theo dõi</option>
                  <option value="S1">S1 · Thận trọng</option>
                  <option value="S0">S0 · Chặn rủi ro</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-stone-500 uppercase tracking-wider">Trạng thái lệnh</span>
                <select
                  aria-label="Lọc theo trạng thái tín hiệu"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as SignalStatusFilter)}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-200 min-h-[34px]"
                >
                  <option value="ALL">Tất cả trạng thái</option>
                  <option value="ACTIVE">Đang hoạt động</option>
                  <option value="PENDING">Chờ xác nhận</option>
                  <option value="HIT_TP">Đã đạt TP1/TP2/TP3</option>
                  <option value="HIT_SL">SL đạt</option>
                  <option value="CANCELLED">Hủy / Hết hiệu lực</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-stone-500 uppercase tracking-wider">Khung thời gian</span>
                <select
                  aria-label="Lọc theo khung thời gian"
                  value={tfFilter}
                  onChange={(e) => setTfFilter(e.target.value as SignalTimeframeFilter)}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-200 min-h-[34px]"
                >
                  <option value="ALL">Tất cả khung</option>
                  <option value="15m">15M</option>
                  <option value="1h">1H</option>
                  <option value="4h">4H</option>
                  <option value="1d">1D</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-stone-500 uppercase tracking-wider">Sắp xếp theo</span>
                <select
                  aria-label="Sắp xếp danh sách tín hiệu"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SignalSortBy)}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-200 min-h-[34px]"
                >
                  <option value="NEWEST">Mới phát hiện nhất</option>
                  <option value="HIGHEST_CONFIDENCE">Confidence cao nhất</option>
                  <option value="HIGHEST_RR">Risk : Reward cao nhất</option>
                  <option value="BEST_MFE">MFE thuận lợi nhất</option>
                </select>
              </label>
            </div>

            <div className="pt-2 border-t border-stone-800/80 flex flex-wrap items-center justify-between gap-2">
              <DateRangeFilterBar
                preset={datePreset}
                onPresetChange={setDatePreset}
                customFrom={customFrom}
                customTo={customTo}
                onCustomFromChange={setCustomFrom}
                onCustomToChange={setCustomTo}
                totalFilteredCount={filtered.length}
                testIdPrefix="signals-date"
              />
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Đặt lại bộ lọc</span>
                </button>
              )}
            </div>
          </div>

          {groupedSignals.length === 0 ? (
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-8 text-center text-xs text-stone-400 space-y-2">
              <div>
                Chưa có tín hiệu nào khớp với bộ lọc hiện tại. Hãy đổi tiêu chí lọc hoặc chạy hệ thống Multi-Agent để sinh tín hiệu mới.
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-400/20"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Xóa bộ lọc</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {groupedSignals.map((group) => (
                <div key={group.dayKey} className="space-y-2.5">
                  <div
                    data-testid={`signals-date-group-${group.dayKey}`}
                    className="flex items-center justify-between border-b border-stone-800/80 pb-1.5 px-1 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-stone-200">
                      <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                      <span>{group.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-stone-400">
                      {group.items.length} tín hiệu
                    </span>
                  </div>

                  {group.items.map((sig) => {
                    const hasCheckedProgress = Boolean(sig.lastCheckedAt && sig.lastCheckedAt > sig.detectedAt);
                    const trackedDurationMs = hasCheckedProgress
                      ? sig.lastCheckedAt - sig.detectedAt
                      : Math.max(0, Date.now() - sig.detectedAt);
                    const livePrice = priceMap[sig.symbol];
                    const ladder = computeSignalPriceLadder(sig, livePrice);
                    const isExpanded = Boolean(expandedSignalIds[sig.signalId]);
                    const factorRows = getConfidenceFactorRows(sig.confidenceBreakdown);

                    return (
                      <div
                        key={sig.signalId}
                        data-testid={`signal-card-${sig.symbol}`}
                        className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3"
                      >
                        {/* Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => onOpenCoin(sig.symbol)}
                              className="text-sm font-bold text-stone-100 hover:text-amber-300 inline-flex items-center gap-1"
                            >
                              <span>{sig.symbol} · {sig.timeframe.toUpperCase()}</span>
                              <ExternalLink className="w-3 h-3 text-stone-500" />
                            </button>
                            <span
                              className={`font-mono text-xs font-bold ${
                                sig.direction === 'LONG'
                                  ? 'text-emerald-400'
                                  : sig.direction === 'SHORT'
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              {sig.direction} ({sig.qualityTier})
                            </span>
                            <span className="text-stone-600">·</span>
                            <span className="text-[11px] text-amber-300/90 font-medium">{sig.strategyName}</span>
                            <span className="text-stone-600">·</span>
                            <span className="text-[11px] text-stone-400">{getTradingSessionVi(sig.detectedAt)}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums">
                            <span className="text-stone-300">
                              Trạng thái: <strong className="text-stone-100">{sig.status}</strong>
                            </span>
                            <span className="text-stone-600">·</span>
                            <span className="text-amber-300" title={`Phát hiện lúc ${formatFullDateTimeVi(sig.detectedAt)}`}>
                              {formatFullDateTimeVi(sig.detectedAt)}
                            </span>
                            <span className="text-stone-500">({formatRelativeTimeVi(sig.detectedAt)})</span>
                          </div>
                        </div>

                        {/* Core Levels Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs font-mono tabular-nums">
                          <div>
                            <div className="text-stone-400 text-[11px]">Entry Zone</div>
                            <div className="text-stone-100">
                              {formatPrice(sig.entryZone.min)} – {formatPrice(sig.entryZone.max)}
                            </div>
                          </div>
                          <div>
                            <div className="text-stone-400 text-[11px]">Stop Loss</div>
                            <div className="text-rose-400">{formatPrice(sig.stopLoss)}</div>
                          </div>
                          <div>
                            <div className="text-stone-400 text-[11px]">TP1 / TP2 / TP3</div>
                            <div className="text-emerald-400">
                              {formatPrice(sig.takeProfit1)} / {formatPrice(sig.takeProfit2)}
                            </div>
                            <div className="text-[11px] text-emerald-300/80">
                              TP3: {formatPrice(sig.takeProfit3)}
                            </div>
                          </div>
                          <div>
                            <div className="text-stone-400 text-[11px]">Confidence · R:R · Xác suất</div>
                            <div className="text-amber-300">
                              {sig.confidenceScore}/100 · 1:{sig.riskReward} · {sig.estimatedProbabilityPct}%
                            </div>
                          </div>
                          <div>
                            <div className="text-stone-400 text-[11px]">MFE / MAE · Đồng thuận</div>
                            <div className="text-stone-200">
                              <span className="text-emerald-400">+{sig.mfePct}%</span> /{' '}
                              <span className="text-rose-400">{sig.maePct}%</span> ·{' '}
                              <span className="text-stone-400">{sig.agreeingAgents}/15</span>
                            </div>
                          </div>
                        </div>

                        {/* Interactive SL -> Entry -> TP Trajectory Ladder */}
                        <div className="rounded-lg border border-stone-800/90 bg-[#0A0908] px-3 py-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-stone-400">Giá live:</span>
                              <PriceFlashValue value={ladder.currentPrice} className="font-bold text-stone-100" />
                              <span className="text-stone-600">·</span>
                              <span
                                className={
                                  ladder.inEntryZone ? 'text-emerald-300 font-semibold' : 'text-amber-300'
                                }
                              >
                                {ladder.inEntryZone
                                  ? 'Đang nằm trong Entry Zone'
                                  : `Cách Entry ${ladder.distToEntryPct >= 0 ? '+' : ''}${ladder.distToEntryPct}%`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-stone-400">
                              <span>
                                Tới TP1:{' '}
                                <strong className="text-emerald-400">
                                  {ladder.distToTp1Pct >= 0 ? '+' : ''}
                                  {ladder.distToTp1Pct}%
                                </strong>
                              </span>
                              <span className="text-stone-600">·</span>
                              <span>
                                Đệm SL:{' '}
                                <strong className="text-rose-400">
                                  {ladder.distToSlPct >= 0 ? '+' : ''}
                                  {ladder.distToSlPct}%
                                </strong>
                              </span>
                            </div>
                          </div>

                          <div className="relative h-3 rounded bg-stone-900 border border-stone-800 overflow-visible">
                            {/* SL risk zone segment */}
                            <div
                              className="absolute top-0 bottom-0 left-0 bg-rose-500/20 rounded-l"
                              style={{ width: `${ladder.entryMinPct}%` }}
                            />
                            {/* Entry zone band */}
                            <div
                              className="absolute top-0 bottom-0 bg-amber-500/35 border-x border-amber-400/70"
                              style={{
                                left: `${ladder.entryMinPct}%`,
                                width: `${Math.max(2, ladder.entryMaxPct - ladder.entryMinPct)}%`,
                              }}
                              title="Entry Zone"
                            />
                            {/* TP target ticks */}
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-emerald-400/70"
                              style={{ left: `${ladder.tp1Pct}%` }}
                              title={`TP1: ${formatPrice(sig.takeProfit1)}`}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-emerald-400/85"
                              style={{ left: `${ladder.tp2Pct}%` }}
                              title={`TP2: ${formatPrice(sig.takeProfit2)}`}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-emerald-300"
                              style={{ left: `${ladder.tp3Pct}%` }}
                              title={`TP3: ${formatPrice(sig.takeProfit3)}`}
                            />
                            {/* Live / Checked Price Marker */}
                            <div
                              className="absolute -top-1 -bottom-1 w-1.5 -ml-[3px] rounded-sm bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.75)]"
                              style={{ left: `${ladder.currentPct}%` }}
                              title={`Giá hiện tại: ${formatPrice(ladder.currentPrice)}`}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-stone-500">
                            <span className="text-rose-400/90">SL {formatPrice(sig.stopLoss)}</span>
                            <span className="text-amber-300/90">Entry {formatPrice(ladder.entryMid)}</span>
                            <span className="text-emerald-400/90">
                              TP1 {formatPrice(sig.takeProfit1)} · TP3 {formatPrice(sig.takeProfit3)}
                            </span>
                          </div>
                        </div>

                        {/* Thesis & Contrarian */}
                        <div className="text-xs text-stone-300 space-y-1">
                          <div>
                            <strong className="text-stone-200">Luận điểm chính:</strong> {sig.mainThesis}
                          </div>
                          <div className="text-amber-200/90">
                            <strong>Phản biện:</strong> {sig.contrarianThesis}
                          </div>
                        </div>

                        {/* Expandable 9-Factor Confidence Breakdown & Checklist */}
                        {isExpanded && (
                          <div
                            data-testid={`signal-details-${sig.symbol}`}
                            className="rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 space-y-3 text-xs"
                          >
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold text-stone-200">
                                    Cấu trúc 9 nhân tố Confidence ({sig.confidenceScore}/100)
                                  </span>
                                  <span className="font-mono tabular-nums text-[11px] text-stone-400">
                                    Đồng thuận: {sig.agreeingAgents} · Phản đối: {sig.opposingAgents}
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {factorRows.map((row) => {
                                    const pct = Math.min(100, Math.round((Math.abs(row.value) / Math.max(1, row.maxPoints)) * 100));
                                    return (
                                      <div key={row.key} className="grid grid-cols-[135px_1fr_52px] items-center gap-2 text-[11px]">
                                        <span className="text-stone-400 truncate">{row.labelVi}</span>
                                        <div className="h-1.5 rounded-full bg-stone-900 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${
                                              row.isPenalty ? 'bg-rose-500' : 'bg-amber-500'
                                            }`}
                                            style={{ width: `${row.value === 0 ? 0 : Math.max(6, pct)}%` }}
                                          />
                                        </div>
                                        <span
                                          className={`font-mono tabular-nums text-right ${
                                            row.isPenalty ? 'text-rose-400' : 'text-stone-200'
                                          }`}
                                        >
                                          {row.isPenalty || row.key === 'riskGateAdjustment'
                                            ? `${row.value > 0 ? '+' : ''}${row.value}`
                                            : `${row.value}/${row.maxPoints}`}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              <div className="space-y-2.5">
                                <div className="rounded-md border border-stone-800 bg-[#12100E] px-3 py-2 text-[11px] text-stone-300">
                                  <span className="font-semibold text-amber-300">Ghi chú Risk Gate: </span>
                                  <span>{sig.riskGateNotes || sig.calibrationNotice}</span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                                  <div className="space-y-1">
                                    <div className="font-semibold text-emerald-400">Điều kiện Xác nhận</div>
                                    <ul className="space-y-1 text-stone-300 list-disc pl-4">
                                      {sig.confirmationConditions.length > 0 ? (
                                        sig.confirmationConditions.map((cond, idx) => (
                                          <li key={idx}>{cond}</li>
                                        ))
                                      ) : (
                                        <li className="text-stone-500">Chưa có điều kiện bổ sung</li>
                                      )}
                                    </ul>
                                  </div>
                                  <div className="space-y-1">
                                    <div className="font-semibold text-rose-400">Điều kiện Vô hiệu hóa</div>
                                    <ul className="space-y-1 text-stone-300 list-disc pl-4">
                                      {sig.invalidationConditions.length > 0 ? (
                                        sig.invalidationConditions.map((cond, idx) => (
                                          <li key={idx}>{cond}</li>
                                        ))
                                      ) : (
                                        <li className="text-stone-500">Đóng nến phá vỡ Stop Loss</li>
                                      )}
                                    </ul>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Card Footer & Quick Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-800/60 text-[11px] text-stone-400">
                          <div className="flex flex-wrap items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>{sig.calibrationNotice} · Risk Gate: {sig.riskGateVerdict}</span>
                            <span className="text-stone-600">·</span>
                            <span className="font-mono tabular-nums text-stone-400">
                              {hasCheckedProgress
                                ? `Theo dõi: ${formatDurationVi(trackedDurationMs)} · Cập nhật ${formatFullDateTimeVi(sig.lastCheckedAt)}`
                                : `Tuổi tín hiệu: ${formatDurationVi(trackedDurationMs)}`}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleExpand(sig.signalId)}
                              className="inline-flex items-center gap-1 rounded border border-stone-700 bg-[#0A0908] px-2.5 py-1 font-medium text-stone-200 hover:border-amber-500/60 hover:text-amber-300 whitespace-nowrap"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" />
                                  <span>Thu gọn phân tích</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" />
                                  <span>9 nhân tố & Checklist</span>
                                </>
                              )}
                            </button>

                            {onOpenPriceAlert && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPriceAlert({
                                    symbol: sig.symbol,
                                    condition: 'CROSS_ENTRY_ZONE',
                                    targetPrice: ladder.entryMid,
                                    zoneMin: sig.entryZone.min,
                                    zoneMax: sig.entryZone.max,
                                    suggestedSide: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
                                    note: `Tín hiệu ${sig.direction} (${sig.qualityTier}) ${sig.timeframe.toUpperCase()}`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-medium text-amber-300 hover:bg-amber-400/20 whitespace-nowrap"
                              >
                                <BellPlus className="w-3.5 h-3.5" />
                                <span>Cảnh báo giá</span>
                              </button>
                            )}

                            {onOpenPaperTrade && (sig.direction === 'LONG' || sig.direction === 'SHORT') && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPaperTrade({
                                    symbol: sig.symbol,
                                    side: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
                                    stopLoss: sig.stopLoss,
                                    takeProfit1: sig.takeProfit1,
                                    takeProfit2: sig.takeProfit2,
                                    signalId: sig.signalId,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap"
                              >
                                <Crosshair className="w-3.5 h-3.5" />
                                <span>Vào lệnh Mô phỏng</span>
                              </button>
                            )}

                            {sig.status !== 'Hủy' && !sig.status.startsWith('TP') && sig.status !== 'SL đạt' && (
                              <button
                                type="button"
                                onClick={() => onCancelSignal(sig.signalId)}
                                className="inline-flex items-center gap-1 px-1.5 py-1 text-rose-400 hover:text-rose-300 whitespace-nowrap"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Hủy theo dõi</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
