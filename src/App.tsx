import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  ArrowUp,
  Box,
  Cpu,
  LayoutDashboard,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Signal,
} from 'lucide-react';
import { AppFooter } from './components/AppFooter';
import type { AuthBootstrapInfo, AuthUserProfile } from './components/AuthSecurityModal';
import type { CommandAction } from './components/CommandPaletteModal';
import { DashboardView } from './components/DashboardView';
import { HealthMonitorBar } from './components/HealthMonitorBar';
import { OfflineIndicator, PWAInstallButton, PWAUpdateBanner } from './components/PWAInstallButton';
import type { PaperOrderDraft } from './components/PaperTradingView';
import type { PriceAlertDraft } from './components/PriceAlertsManagerView';
import { PushToastStack } from './components/PushToastStack';
import type { SignalStats } from './components/SignalsPerformanceView';

const AuthSecurityModal = lazy(() =>
  import('./components/AuthSecurityModal').then((m) => ({ default: m.AuthSecurityModal }))
);
const CoinAnalysisView = lazy(() =>
  import('./components/CoinAnalysisView').then((m) => ({ default: m.CoinAnalysisView }))
);
const CommandPaletteModal = lazy(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);
const ScannerView = lazy(() =>
  import('./components/ScannerView').then((m) => ({ default: m.ScannerView }))
);
const SignalsPerformanceView = lazy(() =>
  import('./components/SignalsPerformanceView').then((m) => ({ default: m.SignalsPerformanceView }))
);
const AgentsDebateView = lazy(() =>
  import('./components/AgentsDebateView').then((m) => ({ default: m.AgentsDebateView }))
);
const WorkspaceHubView = lazy(() =>
  import('./components/WorkspaceHubView').then((m) => ({ default: m.WorkspaceHubView }))
);
import { useLocale } from './i18n/LocaleContext';
import {
  computePaperAccountSummary,
  evaluatePaperAccountWithPrices,
  PaperAccountSummary,
} from './engine/paperTrading';
import { analyzePortfolioRisk, PortfolioRiskSummary } from './engine/portfolio';
import { evaluateSignalsWithPrices } from './engine/signalLifecycle';
import {
  computeScannerAdvancingPct,
  computeSignalPerformanceStats,
  reconcileMonotonicPriceMap,
  reconcileScannerRowsWithLiveState,
  reconcileTickerWithLiveStream,
  TickSyncMeta,
} from './engine/liveStateSync';
import { EarlyAlphaLiveTickOverlay } from './engine/earlyAlpha';
import {
  AlertEvent,
  AnalysisMode,
  DataQualityReport,
  DataSourceHealth,
  DebateSession,
  DebateStreamEvent,
  EarlyAlphaSnapshot,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketRegimeResult,
  MarketTicker,
  NewsItem,
  PaperAccountState,
  PaperOrderType,
  PortfolioPosition,
  PriceAlertCondition,
  PriceAlertRule,
  ScannerRow,
  Timeframe,
  TradingSignal,
} from './engine/types';
import {
  BrowserPushPermission,
  dispatchBrowserPushNotification,
  getBrowserNotificationPermission,
  playAlertChime,
  requestBrowserNotificationPermission,
} from './utils/notifications';
import {
  bumpAuthSessionEpoch,
  fetchJsonSafe,
  humanizeApiErrorMessage,
  isBackendCircuitOpen,
  noteBackendProxyUnavailable,
  postSseStream,
  resetBackendCircuitBreaker,
  setAccessTokenGetter,
  setUnauthorizedHandler,
  updateRealtimeStreamTelemetry,
} from './utils/api';
import {
  DirectMarketWebSocketController,
  DirectTickUpdate,
  fetchDirectMultiExchangeTickers,
} from './utils/directMarketFallback';
import { computeAdaptivePollMs, computeJitteredBackoffMs } from './utils/syncCore';
import {
  broadcastLiveTicks,
  readSyncSnapshot,
  subscribeCrossTabSync,
} from './utils/syncStore';
import { subscribeStreamLeadership } from './utils/tabLeaderSync';
import {
  enqueueOfflineMutation,
  readOfflineQueue,
  replayOfflineQueue,
} from './utils/offlineQueue';
import {
  useNetworkHint,
  useOnlineStatus,
  usePageVisibility,
  useSyncTelemetry,
} from './hooks/usePWAInstall';
import { useSmartEarlyWarnings } from './hooks/useSmartEarlyWarnings';

type PrimaryTab = 'overview' | 'scanner' | 'signals' | 'agents' | 'workspace';

function resolveInitialTab(): PrimaryTab {
  if (typeof window === 'undefined') return 'overview';
  try {
    const param = new URLSearchParams(window.location.search).get('tab');
    if (
      param === 'overview' ||
      param === 'scanner' ||
      param === 'signals' ||
      param === 'agents' ||
      param === 'workspace'
    ) {
      return param;
    }
  } catch {
    // Ignore URL parse error
  }
  return 'overview';
}

export default function App() {
  const { locale, toggleLocale, t } = useLocale();
  const [activeTab, setActiveTab] = useState<PrimaryTab>(resolveInitialTab);
  const [selectedCoin, setSelectedCoin] = useState<string | null>(null);

  const [btcTicker, setBtcTicker] = useState<MarketTicker | null>(null);
  const [ethTicker, setEthTicker] = useState<MarketTicker | null>(null);
  const [global, setGlobal] = useState<GlobalMarketOverview | null>(null);
  const [regime, setRegime] = useState<MarketRegimeResult | null>(null);
  const [advancingPct, setAdvancingPct] = useState(50);
  const [tickersCount, setTickersCount] = useState(0);
  const [scannerRows, setScannerRows] = useState<ScannerRow[]>([]);
  const [signals, setSignals] = useState<TradingSignal[]>([]);
  const [signalStats, setSignalStats] = useState<SignalStats | null>(null);
  const [debates, setDebates] = useState<DebateSession[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [macro, setMacro] = useState<MacroContextSummary | null>(null);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [accountEquityUsd, setAccountEquityUsd] = useState(10000);
  const [priceMap, setPriceMap] = useState<Record<string, number>>({});
  const [riskSummary, setRiskSummary] = useState<PortfolioRiskSummary | null>(null);
  const [paperAccount, setPaperAccount] = useState<PaperAccountState>({
    balanceUsd: 10000,
    initialBalanceUsd: 10000,
    orders: [],
  });
  const [paperSummary, setPaperSummary] = useState<PaperAccountSummary>(() =>
    computePaperAccountSummary({ balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] })
  );
  const [paperDraft, setPaperDraft] = useState<PaperOrderDraft | null>(null);
  const [priceAlertRules, setPriceAlertRules] = useState<PriceAlertRule[]>([]);
  const [priceAlertDraft, setPriceAlertDraft] = useState<PriceAlertDraft | null>(null);
  const [pushToasts, setPushToasts] = useState<AlertEvent[]>([]);
  const [pushPermission, setPushPermission] = useState<BrowserPushPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const [dataQuality, setDataQuality] = useState<DataQualityReport | null>(null);
  const [earlyAlpha, setEarlyAlpha] = useState<EarlyAlphaSnapshot | null>(null);
  const [liveTicksMap, setLiveTicksMap] = useState<Record<string, EarlyAlphaLiveTickOverlay>>({});
  const [sourcesHealth, setSourcesHealth] = useState<DataSourceHealth[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [isStreamLeader, setIsStreamLeader] = useState(true);
  const [debateStreamProgress, setDebateStreamProgress] = useState<DebateStreamEvent | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [workspaceSubTab, setWorkspaceSubTab] = useState<
    '3d' | 'portfolio' | 'correlation' | 'paper' | 'data' | 'alerts' | 'governance' | undefined
  >(undefined);
  const [scannerSubTab, setScannerSubTab] = useState<'table' | 'heatmap'>('table');
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const isAuthenticatedRef = useRef(false);
  const [authInfo, setAuthInfo] = useState<AuthBootstrapInfo | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const hasLoadedOnceRef = useRef(false);
  const priceSyncMetaRef = useRef<Record<string, TickSyncMeta>>({});
  const liveTicksMapRef = useRef<Record<string, EarlyAlphaLiveTickOverlay>>({});

  const isOnline = useOnlineStatus();
  const isVisible = usePageVisibility();
  const networkHint = useNetworkHint();
  const syncTelemetry = useSyncTelemetry();
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(() => readOfflineQueue().length);

  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  useEffect(() => {
    isAuthenticatedRef.current = Boolean(authInfo?.authenticated);
  }, [authInfo?.authenticated]);

  useEffect(() => {
    setAccessTokenGetter(() => accessTokenRef.current);
    setUnauthorizedHandler(() => setAuthModalOpen(true));
  }, []);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 400);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const enqueuePushAlerts = useCallback((incoming: AlertEvent[]) => {
    if (!incoming || incoming.length === 0) return;
    if (soundEnabledRef.current) {
      playAlertChime();
    }
    for (const al of incoming.slice(0, 2)) {
      void dispatchBrowserPushNotification(al);
    }
    setPushToasts((prev) => {
      const existingIds = new Set(prev.map((x) => x.id));
      const existingPairs = new Set(prev.map((x) => `${x.symbol}:${x.type}`));
      const fresh = incoming.filter(
        (x) => !existingIds.has(x.id) && !existingPairs.has(`${x.symbol}:${x.type}`)
      );
      return [...fresh, ...prev].slice(0, 2);
    });
    for (const al of incoming.slice(0, 2)) {
      setTimeout(() => {
        setPushToasts((prev) => prev.filter((x) => x.id !== al.id));
      }, 5500);
    }
  }, []);

  const {
    smartSnapshot,
    tickBuffers,
    earlyAlerts,
    preferences: smartPreferences,
    updatePreferences: updateSmartPreferences,
    ackEarlyAlert,
    deleteEarlyAlert,
    clearReadEarlyAlerts,
  } = useSmartEarlyWarnings({
    scannerRows,
    btcTicker,
    liveTicksMap,
    sourcesHealth,
    onTriggerPushAlerts: enqueuePushAlerts,
  });

  const combinedAlerts = useMemo(() => {
    const map = new Map<string, AlertEvent>();
    for (const al of earlyAlerts) map.set(al.id, al);
    for (const al of alerts) {
      if (!map.has(al.id)) map.set(al.id, al);
    }
    return Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
  }, [earlyAlerts, alerts]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyBootstrapPayload = useCallback((data: any, isCachedHydration = false) => {
    if (!data || !data.overview) return;
    const ov = data.overview;
    const now = Date.now();
    const snapshotFetchedAtMs =
      typeof ov.dataQuality?.fetchedAt === 'number' && Number.isFinite(ov.dataQuality.fetchedAt)
        ? ov.dataQuality.fetchedAt
        : isCachedHydration
        ? 0
        : now;

    setBtcTicker((prev) =>
      reconcileTickerWithLiveStream({
        incomingTicker: ov.btcTicker,
        currentTicker: prev,
        liveTick: liveTicksMapRef.current.BTCUSDT,
        meta: priceSyncMetaRef.current.BTCUSDT,
        snapshotFetchedAtMs,
        isCachedHydration,
        nowMs: now,
      })
    );
    setEthTicker((prev) =>
      reconcileTickerWithLiveStream({
        incomingTicker: ov.ethTicker,
        currentTicker: prev,
        liveTick: liveTicksMapRef.current.ETHUSDT,
        meta: priceSyncMetaRef.current.ETHUSDT,
        snapshotFetchedAtMs,
        isCachedHydration,
        nowMs: now,
      })
    );
    setGlobal(ov.global || null);
    setRegime(ov.regime || null);
    setDataQuality(ov.dataQuality || null);
    if (ov.earlyAlpha) setEarlyAlpha(ov.earlyAlpha);
    setTickersCount(ov.tickersCount ?? 0);

    const incomingRows: ScannerRow[] = Array.isArray(ov.scannerRows) ? ov.scannerRows : [];
    setScannerRows((prevRows) => {
      const reconciledRows = reconcileScannerRowsWithLiveState({
        incomingRows,
        currentRows: prevRows,
        liveTicksMap: liveTicksMapRef.current,
        metaMap: priceSyncMetaRef.current,
        snapshotFetchedAtMs,
        isCachedHydration,
        nowMs: now,
      });
      setAdvancingPct(computeScannerAdvancingPct(reconciledRows, ov.advancingPct ?? 50));
      return reconciledRows;
    });

    if (Array.isArray(data.signals)) setSignals(data.signals);
    if (data.stats !== undefined) setSignalStats(data.stats || null);
    if (Array.isArray(data.debates)) setDebates(data.debates);
    if (Array.isArray(data.news)) setNews(data.news);
    if (data.macro !== undefined) {
      setMacro(data.macro || null);
    }

    const rawPriceMap: Record<string, number> = {
      ...(data.portfolio?.priceMap || {}),
    };
    if (ov.btcTicker?.symbol && ov.btcTicker.price > 0) {
      rawPriceMap[ov.btcTicker.symbol] = rawPriceMap[ov.btcTicker.symbol] ?? ov.btcTicker.price;
    }
    if (ov.ethTicker?.symbol && ov.ethTicker.price > 0) {
      rawPriceMap[ov.ethTicker.symbol] = rawPriceMap[ov.ethTicker.symbol] ?? ov.ethTicker.price;
    }
    for (const row of incomingRows) {
      if (row?.ticker?.symbol && row.ticker.price > 0 && rawPriceMap[row.ticker.symbol] === undefined) {
        rawPriceMap[row.ticker.symbol] = row.ticker.price;
      }
    }

    if (data.portfolio) {
      setPositions(data.portfolio.positions || []);
      setAccountEquityUsd(data.portfolio.accountEquityUsd || 10000);
      setRiskSummary(data.portfolio.riskSummary || null);
    }
    setPriceMap((prevMap) =>
      reconcileMonotonicPriceMap({
        incomingPriceMap: rawPriceMap,
        currentPriceMap: prevMap,
        metaMap: priceSyncMetaRef.current,
        snapshotFetchedAtMs,
        isCachedHydration,
        nowMs: now,
      })
    );

    if (data.paperTrading) {
      setPaperAccount(data.paperTrading.account);
      setPaperSummary(data.paperTrading.summary);
    }
    if (Array.isArray(data.priceAlertRules)) {
      setPriceAlertRules(data.priceAlertRules);
    }
    if (Array.isArray(data.alerts)) setAlerts(data.alerts);
    const nextSources = data.sourcesHealth || ov.dataQuality?.sourcesHealth;
    if (Array.isArray(nextSources) && nextSources.length > 0) {
      setSourcesHealth(nextSources);
    }
    if (data.authStatus && !isCachedHydration) {
      isAuthenticatedRef.current = Boolean(data.authStatus.authenticated);
      setAuthInfo(data.authStatus);
    }
    if ((ov.tickersCount ?? 0) > 0 || incomingRows.length > 0) {
      hasLoadedOnceRef.current = true;
    }
    setBannerError(null);
  }, []);

  const applyLiveTicksBatch = useCallback(
    (
      ticks?: Record<
        string,
        {
          price: number;
          priceChange24hPct: number;
          volumeQuote: number;
          crossExchangeSpreadBps?: number;
          consensusSources?: number;
          leadVenue?: 'Binance' | 'Bybit' | 'OKX' | null;
          velocity1mPct?: number | null;
          venuePrices?: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>>;
        }
      >,
      streamHealth?: DataSourceHealth
    ) => {
      if (ticks) {
        const now = Date.now();
        for (const [sym, tk] of Object.entries(ticks)) {
          if (!tk || !Number.isFinite(tk.price) || tk.price <= 0) continue;
          priceSyncMetaRef.current[sym] = {
            price: tk.price,
            updatedAt: now,
            source: 'STREAM',
          };
        }

        setLiveTicksMap((prev) => {
          const next = { ...prev };
          for (const [sym, tk] of Object.entries(ticks)) {
            if (!tk || !Number.isFinite(tk.price) || tk.price <= 0) continue;
            next[sym] = {
              price: tk.price,
              velocity1mPct: tk.velocity1mPct ?? prev[sym]?.velocity1mPct ?? null,
              leadVenue: tk.leadVenue ?? prev[sym]?.leadVenue ?? null,
              consensusSources: tk.consensusSources ?? prev[sym]?.consensusSources,
              crossExchangeSpreadBps:
                tk.crossExchangeSpreadBps ?? prev[sym]?.crossExchangeSpreadBps,
              venuePrices: tk.venuePrices ?? prev[sym]?.venuePrices,
              updatedAt: now,
            };
          }
          liveTicksMapRef.current = next;
          return next;
        });

        if (ticks.BTCUSDT && ticks.BTCUSDT.price > 0) {
          hasLoadedOnceRef.current = true;
          setLoading(false);
          setBannerError(null);
          setBtcTicker((prev) =>
            prev
              ? {
                  ...prev,
                  price: ticks.BTCUSDT.price,
                  priceChange24hPct: ticks.BTCUSDT.priceChange24hPct,
                  volume24hQuote: Math.max(prev.volume24hQuote, ticks.BTCUSDT.volumeQuote),
                  consensusSources: ticks.BTCUSDT.consensusSources ?? prev.consensusSources,
                  crossExchangeSpreadBps:
                    ticks.BTCUSDT.crossExchangeSpreadBps ?? prev.crossExchangeSpreadBps,
                  venuePrices: ticks.BTCUSDT.venuePrices ?? prev.venuePrices,
                }
              : {
                  symbol: 'BTCUSDT',
                  baseAsset: 'BTC',
                  quoteAsset: 'USDT',
                  exchange: streamHealth?.name || 'Live Stream',
                  marketType: 'SPOT',
                  receiveTimestamp: now,
                  sourceTimestamp: now,
                  price: ticks.BTCUSDT.price,
                  priceChange24hPct: ticks.BTCUSDT.priceChange24hPct,
                  high24h: ticks.BTCUSDT.price,
                  low24h: ticks.BTCUSDT.price,
                  volume24hQuote: ticks.BTCUSDT.volumeQuote,
                  volume24hBase:
                    ticks.BTCUSDT.price > 0 ? ticks.BTCUSDT.volumeQuote / ticks.BTCUSDT.price : 0,
                  consensusSources: ticks.BTCUSDT.consensusSources,
                  crossExchangeSpreadBps: ticks.BTCUSDT.crossExchangeSpreadBps,
                  venuePrices: ticks.BTCUSDT.venuePrices,
                }
          );
        }
        if (ticks.ETHUSDT && ticks.ETHUSDT.price > 0) {
          setEthTicker((prev) =>
            prev
              ? {
                  ...prev,
                  price: ticks.ETHUSDT.price,
                  priceChange24hPct: ticks.ETHUSDT.priceChange24hPct,
                  volume24hQuote: Math.max(prev.volume24hQuote, ticks.ETHUSDT.volumeQuote),
                  consensusSources: ticks.ETHUSDT.consensusSources ?? prev.consensusSources,
                  crossExchangeSpreadBps:
                    ticks.ETHUSDT.crossExchangeSpreadBps ?? prev.crossExchangeSpreadBps,
                  venuePrices: ticks.ETHUSDT.venuePrices ?? prev.venuePrices,
                }
              : {
                  symbol: 'ETHUSDT',
                  baseAsset: 'ETH',
                  quoteAsset: 'USDT',
                  exchange: streamHealth?.name || 'Live Stream',
                  marketType: 'SPOT',
                  receiveTimestamp: now,
                  sourceTimestamp: now,
                  price: ticks.ETHUSDT.price,
                  priceChange24hPct: ticks.ETHUSDT.priceChange24hPct,
                  high24h: ticks.ETHUSDT.price,
                  low24h: ticks.ETHUSDT.price,
                  volume24hQuote: ticks.ETHUSDT.volumeQuote,
                  volume24hBase:
                    ticks.ETHUSDT.price > 0 ? ticks.ETHUSDT.volumeQuote / ticks.ETHUSDT.price : 0,
                  consensusSources: ticks.ETHUSDT.consensusSources,
                  crossExchangeSpreadBps: ticks.ETHUSDT.crossExchangeSpreadBps,
                  venuePrices: ticks.ETHUSDT.venuePrices,
                }
          );
        }
        setScannerRows((prev) => {
          const nextRows = prev.map((row) => {
            const tk = ticks[row.ticker.symbol];
            if (!tk || !Number.isFinite(tk.price) || tk.price <= 0) return row;
            return {
              ...row,
              ticker: {
                ...row.ticker,
                price: tk.price,
                priceChange24hPct: tk.priceChange24hPct,
                high24h: Math.max(row.ticker.high24h, tk.price),
                low24h: row.ticker.low24h > 0 ? Math.min(row.ticker.low24h, tk.price) : tk.price,
                volume24hQuote: Math.max(row.ticker.volume24hQuote, tk.volumeQuote),
                consensusSources: tk.consensusSources ?? row.ticker.consensusSources,
                crossExchangeSpreadBps:
                  tk.crossExchangeSpreadBps ?? row.ticker.crossExchangeSpreadBps,
                venuePrices: tk.venuePrices ?? row.ticker.venuePrices,
              },
            };
          });
          setAdvancingPct((curr) => computeScannerAdvancingPct(nextRows, curr));
          return nextRows;
        });
        setPriceMap((prev) => {
          const next = { ...prev };
          for (const [sym, tk] of Object.entries(ticks)) {
            if (tk && Number.isFinite(tk.price) && tk.price > 0) {
              next[sym] = tk.price;
            }
          }
          return next;
        });
      }
      if (streamHealth) {
        setSourcesHealth((prev) => {
          const idx = prev.findIndex((s) => s.id === streamHealth.id);
          if (idx === -1) return [streamHealth, ...prev];
          const copy = [...prev];
          copy[idx] = streamHealth;
          return copy;
        });
      }
    },
    []
  );

  const loadAll = useCallback(async (isManual = false) => {
    if (isManual) {
      setRefreshing(true);
      resetBackendCircuitBreaker();
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = await fetchJsonSafe<any>(
        `/api/bootstrap${isManual ? '?refresh=1' : ''}`,
        undefined,
        'Không thể tải dữ liệu thị trường từ máy chủ'
      );
      applyBootstrapPayload(data, false);
    } catch (err) {
      // During silent background polling when live UI data is already present, avoid flashing transient proxy errors
      if (isManual || !hasLoadedOnceRef.current) {
        const rawMsg = err instanceof Error ? err.message : 'Lỗi kết nối máy chủ';
        setBannerError(humanizeApiErrorMessage(rawMsg, 0, 'Không thể tải dữ liệu thị trường'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [applyBootstrapPayload]);

  const refreshPrivateAccountState = useCallback(async () => {
    if (!accessTokenRef.current && !isAuthenticatedRef.current) return;
    try {
      const [paperRes, alertsRes, rulesRes] = await Promise.all([
        fetchJsonSafe<{ account: PaperAccountState; summary: PaperAccountSummary }>('/api/paper-trading'),
        fetchJsonSafe<{ alerts?: AlertEvent[] }>('/api/alerts'),
        fetchJsonSafe<{ rules?: PriceAlertRule[] }>('/api/price-alerts'),
      ]);
      if (paperRes?.account) {
        setPaperAccount(paperRes.account);
        setPaperSummary(paperRes.summary);
      }
      if (Array.isArray(alertsRes?.alerts)) setAlerts(alertsRes.alerts);
      if (Array.isArray(rulesRes?.rules)) setPriceAlertRules(rulesRes.rules);
    } catch {
      // Ignore silent background sync failure
    }
  }, []);

  const handleAuthenticated = useCallback(
    (payload: { user: AuthUserProfile; token: string; adminClaimed: boolean }) => {
      accessTokenRef.current = payload.token;
      isAuthenticatedRef.current = true;
      setAccessToken(payload.token);
      bumpAuthSessionEpoch();
      setAuthInfo((prev) => ({
        authenticated: true,
        user: payload.user,
        adminClaimed: payload.adminClaimed,
        envPasscodeConfigured: prev?.envPasscodeConfigured ?? false,
        authTransport: 'bearer',
        storage: prev?.storage,
      }));
      void loadAll(false);
    },
    [loadAll]
  );

  const handlePasswordRotated = useCallback(
    (payload: { user: AuthUserProfile; token: string }) => {
      accessTokenRef.current = payload.token;
      isAuthenticatedRef.current = true;
      setAccessToken(payload.token);
      bumpAuthSessionEpoch();
      setAuthInfo((prev) =>
        prev
          ? { ...prev, authenticated: true, user: payload.user, activeSessionsCount: 1 }
          : {
              authenticated: true,
              user: payload.user,
              adminClaimed: true,
              envPasscodeConfigured: false,
              activeSessionsCount: 1,
            }
      );
    },
    []
  );

  const handleLoggedOut = useCallback(() => {
    accessTokenRef.current = null;
    isAuthenticatedRef.current = false;
    setAccessToken(null);
    bumpAuthSessionEpoch();
    setAuthInfo((prev) => ({
      authenticated: false,
      user: null,
      adminClaimed: prev?.adminClaimed ?? true,
      envPasscodeConfigured: prev?.envPasscodeConfigured ?? false,
      authTransport: null,
      activeSessionsCount: 0,
      storage: prev?.storage,
    }));
    setPositions([]);
    const emptyPaper: PaperAccountState = {
      balanceUsd: 10000,
      initialBalanceUsd: 10000,
      orders: [],
    };
    setPaperAccount(emptyPaper);
    setPaperSummary(computePaperAccountSummary(emptyPaper));
    setPriceAlertRules([]);
  }, []);

  const checkHealthStatus = useCallback(async () => {
    setCheckingHealth(true);
    try {
      resetBackendCircuitBreaker();
      const health = await fetchJsonSafe<{ sourcesHealth?: DataSourceHealth[] }>(
        '/api/health',
        undefined,
        'Không thể kiểm tra sức khỏe nguồn dữ liệu'
      );
      if (Array.isArray(health.sourcesHealth) && health.sourcesHealth.length > 0) {
        setSourcesHealth(health.sourcesHealth);
      }
    } catch {
      // Preserve existing telemetry during transient health check failure
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  // 1. Instant IndexedDB SWR Hydration + Cross-Tab BroadcastChannel Sync
  useEffect(() => {
    let active = true;
    void readSyncSnapshot('/api/bootstrap', 24 * 3_600_000).then((snap) => {
      if (!active || !snap?.data) return;
      applyBootstrapPayload(snap.data, true);
      setLoading(false);
    });

    const unsubCrossTab = subscribeCrossTabSync((msg) => {
      if (msg.type === 'SNAPSHOT_UPDATED' && msg.key === '/api/bootstrap') {
        applyBootstrapPayload(msg.data, true);
        setLoading(false);
      } else if (msg.type === 'LIVE_TICKS') {
        applyLiveTicksBatch(msg.ticks);
      }
    });

    return () => {
      active = false;
      unsubCrossTab();
    };
  }, [applyBootstrapPayload, applyLiveTicksBatch]);

  // 2. Visibility + Network-Adaptive Bootstrap, Health Sync & PWA Wake-Up Scheduler
  useEffect(() => {
    const flushSafeOfflineQueue = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const pending = readOfflineQueue();
      if (pending.length === 0) {
        setOfflineQueueCount(0);
        return;
      }
      await replayOfflineQueue(async (item) => {
        await fetchJsonSafe(
          item.endpoint,
          {
            method: item.method,
            headers: item.body ? { 'Content-Type': 'application/json' } : undefined,
            body: item.body ? JSON.stringify(item.body) : undefined,
          },
          `Offline replay failed for ${item.kind}`
        );
      });
      setOfflineQueueCount(readOfflineQueue().length);
    };

    const onWakeOrOnline = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      resetBackendCircuitBreaker();
      void flushSafeOfflineQueue().then(() => {
        void loadAll(false);
        void checkHealthStatus();
      });
    };
    window.addEventListener('online', onWakeOrOnline);
    window.addEventListener('pageshow', onWakeOrOnline);

    if (isOnline) {
      void flushSafeOfflineQueue();
    }
    void loadAll(false);
    const streamActive = syncTelemetry.sseConnected || syncTelemetry.directWsConnected;
    const bootstrapDelay = computeAdaptivePollMs({
      baseIntervalMs: 45_000,
      isVisible,
      isOnline,
      streamConnected: streamActive,
      saveData: networkHint.saveData,
      effectiveType: networkHint.effectiveType,
    });
    const healthDelay = computeAdaptivePollMs({
      baseIntervalMs: 35_000,
      isVisible,
      isOnline,
      streamConnected: streamActive,
      saveData: networkHint.saveData,
      effectiveType: networkHint.effectiveType,
    });

    const bootTimer = bootstrapDelay ? setInterval(() => void loadAll(false), bootstrapDelay) : null;
    const healthTimer = healthDelay ? setInterval(() => void checkHealthStatus(), healthDelay) : null;

    return () => {
      window.removeEventListener('online', onWakeOrOnline);
      window.removeEventListener('pageshow', onWakeOrOnline);
      if (bootTimer) clearInterval(bootTimer);
      if (healthTimer) clearInterval(healthTimer);
    };
  }, [
    loadAll,
    checkHealthStatus,
    isVisible,
    isOnline,
    syncTelemetry.sseConnected,
    syncTelemetry.directWsConnected,
    networkHint.saveData,
    networkHint.effectiveType,
  ]);

  // 2.5 Web Locks API Cross-Tab Stream Leader Election (prevents duplicate SSE/WS across multiple open PWA tabs)
  useEffect(() => {
    if (!isOnline || !isVisible) {
      setIsStreamLeader(false);
      return;
    }
    const sub = subscribeStreamLeadership('nexus-stream-leader-v1', setIsStreamLeader);
    return () => {
      sub.release();
    };
  }, [isOnline, isVisible]);

  // 3. Real-Time Multi-Layer Transport: Backend SSE -> 3s Hang Watchdog -> Multi-Exchange Direct WS -> REST Tick Backup
  useEffect(() => {
    if (!isOnline || !isVisible || !isStreamLeader) {
      setSseConnected(false);
      updateRealtimeStreamTelemetry({ sseConnected: false, directWsConnected: false });
      return;
    }

    let disposed = false;
    let es: EventSource | null = null;
    let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let sseWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let sseStallTimer: ReturnType<typeof setTimeout> | null = null;
    let restTickPollTimer: ReturnType<typeof setInterval> | null = null;
    let sseFailures = 0;
    let sseHasDeliveredFrame = false;
    let directWsActive = false;

    const clearSseTimers = () => {
      if (sseWatchdogTimer) {
        clearTimeout(sseWatchdogTimer);
        sseWatchdogTimer = null;
      }
      if (sseStallTimer) {
        clearTimeout(sseStallTimer);
        sseStallTimer = null;
      }
    };

    const directWs = new DirectMarketWebSocketController(
      (ticks, streamHealth) => {
        if (disposed) return;
        applyLiveTicksBatch(ticks, streamHealth);
        broadcastLiveTicks(ticks);
      },
      (connected) => {
        if (disposed) return;
        directWsActive = connected;
        updateRealtimeStreamTelemetry({ directWsConnected: connected });
      }
    );

    const scheduleSseRetry = () => {
      if (disposed || sseReconnectTimer) return;
      const retryMs = computeJitteredBackoffMs(sseFailures, 15_000, 90_000);
      sseReconnectTimer = setTimeout(() => {
        sseReconnectTimer = null;
        openSse();
      }, retryMs);
    };

    const failOverToDirectWs = (reason: 'hang' | 'error' | 'circuit' | 'stall') => {
      if (disposed) return;
      sseHasDeliveredFrame = false;
      setSseConnected(false);
      updateRealtimeStreamTelemetry({ sseConnected: false });
      directWs.start();
      if (reason === 'error' || reason === 'stall') {
        noteBackendProxyUnavailable(false);
      }
    };

    const armSseStallWatchdog = () => {
      if (sseStallTimer) clearTimeout(sseStallTimer);
      sseStallTimer = setTimeout(() => {
        if (disposed) return;
        if (es) {
          try {
            es.close();
          } catch {
            // Ignore
          }
          es = null;
        }
        sseFailures += 1;
        failOverToDirectWs('stall');
        scheduleSseRetry();
      }, 20_000);
    };

    const openSse = () => {
      if (disposed || typeof EventSource === 'undefined') {
        directWs.start();
        return;
      }
      clearSseTimers();
      if (es) {
        try {
          es.close();
        } catch {
          // Ignore
        }
        es = null;
      }

      // If REST bootstrap already hit a 404/proxy outage, engage Edge WS immediately without waiting 3s
      if (isBackendCircuitOpen()) {
        failOverToDirectWs('circuit');
      }

      sseHasDeliveredFrame = false;
      es = new EventSource('/api/stream/market');

      // Watchdog: if SSE hangs in CONNECTING or delivers zero frames within 3s on mobile/PWA, start Direct WS right away
      sseWatchdogTimer = setTimeout(() => {
        if (disposed || sseHasDeliveredFrame) return;
        failOverToDirectWs('hang');
      }, 3_000);

      es.onopen = () => {
        if (disposed) return;
        sseFailures = 0;
        armSseStallWatchdog();
      };

      es.onerror = () => {
        if (disposed) return;
        sseFailures += 1;
        clearSseTimers();
        failOverToDirectWs('error');

        if (es && (sseFailures >= 2 || es.readyState === EventSource.CLOSED || isBackendCircuitOpen())) {
          try {
            es.close();
          } catch {
            // Ignore
          }
          es = null;
          scheduleSseRetry();
        }
      };

      es.onmessage = (ev) => {
        if (disposed) return;
        sseFailures = 0;
        sseHasDeliveredFrame = true;
        if (sseWatchdogTimer) {
          clearTimeout(sseWatchdogTimer);
          sseWatchdogTimer = null;
        }
        armSseStallWatchdog();
        directWs.stop();
        directWsActive = false;
        setSseConnected(true);
        updateRealtimeStreamTelemetry({
          sseConnected: true,
          directWsConnected: false,
          backendReachable: true,
        });
        try {
          const payload = JSON.parse(ev.data) as {
            ticks?: Record<string, { price: number; priceChange24hPct: number; volumeQuote: number }>;
            streamHealth?: DataSourceHealth;
            signals?: TradingSignal[];
            stats?: SignalStats;
            paperTrading?: { account: PaperAccountState; summary: PaperAccountSummary };
            priceAlertRules?: PriceAlertRule[];
            alerts?: AlertEvent[];
            newAlerts?: AlertEvent[];
            privateStateDirty?: boolean;
          };
          applyLiveTicksBatch(payload.ticks, payload.streamHealth);
          if (payload.ticks && Object.keys(payload.ticks).length > 0) {
            broadcastLiveTicks(payload.ticks);
          }
          if (payload.signals) setSignals(payload.signals);
          if (payload.stats) setSignalStats(payload.stats);
          if (payload.paperTrading) {
            setPaperAccount(payload.paperTrading.account);
            setPaperSummary(payload.paperTrading.summary);
          }
          if (payload.priceAlertRules) {
            setPriceAlertRules(payload.priceAlertRules);
          }
          if (payload.alerts) {
            setAlerts(payload.alerts);
          }
          if (payload.newAlerts && payload.newAlerts.length > 0) {
            const actionableToasts = payload.newAlerts.filter(
              (a) => a.type !== 'EARLY_WARNING' && a.type !== 'LIQUIDITY_ANOMALY'
            );
            if (actionableToasts.length > 0) {
              enqueuePushAlerts(actionableToasts);
            }
          }
          if (payload.privateStateDirty && (accessTokenRef.current || isAuthenticatedRef.current)) {
            void refreshPrivateAccountState();
          }
        } catch {
          // Ignore malformed SSE event
        }
      };
    };

    const onStreamWake = () => {
      if (disposed || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      if (!sseHasDeliveredFrame) {
        directWs.reconnectNow();
      }
    };
    window.addEventListener('online', onStreamWake);
    window.addEventListener('pageshow', onStreamWake);

    // Emergency REST tick sync if carrier/corporate firewall blocks both SSE and WebSocket ports
    restTickPollTimer = setInterval(() => {
      if (disposed || sseHasDeliveredFrame || directWsActive) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void fetchDirectMultiExchangeTickers()
        .then(({ tickers, quality }) => {
          if (disposed || sseHasDeliveredFrame || directWsActive || tickers.length === 0) return;
          const batch: Record<string, DirectTickUpdate> = {};
          for (const t of tickers.slice(0, 60)) {
            batch[t.symbol] = {
              symbol: t.symbol,
              price: t.price,
              priceChange24hPct: t.priceChange24hPct,
              volumeQuote: t.volume24hQuote,
            };
          }
          applyLiveTicksBatch(batch, quality.sourcesHealth?.[0]);
          broadcastLiveTicks(batch);
          updateRealtimeStreamTelemetry({
            mode: 'DIRECT_EDGE_REST',
            lastSyncedAt: Date.now(),
          });
        })
        .catch(() => undefined);
    }, 12_000);

    openSse();

    return () => {
      disposed = true;
      window.removeEventListener('online', onStreamWake);
      window.removeEventListener('pageshow', onStreamWake);
      clearSseTimers();
      if (sseReconnectTimer) clearTimeout(sseReconnectTimer);
      if (restTickPollTimer) clearInterval(restTickPollTimer);
      if (es) es.close();
      directWs.stop();
    };
  }, [isOnline, isVisible, isStreamLeader, applyLiveTicksBatch, enqueuePushAlerts, refreshPrivateAccountState]);

  const handleOpenCoin = (symbol: string) => {
    setSelectedCoin(symbol);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRunAgentAnalysis = async (
    symbol: string,
    timeframe: Timeframe,
    mode: AnalysisMode
  ): Promise<DebateSession | null> => {
    if (!isOnline) {
      setBannerError(
        t(
          'Đang ngoại tuyến / dữ liệu STALE — Không thể chạy phân tích 15 AI Agents trực tiếp.',
          'Offline / STALE mode — Live 15 AI Agents analysis requires active network connectivity.'
        )
      );
      return null;
    }
    setIsAnalyzing(true);
    setBannerError(null);
    setDebateStreamProgress({
      phase: 'market_data',
      stepNumber: 1,
      totalSteps: 4,
      labelVi: `Đang khởi tạo luồng phân tích ${symbol} (${timeframe.toUpperCase()})...`,
      labelEn: `Initializing real-time agent stream for ${symbol} (${timeframe.toUpperCase()})...`,
    });
    try {
      let streamedSession: DebateSession | null = null;
      let streamError: string | null = null;

      const streamRes = await postSseStream<DebateStreamEvent>(
        '/api/agents/analyze/stream',
        { symbol, timeframe, mode },
        (evt) => {
          setDebateStreamProgress(evt);
          if (evt.phase === 'complete' && evt.session) {
            streamedSession = evt.session;
          } else if (evt.phase === 'error' && evt.error) {
            streamError = evt.error;
          }
        }
      );

      if (streamError) {
        throw new Error(streamError);
      }

      if (streamedSession) {
        setDebates((prev) => [streamedSession!, ...prev]);
        await loadAll(false);
        return streamedSession;
      }

      // If SSE endpoint returned non-SSE/404 or auth rejection cleanly
      if (!streamRes.ok && streamRes.status !== 404) {
        throw new Error(streamRes.message);
      }

      const session = await fetchJsonSafe<DebateSession>(
        '/api/agents/analyze',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol, timeframe, mode }),
        },
        'Lỗi chạy phân tích đa tác nhân'
      );
      setDebates((prev) => [session, ...prev]);
      await loadAll(false);
      return session;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Lỗi kết nối AI Agent');
      return null;
    } finally {
      setIsAnalyzing(false);
      setDebateStreamProgress(null);
    }
  };

  const handleCancelSignal = async (id: string) => {
    try {
      await fetchJsonSafe(`/api/signals/${id}/cancel`, { method: 'POST' }, 'Không thể hủy tín hiệu');
      await loadAll(false);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể hủy tín hiệu');
    }
  };

  const handleAckAlerts = async (id?: string) => {
    if (!id || id.startsWith('ALT-EW-')) {
      ackEarlyAlert(id);
      if (id?.startsWith('ALT-EW-')) return;
    }
    if (!isOnline) {
      setAlerts((prev) => prev.map((a) => (!id || a.id === id ? { ...a, acknowledged: true } : a)));
      const queued = enqueueOfflineMutation({
        kind: 'ALERT_ACK',
        endpoint: '/api/alerts/ack',
        method: 'POST',
        body: { id },
        dedupeKey: `ALERT_ACK:${id || 'ALL'}`,
      });
      setOfflineQueueCount(queued.queueLength);
      return;
    }
    try {
      const json = await fetchJsonSafe<{ alerts?: AlertEvent[] }>(
        '/api/alerts/ack',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        },
        'Không thể cập nhật trạng thái cảnh báo'
      );
      setAlerts(json.alerts || []);
    } catch {
      // Ignore silent ack error
    }
  };

  const handleAddPosition = async (pos: Omit<PortfolioPosition, 'id' | 'openedAt'>, equity?: number) => {
    try {
      await fetchJsonSafe(
        '/api/portfolio',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...pos, accountEquityUsd: equity }),
        },
        'Không thể thêm vị thế'
      );
      await loadAll(false);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể thêm vị thế');
    }
  };

  const handleDeletePosition = async (id: string) => {
    try {
      await fetchJsonSafe(`/api/portfolio/${id}`, { method: 'DELETE' }, 'Không thể xóa vị thế');
      await loadAll(false);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể xóa vị thế');
    }
  };

  const handleOpenPaperTrade = (draft: PaperOrderDraft) => {
    setPaperDraft(draft);
    setSelectedCoin(null);
    setActiveTab('workspace');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePlacePaperOrder = async (payload: {
    symbol: string;
    side: 'LONG' | 'SHORT';
    orderType: PaperOrderType;
    leverage: number;
    quantity: number;
    limitPrice?: number;
    stopLoss: number;
    takeProfit1?: number;
    takeProfit2: number;
    trailingStopPct?: number;
    autoBreakeven: boolean;
    signalId?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const json = await fetchJsonSafe<{ account: PaperAccountState; summary: PaperAccountSummary }>(
        '/api/paper-trading/order',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        'Không thể đặt lệnh mô phỏng.'
      );
      setPaperAccount(json.account);
      setPaperSummary(json.summary);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
    }
  };

  const handleModifyPaperOrder = async (
    orderId: string,
    patch: { stopLoss?: number; takeProfit2?: number; trailingStopPct?: number; autoBreakeven?: boolean }
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const json = await fetchJsonSafe<{ account: PaperAccountState; summary: PaperAccountSummary }>(
        `/api/paper-trading/order/${orderId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        },
        'Không thể sửa thông số lệnh.'
      );
      setPaperAccount(json.account);
      setPaperSummary(json.summary);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
    }
  };

  const handleCloseOrCancelPaperOrder = async (orderId: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const json = await fetchJsonSafe<{ account: PaperAccountState; summary: PaperAccountSummary }>(
        `/api/paper-trading/order/${orderId}/close`,
        { method: 'POST' },
        'Không thể đóng/hủy lệnh.'
      );
      setPaperAccount(json.account);
      setPaperSummary(json.summary);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
    }
  };

  const handleResetPaperAccount = async (initialBalanceUsd: number) => {
    try {
      const json = await fetchJsonSafe<{ account: PaperAccountState; summary: PaperAccountSummary }>(
        '/api/paper-trading/reset',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initialBalanceUsd }),
        },
        'Không thể đặt lại tài khoản mô phỏng.'
      );
      setPaperAccount(json.account);
      setPaperSummary(json.summary);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể đặt lại tài khoản mô phỏng.');
    }
  };

  const handleOpenPriceAlert = (draft: PriceAlertDraft) => {
    setPriceAlertDraft(draft);
    setPaperDraft(null);
    setSelectedCoin(null);
    setActiveTab('workspace');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCreatePriceAlert = async (payload: {
    symbol: string;
    condition: PriceAlertCondition;
    targetPrice?: number;
    zoneMin?: number;
    zoneMax?: number;
    note?: string;
    suggestedSide?: 'LONG' | 'SHORT';
    repeatMode: 'ONCE' | 'RECURRING';
    pushEnabled: boolean;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const json = await fetchJsonSafe<{
        rules?: PriceAlertRule[];
        alerts?: AlertEvent[];
        newlyTriggeredAlerts?: AlertEvent[];
      }>(
        '/api/price-alerts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        'Không thể tạo ngưỡng giá.'
      );
      if (Array.isArray(json.rules)) setPriceAlertRules(json.rules);
      if (Array.isArray(json.alerts)) setAlerts(json.alerts);
      if (Array.isArray(json.newlyTriggeredAlerts) && json.newlyTriggeredAlerts.length > 0) {
        enqueuePushAlerts(json.newlyTriggeredAlerts);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
    }
  };

  const handleUpdatePriceAlert = async (
    id: string,
    patch: { status?: 'ACTIVE' | 'PAUSED'; pushEnabled?: boolean; repeatMode?: 'ONCE' | 'RECURRING' }
  ) => {
    if (!isOnline) {
      setPriceAlertRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
      const queued = enqueueOfflineMutation({
        kind: 'PRICE_ALERT_TOGGLE',
        endpoint: `/api/price-alerts/${id}`,
        method: 'PATCH',
        body: patch,
        dedupeKey: `PRICE_ALERT_TOGGLE:${id}`,
      });
      setOfflineQueueCount(queued.queueLength);
      return;
    }
    try {
      const json = await fetchJsonSafe<{ rules?: PriceAlertRule[] }>(
        `/api/price-alerts/${id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        },
        'Không thể cập nhật ngưỡng giá'
      );
      if (Array.isArray(json.rules)) setPriceAlertRules(json.rules);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể cập nhật ngưỡng giá');
    }
  };

  const handleDeletePriceAlert = async (id: string) => {
    try {
      const json = await fetchJsonSafe<{ rules?: PriceAlertRule[] }>(
        `/api/price-alerts/${id}`,
        { method: 'DELETE' },
        'Không thể xóa ngưỡng giá'
      );
      if (Array.isArray(json.rules)) setPriceAlertRules(json.rules);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Không thể xóa ngưỡng giá');
    }
  };

  const handleDeleteAlert = async (id: string) => {
    if (id.startsWith('ALT-EW-')) {
      deleteEarlyAlert(id);
      return;
    }
    try {
      const json = await fetchJsonSafe<{ alerts?: AlertEvent[] }>(
        `/api/alerts/${id}`,
        { method: 'DELETE' },
        'Không thể xóa thông báo'
      );
      setAlerts(json.alerts || []);
    } catch {
      // Ignore silent error
    }
  };

  const handleClearReadAlerts = async () => {
    clearReadEarlyAlerts();
    try {
      const json = await fetchJsonSafe<{ alerts?: AlertEvent[] }>(
        '/api/alerts/clear-read',
        { method: 'POST' },
        'Không thể dọn thông báo đã đọc'
      );
      setAlerts(json.alerts || []);
    } catch {
      // Ignore silent error
    }
  };

  const handleRequestPushPermission = async () => {
    const perm = await requestBrowserNotificationPermission();
    setPushPermission(perm);
  };

  const handleSendTestPush = () => {
    const samplePrice = btcTicker?.price || priceMap.BTCUSDT || 60000;
    const testAlert: AlertEvent = {
      id: `ALT-TEST-${Date.now()}`,
      type: 'PRICE_THRESHOLD',
      priority: 'CAO',
      symbol: 'BTCUSDT',
      title: 'BTCUSDT: Thông báo đẩy kiểm tra hệ thống',
      message: `Hệ thống Push Alert đang hoạt động. Giá BTC trực tiếp: $${samplePrice.toLocaleString('en-US')}.`,
      timestamp: Date.now(),
      acknowledged: false,
      suggestedSide: 'LONG',
    };
    enqueuePushAlerts([testAlert]);
  };

  const navItems: Array<{ id: PrimaryTab; label: string; shortLabel?: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'overview', label: t('Tổng quan', 'Overview'), icon: LayoutDashboard },
    { id: 'scanner', label: t('Quét thị trường', 'Scanner'), shortLabel: t('Quét Coin', 'Scanner'), icon: Radar },
    { id: 'signals', label: t('Tín hiệu', 'Signals'), icon: Signal },
    { id: 'agents', label: 'AI Agents', icon: Cpu },
    { id: 'workspace', label: 'Workspace', icon: Box },
  ];

  const latestDebate = debates[0] ?? null;

  // Real-time synchronized derived views so Paper Trading, Portfolio Risk, and Signal Ledger stay live between REST polls
  const livePaperEvaluation = useMemo(
    () => evaluatePaperAccountWithPrices(paperAccount, priceMap),
    [paperAccount, priceMap]
  );
  const livePaperSummary = useMemo(
    () => computePaperAccountSummary(livePaperEvaluation.account),
    [livePaperEvaluation.account]
  );
  const liveRiskSummary = useMemo(
    () =>
      positions.length > 0
        ? analyzePortfolioRisk(positions, priceMap, accountEquityUsd)
        : riskSummary,
    [positions, priceMap, accountEquityUsd, riskSummary]
  );
  const liveSignalsEvaluation = useMemo(
    () =>
      signals.length > 0
        ? evaluateSignalsWithPrices(signals, priceMap, new Set())
        : { signals, changed: false },
    [signals, priceMap]
  );
  const liveSignalStats = useMemo(
    () =>
      liveSignalsEvaluation.signals.length > 0
        ? computeSignalPerformanceStats(liveSignalsEvaluation.signals)
        : signalStats,
    [liveSignalsEvaluation.signals, signalStats]
  );

  const handleCommandAction = (action: CommandAction) => {
    if (action.type === 'coin') {
      handleOpenCoin(action.symbol);
    } else if (action.type === 'tab') {
      setSelectedCoin(null);
      setActiveTab(action.tab);
      if (action.tab === 'scanner' && (action.subTab === 'table' || action.subTab === 'heatmap')) {
        setScannerSubTab(action.subTab);
      } else if (
        action.tab === 'workspace' &&
        (action.subTab === '3d' ||
          action.subTab === 'portfolio' ||
          action.subTab === 'correlation' ||
          action.subTab === 'paper' ||
          action.subTab === 'alerts' ||
          action.subTab === 'governance')
      ) {
        setWorkspaceSubTab(action.subTab);
      }
    } else if (action.type === 'refresh') {
      void loadAll(true);
    } else if (action.type === 'debate') {
      void handleRunAgentAnalysis(action.symbol, '1h', 'full_debate').then((res) => {
        if (res) {
          setSelectedCoin(null);
          setActiveTab('agents');
        }
      });
    }
  };

  const viewKey = selectedCoin ? `coin-${selectedCoin}` : `tab-${activeTab}`;

  return (
    <MotionConfig reducedMotion="user">
    <div className="relative min-h-screen bg-[#0A0908] text-stone-100 pb-20 lg:pb-8">
      {/* Subtle atmospheric top warmth (non-distracting ambient depth) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_75%_50%_at_50%_-12%,rgba(245,158,11,0.085),transparent)]"
      />

      {/* Desktop & Mobile Compact Top Bar (Three-Zone Contract) */}
      <header className="sticky top-0 z-30 border-b border-stone-800/90 bg-[#0A0908]/92 backdrop-blur-md">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/35 to-transparent"
        />
        <div className="mx-auto max-w-7xl px-3 sm:px-4 h-[52px] lg:h-16 flex items-center justify-between gap-2 sm:gap-6">
          {/* Zone 1: Single-line Brand Title */}
          <button
            type="button"
            onClick={() => {
              setSelectedCoin(null);
              setActiveTab('overview');
            }}
            className="nexus-pressable inline-flex items-center gap-1.5 sm:gap-2 text-left font-display text-[13px] sm:text-base font-bold tracking-tight text-stone-50 whitespace-nowrap shrink-0"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="2.5"
                y="2.5"
                width="19"
                height="19"
                rx="5"
                stroke="#F59E0B"
                strokeOpacity="0.65"
                strokeWidth="1.5"
                fill="rgba(245, 158, 11, 0.10)"
              />
              <path
                d="M7.5 16V8L16.5 16V8"
                stroke="#FBBF24"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              NEXUS <span className="hidden xs:inline sm:inline">CRYPTO </span>
              <span className="text-amber-400">AI</span>
            </span>
          </button>

          {/* Zone 2: 5 concise single-line nav links (Desktop) */}
          <nav aria-label={t('Điều hướng chính', 'Main Navigation')} className="hidden lg:flex items-center gap-6">
            {navItems.map((item) => {
              const active = !selectedCoin && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedCoin(null);
                    setActiveTab(item.id);
                  }}
                  className={`relative text-sm font-medium whitespace-nowrap shrink-0 pb-1.5 transition-colors ${
                    active ? 'text-amber-300' : 'text-stone-400 hover:text-stone-100'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="nexus-desktop-nav-underline"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-orange-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language Switcher, Cross-Device PWA & Primary Action */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              data-testid="locale-toggle-btn"
              onClick={toggleLocale}
              aria-label={t('Chuyển sang Tiếng Anh (EN)', 'Switch to Vietnamese (VI)')}
              title={t('Song ngữ Anh - Việt (EN / VI)', 'Bilingual English - Vietnamese (EN / VI)')}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-[#12100E] px-2 py-1.5 font-mono text-[11px] font-semibold transition-colors hover:border-amber-500/45 whitespace-nowrap shrink-0 min-h-[36px]"
            >
              <span className={locale === 'vi' ? 'text-amber-300' : 'text-stone-500'}>VI</span>
              <span className="text-stone-600">/</span>
              <span className={locale === 'en' ? 'text-amber-300' : 'text-stone-500'}>EN</span>
            </button>
            <button
              type="button"
              data-testid="auth-status-btn"
              onClick={() => setAuthModalOpen(true)}
              aria-label={
                authInfo?.user
                  ? `${authInfo.user.role} account`
                  : authInfo && !authInfo.adminClaimed
                  ? t('Thiết lập tài khoản Admin', 'Claim Admin Account')
                  : t('Đăng nhập tài khoản', 'Sign In')
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                authInfo?.user
                  ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-300 hover:border-emerald-400/60'
                  : authInfo && !authInfo.adminClaimed
                  ? 'border-amber-500/45 bg-amber-950/25 text-amber-200 hover:border-amber-400/65'
                  : 'border-stone-700 bg-[#12100E] text-stone-300 hover:border-amber-500/45'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {authInfo?.user
                  ? authInfo.user.role
                  : authInfo && !authInfo.adminClaimed
                  ? t('Admin', 'Claim Admin')
                  : t('Đăng nhập', 'Sign In')}
              </span>
              <span className="sm:hidden">
                {authInfo?.user ? authInfo.user.role : authInfo && !authInfo.adminClaimed ? 'Admin' : 'Auth'}
              </span>
            </button>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => loadAll(true)}
              disabled={refreshing}
              className="nexus-pressable nexus-cta-gold inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[36px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="sm:hidden">{t('Quét', 'Scan')}</span>
              <span className="hidden sm:inline">{t('Quét thị trường', 'Scan Market')}</span>
            </button>
          </div>
        </div>
      </header>

      <HealthMonitorBar
        sourcesHealth={sourcesHealth}
        sseConnected={sseConnected}
        syncMode={syncTelemetry.mode}
        lastSyncedAt={syncTelemetry.lastSyncedAt}
        offlineQueueCount={offlineQueueCount}
        isStaleData={!isOnline || syncTelemetry.mode === 'OFFLINE' || syncTelemetry.mode === 'CACHE_HYDRATED' || Boolean(dataQuality?.isStale)}
        isChecking={checkingHealth}
        onCheckHealth={checkHealthStatus}
        onOpenDataWorkspace={() => {
          setSelectedCoin(null);
          setWorkspaceSubTab('data');
          setActiveTab('workspace');
        }}
      />

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl px-4 pt-5 pb-20 space-y-4">
        {(!isOnline || syncTelemetry.mode === 'OFFLINE' || (syncTelemetry.mode === 'CACHE_HYDRATED' && Boolean(dataQuality?.isStale))) && (
          <div
            role="status"
            data-testid="stale-data-banner"
            className="rounded-xl border border-amber-500/45 bg-amber-950/35 px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              {t(
                'STALE / NGOẠI TUYẾN: Đang hiển thị ảnh chụp bộ nhớ đệm gần nhất. Khóa tín hiệu và đặt lệnh trực tiếp tạm khóa để bảo vệ an toàn.',
                'STALE / OFFLINE CACHE: Displaying cached snapshot. Live signal locking and trade execution are paused for safety.'
              )}
              {offlineQueueCount > 0
                ? t(` (${offlineQueueCount} thao tác an toàn đang chờ đồng bộ)`, ` (${offlineQueueCount} safe updates queued for sync)`)
                : ''}
            </span>
            <button
              type="button"
              onClick={() => void loadAll(true)}
              className="rounded-md border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              {t('Thử đồng bộ lại', 'Retry Sync')}
            </button>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-950/25 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2"
          >
            <span>{bannerError}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadAll(true)}
                className="rounded-md border border-rose-400/40 bg-rose-900/30 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-800/40"
              >
                {t('Thử lại', 'Retry')}
              </button>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                aria-label={t('Đóng thông báo lỗi', 'Dismiss error')}
                className="rounded-md px-2 py-1 text-[11px] text-rose-300 hover:text-white"
              >
                {t('Đóng', 'Close')}
              </button>
            </div>
          </div>
        )}

        {isAnalyzing && (
          <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {t(
                '15 AI Agents đang thu thập dữ liệu sàn, phân tích định lượng và phản biện chéo...',
                '15 AI Agents are collecting multi-exchange feeds, running quant models, and cross-examining...'
              )}
            </span>
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((k) => (
                <div key={k} className="h-24 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />
              ))}
            </div>
            <div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton flex items-center justify-center text-sm text-stone-400">
              {t('Đang kết nối dữ liệu thị trường thực tế...', 'Connecting to live multi-exchange market feeds...')}
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={viewKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {selectedCoin ? (
                <Suspense fallback={<div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
                  <CoinAnalysisView
                    symbol={selectedCoin}
                    livePrice={priceMap[selectedCoin]}
                    priceMap={priceMap}
                    scannerRows={scannerRows}
                    onBack={() => setSelectedCoin(null)}
                    onRunAgentAnalysis={handleRunAgentAnalysis}
                    isAnalyzing={isAnalyzing}
                    latestDebate={latestDebate}
                    debates={debates}
                    onOpenDebateTab={() => {
                      setSelectedCoin(null);
                      setActiveTab('agents');
                    }}
                    onOpenPaperTrade={handleOpenPaperTrade}
                    onOpenPriceAlert={handleOpenPriceAlert}
                  />
                </Suspense>
              ) : activeTab === 'overview' ? (
                <DashboardView
                  btcTicker={btcTicker}
                  ethTicker={ethTicker}
                  priceMap={priceMap}
                  global={global}
                  regime={regime}
                  dataQuality={dataQuality}
                  earlyAlpha={earlyAlpha}
                  smartSnapshot={smartSnapshot}
                  tickBuffers={tickBuffers}
                  smartPreferences={smartPreferences}
                  onUpdateSmartPreferences={updateSmartPreferences}
                  soundEnabled={soundEnabled}
                  onToggleSound={() => setSoundEnabled((prev) => !prev)}
                  onAckAlert={handleAckAlerts}
                  liveTicks={liveTicksMap}
                  sourcesHealth={sourcesHealth}
                  advancingPct={advancingPct}
                  tickersCount={tickersCount}
                  scannerRows={scannerRows}
                  signals={liveSignalsEvaluation.signals}
                  debates={debates}
                  news={news}
                  macro={macro}
                  onMacroUpdated={setMacro}
                  alerts={combinedAlerts}
                  onOpenCoin={handleOpenCoin}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onOpenHeatmap={() => {
                    setSelectedCoin(null);
                    setScannerSubTab('heatmap');
                    setActiveTab('scanner');
                  }}
                  onOpenCommandPalette={() => setCommandOpen(true)}
                  onNewsUpdated={setNews}
                  onQuickDebate={async (sym) => {
                    const res = await handleRunAgentAnalysis(sym, '1h', 'full_debate');
                    if (res) setActiveTab('agents');
                  }}
                />
              ) : activeTab === 'scanner' ? (
                <Suspense fallback={<div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
                  <ScannerView
                    rows={scannerRows}
                    priceMap={priceMap}
                    tickersCount={tickersCount}
                    requestedSubTab={scannerSubTab}
                    onSubTabChange={setScannerSubTab}
                    onOpenCoin={handleOpenCoin}
                    onOpenPriceAlert={handleOpenPriceAlert}
                    onRefresh={() => loadAll(true)}
                    isRefreshing={refreshing}
                  />
                </Suspense>
              ) : activeTab === 'signals' ? (
                <Suspense fallback={<div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
                  <SignalsPerformanceView
                    signals={liveSignalsEvaluation.signals}
                    stats={liveSignalStats}
                  priceMap={priceMap}
                  onCancelSignal={handleCancelSignal}
                  onOpenCoin={handleOpenCoin}
                  onOpenPaperTrade={handleOpenPaperTrade}
                  onOpenPriceAlert={handleOpenPriceAlert}
                  isRunningAgentDebate={isAnalyzing}
                  onRunAgentDebate={async (sym, tf) => {
                    const res = await handleRunAgentAnalysis(sym, tf, 'full_debate');
                    if (res) {
                      setSelectedCoin(null);
                      setActiveTab('agents');
                    }
                  }}
                  onLockSignal={async (symbol, timeframe) => {
                    if (!isOnline) {
                      return {
                        ok: false,
                        message: t(
                          'Đang ngoại tuyến / dữ liệu STALE — Khóa tín hiệu bị vô hiệu hóa để tránh sai lệch giá.',
                          'Offline / STALE market data — Signal locking disabled for safety.'
                        ),
                      };
                    }
                    try {
                      const json = await fetchJsonSafe<{
                        signal: TradingSignal;
                        alreadyExists: boolean;
                        signals: TradingSignal[];
                        stats: SignalStats;
                      }>(
                        '/api/signals/lock',
                        {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ symbol, timeframe }),
                        },
                        'Không thể lưu tín hiệu vào sổ cái'
                      );
                      setSignals(json.signals || []);
                      setSignalStats(json.stats || null);
                      return {
                        ok: true,
                        message: json.alreadyExists
                          ? `${symbol} (${timeframe.toUpperCase()}) đã tồn tại trong Sổ cái gần đây.`
                          : `Đã lưu tín hiệu ${symbol} ${json.signal.direction} (${json.signal.qualityTier}) vào Sổ cái.`,
                      };
                    } catch (err) {
                      return {
                        ok: false,
                        message: err instanceof Error ? err.message : 'Lỗi lưu tín hiệu',
                      };
                    }
                  }}
                  onScanAndPublish={async (timeframe) => {
                    if (!isOnline) {
                      return {
                        ok: false,
                        message: t(
                          'Đang ngoại tuyến / dữ liệu STALE — Không thể quét và phát hành tín hiệu mới.',
                          'Offline / STALE market data — Live signal scan disabled.'
                        ),
                      };
                    }
                    try {
                      const json = await fetchJsonSafe<{
                        added: TradingSignal[];
                        signals: TradingSignal[];
                        stats: SignalStats;
                        alerts?: AlertEvent[];
                      }>(
                        '/api/signals/scan',
                        {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ timeframe, maxPublish: 3 }),
                        },
                        'Không thể quét và phát hành tín hiệu mới'
                      );
                      setSignals(json.signals || []);
                      setSignalStats(json.stats || null);
                      if (Array.isArray(json.alerts)) setAlerts(json.alerts);
                      return {
                        ok: true,
                        message:
                          json.added.length > 0
                            ? `Đã phát hành ${json.added.length} tín hiệu mới (${json.added.map((s) => `${s.asset} ${s.direction}`).join(', ')}).`
                            : 'Radar đã quét xong — các kèo tốt nhất hiện tại đã được theo dõi trong Sổ cái.',
                      };
                    } catch (err) {
                      return {
                        ok: false,
                        message: err instanceof Error ? err.message : 'Lỗi phát hành tín hiệu',
                      };
                    }
                  }}
                  />
                </Suspense>
              ) : activeTab === 'agents' ? (
                <Suspense fallback={<div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
                  <AgentsDebateView
                    debates={debates}
                    onRunDebate={handleRunAgentAnalysis}
                    isAnalyzing={isAnalyzing}
                    streamProgress={debateStreamProgress}
                  />
                </Suspense>
              ) : (
                <Suspense fallback={<div className="h-64 rounded-xl border border-stone-800 bg-[#12100E] nexus-skeleton" />}>
                  <WorkspaceHubView
                    agentReports={latestDebate?.agentReports ?? []}
                    latestDebate={latestDebate}
                    isRunningDebate={isAnalyzing}
                    global={global}
                    sourcesHealth={sourcesHealth}
                    news={news}
                    alerts={combinedAlerts}
                    positions={positions}
                    accountEquityUsd={accountEquityUsd}
                    priceMap={priceMap}
                    riskSummary={liveRiskSummary}
                    paperAccount={livePaperEvaluation.account}
                    paperSummary={livePaperSummary}
                    scannerRows={scannerRows}
                    macro={macro}
                    paperDraft={paperDraft}
                    priceAlertRules={priceAlertRules}
                    priceAlertDraft={priceAlertDraft}
                    pushPermission={pushPermission}
                    soundEnabled={soundEnabled}
                    currentUser={authInfo?.user ?? null}
                    onOpenAuthModal={() => setAuthModalOpen(true)}
                    requestedSubTab={workspaceSubTab}
                    onSubTabChange={setWorkspaceSubTab}
                    onToggleSound={() => setSoundEnabled((prev) => !prev)}
                    onRequestPushPermission={handleRequestPushPermission}
                    onSendTestPush={handleSendTestPush}
                    onClearPriceAlertDraft={() => setPriceAlertDraft(null)}
                    onCreatePriceAlert={handleCreatePriceAlert}
                    onUpdatePriceAlert={handleUpdatePriceAlert}
                    onDeletePriceAlert={handleDeletePriceAlert}
                    onDeleteAlert={handleDeleteAlert}
                    onClearReadAlerts={handleClearReadAlerts}
                    onOpenCoin={handleOpenCoin}
                    onOpenPaperTrade={handleOpenPaperTrade}
                    onClearPaperDraft={() => setPaperDraft(null)}
                    onPlacePaperOrder={handlePlacePaperOrder}
                    onModifyPaperOrder={handleModifyPaperOrder}
                    onCloseOrCancelPaperOrder={handleCloseOrCancelPaperOrder}
                    onResetPaperAccount={handleResetPaperAccount}
                    onAckAlerts={handleAckAlerts}
                    onAddPosition={handleAddPosition}
                    onDeletePosition={handleDeletePosition}
                  />
                </Suspense>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <AppFooter />

      {/* Floating Ergonomic Quick Command & Back-to-Top Dock */}
      <AnimatePresence>
        {showScrollTop && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed bottom-20 lg:bottom-6 right-4 z-30 flex items-center gap-1.5 rounded-xl border border-stone-800/95 bg-[#12100E]/95 p-1 shadow-xl backdrop-blur-md"
          >
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label={t('Mở bảng tìm nhanh', 'Open command palette')}
              className="nexus-pressable hidden sm:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-300 hover:bg-amber-500/12 hover:text-amber-200 min-h-[36px] whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('Tìm nhanh', 'Search')}</span>
              <span className="font-mono text-[10px] text-stone-500">⌘K</span>
            </button>
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              aria-label={t('Cuộn về đầu trang', 'Scroll to top')}
              data-testid="back-to-top-btn"
              className="nexus-pressable inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/12 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 min-h-[36px] whitespace-nowrap"
            >
              <ArrowUp className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">{t('Đầu trang', 'Top')}</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Android & iOS Fixed Bottom Navigation (<= 60px height, >= 44px touch targets) */}
      <nav
        aria-label={t('Điều hướng di động', 'Mobile Navigation')}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-stone-800/90 bg-[#0A0908]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-[58px]">
          {navItems.map((item) => {
            const active = !selectedCoin && activeTab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedCoin(null);
                  setActiveTab(item.id);
                }}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  active ? 'text-amber-400' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nexus-mobile-nav-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 left-3 right-3 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-orange-400"
                  />
                )}
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.id === 'signals' && signals.length > 0 && (
                    <span
                      aria-label={t(`${signals.length} tín hiệu`, `${signals.length} signals`)}
                      className="absolute -top-1 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-[9px] font-mono font-bold text-stone-950 flex items-center justify-center leading-none"
                    >
                      {signals.length > 99 ? '99+' : signals.length}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium whitespace-nowrap truncate max-w-[72px]">
                  {item.shortLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {commandOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            open={commandOpen}
            onClose={() => setCommandOpen(false)}
            scannerRows={scannerRows}
            priceMap={priceMap}
            onExecute={handleCommandAction}
          />
        </Suspense>
      )}

      <PushToastStack
        toasts={pushToasts}
        onDismiss={(id) => setPushToasts((prev) => prev.filter((x) => x.id !== id))}
        onDismissAll={() => setPushToasts([])}
        onOpenCoin={handleOpenCoin}
        onOpenPaperTrade={handleOpenPaperTrade}
      />

      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthSecurityModal
            open={authModalOpen}
            onClose={() => setAuthModalOpen(false)}
            authInfo={authInfo}
            onAuthenticated={handleAuthenticated}
            onPasswordRotated={handlePasswordRotated}
            onLoggedOut={handleLoggedOut}
          />
        </Suspense>
      )}

      <PWAUpdateBanner />
      <OfflineIndicator />
    </div>
    </MotionConfig>
  );
}
