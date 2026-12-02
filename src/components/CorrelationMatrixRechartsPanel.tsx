import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { ArrowUpRight, GitCompareArrows, Layers, Network, RefreshCw, Unlink2 } from 'lucide-react';
import {
  AnchorCorrelationPeer,
  buildAnchorCorrelationRanking,
  buildFallbackCorrelationFromScanner,
  getCorrelationCellColor,
} from '../engine/correlationMatrix';
import {
  CorrelationMatrixCell,
  CorrelationMatrixSummary,
  CorrelationWindow,
  ScannerRow,
} from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { formatPct } from '../utils/format';
import { useLocale } from '../i18n/LocaleContext';

interface CorrelationMatrixRechartsPanelProps {
  scannerRows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
  onSummaryChange?: (summary: CorrelationMatrixSummary) => void;
}

interface MatrixTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CorrelationMatrixCell }>;
}

const MatrixCellTooltip: React.FC<MatrixTooltipProps> = ({ active, payload }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const cell = payload[0]?.payload;
  if (!cell) return null;

  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2.5 text-xs shadow-xl backdrop-blur-sm max-w-[240px]">
      <div className="flex items-center justify-between gap-3 border-b border-stone-800 pb-1.5 mb-1.5">
        <span className="font-bold text-stone-100">
          {cell.rowAsset} ↔ {cell.colAsset}
        </span>
        <span
          className={`font-mono font-bold ${
            cell.correlation >= 0.7
              ? 'text-emerald-400'
              : cell.correlation >= 0.35
              ? 'text-orange-300'
              : cell.correlation < 0
              ? 'text-rose-400'
              : 'text-stone-300'
          }`}
        >
          r = {cell.correlation >= 0 ? '+' : ''}
          {cell.correlation.toFixed(2)}
        </span>
      </div>
      <div className="space-y-1 text-[11px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-stone-400">{t('Trạng thái:', 'Regime:')}</span>
          <span className="font-medium text-stone-200">{td(cell.regime)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-stone-400">{t('Mẫu nến đối chiếu:', 'Sample Pairs:')}</span>
          <span className="font-mono text-stone-300">{cell.samplePairs} {t('kỳ', 'bars')}</span>
        </div>
        {!cell.isDiagonal && (
          <div className="pt-1 text-[10px] text-amber-300/90">
            {t(`Nhấp vào ô để đặt ${cell.rowAsset} làm tài sản tham chiếu`, `Click cell to set ${cell.rowAsset} as anchor asset`)}
          </div>
        )}
      </div>
    </div>
  );
};

interface PeerTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: AnchorCorrelationPeer }>;
  anchorAsset: string;
}

const PeerBarTooltip: React.FC<PeerTooltipProps> = ({ active, payload, anchorAsset }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0) return null;
  const peer = payload[0]?.payload;
  if (!peer) return null;

  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl">
      <div className="font-bold text-stone-100">
        {anchorAsset} ↔ {peer.baseAsset}
      </div>
      <div className="mt-1 space-y-0.5 font-mono text-[11px]">
        <div className="text-amber-300">
          {t('Tương quan (r):', 'Correlation (r):')} {peer.correlation >= 0 ? '+' : ''}
          {peer.correlation.toFixed(2)}
        </div>
        <div className="text-stone-300 font-sans">{td(peer.regime)}</div>
        <div className={peer.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
          24h: {formatPct(peer.priceChange24hPct)}
        </div>
      </div>
    </div>
  );
};

export const CorrelationMatrixRechartsPanel: React.FC<CorrelationMatrixRechartsPanelProps> = ({
  scannerRows,
  onOpenCoin,
  onSummaryChange,
}) => {
  const { locale, t, td, fmtRelTime } = useLocale();
  const [windowRange, setWindowRange] = useState<CorrelationWindow>('7d');
  const windowOptions = useMemo<Array<{ id: CorrelationWindow; label: string }>>(
    () => [
      { id: '24h', label: '24H (1H)' },
      { id: '7d', label: t('7 Ngày (4H)', '7D (4H)') },
      { id: '30d', label: t('30 Ngày (1D)', '30D (1D)') },
    ],
    [t]
  );

  const fallbackSummary = useMemo(
    () => buildFallbackCorrelationFromScanner(scannerRows, windowRange, 8),
    [scannerRows, windowRange]
  );

  const [serverSummary, setServerSummary] = useState<CorrelationMatrixSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [anchorSymbol, setAnchorSymbol] = useState<string>('BTCUSDT');

  const matrixWrapRef = useRef<HTMLDivElement | null>(null);
  const [matrixDims, setMatrixDims] = useState<{ width: number; height: number }>({
    width: 560,
    height: 360,
  });

  useEffect(() => {
    const el = matrixWrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(280, Math.floor(el.clientWidth));
      const h = Math.max(280, Math.floor(el.clientHeight));
      setMatrixDims({ width: w, height: h });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const loadCorrelation = useCallback(
    async (win: CorrelationWindow, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchJsonSafe<CorrelationMatrixSummary>(
          `/api/market/correlation-matrix?window=${win}&limit=8${
            forceRefresh ? '&refresh=1' : ''
          }`,
          undefined,
          t('Không thể tải ma trận tương quan giá', 'Unable to load correlation matrix')
        );
        setServerSummary(res);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Lỗi tải ma trận tương quan giá', 'Error loading correlation matrix')
        );
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    void loadCorrelation(windowRange, false);
  }, [windowRange, loadCorrelation]);

  const activeSummary =
    serverSummary && serverSummary.window === windowRange && serverSummary.assets.length > 0
      ? serverSummary
      : fallbackSummary;

  useEffect(() => {
    onSummaryChange?.(activeSummary);
  }, [activeSummary, onSummaryChange]);

  const resolvedAnchor = useMemo(() => {
    if (activeSummary.assets.some((a) => a.symbol === anchorSymbol)) return anchorSymbol;
    return activeSummary.assets[0]?.symbol ?? 'BTCUSDT';
  }, [activeSummary.assets, anchorSymbol]);

  const anchorAssetObj = useMemo(
    () => activeSummary.assets.find((a) => a.symbol === resolvedAnchor) ?? null,
    [activeSummary.assets, resolvedAnchor]
  );

  const anchorPeers = useMemo(
    () => buildAnchorCorrelationRanking(activeSummary, resolvedAnchor),
    [activeSummary, resolvedAnchor]
  );

  const nAssets = Math.max(1, activeSummary.assets.length);
  const isNarrow = matrixDims.width < 430;
  const margin = useMemo(
    () => ({
      top: 8,
      right: isNarrow ? 6 : 12,
      bottom: isNarrow ? 30 : 28,
      left: isNarrow ? 4 : 8,
    }),
    [isNarrow]
  );
  const yAxisWidth = isNarrow ? 44 : 54;
  const xAxisHeight = isNarrow ? 28 : 26;

  const plotW = Math.max(120, matrixDims.width - margin.left - margin.right - yAxisWidth);
  const plotH = Math.max(120, matrixDims.height - margin.top - margin.bottom - xAxisHeight);
  const cellW = Math.max(18, Math.floor(plotW / nAssets) - 4);
  const cellH = Math.max(18, Math.floor(plotH / nAssets) - 4);

  const renderMatrixCell = (rawProps: unknown) => {
    const props = rawProps as {
      cx?: number;
      cy?: number;
      payload?: CorrelationMatrixCell;
    };
    const { cx, cy, payload } = props;
    if (
      typeof cx !== 'number' ||
      typeof cy !== 'number' ||
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !payload
    ) {
      return <g />;
    }

    const palette = getCorrelationCellColor(payload.correlation, payload.isDiagonal);
    const isHighlighted =
      payload.rowSymbol === resolvedAnchor || payload.colSymbol === resolvedAnchor;
    const x = cx - cellW / 2;
    const y = cy - cellH / 2;
    const fontSize = cellW < 34 ? 9 : cellW < 46 ? 10 : 11;

    return (
      <g
        className="cursor-pointer"
        onClick={() => setAnchorSymbol(payload.rowSymbol)}
      >
        <rect
          x={x}
          y={y}
          width={cellW}
          height={cellH}
          rx={4}
          fill={palette.fill}
          fillOpacity={payload.isDiagonal ? 0.65 : 0.92}
          stroke={isHighlighted ? '#22D3EE' : palette.border}
          strokeWidth={isHighlighted ? 1.5 : 1}
        />
        <text
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fill={palette.text}
          fontSize={fontSize}
          fontFamily="monospace"
          fontWeight={payload.correlation >= 0.7 || payload.isDiagonal ? 700 : 500}
        >
          {payload.correlation.toFixed(2)}
        </text>
      </g>
    );
  };

  return (
    <section
      data-testid="recharts-correlation-matrix-panel"
      aria-label={t('Ma trận Tương quan Giá Top Crypto (Recharts)', 'Cross-Asset Price Correlation Matrix')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 min-w-0 max-w-full"
    >
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-stone-800/80 pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Network className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base font-semibold text-stone-100">
              {t('Ma trận Tương quan Giá (Correlation Matrix — Recharts)', 'Cross-Asset Correlation Matrix (Pearson Log-Return)')}
            </h3>
            <span className="text-[11px] font-mono text-stone-400">
              · {t(`Top ${activeSummary.assets.length} Coin thanh khoản`, `Top ${activeSummary.assets.length} Liquid Coins`)}
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {t(
              'Hệ số tương quan Pearson (r ∈ [-1, +1]) trên log-return giúp nhận diện nhóm tài sản đồng pha và cặp phòng hộ ·',
              'Pearson log-return correlation (r ∈ [-1, +1]) surfaces co-moving clusters and hedging pairs ·'
            )}{' '}
            <span className="text-stone-300">{activeSummary.source}</span> · {t('Cập nhật', 'Updated')}{' '}
            {fmtRelTime(activeSummary.generatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('Chọn khung thời gian tương quan', 'Select correlation window')}
            className="inline-flex rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            {windowOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWindowRange(opt.id)}
                data-testid={`corr-window-${opt.id}`}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors min-h-[32px] ${
                  windowRange === opt.id
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadCorrelation(windowRange, true)}
            disabled={loading}
            aria-label={t('Làm mới ma trận tương quan', 'Refresh correlation matrix')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50 min-h-[36px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
            <span>{t('Làm mới', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {error} — {t('Đang hiển thị ước lượng đồng pha tạm thời từ Market Scanner.', 'Showing live fallback estimates from Market Scanner.')}
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Cặp Đồng pha Mạnh nhất', 'Strongest Co-Moving Pair')}</span>
            <GitCompareArrows className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-300 truncate">
              {activeSummary.strongestPair ? activeSummary.strongestPair.pairLabel : '—'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-300">
            {activeSummary.strongestPair
              ? `r = +${activeSummary.strongestPair.correlation.toFixed(2)} · ${t('Di chuyển cùng chiều', 'Moving together')}`
              : t('Đang tính toán', 'Calculating')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Cặp Phân kỳ / Độc lập', 'Least Correlated / Hedge Pair')}</span>
            <Unlink2 className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-amber-300 truncate">
              {activeSummary.weakestPair ? activeSummary.weakestPair.pairLabel : '—'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-stone-300">
            {activeSummary.weakestPair
              ? `r = ${activeSummary.weakestPair.correlation >= 0 ? '+' : ''}${activeSummary.weakestPair.correlation.toFixed(2)} · ${t('Phân tán rủi ro', 'Risk diversification')}`
              : t('Đang tính toán', 'Calculating')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Tương quan TB Toàn rổ', 'Basket Mean Correlation')}</span>
            <Network className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
            {activeSummary.avgMarketCorrelation >= 0 ? '+' : ''}
            {activeSummary.avgMarketCorrelation.toFixed(2)}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 truncate">
            {activeSummary.avgMarketCorrelation >= 0.65
              ? t('Thị trường đồng thuận vĩ mô cao', 'High macro beta synchronization')
              : activeSummary.avgMarketCorrelation >= 0.35
              ? t('Đồng pha vừa phải giữa các nhóm', 'Moderate sector co-movement')
              : t('Dòng tiền phân hóa mạnh', 'Strong capital decoupling')}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('Cặp Đồng pha (r ≥ 0.70)', 'Tight Pairs (r ≥ 0.70)')}</span>
            <Layers className="w-3.5 h-3.5 text-orange-400" />
          </div>
          <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-stone-100">
            {activeSummary.strongPairsCount}/{activeSummary.totalOffDiagonalPairs}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400 truncate">
            {t('Cặp tài sản có xu hướng bám sát nhau', 'Asset pairs moving tightly in tandem')}
          </div>
        </div>
      </div>

      {/* Main Content Grid: Recharts Heatmap Matrix + Anchor Co-Movement Ranking */}
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Recharts ScatterChart Matrix */}
        <div className="lg:col-span-7 rounded-lg border border-stone-800/90 bg-[#0A0908] p-3 sm:p-4 flex flex-col">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#881337] border border-[#F43F5E]" />
                <span>{t('Nghịch (≤ -0.5)', 'Inverse (≤ -0.5)')}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0F172A] border border-[#334155]" />
                <span>{t('Độc lập (~0)', 'Uncorrelated (~0)')}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0369A1] border border-[#38BDF8]" />
                <span>{t('Đồng pha (0.35–0.6)', 'Positive (0.35–0.6)')}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#065F46] border border-[#10B981]" />
                <span>{t('Rất mạnh (≥ 0.8)', 'Strong (≥ 0.8)')}</span>
              </span>
            </div>
            <span className="text-stone-500">{t('Nhấp ô bất kỳ để chọn tài sản tham chiếu', 'Click any cell to set anchor asset')}</span>
          </div>

          {activeSummary.assets.length < 2 ? (
            <div className="h-[340px] flex items-center justify-center text-xs text-stone-400">
              {t('Đang đồng bộ dữ liệu nến đa tài sản...', 'Syncing multi-asset candle series...')}
            </div>
          ) : (
            <div
              ref={matrixWrapRef}
              className="h-[330px] sm:h-[370px] w-full min-w-0"
            >
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={margin}>
                  <XAxis
                    type="number"
                    dataKey="xIndex"
                    domain={[-0.5, nAssets - 0.5]}
                    ticks={activeSummary.assets.map((_, i) => i)}
                    height={xAxisHeight}
                    tickFormatter={(val: number) =>
                      activeSummary.assets[Math.round(val)]?.baseAsset ?? ''
                    }
                    tick={{
                      fill: '#CBD5E1',
                      fontSize: isNarrow ? 10 : 11,
                      fontFamily: 'monospace',
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="number"
                    dataKey="yIndex"
                    domain={[-0.5, nAssets - 0.5]}
                    reversed
                    ticks={activeSummary.assets.map((_, i) => i)}
                    width={yAxisWidth}
                    tickFormatter={(val: number) =>
                      activeSummary.assets[Math.round(val)]?.baseAsset ?? ''
                    }
                    tick={{
                      fill: '#CBD5E1',
                      fontSize: isNarrow ? 10 : 11,
                      fontFamily: 'monospace',
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ZAxis range={[100, 100]} />
                  <Tooltip
                    cursor={false}
                    content={<MatrixCellTooltip />}
                  />
                  <Scatter
                    data={activeSummary.cells}
                    isAnimationActive={false}
                    shape={renderMatrixCell}
                  />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Co-Movement Ranking vs Anchor Coin (Recharts BarChart) + Clusters */}
        <div className="lg:col-span-5 rounded-lg border border-stone-800/90 bg-[#0A0908] p-3 sm:p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div>
                <div className="text-xs font-semibold text-stone-100">
                  {t('Mức độ Đồng pha so với', 'Co-Movement vs')}{' '}
                  <span className="font-mono text-amber-300">
                    {anchorAssetObj?.baseAsset ?? 'BTC'}
                  </span>
                </div>
                <div className="text-[11px] text-stone-400">
                  {t('Chọn đồng làm chuẩn để xem nhóm di chuyển cùng nhau', 'Select anchor asset to rank correlated peers')}
                </div>
              </div>
              {anchorAssetObj && (
                <button
                  type="button"
                  onClick={() => onOpenCoin(anchorAssetObj.symbol)}
                  data-testid="corr-open-anchor-coin-btn"
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-400/20"
                >
                  <span>{t(`Phân tích ${anchorAssetObj.baseAsset}`, `Analyze ${anchorAssetObj.baseAsset}`)}</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Anchor Selector Buttons */}
            <div className="flex flex-wrap gap-1.5 mb-3">
              {activeSummary.assets.map((asset) => (
                <button
                  key={asset.symbol}
                  type="button"
                  onClick={() => setAnchorSymbol(asset.symbol)}
                  data-testid={`corr-anchor-${asset.baseAsset}`}
                  className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors ${
                    resolvedAnchor === asset.symbol
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-500/50 font-bold'
                      : 'bg-[#12100E] text-stone-400 border border-stone-800 hover:text-stone-200'
                  }`}
                >
                  {asset.baseAsset}
                </button>
              ))}
            </div>

            {/* Recharts Horizontal BarChart */}
            {anchorPeers.length > 0 && (
              <div className="h-[200px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={anchorPeers}
                    margin={{ top: 4, right: 18, left: 2, bottom: 4 }}
                  >
                    <CartesianGrid stroke="#26211B" strokeDasharray="3 3" horizontal={false} />
                    <XAxis
                      type="number"
                      domain={[-1, 1]}
                      ticks={[-1, -0.5, 0, 0.5, 1]}
                      stroke="#64748B"
                      tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'monospace' }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="baseAsset"
                      width={48}
                      stroke="#64748B"
                      tick={{ fill: '#CBD5E1', fontSize: 11, fontFamily: 'monospace' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(56, 189, 248, 0.08)' }}
                      content={
                        <PeerBarTooltip anchorAsset={anchorAssetObj?.baseAsset ?? 'BTC'} />
                      }
                    />
                    <ReferenceLine x={0} stroke="#475569" />
                    <ReferenceLine x={0.7} stroke="#10B981" strokeDasharray="3 3" strokeOpacity={0.6} />
                    <Bar
                      dataKey="correlation"
                      radius={[0, 4, 4, 0]}
                      barSize={14}
                      isAnimationActive={false}
                      className="cursor-pointer"
                      onClick={(entry: unknown) => {
                        const item = entry as { symbol?: string; payload?: { symbol?: string } } | null;
                        const sym = item?.symbol ?? item?.payload?.symbol;
                        if (sym) onOpenCoin(sym);
                      }}
                    >
                      {anchorPeers.map((peer) => {
                        const fill =
                          peer.correlation >= 0.72
                            ? '#10B981'
                            : peer.correlation >= 0.35
                            ? '#38BDF8'
                            : peer.correlation >= 0
                            ? '#64748B'
                            : '#F43F5E';
                        return <Cell key={peer.symbol} fill={fill} fillOpacity={0.9} />;
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Detected Co-movement Clusters */}
          <div className="border-t border-stone-800/80 pt-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              {t('Cụm Tài sản Di chuyển Cùng nhau', 'Detected Co-Movement Clusters')}
            </div>
            {activeSummary.clusters.slice(0, 3).map((cluster) => (
              <div
                key={cluster.id}
                className="rounded-md border border-stone-800 bg-[#12100E] px-2.5 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold text-[11px] ${
                      cluster.tone === 'emerald'
                        ? 'text-emerald-400'
                        : cluster.tone === 'amber'
                        ? 'text-amber-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {td(cluster.label)}
                  </span>
                  <span className="font-mono text-[11px] text-stone-300">
                    {t('r TB', 'Avg r')} {cluster.avgInternalCorr.toFixed(2)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-stone-300 leading-snug">
                  {locale === 'en'
                    ? `${cluster.assets.join(' · ')} move tightly in tandem (internal r = ${cluster.avgInternalCorr.toFixed(2)}). Avoid stacking correlated exposure across this cluster.`
                    : cluster.summaryVi}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
