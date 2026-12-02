import React from 'react';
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
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  AlertEvent,
  DataQualityReport,
  DebateSession,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  ScannerRow,
  TradingSignal,
} from '../engine/types';
import { formatCompactUsd, formatPct, formatPrice, formatRelativeTimeVi, formatShortDateTimeVi } from '../utils/format';
import { AiNewsDigestPanel } from './AiNewsDigestPanel';
import { AlgorithmicAlphaRadarPanel } from './AlgorithmicAlphaRadarPanel';
import { CorrelationMatrixRechartsPanel } from './CorrelationMatrixRechartsPanel';
import { LongTermRegressionPanel } from './LongTermRegressionPanel';
import { MacroInstitutionalPanel } from './MacroInstitutionalPanel';
import { MarketSentimentAiPanel } from './MarketSentimentAiPanel';
import { NewsSentimentDashboardPanel } from './NewsSentimentDashboardPanel';
import { NexusCommandBriefingPanel } from './NexusCommandBriefingPanel';
import { OnChainFlowPanel } from './OnChainFlowPanel';
import { PriceFlashValue } from './PriceFlashValue';
import { RealtimeCandlestickD3Chart } from './RealtimeCandlestickD3Chart';
import { VolatilityAnalysisRechartsPanel } from './VolatilityAnalysisRechartsPanel';
import { VolatilityForecastD3Chart } from './VolatilityForecastD3Chart';

interface DashboardViewProps {
  btcTicker: MarketTicker | null;
  ethTicker: MarketTicker | null;
  priceMap: Record<string, number>;
  global: GlobalMarketOverview | null;
  regime: MarketRegimeResult | null;
  dataQuality?: DataQualityReport | null;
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
  const topOpportunities = [...scannerRows]
    .filter((r) => !r.coinQuality?.isJunk)
    .sort((a, b) => b.confidenceEstimate - a.confidenceEstimate)
    .slice(0, 6);

  const activeSignals = signals.slice(0, 4);
  const unackAlerts = alerts.filter((a) => !a.acknowledged).length;

  return (
    <div className="space-y-6">
      {/* Market Overview Strip */}
      <section aria-label="Tổng quan thị trường">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-stone-100">Tổng quan Thị trường & Chế độ Vận hành</h2>
            <p className="text-xs text-stone-400">
              {dataQuality || global?.dataQuality
                ? `Nguồn: ${dataQuality?.source ?? global?.dataQuality.source} · ${
                    (dataQuality?.streamMode ?? global?.dataQuality.streamMode) === 'WEBSOCKET_SSE'
                      ? 'Luồng WebSocket Thời gian thực'
                      : 'Chế độ REST SWR'
                  } · Trễ ${dataQuality?.latencyMs ?? global?.dataQuality.latencyMs}ms · Độ đầy đủ ${
                    dataQuality?.completenessPct ?? global?.dataQuality.completenessPct
                  }%`
                : 'Đang đồng bộ dữ liệu đa sàn thời gian thực'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {global?.dataQuality.status === 'ERROR' && (
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
                <AlertTriangle className="w-4 h-4" />
                <span>Cảnh báo gián đoạn nguồn dữ liệu</span>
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
                <span>Tìm nhanh</span>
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
              <span className="font-mono whitespace-nowrap text-[11px] sm:text-xs">{btcTicker?.fundingRate !== undefined ? `FR ${(btcTicker.fundingRate * 100).toFixed(3)}%` : 'Spot'}</span>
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
              <span className="font-mono whitespace-nowrap text-[11px] sm:text-xs">ETH.D {global ? `${global.ethDominance}%` : '—'}</span>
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
            </div>
          </button>

          {/* Total Market Cap & Dominance */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">Tổng Vốn hóa</span>
              <span className="font-mono whitespace-nowrap text-[11px] sm:text-xs">BTC.D {global ? `${global.btcDominance}%` : '—'}</span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              {global && global.totalMarketCapUsd > 0 ? formatCompactUsd(global.totalMarketCapUsd) : 'Chưa có'}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs font-mono tabular-nums text-stone-400 truncate">
              Total3: {global && global.total3MarketCapUsd > 0 ? formatCompactUsd(global.total3MarketCapUsd) : '—'} · Độ rộng {advancingPct}%
            </div>
          </div>

          {/* Fear & Greed + Volatility */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5 sm:p-4 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 text-xs text-stone-400">
              <span className="truncate">Tâm lý & Altcoin</span>
              <span className="font-mono whitespace-nowrap text-[11px] sm:text-xs">AltScore {global?.altcoinSeasonScore ?? 0}/100</span>
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-50">
              {global?.fearGreedValue !== null && global?.fearGreedValue !== undefined
                ? `${global.fearGreedValue}/100`
                : 'N/A'}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs text-amber-300 truncate">
              {global?.fearGreedLabel || 'Chưa kết nối chỉ số'}
            </div>
          </div>
        </div>
      </section>

      {/* D3.js Real-time Candlestick Chart */}
      <RealtimeCandlestickD3Chart
        priceMap={priceMap}
        btcTicker={btcTicker}
        ethTicker={ethTicker}
        scannerRows={scannerRows}
        onOpenCoin={onOpenCoin}
      />

      {/* Proprietary 6-Pillar NEXUS Alpha Command Briefing */}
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

      {/* Market Regime & AI Intelligence Command Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Compass className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-semibold text-stone-100">
                Nhận diện Chế độ Thị trường (Market Regime)
              </h3>
            </div>
            <span className="text-xs font-mono font-semibold text-amber-300">
              {regime ? `${regime.riskAppetite} · Hệ số vốn ${regime.positionSizeMultiplier}x` : 'Đang phân tích'}
            </span>
          </div>

          {regime ? (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-lg font-bold text-stone-50">{regime.primaryRegime}</div>
                <div className="text-xs text-stone-400">{regime.volatilityState}</div>
              </div>
              <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">{regime.summaryVi}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {regime.factors.map((f) => (
                  <div
                    key={f.name}
                    className="flex items-center justify-between rounded-lg border border-stone-800/90 bg-[#0A0908] px-3 py-2 text-xs"
                  >
                    <span className="text-stone-400">{f.name}</span>
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        f.status === 'TÍCH CỰC'
                          ? 'text-emerald-400'
                          : f.status === 'CẢNH BÁO'
                          ? 'text-amber-400'
                          : 'text-stone-200'
                      }`}
                    >
                      {f.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-stone-400">Đang tính toán trạng thái thị trường...</div>
          )}
        </div>

        {/* AI Multi-Agent Status Panel */}
        <div className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-stone-800/80 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-semibold text-stone-100">Hệ thống 15 AI Agents</h3>
              </div>
              <span className="text-xs font-mono text-stone-400">{tickersCount} cặp quét</span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400">Phiên tranh luận đã lưu</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">{debates.length}</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400">Tín hiệu đang theo dõi</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">{signals.length}</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400">Cảnh báo chưa đọc</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">{unackAlerts}</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400">On-chain BTC</div>
                <div className="mt-1 text-sm font-semibold text-stone-200">
                  {global?.onChainConnected ? `${global.btcMempoolFastFeeSat ?? '—'} sat/vB` : 'Chưa nối'}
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
              <span>Chạy Tranh luận BTC</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3.5 py-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 transition-colors min-h-[44px]"
            >
              <span>Không gian 3D</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* AI Market Sentiment & Fear & Greed Synthesis */}
      <MarketSentimentAiPanel
        global={global}
        btcTicker={btcTicker}
        ethTicker={ethTicker}
        advancingPct={advancingPct}
        scannerRows={scannerRows}
        news={news}
      />

      {/* AI Daily News Digest (Top 5 Bullet Points) */}
      <AiNewsDigestPanel news={news} onNewsUpdated={onNewsUpdated} />

      {/* Dedicated News Headline Sentiment Analysis (-1.00 to +1.00) */}
      <NewsSentimentDashboardPanel news={news} onNewsUpdated={onNewsUpdated} />

      {/* D3.js 24h Volatility Index Forecast */}
      <VolatilityForecastD3Chart onSelectCoin={onOpenCoin} />

      {/* Long-Term Monthly / Yearly Linear Regression Forecast */}
      <LongTermRegressionPanel
        symbol="BTCUSDT"
        allowSymbolSwitch
        onOpenCoin={onOpenCoin}
      />

      {/* Recharts 24h Top Coins Price Standard Deviation Analysis */}
      <VolatilityAnalysisRechartsPanel scannerRows={scannerRows} onOpenCoin={onOpenCoin} />

      {/* Recharts Multi-Asset Correlation Matrix */}
      <CorrelationMatrixRechartsPanel scannerRows={scannerRows} onOpenCoin={onOpenCoin} />

      {/* Live On-Chain Exchange Flow, Stablecoin Supply & Whale Transfers */}
      <OnChainFlowPanel btcTicker={btcTicker} global={global} />

      {/* Institutional Macro (DXY / US10Y / S&P 500) & Spot ETF Flows */}
      <MacroInstitutionalPanel initialMacro={macro} onMacroUpdated={onMacroUpdated} />

      {/* Algorithmic Alpha Radar (Hurst, Kalman, Shannon Clarity, Half-Kelly) */}
      <AlgorithmicAlphaRadarPanel
        scannerRows={scannerRows}
        onOpenCoin={onOpenCoin}
        onQuickDebate={onQuickDebate}
      />

      {/* Top Scanner Opportunities & Latest Signals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Radar className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-semibold text-stone-100">Cơ hội Nổi bật từ Market Scanner</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              Xem toàn bộ ({scannerRows.length})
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
                    RSI {row.rsi14} · Xu hướng {row.trend1h} · Vol {formatCompactUsd(row.ticker.volume24hQuote)}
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
              <h3 className="text-base font-semibold text-stone-100">Tín hiệu Đã phát hành</h3>
              <button
                type="button"
                onClick={() => onNavigate('signals')}
                className="text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                Lịch sử & Hiệu suất
              </button>
            </div>
            {activeSignals.length === 0 ? (
              <p className="text-xs text-stone-400 py-4 leading-relaxed">
                Chưa có tín hiệu nào được lưu. Mở một đồng coin bất kỳ hoặc chạy &ldquo;Tranh luận BTC&rdquo; để hệ thống Multi-Agent kiểm định và phát hành tín hiệu thực.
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
                      <span>Tin cậy: {sig.confidenceScore}/100 · R:R {sig.riskReward}</span>
                      <span>
                        {sig.status} · {formatShortDateTimeVi(sig.detectedAt)} ({formatRelativeTimeVi(sig.detectedAt)})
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
              <h3 className="text-sm font-semibold text-stone-100">Tin tức & Sự kiện Mới nhất</h3>
            </div>
            {news.length === 0 ? (
              <p className="text-xs text-stone-400">Chưa có tin tức mới từ nguồn RSS.</p>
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
                        {n.impact}
                      </span>
                      <span>·</span>
                      <span>{n.category}</span>
                      <span>·</span>
                      <span className="font-mono">{n.ageMinutes} phút trước</span>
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
