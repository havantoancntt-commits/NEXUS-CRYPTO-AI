import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EarlyAlphaLiveTickOverlay } from '../engine/earlyAlpha';
import {
  appendTickSample,
  computeSmartEarlyWarnings,
  evaluateSmartEarlyWarningAlerts,
  SmartEarlyWarningAlertState,
  SmartEarlyWarningPreferences,
  SmartEarlyWarningSnapshot,
  SmartTickSample,
} from '../engine/smartEarlyWarning';
import {
  AlertEvent,
  DataSourceHealth,
  MarketTicker,
  ScannerRow,
} from '../engine/types';

const PREFS_STORAGE_KEY = 'nexus_smart_ew_prefs_v2';
const ALERTS_STORAGE_KEY = 'nexus_smart_ew_alerts_v1';
const COOLDOWN_STORAGE_KEY = 'nexus_smart_ew_cooldown_v2';

const DEFAULT_PREFS: SmartEarlyWarningPreferences = {
  minScore: 72,
  deliveryMode: 'INLINE_ONLY',
  anomalyGuardEnabled: true,
};

function readStoredPrefs(): SmartEarlyWarningPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<SmartEarlyWarningPreferences>;
    const validMode =
      parsed.deliveryMode === 'INLINE_ONLY' ||
      parsed.deliveryMode === 'CRITICAL_POPUP' ||
      parsed.deliveryMode === 'MUTED';
    return {
      minScore:
        typeof parsed.minScore === 'number' && [58, 72, 84].includes(parsed.minScore)
          ? parsed.minScore
          : DEFAULT_PREFS.minScore,
      deliveryMode: validMode ? parsed.deliveryMode! : DEFAULT_PREFS.deliveryMode,
      anomalyGuardEnabled:
        typeof parsed.anomalyGuardEnabled === 'boolean'
          ? parsed.anomalyGuardEnabled
          : DEFAULT_PREFS.anomalyGuardEnabled,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function readStoredAlertState(): SmartEarlyWarningAlertState {
  const empty: SmartEarlyWarningAlertState = {
    lastTriggeredAtByKey: {},
    lastSymbolTriggeredAt: {},
    lastScoreByKey: {},
  };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<SmartEarlyWarningAlertState>;
    const cutoff = Date.now() - 2 * 3600_000;
    const cleanMap = (rec?: Record<string, number>) => {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(rec ?? {})) {
        if (typeof v === 'number' && v > cutoff) out[k] = v;
      }
      return out;
    };
    const nextByKey = cleanMap(parsed.lastTriggeredAtByKey);
    const nextScores: Record<string, number> = {};
    for (const k of Object.keys(nextByKey)) {
      const s = parsed.lastScoreByKey?.[k];
      if (typeof s === 'number') nextScores[k] = s;
    }
    return {
      lastTriggeredAtByKey: nextByKey,
      lastSymbolTriggeredAt: cleanMap(parsed.lastSymbolTriggeredAt),
      lastScoreByKey: nextScores,
    };
  } catch {
    return empty;
  }
}

function readStoredEarlyAlerts(): AlertEvent[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AlertEvent[];
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - 24 * 3600_000;
    return parsed.filter((a) => a && a.id && a.timestamp > cutoff).slice(0, 30);
  } catch {
    return [];
  }
}

export interface UseSmartEarlyWarningsParams {
  scannerRows: ScannerRow[];
  btcTicker: MarketTicker | null;
  liveTicksMap: Record<string, EarlyAlphaLiveTickOverlay>;
  sourcesHealth: DataSourceHealth[];
  onTriggerPushAlerts: (alerts: AlertEvent[]) => void;
}

export function useSmartEarlyWarnings({
  scannerRows,
  btcTicker,
  liveTicksMap,
  sourcesHealth,
  onTriggerPushAlerts,
}: UseSmartEarlyWarningsParams) {
  const [preferences, setPreferences] = useState<SmartEarlyWarningPreferences>(readStoredPrefs);
  const [earlyAlerts, setEarlyAlerts] = useState<AlertEvent[]>(readStoredEarlyAlerts);
  const [tickBuffers, setTickBuffers] = useState<Record<string, SmartTickSample[]>>({});

  const buffersRef = useRef<Record<string, SmartTickSample[]>>({});
  const lastLiveTickAtRef = useRef<Record<string, number>>({});
  const alertStateRef = useRef<SmartEarlyWarningAlertState>(readStoredAlertState());
  const seededBaselineRef = useRef(false);
  const mountedAtRef = useRef(Date.now());
  const streamUpdateCountRef = useRef(0);
  const lastInlineEvalAtRef = useRef(0);
  const lastPopupAtRef = useRef(0);

  // Persist preferences & local early warning alerts cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage quota errors
    }
  }, [preferences]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(earlyAlerts.slice(0, 30)));
    } catch {
      // Ignore storage quota errors
    }
  }, [earlyAlerts]);

  // Append real-time WebSocket/SSE ticks into rolling per-symbol buffers
  useEffect(() => {
    const entries = Object.entries(liveTicksMap);
    if (entries.length === 0) return;

    let anyUpdated = false;
    const nextBuffers = { ...buffersRef.current };

    for (const [sym, tick] of entries) {
      if (!tick || !Number.isFinite(tick.price) || tick.price <= 0) continue;
      const tickTs = tick.updatedAt ?? Date.now();
      const prevTs = lastLiveTickAtRef.current[sym] ?? 0;
      if (tickTs <= prevTs) continue;

      lastLiveTickAtRef.current[sym] = tickTs;
      nextBuffers[sym] = appendTickSample(nextBuffers[sym], {
        ts: tickTs,
        price: tick.price,
        velocity1mPct: tick.velocity1mPct,
        crossExchangeSpreadBps: tick.crossExchangeSpreadBps,
        consensusSources: tick.consensusSources,
        leadVenue: tick.leadVenue,
        venuePrices: tick.venuePrices,
      });
      anyUpdated = true;
    }

    if (anyUpdated) {
      // Keep memory bounded to most active symbols (up to 90 symbols)
      const keys = Object.keys(nextBuffers);
      if (keys.length > 90) {
        keys
          .sort((a, b) => (lastLiveTickAtRef.current[a] ?? 0) - (lastLiveTickAtRef.current[b] ?? 0))
          .slice(0, keys.length - 90)
          .forEach((k) => {
            delete nextBuffers[k];
          });
      }
      buffersRef.current = nextBuffers;
      streamUpdateCountRef.current += 1;
      setTickBuffers(nextBuffers);
    }
  }, [liveTicksMap]);

  const snapshot = useMemo<SmartEarlyWarningSnapshot>(() => {
    const tickerPool: MarketTicker[] = scannerRows.map((r) => r.ticker);
    if (btcTicker && !tickerPool.some((tk) => tk.symbol === 'BTCUSDT')) {
      tickerPool.unshift(btcTicker);
    }
    if (tickerPool.length === 0) {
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
    }
    return computeSmartEarlyWarnings({
      tickers: tickerPool,
      scannerRows,
      liveTicks: liveTicksMap,
      tickBuffers,
      streamHealth: sourcesHealth,
      minScore: 48,
      now: Date.now(),
      limit: 20,
    });
  }, [scannerRows, btcTicker, liveTicksMap, tickBuffers, sourcesHealth]);

  // Evaluate inline early warnings quietly; ONLY emit floating popups if user explicitly opted into CRITICAL_POPUP
  useEffect(() => {
    if (snapshot.warnings.length === 0 || preferences.deliveryMode === 'MUTED') return;
    const now = Date.now();

    const persistCooldown = (state: SmartEarlyWarningAlertState) => {
      alertStateRef.current = state;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(state));
        } catch {
          // Ignore storage quota errors
        }
      }
    };

    if (!seededBaselineRef.current) {
      seededBaselineRef.current = true;
      const seeded = evaluateSmartEarlyWarningAlerts(
        snapshot.warnings,
        alertStateRef.current,
        { ...preferences, deliveryMode: 'INLINE_ONLY' },
        now,
        snapshot.warnings.length
      );
      persistCooldown(seeded.nextState);
      return;
    }

    // Require >= 6 live stream flushes, >= 10s dwell, and >= 20s between quiet inline checks
    if (
      streamUpdateCountRef.current < 6 ||
      now - mountedAtRef.current < 10_000 ||
      now - lastInlineEvalAtRef.current < 20_000
    ) {
      return;
    }

    const { inlineAlerts, popupAlerts, nextState } = evaluateSmartEarlyWarningAlerts(
      snapshot.warnings,
      alertStateRef.current,
      preferences,
      now,
      2
    );
    lastInlineEvalAtRef.current = now;
    persistCooldown(nextState);

    if (inlineAlerts.length > 0) {
      setEarlyAlerts((prev) => [...inlineAlerts, ...prev].slice(0, 30));
    }

    // Floating toast/browser popup only if explicitly enabled (CRITICAL_POPUP) and >= 90s spacing
    if (
      popupAlerts.length > 0 &&
      preferences.deliveryMode === 'CRITICAL_POPUP' &&
      now - lastPopupAtRef.current >= 90_000
    ) {
      lastPopupAtRef.current = now;
      onTriggerPushAlerts(popupAlerts);
    }
  }, [snapshot.warnings, preferences, onTriggerPushAlerts]);

  const updatePreferences = useCallback((patch: Partial<SmartEarlyWarningPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  const ackEarlyAlert = useCallback((id?: string) => {
    setEarlyAlerts((prev) =>
      prev.map((a) => (!id || a.id === id ? { ...a, acknowledged: true } : a))
    );
  }, []);

  const deleteEarlyAlert = useCallback((id: string) => {
    setEarlyAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearReadEarlyAlerts = useCallback(() => {
    setEarlyAlerts((prev) => prev.filter((a) => !a.acknowledged));
  }, []);

  return {
    smartSnapshot: snapshot,
    tickBuffers,
    earlyAlerts,
    preferences,
    updatePreferences,
    ackEarlyAlert,
    deleteEarlyAlert,
    clearReadEarlyAlerts,
  };
}
