import React, { Suspense, lazy, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Compass,
  LayoutGrid,
  Newspaper,
  Radar,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { EarlyAlphaLiveTickOverlay } from '../engine/earlyAlpha';
import {
  SmartEarlyWarningPreferences,
  SmartEarlyWarningSnapshot,
  SmartTickSample,
} from '../engine/smartEarlyWarning';
import {
  AlertEvent,
  DataQualityReport,
  DataSourceHealth,
  DebateSession,
  EarlyAlphaSnapshot,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  ScannerRow,
  TradingSignal,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';
import { EarlyAlphaRadarPanel } from './EarlyAlphaRadarPanel';
import { MarketTrendPredictionPanel } from './MarketTrendPredictionPanel';
import { PriceFlashValue } from './PriceFlashValue';
import { RealtimeCandlestickD3Chart } from './RealtimeCandlestickD3Chart';

const NexusCommandBriefingPanel = lazy(() =>
  import('./NexusCommandBriefingPanel').then((m) => ({ default: m.NexusCommandBriefingPanel }))
);

const AiNewsDigestPanel = lazy(() =>
  import('./AiNewsDigestPanel').then((m) => ({ default: m.AiNewsDigestPanel }))
);
const AlgorithmicAlphaRadarPanel = lazy(() =>
  import('./AlgorithmicAlphaRadarPanel').then((m) => ({ default: m.AlgorithmicAlphaRadarPanel }))
);
const CorrelationMatrixRechartsPanel = lazy(() =>
  import('./CorrelationMatrixRechartsPanel').then((m) => ({ default: m.CorrelationMatrixRechartsPanel }))
);
const LongTermRegressionPanel = lazy(() =>
  import('./LongTermRegressionPanel').then((m) => ({ default: m.LongTermRegressionPanel }))
);
const MacroInstitutionalPanel = lazy(() =>
  import('./MacroInstitutionalPanel').then((m) => ({ default: m.MacroInstitutionalPanel }))
);
const MarketSentimentAiPanel = lazy(() =>
  import('./MarketSentimentAiPanel').then((m) => ({ default: m.MarketSentimentAiPanel }))
);
const NewsSentimentDashboardPanel = lazy(() =>
  import('./NewsSentimentDashboardPanel').then((m) => ({ default: m.NewsSentimentDashboardPanel }))
);
const OnChainFlowPanel = lazy(() =>
  import('./OnChainFlowPanel').then((m) => ({ default: m.OnChainFlowPanel }))
);
const VolatilityAnalysisRechartsPanel = lazy(() =>
  import('./VolatilityAnalysisRechartsPanel').then((m) => ({ default: m.VolatilityAnalysisRechartsPanel }))
);
const VolatilityForecastD3Chart = lazy(() =>
  import('./VolatilityForecastD3Chart').then((m) => ({ default: m.VolatilityForecastD3Chart }))
);

type OverviewLens = 'ALL' | 'ALPHA' | 'MACRO' | 'QUANT';

interface DashboardViewProps {
  btcTicker: MarketTicker | null;
  ethTicker: MarketTicker | null;
  priceMap: Record<string, number>;
  global: GlobalMarketOverview | null;
  regime: MarketRegimeResult | null;
  dataQuality?: DataQualityReport | null;
  earlyAlpha?: EarlyAlphaSnapshot | null;
  smartSnapshot?: SmartEarlyWarningSnapshot | null;
  tickBuffers?: Record<string, SmartTickSample[]>;
  smartPreferences?: SmartEarlyWarningPreferences;
  onUpdateSmartPreferences?: (patch: Partial<SmartEarlyWarningPreferences>) => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onAckAlert?: (id?: string) => void;
  liveTicks?: Record<string, EarlyAlphaLiveTickOverlay>;
  sourcesHealth?: DataSourceHealth[];
  advancingPct: number;
  tickersCount: number;
  scannerRows: ScannerRow[];
  signals: TradingSignal[];
  debates: DebateSession[];
  news: NewsItem[];
  macro?: MacroContextSummary | null;
  onMacroUpdated?: (macro: MacroContextSummary) => void;
  alerts: AlertEvent[];
  onOpenCoin: (symbol: string) => void;
  onNavigate: (tab: 'scanner' | 'signals' | 'agents' | 'workspace') => void;
  onOpenHeatmap?: () => void;
  onQuickDebate: (symbol: string) => void;
  onOpenCommandPalette?: () => void;
  onNewsUpdated?: (items: NewsItem[]) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  btcTicker,
  ethTicker,
  priceMap,
  global,
  regime,
  dataQuality,
  earlyAlpha = null,
  smartSnapshot = null,
  tickBuffers,
  smartPreferences,
  onUpdateSmartPreferences,
  soundEnabled,
  onToggleSound,
  onAckAlert,
  liveTicks,
  sourcesHealth,
  advancingPct,
  tickersCount,
  scannerRows,
  signals,
  debates,
  news,
  macro,
  onMacroUpdated,
  alerts,
  onOpenCoin,
  onNavigate,
  onOpenHeatmap,
  onQuickDebate,
  onOpenCommandPalette,
  onNewsUpdated,
}) => {
  const { locale, t, td, fmtShortDateTime, fmtRelTime } = useLocale();
  const [lens, setLens] = useState<OverviewLens>('ALL');
  const topOpportunities = [...scannerRows]
    .filter((r) => !r.coinQuality?.isJunk)
    .sort((a, b) => b.confidenceEstimate - a.confidenceEstimate)
    .slice(0, 6);

  const activeSignals = signals.slice(0, 4);
  const unackAlerts = alerts.filter((a) => !a.acknowledged).length;
  const showAlpha = lens === 'ALL' || lens === 'ALPHA';
  const showMacro = lens === 'ALL' || lens === 'MACRO';
  const showQuant = lens === 'ALL' || lens === 'QUANT';

  const lensTabs: Array<{ id: OverviewLens; label: string }> = [
    { id: 'ALL', label: t('Toàn cảnh', 'All Panels') },
    { id: 'ALPHA', label: t('Tín hiệu sớm & Alpha', 'Early Alpha & Signals') },
    { id: 'MACRO', label: t('Vĩ mô, Tin tức & On-chain', 'Macro, News & On-chain') },
    { id: 'QUANT', label: t('Biến động & Tương quan', 'Volatility & Correlation') },
  ];

  const btcConsensusCount = btcTicker?.consensusSources ?? (btcTicker?.venuePrices ? Object.keys(btcTicker.venuePrices).length : 0);
  const ethConsensusCount = ethTicker?.consensusSources ?? (ethTicker?.venuePrices ? Object.keys(ethTicker.venuePrices).length : 0);

  return (
    <div className="space-y-6">
      {/* Market Overview Strip */}
      <section aria-label={t('Tổng quan thị trường', 'Market Overview')}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-stone-100">
              {t('Tổng quan Thị trường & Chế độ Vận hành', 'Market Overview & Operating Regime')}
            </h2>
            <p className="text-xs text-stone-400">
              {dataQuality || global?.dataQuality
                ? `${t('Nguồn', 'Source')}: ${td(dataQuality?.source ?? global?.dataQuality.source)} · ${
                    (dataQuality?.streamMode ?? global?.dataQuality.streamMode) === 'WEBSOCKET_SSE'
                      ? t('Luồng WebSocket Thời gian thực', 'Real-time WebSocket Stream')
                      : t('Chế độ REST SWR', 'REST SWR Mode')
                  } · ${t('Trễ', 'Latency')} ${dataQuality?.latencyMs ?? global?.dataQuality.latencyMs}ms · ${t(
                    'Độ đầy đủ',
                    'Completeness'
                  )} ${dataQuality?.completenessPct ?? global?.dataQuality.completenessPct}%`
                : t('Đang đồng bộ dữ liệu đa sàn thời gian thực', 'Synchronizing live multi-exchange market feeds')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {global?.dataQuality.status === 'ERROR' && (
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
                <AlertTriangle className="w-4 h-4" />
                <span>{t('Cảnh báo gián đoạn nguồn dữ liệu', 'Data feed interruption warning')}</span>
              </div>
            )}
            {onOpenHeatmap && (
              <button
                type="button"
                onClick={onOpenHeatmap}
                data-testid="open-heatmap-btn"
                className="nexus-pressable inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-400/20 min-h-[36px]"
              >
                <LayoutGrid className="w-3.5 h-3.5 text-amber-400" />
                <span>Heatmap Top 50</span>
              </button>
            )}
            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                data-testid="open-command-palette-btn"
                className="nexus-pressable inline-flex items-center gap-2 rounded-lg border border-stone-700/90 bg-[#12100E] px-3 py-1.5 text-xs text-stone-300 hover:border-amber-500/50 hover:text-amber-200 min-h-[36px]"
              >
                <Search className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Tìm nhanh', 'Quick Search')}</span>
                <span className="hidden sm:inline font-mono text-[10px] text-stone-500">⌘K</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* BTC */}
          <button
            type="button"
            onClick={() => onOpenCoin('BTCUSDT')}
            className="nexus-interactive-card text-left rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 hover:border-amber-500/50 flex flex-col justify-between"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">Bitcoin (BTC)</span>
              <span className="font-mono tabular-nums whitespace-nowrap text-[11px] sm:text-xs">
                {btcTicker?.fundingRate !== undefined
                  ? `FR ${(btcTicker.fundingRate * 100).toFixed(3)}%`
                  : btcConsensusCount >= 2
                  ? `${btcConsensusCount} ${t('sàn', 'venues')} · ${(btcTicker?.crossExchangeSpreadBps ?? 0).toFixed(1)} bps`
                  : 'Spot'}
              </span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              <PriceFlashValue value={btcTicker?.price} />
            </div>
            <div
              className={`mt-1 text-[11px] sm:text-xs font-mono tabular-nums truncate ${
                (btcTicker?.priceChange24hPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {btcTicker ? formatPct(btcTicker.priceChange24hPct) : '0.00%'} · Vol {btcTicker ? formatCompactUsd(btcTicker.volume24hQuote) : '—'}
              {btcConsensusCount >= 2 && btcTicker?.fundingRate !== undefined
                ? ` · ${btcConsensusCount}v ${(btcTicker.crossExchangeSpreadBps ?? 0).toFixed(1)}bps`
                : ''}
            </div>
          </button>

          {/* ETH */}
          <button
            type="button"
            onClick={() => onOpenCoin('ETHUSDT')}
            className="nexus-interactive-card text-left rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 hover:border-amber-500/50 flex flex-col justify-between"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">Ethereum (ETH)</span>
              <span className="font-mono tabular-nums whitespace-nowrap text-[11px] sm:text-xs">
                ETH.D {global && global.ethDominance > 0 ? `${global.ethDominance}%` : '—'}
              </span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              <PriceFlashValue value={ethTicker?.price} />
            </div>
            <div
              className={`mt-1 text-[11px] sm:text-xs font-mono tabular-nums truncate ${
                (ethTicker?.priceChange24hPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {ethTicker ? formatPct(ethTicker.priceChange24hPct) : '0.00%'} · Vol {ethTicker ? formatCompactUsd(ethTicker.volume24hQuote) : '—'}
              {ethConsensusCount >= 2
                ? ` · ${ethConsensusCount}v ${(ethTicker?.crossExchangeSpreadBps ?? 0).toFixed(1)}bps`
                : ''}
            </div>
          </button>

          {/* Total Market Cap & Dominance */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">{t('Tổng Vốn hóa', 'Total Market Cap')}</span>
              <span className="font-mono tabular-nums whitespace-nowrap text-[11px] sm:text-xs">
                BTC.D {global && global.btcDominance > 0 ? `${global.btcDominance}%` : '—'}
              </span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              {global && global.totalMarketCapUsd > 0 ? formatCompactUsd(global.totalMarketCapUsd) : t('Chưa có', 'N/A')}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs font-mono tabular-nums text-stone-400 truncate">
              Total3: {global && global.total3MarketCapUsd > 0 ? formatCompactUsd(global.total3MarketCapUsd) : '—'} ·{' '}
              {t('Độ rộng', 'Breadth')} {advancingPct}%
            </div>
          </div>

          {/* Fear & Greed + Volatility */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">{t('Tâm lý & Altcoin', 'Sentiment & Altcoin')}</span>
              <span className="font-mono tabular-nums whitespace-nowrap text-[11px] sm:text-xs">
                AltScore {global?.altcoinSeasonScore !== null && global?.altcoinSeasonScore !== undefined ? `${global.altcoinSeasonScore}/100` : '—'}
              </span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              {global?.fearGreedValue !== null && global?.fearGreedValue !== undefined
                ? `${global.fearGreedValue}/100`
                : 'N/A'}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs text-amber-300 truncate">
              {global?.fearGreedLabel ? td(global.fearGreedLabel) : t('Chưa kết nối chỉ số', 'Index disconnected')}
            </div>
          </div>
        </div>
      </section>

      {/* Overview Focus Lens Bar (eliminates vertical scroll clutter while keeping 100% access) */}
      <nav
        aria-label={t('Bộ lọc góc nhìn Tổng quan', 'Overview Lens Filter')}
        className="flex items-center gap-2 overflow-x-auto pb-1"
      >
        {lensTabs.map((tab) => {
          const active = lens === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setLens(tab.id)}
              data-testid={`overview-lens-${tab.id.toLowerCase()}`}
              className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-medium transition-colors min-h-[44px] sm:min-h-[36px] shrink-0 ${
                active
                  ? 'border border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border border-stone-800 bg-[#12100E] text-stone-400 hover:border-stone-700 hover:text-stone-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* D3.js Real-time Candlestick Chart */}
      <RealtimeCandlestickD3Chart
        priceMap={priceMap}
        btcTicker={btcTicker}
        ethTicker={ethTicker}
        scannerRows={scannerRows}
        onOpenCoin={onOpenCoin}
      />

      {/* Multi-Factor Real-Time Market Trend Prediction & Conformal Trajectory Fan */}
      {(showAlpha || showQuant) && (
        <MarketTrendPredictionPanel
          symbol="BTCUSDT"
          allowSymbolSwitch
          priceMap={priceMap}
          btcTicker={btcTicker}
          ethTicker={ethTicker}
          scannerRows={scannerRows}
          advancingPct={advancingPct}
          global={global}
          macro={macro}
          onOpenCoin={onOpenCoin}
          onQuickDebate={onQuickDebate}
        />
      )}

      {/* Proprietary 3-Venue Smart Early Warning & Real-Time Telemetry Command Center */}
      {showAlpha && (
        <EarlyAlphaRadarPanel
          earlyAlpha={earlyAlpha}
          smartSnapshot={smartSnapshot}
          tickBuffers={tickBuffers}
          scannerRows={scannerRows}
          priceMap={priceMap}
          liveTicks={liveTicks}
          btcTicker={btcTicker}
          sourcesHealth={sourcesHealth}
          earlyAlerts={alerts.filter((a) => a.type === 'EARLY_WARNING' || a.type === 'LIQUIDITY_ANOMALY')}
          preferences={smartPreferences}
          onUpdatePreferences={onUpdateSmartPreferences}
          soundEnabled={soundEnabled}
          onToggleSound={onToggleSound}
          onAckEarlyAlert={onAckAlert}
          onOpenCoin={onOpenCoin}
          onQuickDebate={onQuickDebate}
        />
      )}

      {/* Proprietary 6-Pillar NEXUS Alpha Command Briefing */}
      {showAlpha && (
        <Suspense fallback={<div className="h-44 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
          <NexusCommandBriefingPanel
            global={global}
            regime={regime}
            dataQuality={dataQuality ?? global?.dataQuality ?? null}
            advancingPct={advancingPct}
            scannerRows={scannerRows}
            macro={macro}
            onOpenCoin={onOpenCoin}
            onQuickDebate={onQuickDebate}
          />
        </Suspense>
      )}

      {/* Market Regime & AI Intelligence Command Summary */}
      {(showAlpha || showMacro) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Compass className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-semibold text-stone-100">
                  {t('Nhận diện Chế độ Thị trường (Market Regime)', 'Market Regime Detection')}
                </h3>
              </div>
              <span className="text-xs font-mono font-semibold text-amber-300">
                {regime
                  ? `${td(regime.riskAppetite)} · ${t('Hệ số vốn', 'Size Mult')} ${regime.positionSizeMultiplier}x`
                  : t('Đang phân tích', 'Analyzing')}
              </span>
            </div>

            {regime ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-lg font-bold text-stone-50">{td(regime.primaryRegime)}</div>
                  <div className="text-xs text-stone-400">{td(regime.volatilityState)}</div>
                </div>
                <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
                  {locale === 'en' ? td(regime.summaryVi) : regime.summaryVi}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {regime.factors.map((f) => (
                    <div
                      key={f.name}
                      className="flex items-center justify-between rounded-lg border border-stone-800/90 bg-[#0A0908] px-3 py-2 text-xs"
                    >
                      <span className="text-stone-400">{td(f.name)}</span>
                      <span
                        className={`font-mono tabular-nums font-medium ${
                          f.status === 'TÍCH CỰC'
                            ? 'text-emerald-400'
                            : f.status === 'CẢNH BÁO'
                            ? 'text-amber-400'
                            : 'text-stone-200'
                        }`}
                      >
                        {td(f.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-sm text-stone-400">
                {t('Đang tính toán trạng thái thị trường...', 'Computing market regime telemetry...')}
              </div>
            )}
          </div>

          {/* AI Multi-Agent Status Panel */}
          <div className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-stone-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-base font-semibold text-stone-100">
                    {t('Hệ thống 15 AI Agents', '15 AI Agents System')}
                  </h3>
                </div>
                <span className="text-xs font-mono text-stone-400">
                  {tickersCount} {t('cặp quét', 'pairs scanned')}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-stone-400">{t('Phiên tranh luận đã lưu', 'Saved Debate Sessions')}</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">{debates.length}</div>
                </div>
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-stone-400">{t('Tín hiệu đang theo dõi', 'Active Signals Tracked')}</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">{signals.length}</div>
                </div>
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-stone-400">{t('Cảnh báo chưa đọc', 'Unread Alerts')}</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">{unackAlerts}</div>
                </div>
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                  <div className="text-stone-400">On-chain BTC</div>
                  <div className="mt-1 text-sm font-semibold text-stone-200">
                    {global?.onChainConnected ? `${global.btcMempoolFastFeeSat ?? '—'} sat/vB` : t('Chưa nối', 'Disconnected')}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onQuickDebate('BTCUSDT')}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2.5 text-xs font-semibold transition-colors min-h-[44px]"
              >
                <Activity className="w-4 h-4" />
                <span>{t('Chạy Tranh luận BTC', 'Run BTC AI Debate')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('workspace')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3.5 py-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 transition-colors min-h-[44px]"
              >
                <span>{t('Không gian 3D', '3D Workspace')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Below-the-fold heavy AI, Quant, Macro, and Recharts modules loaded lazily */}
      <Suspense fallback={<div className="h-48 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
        {showMacro && (
          <MarketSentimentAiPanel
            global={global}
            btcTicker={btcTicker}
            ethTicker={ethTicker}
            advancingPct={advancingPct}
            scannerRows={scannerRows}
            news={news}
          />
        )}

        {showMacro && <AiNewsDigestPanel news={news} onNewsUpdated={onNewsUpdated} />}

        {showMacro && <NewsSentimentDashboardPanel news={news} onNewsUpdated={onNewsUpdated} />}

        {showQuant && (
          <VolatilityForecastD3Chart
            priceMap={priceMap}
            btcTicker={btcTicker}
            ethTicker={ethTicker}
            scannerRows={scannerRows}
            onSelectCoin={onOpenCoin}
          />
        )}

        {showQuant && (
          <LongTermRegressionPanel
            symbol="BTCUSDT"
            allowSymbolSwitch
            priceMap={priceMap}
            btcTicker={btcTicker}
            ethTicker={ethTicker}
            scannerRows={scannerRows}
            onOpenCoin={onOpenCoin}
          />
        )}

        {showQuant && <VolatilityAnalysisRechartsPanel scannerRows={scannerRows} onOpenCoin={onOpenCoin} />}

        {showQuant && <CorrelationMatrixRechartsPanel scannerRows={scannerRows} onOpenCoin={onOpenCoin} />}

        {showMacro && <OnChainFlowPanel btcTicker={btcTicker} global={global} />}

        {showMacro && <MacroInstitutionalPanel initialMacro={macro} onMacroUpdated={onMacroUpdated} />}

        {(showAlpha || showQuant) && (
          <AlgorithmicAlphaRadarPanel
            scannerRows={scannerRows}
            onOpenCoin={onOpenCoin}
            onQuickDebate={onQuickDebate}
          />
        )}
      </Suspense>

      {/* Top Scanner Opportunities & Latest Signals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Radar className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-semibold text-stone-100">
                {t('Cơ hội Nổi bật từ Market Scanner', 'Top Scanner Opportunities')}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              {t('Xem toàn bộ', 'View All')} ({scannerRows.length})
            </button>
          </div>

          <div className="divide-y divide-stone-800/80">
            {topOpportunities.map((row) => (
              <button
                key={row.ticker.symbol}
                type="button"
                onClick={() => onOpenCoin(row.ticker.symbol)}
                className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-stone-800/30 px-2 rounded-lg transition-colors min-h-[56px]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-stone-100">{row.ticker.baseAsset}/USDT</span>
                    <span className="text-xs text-stone-500">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        row.preliminaryBias === 'LONG'
                          ? 'text-emerald-400'
                          : row.preliminaryBias === 'SHORT'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {row.preliminaryBias}
                    </span>
                  </div>
                  <div className="text-xs text-stone-400 font-mono tabular-nums mt-0.5">
                    RSI {row.rsi14} · {t('Xu hướng', 'Trend')} {td(row.trend1h)} · Vol {formatCompactUsd(row.ticker.volume24hQuote)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-mono tabular-nums font-semibold text-stone-100">
                    {formatPrice(row.ticker.price)}
                  </div>
                  <div
                    className={`text-xs font-mono tabular-nums ${
                      row.ticker.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPct(row.ticker.priceChange24hPct)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Signals & News */}
        <section className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-stone-100">
                {t('Tín hiệu Đã phát hành', 'Published Signals')}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('signals')}
                className="text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                {t('Lịch sử & Hiệu suất', 'History & Performance')}
              </button>
            </div>
            {activeSignals.length === 0 ? (
              <p className="text-xs text-stone-400 py-4 leading-relaxed">
                {t(
                  'Chưa có tín hiệu nào được lưu. Mở một đồng coin bất kỳ hoặc chạy "Tranh luận BTC" để hệ thống Multi-Agent kiểm định và phát hành tín hiệu thực.',
                  'No published signals yet. Open any coin or run "BTC AI Debate" to verify and publish institutional signals.'
                )}
              </p>
            ) : (
              <div className="space-y-2.5">
                {activeSignals.map((sig) => (
                  <button
                    key={sig.signalId}
                    type="button"
                    onClick={() => onOpenCoin(sig.symbol)}
                    className="w-full text-left rounded-lg border border-stone-800 bg-[#0A0908] p-3 hover:border-stone-700 transition-colors"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-stone-100">
                        {sig.symbol} · {sig.timeframe}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          sig.direction === 'LONG'
                            ? 'text-emerald-400'
                            : sig.direction === 'SHORT'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {sig.direction} ({sig.qualityTier})
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-stone-400 font-mono tabular-nums">
                      <span>{t('Tin cậy:', 'Confidence:')} {sig.confidenceScore}/100 · R:R {sig.riskReward}</span>
                      <span>
                        {td(sig.status)} · {fmtShortDateTime(sig.detectedAt)} ({fmtRelTime(sig.detectedAt)})
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
            <div className="flex items-center gap-2 mb-3">
              <Newspaper className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Tin tức & Sự kiện Mới nhất', 'Latest News & Catalysts')}
              </h3>
            </div>
            {news.length === 0 ? (
              <p className="text-xs text-stone-400">{t('Chưa có tin tức mới từ nguồn RSS.', 'No recent RSS news items.')}</p>
            ) : (
              <div className="space-y-2.5">
                {news.slice(0, 4).map((n) => (
                  <a
                    key={n.id}
                    href={n.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-lg border border-stone-800/80 bg-[#0A0908] p-2.5 hover:border-stone-700 transition-colors"
                  >
                    <div className="text-xs font-medium text-stone-200 line-clamp-2">{n.title}</div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-stone-400">
                      <span
                        className={
                          n.impact === 'TÍCH CỰC'
                            ? 'text-emerald-400'
                            : n.impact === 'TIÊU CỰC'
                            ? 'text-rose-400'
                            : 'text-stone-400'
                        }
                      >
                        {td(n.impact)}
                      </span>
                      <span>·</span>
                      <span>{n.category}</span>
                      <span>·</span>
                      <span className="font-mono">
                        {n.ageMinutes} {t('phút trước', 'min ago')}
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
