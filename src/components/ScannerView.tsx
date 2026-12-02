import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Bell,
  LayoutGrid,
  Radar,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  filterScannerRowsByQualityMode,
  partitionScannerRowsByQuality,
  ScannerQualityFilterMode,
} from '../engine/junkFilter';
import { ScannerRow } from '../engine/types';
import { formatCompactUsd, formatPct } from '../utils/format';
import { MarketHeatmapView } from './MarketHeatmapView';
import { PriceFlashValue } from './PriceFlashValue';
import { PriceAlertDraft } from './PriceAlertsManagerView';
import { ScannerLiquidityScatterPanel } from './ScannerLiquidityScatterPanel';
import {
  compareScannerVolatilityDesc,
  resolveScannerRowVolatility,
} from '../engine/scannerVolatility';

interface ScannerViewProps {
  rows: ScannerRow[];
  priceMap?: Record<string, number>;
  tickersCount: number;
  requestedSubTab?: 'table' | 'heatmap';
  onSubTabChange?: (tab: 'table' | 'heatmap') => void;
  onOpenCoin: (symbol: string) => void;
  onOpenPriceAlert?: (draft: PriceAlertDraft) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
}

type FilterMode = 'ALL' | 'LONG' | 'SHORT' | 'BREAKOUT' | 'HIGH_VOL' | 'HIGH_LIQ' | 'HIGH_RISK';
type SortField = 'volume' | 'change' | 'breakout' | 'confidence' | 'volatility' | 'quality';

export const ScannerView: React.FC<ScannerViewProps> = ({
  rows,
  priceMap = {},
  tickersCount,
  requestedSubTab,
  onSubTabChange,
  onOpenCoin,
  onOpenPriceAlert,
  onRefresh,
  isRefreshing,
}) => {
  const [subTab, setSubTab] = useState<'table' | 'heatmap'>(requestedSubTab || 'table');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [qualityMode, setQualityMode] = useState<ScannerQualityFilterMode>('HIDE_JUNK');
  const [sortBy, setSortBy] = useState<SortField>('volume');

  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab);
    }
  }, [requestedSubTab]);

  const handleSelectSubTab = (tab: 'table' | 'heatmap') => {
    setSubTab(tab);
    onSubTabChange?.(tab);
  };

  const qualityPartition = useMemo(() => partitionScannerRowsByQuality(rows), [rows]);

  const qualityFilteredRows = useMemo(
    () => filterScannerRowsByQualityMode(rows, qualityMode),
    [rows, qualityMode]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return qualityFilteredRows
      .filter((r) => {
        if (q && !r.ticker.symbol.includes(q) && !r.ticker.baseAsset.includes(q)) return false;
        if (filter === 'LONG') return r.preliminaryBias === 'LONG';
        if (filter === 'SHORT') return r.preliminaryBias === 'SHORT';
        if (filter === 'BREAKOUT') return r.breakoutScore >= 68;
        if (filter === 'HIGH_VOL') return r.volatilityPct >= 6;
        if (filter === 'HIGH_LIQ') return r.liquidityScore >= 75;
        if (filter === 'HIGH_RISK') return r.riskFlag === 'CAO';
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'volume') return b.ticker.volume24hQuote - a.ticker.volume24hQuote;
        if (sortBy === 'change') return Math.abs(b.ticker.priceChange24hPct) - Math.abs(a.ticker.priceChange24hPct);
        if (sortBy === 'breakout') return b.breakoutScore - a.breakoutScore;
        if (sortBy === 'confidence') return b.confidenceEstimate - a.confidenceEstimate;
        if (sortBy === 'quality') return (b.coinQuality?.score ?? 80) - (a.coinQuality?.score ?? 80);
        return compareScannerVolatilityDesc(a, b);
      });
  }, [qualityFilteredRows, search, filter, sortBy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-100">Market Scanner & Bản đồ nhiệt Top 50</h2>
          <p className="text-xs text-stone-400">
            Theo dõi {tickersCount} cặp thanh khoản đa sàn · Đã sàng lọc{' '}
            <span className="font-mono tabular-nums text-emerald-400">{qualityPartition.safeRows.length}</span> cặp đạt tiêu chuẩn &amp; loại{' '}
            <span className="font-mono tabular-nums text-rose-400">{qualityPartition.junkCount}</span> coin rác/nhiễu
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-stone-800 bg-[#12100E] p-1">
            <button
              type="button"
              data-testid="scanner-subtab-table"
              onClick={() => handleSelectSubTab('table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                subTab === 'table'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <Radar className="w-3.5 h-3.5" />
              <span>Bảng quét ({qualityFilteredRows.length})</span>
            </button>
            <button
              type="button"
              data-testid="scanner-subtab-heatmap"
              onClick={() => handleSelectSubTab('heatmap')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                subTab === 'heatmap'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Bản đồ nhiệt Top 50</span>
            </button>
          </div>

          {subTab === 'table' && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-400/20 disabled:opacity-50 min-h-[40px]"
            >
              {isRefreshing ? 'Đang quét lại...' : 'Làm mới dữ liệu sàn'}
            </button>
          )}
        </div>
      </div>

      {subTab === 'heatmap' ? (
        <MarketHeatmapView
          priceMap={priceMap}
          scannerRows={qualityPartition.safeRows}
          onOpenCoin={onOpenCoin}
        />
      ) : (
        <>
          <ScannerLiquidityScatterPanel rows={qualityFilteredRows} onOpenCoin={onOpenCoin} />

          {/* Search & Filters */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <label htmlFor="scanner-search" className="sr-only">Tìm mã coin</label>
            <input
              id="scanner-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã tài sản (BTC, ETH, SOL, LINK...)"
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] pl-9 pr-3 py-2.5 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none min-h-[44px]"
            />
          </div>
          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-4 h-4 text-stone-400 shrink-0" />
            <label htmlFor="scanner-sort" className="sr-only">Sắp xếp theo</label>
            <select
              id="scanner-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortField)}
              className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none min-h-[44px]"
            >
              <option value="volume">Sắp xếp: Thanh khoản 24h</option>
              <option value="quality">Sắp xếp: Điểm chất lượng (Anti-Junk)</option>
              <option value="confidence">Sắp xếp: Điểm tin cậy sơ bộ</option>
              <option value="breakout">Sắp xếp: Điểm Breakout</option>
              <option value="change">Sắp xếp: Biến động giá 24h %</option>
              <option value="volatility">Sắp xếp: Độ lệch chuẩn &amp; ATR 24h</option>
            </select>
          </div>
        </div>

        {/* Anti-Junk Shield Quality Filter Bar */}
        <div
          data-testid="scanner-anti-junk-bar"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-stone-800/90 bg-[#0A0908] px-3 py-2"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
              {qualityMode === 'JUNK_ONLY' ? (
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span>Lá chắn Anti-Junk AI</span>
            </span>
            <span className="text-stone-600 hidden sm:inline">·</span>
            <span className="font-mono tabular-nums text-[11px] text-stone-400">
              Đạt chuẩn <strong className="text-emerald-400">{qualityPartition.cleanCount}</strong>
              <span className="mx-1.5 text-stone-600">·</span>
              Cảnh báo <strong className="text-amber-300">{qualityPartition.cautionCount}</strong>
              <span className="mx-1.5 text-stone-600">·</span>
              Coin rác đã loại <strong className="text-rose-400">{qualityPartition.junkCount}</strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
            {[
              {
                id: 'HIDE_JUNK' as const,
                testId: 'scanner-quality-hide-junk',
                label: 'Ẩn Coin rác (Mặc định)',
              },
              {
                id: 'CLEAN_ONLY' as const,
                testId: 'scanner-quality-clean-only',
                label: `Chỉ Đạt chuẩn (${qualityPartition.cleanCount})`,
              },
              {
                id: 'JUNK_ONLY' as const,
                testId: 'scanner-quality-junk-only',
                label: `Coin rác đã loại (${qualityPartition.junkCount})`,
              },
              {
                id: 'ALL' as const,
                testId: 'scanner-quality-all',
                label: `Tất cả (${qualityPartition.totalCount})`,
              },
            ].map((qOpt) => (
              <button
                key={qOpt.id}
                type="button"
                data-testid={qOpt.testId}
                onClick={() => setQualityMode(qOpt.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors min-h-[30px] ${
                  qualityMode === qOpt.id
                    ? qOpt.id === 'JUNK_ONLY'
                      ? 'bg-rose-500/20 text-rose-200 border border-rose-500/45'
                      : 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'text-stone-300 border border-stone-800 hover:border-stone-700'
                }`}
              >
                {qOpt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <SlidersHorizontal className="w-3.5 h-3.5 text-stone-400 shrink-0 mr-1" />
          {[
            { id: 'ALL' as const, label: 'Tất cả' },
            { id: 'LONG' as const, label: 'Cơ hội LONG' },
            { id: 'SHORT' as const, label: 'Cơ hội SHORT' },
            { id: 'BREAKOUT' as const, label: 'Breakout' },
            { id: 'HIGH_LIQ' as const, label: 'Thanh khoản cao' },
            { id: 'HIGH_VOL' as const, label: 'Biến động mạnh' },
            { id: 'HIGH_RISK' as const, label: 'Rủi ro cao' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                filter === f.id
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'bg-[#0A0908] text-stone-300 border border-stone-800 hover:border-stone-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Responsive Mobile Cards + Desktop Table */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] overflow-hidden">
        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-stone-800 bg-[#0A0908] text-stone-400">
              <tr>
                <th className="py-3 px-3 font-semibold">Tài sản</th>
                <th className="py-3 px-3 font-semibold">Chất lượng</th>
                <th className="py-3 px-3 font-semibold text-right">Giá</th>
                <th className="py-3 px-3 font-semibold text-right">24h %</th>
                <th className="py-3 px-3 font-semibold text-right">Volume 24h</th>
                <th className="py-3 px-3 font-semibold text-right">Vốn hóa</th>
                <th className="py-3 px-3 font-semibold text-right">Vol/MCap</th>
                <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    data-testid="scanner-sort-col-volatility"
                    onClick={() => setSortBy('volatility')}
                    title="Sắp xếp theo Độ lệch chuẩn giá 24h & ATR 1H"
                    className={`inline-flex items-center justify-end gap-1 font-semibold transition-colors ${
                      sortBy === 'volatility' ? 'text-amber-300' : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <span>Biến động 24h (σ / ATR)</span>
                    <ArrowUpDown className="w-3 h-3 shrink-0" />
                  </button>
                </th>
                <th className="py-3 px-3 font-semibold text-right">Funding</th>
                <th className="py-3 px-3 font-semibold text-right">RSI (1H)</th>
                <th className="py-3 px-3 font-semibold">Xu hướng</th>
                <th className="py-3 px-3 font-semibold">Tín hiệu sơ bộ</th>
                <th className="py-3 px-3 font-semibold text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/70">
              {filtered.map((r) => {
                const turnoverPct =
                  r.marketCapUsd && r.marketCapUsd > 0
                    ? (r.ticker.volume24hQuote / r.marketCapUsd) * 100
                    : null;
                const volProfile = resolveScannerRowVolatility(r);
                const volTextColor =
                  volProfile.tier === 'CỰC ĐOAN'
                    ? 'text-rose-400'
                    : volProfile.tier === 'CAO'
                    ? 'text-amber-300'
                    : volProfile.tier === 'TRUNG BÌNH'
                    ? 'text-amber-300'
                    : 'text-stone-300';
                const q = r.coinQuality;
                const qTone = !q
                  ? 'text-stone-400'
                  : q.verdict === 'COIN RÁC'
                  ? 'text-rose-400'
                  : q.verdict === 'CẢNH BÁO RỦI RO'
                  ? 'text-amber-300'
                  : 'text-emerald-400';
                return (
                <tr key={r.ticker.symbol} className="hover:bg-stone-800/30 transition-colors">
                  <td className="py-3 px-3 font-semibold text-stone-100 whitespace-nowrap">
                    {r.ticker.baseAsset}
                    <span className="text-stone-500 font-normal">/USDT</span>
                  </td>
                  <td
                    className="py-3 px-3 max-w-[180px]"
                    title={q ? q.reasonsVi.join('\n') : 'Đang đánh giá'}
                  >
                    <div className={`font-mono tabular-nums font-semibold whitespace-nowrap ${qTone}`}>
                      {q ? `${q.score}/100 · ${q.verdict}` : '—'}
                    </div>
                    <div className="text-[10px] text-stone-400 truncate">
                      {q && q.flags.length > 0 ? q.flags.slice(0, 2).join(' · ') : 'Đa sàn sạch'}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-100">
                    <PriceFlashValue value={r.ticker.price} />
                  </td>
                  <td
                    className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                      r.ticker.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPct(r.ticker.priceChange24hPct)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-300">
                    {formatCompactUsd(r.ticker.volume24hQuote)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-400">
                    {r.marketCapUsd && r.marketCapUsd > 0 ? formatCompactUsd(r.marketCapUsd) : '—'}
                  </td>
                  <td
                    className={`py-3 px-3 text-right font-mono tabular-nums ${
                      turnoverPct !== null && turnoverPct >= 15
                        ? 'text-emerald-400 font-semibold'
                        : turnoverPct !== null && turnoverPct >= 6
                        ? 'text-amber-300'
                        : 'text-stone-400'
                    }`}
                  >
                    {turnoverPct !== null ? `${turnoverPct.toFixed(1)}%` : '—'}
                  </td>
                  <td
                    data-testid={`scanner-vol-cell-${r.ticker.baseAsset.toLowerCase()}`}
                    className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap"
                  >
                    <div className={`font-semibold ${volTextColor}`}>
                      ±{volProfile.stdDev24hPct.toFixed(2)}%
                    </div>
                    <div className="text-[10px] text-stone-400">
                      ATR {volProfile.atr1hPct.toFixed(2)}% · {volProfile.tierLabelVi}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-400">
                    {r.ticker.fundingRate !== undefined ? `${(r.ticker.fundingRate * 100).toFixed(4)}%` : '—'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-200">{r.rsi14}</td>
                  <td className="py-3 px-3 text-stone-300">{r.trend1h}</td>
                  <td className="py-3 px-3">
                    <span
                      className={`font-mono font-semibold ${
                        r.preliminaryBias === 'LONG'
                          ? 'text-emerald-400'
                          : r.preliminaryBias === 'SHORT'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {r.preliminaryBias} · {r.confidenceEstimate}%
                    </span>
                  </td>
                  <td className="py-3 px-3 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {onOpenPriceAlert && (
                        <button
                          type="button"
                          aria-label={`Đặt cảnh báo giá ${r.ticker.symbol}`}
                          onClick={() =>
                            onOpenPriceAlert({
                              symbol: r.ticker.symbol,
                              condition: r.preliminaryBias === 'SHORT' ? 'ABOVE' : 'BELOW',
                              targetPrice:
                                r.preliminaryBias === 'SHORT'
                                  ? r.ticker.price * 1.015
                                  : r.ticker.price * 0.985,
                              suggestedSide:
                                r.preliminaryBias === 'LONG' || r.preliminaryBias === 'SHORT'
                                  ? r.preliminaryBias
                                  : undefined,
                            })
                          }
                          className="rounded-md border border-stone-700 bg-[#0A0908] p-1.5 text-stone-300 hover:border-amber-500/50 hover:text-amber-300 transition-colors"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenCoin(r.ticker.symbol)}
                        className="rounded-md bg-stone-800 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500 hover:text-stone-950 transition-colors"
                      >
                        Phân tích sâu
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Android Mobile Touch List */}
        <div className="md:hidden divide-y divide-stone-800/80">
          {filtered.map((r) => {
            const volProfile = resolveScannerRowVolatility(r);
            const q = r.coinQuality;
            const qTone = !q
              ? 'text-stone-400'
              : q.verdict === 'COIN RÁC'
              ? 'text-rose-400'
              : q.verdict === 'CẢNH BÁO RỦI RO'
              ? 'text-amber-300'
              : 'text-emerald-400';
            return (
            <button
              key={r.ticker.symbol}
              type="button"
              onClick={() => onOpenCoin(r.ticker.symbol)}
              className="w-full p-3.5 text-left flex items-center justify-between gap-3 hover:bg-stone-800/30 min-h-[68px]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-stone-100">{r.ticker.baseAsset}/USDT</span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      r.preliminaryBias === 'LONG'
                        ? 'text-emerald-400'
                        : r.preliminaryBias === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {r.preliminaryBias}
                  </span>
                  {q && (
                    <span className={`text-[11px] font-mono tabular-nums font-semibold ${qTone}`}>
                      {q.score}/100{q.isJunk ? ' · RÁC' : ''}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-stone-400 font-mono tabular-nums truncate">
                  Vol {formatCompactUsd(r.ticker.volume24hQuote)} · σ ±{volProfile.stdDev24hPct.toFixed(2)}% · ATR {volProfile.atr1hPct.toFixed(2)}% · RSI {r.rsi14}
                </div>
                {q && q.flags.length > 0 && (
                  <div className="mt-0.5 text-[10px] text-stone-400 truncate">
                    {q.flags.slice(0, 2).join(' · ')}
                  </div>
                )}
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-mono tabular-nums font-semibold text-stone-100">
                  <PriceFlashValue value={r.ticker.price} />
                </div>
                <div
                  className={`text-xs font-mono tabular-nums ${
                    r.ticker.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatPct(r.ticker.priceChange24hPct)}
                </div>
              </div>
            </button>
            );
          })}
        </div>

        {filtered.length === 0 && (
          <div className="p-8 text-center text-sm text-stone-400">
            {qualityMode === 'JUNK_ONLY'
              ? 'Không phát hiện coin rác nào trong phiên quét hiện tại — toàn bộ tài sản đều đạt tiêu chuẩn thanh khoản.'
              : 'Không tìm thấy cặp giao dịch phù hợp bộ lọc hiện tại.'}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
