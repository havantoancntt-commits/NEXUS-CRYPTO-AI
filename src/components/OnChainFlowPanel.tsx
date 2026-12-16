import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowDownUp,
  Coins,
  Cpu,
  ExternalLink,
  Fish,
  RefreshCw,
  Waves,
} from 'lucide-react';
import { buildFallbackOnChainSummary } from '../engine/onChainFlow';
import {
  ExchangeTakerFlowPoint,
  GlobalMarketOverview,
  MarketTicker,
  OnChainFlowRegime,
  OnChainFlowSummary,
  OnChainWhalePattern,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd } from '../utils/format';

interface OnChainFlowPanelProps {
  btcTicker: MarketTicker | null;
  global: GlobalMarketOverview | null;
}

type FlowChartMode = 'NET_FLOW' | 'BUY_SELL';

function getFlowRegimeClass(regime: OnChainFlowRegime): string {
  if (regime === 'TÍCH LŨY RÒNG') return 'text-emerald-400';
  if (regime === 'ÁP LỰC BÁN / NẠP SÀN') return 'text-rose-400';
  return 'text-amber-300';
}

function getWhalePatternClass(pattern: OnChainWhalePattern): string {
  if (pattern === 'GOM VÍ LẠNH (CONSOLIDATION)') return 'text-emerald-400';
  if (pattern === 'PHÂN PHỐI / RÚT HÀNG LOẠT') return 'text-amber-300';
  return 'text-amber-300';
}

function formatSignedCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '$0';
  const sign = val > 0 ? '+' : '-';
  return `${sign}${formatCompactUsd(Math.abs(val))}`;
}

interface FlowTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ExchangeTakerFlowPoint }>;
}

const OnChainFlowTooltip: React.FC<FlowTooltipProps> = ({ active, payload }) => {
  const { t } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl">
      <div className="font-mono font-bold text-stone-100 border-b border-stone-800 pb-1 mb-1.5">
        {t('Khung giờ', 'Session Window')} {pt.timeLabel}
      </div>
      <div className="space-y-1 font-mono tabular-nums text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Mua chủ động:', 'Taker Buy:')}</span>
          <span className="text-emerald-400">{formatCompactUsd(pt.buyUsd)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Bán chủ động:', 'Taker Sell:')}</span>
          <span className="text-rose-400">{formatCompactUsd(pt.sellUsd)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Dòng tiền ròng:', 'Net Flow:')}</span>
          <span className={pt.netFlowUsd >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
            {formatSignedCompactUsd(pt.netFlowUsd)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-stone-400 font-sans">{t('Tỷ lệ Mua/Bán:', 'Buy/Sell Ratio:')}</span>
          <span className="text-amber-300">{pt.buySellRatio.toFixed(2)}x</span>
        </div>
      </div>
    </div>
  );
};

export const OnChainFlowPanel: React.FC<OnChainFlowPanelProps> = ({
  btcTicker,
  global,
}) => {
  const { t, td, fmtRelTime } = useLocale();
  const fallbackSummary = useMemo(
    () => buildFallbackOnChainSummary(btcTicker, global),
    [btcTicker, global]
  );

  const [serverSummary, setServerSummary] = useState<OnChainFlowSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<FlowChartMode>('NET_FLOW');

  const loadOnChainFlow = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJsonSafe<OnChainFlowSummary>(
        `/api/market/onchain-flow${forceRefresh ? '?refresh=1' : ''}`,
        undefined,
        t('Không thể tải dữ liệu dòng tiền On-chain', 'Unable to load on-chain flow data')
      );
      setServerSummary(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi đồng bộ dữ liệu On-chain', 'On-chain data sync error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadOnChainFlow(false);
  }, [loadOnChainFlow]);

  const active = serverSummary ?? fallbackSummary;

  const chartData = useMemo(
    () =>
      active.hourlyFlowSeries.map((pt) => ({
        ...pt,
        netFlowM: Number((pt.netFlowUsd / 1e6).toFixed(2)),
        buyM: Number((pt.buyUsd / 1e6).toFixed(2)),
        sellM: Number((pt.sellUsd / 1e6).toFixed(2)),
      })),
    [active.hourlyFlowSeries]
  );

  return (
    <section
      data-testid="onchain-flow-panel"
      aria-label={t('Chỉ số On-chain, Tỷ lệ Nạp/Rút Sàn và Whale Transfers', 'On-chain Flow, Exchange Inflow/Outflow Ratio & Whale Transfers')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-stone-800/80 pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Waves className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('Chỉ số On-chain, Dòng tiền Sàn & Whale Transfers', 'On-chain Metrics, Exchange Flow & Whale Transfers')}
            </h3>
            <span
              className={`text-xs font-mono font-bold ${
                active.dataAvailable === false ? 'text-stone-400' : getFlowRegimeClass(active.flowRegime)
              }`}
            >
              · {active.dataAvailable === false ? t('Chưa kết nối', 'Disconnected') : td(active.flowRegime)}
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {t(
              'Theo dõi tỷ lệ dòng tiền mua/rút so với nạp/bán, biến động cung Stablecoin & giao dịch BTC khối lớn trên chuỗi',
              'Tracks buy/outflow vs sell/inflow ratios, stablecoin supply deltas & large on-chain BTC whale transfers'
            )}{' '}
            · <span className="text-stone-300">{active.source}</span> · {t('Cập nhật', 'Updated')}{' '}
            {fmtRelTime(active.generatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label={t('Chọn biểu đồ dòng tiền sàn', 'Select exchange flow chart mode')}
            className="inline-flex rounded-lg border border-stone-800 bg-[#0A0908] p-0.5 whitespace-nowrap"
          >
            <button
              type="button"
              onClick={() => setChartMode('NET_FLOW')}
              data-testid="onchain-mode-net"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                chartMode === 'NET_FLOW'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Dòng tiền Ròng 24h', '24h Net Flow')}
            </button>
            <button
              type="button"
              onClick={() => setChartMode('BUY_SELL')}
              data-testid="onchain-mode-buysell"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                chartMode === 'BUY_SELL'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {t('Mua vs Bán ($M)', 'Buy vs Sell ($M)')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadOnChainFlow(true)}
            disabled={loading}
            aria-label={t('Làm mới chỉ số On-chain', 'Refresh on-chain metrics')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
            <span>{t('Làm mới', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {error} — {t('Đang hiển thị số liệu dự phòng từ kết nối mạng cơ sở.', 'Displaying fallback metrics from baseline feed.')}
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Ratio Buy/Outflow vs Sell/Inflow */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-[11px] text-stone-400">
              <span>{t('Tỷ lệ Mua/Rút vs Bán/Nạp', 'Outflow/Buy vs Inflow/Sell')}</span>
              <ArrowDownUp className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
              {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0)
                ? `${active.exchangeFlowRatio.toFixed(2)}x`
                : '—'}
            </div>
          </div>
          <div className="mt-2">
            <div className="h-1.5 w-full rounded-full bg-stone-800 overflow-hidden">
              {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0) && (
                <div className="h-full w-full bg-rose-500/60">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${Math.max(5, Math.min(95, active.outflowDemandPct))}%` }}
                  />
                </div>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] font-mono tabular-nums">
              <span className="text-emerald-400">
                {t('Rút/Mua', 'Out/Buy')}{' '}
                {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0)
                  ? `${active.outflowDemandPct}%`
                  : '—'}
              </span>
              <span className="text-rose-400">
                {t('Nạp/Bán', 'In/Sell')}{' '}
                {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0)
                  ? `${active.inflowSupplyPct}%`
                  : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* 24h Net Flow */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Dòng tiền Ròng Sàn 24h', '24h Net Exchange Flow')}</span>
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div
            className={`mt-1 text-base sm:text-lg font-bold font-mono tabular-nums ${
              active.dataAvailable === false
                ? 'text-stone-400'
                : active.netExchangeFlow24hUsd >= 0
                ? 'text-emerald-300'
                : 'text-rose-300'
            }`}
          >
            {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0)
              ? formatSignedCompactUsd(active.netExchangeFlow24hUsd)
              : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
            {active.dataAvailable !== false && (active.buyFlow24hUsd > 0 || active.sellFlow24hUsd > 0)
              ? `${t('Mua', 'Buy')} ${formatCompactUsd(active.buyFlow24hUsd)} · ${t('Bán', 'Sell')} ${formatCompactUsd(active.sellFlow24hUsd)}`
              : t('Chưa có dữ liệu taker flow', 'Taker flow feed unavailable')}
          </div>
        </div>

        {/* Stablecoin Dry Powder */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Tổng Cung Stablecoin', 'Total Stablecoin Supply')}</span>
            <Coins className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-stone-100">
            {active.stablecoinTotalUsd > 0 ? formatCompactUsd(active.stablecoinTotalUsd) : '—'}
          </div>
          <div
            className={`mt-1 text-[11px] font-mono tabular-nums truncate ${
              active.stablecoinNet24hUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            24h: {formatSignedCompactUsd(active.stablecoinNet24hUsd)} · 7d: {formatSignedCompactUsd(active.stablecoinNet7dUsd)}
          </div>
        </div>

        {/* Whale Transfers Volume */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Khối lượng Whale Transfers', 'Whale Transfer Volume')}</span>
            <Fish className="w-3.5 h-3.5 text-orange-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-orange-300">
            {active.whaleTotalBtc > 0 ? `${active.whaleTotalBtc.toFixed(2)} BTC` : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
            {active.whaleTransfers.length > 0
              ? `~${formatCompactUsd(active.whaleTotalUsd)} (${active.whaleTransfers.length} ${t('lệnh lớn', 'whale txs')})`
              : t('Đang quét giao dịch khối mới', 'Scanning latest block transfers')}
          </div>
        </div>
      </div>

      {/* Main Content: Flow Chart + Stablecoin/Mempool vs Whale Ledger */}
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: 24h Hourly Flow Chart + Stablecoin Breakdown + Network Pulse */}
        <div className="lg:col-span-7 space-y-3">
          <div className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
              <span>
                {chartMode === 'NET_FLOW'
                  ? t('Dòng tiền Ròng theo giờ (BTC + ETH Taker Flow, đơn vị $M)', 'Hourly Net Flow (BTC + ETH Taker Flow, $M)')
                  : t('So sánh Lực Mua chủ động vs Bán chủ động 24H ($M)', '24H Active Buy vs Sell Volume ($M)')}
              </span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                  <span>{t('Mua / Tích lũy', 'Buy / Accumulate')}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                  <span>{t('Bán / Áp lực nạp', 'Sell / Inflow Pressure')}</span>
                </span>
              </div>
            </div>

            {chartData.length === 0 ? (
              <div className="h-[220px] flex items-center justify-center text-xs text-stone-400">
                {t('Đang đồng bộ chuỗi dòng tiền 24 giờ...', 'Syncing 24h hourly flow series...')}
              </div>
            ) : (
              <div className="h-[220px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    margin={{ top: 8, right: 14, left: -2, bottom: 2 }}
                  >
                    <CartesianGrid stroke="#26211B" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="timeLabel"
                      stroke="#64748B"
                      minTickGap={22}
                      tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'monospace' }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={false}
                    />
                    <YAxis
                      stroke="#64748B"
                      width={56}
                      tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'monospace' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        v < 0 ? `-$${Math.abs(v).toFixed(0)}M` : `$${v.toFixed(0)}M`
                      }
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(56, 189, 248, 0.08)' }}
                      content={<OnChainFlowTooltip />}
                    />
                    <ReferenceLine y={0} stroke="#475569" />
                    {chartMode === 'NET_FLOW' ? (
                      <Bar
                        dataKey="netFlowM"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={22}
                        isAnimationActive={false}
                      >
                        {chartData.map((pt) => (
                          <Cell
                            key={pt.timestamp}
                            fill={pt.netFlowM >= 0 ? '#10B981' : '#F43F5E'}
                            fillOpacity={0.88}
                          />
                        ))}
                      </Bar>
                    ) : (
                      <>
                        <Bar
                          dataKey="buyM"
                          fill="#10B981"
                          fillOpacity={0.85}
                          radius={[3, 3, 0, 0]}
                          maxBarSize={14}
                          isAnimationActive={false}
                        />
                        <Bar
                          dataKey="sellM"
                          fill="#F43F5E"
                          fillOpacity={0.85}
                          radius={[3, 3, 0, 0]}
                          maxBarSize={14}
                          isAnimationActive={false}
                        />
                      </>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Stablecoin Supply Breakdown & Bitcoin Network Pulse */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200 mb-2">
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Dòng chảy Stablecoin (DefiLlama)', 'Stablecoin Flow (DefiLlama)')}</span>
              </div>
              {active.stablecoins.length === 0 ? (
                <div className="text-[11px] text-stone-400">{t('Đang tải dữ liệu cung stablecoin...', 'Loading stablecoin supply...')}</div>
              ) : (
                <div className="space-y-1.5">
                  {active.stablecoins.slice(0, 4).map((st) => (
                    <div
                      key={st.symbol}
                      className="flex items-center justify-between text-[11px] font-mono tabular-nums"
                    >
                      <span className="text-stone-200 font-semibold">{st.symbol}</span>
                      <div className="flex items-center gap-2.5">
                        <span className="text-stone-400">{formatCompactUsd(st.circulatingUsd)}</span>
                        <span
                          className={
                            st.change24hUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          {formatSignedCompactUsd(st.change24hUsd)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200 mb-2">
                <Cpu className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Sức khỏe Mạng Bitcoin (Mempool)', 'Bitcoin Network Health (Mempool)')}</span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-stone-400 font-sans">{t('Block mới nhất:', 'Latest Block:')}</span>
                  <div className="text-stone-100 font-semibold">
                    {active.networkPulse.latestBlockHeight
                      ? `#${active.networkPulse.latestBlockHeight.toLocaleString('en-US')}`
                      : '—'}
                  </div>
                </div>
                <div>
                  <span className="text-stone-400 font-sans">{t('Phí ưu tiên:', 'Priority Fee:')}</span>
                  <div className="text-amber-300 font-semibold">
                    {active.networkPulse.fastestFeeSat !== null
                      ? `${active.networkPulse.fastestFeeSat} sat/vB`
                      : '—'}
                  </div>
                </div>
                <div>
                  <span className="text-stone-400 font-sans">{t('Hàng đợi Mempool:', 'Mempool Queue:')}</span>
                  <div className="text-stone-200">
                    {active.networkPulse.mempoolTxCount
                      ? `${active.networkPulse.mempoolTxCount.toLocaleString('en-US')} tx`
                      : '—'}
                  </div>
                </div>
                <div>
                  <span className="text-stone-400 font-sans">Hashrate / Pool:</span>
                  <div className="text-stone-200 truncate">
                    {active.networkPulse.hashrateEh
                      ? `${active.networkPulse.hashrateEh} EH/s`
                      : active.networkPulse.latestBlockPool || '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Decision Callout */}
          <div className="rounded-lg border border-amber-500/25 bg-[#0A0908] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-300 mb-1">
              <span>{t('Tổng hợp Tín hiệu Giao dịch theo Dòng tiền', 'Flow-Based Trading Synthesis')}</span>
              <span className={getFlowRegimeClass(active.flowRegime)}>{td(active.flowRegime)}</span>
            </div>
            <p className="text-xs text-stone-200 leading-relaxed">{td(active.tradingDecisionVi)}</p>
            <p className="mt-1.5 text-[11px] text-stone-400">{td(active.provenanceNote)}</p>
          </div>
        </div>

        {/* Right: Live BTC On-Chain Whale Transfers */}
        <div className="lg:col-span-5 rounded-lg border border-stone-800/90 bg-[#0A0908] p-3 sm:p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-2.5 mb-2.5">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-100">
                <Fish className="w-4 h-4 text-amber-400" />
                <span>{t('Giao dịch Cá voi BTC Thực tế (Whale Transfers)', 'Live BTC Whale Transfers')}</span>
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">
                {t('Lọc giao dịch giá trị lớn trực tiếp từ Block & Mempool Bitcoin', 'Filtered high-value transfers directly from Bitcoin Block & Mempool')}
              </div>
            </div>
            <span className="text-[11px] font-mono text-amber-300 shrink-0">
              {active.whaleTransfers.length} {t('lệnh', 'txs')}
            </span>
          </div>

          {active.whaleTransfers.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-xs text-stone-400 text-center">
              {t('Đang quét các giao dịch giá trị lớn trên mạng lưới Bitcoin...', 'Scanning Bitcoin network for high-value whale transfers...')}
            </div>
          ) : (
            <div className="space-y-2 max-h-[485px] overflow-y-auto pr-0.5">
              {active.whaleTransfers.map((tx) => (
                <a
                  key={tx.txid}
                  href={tx.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="whale-transfer-item"
                  className="block rounded-lg border border-stone-800 bg-[#12100E] p-2.5 hover:border-amber-500/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 font-mono tabular-nums">
                      <span className="text-sm font-bold text-stone-50">
                        {tx.btcAmount.toFixed(2)} BTC
                      </span>
                      <span className="text-xs text-amber-300">
                        {formatCompactUsd(tx.usdValue)}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-stone-400">
                      <span>{tx.blockHeight ? `#${tx.blockHeight}` : 'Mempool'}</span>
                      <ExternalLink className="w-3 h-3 text-stone-500" />
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className={`font-medium ${getWhalePatternClass(tx.pattern)}`}>
                      {td(tx.pattern)}
                    </span>
                    <span className="font-mono text-stone-400">
                      {tx.vinCount} in → {tx.voutCount} out
                    </span>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-mono text-stone-500">
                    <span>TX: {tx.shortHash}</span>
                    <span>
                      {t('Phí', 'Fee')} {tx.feeSats.toLocaleString('en-US')} sat · {fmtRelTime(tx.timestamp)}
                    </span>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
