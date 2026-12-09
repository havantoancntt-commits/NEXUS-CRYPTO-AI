import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bell, Cpu, Crosshair, Layers, ShieldAlert, Zap } from 'lucide-react';
import { applyLiveTickToCandles } from '../engine/candlestick';
import { selectMatchingDebate } from '../engine/liveStateSync';
import { OrderBookMicrostructureAnalysis } from '../engine/orderbookDepth';
import {
  AnalysisMode,
  CoinQualityAssessment,
  CvdAndLiquidationOverview,
  DataQualityReport,
  DebateSession,
  GlobalMarketOverview,
  LiquidityMetrics,
  LiquiditySweepDetection,
  MacroContextSummary,
  MarketTicker,
  NewsItem,
  OHLCV,
  OrderBookSnapshot,
  OrderBookWallPersistenceReport,
  QuantMetrics,
  ScannerRow,
  TechnicalMetrics,
  Timeframe,
  TradingSignal,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';
import { fetchJsonSafe } from '../utils/api';
import { CandlestickChart } from './CandlestickChart';
import { CoinSearchPicker } from './CoinSearchPicker';
import { DerivativesCvdLiquidationPanel } from './DerivativesCvdLiquidationPanel';
import { LongTermRegressionPanel } from './LongTermRegressionPanel';
import { OrderBookMicrostructurePanel } from './OrderBookMicrostructurePanel';
import { PaperOrderDraft } from './PaperTradingView';
import { PriceAlertDraft } from './PriceAlertsManagerView';
import { QuantIntelligenceMatrix } from './QuantIntelligenceMatrix';
import { QuantumIntelligenceLab } from './QuantumIntelligenceLab';
import { PriceForecastD3Chart } from './PriceForecastD3Chart';
import { VolatilityForecastD3Chart } from './VolatilityForecastD3Chart';

interface CoinDeepData {
  ticker: MarketTicker;
  timeframe: Timeframe;
  higherTimeframe: Timeframe;
  candles: OHLCV[];
  orderBook: OrderBookSnapshot | null;
  microstructure?: OrderBookMicrostructureAnalysis | null;
  primaryTech: TechnicalMetrics;
  higherTech?: TechnicalMetrics;
  quant: QuantMetrics;
  liquidity: LiquidityMetrics;
  global: GlobalMarketOverview;
  macroContext?: MacroContextSummary | null;
  cvdLiquidation?: CvdAndLiquidationOverview | null;
  preliminarySignal: TradingSignal;
  coinQuality?: CoinQualityAssessment | null;
  relevantNews: NewsItem[];
  dataQuality: DataQualityReport;
}

interface CoinAnalysisViewProps {
  symbol: string;
  livePrice?: number;
  priceMap?: Record<string, number>;
  scannerRows?: ScannerRow[];
  onBack: () => void;
  onRunAgentAnalysis: (symbol: string, timeframe: Timeframe, mode: AnalysisMode) => Promise<DebateSession | null>;
  isAnalyzing: boolean;
  latestDebate: DebateSession | null;
  debates?: DebateSession[];
  onOpenDebateTab: () => void;
  onOpenPaperTrade?: (draft: PaperOrderDraft) => void;
  onOpenPriceAlert?: (draft: PriceAlertDraft) => void;
}

const POPULAR_COINS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT', 'DOGEUSDT'];
const TIMEFRAMES: Timeframe[] = ['15m', '30m', '1h', '4h', '1d'];

export const CoinAnalysisView: React.FC<CoinAnalysisViewProps> = ({
  symbol,
  livePrice,
  priceMap,
  scannerRows,
  onBack,
  onRunAgentAnalysis,
  isAnalyzing,
  latestDebate,
  debates,
  onOpenDebateTab,
  onOpenPaperTrade,
  onOpenPriceAlert,
}) => {
  const { t, td, fmtFullDateTime, fmtRelTime, fmtSession } = useLocale();
  const [activeSymbol, setActiveSymbol] = useState(symbol);
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [data, setData] = useState<CoinDeepData | null>(null);
  const [liveWallPersistence, setLiveWallPersistence] = useState<OrderBookWallPersistenceReport | null>(null);
  const [liveLiquiditySweep, setLiveLiquiditySweep] = useState<LiquiditySweepDetection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveSymbol(symbol);
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLiveWallPersistence(null);
    setLiveLiquiditySweep(null);
    fetchJsonSafe<CoinDeepData>(
      `/api/market/coin/${activeSymbol}?timeframe=${timeframe}`,
      undefined,
      'Không thể tải dữ liệu phân tích coin'
    )
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLiveWallPersistence(res.microstructure?.wallPersistence ?? null);
          setLiveLiquiditySweep(res.microstructure?.liquiditySweep ?? res.preliminarySignal?.liquiditySweepEvent ?? null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Lỗi kết nối');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, timeframe]);

  const liveScannerTicker = useMemo(
    () => scannerRows?.find((r) => r.ticker.symbol === activeSymbol)?.ticker ?? null,
    [scannerRows, activeSymbol]
  );

  const effectivePrice = useMemo(() => {
    const mapped = priceMap?.[activeSymbol];
    if (typeof mapped === 'number' && Number.isFinite(mapped) && mapped > 0) {
      return mapped;
    }
    if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0 && activeSymbol === symbol) {
      return livePrice;
    }
    if (liveScannerTicker && liveScannerTicker.price > 0) {
      return liveScannerTicker.price;
    }
    return data?.ticker.price ?? 0;
  }, [data, livePrice, priceMap, activeSymbol, symbol, liveScannerTicker]);

  const synced24hChangePct = liveScannerTicker?.priceChange24hPct ?? data?.ticker.priceChange24hPct ?? 0;
  const synced24hVolume = Math.max(data?.ticker.volume24hQuote ?? 0, liveScannerTicker?.volume24hQuote ?? 0);

  const matchedDebate = useMemo(() => {
    const pool = debates && debates.length > 0 ? debates : latestDebate ? [latestDebate] : [];
    return selectMatchingDebate({
      debates: pool,
      symbol: activeSymbol,
      timeframe,
      currentPrice: effectivePrice,
    });
  }, [debates, latestDebate, activeSymbol, timeframe, effectivePrice]);

  const activeSignal = useMemo(() => {
    return matchedDebate ? matchedDebate.finalSignal : data?.preliminarySignal ?? null;
  }, [matchedDebate, data]);

  const syncedCandles = useMemo(() => {
    if (!data) return [];
    if (effectivePrice > 0 && data.candles.length > 0) {
      return applyLiveTickToCandles(data.candles, effectivePrice, timeframe);
    }
    return data.candles;
  }, [data, effectivePrice, timeframe]);

  return (
    <div className="space-y-5">
      {/* Header & Quick Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#12100E] px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800 min-h-[42px]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('Quay lại', 'Back')}</span>
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <h2 className="text-lg font-bold text-stone-100">
                {t(`Phân tích Chuyên sâu ${activeSymbol}`, `Deep Analysis · ${activeSymbol}`)}
              </h2>
              {data?.coinQuality && (
                <span
                  data-testid="coin-quality-verdict"
                  className={`text-xs font-mono tabular-nums font-semibold ${
                    data.coinQuality.verdict === 'COIN RÁC'
                      ? 'text-rose-400'
                      : data.coinQuality.verdict === 'CẢNH BÁO RỦI RO'
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  · {t('Chất lượng', 'Quality')} {data.coinQuality.score}/100 ({td(data.coinQuality.verdict)})
                </span>
              )}
            </div>
            <p className="text-xs text-stone-400">
              {data?.dataQuality
                ? `${t('Nguồn', 'Source')}: ${data.dataQuality.source} · ${t('Trễ', 'Latency')} ${data.dataQuality.latencyMs}ms · ${t(
                    'Độ đầy đủ',
                    'Completeness'
                  )} ${data.dataQuality.completenessPct}% · ${t('Cập nhật', 'Updated')} ${fmtFullDateTime(data.dataQuality.fetchedAt)}`
                : t('Đang nạp dữ liệu đa khung thời gian', 'Loading multi-timeframe market feeds')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
            {POPULAR_COINS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setActiveSymbol(c)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-medium whitespace-nowrap shrink-0 min-h-[36px] ${
                  activeSymbol === c
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'bg-[#12100E] border border-stone-800 text-stone-400 hover:text-stone-100'
                }`}
              >
                {c.replace('USDT', '')}
              </button>
            ))}
          </div>
          <CoinSearchPicker
            value={activeSymbol}
            onChange={setActiveSymbol}
            priceMap={priceMap}
            align="right"
            compact
            testId="coin-search-picker"
            className="w-[180px] sm:w-[210px] shrink-0"
          />
        </div>
      </div>

      {loading && (
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-8 text-center text-sm text-stone-400">
          {t(
            `Đang tải nến lịch sử, sổ lệnh và tính toán chỉ báo định lượng cho ${activeSymbol}...`,
            `Loading OHLCV history, order book & quantitative indicators for ${activeSymbol}...`
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {!loading && data && (
        <>
          {/* Ticker + Derivatives Top Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-xs text-stone-400">{t('Giá hiện tại', 'Spot Price')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-50">
                {formatPrice(effectivePrice)}
              </div>
              <div
                className={`text-xs font-mono tabular-nums ${
                  synced24hChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(synced24hChangePct)} (24h)
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-xs text-stone-400">Volume 24h</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {formatCompactUsd(synced24hVolume)}
              </div>
              <div className="text-xs text-stone-400 font-mono">
                Spread {(data.ticker.spreadPct ?? 0).toFixed(3)}%
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-xs text-stone-400">Funding Rate</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">
                {data.ticker.fundingRate !== undefined
                  ? `${(data.ticker.fundingRate * 100).toFixed(4)}%`
                  : 'N/A'}
              </div>
              <div className="text-xs text-stone-400">
                {data.ticker.fundingRate !== undefined && data.ticker.fundingRate > 0.0005
                  ? t('Long đông đúc', 'Crowded Longs')
                  : t('Cân bằng', 'Balanced')}
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-xs text-stone-400">Open Interest</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {data.ticker.openInterestUsd ? formatCompactUsd(data.ticker.openInterestUsd) : 'N/A'}
              </div>
              <div className="text-xs text-stone-400 font-mono">
                L/S Ratio: {data.ticker.longShortRatio ? data.ticker.longShortRatio.toFixed(2) : '—'}
              </div>
            </div>

            <div className="col-span-2 md:col-span-1 rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-xs text-stone-400">{t('Sổ lệnh (Bid/Ask)', 'Order Book (Bid/Ask)')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {data.orderBook ? `${data.orderBook.bidImbalancePct}% ${t('Mua', 'Bid')}` : 'N/A'}
              </div>
              <div className="text-xs text-stone-400">
                {data.orderBook
                  ? `Bid ${formatPrice(data.orderBook.bestBid)}`
                  : t('Không có Order Book', 'No Order Book')}
              </div>
            </div>
          </div>

          {data.coinQuality && data.coinQuality.verdict !== 'ĐẠT CHUẨN' && (
            <div
              data-testid="coin-quality-warning-banner"
              className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                data.coinQuality.isJunk
                  ? 'border-rose-500/45 bg-rose-950/20 text-rose-100'
                  : 'border-amber-500/40 bg-amber-950/15 text-amber-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldAlert
                    className={`w-4 h-4 shrink-0 ${
                      data.coinQuality.isJunk ? 'text-rose-400' : 'text-amber-400'
                    }`}
                  />
                  <span>
                    {data.coinQuality.isJunk
                      ? t(
                          `Cảnh báo Anti-Junk AI: ${activeSymbol} bị phân loại COIN RÁC (${data.coinQuality.score}/100)`,
                          `Anti-Junk AI Warning: ${activeSymbol} classified as JUNK COIN (${data.coinQuality.score}/100)`
                        )
                      : t(
                          `Lưu ý thanh khoản & cấu trúc: ${activeSymbol} (${data.coinQuality.score}/100 · ${data.coinQuality.verdict})`,
                          `Liquidity & Structure Advisory: ${activeSymbol} (${data.coinQuality.score}/100 · ${td(data.coinQuality.verdict)})`
                        )}
                  </span>
                </div>
                {data.coinQuality.flags.length > 0 && (
                  <span className="font-mono text-[11px] opacity-90">
                    {data.coinQuality.flags.map((fl) => td(fl)).join(' · ')}
                  </span>
                )}
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px] opacity-90">
                {data.coinQuality.reasonsVi.map((reason, idx) => (
                  <li key={idx}>{td(reason)}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Timeframe & AI Analysis Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-800 bg-[#12100E] p-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-stone-400 mr-1">{t('Khung thời gian:', 'Timeframe:')}</span>
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono font-semibold min-h-[38px] ${
                    timeframe === tf ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'bg-[#0A0908] text-stone-300 hover:bg-stone-800'
                  }`}
                >
                  {tf.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => onRunAgentAnalysis(activeSymbol, timeframe, 'quick_scan')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50 min-h-[42px]"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Quick Scan</span>
              </button>
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => onRunAgentAnalysis(activeSymbol, timeframe, 'deep_analysis')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-300 hover:bg-amber-400/20 disabled:opacity-50 min-h-[42px]"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Deep Analysis</span>
              </button>
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={async () => {
                  const res = await onRunAgentAnalysis(activeSymbol, timeframe, 'full_debate');
                  if (res) onOpenDebateTab();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
              >
                <Cpu className="w-4 h-4" />
                <span>
                  {isAnalyzing
                    ? t('15 Agents đang tranh luận...', '15 Agents debating...')
                    : t('Tranh luận 7 vòng', '7-Round AI Debate')}
                </span>
              </button>
            </div>
          </div>

          {/* Chart + Signal & Risk Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8">
              <CandlestickChart
                candles={syncedCandles}
                signal={activeSignal}
                symbol={activeSymbol}
                timeframe={timeframe}
                livePrice={effectivePrice}
                vwap={data.primaryTech.vwap}
                supportLevels={data.primaryTech.supportLevels}
                resistanceLevels={data.primaryTech.resistanceLevels}
                liquidationClusters={data.cvdLiquidation?.liquidation.clusters}
                liquiditySweep={liveLiquiditySweep ?? activeSignal?.liquiditySweepEvent ?? null}
                onCreatePriceAlert={
                  onOpenPriceAlert
                    ? (target) => {
                        const isSupport = target.role === 'SUPPORT' || target.price < effectivePrice;
                        onOpenPriceAlert({
                          symbol: activeSymbol,
                          condition: isSupport ? 'BELOW' : 'ABOVE',
                          targetPrice: target.price,
                          suggestedSide: isSupport ? 'LONG' : 'SHORT',
                          note: `${target.label} (${timeframe})`,
                        });
                      }
                    : undefined
                }
              />
            </div>

            <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
                <span className="text-sm font-semibold text-stone-100">
                  {t('Định giá Tín hiệu & Risk Gate', 'Signal Valuation & Risk Gate')}
                </span>
                {activeSignal && (
                  <span
                    className={`font-mono text-sm font-bold ${
                      activeSignal.direction === 'LONG'
                        ? 'text-emerald-400'
                        : activeSignal.direction === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {activeSignal.direction} · {activeSignal.qualityTier}
                  </span>
                )}
              </div>

              {activeSignal && (
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-stone-400">
                    <span>{t('Phát hiện:', 'Detected:')} {fmtFullDateTime(activeSignal.detectedAt)}</span>
                    <span>
                      {fmtRelTime(activeSignal.detectedAt)} · {fmtSession(activeSignal.detectedAt)}
                    </span>
                  </div>
                  {(activeSignal.candleConfirmationStatus || data.dataQuality.candleConfirmationStatus) && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-stone-400">
                      <span>{t('Trạng thái nến phân tích:', 'Analysis Bar Status:')}</span>
                      <span
                        className={
                          (activeSignal.candleConfirmationStatus ?? data.dataQuality.candleConfirmationStatus) === 'CLOSED_CANDLE'
                            ? 'text-emerald-400 font-semibold'
                            : 'text-amber-300 font-semibold'
                        }
                      >
                        {(activeSignal.candleConfirmationStatus ?? data.dataQuality.candleConfirmationStatus) === 'CLOSED_CANDLE'
                          ? t('NẾN ĐÃ ĐÓNG', 'CLOSED CANDLE')
                          : t('PREVIEW_ONLY (KHÔNG GIAO DỊCH)', 'PREVIEW_ONLY (NON-ACTIONABLE)')}
                      </span>
                    </div>
                  )}
                  {activeSignal.previewDirection && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-amber-300/90">
                      <span>{t('Xu hướng nến mở (Tham khảo):', 'Open-Bar Preview Bias:')}</span>
                      <span className="font-semibold">{activeSignal.previewDirection} · NON-ACTIONABLE</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] font-mono text-stone-400">
                    <span>{t('Hiệu chuẩn mô hình:', 'Calibration Status:')}</span>
                    <span className={activeSignal.isModelCalibrated ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                      {activeSignal.isModelCalibrated && activeSignal.calibratedWinProbabilityPct != null
                        ? `CALIBRATED OOS (${activeSignal.calibratedWinProbabilityPct}%)`
                        : 'NOT CALIBRATED'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                    <div className="rounded-lg bg-[#0A0908] p-2.5 border border-stone-800">
                      <div className="text-stone-400 text-[11px]">Confidence Score</div>
                      <div className="text-base font-bold text-amber-300">{activeSignal.confidenceScore}/100</div>
                    </div>
                    <div className="rounded-lg bg-[#0A0908] p-2.5 border border-stone-800">
                      <div className="text-stone-400 text-[11px]">{t('Net R:R (sau phí)', 'Net R:R (post-cost)')}</div>
                      <div className="text-base font-bold text-stone-100">1 : {activeSignal.riskReward}</div>
                      {activeSignal.grossRiskReward !== undefined && (
                        <div className="text-[10px] text-stone-400">
                          Gross 1:{activeSignal.grossRiskReward}
                          {activeSignal.estimatedCostPct !== undefined ? ` · Cost ${activeSignal.estimatedCostPct}%` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded-lg bg-[#0A0908] p-3 border border-stone-800 font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-stone-400">Entry Zone</span>
                      <span className="text-stone-100">
                        {formatPrice(activeSignal.entryZone.min)} – {formatPrice(activeSignal.entryZone.max)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-rose-400">Stop Loss</span>
                      <span className="text-rose-300">{formatPrice(activeSignal.stopLoss)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-emerald-400">Take Profit 1</span>
                      <span className="text-emerald-300">{formatPrice(activeSignal.takeProfit1)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-emerald-400">Take Profit 2 / 3</span>
                      <span className="text-emerald-300">
                        {formatPrice(activeSignal.takeProfit2)} / {formatPrice(activeSignal.takeProfit3)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                    <div className="flex items-center gap-1.5 font-semibold text-stone-200">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                      <span>Risk Gate: {td(activeSignal.riskGateVerdict)}</span>
                    </div>
                    <p className="mt-1 text-stone-400 leading-relaxed">{td(activeSignal.riskGateNotes)}</p>
                  </div>

                  <div className="text-[11px] text-amber-300/90 leading-relaxed">
                    {td(activeSignal.calibrationNotice)}
                  </div>

                  <div className="flex flex-col gap-2">
                    {onOpenPaperTrade && (
                      <button
                        type="button"
                        onClick={() => {
                          const isDir = activeSignal.direction === 'LONG' || activeSignal.direction === 'SHORT';
                          onOpenPaperTrade({
                            symbol: activeSymbol,
                            side: activeSignal.direction === 'SHORT' ? 'SHORT' : 'LONG',
                            ...(isDir
                              ? {
                                  stopLoss: activeSignal.stopLoss,
                                  takeProfit1: activeSignal.takeProfit1,
                                  takeProfit2: activeSignal.takeProfit2,
                                }
                              : {}),
                            signalId: activeSignal.signalId,
                          });
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-semibold text-white min-h-[40px]"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>{t('Vào lệnh Mô phỏng', 'Open Paper Trade')}</span>
                      </button>
                    )}

                    {onOpenPriceAlert && (
                      <button
                        type="button"
                        onClick={() => {
                          const isDir = activeSignal.direction === 'LONG' || activeSignal.direction === 'SHORT';
                          onOpenPriceAlert({
                            symbol: activeSymbol,
                            condition: isDir ? 'CROSS_ENTRY_ZONE' : 'BELOW',
                            zoneMin: activeSignal.entryZone.min,
                            zoneMax: activeSignal.entryZone.max,
                            targetPrice: effectivePrice * 0.985,
                            suggestedSide: activeSignal.direction === 'SHORT' ? 'SHORT' : 'LONG',
                            note: t(
                              `Theo dõi vùng vào lệnh ${activeSymbol} (${timeframe})`,
                              `Watch entry zone for ${activeSymbol} (${timeframe})`
                            ),
                          });
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-400/20 px-3 py-2 text-xs font-semibold text-amber-300 min-h-[38px]"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>{t('Đặt ngưỡng cảnh báo giá', 'Set Price Alert')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Spot vs Perpetual CVD Divergence & Liquidation Cluster Map */}
          <DerivativesCvdLiquidationPanel
            symbol={activeSymbol}
            data={data.cvdLiquidation}
          />

          {/* Short-Term AI Agent Price Forecast (D3.js + Historical Data) */}
          <PriceForecastD3Chart
            symbol={activeSymbol}
            timeframe={timeframe}
            livePrice={effectivePrice}
            onOpenPriceAlert={onOpenPriceAlert}
          />

          {/* Long-Term Monthly / Yearly Linear Regression Trend Forecast */}
          <LongTermRegressionPanel
            symbol={activeSymbol}
            livePrice={effectivePrice}
            priceMap={priceMap}
          />

          {/* D3.js 24h Volatility Forecast for activeSymbol */}
          <VolatilityForecastD3Chart
            symbol={activeSymbol}
            livePrice={effectivePrice}
            priceMap={priceMap}
            embedded
          />

          {/* Technical, Quant, Smart Money Breakdowns */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 text-xs space-y-2">
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Phân tích Kỹ thuật & Đa khung', 'Multi-Timeframe Technicals')}
              </h3>
              <div className="flex justify-between">
                <span className="text-stone-400">{t(`Cấu trúc (${timeframe})`, `Structure (${timeframe})`)}</span>
                <span className="font-mono text-stone-100">{td(data.primaryTech.structure)}</span>
              </div>
              {data.higherTech && (
                <div className="flex justify-between">
                  <span className="text-stone-400">{t(`Khung lớn (${data.higherTimeframe})`, `HTF (${data.higherTimeframe})`)}</span>
                  <span className="font-mono text-amber-300">{td(data.higherTech.structure)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-stone-400">RSI (14) / ADX (14)</span>
                <span className="font-mono text-stone-100">
                  {data.primaryTech.indicatorReadiness?.rsi14 === false ? 'NOT READY' : data.primaryTech.rsi14.toFixed(1)} /{' '}
                  {data.primaryTech.indicatorReadiness?.adx14 === false ? 'NOT READY' : data.primaryTech.adx14.toFixed(1)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">VWAP / ATR%</span>
                <span className="font-mono text-stone-100">
                  {formatPrice(data.primaryTech.sessionVwap ?? data.primaryTech.vwap)} / {data.primaryTech.atrPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">EMA (200)</span>
                <span className={`font-mono ${data.primaryTech.ema200Ready ? 'text-stone-100' : 'text-amber-300'}`}>
                  {data.primaryTech.ema200Ready
                    ? formatPrice(data.primaryTech.ema200)
                    : t('NOT READY (<200 nến)', 'NOT READY (<200 bars)')}
                </span>
              </div>
              {data.primaryTech.stochastic && (
                <div className="flex justify-between">
                  <span className="text-stone-400">Stoch %K/%D · MFI(14)</span>
                  <span className="font-mono text-stone-100">
                    {data.primaryTech.indicatorReadiness?.stochastic === false
                      ? 'NOT READY'
                      : `${data.primaryTech.stochastic.k}/${data.primaryTech.stochastic.d}`}{' '}
                    ·{' '}
                    {data.primaryTech.indicatorReadiness?.mfi14 === false
                      ? 'NOT READY'
                      : data.primaryTech.mfi14 ?? 'NOT READY'}
                  </span>
                </div>
              )}
              {data.primaryTech.volumeProfile && (
                <div className="flex justify-between">
                  <span className="text-stone-400">
                    {t('Volume Profile POC (Xấp xỉ OHLCV)', 'Volume Profile POC (Approx.)')}
                  </span>
                  <span className={`font-mono ${data.primaryTech.volumeProfile.ready === false ? 'text-amber-300' : 'text-amber-300'}`}>
                    {data.primaryTech.volumeProfile.ready === false || data.primaryTech.volumeProfile.status === 'NOT_READY'
                      ? 'NOT READY (No Volume)'
                      : formatPrice(data.primaryTech.volumeProfile.poc)}
                  </span>
                </div>
              )}
              {data.primaryTech.notReadyIndicators && data.primaryTech.notReadyIndicators.length > 0 && (
                <div className="text-[11px] font-mono text-amber-300/90">
                  NOT READY: {data.primaryTech.notReadyIndicators.join(', ')}
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-stone-400">BOS / CHoCH</span>
                <span className="font-mono text-stone-100">
                  {td(data.primaryTech.bosDetected)} / {td(data.primaryTech.chochDetected)}
                </span>
              </div>
              <div className="pt-1 text-stone-300">
                {t('Mẫu nến:', 'Pattern:')} {td(data.primaryTech.candlestickPattern)}
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 text-xs space-y-2">
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Phân tích Định lượng (Quant)', 'Quantitative Metrics')}
              </h3>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Cỡ mẫu nến', 'Candle Sample')}</span>
                <span className="font-mono text-stone-100">
                  {data.quant.sampleSize} {t('nến', 'bars')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Biến động năm hóa', 'Annualized Vol')}</span>
                <span className="font-mono text-stone-100">{data.quant.annualizedVolatilityPct}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Sharpe / Sortino</span>
                <span className="font-mono text-stone-100">
                  {data.quant.sharpeEstimate} / {data.quant.sortinoEstimate}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Momentum / MeanRev Z</span>
                <span className="font-mono text-stone-100">
                  {data.quant.momentumZScore} / {data.quant.meanReversionZScore}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Tần suất tiếp diễn (Hist.)', 'Trend Continuation Freq.')}</span>
                <span className="font-mono text-amber-300 text-right">
                  {t('Tăng', 'Bull')} {data.quant.historicalBullContinuationProb}% · {t('Giảm', 'Bear')}{' '}
                  {data.quant.historicalBearContinuationProb}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Kỳ vọng Chiến lược (EV)', 'Strategy Expectancy (EV)')}</span>
                <span className="font-mono text-amber-300 text-right">
                  {data.quant.expectedValueR !== null
                    ? `${data.quant.expectedValueR}R`
                    : 'N/A (Unverified)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Hiệu chuẩn OOS', 'OOS Calibration')}</span>
                <span className={`font-mono ${data.quant.isCalibrated ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {data.quant.isCalibrated && data.quant.calibratedProbabilityPct != null
                    ? `${data.quant.calibratedProbabilityPct}% (CALIBRATED)`
                    : 'NOT CALIBRATED'}
                </span>
              </div>
              {data.quant.bullContinuationCi95 && (
                <div className="flex justify-between text-[11px]">
                  <span className="text-stone-400">
                    Wilson 95% CI ({td(data.quant.continuationStatus ?? 'READY')})
                  </span>
                  <span className="font-mono text-stone-300">
                    [{data.quant.bullContinuationCi95[0]}%–{data.quant.bullContinuationCi95[1]}%] (n={data.quant.continuationSampleCount ?? 0})
                  </span>
                </div>
              )}
              <div className="pt-1 text-stone-400">
                {t('Trạng thái:', 'Regime:')} {td(data.quant.volatilityRegime)}
              </div>
            </div>

            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 text-xs space-y-2">
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Smart Money & Thanh khoản', 'Smart Money & Liquidity')}
              </h3>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Quét thanh khoản', 'Liquidity Sweep')}</span>
                <span className="font-mono text-stone-100">{td(data.liquidity.liquiditySweep)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Cảnh báo Bẫy giá', 'Trap Risk')}</span>
                <span className="font-mono text-amber-300">{td(data.liquidity.trapRisk)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Buy-side Pools</span>
                <span className="font-mono text-stone-200">
                  {data.liquidity.buySidePools.slice(0, 2).map((p) => formatPrice(p)).join(', ') || '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Sell-side Pools</span>
                <span className="font-mono text-stone-200">
                  {data.liquidity.sellSidePools.slice(0, 2).map((p) => formatPrice(p)).join(', ') || '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">{t('Order Block gần nhất', 'Nearest Order Block')}</span>
                <span className="font-mono text-stone-200">
                  {data.liquidity.nearestOrderBlock
                    ? `${data.liquidity.nearestOrderBlock.type} (${formatPrice(data.liquidity.nearestOrderBlock.low)})`
                    : t('Chưa rõ', 'None')}
                </span>
              </div>
            </div>
          </div>

          <OrderBookMicrostructurePanel
            symbol={activeSymbol}
            timeframe={timeframe}
            currentPrice={effectivePrice || data.ticker.price}
            orderBook={data.orderBook}
            initialWallPersistence={data.microstructure?.wallPersistence ?? null}
            initialLiquiditySweep={data.microstructure?.liquiditySweep ?? activeSignal?.liquiditySweepEvent ?? null}
            onMicrostructureUpdate={(payload) => {
              setLiveWallPersistence(payload.wallPersistence);
              setLiveLiquiditySweep(payload.liquiditySweep);
            }}
          />

          <QuantIntelligenceMatrix
            quant={data.quant}
            symbol={activeSymbol}
            currentPrice={effectivePrice || data.ticker.price}
          />

          <QuantumIntelligenceLab
            candles={syncedCandles}
            symbol={activeSymbol}
            timeframe={timeframe}
            currentPrice={effectivePrice || data.ticker.price}
            initialDecisionGate={matchedDebate?.decisionGate}
          />
        </>
      )}
    </div>
  );
};
