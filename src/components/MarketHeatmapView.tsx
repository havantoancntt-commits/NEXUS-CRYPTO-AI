import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Flame,
  LayoutGrid,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  applyLiveTicksToHeatmapCoins,
  computeD3TreemapLayout,
  filterAndSummarizeHeatmapCoins,
  getHeatmapTileBorderColor,
  getHeatmapTileColor,
  HeatmapAreaMetric,
  HeatmapFilterMode,
  HeatmapTreemapNode,
} from '../engine/heatmap';
import { MarketHeatmapCoin, MarketHeatmapResponse, ScannerRow } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';

interface MarketHeatmapViewProps {
  priceMap: Record<string, number>;
  scannerRows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
}

export const MarketHeatmapView: React.FC<MarketHeatmapViewProps> = ({
  priceMap,
  scannerRows,
  onOpenCoin,
}) => {
  const { t, td, fmtShortDateTime } = useLocale();
  const [coins, setCoins] = useState<MarketHeatmapCoin[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('CoinGecko Top 50 + Multi-Exchange');
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<HeatmapFilterMode>('ALL');
  const [areaMetric, setAreaMetric] = useState<HeatmapAreaMetric>('volume24hUsd');

  const [hoveredNode, setHoveredNode] = useState<{
    node: HeatmapTreemapNode;
    x: number;
    y: number;
  } | null>(null);
  const [selectedCoin, setSelectedCoin] = useState<MarketHeatmapCoin | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 960, height: 520 });

  const loadHeatmap = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading((prev) => prev && true);
    try {
      const res = await fetchJsonSafe<MarketHeatmapResponse>(
        `/api/market/heatmap${forceRefresh ? '?refresh=1' : ''}`,
        undefined,
        t('Không thể tải dữ liệu Bản đồ nhiệt Top 50', 'Unable to load Top 50 Heatmap data')
      );
      setCoins(res.coins || []);
      setSourceLabel(res.source || 'Top 50 Market Cap');
      setFetchedAt(res.fetchedAt || Date.now());
      setWarnings(res.dataQuality?.warnings || []);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Lỗi tải dữ liệu bản đồ nhiệt', 'Failed to load heatmap data'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    void loadHeatmap(false);
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void loadHeatmap(false);
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [loadHeatmap]);

  // Overlay live SSE WebSocket ticks cleanly on top of Top 50 coins
  const liveCoins = useMemo(
    () => applyLiveTicksToHeatmapCoins(coins, priceMap, scannerRows),
    [coins, priceMap, scannerRows]
  );

  const { filtered, summary } = useMemo(
    () => filterAndSummarizeHeatmapCoins(liveCoins, filterMode, search),
    [liveCoins, filterMode, search]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) {
          const h = w >= 980 ? 540 : w >= 640 ? 460 : 400;
          setSize({ width: w, height: h });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const nodes = useMemo(
    () => computeD3TreemapLayout(filtered, size.width, size.height, areaMetric),
    [filtered, size.width, size.height, areaMetric]
  );

  // D3 SVG Treemap Renderer
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    if (nodes.length === 0) return;

    const defs = svg.append('defs');
    nodes.forEach((n, idx) => {
      defs
        .append('clipPath')
        .attr('id', `hm-clip-${idx}`)
        .append('rect')
        .attr('x', 0)
        .attr('y', 0)
        .attr('width', Math.max(0, n.width - 2))
        .attr('height', Math.max(0, n.height - 2))
        .attr('rx', 4);
    });

    const rootG = svg.append('g').attr('class', 'heatmap-treemap-root');

    const tileGroups = rootG
      .selectAll<SVGGElement, HeatmapTreemapNode>('g.heatmap-tile')
      .data(nodes, (d) => d.coin.symbol)
      .join('g')
      .attr('class', 'heatmap-tile')
      .attr('data-symbol', (d) => d.coin.symbol)
      .attr('transform', (d) => `translate(${d.x0},${d.y0})`)
      .style('cursor', 'pointer');

    tileGroups
      .append('rect')
      .attr('class', 'heatmap-tile-rect')
      .attr('width', (d) => d.width)
      .attr('height', (d) => d.height)
      .attr('rx', 4)
      .attr('ry', 4)
      .attr('fill', (d) => getHeatmapTileColor(d.coin.priceChange24hPct))
      .attr('stroke', (d) => getHeatmapTileBorderColor(d.coin.priceChange24hPct, false))
      .attr('stroke-width', 1);

    // Subtle top sheen line on large tiles
    tileGroups
      .filter((d) => d.width >= 54 && d.height >= 42)
      .append('line')
      .attr('x1', 4)
      .attr('x2', (d) => Math.max(4, d.width - 4))
      .attr('y1', 1.5)
      .attr('y2', 1.5)
      .attr('stroke', 'rgba(255,255,255,0.12)')
      .attr('stroke-width', 1);

    // Clipped text container per tile so labels never overflow cell bounds
    const labelGroups = tileGroups
      .append('g')
      .attr('clip-path', (_d, idx) => `url(#hm-clip-${idx})`)
      .style('pointer-events', 'none');

    // Rank badge (top-left) on large tiles
    labelGroups
      .filter((d) => d.width >= 96 && d.height >= 72)
      .append('text')
      .attr('x', 8)
      .attr('y', 16)
      .attr('fill', 'rgba(226, 232, 240, 0.72)')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('font-weight', '600')
      .text((d) => `#${d.coin.marketCapRank}`);

    // Center symbol + 24h change + volume stack
    labelGroups.each(function (d) {
      const g = d3.select(this);
      const cx = d.width / 2;
      const cy = d.height / 2;

      if (d.width >= 108 && d.height >= 86) {
        const fontSize = Math.min(22, Math.max(13, Math.floor(Math.min(d.width, d.height) * 0.16)));
        g.append('text')
          .attr('x', cx)
          .attr('y', cy - 8)
          .attr('text-anchor', 'middle')
          .attr('fill', '#F8FAFC')
          .attr('font-size', `${fontSize}px`)
          .attr('font-weight', '800')
          .attr('letter-spacing', '-0.02em')
          .text(d.coin.symbol);

        g.append('text')
          .attr('x', cx)
          .attr('y', cy + 11)
          .attr('text-anchor', 'middle')
          .attr('fill', d.coin.priceChange24hPct >= 0 ? '#D1FAE5' : '#FFE4E6')
          .attr('font-size', '12px')
          .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .attr('font-weight', '700')
          .text(formatPct(d.coin.priceChange24hPct));

        g.append('text')
          .attr('x', cx)
          .attr('y', cy + 27)
          .attr('text-anchor', 'middle')
          .attr('fill', 'rgba(226, 232, 240, 0.78)')
          .attr('font-size', '10px')
          .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .text(
            areaMetric === 'volume24hUsd'
              ? `Vol ${formatCompactUsd(d.coin.volume24hUsd)}`
              : d.coin.marketCapUsd > 0
              ? `MCap ${formatCompactUsd(d.coin.marketCapUsd)}`
              : 'MCap N/A'
          );
      } else if (d.width >= 58 && d.height >= 44) {
        g.append('text')
          .attr('x', cx)
          .attr('y', cy - 3)
          .attr('text-anchor', 'middle')
          .attr('fill', '#F8FAFC')
          .attr('font-size', '12px')
          .attr('font-weight', '700')
          .text(d.coin.symbol);

        g.append('text')
          .attr('x', cx)
          .attr('y', cy + 12)
          .attr('text-anchor', 'middle')
          .attr('fill', d.coin.priceChange24hPct >= 0 ? '#D1FAE5' : '#FFE4E6')
          .attr('font-size', '10px')
          .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
          .attr('font-weight', '600')
          .text(formatPct(d.coin.priceChange24hPct));
      } else if (d.width >= 32 && d.height >= 24) {
        g.append('text')
          .attr('x', cx)
          .attr('y', cy + 3.5)
          .attr('text-anchor', 'middle')
          .attr('fill', '#F8FAFC')
          .attr('font-size', d.width >= 44 ? '10px' : '8.5px')
          .attr('font-weight', '700')
          .text(d.coin.symbol);
      }
    });

    tileGroups
      .on('mouseenter', function (event, d) {
        d3.select(this)
          .select('.heatmap-tile-rect')
          .attr('stroke', '#FBBF24')
          .attr('stroke-width', 2);

        const containerRect = containerRef.current?.getBoundingClientRect();
        const x = containerRect ? event.clientX - containerRect.left : d.x0 + d.width / 2;
        const y = containerRect ? event.clientY - containerRect.top : d.y0 + d.height / 2;
        setHoveredNode({ node: d, x, y });
      })
      .on('mousemove', function (event, d) {
        const containerRect = containerRef.current?.getBoundingClientRect();
        const x = containerRect ? event.clientX - containerRect.left : d.x0 + d.width / 2;
        const y = containerRect ? event.clientY - containerRect.top : d.y0 + d.height / 2;
        setHoveredNode({ node: d, x, y });
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this)
          .select('.heatmap-tile-rect')
          .attr('stroke', getHeatmapTileBorderColor(d.coin.priceChange24hPct, false))
          .attr('stroke-width', 1);
        setHoveredNode(null);
      })
      .on('click', function (_event, d) {
        setSelectedCoin(d.coin);
        if (d.coin.isTradeablePair) {
          onOpenCoin(d.coin.pairSymbol);
        }
      });
  }, [nodes, areaMetric, onOpenCoin]);

  return (
    <section
      aria-label={t('Bản đồ nhiệt khối Top 50 vốn hóa', 'Top 50 Market Cap Treemap Heatmap')}
      data-testid="market-heatmap-view"
      className="space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="text-lg font-bold text-stone-100">
              {t('Bản đồ nhiệt Khối Thị trường — Top 50 Vốn hóa (D3.js Treemap)', 'Market Treemap Heatmap — Top 50 Market Cap (D3.js)')}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {t('Diện tích khối biểu diễn', 'Tile area represents')}{' '}
            <span className="text-stone-200 font-medium">
              {areaMetric === 'volume24hUsd'
                ? t('Khối lượng giao dịch 24h', '24h Trading Volume')
                : t('Vốn hóa thị trường', 'Market Capitalization')}
            </span>{' '}
            · {t('Màu sắc mã hóa', 'Color encodes')}{' '}
            <span className="text-stone-200 font-medium">{t('Biến động giá 24h', '24h Price Change')}</span> ·{' '}
            {t('Nguồn', 'Source')}: {td(sourceLabel)}
            {fetchedAt ? ` · ${t('Cập nhật', 'Updated')} ${fmtShortDateTime(fetchedAt)}` : ''}
          </p>
        </div>

        <button
          type="button"
          data-testid="heatmap-refresh-btn"
          onClick={() => void loadHeatmap(true)}
          disabled={refreshing}
          className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-400/20 disabled:opacity-50 min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? t('Đang làm mới...', 'Refreshing...') : t('Làm mới Top 50', 'Refresh Top 50')}</span>
        </button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-[11px] text-stone-400">{t('Độ rộng Top 50 (24h)', 'Top 50 Breadth (24h)')}</div>
          <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums whitespace-nowrap">
            <span className="text-sm sm:text-base font-bold text-emerald-400">
              {summary.advancersCount} {t('Tăng', 'Up')}
            </span>
            <span className="text-xs text-stone-500">/</span>
            <span className="text-sm sm:text-base font-bold text-rose-400">
              {summary.declinersCount} {t('Giảm', 'Down')}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 font-mono tabular-nums truncate">
            {t('TB gia quyền', 'Vol-Wtd Avg')}: {formatPct(summary.volumeWeightedChangePct)}
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-[11px] text-stone-400">{t('Tổng Khối lượng 24h', 'Total 24h Volume')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-stone-50">
            {formatCompactUsd(summary.totalVolume24hUsd)}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 font-mono tabular-nums">
            {t('Tổng vốn hóa', 'Total MCap')}:{' '}
            {summary.totalMarketCapUsd > 0 ? formatCompactUsd(summary.totalMarketCapUsd) : t('Chưa có', 'N/A')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => summary.topGainer?.isTradeablePair && onOpenCoin(summary.topGainer.pairSymbol)}
          className="text-left rounded-xl border border-stone-800 bg-[#12100E] p-3.5 hover:border-emerald-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Tăng mạnh nhất 24h', 'Top 24h Gainer')}</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          {summary.topGainer ? (
            <>
              <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                <span className="text-base font-bold text-stone-100">{summary.topGainer.symbol}</span>
                <span className="text-sm font-bold text-emerald-400">
                  {formatPct(summary.topGainer.priceChange24hPct)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-stone-400 font-mono tabular-nums">
                Vol {formatCompactUsd(summary.topGainer.volume24hUsd)} · #{summary.topGainer.marketCapRank}
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-stone-500">—</div>
          )}
        </button>

        <button
          type="button"
          onClick={() => summary.topLoser?.isTradeablePair && onOpenCoin(summary.topLoser.pairSymbol)}
          className="text-left rounded-xl border border-stone-800 bg-[#12100E] p-3.5 hover:border-rose-500/40 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Giảm sâu nhất 24h', 'Top 24h Loser')}</span>
            <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
          </div>
          {summary.topLoser ? (
            <>
              <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                <span className="text-base font-bold text-stone-100">{summary.topLoser.symbol}</span>
                <span className="text-sm font-bold text-rose-400">
                  {formatPct(summary.topLoser.priceChange24hPct)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-stone-400 font-mono tabular-nums">
                Vol {formatCompactUsd(summary.topLoser.volume24hUsd)} · #{summary.topLoser.marketCapRank}
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-stone-500">—</div>
          )}
        </button>
      </div>

      {/* Controls & Diverging Color Scale Bar */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <label htmlFor="heatmap-search" className="sr-only">
                {t('Tìm đồng coin trong Top 50', 'Search coin in Top 50')}
              </label>
              <input
                id="heatmap-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Tìm theo mã, tên, alias (SOL, Ripple, AI, Vàng...)', 'Filter by ticker, name, alias (SOL, Ripple, AI...)')}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] pl-9 pr-8 py-2 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none min-h-[38px]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label={t('Xóa lọc bản đồ nhiệt', 'Clear heatmap filter')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-stone-400 hover:text-stone-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-lg border border-stone-800 bg-[#0A0908] p-1">
              {(
                [
                  { id: 'ALL', label: t(`Tất cả (${liveCoins.length})`, `All (${liveCoins.length})`) },
                  { id: 'GAINERS', label: t('Tăng giá', 'Gainers') },
                  { id: 'LOSERS', label: t('Giảm giá', 'Losers') },
                  { id: 'MOVERS_3PCT', label: t('Biến động ≥ 3%', 'Movers ≥ 3%') },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  data-testid={`heatmap-filter-${f.id}`}
                  onClick={() => setFilterMode(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors min-h-[30px] ${
                    filterMode === f.id
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                      : 'text-stone-300 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Area Metric Switcher + Legend */}
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3">
            <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1">
              <button
                type="button"
                data-testid="heatmap-metric-volume"
                onClick={() => setAreaMetric('volume24hUsd')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  areaMetric === 'volume24hUsd'
                    ? 'bg-stone-800 text-amber-300'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Diện tích: Volume 24h', 'Area: 24h Volume')}
              </button>
              <button
                type="button"
                data-testid="heatmap-metric-mcap"
                onClick={() => setAreaMetric('marketCapUsd')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  areaMetric === 'marketCapUsd'
                    ? 'bg-stone-800 text-amber-300'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Vốn hóa', 'Market Cap')}
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[10px] font-mono text-stone-400">
              <span className="text-rose-400">-10%</span>
              <div
                className="h-2.5 w-28 rounded-sm border border-stone-700/80"
                style={{
                  background:
                    'linear-gradient(90deg, #7F1D1D 0%, #BE123C 25%, #1E293B 50%, #059669 75%, #10B981 100%)',
                }}
              />
              <span className="text-emerald-400">+10%</span>
            </div>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200">
            {warnings[0]}
          </div>
        )}

        {/* D3 Treemap Canvas Container */}
        <div
          ref={containerRef}
          className="relative w-full rounded-xl border border-stone-800/90 bg-[#0A0908] overflow-hidden"
        >
          {loading && liveCoins.length === 0 ? (
            <div className="h-[460px] flex flex-col items-center justify-center gap-2 text-xs text-stone-400">
              <Flame className="w-6 h-6 text-amber-400 animate-pulse" />
              <span>{t('Đang tải dữ liệu Top 50 vốn hóa & vẽ bản đồ nhiệt D3.js...', 'Loading Top 50 Market Cap data & rendering D3.js Treemap...')}</span>
            </div>
          ) : errorMsg && liveCoins.length === 0 ? (
            <div className="h-[360px] flex flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-xs text-rose-300">{errorMsg}</p>
              <button
                type="button"
                onClick={() => void loadHeatmap(true)}
                className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
              >
                {t('Thử tải lại', 'Retry')}
              </button>
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-[300px] flex items-center justify-center text-xs text-stone-400">
              {t('Không có đồng coin nào khớp bộ lọc hiện tại.', 'No assets match the current filter.')}
            </div>
          ) : (
            <svg
              ref={svgRef}
              width={size.width}
              height={size.height}
              viewBox={`0 0 ${size.width} ${size.height}`}
              data-testid="d3-heatmap-svg"
              role="img"
              aria-label={t('Bản đồ nhiệt khối Treemap 50 đồng coin vốn hóa lớn nhất', 'Treemap heatmap of the top 50 cryptocurrencies by market cap')}
              className="block w-full select-none"
            />
          )}

          {/* Interactive Floating Tooltip */}
          {hoveredNode && (
            <div
              data-testid="d3-heatmap-tooltip"
              style={{
                left: Math.min(size.width - 235, Math.max(10, hoveredNode.x + 14)),
                top: Math.min(size.height - 155, Math.max(10, hoveredNode.y + 14)),
              }}
              className="pointer-events-none absolute z-20 w-[225px] rounded-xl border border-stone-700/90 bg-[#14120F]/95 p-3 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-1.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-stone-400">
                      #{hoveredNode.node.coin.marketCapRank}
                    </span>
                    <span className="text-xs font-bold text-stone-50 truncate">
                      {hoveredNode.node.coin.name}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-amber-300">
                    {hoveredNode.node.coin.symbol}/USDT
                  </div>
                </div>
                <span
                  className={`text-xs font-mono font-bold tabular-nums shrink-0 ${
                    hoveredNode.node.coin.priceChange24hPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {formatPct(hoveredNode.node.coin.priceChange24hPct)}
                </span>
              </div>

              <div className="mt-2 space-y-1 text-[11px] font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Giá hiện tại:', 'Current Price:')}</span>
                  <span className="text-stone-100 font-semibold">
                    {formatPrice(hoveredNode.node.coin.price)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">Volume 24h:</span>
                  <span className="text-amber-300 font-semibold">
                    {formatCompactUsd(hoveredNode.node.coin.volume24hUsd)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Vốn hóa:', 'Market Cap:')}</span>
                  <span className="text-stone-200">
                    {hoveredNode.node.coin.marketCapUsd > 0
                      ? formatCompactUsd(hoveredNode.node.coin.marketCapUsd)
                      : t('Chưa có', 'N/A')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">{t('Tỷ trọng khối:', 'Tile Share:')}</span>
                  <span className="text-stone-200">{hoveredNode.node.volumeSharePct}%</span>
                </div>
              </div>

              <div className="mt-2 pt-1.5 border-t border-stone-800/80 text-[10px] text-amber-300/90">
                {hoveredNode.node.coin.isTradeablePair
                  ? t('Nhấn vào ô để mở Phân tích sâu Multi-Agent', 'Click tile to open Multi-Agent Deep Analysis')
                  : t('Tài sản ngoài danh sách cặp USDT hỗ trợ', 'Asset outside supported USDT pairs')}
              </div>
            </div>
          )}
        </div>

        {/* Selected Non-Tradeable Info or Quick Hint */}
        {selectedCoin && !selectedCoin.isTradeablePair && (
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-stone-300">
              <span className="font-bold text-stone-100">
                #{selectedCoin.marketCapRank} {selectedCoin.name} ({selectedCoin.symbol})
              </span>{' '}
              · {t('Giá', 'Price')} {formatPrice(selectedCoin.price)} · Vol 24h {formatCompactUsd(selectedCoin.volume24hUsd)} · {t('Vốn hóa', 'MCap')}{' '}
              {selectedCoin.marketCapUsd > 0 ? formatCompactUsd(selectedCoin.marketCapUsd) : t('Chưa có', 'N/A')}
            </div>
            <span className="text-[11px] text-amber-300">
              {t('Chưa có cặp spot USDT trực tiếp trên cụm Binance/Bybit/OKX', 'No direct USDT spot pair on Binance/Bybit/OKX feeds')}
            </span>
          </div>
        )}
      </div>

      {/* Compact Top-50 Ranking Strip for Quick Tap Access on Mobile/Desktop */}
      {filtered.length > 0 && (
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3 sm:p-4">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h3 className="text-xs font-semibold text-stone-200">
              {t(`Danh sách nhanh Top ${filtered.length} theo Xếp hạng Vốn hóa`, `Quick List Top ${filtered.length} by Market Cap Rank`)}
            </h3>
            <span className="text-[11px] text-stone-400 font-mono">
              {t('Nhấn để mở phân tích chuyên sâu', 'Click to open deep analysis')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-2">
            {filtered.map((coin) => (
              <button
                key={coin.symbol}
                type="button"
                disabled={!coin.isTradeablePair}
                onClick={() => coin.isTradeablePair && onOpenCoin(coin.pairSymbol)}
                className="rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-2 text-left hover:border-amber-500/50 disabled:opacity-65 disabled:cursor-default transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-stone-100 truncate">
                    <span className="text-stone-500 font-mono text-[10px] mr-1">
                      #{coin.marketCapRank}
                    </span>
                    {coin.symbol}
                  </span>
                  <span
                    className={`text-[11px] font-mono tabular-nums font-semibold shrink-0 ${
                      coin.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPct(coin.priceChange24hPct)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] font-mono tabular-nums text-stone-400">
                  <span>{formatPrice(coin.price)}</span>
                  <span>{formatCompactUsd(coin.volume24hUsd)}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
