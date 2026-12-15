import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
  ChronologicalOosCalibrationResult,
  computeChronologicalOosCalibration,
} from '../src/engine/signalAnalytics';
import {
  evaluateSignalsWithPrices,
  validatePaperOrderModificationPure,
} from '../src/engine/signalLifecycle';
import {
  AlertEvent,
  BacktestResult,
  DebateSession,
  PaperAccountState,
  PaperOrder,
  PortfolioPosition,
  PriceAlertRule,
  Timeframe,
  TradingSignal,
} from '../src/engine/types';
import {
  AuditLogEntry,
  AuthUser,
  constantTimeCompare,
  getAdminEnvCredentials,
  getAdminEnvPasscode,
  hashPassword,
  KillSwitchState,
  maskIpAddress,
  sanitizeEmail,
  sanitizeText,
  signSessionToken,
  StoredUserRecord,
  summarizeUserAgent,
  UserRole,
  validateStrongPassword,
  verifyPassword,
  verifyPasswordTimingSafeDummy,
  verifySessionToken,
} from './securityCore';
import {
  createPgPoolFromEnv,
  PersistedSnapshot,
  PostgresStorageAdapter,
  UserRiskSettings,
} from './postgresAdapter';

export const DEFAULT_USER_RISK_SETTINGS: UserRiskSettings = {
  maxRiskPerTradePct: 2.0,
  maxDailyLossPct: 5.0,
  maxPortfolioDrawdownPct: 15.0,
  maxTotalExposureRatio: 3.0,
  maxWeeklyDrawdownPct: 12.0,
  maxLeverage: 25,
  maxOpenPositions: 25,
  maxCorrelatedExposureRatio: 3.0,
  maxConsecutiveLosses: 5,
  timezone: 'UTC',
};

export interface UserDailyRiskSnapshot {
  utcDayStart: number;
  utcDayIso: string;
  accountEquityUsd: number;
  openExposureUsd: number;
  dailyRealizedPnlUsd: number;
  openUnrealizedPnlUsd: number;
  dailyNetPnlUsd: number;
  dailyLossPct: number;
  portfolioDrawdownPct: number;
  weeklyDrawdownPct: number;
  openPositionsCount: number;
  consecutiveLosses: number;
  openExposureBySymbolUsd: Record<string, number>;
}

export interface UserWorkspace {
  portfolio: PortfolioPosition[];
  accountEquityUsd: number;
  paperAccount: PaperAccountState;
  alerts: AlertEvent[];
  priceAlertRules: PriceAlertRule[];
  backtestResults: Array<{
    id: string;
    symbol: string;
    timeframe: string;
    strategy: string;
    totalReturnPct: number;
    sharpeRatio: number;
    maxDrawdownPct: number;
    winRatePct: number;
    totalTrades: number;
    createdAt: number;
  }>;
  acknowledgedGlobalAlertIds?: string[];
  dismissedGlobalAlertIds?: string[];
  riskSettings?: UserRiskSettings;
}

interface SessionRecord {
  sessionId: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
  lastActiveAt?: number;
  ipPrefix?: string;
  userAgentSummary?: string;
}

interface NexusStore {
  signals: TradingSignal[];
  debates: DebateSession[];
  usersById: Record<string, StoredUserRecord>;
  sessionsById: Record<string, SessionRecord>;
  userWorkspaces: Record<string, UserWorkspace>;
  globalAlerts: AlertEvent[];
  killSwitch: KillSwitchState;
  auditLogs: AuditLogEntry[];
  // Legacy top-level fields kept only for backward migration from pre-2.0 single-tenant JSON
  portfolio?: PortfolioPosition[];
  alerts?: AlertEvent[];
  priceAlertRules?: PriceAlertRule[];
  accountEquityUsd?: number;
  paperAccount?: PaperAccountState;
}

const STORE_PATH = process.env.NEXUS_STORE_PATH?.trim()
  ? path.resolve(process.env.NEXUS_STORE_PATH.trim())
  : path.join(path.resolve(process.cwd(), 'data'), 'nexus-store.json');
const DATA_DIR = path.dirname(STORE_PATH);
const DEFAULT_WORKSPACE_ID = 'legacy-default';

function sanitizeUserRiskSettings(
  raw?: Partial<UserRiskSettings>,
  fallback: UserRiskSettings = DEFAULT_USER_RISK_SETTINGS
): UserRiskSettings {
  const clampNum = (v: unknown, min: number, max: number, def: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
    return Number(Math.min(max, Math.max(min, n)).toFixed(2));
  };
  return {
    maxRiskPerTradePct: clampNum(raw?.maxRiskPerTradePct, 0.1, 10, fallback.maxRiskPerTradePct),
    maxDailyLossPct: clampNum(raw?.maxDailyLossPct, 0.5, 50, fallback.maxDailyLossPct),
    maxPortfolioDrawdownPct: clampNum(
      raw?.maxPortfolioDrawdownPct,
      1,
      80,
      fallback.maxPortfolioDrawdownPct
    ),
    maxTotalExposureRatio: clampNum(
      raw?.maxTotalExposureRatio,
      0.5,
      20,
      fallback.maxTotalExposureRatio
    ),
    maxWeeklyDrawdownPct: clampNum(
      raw?.maxWeeklyDrawdownPct,
      1,
      50,
      fallback.maxWeeklyDrawdownPct ?? 12.0
    ),
    maxLeverage: Math.round(
      clampNum(raw?.maxLeverage, 1, 50, fallback.maxLeverage ?? 25)
    ),
    maxOpenPositions: Math.round(
      clampNum(raw?.maxOpenPositions, 1, 50, fallback.maxOpenPositions ?? 25)
    ),
    maxCorrelatedExposureRatio: clampNum(
      raw?.maxCorrelatedExposureRatio,
      0.25,
      10,
      fallback.maxCorrelatedExposureRatio ?? 3.0
    ),
    maxConsecutiveLosses: Math.round(
      clampNum(raw?.maxConsecutiveLosses, 1, 20, fallback.maxConsecutiveLosses ?? 5)
    ),
    timezone: 'UTC',
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
  };
}

function createEmptyWorkspace(): UserWorkspace {
  return {
    portfolio: [],
    accountEquityUsd: 10000,
    paperAccount: {
      balanceUsd: 10000,
      initialBalanceUsd: 10000,
      orders: [],
    },
    alerts: [],
    priceAlertRules: [],
    backtestResults: [],
    acknowledgedGlobalAlertIds: [],
    dismissedGlobalAlertIds: [],
    riskSettings: { ...DEFAULT_USER_RISK_SETTINGS },
  };
}

const DEFAULT_KILL_SWITCH: KillSwitchState = {
  enabled: false,
  reason: '',
  updatedBy: null,
  updatedAt: null,
  maxDailyLossPct: 5,
  maxPortfolioDrawdownPct: 15,
  maxTotalExposureRatio: 3,
};

let memoryStore: NexusStore | null = null;
let lastDiskFlushAt = 0;
let lastPgFlushAt = 0;
let writeInProgress = false;
let pgAdapter: PostgresStorageAdapter | null = null;
let pgLastError: string | null = null;
let storeRevision = 0;
let flushedRevision = 0;
let pgFlushLoopPromise: Promise<void> | null = null;
let pgConsecutiveFlushFailures = 0;
let pgTotalFlushSuccesses = 0;
let pgTotalFlushFailures = 0;
let pgLastFlushSuccessAt: number | null = null;
let pgReconnectInFlight: Promise<boolean> | null = null;
const userExecutionMutexes = new Map<string, Promise<void>>();

function normalizeWorkspace(raw?: Partial<UserWorkspace>): UserWorkspace {
  const base = createEmptyWorkspace();
  if (!raw || typeof raw !== 'object') return base;
  const rawPaper = raw.paperAccount;
  const validPaper =
    rawPaper &&
    typeof rawPaper.balanceUsd === 'number' &&
    Number.isFinite(rawPaper.balanceUsd) &&
    rawPaper.balanceUsd >= 0 &&
    Array.isArray(rawPaper.orders);
  const validInitialBal =
    validPaper &&
    typeof rawPaper.initialBalanceUsd === 'number' &&
    Number.isFinite(rawPaper.initialBalanceUsd) &&
    rawPaper.initialBalanceUsd > 0
      ? rawPaper.initialBalanceUsd
      : 10000;
  return {
    portfolio: Array.isArray(raw.portfolio) ? raw.portfolio : [],
    accountEquityUsd:
      typeof raw.accountEquityUsd === 'number' && Number.isFinite(raw.accountEquityUsd) && raw.accountEquityUsd > 0
        ? raw.accountEquityUsd
        : 10000,
    paperAccount: validPaper
      ? {
          balanceUsd: Number(rawPaper.balanceUsd.toFixed(2)),
          initialBalanceUsd: Number(validInitialBal.toFixed(2)),
          orders: rawPaper.orders,
        }
      : base.paperAccount,
    alerts: Array.isArray(raw.alerts) ? raw.alerts : [],
    priceAlertRules: Array.isArray(raw.priceAlertRules) ? raw.priceAlertRules : [],
    backtestResults: Array.isArray(raw.backtestResults) ? raw.backtestResults : [],
    acknowledgedGlobalAlertIds: Array.isArray(raw.acknowledgedGlobalAlertIds)
      ? raw.acknowledgedGlobalAlertIds.filter((id): id is string => typeof id === 'string').slice(-300)
      : [],
    dismissedGlobalAlertIds: Array.isArray(raw.dismissedGlobalAlertIds)
      ? raw.dismissedGlobalAlertIds.filter((id): id is string => typeof id === 'string').slice(-300)
      : [],
    riskSettings: sanitizeUserRiskSettings(raw.riskSettings),
  };
}

function readStore(): NexusStore {
  if (memoryStore) return memoryStore;
  try {
    if (!fs.existsSync(STORE_PATH)) {
      memoryStore = {
        signals: [],
        debates: [],
        usersById: {},
        sessionsById: {},
        userWorkspaces: {},
        globalAlerts: [],
        killSwitch: { ...DEFAULT_KILL_SWITCH },
        auditLogs: [],
      };
      return memoryStore;
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<NexusStore>;

    const userWorkspaces: Record<string, UserWorkspace> = {};
    if (parsed.userWorkspaces && typeof parsed.userWorkspaces === 'object') {
      for (const [uid, ws] of Object.entries(parsed.userWorkspaces)) {
        userWorkspaces[uid] = normalizeWorkspace(ws);
      }
    }

    // One-time safe migration if pre-2.0 store had top-level data
    const hasLegacyTopLevel =
      (Array.isArray(parsed.portfolio) && parsed.portfolio.length > 0) ||
      (Array.isArray(parsed.priceAlertRules) && parsed.priceAlertRules.length > 0) ||
      (parsed.paperAccount && Array.isArray(parsed.paperAccount.orders) && parsed.paperAccount.orders.length > 0);
    if (hasLegacyTopLevel && !userWorkspaces[DEFAULT_WORKSPACE_ID]) {
      userWorkspaces[DEFAULT_WORKSPACE_ID] = normalizeWorkspace({
        portfolio: parsed.portfolio,
        accountEquityUsd: parsed.accountEquityUsd,
        paperAccount: parsed.paperAccount,
        alerts: parsed.alerts,
        priceAlertRules: parsed.priceAlertRules,
      });
    }

    memoryStore = {
      signals: Array.isArray(parsed.signals) ? parsed.signals : [],
      debates: Array.isArray(parsed.debates) ? parsed.debates : [],
      usersById:
        parsed.usersById && typeof parsed.usersById === 'object' ? parsed.usersById : {},
      sessionsById:
        parsed.sessionsById && typeof parsed.sessionsById === 'object' ? parsed.sessionsById : {},
      userWorkspaces,
      globalAlerts: Array.isArray(parsed.globalAlerts) ? parsed.globalAlerts : [],
      killSwitch:
        parsed.killSwitch && typeof parsed.killSwitch === 'object'
          ? { ...DEFAULT_KILL_SWITCH, ...parsed.killSwitch }
          : { ...DEFAULT_KILL_SWITCH },
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
    return memoryStore;
  } catch {
    memoryStore = {
      signals: [],
      debates: [],
      usersById: {},
      sessionsById: {},
      userWorkspaces: {},
      globalAlerts: [],
      killSwitch: { ...DEFAULT_KILL_SWITCH },
      auditLogs: [],
    };
    return memoryStore;
  }
}

function toPersistedSnapshot(store: NexusStore): PersistedSnapshot {
  // Deep-copy mutable collections so concurrent in-memory updates cannot mutate an in-flight flush payload
  return JSON.parse(
    JSON.stringify({
      signals: store.signals,
      debates: store.debates,
      usersById: store.usersById,
      sessionsById: store.sessionsById,
      userWorkspaces: store.userWorkspaces,
      globalAlerts: store.globalAlerts,
      killSwitch: store.killSwitch,
      auditLogs: store.auditLogs,
    })
  ) as PersistedSnapshot;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function flushSnapshotWithRetry(adapter: PostgresStorageAdapter, snapshot: PersistedSnapshot): Promise<void> {
  const maxAttempts = 3;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await adapter.saveFullSnapshot(snapshot);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts - 1) {
        const baseBackoff = 120 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 60);
        await sleepMs(baseBackoff + jitter);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('PostgreSQL snapshot flush failed after retries');
}

function schedulePostgresFlush(): Promise<void> {
  if (!pgAdapter || !pgAdapter.getStatus().dbConnected) {
    return Promise.resolve();
  }
  if (pgFlushLoopPromise) {
    return pgFlushLoopPromise;
  }

  pgFlushLoopPromise = (async () => {
    try {
      while (flushedRevision < storeRevision) {
        if (!pgAdapter || !pgAdapter.getStatus().dbConnected) break;
        const targetRevision = storeRevision;
        const currentStore = readStore();
        const snapshot = toPersistedSnapshot(currentStore);
        await flushSnapshotWithRetry(pgAdapter, snapshot);
        flushedRevision = Math.max(flushedRevision, targetRevision);
        pgConsecutiveFlushFailures = 0;
        pgTotalFlushSuccesses += 1;
        pgLastFlushSuccessAt = Date.now();
        pgLastError = null;
      }
    } catch (err) {
      pgConsecutiveFlushFailures += 1;
      pgTotalFlushFailures += 1;
      pgLastError = err instanceof Error ? err.message : 'PostgreSQL write failed';
      console.error('[Storage] PostgreSQL flush error:', pgLastError);
    } finally {
      pgFlushLoopPromise = null;
      // Check once more in case another mutation arrived between loop exit and finally
      if (flushedRevision < storeRevision && pgAdapter && pgAdapter.getStatus().dbConnected && pgConsecutiveFlushFailures === 0) {
        void schedulePostgresFlush();
      }
    }
  })();

  return pgFlushLoopPromise;
}

export async function flushPendingPostgresWrites(): Promise<void> {
  if (pgFlushLoopPromise) {
    await pgFlushLoopPromise;
  }
  if (flushedRevision < storeRevision && pgAdapter && pgAdapter.getStatus().dbConnected) {
    await schedulePostgresFlush();
  }
}

function writeStore(store: NexusStore, immediate = true) {
  memoryStore = store;
  storeRevision += 1;
  const now = Date.now();
  const pgConnected = Boolean(pgAdapter && pgAdapter.getStatus().dbConnected);
  if (pgConnected && (immediate || now - lastPgFlushAt >= 15_000)) {
    lastPgFlushAt = now;
    void schedulePostgresFlush();
  }
  if (!immediate && now - lastDiskFlushAt < 8000) return;
  if (writeInProgress) return;
  writeInProgress = true;
  try {
    lastDiskFlushAt = now;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmp, STORE_PATH);
  } finally {
    writeInProgress = false;
  }
}

function getOrCreateWorkspace(store: NexusStore, userId: string): UserWorkspace {
  const safeId = userId || DEFAULT_WORKSPACE_ID;
  if (!store.userWorkspaces[safeId]) {
    store.userWorkspaces[safeId] = createEmptyWorkspace();
  }
  return store.userWorkspaces[safeId];
}

function toPublicUser(record: StoredUserRecord): AuthUser {
  return {
    id: record.id,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    createdAt: record.createdAt,
  };
}

function pruneExpiredSessions(store: NexusStore) {
  const now = Date.now();
  for (const [sid, rec] of Object.entries(store.sessionsById)) {
    if (rec.revoked || rec.expiresAt < now) {
      delete store.sessionsById[sid];
    }
  }
}

function enforceMaxUserSessions(store: NexusStore, userId: string, maxSessions = 8) {
  const userSessions = Object.values(store.sessionsById)
    .filter((s) => s.userId === userId && !s.revoked)
    .sort((a, b) => (b.lastActiveAt || b.createdAt) - (a.lastActiveAt || a.createdAt));
  if (userSessions.length > maxSessions) {
    for (const stale of userSessions.slice(maxSessions)) {
      delete store.sessionsById[stale.sessionId];
    }
  }
}

export function resetInMemoryStoreForTests(customDataDir?: string) {
  memoryStore = null;
  lastDiskFlushAt = 0;
  lastPgFlushAt = 0;
  pgLastError = null;
  storeRevision = 0;
  flushedRevision = 0;
  pgFlushLoopPromise = null;
  pgConsecutiveFlushFailures = 0;
  pgTotalFlushSuccesses = 0;
  pgTotalFlushFailures = 0;
  pgLastFlushSuccessAt = null;
  pgReconnectInFlight = null;
  userExecutionMutexes.clear();
  if (customDataDir && fs.existsSync(STORE_PATH)) {
    // Only memory reset; tests can also pass clean objects via storage API
  }
}

export async function closeStorageAdapterForTests(): Promise<void> {
  try {
    if (pgFlushLoopPromise) {
      await pgFlushLoopPromise;
    }
    if (pgAdapter) {
      await pgAdapter.close();
    }
  } catch {
    // ignore cleanup error
  } finally {
    pgAdapter = null;
    pgLastError = null;
    pgFlushLoopPromise = null;
  }
}

export async function closeStorageAdapterGracefully(): Promise<void> {
  try {
    await flushPendingPostgresWrites();
  } catch (err) {
    console.error('[Storage] Error flushing pending PostgreSQL writes during shutdown:', err);
  }
  await closeStorageAdapterForTests();
}

export function setPostgresAdapterForTests(adapter: PostgresStorageAdapter | null): void {
  pgAdapter = adapter;
  pgLastError = null;
  pgConsecutiveFlushFailures = 0;
}

export function syncEnvConfiguredAdminAccount(): void {
  const { email, password } = getAdminEnvCredentials();
  if (!email || !password) return;
  const store = readStore();
  const existingByEmail = Object.values(store.usersById).find((u) => u.email === email);
  if (existingByEmail) {
    let changed = false;
    if (existingByEmail.role !== 'ADMIN') {
      existingByEmail.role = 'ADMIN';
      changed = true;
    }
    if (!existingByEmail.isActive) {
      existingByEmail.isActive = true;
      changed = true;
    }
    if (!verifyPassword(password, existingByEmail.passwordHash)) {
      existingByEmail.passwordHash = hashPassword(password);
      for (const [sid, ses] of Object.entries(store.sessionsById)) {
        if (ses.userId === existingByEmail.id) {
          delete store.sessionsById[sid];
        }
      }
      changed = true;
    }
    if (changed) {
      getOrCreateWorkspace(store, existingByEmail.id);
      writeStore(store, true);
    }
    return;
  }

  const id = `usr-${crypto.randomUUID()}`;
  store.usersById[id] = {
    id,
    email,
    displayName: 'Principal Admin',
    passwordHash: hashPassword(password),
    role: 'ADMIN',
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  if (store.userWorkspaces[DEFAULT_WORKSPACE_ID] && !store.userWorkspaces[id]) {
    store.userWorkspaces[id] = store.userWorkspaces[DEFAULT_WORKSPACE_ID];
    delete store.userWorkspaces[DEFAULT_WORKSPACE_ID];
  } else {
    getOrCreateWorkspace(store, id);
  }
  writeStore(store, true);
}

export async function initStorageAdapter(): Promise<ReturnType<typeof getStorageAdapterStatus>> {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    if (pgAdapter) {
      try {
        await pgAdapter.close();
      } catch {
        // ignore
      }
      pgAdapter = null;
    }
    pgLastError = null;
    syncEnvConfiguredAdminAccount();
    return getStorageAdapterStatus();
  }

  try {
    const pool = createPgPoolFromEnv(dbUrl);
    const adapter = new PostgresStorageAdapter(pool as never, true);
    const pingOk = await adapter.ping();
    if (!pingOk) {
      pgAdapter = adapter;
      pgLastError = adapter.getStatus().dbError || 'PostgreSQL SELECT 1 ping failed';
      syncEnvConfiguredAdminAccount();
      return getStorageAdapterStatus();
    }

    await adapter.runMigrations();
    const isEmpty = await adapter.isDatabaseEmpty();
    if (isEmpty) {
      const localStore = readStore();
      const hasLocalData =
        Object.keys(localStore.usersById).length > 0 ||
        localStore.signals.length > 0 ||
        Object.keys(localStore.userWorkspaces).length > 0;
      if (hasLocalData) {
        await adapter.saveFullSnapshot(toPersistedSnapshot(localStore));
      }
    } else {
      const loaded = await adapter.loadFullSnapshot(DEFAULT_KILL_SWITCH);
      const userWorkspaces: Record<string, UserWorkspace> = {};
      for (const [uid, ws] of Object.entries(loaded.userWorkspaces)) {
        userWorkspaces[uid] = normalizeWorkspace(ws as Partial<UserWorkspace>);
      }
      memoryStore = {
        signals: loaded.signals,
        debates: loaded.debates,
        usersById: loaded.usersById,
        sessionsById: loaded.sessionsById,
        userWorkspaces,
        globalAlerts: loaded.globalAlerts,
        killSwitch: loaded.killSwitch,
        auditLogs: loaded.auditLogs,
      };
    }

    pgAdapter = adapter;
    pgLastError = null;
    syncEnvConfiguredAdminAccount();
    console.log('[Storage] PostgreSQL connected, schema migrations verified.');
  } catch (err) {
    pgLastError = err instanceof Error ? err.message : 'Failed to initialize PostgreSQL adapter';
    console.error('[Storage] PostgreSQL unavailable — falling back to filesystem store:', pgLastError);
    syncEnvConfiguredAdminAccount();
  }
  return getStorageAdapterStatus();
}

async function recoverPostgresConnection(): Promise<boolean> {
  if (pgReconnectInFlight) return pgReconnectInFlight;
  pgReconnectInFlight = (async () => {
    try {
      if (!pgAdapter) {
        const dbUrl = process.env.DATABASE_URL?.trim();
        if (!dbUrl) return false;
        const pool = createPgPoolFromEnv(dbUrl);
        pgAdapter = new PostgresStorageAdapter(pool as never, true);
      }
      const pingOk = await pgAdapter.ping();
      if (!pingOk) {
        pgLastError = pgAdapter.getStatus().dbError || 'PostgreSQL SELECT 1 ping failed';
        return false;
      }
      await pgAdapter.runMigrations();
      pgLastError = null;
      // Re-sync any un-flushed local mutations created while PG was offline
      if (storeRevision > flushedRevision || pgConsecutiveFlushFailures > 0) {
        await schedulePostgresFlush();
      }
      return true;
    } catch (err) {
      pgLastError = err instanceof Error ? err.message : 'PostgreSQL recovery failed';
      return false;
    } finally {
      pgReconnectInFlight = null;
    }
  })();
  return pgReconnectInFlight;
}

export async function verifyStorageAdapterHealth(): Promise<ReturnType<typeof getStorageAdapterStatus>> {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl && !pgAdapter) {
    pgLastError = null;
    return getStorageAdapterStatus();
  }
  if (!pgAdapter) {
    await initStorageAdapter();
    return getStorageAdapterStatus();
  }
  const wasDisconnected = !pgAdapter.getStatus().dbConnected;
  const ok = await pgAdapter.ping();
  if (!ok) {
    pgLastError = pgAdapter.getStatus().dbError || 'PostgreSQL SELECT 1 ping failed';
  } else if (wasDisconnected || storeRevision > flushedRevision || pgConsecutiveFlushFailures > 0) {
    await recoverPostgresConnection();
  }
  return getStorageAdapterStatus();
}

export function getStorageAdapterStatus() {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim()) || Boolean(pgAdapter?.getStatus().dbConfigured);
  const pgStatus = pgAdapter?.getStatus();
  const isConnected = Boolean(hasDatabaseUrl && pgStatus?.dbConnected);
  const errorDetail = pgLastError || pgStatus?.dbError || null;

  return {
    adapterMode: isConnected ? 'POSTGRES_CONNECTED' : 'FILESYSTEM_EPHEMERAL',
    isDurableProductionDb: isConnected,
    dbConfigured: hasDatabaseUrl,
    dbConnected: isConnected,
    lastVerifiedAt: pgStatus?.lastVerifiedAt ?? null,
    dbError: isConnected
      ? pgConsecutiveFlushFailures > 0
        ? errorDetail || `Flush degraded (${pgConsecutiveFlushFailures} consecutive failures)`
        : null
      : hasDatabaseUrl
        ? errorDetail || 'PostgreSQL connection not yet verified via SELECT 1.'
        : null,
    migrationsApplied: pgStatus?.migrationsApplied ?? [],
    flushMetrics: {
      storeRevision,
      flushedRevision,
      dirty: storeRevision > flushedRevision,
      consecutiveFailures: pgConsecutiveFlushFailures,
      totalSuccesses: pgTotalFlushSuccesses,
      totalFailures: pgTotalFlushFailures,
      lastFlushSuccessAt: pgLastFlushSuccessAt,
    },
    schemaFile: 'db/schema.sql',
    storeFile: isConnected ? null : 'data/nexus-store.json',
    warning: isConnected
      ? pgConsecutiveFlushFailures > 0
        ? `PostgreSQL connected, but ${pgConsecutiveFlushFailures} snapshot flush(es) failed and are queued for retry.`
        : null
      : hasDatabaseUrl
        ? `DATABASE_URL is configured but PostgreSQL connectivity is NOT verified (${errorDetail || 'connection unverified'}). Using local ephemeral JSON store.`
        : 'Running on local ephemeral JSON store (data/nexus-store.json). Configure DATABASE_URL for durable PostgreSQL persistence across cloud restarts.',
  };
}

export function evaluatePersistenceWriteGuard(
  env: NodeJS.ProcessEnv = process.env,
  status: ReturnType<typeof getStorageAdapterStatus> = getStorageAdapterStatus()
): { allowed: boolean; code?: string; reason?: string } {
  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (!isProd) {
    return { allowed: true };
  }
  if (status.isDurableProductionDb) {
    return { allowed: true };
  }
  const allowEphemeral = (env.ALLOW_EPHEMERAL_PRODUCTION_STORAGE || '').trim().toLowerCase() === 'true';
  if (allowEphemeral) {
    return { allowed: true };
  }
  return {
    allowed: false,
    code: 'PERSISTENCE_UNAVAILABLE',
    reason:
      status.dbError ||
      'Fail-closed: NODE_ENV=production requires a verified PostgreSQL connection (DATABASE_URL) before accepting state mutations. Set ALLOW_EPHEMERAL_PRODUCTION_STORAGE=true only for temporary non-durable staging.',
  };
}

export function getAuthBootstrapStatus() {
  const store = readStore();
  const users = Object.values(store.usersById);
  const adminCount = users.filter((u) => u.role === 'ADMIN' && u.isActive).length;
  const envPasscodeSet = Boolean(getAdminEnvPasscode());
  return {
    adminClaimed: adminCount > 0,
    envPasscodeConfigured: envPasscodeSet,
    totalUsers: users.length,
    storage: getStorageAdapterStatus(),
  };
}

export function claimAdminAccount(input: {
  email: string;
  displayName?: string;
  password: string;
  passcode?: string;
  ipAddress?: string;
  userAgent?: string;
}): { user?: AuthUser; token?: string; expiresAt?: number; error?: string; statusCode?: number } {
  const store = readStore();
  const existingAdmin = Object.values(store.usersById).find((u) => u.role === 'ADMIN' && u.isActive);
  if (existingAdmin) {
    return {
      error: 'Administrator account is already claimed. Please sign in with existing credentials.',
      statusCode: 403,
    };
  }

  const configuredPasscode = getAdminEnvPasscode();
  if (!configuredPasscode && process.env.NODE_ENV === 'production') {
    return { error: 'ADMIN_PASSCODE environment variable is required in production.', statusCode: 403 };
  }
  if (configuredPasscode) {
    const provided = typeof input.passcode === 'string' ? input.passcode.trim() : '';
    if (!provided || !constantTimeCompare(provided, configuredPasscode)) {
      return { error: 'Invalid server ADMIN_PASSCODE.', statusCode: 403 };
    }
  }

  const email = sanitizeEmail(input.email);
  if (!email) return { error: 'Invalid email address format.', statusCode: 400 };
  const pwCheck = validateStrongPassword(input.password);
  if (!pwCheck.valid) {
    return { error: pwCheck.error || 'Weak password.', statusCode: 400 };
  }

  const dup = Object.values(store.usersById).find((u) => u.email === email);
  if (dup) {
    return { error: 'Email is already registered.', statusCode: 409 };
  }

  const id = `usr-${crypto.randomUUID()}`;
  const displayName = sanitizeText(input.displayName || 'Principal Admin', 48) || 'Principal Admin';
  const record: StoredUserRecord = {
    id,
    email,
    displayName,
    passwordHash: hashPassword(input.password),
    role: 'ADMIN',
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  store.usersById[id] = record;
  // Inherit pre-2.0 workspace if one existed, otherwise fresh isolated workspace
  if (store.userWorkspaces[DEFAULT_WORKSPACE_ID] && !store.userWorkspaces[id]) {
    store.userWorkspaces[id] = store.userWorkspaces[DEFAULT_WORKSPACE_ID];
    delete store.userWorkspaces[DEFAULT_WORKSPACE_ID];
  } else {
    getOrCreateWorkspace(store, id);
  }

  pruneExpiredSessions(store);
  const now = Date.now();
  const sessionId = `ses-${crypto.randomUUID()}`;
  const publicUser = toPublicUser(record);
  const { token, expiresAt } = signSessionToken(publicUser, sessionId);
  store.sessionsById[sessionId] = {
    sessionId,
    userId: id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
    revoked: false,
    ipPrefix: input.ipAddress ? maskIpAddress(input.ipAddress) : undefined,
    userAgentSummary: summarizeUserAgent(input.userAgent),
  };
  enforceMaxUserSessions(store, id);
  writeStore(store, true);
  return { user: publicUser, token, expiresAt };
}

export function registerTraderAccount(input: {
  email: string;
  displayName?: string;
  password: string;
  requestedRole?: string; // explicitly ignored to prevent privilege escalation
  ipAddress?: string;
  userAgent?: string;
}): { user?: AuthUser; token?: string; expiresAt?: number; error?: string; statusCode?: number } {
  const store = readStore();
  const email = sanitizeEmail(input.email);
  if (!email) return { error: 'Invalid email address format.', statusCode: 400 };
  const pwCheck = validateStrongPassword(input.password);
  if (!pwCheck.valid) {
    return { error: pwCheck.error || 'Weak password.', statusCode: 400 };
  }
  const dup = Object.values(store.usersById).find((u) => u.email === email);
  if (dup) return { error: 'Email is already registered.', statusCode: 409 };

  const id = `usr-${crypto.randomUUID()}`;
  const displayName = sanitizeText(input.displayName || email.split('@')[0], 48) || 'Trader';
  // Strictly enforce least-privilege role TRADER regardless of client input
  const assignedRole: UserRole = 'TRADER';
  const record: StoredUserRecord = {
    id,
    email,
    displayName,
    passwordHash: hashPassword(input.password),
    role: assignedRole,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  store.usersById[id] = record;
  getOrCreateWorkspace(store, id);
  pruneExpiredSessions(store);

  const now = Date.now();
  const sessionId = `ses-${crypto.randomUUID()}`;
  const publicUser = toPublicUser(record);
  const { token, expiresAt } = signSessionToken(publicUser, sessionId);
  store.sessionsById[sessionId] = {
    sessionId,
    userId: id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
    revoked: false,
    ipPrefix: input.ipAddress ? maskIpAddress(input.ipAddress) : undefined,
    userAgentSummary: summarizeUserAgent(input.userAgent),
  };
  enforceMaxUserSessions(store, id);
  writeStore(store, true);
  return { user: publicUser, token, expiresAt };
}

export function loginAccount(input: {
  email: string;
  password: string;
  ipAddress?: string;
  userAgent?: string;
}): { user?: AuthUser; token?: string; expiresAt?: number; error?: string; statusCode?: number } {
  const store = readStore();
  const email = sanitizeEmail(input.email);
  if (!email || typeof input.password !== 'string' || input.password.length === 0 || input.password.length > 128) {
    verifyPasswordTimingSafeDummy(typeof input.password === 'string' ? input.password : '');
    return { error: 'Invalid email or password.', statusCode: 401 };
  }
  const record = Object.values(store.usersById).find((u) => u.email === email);
  if (!record || !record.isActive) {
    verifyPasswordTimingSafeDummy(input.password);
    return { error: 'Invalid email or password.', statusCode: 401 };
  }
  if (!verifyPassword(input.password, record.passwordHash)) {
    return { error: 'Invalid email or password.', statusCode: 401 };
  }

  getOrCreateWorkspace(store, record.id);
  pruneExpiredSessions(store);
  const now = Date.now();
  const sessionId = `ses-${crypto.randomUUID()}`;
  const publicUser = toPublicUser(record);
  const { token, expiresAt } = signSessionToken(publicUser, sessionId);
  store.sessionsById[sessionId] = {
    sessionId,
    userId: record.id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
    revoked: false,
    ipPrefix: input.ipAddress ? maskIpAddress(input.ipAddress) : undefined,
    userAgentSummary: summarizeUserAgent(input.userAgent),
  };
  enforceMaxUserSessions(store, record.id);
  writeStore(store, true);
  return { user: publicUser, token, expiresAt };
}

export function resolveAuthenticatedSession(token: string): { user: AuthUser; sessionId: string } | null {
  const decoded = verifySessionToken(token);
  if (!decoded) return null;
  const store = readStore();
  const session = store.sessionsById[decoded.sid];
  if (!session || session.revoked || session.expiresAt < Date.now()) return null;
  const record = store.usersById[decoded.uid];
  if (!record || !record.isActive) return null;
  session.lastActiveAt = Date.now();
  return { user: toPublicUser(record), sessionId: session.sessionId };
}

export function refreshAuthenticatedSession(input: {
  sessionId: string;
  userId: string;
  ipAddress?: string;
  userAgent?: string;
}): { user?: AuthUser; token?: string; expiresAt?: number; error?: string; statusCode?: number } {
  const store = readStore();
  const existing = store.sessionsById[input.sessionId];
  const record = store.usersById[input.userId];
  if (!existing || existing.revoked || existing.userId !== input.userId || existing.expiresAt < Date.now()) {
    return { error: 'Session is expired or revoked.', statusCode: 401 };
  }
  if (!record || !record.isActive) {
    return { error: 'Account not found or inactive.', statusCode: 403 };
  }
  const now = Date.now();
  const publicUser = toPublicUser(record);
  const { token, expiresAt } = signSessionToken(publicUser, existing.sessionId);
  existing.expiresAt = expiresAt;
  existing.lastActiveAt = now;
  if (input.ipAddress) existing.ipPrefix = maskIpAddress(input.ipAddress);
  if (input.userAgent) existing.userAgentSummary = summarizeUserAgent(input.userAgent);
  writeStore(store, true);
  return { user: publicUser, token, expiresAt };
}

export function revokeSession(sessionId: string): void {
  const store = readStore();
  if (store.sessionsById[sessionId]) {
    store.sessionsById[sessionId].revoked = true;
    delete store.sessionsById[sessionId];
    writeStore(store, true);
  }
}

export function listUserActiveSessions(userId: string, currentSessionId?: string) {
  const store = readStore();
  pruneExpiredSessions(store);
  return Object.values(store.sessionsById)
    .filter((s) => s.userId === userId && !s.revoked)
    .sort((a, b) => (b.lastActiveAt || b.createdAt) - (a.lastActiveAt || a.createdAt))
    .map((s) => ({
      sessionIdSuffix: s.sessionId.slice(-6),
      isCurrent: Boolean(currentSessionId && s.sessionId === currentSessionId),
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt || s.createdAt,
      expiresAt: s.expiresAt,
      ipPrefix: s.ipPrefix || 'unknown',
      userAgentSummary: s.userAgentSummary || 'Browser',
    }));
}

export function revokeOtherUserSessions(userId: string, keepSessionId?: string): number {
  const store = readStore();
  let revokedCount = 0;
  for (const [sid, ses] of Object.entries(store.sessionsById)) {
    if (ses.userId === userId && sid !== keepSessionId) {
      delete store.sessionsById[sid];
      revokedCount++;
    }
  }
  if (revokedCount > 0) {
    writeStore(store, true);
  }
  return revokedCount;
}

export function changeAccountPassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  ipAddress?: string;
  userAgent?: string;
}): { user?: AuthUser; token?: string; expiresAt?: number; revokedOthers?: number; error?: string; statusCode?: number } {
  const store = readStore();
  const record = store.usersById[input.userId];
  if (!record || !record.isActive) {
    return { error: 'Account not found or inactive.', statusCode: 404 };
  }
  if (typeof input.currentPassword !== 'string' || !verifyPassword(input.currentPassword, record.passwordHash)) {
    return { error: 'Current password is incorrect.', statusCode: 401 };
  }
  const pwCheck = validateStrongPassword(input.newPassword);
  if (!pwCheck.valid) {
    return { error: pwCheck.error || 'New password does not meet security policy.', statusCode: 400 };
  }
  if (input.currentPassword === input.newPassword) {
    return { error: 'New password must differ from the current password.', statusCode: 400 };
  }

  record.passwordHash = hashPassword(input.newPassword);
  let revokedCount = 0;
  for (const [sid, ses] of Object.entries(store.sessionsById)) {
    if (ses.userId === record.id) {
      delete store.sessionsById[sid];
      revokedCount++;
    }
  }

  const now = Date.now();
  const sessionId = `ses-${crypto.randomUUID()}`;
  const publicUser = toPublicUser(record);
  const { token, expiresAt } = signSessionToken(publicUser, sessionId);
  store.sessionsById[sessionId] = {
    sessionId,
    userId: record.id,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
    revoked: false,
    ipPrefix: input.ipAddress ? maskIpAddress(input.ipAddress) : undefined,
    userAgentSummary: summarizeUserAgent(input.userAgent),
  };
  writeStore(store, true);
  return { user: publicUser, token, expiresAt, revokedOthers: Math.max(0, revokedCount - 1) };
}

export function listUsersForAdmin() {
  const store = readStore();
  pruneExpiredSessions(store);
  const sessionCounts = new Map<string, number>();
  for (const ses of Object.values(store.sessionsById)) {
    if (!ses.revoked) {
      sessionCounts.set(ses.userId, (sessionCounts.get(ses.userId) ?? 0) + 1);
    }
  }
  return Object.values(store.usersById)
    .map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt,
      activeSessions: sessionCounts.get(u.id) ?? 0,
    }))
    .sort((a, b) => (a.role === b.role ? a.createdAt.localeCompare(b.createdAt) : a.role === 'ADMIN' ? -1 : 1));
}

export function setUserActiveStatusForAdmin(
  targetUserId: string,
  isActive: boolean,
  actorUserId: string
): { user?: AuthUser & { isActive: boolean }; error?: string; statusCode?: number } {
  if (targetUserId === actorUserId && !isActive) {
    return { error: 'Cannot deactivate your own active administrator account.', statusCode: 400 };
  }
  const store = readStore();
  const target = store.usersById[targetUserId];
  if (!target) {
    return { error: 'Target account not found.', statusCode: 404 };
  }
  if (target.role === 'ADMIN' && !isActive) {
    const activeAdmins = Object.values(store.usersById).filter((u) => u.role === 'ADMIN' && u.isActive);
    if (activeAdmins.length <= 1) {
      return { error: 'Cannot deactivate the last active administrator account.', statusCode: 400 };
    }
  }
  target.isActive = isActive;
  if (!isActive) {
    for (const [sid, ses] of Object.entries(store.sessionsById)) {
      if (ses.userId === targetUserId) {
        delete store.sessionsById[sid];
      }
    }
  }
  writeStore(store, true);
  return { user: { ...toPublicUser(target), isActive: target.isActive } };
}

export function getKillSwitchState(): KillSwitchState {
  return { ...readStore().killSwitch };
}

export function setKillSwitchState(
  patch: Partial<KillSwitchState>,
  actor: AuthUser
): KillSwitchState {
  const store = readStore();
  const current = store.killSwitch;
  const next: KillSwitchState = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    reason:
      patch.reason !== undefined
        ? sanitizeText(patch.reason, 180)
        : current.reason,
    updatedBy: actor.email,
    updatedAt: new Date().toISOString(),
    maxDailyLossPct:
      typeof patch.maxDailyLossPct === 'number' && Number.isFinite(patch.maxDailyLossPct)
        ? Math.min(50, Math.max(0.5, patch.maxDailyLossPct))
        : current.maxDailyLossPct,
    maxPortfolioDrawdownPct:
      typeof patch.maxPortfolioDrawdownPct === 'number' && Number.isFinite(patch.maxPortfolioDrawdownPct)
        ? Math.min(80, Math.max(1, patch.maxPortfolioDrawdownPct))
        : current.maxPortfolioDrawdownPct,
    maxTotalExposureRatio:
      typeof patch.maxTotalExposureRatio === 'number' && Number.isFinite(patch.maxTotalExposureRatio)
        ? Math.min(20, Math.max(0.5, patch.maxTotalExposureRatio))
        : current.maxTotalExposureRatio,
  };
  store.killSwitch = next;
  writeStore(store, true);
  return { ...next };
}

export function getUserRiskSettings(userId = DEFAULT_WORKSPACE_ID): UserRiskSettings {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.riskSettings = sanitizeUserRiskSettings(ws.riskSettings);
  return { ...ws.riskSettings };
}

export function updateUserRiskSettings(
  userId: string,
  patch: Partial<UserRiskSettings>
): UserRiskSettings {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const current = sanitizeUserRiskSettings(ws.riskSettings);
  const next = sanitizeUserRiskSettings(
    {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    },
    current
  );
  ws.riskSettings = next;
  writeStore(store, true);
  return { ...next };
}

export async function withUserExecutionLock<T>(
  userId: string,
  fn: () => Promise<T> | T
): Promise<T> {
  const key = userId || DEFAULT_WORKSPACE_ID;
  const previous = userExecutionMutexes.get(key) ?? Promise.resolve();
  let releaseCurrent: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => gate);
  userExecutionMutexes.set(key, chained);

  await previous;
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (userExecutionMutexes.get(key) === chained) {
      userExecutionMutexes.delete(key);
    }
  }
}

export function computeUserDailyRiskSnapshot(
  userId = DEFAULT_WORKSPACE_ID,
  nowMs = Date.now()
): UserDailyRiskSnapshot {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const d = new Date(nowMs);
  const utcDayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

  const orders = ws.paperAccount?.orders ?? [];
  const openOrders = orders.filter(
    (o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1'
  );
  const openExposureUsd = openOrders.reduce(
    (acc, o) => acc + o.remainingQuantity * (o.markPrice || o.entryPrice),
    0
  );
  const openMarginUsd = openOrders.reduce((acc, o) => acc + (o.marginUsedUsd || 0), 0);
  const openUnrealizedPnlUsd = openOrders.reduce(
    (acc, o) => acc + (Number.isFinite(o.unrealizedPnlUsd) ? o.unrealizedPnlUsd : 0),
    0
  );

  // Strict UTC calendar-day realized PnL from closed orders or same-day partial fills
  let dailyRealizedPnlUsd = 0;
  for (const order of orders) {
    if (!Number.isFinite(order.realizedPnlUsd) || order.realizedPnlUsd === 0) continue;
    const isClosed =
      order.status === 'CLOSED_TP' ||
      order.status === 'CLOSED_SL' ||
      order.status === 'CLOSED_MANUAL' ||
      order.status === 'LIQUIDATED';
    if (isClosed) {
      const resolvedAt = order.closedAt ?? order.filledAt ?? order.createdAt;
      if (resolvedAt >= utcDayStart) {
        dailyRealizedPnlUsd += order.realizedPnlUsd;
      }
    } else if (order.status === 'PARTIAL_TP1') {
      const partialAt =
        order.events.find((e) => e.label.includes('TP1'))?.time ??
        order.filledAt ??
        order.createdAt;
      if (partialAt >= utcDayStart) {
        dailyRealizedPnlUsd += order.realizedPnlUsd;
      }
    }
  }

  const initialBal = Math.max(100, ws.paperAccount?.initialBalanceUsd || 10000);
  const totalEquity = Math.max(
    100,
    (ws.paperAccount?.balanceUsd || 0) + openMarginUsd + openUnrealizedPnlUsd
  );

  const openExposureBySymbolUsd: Record<string, number> = {};
  for (const o of openOrders) {
    const sym = String(o.symbol || '').toUpperCase();
    if (!sym) continue;
    openExposureBySymbolUsd[sym] = Number(
      ((openExposureBySymbolUsd[sym] || 0) + o.remainingQuantity * (o.markPrice || o.entryPrice)).toFixed(2)
    );
  }
  const portfolioPositions = Array.isArray(ws.portfolio) ? ws.portfolio : [];
  for (const pos of portfolioPositions) {
    const sym = String(pos.symbol || '').toUpperCase();
    if (!sym || !Number.isFinite(pos.quantity) || !Number.isFinite(pos.entryPrice)) continue;
    openExposureBySymbolUsd[sym] = Number(
      ((openExposureBySymbolUsd[sym] || 0) + pos.quantity * pos.entryPrice).toFixed(2)
    );
  }

  // Compute historical peak equity from sequential closed trades to measure portfolio drawdown accurately
  let runningEquity = initialBal;
  let peakEquity = initialBal;
  const chronologicalClosed = [...orders]
    .filter((o) => o.closedAt && Number.isFinite(o.realizedPnlUsd))
    .sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  for (const ord of chronologicalClosed) {
    runningEquity += ord.realizedPnlUsd;
    if (runningEquity > peakEquity) peakEquity = runningEquity;
  }
  peakEquity = Math.max(peakEquity, totalEquity);

  const weekStart = nowMs - 7 * 86_400_000;
  let weeklyRealizedPnlUsd = 0;
  for (const ord of chronologicalClosed) {
    if ((ord.closedAt ?? 0) >= weekStart) {
      weeklyRealizedPnlUsd += ord.realizedPnlUsd;
    }
  }
  const weeklyNetPnlUsd = weeklyRealizedPnlUsd + openUnrealizedPnlUsd;
  const weeklyDrawdownPct =
    weeklyNetPnlUsd < 0 ? (Math.abs(weeklyNetPnlUsd) / Math.max(100, totalEquity)) * 100 : 0;

  let consecutiveLosses = 0;
  for (let i = chronologicalClosed.length - 1; i >= 0; i--) {
    if (chronologicalClosed[i].realizedPnlUsd < 0) {
      consecutiveLosses += 1;
    } else {
      break;
    }
  }

  const dailyNetPnlUsd = dailyRealizedPnlUsd + openUnrealizedPnlUsd;
  const dailyLossPct =
    dailyNetPnlUsd < 0 ? (Math.abs(dailyNetPnlUsd) / Math.max(100, totalEquity)) * 100 : 0;
  const portfolioDrawdownPct =
    totalEquity < peakEquity ? ((peakEquity - totalEquity) / peakEquity) * 100 : 0;

  return {
    utcDayStart,
    utcDayIso: new Date(utcDayStart).toISOString().slice(0, 10),
    accountEquityUsd: Number(totalEquity.toFixed(2)),
    openExposureUsd: Number(openExposureUsd.toFixed(2)),
    dailyRealizedPnlUsd: Number(dailyRealizedPnlUsd.toFixed(2)),
    openUnrealizedPnlUsd: Number(openUnrealizedPnlUsd.toFixed(2)),
    dailyNetPnlUsd: Number(dailyNetPnlUsd.toFixed(2)),
    dailyLossPct: Number(dailyLossPct.toFixed(2)),
    portfolioDrawdownPct: Number(portfolioDrawdownPct.toFixed(2)),
    weeklyDrawdownPct: Number(weeklyDrawdownPct.toFixed(2)),
    openPositionsCount: openOrders.length + portfolioPositions.length,
    consecutiveLosses,
    openExposureBySymbolUsd,
  };
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  const store = readStore();
  const full: AuditLogEntry = {
    id: `AUD-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    ...entry,
    details: entry.details ? sanitizeText(entry.details, 240) : undefined,
  };
  store.auditLogs.unshift(full);
  store.auditLogs = store.auditLogs.slice(0, 500);
  writeStore(store, true);
  return full;
}

export function getAuditLogsForUser(user: AuthUser, limit = 60): AuditLogEntry[] {
  const logs = readStore().auditLogs;
  const filtered = user.role === 'ADMIN' ? logs : logs.filter((l) => l.actorUserId === user.id);
  return filtered.slice(0, Math.max(1, Math.min(200, limit)));
}

export function saveBacktestResultSummary(userId: string, result: BacktestResult) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.backtestResults.unshift({
    id: `BT-${crypto.randomUUID().slice(0, 10).toUpperCase()}`,
    symbol: result.config.symbol,
    timeframe: result.config.timeframe,
    strategy: result.config.strategy,
    totalReturnPct: result.totalReturnPct,
    sharpeRatio: result.sharpeRatio,
    maxDrawdownPct: result.maxDrawdownPct,
    winRatePct: result.winRatePct,
    totalTrades: result.totalTrades,
    createdAt: Date.now(),
  });
  ws.backtestResults = ws.backtestResults.slice(0, 50);
  writeStore(store, true);
  return ws.backtestResults;
}

export function getBacktestResultHistory(userId: string) {
  const store = readStore();
  return getOrCreateWorkspace(store, userId).backtestResults;
}

export function getSignals(): TradingSignal[] {
  return readStore().signals;
}

function enforceClosedCandleSignalPolicy(signal: TradingSignal): TradingSignal {
  const isDirectional = signal.direction === 'LONG' || signal.direction === 'SHORT';
  if (isDirectional && signal.candleConfirmationStatus !== 'CLOSED_CANDLE') {
    return {
      ...signal,
      previewDirection: signal.previewDirection ?? signal.direction,
      direction: 'WAIT',
      status: 'Chờ xác nhận',
      qualityTier: signal.qualityTier === 'S4' || signal.qualityTier === 'S3' ? 'S2' : signal.qualityTier,
      riskGateVerdict:
        signal.riskGateVerdict === 'CHẤP NHẬN TÍN HIỆU' || signal.riskGateVerdict === 'HẠ CẤP TÍN HIỆU'
          ? 'CẦN XÁC NHẬN THÊM'
          : signal.riskGateVerdict,
      riskGateNotes: `[PREVIEW_ONLY · KHÔNG GIAO DỊCH] Chặn lưu/phát hành tín hiệu ${signal.direction} khi nến chưa đóng. ${signal.riskGateNotes}`,
      candleConfirmationStatus: 'PREVIEW_ONLY',
    };
  }
  return signal;
}

export function saveSignalRecord(signal: TradingSignal) {
  const safeSignal = enforceClosedCandleSignalPolicy(signal);
  const store = readStore();
  const exists = store.signals.some((s) => s.signalId === safeSignal.signalId);
  if (!exists) {
    store.signals.unshift(safeSignal);
    store.signals = store.signals.slice(0, 200);
    writeStore(store);
  }
  return safeSignal;
}

export function saveBatchSignals(signalsToAdd: TradingSignal[]): {
  added: TradingSignal[];
  signals: TradingSignal[];
} {
  const store = readStore();
  const added: TradingSignal[] = [];

  for (const sig of signalsToAdd) {
    // Priority 2: Never batch-publish open-candle PREVIEW_ONLY directional signals
    if ((sig.direction === 'LONG' || sig.direction === 'SHORT') && sig.candleConfirmationStatus !== 'CLOSED_CANDLE') {
      continue;
    }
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

export function getSignalCalibrationStats(opts?: {
  timeframe?: Timeframe;
  modelVersion?: string;
  candidateProbabilityPct?: number;
}): {
  sampleSize: number;
  oosSampleCount: number;
  winRatePct?: number;
  oosCalibration: ChronologicalOosCalibrationResult;
} {
  const store = readStore();
  const closed = store.signals.filter(
    (s) =>
      (s.direction === 'LONG' || s.direction === 'SHORT') &&
      (s.status.startsWith('TP') || s.status === 'SL đạt')
  );
  const oosCalibration = computeChronologicalOosCalibration(store.signals, opts);
  if (closed.length === 0) {
    return { sampleSize: 0, oosSampleCount: 0, oosCalibration };
  }
  const wins = closed.filter((s) => s.status.startsWith('TP')).length;
  return {
    sampleSize: closed.length,
    oosSampleCount: oosCalibration.oosSampleCount,
    winRatePct: Number(((wins / closed.length) * 100).toFixed(1)),
    oosCalibration,
  };
}

export function updateSignalsWithLivePrices(priceMap: Record<string, number>): {
  signals: TradingSignal[];
  newlyTriggeredAlerts: AlertEvent[];
  changed: boolean;
} {
  const store = readStore();
  const existingAlertIds = new Set(store.globalAlerts.map((a) => a.id));
  const evaluated = evaluateSignalsWithPrices(store.signals, priceMap, existingAlertIds);

  store.signals = evaluated.signals;
  if (evaluated.newlyTriggeredAlerts.length > 0) {
    store.globalAlerts = [...evaluated.newlyTriggeredAlerts, ...store.globalAlerts].slice(0, 120);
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

const IMMUTABLE_TERMINAL_STATUSES = new Set<TradingSignal['status']>([
  'SL đạt',
  'TP1 đạt',
  'TP2 đạt',
  'TP3 đạt',
  'Hết hiệu lực',
  'Hủy',
  'Không đủ dữ liệu',
]);

export function cancelSignalById(signalId: string): {
  signal: TradingSignal | null;
  conflict?: boolean;
  error?: string;
} {
  const store = readStore();
  const idx = store.signals.findIndex((s) => s.signalId === signalId);
  if (idx === -1) return { signal: null };
  const current = store.signals[idx];
  if (IMMUTABLE_TERMINAL_STATUSES.has(current.status)) {
    return {
      signal: current,
      conflict: true,
      error: `Tín hiệu đã ở trạng thái kết thúc (${current.status}) — sổ cái bất biến không cho phép hủy sau khi đóng.`,
    };
  }
  store.signals[idx] = { ...current, status: 'Hủy', lastCheckedAt: Date.now() };
  writeStore(store);
  return { signal: store.signals[idx] };
}

export function getPortfolioState(userId = DEFAULT_WORKSPACE_ID) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  return { positions: ws.portfolio, accountEquityUsd: ws.accountEquityUsd };
}

export function addPortfolioPosition(
  pos: PortfolioPosition,
  accountEquityUsd?: number,
  userId = DEFAULT_WORKSPACE_ID
) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.portfolio.unshift(pos);
  if (typeof accountEquityUsd === 'number' && accountEquityUsd > 0) {
    ws.accountEquityUsd = accountEquityUsd;
  }
  writeStore(store);
  return { positions: ws.portfolio, accountEquityUsd: ws.accountEquityUsd };
}

export function updateAccountEquity(accountEquityUsd: number, userId = DEFAULT_WORKSPACE_ID) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.accountEquityUsd = accountEquityUsd;
  writeStore(store);
  return { positions: ws.portfolio, accountEquityUsd: ws.accountEquityUsd };
}

export function removePortfolioPosition(id: string, userId = DEFAULT_WORKSPACE_ID) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.portfolio = ws.portfolio.filter((p) => p.id !== id);
  writeStore(store);
  return { positions: ws.portfolio, accountEquityUsd: ws.accountEquityUsd };
}

export function getAlerts(userId?: string): AlertEvent[] {
  const store = readStore();
  if (!userId) return store.globalAlerts;
  const ws = getOrCreateWorkspace(store, userId);
  const dismissedSet = new Set(ws.dismissedGlobalAlertIds ?? []);
  const ackSet = new Set(ws.acknowledgedGlobalAlertIds ?? []);
  const visibleGlobal = store.globalAlerts
    .filter((a) => !dismissedSet.has(a.id))
    .map((a) => (ackSet.has(a.id) && !a.acknowledged ? { ...a, acknowledged: true } : a));
  return [...ws.alerts, ...visibleGlobal].sort((a, b) => b.timestamp - a.timestamp).slice(0, 120);
}

export function pushAlertWithCooldown(
  alert: AlertEvent,
  cooldownMs = 300_000,
  userId?: string
) {
  const store = readStore();
  const targetList = userId ? getOrCreateWorkspace(store, userId).alerts : store.globalAlerts;
  const recentSame = targetList.find(
    (a) => a.type === alert.type && a.symbol === alert.symbol && Date.now() - a.timestamp < cooldownMs
  );
  if (recentSame) return;
  targetList.unshift(alert);
  if (userId) {
    getOrCreateWorkspace(store, userId).alerts = targetList.slice(0, 100);
  } else {
    store.globalAlerts = targetList.slice(0, 100);
  }
  writeStore(store);
}

export function acknowledgeAlerts(id?: string, userId = DEFAULT_WORKSPACE_ID) {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.alerts = ws.alerts.map((a) => (!id || a.id === id ? { ...a, acknowledged: true } : a));
  const ackSet = new Set(ws.acknowledgedGlobalAlertIds ?? []);
  for (const ga of store.globalAlerts) {
    if (!id || ga.id === id) {
      ackSet.add(ga.id);
    }
  }
  ws.acknowledgedGlobalAlertIds = Array.from(ackSet).slice(-300);
  writeStore(store);
  return getAlerts(userId);
}

export function deleteAlertById(id: string, userId = DEFAULT_WORKSPACE_ID): AlertEvent[] {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.alerts = ws.alerts.filter((a) => a.id !== id);
  if (store.globalAlerts.some((a) => a.id === id)) {
    const dismissedSet = new Set(ws.dismissedGlobalAlertIds ?? []);
    dismissedSet.add(id);
    ws.dismissedGlobalAlertIds = Array.from(dismissedSet).slice(-300);
  }
  writeStore(store);
  return getAlerts(userId);
}

export function clearReadAlerts(userId = DEFAULT_WORKSPACE_ID): AlertEvent[] {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.alerts = ws.alerts.filter((a) => !a.acknowledged);
  const ackSet = new Set(ws.acknowledgedGlobalAlertIds ?? []);
  const dismissedSet = new Set(ws.dismissedGlobalAlertIds ?? []);
  for (const ga of store.globalAlerts) {
    if (ga.acknowledged || ackSet.has(ga.id)) {
      dismissedSet.add(ga.id);
    }
  }
  ws.dismissedGlobalAlertIds = Array.from(dismissedSet).slice(-300);
  writeStore(store);
  return getAlerts(userId);
}

export function getPriceAlertRules(userId = DEFAULT_WORKSPACE_ID): PriceAlertRule[] {
  const store = readStore();
  return getOrCreateWorkspace(store, userId).priceAlertRules;
}

export function createPriceAlertRuleRecord(
  input: CreatePriceAlertInput,
  liveMarketPrice: number,
  userId = DEFAULT_WORKSPACE_ID
): {
  rules: PriceAlertRule[];
  rule?: PriceAlertRule;
  alerts: AlertEvent[];
  newlyTriggeredAlerts: AlertEvent[];
  error?: string;
} {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const created = createPriceAlertRule(input, liveMarketPrice, ws.priceAlertRules);
  if (created.error || !created.rule) {
    return {
      rules: ws.priceAlertRules,
      alerts: getAlerts(userId),
      newlyTriggeredAlerts: [],
      error: created.error || 'Không thể tạo ngưỡng cảnh báo giá.',
    };
  }

  ws.priceAlertRules = [created.rule, ...ws.priceAlertRules].slice(0, 120);
  const evalNow = evaluatePriceAlertRules(ws.priceAlertRules, {
    [created.rule.symbol]: liveMarketPrice,
  });
  ws.priceAlertRules = evalNow.rules;
  if (evalNow.triggeredAlerts.length > 0) {
    ws.alerts = [...evalNow.triggeredAlerts, ...ws.alerts].slice(0, 120);
  }
  writeStore(store, true);

  const savedRule = ws.priceAlertRules.find((r) => r.id === created.rule!.id) || created.rule;
  return {
    rules: ws.priceAlertRules,
    rule: savedRule,
    alerts: getAlerts(userId),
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
  },
  userId = DEFAULT_WORKSPACE_ID
): { rules: PriceAlertRule[]; rule?: PriceAlertRule; error?: string } {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const idx = ws.priceAlertRules.findIndex((r) => r.id === id);
  if (idx === -1) {
    return { rules: ws.priceAlertRules, error: 'Không tìm thấy ngưỡng cảnh báo.' };
  }
  const cur = ws.priceAlertRules[idx];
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
    note: patch.note !== undefined ? sanitizeText(patch.note, 180) || undefined : cur.note,
    repeatMode: patch.repeatMode ?? cur.repeatMode,
    targetPrice: nextTarget,
    zoneMin: nextZoneMin,
    zoneMax: nextZoneMax,
  };

  const nextRules = [...ws.priceAlertRules];
  nextRules[idx] = updated;
  ws.priceAlertRules = nextRules;
  writeStore(store, true);
  return { rules: ws.priceAlertRules, rule: updated };
}

export function deletePriceAlertRuleRecord(
  id: string,
  userId = DEFAULT_WORKSPACE_ID
): PriceAlertRule[] {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  ws.priceAlertRules = ws.priceAlertRules.filter((r) => r.id !== id);
  writeStore(store, true);
  return ws.priceAlertRules;
}

export function evaluatePriceAlertRulesWithLivePrices(priceMap: Record<string, number>): {
  changedByUserId: Record<string, { rules: PriceAlertRule[]; newlyTriggeredAlerts: AlertEvent[] }>;
  changed: boolean;
} {
  const store = readStore();
  const changedByUserId: Record<string, { rules: PriceAlertRule[]; newlyTriggeredAlerts: AlertEvent[] }> = {};
  let anyChanged = false;

  for (const [uid, ws] of Object.entries(store.userWorkspaces)) {
    if (ws.priceAlertRules.length === 0) continue;
    if (!ws.priceAlertRules.some((r) => r.status === 'ACTIVE')) continue;

    const evaluated = evaluatePriceAlertRules(ws.priceAlertRules, priceMap);
    if (evaluated.changed || evaluated.triggeredAlerts.length > 0) {
      ws.priceAlertRules = evaluated.rules;
      if (evaluated.triggeredAlerts.length > 0) {
        ws.alerts = [...evaluated.triggeredAlerts, ...ws.alerts].slice(0, 120);
      }
      anyChanged = true;
      changedByUserId[uid] = {
        rules: ws.priceAlertRules,
        newlyTriggeredAlerts: evaluated.triggeredAlerts,
      };
    }
  }

  if (anyChanged) {
    writeStore(store, true);
  }
  return { changedByUserId, changed: anyChanged };
}

export function getPaperAccountState(userId = DEFAULT_WORKSPACE_ID): PaperAccountState {
  const store = readStore();
  return getOrCreateWorkspace(store, userId).paperAccount;
}

export function placePaperOrderRecord(
  input: CreatePaperOrderInput,
  userId = DEFAULT_WORKSPACE_ID
): {
  paperAccount: PaperAccountState;
  order?: PaperOrder;
  error?: string;
} {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const created = createPaperOrder(input, ws.paperAccount.balanceUsd);
  if (created.error || !created.order) {
    return { paperAccount: ws.paperAccount, error: created.error || 'Không thể tạo lệnh mô phỏng.' };
  }

  const nextBalance = Number(
    (ws.paperAccount.balanceUsd - created.marginReservedUsd - created.feePaidUsd).toFixed(2)
  );
  ws.paperAccount = {
    ...ws.paperAccount,
    balanceUsd: nextBalance,
    orders: [created.order, ...ws.paperAccount.orders].slice(0, 150),
  };
  writeStore(store, true);
  return { paperAccount: ws.paperAccount, order: created.order };
}

export function updatePaperOrdersWithLivePrices(priceMap: Record<string, number>): {
  changedByUserId: Record<string, { paperAccount: PaperAccountState; newlyTriggeredAlerts: AlertEvent[] }>;
  changed: boolean;
} {
  const store = readStore();
  const changedByUserId: Record<string, { paperAccount: PaperAccountState; newlyTriggeredAlerts: AlertEvent[] }> = {};
  let anyMtmChanged = false;
  let anyStateChanged = false;

  for (const [uid, ws] of Object.entries(store.userWorkspaces)) {
    const activeOrders = ws.paperAccount.orders.filter(
      (o) => o.status === 'PENDING' || o.status === 'OPEN' || o.status === 'PARTIAL_TP1'
    );
    if (activeOrders.length === 0) continue;

    const hasRelevantTick = activeOrders.some((o) => {
      const p = priceMap[o.symbol];
      return typeof p === 'number' && p > 0 && p !== o.markPrice;
    });
    if (!hasRelevantTick) continue;

    const evaluated = evaluatePaperAccountWithPrices(ws.paperAccount, priceMap);
    ws.paperAccount = evaluated.account;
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
      ws.alerts.unshift(item);
      newlyTriggeredAlerts.push(item);
    }
    if (evaluated.alerts.length > 0) {
      ws.alerts = ws.alerts.slice(0, 120);
    }

    anyMtmChanged = true;
    if (evaluated.changed || evaluated.alerts.length > 0) {
      anyStateChanged = true;
      changedByUserId[uid] = {
        paperAccount: ws.paperAccount,
        newlyTriggeredAlerts,
      };
    }
  }

  if (anyMtmChanged) {
    writeStore(store, anyStateChanged);
  }
  return { changedByUserId, changed: anyStateChanged };
}

export function modifyPaperOrderProtection(
  orderId: string,
  patch: {
    stopLoss?: number;
    takeProfit1?: number;
    takeProfit2?: number;
    trailingStopPct?: number;
    autoBreakeven?: boolean;
  },
  userId = DEFAULT_WORKSPACE_ID
): { paperAccount: PaperAccountState; order?: PaperOrder; error?: string } {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const idx = ws.paperAccount.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return { paperAccount: ws.paperAccount, error: 'Không tìm thấy lệnh.' };

  const cur = ws.paperAccount.orders[idx];
  const check = validatePaperOrderModificationPure(cur, patch);
  if (!check.valid || check.stopLoss === undefined || check.takeProfit2 === undefined) {
    return { paperAccount: ws.paperAccount, error: check.error || 'Thông số chỉnh sửa không hợp lệ.' };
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

  const nextOrders = [...ws.paperAccount.orders];
  nextOrders[idx] = updated;
  ws.paperAccount = { ...ws.paperAccount, orders: nextOrders };
  writeStore(store, true);
  return { paperAccount: ws.paperAccount, order: updated };
}

export function closeOrCancelPaperOrderRecord(
  orderId: string,
  livePrice?: number,
  userId = DEFAULT_WORKSPACE_ID
): { paperAccount: PaperAccountState; order?: PaperOrder; error?: string } {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const res = closeOrCancelPaperOrderPure(ws.paperAccount, orderId, livePrice);
  if (res.error) return { paperAccount: ws.paperAccount, error: res.error };
  ws.paperAccount = res.account;
  writeStore(store, true);
  return { paperAccount: ws.paperAccount, order: res.order };
}

export function resetPaperAccountRecord(
  initialBalanceUsd = 10000,
  userId = DEFAULT_WORKSPACE_ID
): PaperAccountState {
  const store = readStore();
  const ws = getOrCreateWorkspace(store, userId);
  const safeBal = Math.max(100, Math.min(1_000_000, Number(initialBalanceUsd) || 10000));
  ws.paperAccount = {
    balanceUsd: safeBal,
    initialBalanceUsd: safeBal,
    orders: [],
  };
  writeStore(store, true);
  return ws.paperAccount;
}
