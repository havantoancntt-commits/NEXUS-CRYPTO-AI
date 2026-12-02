import fs from 'fs';
import path from 'path';
import {
  closeOrCancelPaperOrderPure,
  createPaperOrder,
  CreatePaperOrderInput,
  evaluatePaperAccountWithPrices,
} from '../src/engine/paperTrading';
import {
  createPriceAlertRule,
  CreatePriceAlertInput,
  evaluatePriceAlertRules,
} from '../src/engine/priceAlerts';
import {
  evaluateSignalsWithPrices,
  validatePaperOrderModificationPure,
} from '../src/engine/signalLifecycle';
import {
  AlertEvent,
  DebateSession,
  PaperAccountState,
  PaperOrder,
  PortfolioPosition,
  PriceAlertRule,
  TradingSignal,
} from '../src/engine/types';

interface NexusStore {
  signals: TradingSignal[];
  debates: DebateSession[];
  portfolio: PortfolioPosition[];
  alerts: AlertEvent[];
  priceAlertRules: PriceAlertRule[];
  accountEquityUsd: number;
  paperAccount: PaperAccountState;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'nexus-store.json');

const DEFAULT_PAPER_ACCOUNT: PaperAccountState = {
  balanceUsd: 10000,
  initialBalanceUsd: 10000,
  orders: [],
};

const DEFAULT_STORE: NexusStore = {
  signals: [],
  debates: [],
  portfolio: [],
  alerts: [],
  priceAlertRules: [],
  accountEquityUsd: 10000,
  paperAccount: { ...DEFAULT_PAPER_ACCOUNT },
};

let memoryStore: NexusStore | null = null;
let lastDiskFlushAt = 0;

function readStore(): NexusStore {
  if (memoryStore) return memoryStore;
  try {
    if (!fs.existsSync(STORE_PATH)) {
      memoryStore = { ...DEFAULT_STORE, priceAlertRules: [], paperAccount: { ...DEFAULT_PAPER_ACCOUNT, orders: [] } };
      return memoryStore;
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<NexusStore>;
    const rawPaper = parsed.paperAccount;
    memoryStore = {
      signals: Array.isArray(parsed.signals) ? parsed.signals : [],
      debates: Array.isArray(parsed.debates) ? parsed.debates : [],
      portfolio: Array.isArray(parsed.portfolio) ? parsed.portfolio : [],
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      priceAlertRules: Array.isArray(parsed.priceAlertRules) ? parsed.priceAlertRules : [],
      accountEquityUsd: typeof parsed.accountEquityUsd === 'number' ? parsed.accountEquityUsd : 10000,
      paperAccount:
        rawPaper && typeof rawPaper.balanceUsd === 'number' && Array.isArray(rawPaper.orders)
          ? rawPaper
          : { ...DEFAULT_PAPER_ACCOUNT, orders: [] },
    };
    return memoryStore;
  } catch {
    memoryStore = { ...DEFAULT_STORE, priceAlertRules: [], paperAccount: { ...DEFAULT_PAPER_ACCOUNT, orders: [] } };
    return memoryStore;
  }
}

function writeStore(store: NexusStore, immediate = true) {
  memoryStore = store;
  const now = Date.now();
  if (!immediate && now - lastDiskFlushAt < 8000) return;
  lastDiskFlushAt = now;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmp, STORE_PATH);
}

export function getSignals(): TradingSignal[] {
  return readStore().signals;
}

export function saveSignalRecord(signal: TradingSignal) {
  const store = readStore();
  // Immutable preservation of past signals; avoid duplicate same signalId
  const exists = store.signals.some((s) => s.signalId === signal.signalId);
  if (!exists) {
    store.signals.unshift(signal);
    store.signals = store.signals.slice(0, 200);
    writeStore(store);
  }
  return signal;
}

export function saveBatchSignals(signalsToAdd: TradingSignal[]): {
  added: TradingSignal[];
  signals: TradingSignal[];
} {
  const store = readStore();
  const added: TradingSignal[] = [];

  for (const sig of signalsToAdd) {
    const exists = store.signals.some((s) => s.signalId === sig.signalId);
    if (!exists) {
      store.signals.unshift(sig);
      added.push(sig);
    }
  }

  if (added.length > 0) {
    store.signals = store.signals.slice(0, 200);
    writeStore(store, true);
  }

  return { added, signals: store.signals };
}

export function saveDebateSession(session: DebateSession) {
  const store = readStore();
  store.debates.unshift(session);
  store.debates = store.debates.slice(0, 40);
  writeStore(store);
  return session;
}

export function getDebateSessions(): DebateSession[] {
  return readStore().debates;
}

export function getSignalCalibrationStats(): {
  sampleSize: number;
  winRatePct?: number;
} {
  const store = readStore();
  const closed = store.signals.filter(
    (s) =>
      (s.direction === 'LONG' || s.direction === 'SHORT') &&
      (s.status.startsWith('TP') || s.status === 'SL đạt')
  );
  if (closed.length === 0) return { sampleSize: 0 };
  const wins = closed.filter((s) => s.status.startsWith('TP')).length;
  return {
    sampleSize: closed.length,
    winRatePct: Number(((wins / closed.length) * 100).toFixed(1)),
  };
}

export function updateSignalsWithLivePrices(priceMap: Record<string, number>): {
  signals: TradingSignal[];
  newlyTriggeredAlerts: AlertEvent[];
  changed: boolean;
} {
  const store = readStore();
  const existingAlertIds = new Set(store.alerts.map((a) => a.id));
  const evaluated = evaluateSignalsWithPrices(store.signals, priceMap, existingAlertIds);

  store.signals = evaluated.signals;
  if (evaluated.newlyTriggeredAlerts.length > 0) {
    store.alerts = [...evaluated.newlyTriggeredAlerts, ...store.alerts].slice(0, 120);
  }

  if (evaluated.changed && (evaluated.shouldPersist || Date.now() % 15_000 < 2000)) {
    writeStore(store, evaluated.shouldPersist);
  }
  return {
    signals: store.signals,
    newlyTriggeredAlerts: evaluated.newlyTriggeredAlerts,
    changed: evaluated.changed,
  };
}

export function cancelSignalById(signalId: string): TradingSignal | null {
  const store = readStore();
  const idx = store.signals.findIndex((s) => s.signalId === signalId);
  if (idx === -1) return null;
  store.signals[idx] = { ...store.signals[idx], status: 'Hủy', lastCheckedAt: Date.now() };
  writeStore(store);
  return store.signals[idx];
}

export function getPortfolioState() {
  const store = readStore();
  return { positions: store.portfolio, accountEquityUsd: store.accountEquityUsd };
}

export function addPortfolioPosition(pos: PortfolioPosition, accountEquityUsd?: number) {
  const store = readStore();
  store.portfolio.unshift(pos);
  if (typeof accountEquityUsd === 'number' && accountEquityUsd > 0) {
    store.accountEquityUsd = accountEquityUsd;
  }
  writeStore(store);
  return { positions: store.portfolio, accountEquityUsd: store.accountEquityUsd };
}

export function updateAccountEquity(accountEquityUsd: number) {
  const store = readStore();
  store.accountEquityUsd = accountEquityUsd;
  writeStore(store);
  return { positions: store.portfolio, accountEquityUsd: store.accountEquityUsd };
}

export function removePortfolioPosition(id: string) {
  const store = readStore();
  store.portfolio = store.portfolio.filter((p) => p.id !== id);
  writeStore(store);
  return { positions: store.portfolio, accountEquityUsd: store.accountEquityUsd };
}

export function getAlerts(): AlertEvent[] {
  return readStore().alerts;
}

export function pushAlertWithCooldown(alert: AlertEvent, cooldownMs = 300_000) {
  const store = readStore();
  const recentSame = store.alerts.find(
    (a) => a.type === alert.type && a.symbol === alert.symbol && Date.now() - a.timestamp < cooldownMs
  );
  if (recentSame) return;
  store.alerts.unshift(alert);
  store.alerts = store.alerts.slice(0, 100);
  writeStore(store);
}

export function acknowledgeAlerts(id?: string) {
  const store = readStore();
  store.alerts = store.alerts.map((a) =>
    !id || a.id === id ? { ...a, acknowledged: true } : a
  );
  writeStore(store);
  return store.alerts;
}

export function deleteAlertById(id: string): AlertEvent[] {
  const store = readStore();
  store.alerts = store.alerts.filter((a) => a.id !== id);
  writeStore(store);
  return store.alerts;
}

export function clearReadAlerts(): AlertEvent[] {
  const store = readStore();
  store.alerts = store.alerts.filter((a) => !a.acknowledged);
  writeStore(store);
  return store.alerts;
}

export function getPriceAlertRules(): PriceAlertRule[] {
  return readStore().priceAlertRules;
}

export function createPriceAlertRuleRecord(
  input: CreatePriceAlertInput,
  liveMarketPrice: number
): {
  rules: PriceAlertRule[];
  rule?: PriceAlertRule;
  alerts: AlertEvent[];
  newlyTriggeredAlerts: AlertEvent[];
  error?: string;
} {
  const store = readStore();
  const created = createPriceAlertRule(input, liveMarketPrice, store.priceAlertRules);
  if (created.error || !created.rule) {
    return {
      rules: store.priceAlertRules,
      alerts: store.alerts,
      newlyTriggeredAlerts: [],
      error: created.error || 'Không thể tạo ngưỡng cảnh báo giá.',
    };
  }

  store.priceAlertRules = [created.rule, ...store.priceAlertRules].slice(0, 120);
  const evalNow = evaluatePriceAlertRules(store.priceAlertRules, {
    [created.rule.symbol]: liveMarketPrice,
  });
  store.priceAlertRules = evalNow.rules;
  if (evalNow.triggeredAlerts.length > 0) {
    store.alerts = [...evalNow.triggeredAlerts, ...store.alerts].slice(0, 120);
  }
  writeStore(store, true);

  const savedRule = store.priceAlertRules.find((r) => r.id === created.rule!.id) || created.rule;
  return {
    rules: store.priceAlertRules,
    rule: savedRule,
    alerts: store.alerts,
    newlyTriggeredAlerts: evalNow.triggeredAlerts,
  };
}

export function updatePriceAlertRuleRecord(
  id: string,
  patch: {
    status?: 'ACTIVE' | 'PAUSED';
    pushEnabled?: boolean;
    note?: string;
    repeatMode?: 'ONCE' | 'RECURRING';
    targetPrice?: number;
    zoneMin?: number;
    zoneMax?: number;
  }
): { rules: PriceAlertRule[]; rule?: PriceAlertRule; error?: string } {
  const store = readStore();
  const idx = store.priceAlertRules.findIndex((r) => r.id === id);
  if (idx === -1) {
    return { rules: store.priceAlertRules, error: 'Không tìm thấy ngưỡng cảnh báo.' };
  }
  const cur = store.priceAlertRules[idx];
  const nextZoneMin =
    patch.zoneMin !== undefined && patch.zoneMin > 0 ? Number(patch.zoneMin.toFixed(6)) : cur.zoneMin;
  const nextZoneMax =
    patch.zoneMax !== undefined && patch.zoneMax > 0 ? Number(patch.zoneMax.toFixed(6)) : cur.zoneMax;
  let nextTarget =
    patch.targetPrice !== undefined && patch.targetPrice > 0
      ? Number(patch.targetPrice.toFixed(6))
      : cur.targetPrice;
  if (cur.condition === 'CROSS_ENTRY_ZONE' && nextZoneMin && nextZoneMax) {
    nextTarget = Number(((nextZoneMin + nextZoneMax) / 2).toFixed(6));
  }

  const updated: PriceAlertRule = {
    ...cur,
    status: patch.status ?? cur.status,
    pushEnabled: typeof patch.pushEnabled === 'boolean' ? patch.pushEnabled : cur.pushEnabled,
    note: patch.note !== undefined ? patch.note.trim() || undefined : cur.note,
    repeatMode: patch.repeatMode ?? cur.repeatMode,
    targetPrice: nextTarget,
    zoneMin: nextZoneMin,
    zoneMax: nextZoneMax,
  };

  const nextRules = [...store.priceAlertRules];
  nextRules[idx] = updated;
  store.priceAlertRules = nextRules;
  writeStore(store, true);
  return { rules: store.priceAlertRules, rule: updated };
}

export function deletePriceAlertRuleRecord(id: string): PriceAlertRule[] {
  const store = readStore();
  store.priceAlertRules = store.priceAlertRules.filter((r) => r.id !== id);
  writeStore(store, true);
  return store.priceAlertRules;
}

export function evaluatePriceAlertRulesWithLivePrices(priceMap: Record<string, number>): {
  rules: PriceAlertRule[];
  alerts: AlertEvent[];
  newlyTriggeredAlerts: AlertEvent[];
  changed: boolean;
} {
  const store = readStore();
  if (store.priceAlertRules.length === 0) {
    return { rules: store.priceAlertRules, alerts: store.alerts, newlyTriggeredAlerts: [], changed: false };
  }
  const hasActive = store.priceAlertRules.some((r) => r.status === 'ACTIVE');
  if (!hasActive) {
    return { rules: store.priceAlertRules, alerts: store.alerts, newlyTriggeredAlerts: [], changed: false };
  }

  const evaluated = evaluatePriceAlertRules(store.priceAlertRules, priceMap);
  store.priceAlertRules = evaluated.rules;
  if (evaluated.triggeredAlerts.length > 0) {
    store.alerts = [...evaluated.triggeredAlerts, ...store.alerts].slice(0, 120);
  }
  if (evaluated.changed || evaluated.triggeredAlerts.length > 0) {
    writeStore(store, true);
  }
  return {
    rules: store.priceAlertRules,
    alerts: store.alerts,
    newlyTriggeredAlerts: evaluated.triggeredAlerts,
    changed: evaluated.changed,
  };
}

export function getPaperAccountState(): PaperAccountState {
  return readStore().paperAccount;
}

export function placePaperOrderRecord(input: CreatePaperOrderInput): {
  paperAccount: PaperAccountState;
  order?: PaperOrder;
  error?: string;
} {
  const store = readStore();
  const created = createPaperOrder(input, store.paperAccount.balanceUsd);
  if (created.error || !created.order) {
    return { paperAccount: store.paperAccount, error: created.error || 'Không thể tạo lệnh mô phỏng.' };
  }

  const nextBalance = Number(
    (store.paperAccount.balanceUsd - created.marginReservedUsd - created.feePaidUsd).toFixed(2)
  );
  store.paperAccount = {
    ...store.paperAccount,
    balanceUsd: nextBalance,
    orders: [created.order, ...store.paperAccount.orders].slice(0, 150),
  };
  writeStore(store, true);
  return { paperAccount: store.paperAccount, order: created.order };
}

export function updatePaperOrdersWithLivePrices(priceMap: Record<string, number>): {
  paperAccount: PaperAccountState;
  newlyTriggeredAlerts: AlertEvent[];
  changed: boolean;
} {
  const store = readStore();
  const activeOrders = store.paperAccount.orders.filter(
    (o) => o.status === 'PENDING' || o.status === 'OPEN' || o.status === 'PARTIAL_TP1'
  );
  if (activeOrders.length === 0) {
    return { paperAccount: store.paperAccount, newlyTriggeredAlerts: [], changed: false };
  }
  const hasRelevantTick = activeOrders.some((o) => {
    const p = priceMap[o.symbol];
    return typeof p === 'number' && p > 0 && p !== o.markPrice;
  });
  if (!hasRelevantTick) {
    return { paperAccount: store.paperAccount, newlyTriggeredAlerts: [], changed: false };
  }

  const evaluated = evaluatePaperAccountWithPrices(store.paperAccount, priceMap);
  store.paperAccount = evaluated.account;
  const newlyTriggeredAlerts: AlertEvent[] = [];

  for (const al of evaluated.alerts) {
    const item: AlertEvent = {
      id: `ALT-PAPER-${al.symbol}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type: al.title.includes('SL') || al.title.includes('Thanh lý') ? 'SL_HIT' : 'TP_HIT',
      priority: al.priority,
      symbol: al.symbol,
      title: al.title,
      message: al.message,
      timestamp: Date.now(),
      acknowledged: false,
    };
    store.alerts.unshift(item);
    newlyTriggeredAlerts.push(item);
  }
  if (evaluated.alerts.length > 0) {
    store.alerts = store.alerts.slice(0, 120);
  }

  writeStore(store, evaluated.changed || evaluated.alerts.length > 0);
  return { paperAccount: store.paperAccount, newlyTriggeredAlerts, changed: true };
}

export function modifyPaperOrderProtection(
  orderId: string,
  patch: {
    stopLoss?: number;
    takeProfit1?: number;
    takeProfit2?: number;
    trailingStopPct?: number;
    autoBreakeven?: boolean;
  }
): { paperAccount: PaperAccountState; order?: PaperOrder; error?: string } {
  const store = readStore();
  const idx = store.paperAccount.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return { paperAccount: store.paperAccount, error: 'Không tìm thấy lệnh.' };

  const cur = store.paperAccount.orders[idx];
  const check = validatePaperOrderModificationPure(cur, patch);
  if (!check.valid || check.stopLoss === undefined || check.takeProfit2 === undefined) {
    return { paperAccount: store.paperAccount, error: check.error || 'Thông số chỉnh sửa không hợp lệ.' };
  }

  const refPrice = cur.markPrice || cur.entryPrice;
  const now = Date.now();
  const updated: PaperOrder = {
    ...cur,
    stopLoss: check.stopLoss,
    takeProfit1: check.takeProfit1,
    takeProfit2: check.takeProfit2,
    trailingStopPct: check.trailingStopPct,
    autoBreakeven: check.autoBreakeven ?? cur.autoBreakeven,
    events: [
      ...cur.events,
      { time: now, label: 'Cập nhật SL/TP hoặc Trailing Stop', price: refPrice },
    ],
  };

  const nextOrders = [...store.paperAccount.orders];
  nextOrders[idx] = updated;
  store.paperAccount = { ...store.paperAccount, orders: nextOrders };
  writeStore(store, true);
  return { paperAccount: store.paperAccount, order: updated };
}

export function closeOrCancelPaperOrderRecord(
  orderId: string,
  livePrice?: number
): { paperAccount: PaperAccountState; order?: PaperOrder; error?: string } {
  const store = readStore();
  const res = closeOrCancelPaperOrderPure(store.paperAccount, orderId, livePrice);
  if (res.error) return { paperAccount: store.paperAccount, error: res.error };
  store.paperAccount = res.account;
  writeStore(store, true);
  return { paperAccount: store.paperAccount, order: res.order };
}

export function resetPaperAccountRecord(initialBalanceUsd = 10000): PaperAccountState {
  const store = readStore();
  const safeBal = Math.max(100, Math.min(1_000_000, Number(initialBalanceUsd) || 10000));
  store.paperAccount = {
    balanceUsd: safeBal,
    initialBalanceUsd: safeBal,
    orders: [],
  };
  writeStore(store, true);
  return store.paperAccount;
}

