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
  X,
} from 'lucide-react';
import {
  CoinDirectoryItem,
  CoinSector,
  POPULAR_COIN_BY_BASE,
  scoreCoinMatch,
  stripMultiplierPrefix,
} from '../engine/coinDirectory';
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
import { useLocale } from '../i18n/LocaleContext';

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
  const { t, td } = useLocale();
  const [subTab, setSubTab] = useState<'table' | 'heatmap'>(requestedSubTab || 'table');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [sectorFilter, setSectorFilter] = useState<CoinSector | 'ALL'>('ALL');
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
    const qTrimmed = search.trim();
    const scoredEntries: Array<{ row: ScannerRow; matchScore: number }> = [];

    for (const r of qualityFilteredRows) {
      const base = r.ticker.baseAsset.toUpperCase();
      const meta =
        POPULAR_COIN_BY_BASE.get(base) ?? POPULAR_COIN_BY_BASE.get(stripMultiplierPrefix(base));

      if (sectorFilter !== 'ALL' && meta?.sector !== sectorFilter) continue;
      if (filter === 'LONG' && r.preliminaryBias !== 'LONG') continue;
      if (filter === 'SHORT' && r.preliminaryBias !== 'SHORT') continue;
      if (filter === 'BREAKOUT' && r.breakoutScore < 68) continue;
      if (filter === 'HIGH_VOL' && r.volatilityPct < 6) continue;
      if (filter === 'HIGH_LIQ' && r.liquidityScore < 75) continue;
      if (filter === 'HIGH_RISK' && r.riskFlag !== 'CAO') continue;

      let matchScore = 1;
      if (qTrimmed) {
        const dirItem: CoinDirectoryItem = {
          symbol: r.ticker.symbol,
          baseAsset: base,
          name: meta?.name ?? base,
          sector: meta?.sector ?? 'MARKET',
          aliases: meta?.aliases ?? [],
          popularityRank: meta?.popularityRank ?? 9999,
          marketCapRank: r.marketCapRank,
          marketCapUsd: r.marketCapUsd,
          price: r.ticker.price,
          priceChange24hPct: r.ticker.priceChange24hPct,
          volume24hQuote: r.ticker.volume24hQuote,
          consensusSources: r.ticker.consensusSources,
          isJunk: r.coinQuality?.isJunk,
          qualityScore: r.coinQuality?.score,
          hasLiveFeed: r.ticker.price > 0,
        };
        matchScore = scoreCoinMatch(dirItem, qTrimmed);
        if (matchScore <= 0) continue;
      }

      scoredEntries.push({ row: r, matchScore });
    }

    scoredEntries.sort((entryA, entryB) => {
      if (qTrimmed && entryB.matchScore !== entryA.matchScore) {
        return entryB.matchScore - entryA.matchScore;
      }
      const a = entryA.row;
      const b = entryB.row;
      if (sortBy === 'volume') return b.ticker.volume24hQuote - a.ticker.volume24hQuote;
      if (sortBy === 'change') return Math.abs(b.ticker.priceChange24hPct) - Math.abs(a.ticker.priceChange24hPct);
      if (sortBy === 'breakout') return b.breakoutScore - a.breakoutScore;
      if (sortBy === 'confidence') return b.confidenceEstimate - a.confidenceEstimate;
      if (sortBy === 'quality') return (b.coinQuality?.score ?? 80) - (a.coinQuality?.score ?? 80);
      return compareScannerVolatilityDesc(a, b);
    });

    return scoredEntries.map((e) => e.row);
  }, [qualityFilteredRows, search, sectorFilter, filter, sortBy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-100">
            {t('Market Scanner & Bản đồ nhiệt Top 50', 'Market Scanner & Top 50 Heatmap')}
          </h2>
          <p className="text-xs text-stone-400">
            {t('Theo dõi', 'Tracking')} {tickersCount} {t('cặp thanh khoản đa sàn · Đã sàng lọc', 'multi-exchange liquid pairs · Verified')}{' '}
            <span className="font-mono tabular-nums text-emerald-400">{qualityPartition.safeRows.length}</span>{' '}
            {t('cặp đạt tiêu chuẩn & loại', 'clean pairs & filtered')}{' '}
            <span className="font-mono tabular-nums text-rose-400">{qualityPartition.junkCount}</span>{' '}
            {t('coin rác/nhiễu', 'junk/noisy coins')}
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
              <span>{t(`Bảng quét (${qualityFilteredRows.length})`, `Scanner Table (${qualityFilteredRows.length})`)}</span>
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
              <span>{t('Bản đồ nhiệt Top 50', 'Top 50 Heatmap')}</span>
            </button>
          </div>

          {subTab === 'table' && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-400/20 disabled:opacity-50 min-h-[40px]"
            >
              {isRefreshing ? t('Đang quét lại...', 'Rescanning...') : t('Làm mới dữ liệu sàn', 'Refresh Exchange Feed')}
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
            <label htmlFor="scanner-search" className="sr-only">{t('Tìm mã coin', 'Search symbol')}</label>
            <input
              id="scanner-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(
                'Tìm thông minh (BTC, Solana, MATIC, AI, Meme, Ripple...)',
                'Smart search (BTC, Solana, MATIC, AI, Meme, Ripple...)'
              )}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] pl-9 pr-9 py-2.5 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none min-h-[44px]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={t('Xóa từ khóa tìm kiếm', 'Clear search')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-stone-400 hover:text-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-4 h-4 text-stone-400 shrink-0" />
            <label htmlFor="scanner-sort" className="sr-only">{t('Sắp xếp theo', 'Sort by')}</label>
            <select
              id="scanner-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortField)}
              className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none min-h-[44px]"
            >
              <option value="volume">{t('Sắp xếp: Thanh khoản 24h', 'Sort: 24h Volume')}</option>
              <option value="quality">{t('Sắp xếp: Điểm chất lượng (Anti-Junk)', 'Sort: Quality Score (Anti-Junk)')}</option>
              <option value="confidence">{t('Sắp xếp: Điểm tin cậy sơ bộ', 'Sort: Preliminary Confidence')}</option>
              <option value="breakout">{t('Sắp xếp: Điểm Breakout', 'Sort: Breakout Score')}</option>
              <option value="change">{t('Sắp xếp: Biến động giá 24h %', 'Sort: 24h Change %')}</option>
              <option value="volatility">{t('Sắp xếp: Độ lệch chuẩn & ATR 24h', 'Sort: 24h StdDev & ATR')}</option>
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
              <span>{t('Lá chắn Anti-Junk AI', 'Anti-Junk AI Shield')}</span>
            </span>
            <span className="text-stone-600 hidden sm:inline">·</span>
            <span className="font-mono tabular-nums text-[11px] text-stone-400">
              {t('Đạt chuẩn', 'Verified')} <strong className="text-emerald-400">{qualityPartition.cleanCount}</strong>
              <span className="mx-1.5 text-stone-600">·</span>
              {t('Cảnh báo', 'Caution')} <strong className="text-amber-300">{qualityPartition.cautionCount}</strong>
              <span className="mx-1.5 text-stone-600">·</span>
              {t('Coin rác đã loại', 'Junk Filtered')} <strong className="text-rose-400">{qualityPartition.junkCount}</strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
            {[
              {
                id: 'HIDE_JUNK' as const,
                testId: 'scanner-quality-hide-junk',
                label: t('Ẩn Coin rác (Mặc định)', 'Hide Junk (Default)'),
              },
              {
                id: 'CLEAN_ONLY' as const,
                testId: 'scanner-quality-clean-only',
                label: t(`Chỉ Đạt chuẩn (${qualityPartition.cleanCount})`, `Verified Only (${qualityPartition.cleanCount})`),
              },
              {
                id: 'JUNK_ONLY' as const,
                testId: 'scanner-quality-junk-only',
                label: t(`Coin rác đã loại (${qualityPartition.junkCount})`, `Filtered Junk (${qualityPartition.junkCount})`),
              },
              {
                id: 'ALL' as const,
                testId: 'scanner-quality-all',
                label: t(`Tất cả (${qualityPartition.totalCount})`, `All (${qualityPartition.totalCount})`),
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
            { id: 'ALL' as const, label: t('Tất cả', 'All') },
            { id: 'LONG' as const, label: t('Cơ hội LONG', 'LONG Setups') },
            { id: 'SHORT' as const, label: t('Cơ hội SHORT', 'SHORT Setups') },
            { id: 'BREAKOUT' as const, label: 'Breakout' },
            { id: 'HIGH_LIQ' as const, label: t('Thanh khoản cao', 'High Liquidity') },
            { id: 'HIGH_VOL' as const, label: t('Biến động mạnh', 'High Volatility') },
            { id: 'HIGH_RISK' as const, label: t('Rủi ro cao', 'High Risk') },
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

        {/* Sector / Category Quick Filter */}
        <div
          data-testid="scanner-sector-bar"
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
        >
          <span className="text-[11px] text-stone-500 font-medium whitespace-nowrap shrink-0 mr-1">
            {t('Nhóm ngành:', 'Sector:')}
          </span>
          {(
            [
              { id: 'ALL', label: t('Tất cả ngành', 'All Sectors') },
              { id: 'MAJOR', label: 'Top Bluechip' },
              { id: 'LAYER1', label: 'Layer 1' },
              { id: 'LAYER2', label: 'Layer 2' },
              { id: 'DEFI', label: 'DeFi' },
              { id: 'AI', label: 'AI & DePIN' },
              { id: 'MEME', label: 'Meme' },
              { id: 'RWA', label: 'RWA' },
              { id: 'GAMING', label: 'Gaming' },
              { id: 'INFRA', label: 'Infra' },
            ] as const
          ).map((sec) => (
            <button
              key={sec.id}
              type="button"
              data-testid={`scanner-sector-${sec.id}`}
              onClick={() => setSectorFilter(sec.id)}
              className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors min-h-[32px] ${
                sectorFilter === sec.id
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'bg-[#0A0908] text-stone-400 border border-stone-800 hover:text-stone-200'
              }`}
            >
              {sec.label}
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
                <th className="py-3 px-3 font-semibold">{t('Tài sản', 'Asset')}</th>
                <th className="py-3 px-3 font-semibold">{t('Chất lượng', 'Quality')}</th>
                <th className="py-3 px-3 font-semibold text-right">{t('Giá', 'Price')}</th>
                <th className="py-3 px-3 font-semibold text-right">24h %</th>
                <th className="py-3 px-3 font-semibold text-right">Volume 24h</th>
                <th className="py-3 px-3 font-semibold text-right">{t('Vốn hóa', 'Market Cap')}</th>
                <th className="py-3 px-3 font-semibold text-right">Vol/MCap</th>
                <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">
                  <button
                    type="button"
                    data-testid="scanner-sort-col-volatility"
                    onClick={() => setSortBy('volatility')}
                    title={t('Sắp xếp theo Độ lệch chuẩn giá 24h & ATR 1H', 'Sort by 24h price StdDev & 1H ATR')}
                    className={`inline-flex items-center justify-end gap-1 font-semibold transition-colors ${
                      sortBy === 'volatility' ? 'text-amber-300' : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <span>{t('Biến động 24h (σ / ATR)', '24h Volatility (σ / ATR)')}</span>
                    <ArrowUpDown className="w-3 h-3 shrink-0" />
                  </button>
                </th>
                <th className="py-3 px-3 font-semibold text-right">Funding</th>
                <th className="py-3 px-3 font-semibold text-right">RSI (1H)</th>
                <th className="py-3 px-3 font-semibold">{t('Xu hướng', 'Trend')}</th>
                <th className="py-3 px-3 font-semibold">{t('Tín hiệu sơ bộ', 'Pre-Signal')}</th>
                <th className="py-3 px-3 font-semibold text-right">{t('Hành động', 'Action')}</th>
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
                    title={q ? q.reasonsVi.join('\n') : t('Đang đánh giá', 'Evaluating')}
                  >
                    <div className={`font-mono tabular-nums font-semibold whitespace-nowrap ${qTone}`}>
                      {q ? `${q.score}/100 · ${td(q.verdict)}` : '—'}
                    </div>
                    <div className="text-[10px] text-stone-400 truncate">
                      {q && q.flags.length > 0
                        ? q.flags.slice(0, 2).map((fl) => td(fl)).join(' · ')
                        : t('Đa sàn sạch', 'Clean Multi-Venue')}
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
                      ATR {volProfile.atr1hPct.toFixed(2)}% · {td(volProfile.tierLabelVi)}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-400">
                    {r.ticker.fundingRate !== undefined ? `${(r.ticker.fundingRate * 100).toFixed(4)}%` : '—'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-200">{r.rsi14}</td>
                  <td className="py-3 px-3 text-stone-300">{td(r.trend1h)}</td>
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
                          aria-label={t(`Đặt cảnh báo giá ${r.ticker.symbol}`, `Set price alert for ${r.ticker.symbol}`)}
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
                        {t('Phân tích sâu', 'Analyze')}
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
                      {q.score}/100{q.isJunk ? t(' · RÁC', ' · JUNK') : ''}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-stone-400 font-mono tabular-nums truncate">
                  Vol {formatCompactUsd(r.ticker.volume24hQuote)} · σ ±{volProfile.stdDev24hPct.toFixed(2)}% · ATR {volProfile.atr1hPct.toFixed(2)}% · RSI {r.rsi14}
                </div>
                {q && q.flags.length > 0 && (
                  <div className="mt-0.5 text-[10px] text-stone-400 truncate">
                    {q.flags.slice(0, 2).map((fl) => td(fl)).join(' · ')}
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
              ? t(
                  'Không phát hiện coin rác nào trong phiên quét hiện tại — toàn bộ tài sản đều đạt tiêu chuẩn thanh khoản.',
                  'No junk coins detected in the current scan — all pairs meet liquidity thresholds.'
                )
              : t('Không tìm thấy cặp giao dịch phù hợp bộ lọc hiện tại.', 'No trading pairs match the active filters.')}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
