import React, { useEffect, useState } from 'react';
import { Globe2, Landmark, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MacroAssetQuote, MacroContextSummary } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd } from '../utils/format';

interface MacroInstitutionalPanelProps {
  initialMacro?: MacroContextSummary | null;
  onMacroUpdated?: (macro: MacroContextSummary) => void;
}

interface EtfChartRow {
  symbol: string;
  dollarVolumeB: number;
  change1dPct: number;
  price: number;
  shareVolume: number;
  nameVi: string;
}

function formatCompactShares(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${(val / 1e6).toFixed(1)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return String(Math.round(val));
}

const EtfTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload?: EtfChartRow }>;
}> = ({ active, payload }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl">
      <div className="font-semibold text-stone-100">
        {row.symbol} · {td(row.nameVi)}
      </div>
      <div className="mt-1 font-mono tabular-nums text-amber-300">
        {t('Giá thứ cấp:', 'Secondary Price:')} ${row.price.toFixed(2)} ({row.change1dPct >= 0 ? '+' : ''}
        {row.change1dPct.toFixed(2)}% 1D)
      </div>
      <div className="font-mono tabular-nums text-stone-300">
        {t('GTGD thứ cấp:', 'Secondary Dollar Vol:')} ${row.dollarVolumeB.toFixed(2)}B · {formatCompactShares(row.shareVolume)} {t('cp', 'sh')}
      </div>
    </div>
  );
};

function renderDelta(val: number | null): React.ReactNode {
  if (val === null || !Number.isFinite(val)) {
    return <span className="text-stone-500">—</span>;
  }
  const pos = val >= 0;
  return (
    <span className={`font-mono tabular-nums ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
      {pos ? '+' : ''}
      {val.toFixed(2)}%
    </span>
  );
}

function renderYieldDelta(quote: MacroAssetQuote | null): React.ReactNode {
  if (!quote?.available) return <span className="text-stone-500">N/A</span>;
  if (quote.change1dBps !== null && quote.change1dBps !== undefined && Number.isFinite(quote.change1dBps)) {
    const pos = quote.change1dBps >= 0;
    return (
      <span className={`font-mono tabular-nums ${pos ? 'text-rose-400' : 'text-emerald-400'}`}>
        {pos ? '+' : ''}
        {quote.change1dBps.toFixed(1)} bps
      </span>
    );
  }
  return renderDelta(quote.change1dPct);
}

export const MacroInstitutionalPanel: React.FC<MacroInstitutionalPanelProps> = ({
  initialMacro = null,
  onMacroUpdated,
}) => {
  const { t, td } = useLocale();
  const [macro, setMacro] = useState<MacroContextSummary | null>(initialMacro);
  const [loading, setLoading] = useState(!initialMacro);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (initialMacro) {
      setMacro(initialMacro);
      setLoading(false);
    }
  }, [initialMacro]);

  const loadMacro = async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else if (!macro) setLoading(true);
    try {
      const data = await fetchJsonSafe<MacroContextSummary>(
        `/api/market/macro${forceRefresh ? '?refresh=1' : ''}`,
        undefined,
        t('Không thể tải dữ liệu Vĩ mô & ETF', 'Unable to load Macro & ETF feeds')
      );
      setMacro(data);
      onMacroUpdated?.(data);
    } catch {
      // Preserve last verified macro snapshot without surfacing raw error text
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!initialMacro) {
      void loadMacro(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const regimeColor =
    macro?.macroRegime === 'HỖ TRỢ TĂNG TRƯỞNG (RISK-ON)'
      ? 'text-emerald-400'
      : macro?.macroRegime === 'THẮT CHẶT THANH KHOẢN (RISK-OFF)'
      ? 'text-rose-400'
      : 'text-amber-300';

  const coreCards: Array<{
    key: string;
    label: string;
    quote: MacroAssetQuote | null;
    unitSuffix?: string;
    subText: string;
    customDelta?: React.ReactNode;
  }> = [
    {
      key: 'dxy',
      label: t('Chỉ số USD (DXY)', 'USD Index (DXY)'),
      quote: macro?.dxy ?? null,
      subText:
        macro?.dxy?.change5dPct !== null && macro?.dxy?.change5dPct !== undefined
          ? `5D ${macro.dxy.change5dPct >= 0 ? '+' : ''}${macro.dxy.change5dPct.toFixed(2)}% · ${t('Nghịch pha Crypto', 'Inverse to Crypto')}`
          : t('Đo sức mạnh đồng bạc xanh', 'Measures US Dollar strength'),
    },
    {
      key: 'us10y',
      label: t('Lợi suất Mỹ 10Y', 'US 10Y Yield'),
      quote: macro?.us10y ?? null,
      unitSuffix: '%',
      customDelta: renderYieldDelta(macro?.us10y ?? null),
      subText:
        macro?.treasuryAvgBillRatePct !== null && macro?.treasuryAvgBillRatePct !== undefined
          ? `${t('T-Bills TB', 'Avg T-Bills')} ${macro.treasuryAvgBillRatePct.toFixed(2)}% (US Treasury)`
          : t('Chi phí vốn phi rủi ro toàn cầu', 'Global risk-free rate benchmark'),
    },
    {
      key: 'sp500',
      label: 'S&P 500 (SPX)',
      quote: macro?.sp500 ?? null,
      subText:
        macro?.sp500?.change5dPct !== null && macro?.sp500?.change5dPct !== undefined
          ? `5D ${macro.sp500.change5dPct >= 0 ? '+' : ''}${macro.sp500.change5dPct.toFixed(2)}% · ${t('Khẩu vị rủi ro', 'Risk Appetite')}`
          : t('Tham chiếu chứng khoán Mỹ', 'US Equities Risk Benchmark'),
    },
  ];

  const etfRows: EtfChartRow[] = (macro?.etfProxies ?? [])
    .filter((e) => e.available && e.price !== null)
    .map((e) => ({
      symbol: e.symbol,
      nameVi: e.nameVi,
      price: e.price ?? 0,
      change1dPct: e.change1dPct ?? 0,
      shareVolume: e.volume ?? 0,
      dollarVolumeB: Number((((e.dollarVolumeUsd ?? 0) / 1e9)).toFixed(3)),
    }));

  const totalShareVol =
    macro?.etfTotalShareVolume ??
    (macro?.etfProxies ?? []).reduce((sum, e) => sum + (e.available && e.volume ? e.volume : 0), 0);

  const primaryInflowStatus = macro?.etfNetInflows?.status ?? macro?.etfNetInflowOutflow?.status ?? 'UNAVAILABLE';
  const primaryOutflowStatus = macro?.etfNetOutflows?.status ?? 'UNAVAILABLE';
  const primaryAumStatus = macro?.etfAssetsUnderManagement?.status ?? 'UNAVAILABLE';
  const etfHasQuotes = Boolean(macro && macro.etfProxies.some((e) => e.available));

  return (
    <section
      data-testid="macro-institutional-panel"
      aria-label={t('Vĩ mô và Thanh khoản Thứ cấp ETF', 'Macro & Secondary ETF Activity')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden"
    >
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Landmark className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-bold text-stone-100">
              {t('Vĩ mô Toàn cầu & Thanh khoản Thứ cấp Spot ETF', 'Global Macro & Secondary Spot ETF Activity')}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {t(
              'Đồng bộ trực tiếp vào Agent Vĩ mô (AG-10), Bộ lọc Risk Gate & Chỉ số Hội tụ 6 Trụ cột NEXUS',
              'Synced directly to Macro Agent (AG-10), Risk Gate & 6-Pillar NEXUS Confluence Engine'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 w-full sm:w-auto min-w-0">
          {macro && (
            <div className="text-left sm:text-right font-mono tabular-nums text-xs min-w-0">
              <div className={`font-bold break-words ${regimeColor}`}>
                {td(macro.macroRegime)} · {macro.macroScore}/100
              </div>
              <div className="text-[11px] text-stone-400">
                {macro.sourcesAvailableCount} {t('nguồn vĩ mô xác thực', 'verified macro feeds')}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadMacro(true)}
            disabled={refreshing}
            data-testid="refresh-macro-btn"
            className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t('Cập nhật Vĩ mô', 'Refresh Macro')}</span>
          </button>
        </div>
      </div>

      {loading && !macro ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-24 rounded-lg border border-stone-800 bg-[#0A0908] p-3 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <>
          {/* 4-column Telemetry Grid: DXY, US10Y, S&P500, Secondary Spot ETF Basket */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {coreCards.map((c) => (
              <div
                key={c.key}
                className="rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-stone-400">
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="truncate">{c.label}</span>
                    {c.quote?.freshnessStatus === 'STALE' && (
                      <span className="text-[10px] font-mono text-amber-400 shrink-0">STALE</span>
                    )}
                  </span>
                  {c.customDelta !== undefined
                    ? c.customDelta
                    : c.quote?.available
                    ? renderDelta(c.quote.change1dPct)
                    : <span className="text-stone-500">N/A</span>}
                </div>
                <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-stone-100">
                  {c.quote?.available && c.quote.price !== null
                    ? `${c.quote.price.toLocaleString('en-US')}${c.unitSuffix ?? ''}`
                    : t('Chưa nối', 'Offline')}
                </div>
                <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
                  {c.subText}
                </div>
              </div>
            ))}

            {/* Secondary Spot ETF Basket Summary Card (explicitly distinguishes secondary trading vs unavailable primary inflow) */}
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 text-xs text-stone-400">
                <span className="truncate">
                  {t('Rổ ETF Thứ cấp', 'Secondary ETF Basket')}
                </span>
                {etfHasQuotes && macro ? (
                  renderDelta(macro.etfWeightedChange1dPct)
                ) : (
                  <span className="text-stone-500">N/A</span>
                )}
              </div>
              <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-amber-300">
                {macro && macro.etfTotalDollarVolumeUsd > 0
                  ? formatCompactUsd(macro.etfTotalDollarVolumeUsd)
                  : 'N/A'}
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400 truncate">
                {totalShareVol > 0
                  ? `${formatCompactShares(totalShareVol)} ${t('cp', 'sh')} · ${macro?.etfFlowVerdictVi ? td(macro.etfFlowVerdictVi) : ''}`
                  : macro?.etfFlowVerdictVi
                  ? td(macro.etfFlowVerdictVi)
                  : t('Chưa kết nối ETF', 'ETF feed offline')}
              </div>
            </div>
          </div>

          {/* 5-Metric Spot ETF Integrity Separation Grid */}
          <div
            data-testid="etf-primary-flow-status"
            className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-stone-200">
                {t('Tách bạch 5 Chỉ số Spot ETF (Thứ cấp vs Sơ cấp Issuer):', '5-Metric Spot ETF Separation (Secondary Market vs Primary Issuer):')}
              </span>
              <span className="text-[11px] text-stone-400">
                {t(
                  'Dữ liệu sàn chứng khoán thứ cấp KHÔNG được gán nhãn sai thành Net Inflow/Outflow hay AUM.',
                  'Secondary exchange price & volume are strictly separated from unverified Primary Inflows, Outflows, and AUM.'
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              <div className="rounded-md border border-stone-800/80 bg-[#12100E] px-2.5 py-2 min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-stone-400 truncate">
                  {t('1. Hiệu suất Giá ETF (1D)', '1. ETF Price Perf (1D)')}
                </div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums">
                  {etfHasQuotes && macro ? renderDelta(macro.etfWeightedChange1dPct) : <span className="text-stone-500">UNAVAILABLE</span>}
                </div>
              </div>

              <div className="rounded-md border border-stone-800/80 bg-[#12100E] px-2.5 py-2 min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-stone-400 truncate">
                  {t('2. GTGD Thứ cấp ETF', '2. ETF Dollar Volume')}
                </div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-amber-300">
                  {macro && macro.etfTotalDollarVolumeUsd > 0
                    ? formatCompactUsd(macro.etfTotalDollarVolumeUsd)
                    : 'UNAVAILABLE'}
                </div>
              </div>

              <div className="rounded-md border border-stone-800/80 bg-[#12100E] px-2.5 py-2 min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-stone-400 truncate">
                  {t('3. ETF Net Inflows', '3. ETF Net Inflows')}
                </div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-amber-400">
                  {macro?.etfNetInflows?.netInflowUsd != null
                    ? formatCompactUsd(macro.etfNetInflows.netInflowUsd)
                    : primaryInflowStatus}
                </div>
              </div>

              <div className="rounded-md border border-stone-800/80 bg-[#12100E] px-2.5 py-2 min-w-0">
                <div className="text-[10px] uppercase tracking-wide text-stone-400 truncate">
                  {t('4. ETF Net Outflows', '4. ETF Net Outflows')}
                </div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-amber-400">
                  {macro?.etfNetOutflows?.netOutflowUsd != null
                    ? formatCompactUsd(macro.etfNetOutflows.netOutflowUsd)
                    : primaryOutflowStatus}
                </div>
              </div>

              <div className="rounded-md border border-stone-800/80 bg-[#12100E] px-2.5 py-2 min-w-0 col-span-2 sm:col-span-1">
                <div className="text-[10px] uppercase tracking-wide text-stone-400 truncate">
                  {t('5. Tài sản Quản lý (AUM)', '5. ETF AUM (Holdings)')}
                </div>
                <div className="mt-1 font-mono text-xs font-bold tabular-nums text-amber-400">
                  {macro?.etfAssetsUnderManagement?.aumUsd != null
                    ? formatCompactUsd(macro.etfAssetsUnderManagement.aumUsd)
                    : primaryAumStatus}
                </div>
              </div>
            </div>
          </div>

          {/* Lower Split: Secondary ETF Dollar Volume Bar Chart + Macro Liquidity Interpretation */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-6 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5">
              <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                <span className="font-semibold text-stone-200">
                  {t('Thanh khoản Thứ cấp Phiên Spot ETF ($ Tỷ)', 'Spot ETF Secondary Session Liquidity ($B)')}
                </span>
                <span className="font-mono text-[11px] text-stone-400">IBIT · FBTC · ETHA</span>
              </div>

              {etfRows.length > 0 ? (
                <div className="h-[132px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={etfRows} layout="vertical" margin={{ top: 4, right: 20, left: 4, bottom: 0 }}>
                      <CartesianGrid stroke="#26211B" strokeDasharray="3 3" horizontal={false} />
                      <XAxis
                        type="number"
                        tick={{ fill: '#A8A29E', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => `$${v.toFixed(1)}B`}
                      />
                      <YAxis
                        type="category"
                        dataKey="symbol"
                        width={48}
                        tick={{ fill: '#E7E5E4', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip content={<EtfTooltip />} cursor={{ fill: 'rgba(245,158,11,0.08)' }} />
                      <Bar dataKey="dollarVolumeB" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                        {etfRows.map((entry) => (
                          <Cell
                            key={entry.symbol}
                            fill={entry.change1dPct >= 0 ? '#10B981' : '#F43F5E'}
                            fillOpacity={0.85}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[132px] flex items-center justify-center text-xs text-stone-400">
                  {t('Không có dữ liệu phiên Spot ETF trực tiếp.', 'No live Spot ETF session data available.')}
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between gap-2.5 text-xs">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-stone-200">
                    <Globe2 className="w-4 h-4 text-amber-400" />
                    <span>{t('Nhận định Vĩ mô AG-10 · Đồng bộ Risk Gate', 'AG-10 Macro Verdict · Risk Gate Sync')}</span>
                  </span>
                  {macro && (
                    <span className={`inline-flex items-center gap-1 font-mono font-bold ${
                      macro.agentStance === 'LONG'
                        ? 'text-emerald-400'
                        : macro.agentStance === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}>
                      {macro.agentStance === 'LONG' ? (
                        <TrendingUp className="w-3.5 h-3.5" />
                      ) : macro.agentStance === 'SHORT' ? (
                        <TrendingDown className="w-3.5 h-3.5" />
                      ) : null}
                      {macro.agentStance} ({macro.agentConfidence}%)
                    </span>
                  )}
                </div>
                <p className="text-stone-300 leading-relaxed">
                  {macro?.liquidityHeadwindVi
                    ? td(macro.liquidityHeadwindVi)
                    : t('Đang tổng hợp dữ liệu DXY, lợi suất US10Y và rổ Spot ETF.', 'Synthesizing DXY, US 10Y yields, and Spot ETF basket.')}
                </p>
              </div>

              {etfRows.length > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-800/80 font-mono tabular-nums text-[11px]">
                  {etfRows.map((e) => (
                    <div key={e.symbol} className="flex items-center justify-between gap-1">
                      <span className="text-stone-400">{e.symbol}</span>
                      <span className={e.change1dPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        ${e.price.toFixed(2)} ({e.change1dPct >= 0 ? '+' : ''}
                        {e.change1dPct.toFixed(1)}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
};
