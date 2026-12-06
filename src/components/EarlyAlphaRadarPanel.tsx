import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  BellOff,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Radio,
  ShieldAlert,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { EarlyAlphaLiveTickOverlay } from '../engine/earlyAlpha';
import {
  computeSmartEarlyWarnings,
  SmartEarlyWarningCategory,
  SmartEarlyWarningDeliveryMode,
  SmartEarlyWarningItem,
  SmartEarlyWarningPreferences,
  SmartEarlyWarningSnapshot,
  SmartTickSample,
} from '../engine/smartEarlyWarning';
import {
  AlertEvent,
  DataSourceHealth,
  EarlyAlphaSnapshot,
  MarketTicker,
  ScannerRow,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format';
import { CoinSearchPicker } from './CoinSearchPicker';
import { EarlyWarningImpulseMatrixChart } from './EarlyWarningImpulseMatrixChart';
import { RealtimeEarlyWarningStreamChart } from './RealtimeEarlyWarningStreamChart';

interface EarlyAlphaRadarPanelProps {
  earlyAlpha?: EarlyAlphaSnapshot | null;
  smartSnapshot?: SmartEarlyWarningSnapshot | null;
  tickBuffers?: Record<string, SmartTickSample[]>;
  scannerRows: ScannerRow[];
  priceMap?: Record<string, number>;
  liveTicks?: Record<string, EarlyAlphaLiveTickOverlay>;
  btcTicker?: MarketTicker | null;
  sourcesHealth?: DataSourceHealth[];
  earlyAlerts?: AlertEvent[];
  preferences?: SmartEarlyWarningPreferences;
  onUpdatePreferences?: (patch: Partial<SmartEarlyWarningPreferences>) => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onAckEarlyAlert?: (id?: string) => void;
  onOpenCoin: (symbol: string) => void;
  onQuickDebate: (symbol: string) => void;
}

type EarlyFilterMode = 'ALL' | 'LONG' | 'SHORT' | 'SQUEEZE_ACCUM' | 'ANOMALY';

const CATEGORY_LABELS: Record<SmartEarlyWarningCategory, { vi: string; en: string }> = {
  VELOCITY_ZSCORE_SURGE: { vi: 'Xung lực Z-Score', en: 'Z-Score Surge' },
  PRE_BREAKOUT_EXPANSION: { vi: 'Bứt phá sớm', en: 'Pre-Breakout' },
  SHORT_SQUEEZE_COIL: { vi: 'Nén Short Squeeze', en: 'Short Squeeze Coil' },
  STEALTH_SPOT_ACCUMULATION: { vi: 'Tích lũy Spot ngầm', en: 'Stealth Spot Accum.' },
  CROWDED_CONTANGO: { vi: 'Phái sinh quá tải', en: 'Crowded Contango' },
  DISTRIBUTION_FLUSH: { vi: 'Suy yếu / Xả đáy', en: 'Distribution Flush' },
  LIQUIDITY_ANOMALY: { vi: 'Khóa lệch liên sàn', en: 'Anomaly Guard' },
};

const DEFAULT_PREFS: SmartEarlyWarningPreferences = {
  minScore: 72,
  deliveryMode: 'INLINE_ONLY',
  anomalyGuardEnabled: true,
};

export const EarlyAlphaRadarPanel: React.FC<EarlyAlphaRadarPanelProps> = ({
  smartSnapshot = null,
  tickBuffers = {},
  scannerRows,
  priceMap = {},
  liveTicks,
  btcTicker,
  sourcesHealth,
  earlyAlerts = [],
  preferences = DEFAULT_PREFS,
  onUpdatePreferences,
  soundEnabled = true,
  onToggleSound,
  onAckEarlyAlert,
  onOpenCoin,
  onQuickDebate,
}) => {
  const { locale, t, td, fmtRelTime } = useLocale();
  const [filterMode, setFilterMode] = useState<EarlyFilterMode>('ALL');
  const [focusedSymbol, setFocusedSymbol] = useState<string>('BTCUSDT');
  const [userPinnedSymbol, setUserPinnedSymbol] = useState<boolean>(false);
  const [feedExpanded, setFeedExpanded] = useState<boolean>(false);

  const snapshot = useMemo<SmartEarlyWarningSnapshot>(() => {
    if (smartSnapshot && smartSnapshot.warnings.length > 0) {
      return smartSnapshot;
    }
    const tickerPool: MarketTicker[] = scannerRows.map((r) => r.ticker);
    if (btcTicker && !tickerPool.some((tk) => tk.symbol === 'BTCUSDT')) {
      tickerPool.unshift(btcTicker);
    }
    if (tickerPool.length > 0) {
      return computeSmartEarlyWarnings({
        tickers: tickerPool,
        scannerRows,
        liveTicks,
        tickBuffers,
        streamHealth: sourcesHealth,
        minScore: 48,
        now: Date.now(),
        limit: 20,
      });
    }
    return {
      generatedAt: Date.now(),
      btcChange24hPct: btcTicker?.priceChange24hPct ?? 0,
      activeLiveVenues: [],
      avgCrossSpreadBps: 0,
      medianLatencyMs: 0,
      criticalCount: 0,
      highCount: 0,
      guardedCount: 0,
      warnings: [],
    };
  }, [smartSnapshot, scannerRows, liveTicks, tickBuffers, btcTicker, sourcesHealth]);

  // Auto-focus highest non-guarded live warning on first hydration if user hasn't picked a symbol
  useEffect(() => {
    if (userPinnedSymbol) return;
    const topLive = snapshot.warnings.find((w) => !w.isAnomalyGuarded);
    if (topLive && topLive.symbol) {
      setFocusedSymbol(topLive.symbol);
    }
  }, [snapshot.warnings, userPinnedSymbol]);

  const filteredWarnings = useMemo(() => {
    const items = snapshot.warnings;
    if (filterMode === 'LONG') return items.filter((i) => i.bias === 'LONG' && !i.isAnomalyGuarded);
    if (filterMode === 'SHORT') return items.filter((i) => i.bias === 'SHORT' && !i.isAnomalyGuarded);
    if (filterMode === 'SQUEEZE_ACCUM') {
      return items.filter(
        (i) =>
          i.category === 'SHORT_SQUEEZE_COIL' ||
          i.category === 'STEALTH_SPOT_ACCUMULATION' ||
          i.category === 'VELOCITY_ZSCORE_SURGE'
      );
    }
    if (filterMode === 'ANOMALY') return items.filter((i) => i.isAnomalyGuarded);
    return items;
  }, [snapshot.warnings, filterMode]);

  const activeWarningForFocused = useMemo(
    () => snapshot.warnings.find((w) => w.symbol === focusedSymbol) ?? null,
    [snapshot.warnings, focusedSymbol]
  );

  const unreadEarlyAlerts = useMemo(
    () => earlyAlerts.filter((a) => !a.acknowledged).slice(0, 8),
    [earlyAlerts]
  );

  const quickFocusSymbols = useMemo(() => {
    const syms: string[] = [];
    for (const w of snapshot.warnings) {
      if (!w.isAnomalyGuarded && syms.length < 4 && !syms.includes(w.symbol)) {
        syms.push(w.symbol);
      }
    }
    if (!syms.includes('BTCUSDT')) syms.unshift('BTCUSDT');
    return syms.slice(0, 4);
  }, [snapshot.warnings]);

  const filterButtons: Array<{ id: EarlyFilterMode; label: string }> = [
    { id: 'ALL', label: t('Tất cả', 'All') },
    { id: 'LONG', label: t('Động lượng Tăng', 'Long Impulse') },
    { id: 'SQUEEZE_ACCUM', label: t('Z-Score & Squeeze', 'Z-Score & Squeeze') },
    { id: 'SHORT', label: t('Áp lực Giảm', 'Short Pressure') },
    { id: 'ANOMALY', label: t('Khóa lệch sàn', 'Anomaly Guard') },
  ];

  const renderMetricColor = (item: SmartEarlyWarningItem) => {
    if (item.isAnomalyGuarded) return 'text-amber-300';
    if (item.bias === 'LONG') return 'text-emerald-400';
    if (item.bias === 'SHORT') return 'text-rose-400';
    return 'text-stone-300';
  };

  const handleSelectFocusSymbol = (sym: string) => {
    setUserPinnedSymbol(true);
    setFocusedSymbol(sym);
  };

  const thresholdEligibleCount = snapshot.warnings.filter(
    (w) => !w.isAnomalyGuarded && w.compositeScore >= preferences.minScore
  ).length;

  return (
    <section
      data-testid="early-alpha-radar-panel"
      aria-label={t('Trung tâm Cảnh báo Sớm Thông minh & Biểu đồ Thời gian thực', 'Smart Real-Time Early Warning & Telemetry Center')}
      className="scroll-mt-20 rounded-xl border border-stone-800/90 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Top Header & Precision Telemetry Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
            <h3 className="text-base sm:text-lg font-bold text-stone-100">
              {t(
                'Cảnh báo Sớm Thông minh Thời gian thực · Đa sàn',
                'Smart Real-Time Early Warning · Multi-Venue'
              )}
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {t(
              'Phát hiện xung lực Z-Score (MAD/EWMA), CUSUM & lệch liên sàn trước khi đóng nến (Pre-Close Telemetry — chỉ định vị quan sát, không thay thế tín hiệu đóng nến).',
              'Detects real-time Z-Score (MAD/EWMA), CUSUM persistence & cross-venue basis pre-close (Telemetry only — never substitutes for closed-candle signals).'
            )}
          </p>
        </div>

        {/* Unboxed Precision Telemetry */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-stone-300 shrink-0">
          <div>
            <span className="text-stone-500">{t('Sàn WS:', 'Venues:')} </span>
            <span className="text-stone-100 font-semibold">
              {snapshot.activeLiveVenues.length > 0
                ? snapshot.activeLiveVenues.join(' · ')
                : 'Binance · Bybit · OKX'}
            </span>
          </div>
          <div>
            <span className="text-stone-500">{t('Vượt ngưỡng:', 'Triggered:')} </span>
            <span className="text-emerald-400 font-semibold">{thresholdEligibleCount}</span>
          </div>
          <div>
            <span className="text-stone-500">{t('Lệch TB:', 'Avg Spread:')} </span>
            <span className="text-amber-300 font-semibold">{snapshot.avgCrossSpreadBps.toFixed(1)} bps</span>
          </div>
          <div>
            <span className="text-stone-500">BTC 24h: </span>
            <span className={snapshot.btcChange24hPct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {formatPct(snapshot.btcChange24hPct)}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Chart Focus & Alert Sensitivity Controls (placed cleanly outside overflow-x-auto) */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[215px] sm:w-[235px]">
            <CoinSearchPicker
              value={focusedSymbol}
              onChange={(sym) => handleSelectFocusSymbol(sym)}
              scannerRows={scannerRows}
              priceMap={priceMap}
              testId="early-warning-coin-picker"
              compact
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {quickFocusSymbols.map((sym) => {
              const active = sym === focusedSymbol;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => handleSelectFocusSymbol(sym)}
                  data-testid={`early-warning-focus-${sym}`}
                  className={`whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold transition-colors min-h-[36px] border ${
                    active
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:border-stone-700 hover:text-stone-200'
                  }`}
                >
                  {sym.replace('USDT', '')}
                </button>
              );
            })}
          </div>
        </div>

        {/* Sensitivity + Auto-Push Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('Ngưỡng độ nhạy cảnh báo sớm', 'Early warning score sensitivity')}
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            {(
              [
                { score: 58, label: t('Nhạy ≥58', 'All ≥58') },
                { score: 72, label: t('Chuẩn ≥72', 'High ≥72') },
                { score: 84, label: t('Khẩn ≥84', 'Crit ≥84') },
              ] as const
            ).map((opt) => {
              const active = preferences.minScore === opt.score;
              return (
                <button
                  key={opt.score}
                  type="button"
                  data-testid={`early-warning-sensitivity-${opt.score}`}
                  aria-pressed={active}
                  onClick={() => onUpdatePreferences?.({ minScore: opt.score })}
                  className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-mono font-medium transition-colors min-h-[32px] ${
                    active
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* 3-Tier Alert Delivery Mode (Default: Silent Inline Feed — Zero Floating Popup Spam) */}
          <div
            role="group"
            aria-label={t('Chế độ thông báo cảnh báo sớm', 'Early warning delivery mode')}
            data-testid="early-warning-delivery-mode"
            className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5"
          >
            {(
              [
                {
                  mode: 'INLINE_ONLY' as SmartEarlyWarningDeliveryMode,
                  label: t('Nội tuyến (Im lặng)', 'Inline (Quiet)'),
                  title: t(
                    'Chỉ ghi nhận gọn trong bảng — không hiện bóng cửa sổ popup gây rối',
                    'Log quietly inside panel only — zero floating popup windows'
                  ),
                },
                {
                  mode: 'CRITICAL_POPUP' as SmartEarlyWarningDeliveryMode,
                  label: t('Popup ≥88', 'Popup ≥88'),
                  title: t(
                    'Chỉ hiện popup khẩn khi điểm ≥88 và đồng thuận ≥2 sàn (cách nhau ≥90s)',
                    'Floating popup only on extreme ≥88 multi-venue surges (≥90s gap)'
                  ),
                },
                {
                  mode: 'MUTED' as SmartEarlyWarningDeliveryMode,
                  label: t('Tắt log', 'Muted'),
                  title: t('Tạm dừng ghi nhật ký cảnh báo tự động', 'Pause automatic alert logging'),
                },
              ] as const
            ).map((opt) => {
              const active = preferences.deliveryMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  data-testid={`early-warning-mode-${opt.mode.toLowerCase()}`}
                  aria-pressed={active}
                  title={opt.title}
                  onClick={() => onUpdatePreferences?.({ deliveryMode: opt.mode })}
                  className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors min-h-[32px] ${
                    active
                      ? opt.mode === 'CRITICAL_POPUP'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : opt.mode === 'MUTED'
                        ? 'bg-stone-800 text-stone-300'
                        : 'bg-amber-500/20 text-amber-200'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.mode === 'INLINE_ONLY' && <BellOff className="w-3 h-3 shrink-0" />}
                  {opt.mode === 'CRITICAL_POPUP' && <Bell className="w-3 h-3 shrink-0" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {onToggleSound && preferences.deliveryMode === 'CRITICAL_POPUP' && (
            <button
              type="button"
              data-testid="early-warning-sound-toggle"
              aria-pressed={soundEnabled}
              onClick={onToggleSound}
              aria-label={soundEnabled ? t('Tắt âm cảnh báo', 'Mute alert chime') : t('Bật âm cảnh báo', 'Enable alert chime')}
              className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-[#0A0908] px-2.5 py-1.5 text-xs text-stone-300 hover:border-stone-700 min-h-[36px]"
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-stone-500" />
              )}
              <span className="hidden sm:inline">{soundEnabled ? t('Âm: Bật', 'Sound') : t('Tắt âm', 'Muted')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Real-Time D3.js Visualization Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 flex flex-col">
          <RealtimeEarlyWarningStreamChart
            symbol={focusedSymbol}
            scannerRows={scannerRows}
            liveTicks={liveTicks}
            tickSamples={tickBuffers[focusedSymbol] ?? []}
            activeWarning={activeWarningForFocused}
            onOpenCoin={onOpenCoin}
          />
        </div>
        <div className="lg:col-span-5 flex flex-col">
          <EarlyWarningImpulseMatrixChart
            warnings={snapshot.warnings}
            selectedSymbol={focusedSymbol}
            minScoreThreshold={preferences.minScore}
            onSelectSymbol={handleSelectFocusSymbol}
            onOpenCoin={onOpenCoin}
          />
        </div>
      </div>

      {/* Quiet In-Panel Early Warning Feed (No Floating Popup Bubbles) */}
      {unreadEarlyAlerts.length > 0 && (
        <div
          data-testid="early-warning-live-feed"
          className="rounded-xl border border-stone-800/90 bg-[#0A0908] px-3.5 py-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-amber-300 whitespace-nowrap">
                {t(`Nhật ký cảnh báo sớm (${unreadEarlyAlerts.length})`, `Inline Warning Log (${unreadEarlyAlerts.length})`)}
              </span>
              <span className="text-[11px] font-mono text-stone-500 whitespace-nowrap hidden sm:inline">
                {preferences.deliveryMode === 'INLINE_ONLY'
                  ? t('· Nội tuyến im lặng (không popup)', '· Quiet inline feed (no popups)')
                  : preferences.deliveryMode === 'CRITICAL_POPUP'
                  ? t('· Popup chỉ bật ≥88 đa sàn', '· Popup ≥88 multi-venue only')
                  : t('· Đã tạm tắt tự động', '· Auto-log muted')}
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {unreadEarlyAlerts.length > 2 && (
                <button
                  type="button"
                  onClick={() => setFeedExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200 whitespace-nowrap"
                >
                  {feedExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>
                    {feedExpanded
                      ? t('Thu gọn', 'Collapse')
                      : t(`Xem thêm (${unreadEarlyAlerts.length - 2})`, `Show all (${unreadEarlyAlerts.length})`)}
                  </span>
                </button>
              )}
              {onAckEarlyAlert && (
                <button
                  type="button"
                  onClick={() => onAckEarlyAlert()}
                  className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200 whitespace-nowrap"
                >
                  <Check className="w-3 h-3" />
                  <span>{t('Đánh dấu đã xem', 'Mark All Read')}</span>
                </button>
              )}
            </div>
          </div>
          <div className="divide-y divide-stone-800/70">
            {(feedExpanded ? unreadEarlyAlerts : unreadEarlyAlerts.slice(0, 2)).map((al) => (
              <div
                key={al.id}
                className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-stone-100 truncate">
                    <span className="font-mono text-amber-300 mr-1.5">[{td(al.priority)}]</span>
                    <span>{al.title}</span>
                    <span className="ml-2 font-mono text-[10px] font-normal text-stone-500">
                      {fmtRelTime(al.timestamp)}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-400 truncate">{al.message}</div>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleSelectFocusSymbol(al.symbol)}
                    className="text-amber-300 hover:text-amber-200 font-medium whitespace-nowrap"
                  >
                    {t('Soi luồng', 'Focus Chart')}
                  </button>
                  {onAckEarlyAlert && (
                    <button
                      type="button"
                      onClick={() => onAckEarlyAlert(al.id)}
                      className="text-stone-400 hover:text-stone-200 whitespace-nowrap"
                    >
                      {t('Đã xem', 'Read')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Impulse Category Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterButtons.map((btn) => {
            const active = filterMode === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterMode(btn.id)}
                data-testid={`early-alpha-filter-${btn.id.toLowerCase()}`}
                className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-2 text-xs font-medium transition-colors min-h-[40px] sm:min-h-[36px] ${
                  active
                    ? 'bg-amber-500/15 text-amber-200 border border-amber-500/45'
                    : 'bg-[#0A0908] text-stone-400 border border-stone-800 hover:text-stone-200 hover:border-stone-700'
                }`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] font-mono text-stone-400">
          <Radio className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>
            {t('Cập nhật:', 'Updated:')} {fmtRelTime(snapshot.generatedAt)}
          </span>
        </div>
      </div>

      {/* Smart Early Warning Opportunity Cards */}
      {filteredWarnings.length === 0 ? (
        <div className="rounded-xl bg-[#0A0908] border border-stone-800/80 px-4 py-6 text-center text-xs text-stone-400">
          {t(
            'Chưa ghi nhận xung lực bất đối xứng vượt ngưỡng lọc hiện tại trên dữ liệu đa sàn.',
            'No asymmetric early-warning impulse matches the active filter across multi-exchange feeds.'
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredWarnings.slice(0, 6).map((item) => {
            const catLabel = CATEGORY_LABELS[item.category];
            const isFocused = item.symbol === focusedSymbol;
            return (
              <div
                key={item.symbol}
                data-testid={`early-alpha-card-${item.symbol}`}
                className={`rounded-xl bg-[#0A0908] border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                  isFocused ? 'border-amber-500/55' : 'border-stone-800/80'
                }`}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="text-sm font-bold text-stone-100 truncate">
                        {item.baseAsset}/USDT
                      </span>
                      <span className={`text-xs font-mono font-bold ${renderMetricColor(item)}`}>
                        {item.isAnomalyGuarded ? 'GUARDED' : item.bias}
                      </span>
                    </div>
                    <span className="text-xs font-mono tabular-nums font-bold text-amber-300 shrink-0">
                      {item.compositeScore}/100
                    </span>
                  </div>

                  {/* Price & Alpha */}
                  <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                    <span className="text-base font-bold text-stone-50">
                      {formatPrice(item.price)}
                    </span>
                    <div className="text-xs flex items-center gap-2">
                      <span className={item.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {formatPct(item.priceChange24hPct)}
                      </span>
                      <span className="text-stone-500">·</span>
                      <span
                        className={item.idiosyncraticAlphaPct >= 0 ? 'text-amber-300' : 'text-rose-300'}
                        title={t('Alpha riêng biệt sau khi tách nhịp BTC', 'Idiosyncratic alpha vs BTC')}
                      >
                        α {item.idiosyncraticAlphaPct >= 0 ? '+' : ''}
                        {item.idiosyncraticAlphaPct}%
                      </span>
                    </div>
                  </div>

                  {/* Classification & Severity (zero-pill unboxed metadata) */}
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-stone-200 truncate">
                      {locale === 'en' ? catLabel.en : catLabel.vi}
                    </span>
                    <span className="font-mono text-stone-400 uppercase tracking-wide shrink-0">
                      {item.isAnomalyGuarded ? (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <ShieldAlert className="w-3 h-3" />
                          ANOMALY
                        </span>
                      ) : (
                        td(item.severity)
                      )}
                    </span>
                  </div>

                  {/* Range Compression Bar */}
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-stone-400 mb-1">
                      <span>{t('Vị thế biên 24h', '24h Range Pos.')}</span>
                      <span>{item.rangeCompressionPct}%</span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-stone-800 overflow-hidden">
                      <div
                        className={`h-full ${
                          item.bias === 'LONG'
                            ? 'bg-emerald-500'
                            : item.bias === 'SHORT'
                            ? 'bg-rose-500'
                            : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(4, item.rangeCompressionPct))}%` }}
                      />
                    </div>
                  </div>

                  {/* Quantitative Microstructure Strip */}
                  <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-stone-800/70 pt-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-stone-500">Z-Score</div>
                      <div
                        className={`font-medium ${
                          Math.abs(item.velocityZScore) >= 2.15
                            ? item.velocityZScore >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                            : 'text-stone-200'
                        }`}
                      >
                        {item.velocityZScore > 0 ? '+' : ''}
                        {item.velocityZScore.toFixed(2)}σ
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-500">{t('Lệch sàn', 'Spread')}</div>
                      <div className={item.isAnomalyGuarded ? 'text-rose-400 font-semibold' : 'text-stone-200 font-medium'}>
                        {item.crossExchangeSpreadBps.toFixed(1)} bps
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-500">
                        {item.basisBps !== null ? 'Basis' : 'Vol 24h'}
                      </div>
                      <div className="text-stone-200 font-medium truncate">
                        {item.basisBps !== null
                          ? `${item.basisBps >= 0 ? '+' : ''}${item.basisBps} bps`
                          : formatCompactUsd(item.volume24hQuote)}
                      </div>
                    </div>
                  </div>

                  <p className="mt-2 text-[11px] text-stone-400 leading-relaxed line-clamp-2">
                    {locale === 'en' ? item.rationaleEn : item.rationaleVi}
                  </p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-2 border-t border-stone-800/70">
                  <button
                    type="button"
                    onClick={() => handleSelectFocusSymbol(item.symbol)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium min-h-[40px] sm:min-h-[36px] whitespace-nowrap ${
                      isFocused
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-200'
                        : 'border-stone-800 bg-[#12100E] text-stone-300 hover:border-stone-700'
                    }`}
                  >
                    {isFocused ? t('Đang soi', 'Focused') : t('Biểu đồ', 'Stream')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenCoin(item.symbol)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700/90 bg-[#12100E] px-2.5 py-2 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 min-h-[40px] sm:min-h-[36px] whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{t('Soi L2', 'Inspect L2')}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuickDebate(item.symbol)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg nexus-cta-gold px-3 py-2 text-xs font-semibold min-h-[40px] sm:min-h-[36px] whitespace-nowrap"
                    aria-label={t(
                      `Tranh luận 15 AI cho ${item.baseAsset}`,
                      `Run 15 AI debate for ${item.baseAsset}`
                    )}
                  >
                    <Cpu className="w-3.5 h-3.5 shrink-0" />
                    <span>15 AI</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
