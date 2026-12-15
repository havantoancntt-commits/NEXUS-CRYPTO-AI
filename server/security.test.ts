import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LoginAttemptGuard,
  SlidingWindowRateLimiter,
  extractSessionCookieToken,
  hashPassword,
  sanitizeEmail,
  sanitizeSymbol,
  sanitizeText,
  signSessionToken,
  stripPrototypeKeys,
  validateSecurityConfiguration,
  validateStrongPassword,
  verifyCookieMutationCsrf,
  verifyPassword,
  verifySessionToken,
  corsAllowlistMiddleware,
} from './securityCore';
import { evaluateExecutionPreview, getExecutionReadinessStatus } from './exchangeExecutionService';
import crypto from 'node:crypto';
import {
  PostgresStorageAdapter,
  type PgClientLike,
  type PgPoolLike,
} from './postgresAdapter';
import { CANONICAL_MIGRATIONS } from '../db/migrationsManifest';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-security-test-'));
process.env.NEXUS_STORE_PATH = path.join(tempDir, 'nexus-test-store.json');

after(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
});

test('scrypt password hashing verifies valid passwords and rejects mismatches', () => {
  const hash = hashPassword('NexusQuant#2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('NexusQuant#2026', hash), true);
  assert.equal(verifyPassword('WrongPassword!', hash), false);
  assert.equal(verifyPassword('NexusQuant#2026', 'malformed-hash'), false);
});

test('HMAC-SHA256 Bearer token signing rejects tampered payloads and wrong signatures', () => {
  const user = {
    id: 'usr-admin-1',
    email: 'admin@nexus.io',
    displayName: 'CRO',
    role: 'ADMIN' as const,
    createdAt: new Date().toISOString(),
  };
  const { token } = signSessionToken(user, 'sid-123');
  const verified = verifySessionToken(token);
  assert.ok(verified);
  assert.equal(verified?.uid, 'usr-admin-1');
  assert.equal(verified?.role, 'ADMIN');

  const [payloadPart, sigPart] = token.split('.');
  const decoded = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  decoded.role = 'TRADER';
  const tamperedPayload = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
  assert.equal(verifySessionToken(`${tamperedPayload}.${sigPart}`), null);
  assert.equal(verifySessionToken('invalid.token'), null);
});

test('Input sanitization blocks injection payloads, XSS tags, and prototype pollution keys', () => {
  assert.equal(sanitizeSymbol('btcusdt'), 'BTCUSDT');
  assert.equal(sanitizeSymbol('ETHUSDT<script>'), null);
  assert.equal(sanitizeSymbol('../etc/passwd'), null);
  assert.equal(sanitizeEmail('  Risk@Nexus.IO '), 'risk@nexus.io');
  assert.equal(sanitizeEmail('invalid-email'), null);

  const cleanedText = sanitizeText('Hello <script>alert(1)</script> world\u0000');
  assert.equal(cleanedText.includes('<'), false);
  assert.equal(cleanedText.includes('>'), false);

  const rawJson = JSON.parse(
    '{"symbol":"BTCUSDT","__proto__":{"polluted":true},"$gt":1,"nested":{"constructor":"bad","safe":42}}'
  );
  const sanitizedObj = stripPrototypeKeys(rawJson) as Record<string, unknown>;
  assert.equal(sanitizedObj.symbol, 'BTCUSDT');
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedObj, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedObj, '$gt'), false);
  const nested = sanitizedObj.nested as Record<string, unknown>;
  assert.equal(nested.safe, 42);
  assert.equal(Object.prototype.hasOwnProperty.call(nested, 'constructor'), false);
});

test('SlidingWindowRateLimiter enforces sliding window limits cleanly', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  const t0 = 1_700_000_000_000;
  assert.equal(limiter.check('ip:1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('ip:1.2.3.4', t0 + 100).allowed, true);
  assert.equal(limiter.check('ip:1.2.3.4', t0 + 200).allowed, true);
  const fourth = limiter.check('ip:1.2.3.4', t0 + 300);
  assert.equal(fourth.allowed, false);
  assert.ok(fourth.retryAfterSec >= 1);
  // After window expires, requests are allowed again
  assert.equal(limiter.check('ip:1.2.3.4', t0 + 11_000).allowed, true);
});

test('Auth RBAC, first-run Admin Claim lock, role escalation block, and user data isolation work end-to-end', async () => {
  const storage = await import('./storage');

  // Initial bootstrap: no admin yet
  assert.equal(storage.getAuthBootstrapStatus().adminClaimed, false);

  const adminClaim = storage.claimAdminAccount({
    email: 'cro@nexus-crypto.io',
    displayName: 'Chief Risk Officer',
    password: 'StrongAdminPassword123',
  });
  assert.ok(adminClaim.user);
  assert.equal(adminClaim.user?.role, 'ADMIN');
  assert.ok(adminClaim.token);
  assert.equal(storage.getAuthBootstrapStatus().adminClaimed, true);

  // Second public claim-admin attempt must be permanently locked (403)
  const secondClaim = storage.claimAdminAccount({
    email: 'attacker@nexus-crypto.io',
    password: 'AttackerPassword123',
  });
  assert.equal(secondClaim.user, undefined);
  assert.equal(secondClaim.statusCode, 403);

  // Public registration claiming role: ADMIN must strictly downgrade to TRADER
  const traderReg = storage.registerTraderAccount({
    email: 'trader1@nexus-crypto.io',
    displayName: 'Quant Trader 1',
    password: 'TraderPassword123',
    requestedRole: 'ADMIN',
  });
  assert.ok(traderReg.user);
  assert.equal(traderReg.user?.role, 'TRADER');

  const trader2Reg = storage.registerTraderAccount({
    email: 'trader2@nexus-crypto.io',
    displayName: 'Quant Trader 2',
    password: 'TraderPassword456',
  });
  assert.ok(trader2Reg.user);

  // Verify user-level data isolation across User A & User B portfolios and paper orders
  const userAId = traderReg.user!.id;
  const userBId = trader2Reg.user!.id;

  storage.addPortfolioPosition(
    {
      id: 'pos-isolated-a1',
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 60000,
      quantity: 0.2,
      leverage: 2,
      stopLoss: 57500,
      takeProfit: 66000,
      openedAt: Date.now(),
    },
    10000,
    userAId
  );

  const paperRes = storage.placePaperOrderRecord(
    {
      symbol: 'SOLUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 3,
      quantity: 10,
      liveMarketPrice: 150,
      stopLoss: 140,
      takeProfit2: 175,
      autoBreakeven: true,
    },
    userAId
  );
  assert.ok(paperRes.order);

  assert.equal(storage.getPortfolioState(userAId).positions.length, 1);
  assert.equal(storage.getPortfolioState(userBId).positions.length, 0);
  assert.equal(storage.getPaperAccountState(userAId).orders.length, 1);
  assert.equal(storage.getPaperAccountState(userBId).orders.length, 0);

  // Attempting to cancel User A's paper order as User B fails safely
  const crossTenantClose = storage.closeOrCancelPaperOrderRecord(
    paperRes.order!.orderId,
    152,
    userBId
  );
  assert.ok(crossTenantClose.error);
  assert.equal(storage.getPaperAccountState(userAId).orders[0].status, 'OPEN');

  // Session revocation invalidates token immediately
  const resolvedBefore = storage.resolveAuthenticatedSession(traderReg.token!);
  assert.ok(resolvedBefore);
  storage.revokeSession(resolvedBefore!.sessionId);
  assert.equal(storage.resolveAuthenticatedSession(traderReg.token!), null);

  // Storage adapter explicitly reports non-durable filesystem mode when DATABASE_URL is absent
  const dbStatus = storage.getStorageAdapterStatus();
  assert.equal(dbStatus.isDurableProductionDb, false);
  assert.equal(dbStatus.adapterMode, 'FILESYSTEM_EPHEMERAL');
});

test('Kill Switch blocks trading preview and Stage 3 live execution stays fail-closed', () => {
  const armedKillSwitch = {
    enabled: false,
    reason: '',
    updatedBy: null,
    updatedAt: null,
    maxDailyLossPct: 5,
    maxPortfolioDrawdownPct: 15,
    maxTotalExposureRatio: 3,
  };

  // Stage 2 Testnet Dry-Run passes risk gate with valid geometry
  const dryRunOk = evaluateExecutionPreview(
    {
      userId: 'usr-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59000,
      takeProfit: 62500,
      marginUsd: 1000,
      leverage: 3,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0.5,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    armedKillSwitch
  );
  assert.equal(dryRunOk.approved, true);
  assert.ok(dryRunOk.simulatedOrderReceipt);
  assert.equal(dryRunOk.simulatedOrderReceipt?.mode, 'TESTNET_DRY_RUN');

  // Stage 3 Live execution stays locked / blocked without server env credentials
  const liveBlocked = evaluateExecutionPreview(
    {
      userId: 'usr-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59000,
      takeProfit: 62500,
      marginUsd: 1000,
      leverage: 3,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0.5,
      requestedStage: 'LIVE_EXECUTION_LOCKED',
    },
    armedKillSwitch
  );
  assert.equal(liveBlocked.approved, false);
  assert.equal(liveBlocked.simulatedOrderReceipt, null);
  assert.equal(liveBlocked.liveExecutionEnabled, false);

  // Active Kill Switch blocks even Stage 2 Dry-Run
  const haltedDryRun = evaluateExecutionPreview(
    {
      userId: 'usr-1',
      exchange: 'BYBIT',
      symbol: 'ETHUSDT',
      side: 'SHORT',
      orderType: 'LIMIT',
      entryPrice: 3000,
      stopLoss: 3060,
      takeProfit: 2850,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    { ...armedKillSwitch, enabled: true, reason: 'Drawdown safeguard triggered' }
  );
  assert.equal(haltedDryRun.approved, false);

  const readiness = getExecutionReadinessStatus({ ...armedKillSwitch, enabled: true });
  assert.equal(readiness.killSwitchActive, true);
  assert.equal(readiness.liveExecutionEnabled, false);
});

test('Security headers omit unsafe-eval from CSP and terminal signals reject cancellation mutation', async () => {
  const { securityHeadersMiddleware } = await import('./securityCore');
  const headers: Record<string, string> = {};
  let nextCalled = false;
  securityHeadersMiddleware(
    {} as never,
    {
      setHeader(name: string, value: string) {
        headers[name] = value;
      },
    } as never,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, true);
  const csp = headers['Content-Security-Policy'] || '';
  assert.ok(csp.includes("script-src 'self'"));
  assert.equal(csp.includes('unsafe-eval'), false);

  const storage = await import('./storage');
  const now = Date.now();
  const baseSig = {
    signalId: 'SIG-TERM-1',
    strategyId: 'STR-1',
    strategyName: 'Trend',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: now,
    referencePrice: 60000,
    direction: 'LONG' as const,
    timeframe: '1h' as const,
    entryZone: { min: 59900, max: 60100 },
    stopLoss: 59000,
    takeProfit1: 61500,
    takeProfit2: 62500,
    takeProfit3: 64000,
    riskReward: 2.5,
    riskLevel: 'THẤP' as const,
    estimatedProbabilityPct: 70,
    confidenceScore: 75,
    confidenceBreakdown: {
      dataQuality: 14,
      multiTimeframe: 12,
      technicalStructure: 16,
      quantitativeEvidence: 12,
      liquidityEvidence: 10,
      derivativesConfirmation: 7,
      sentimentMacro: 6,
      contrarianPenalty: -2,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3' as const,
    isModelCalibrated: false,
    calibrationNotice: 'test',
    sampleSize: 120,
    agreeingAgents: 10,
    opposingAgents: 5,
    mainThesis: 'Bullish',
    contrarianThesis: 'Risk',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU' as const,
    riskGateNotes: 'OK',
    status: 'SL đạt' as const,
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0.4,
    maePct: -1.6,
    lastCheckedPrice: 59000,
    lastCheckedAt: now,
    candleConfirmationStatus: 'CLOSED_CANDLE' as const,
  };
  storage.saveSignalRecord(baseSig);
  const blockedCancel = storage.cancelSignalById('SIG-TERM-1');
  assert.equal(blockedCancel.conflict, true);
  assert.equal(blockedCancel.signal?.status, 'SL đạt');

  storage.saveSignalRecord({ ...baseSig, signalId: 'SIG-OPEN-1', status: 'Đang hoạt động' });
  const allowedCancel = storage.cancelSignalById('SIG-OPEN-1');
  assert.equal(allowedCancel.conflict, undefined);
  assert.equal(allowedCancel.signal?.status, 'Hủy');
});

test('Priority 2 & 4 (Server): saveSignalRecord & saveBatchSignals block PREVIEW_ONLY directional signals and keep OOS NOT_CALIBRATED under 50 samples', async () => {
  const storage = await import('./storage');
  const now = Date.now();
  const makeDirectional = (id: string, status: 'PREVIEW_ONLY' | 'CLOSED_CANDLE', sigStatus: 'Mới phát hiện' | 'TP2 đạt' = 'Mới phát hiện', idx = 0) => ({
    signalId: id,
    strategyId: 'STR-1',
    strategyName: 'Trend',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: now - (60 - idx) * 60_000,
    referencePrice: 60000,
    direction: 'LONG' as const,
    timeframe: '1h' as const,
    entryZone: { min: 59900, max: 60100 },
    stopLoss: 59000,
    takeProfit1: 61500,
    takeProfit2: 62500,
    takeProfit3: 64000,
    riskReward: 2.5,
    riskLevel: 'THẤP' as const,
    estimatedProbabilityPct: 68,
    forecastProbabilityPct: 68,
    confidenceScore: 76,
    confidenceBreakdown: {
      dataQuality: 14,
      multiTimeframe: 12,
      technicalStructure: 16,
      quantitativeEvidence: 12,
      liquidityEvidence: 10,
      derivativesConfirmation: 7,
      sentimentMacro: 6,
      contrarianPenalty: -1,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3' as const,
    isModelCalibrated: false,
    calibrationNotice: 'test',
    sampleSize: 120,
    agreeingAgents: 10,
    opposingAgents: 5,
    mainThesis: 'Bullish',
    contrarianThesis: 'Risk',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU' as const,
    riskGateNotes: 'OK',
    status: sigStatus,
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0.4,
    maePct: -0.2,
    lastCheckedPrice: 60000,
    lastCheckedAt: now,
    modelVersion: 'NEXUS-QUANT-2.0',
    candleConfirmationStatus: status,
  });

  const savedPreview = storage.saveSignalRecord(makeDirectional('SIG-PREV-1', 'PREVIEW_ONLY'));
  assert.equal(savedPreview.direction, 'WAIT');
  assert.equal(savedPreview.previewDirection, 'LONG');
  assert.equal(savedPreview.status, 'Chờ xác nhận');

  const batchResult = storage.saveBatchSignals([
    makeDirectional('SIG-PREV-BATCH', 'PREVIEW_ONLY'),
    makeDirectional('SIG-CLOSED-BATCH', 'CLOSED_CANDLE'),
  ]);
  assert.equal(batchResult.added.some((s) => s.signalId === 'SIG-PREV-BATCH'), false);
  assert.equal(batchResult.added.some((s) => s.signalId === 'SIG-CLOSED-BATCH'), true);

  // With < 50 closed matching signals, getSignalCalibrationStats must stay NOT_CALIBRATED
  const closedSignals = Array.from({ length: 15 }, (_, i) =>
    makeDirectional(`SIG-HIST-${i}`, 'CLOSED_CANDLE', 'TP2 đạt', i)
  );
  storage.saveBatchSignals(closedSignals);
  const calStats = storage.getSignalCalibrationStats({
    timeframe: '1h',
    modelVersion: 'NEXUS-QUANT-2.0',
    candidateProbabilityPct: 68,
  });
  assert.equal(calStats.oosCalibration.isOutOfSampleCalibrated, false);
  assert.equal(calStats.oosCalibration.calibrationStatus, 'NOT_CALIBRATED');
  assert.equal(calStats.oosCalibration.calibratedWinProbabilityPct, null);
});

test('Priority 8: PostgresStorageAdapter handles migrations, parameterized SQL, transactions, snapshot roundtrip, and honest unreachable fallback', async () => {
  const storage = await import('./storage');

  // 1. Unreachable real PostgreSQL endpoint fails cleanly and reports non-durable mode + dbError
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://127.0.0.1:59999/nexus_nonexistent';
  try {
    const failedStatus = await storage.initStorageAdapter();
    assert.equal(failedStatus.dbConfigured, true);
    assert.equal(failedStatus.dbConnected, false);
    assert.equal(failedStatus.isDurableProductionDb, false);
    assert.equal(failedStatus.adapterMode, 'FILESYSTEM_EPHEMERAL');
    assert.ok(typeof failedStatus.dbError === 'string' && failedStatus.dbError.length > 0);

    const healthCheckStatus = await storage.verifyStorageAdapterHealth();
    assert.equal(healthCheckStatus.dbConnected, false);
  } finally {
    await storage.closeStorageAdapterForTests();
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }

  // 2. In-memory PgPoolLike verifies migrations, SELECT 1 ping, BEGIN/COMMIT/ROLLBACK, $1..$n params, and snapshot roundtrip
  const queries: Array<{ text: string; params: unknown[] | undefined }> = [];
  const migrations = new Map<string, string | null>();
  const dbTables = {
    users: new Map<string, Record<string, unknown>>(),
    sessions: new Map<string, Record<string, unknown>>(),
    workspaces: new Map<string, unknown>(),
    signals: new Map<string, { detectedAt: number; payload: unknown }>(),
    debates: new Map<string, { createdAt: number; payload: unknown }>(),
    auditLogs: new Map<string, unknown>(),
    globalState: new Map<string, unknown>(),
  };
  let txEvents: string[] = [];
  let releaseCount = 0;
  let throwOnPattern: string | null = null;

  const executeSql = async (text: string, params?: unknown[]) => {
    queries.push({ text, params });
    const norm = text.trim();
    if (throwOnPattern && norm.includes(throwOnPattern)) {
      throw new Error(`Simulated DB error for ${throwOnPattern}`);
    }
    if (norm === 'BEGIN' || norm === 'COMMIT' || norm === 'ROLLBACK') {
      txEvents.push(norm);
      return { rows: [], rowCount: 0 } as never;
    }
    if (norm.startsWith('SELECT 1')) {
      return { rows: [{ ok: 1 }], rowCount: 1 } as never;
    }
    if (
      norm.startsWith('CREATE EXTENSION') ||
      norm.startsWith('CREATE TABLE') ||
      norm.startsWith('CREATE INDEX') ||
      norm.startsWith('CREATE UNIQUE INDEX') ||
      norm.startsWith('ALTER TABLE') ||
      norm.startsWith('CREATE OR REPLACE FUNCTION')
    ) {
      return { rows: [], rowCount: 0 } as never;
    }
    if (norm.includes('SELECT version') && norm.includes('FROM schema_migrations')) {
      return {
        rows: Array.from(migrations.entries()).map(([version, checksum]) => ({ version, checksum })),
        rowCount: migrations.size,
      } as never;
    }
    if (norm.includes('INSERT INTO schema_migrations')) {
      migrations.set(String(params?.[0]), params?.[2] ? String(params[2]) : null);
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('SELECT COUNT(*)::text AS cnt FROM nexus_users')) {
      return { rows: [{ cnt: String(dbTables.users.size) }], rowCount: 1 } as never;
    }
    if (norm.includes('SELECT COUNT(*)::text AS cnt FROM nexus_signals')) {
      return { rows: [{ cnt: String(dbTables.signals.size) }], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_users')) {
      dbTables.users.set(String(params?.[0]), {
        id: params?.[0],
        email: params?.[1],
        display_name: params?.[2],
        password_hash: params?.[3],
        role: params?.[4],
        is_active: params?.[5],
        created_at: params?.[6],
      });
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('DELETE FROM nexus_sessions')) {
      if (norm === 'DELETE FROM nexus_sessions') {
        const count = dbTables.sessions.size;
        dbTables.sessions.clear();
        return { rows: [], rowCount: count } as never;
      }
      const nowCutoff = Number(params?.[0] ?? 0);
      const keepIds = Array.isArray(params?.[1]) ? new Set((params[1] as unknown[]).map(String)) : null;
      let removed = 0;
      for (const [sid, ses] of Array.from(dbTables.sessions.entries())) {
        const exp = Number((ses as { expires_at?: unknown }).expires_at ?? 0);
        const rev = Boolean((ses as { revoked?: unknown }).revoked);
        if (exp < nowCutoff || rev || (keepIds && !keepIds.has(sid))) {
          dbTables.sessions.delete(sid);
          removed++;
        }
      }
      return { rows: [], rowCount: removed } as never;
    }
    if (norm.includes('INSERT INTO nexus_sessions')) {
      dbTables.sessions.set(String(params?.[0]), {
        session_id: params?.[0],
        user_id: params?.[1],
        created_at: params?.[2],
        expires_at: params?.[3],
        revoked: params?.[4],
        last_active_at: params?.[5] ?? null,
        ip_prefix: params?.[6] ?? null,
        user_agent_summary: params?.[7] ?? null,
      });
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_user_workspaces')) {
      dbTables.workspaces.set(String(params?.[0]), JSON.parse(String(params?.[1])));
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_signals')) {
      dbTables.signals.set(String(params?.[0]), {
        detectedAt: Number(params?.[5]),
        payload: JSON.parse(String(params?.[6])),
      });
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_debates')) {
      dbTables.debates.set(String(params?.[0]), {
        createdAt: Number(params?.[2]),
        payload: JSON.parse(String(params?.[3])),
      });
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_audit_logs')) {
      dbTables.auditLogs.set(String(params?.[0]), JSON.parse(String(params?.[4])));
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('INSERT INTO nexus_global_state')) {
      dbTables.globalState.set(String(params?.[0]), JSON.parse(String(params?.[1])));
      return { rows: [], rowCount: 1 } as never;
    }
    if (norm.includes('FROM nexus_users')) {
      return { rows: Array.from(dbTables.users.values()), rowCount: dbTables.users.size } as never;
    }
    if (norm.includes('FROM nexus_sessions')) {
      return { rows: Array.from(dbTables.sessions.values()), rowCount: dbTables.sessions.size } as never;
    }
    if (norm.includes('FROM nexus_user_workspaces')) {
      return {
        rows: Array.from(dbTables.workspaces.entries()).map(([user_id, workspace_payload]) => ({
          user_id,
          workspace_payload,
        })),
        rowCount: dbTables.workspaces.size,
      } as never;
    }
    if (norm.includes('FROM nexus_signals')) {
      return {
        rows: Array.from(dbTables.signals.values()).map((r) => ({ payload: r.payload })),
        rowCount: dbTables.signals.size,
      } as never;
    }
    if (norm.includes('FROM nexus_debates')) {
      return {
        rows: Array.from(dbTables.debates.values()).map((r) => ({ payload: r.payload })),
        rowCount: dbTables.debates.size,
      } as never;
    }
    if (norm.includes('FROM nexus_audit_logs')) {
      return {
        rows: Array.from(dbTables.auditLogs.values()).map((payload) => ({ payload })),
        rowCount: dbTables.auditLogs.size,
      } as never;
    }
    if (norm.includes('FROM nexus_global_state')) {
      return {
        rows: Array.from(dbTables.globalState.entries()).map(([state_key, payload]) => ({
          state_key,
          payload,
        })),
        rowCount: dbTables.globalState.size,
      } as never;
    }
    return { rows: [], rowCount: 0 } as never;
  };

  const mockPool: PgPoolLike = {
    query: executeSql as never,
    async connect(): Promise<PgClientLike> {
      return {
        query: executeSql as never,
        release() {
          releaseCount++;
        },
      };
    },
    async end() {
      return;
    },
  };

  const adapter = new PostgresStorageAdapter(mockPool, true);
  assert.equal(await adapter.ping(), true);
  assert.equal(adapter.getStatus().dbConnected, true);

  const applied1 = await adapter.runMigrations();
  assert.deepEqual(applied1, CANONICAL_MIGRATIONS.map((m) => m.version));
  const queriesAfterFirstMig = queries.length;
  const applied2 = await adapter.runMigrations();
  assert.deepEqual(applied2, CANONICAL_MIGRATIONS.map((m) => m.version));
  // Second migration run must be idempotent (BEGIN + schema_migrations check + SELECT + COMMIT, no app-table DDL re-run)
  assert.equal(queries.length - queriesAfterFirstMig, 4);
  assert.equal(
    queries.slice(queriesAfterFirstMig).some((q) => q.text.includes('CREATE TABLE IF NOT EXISTS nexus_users')),
    false
  );
  assert.equal(await adapter.isDatabaseEmpty(), true);

  const snapshot = {
    signals: [],
    debates: [],
    usersById: {
      'usr-pg-1': {
        id: 'usr-pg-1',
        email: "o'reilly@nexus.io",
        displayName: "Quant '; DROP TABLE nexus_users;--",
        passwordHash: 'salt:hash',
        role: 'TRADER' as const,
        isActive: true,
        createdAt: new Date().toISOString(),
      },
    },
    sessionsById: {},
    userWorkspaces: {
      'usr-pg-1': {
        portfolio: [],
        accountEquityUsd: 25000,
        paperAccount: { balanceUsd: 25000, initialBalanceUsd: 25000, orders: [] },
        alerts: [],
        priceAlertRules: [],
        backtestResults: [],
      },
    },
    globalAlerts: [],
    killSwitch: {
      enabled: true,
      reason: 'Audit halt test',
      updatedBy: 'usr-pg-1',
      updatedAt: new Date().toISOString(),
      maxDailyLossPct: 5,
      maxPortfolioDrawdownPct: 15,
      maxTotalExposureRatio: 3,
    },
    auditLogs: [],
  };

  txEvents = [];
  await adapter.saveFullSnapshot(snapshot);
  assert.deepEqual(txEvents, ['BEGIN', 'COMMIT']);
  assert.equal(await adapter.isDatabaseEmpty(), false);

  // Verify SQL injection attempt stayed strictly in parameterized $1..$7 values, never interpolated into SQL text
  const userInsert = queries.find((q) => q.text.trimStart().startsWith('INSERT INTO nexus_users'));
  assert.ok(userInsert);
  assert.equal(userInsert!.text.includes('DROP TABLE'), false);
  assert.equal(userInsert!.params?.[2], "Quant '; DROP TABLE nexus_users;--");

  const loaded = await adapter.loadFullSnapshot(snapshot.killSwitch);
  assert.equal(loaded.usersById['usr-pg-1'].email, "o'reilly@nexus.io");
  assert.equal(loaded.userWorkspaces['usr-pg-1'].accountEquityUsd, 25000);
  assert.equal(loaded.killSwitch.enabled, true);

  // Verify session metadata roundtrip AND pruning of deleted/revoked sessions across saveFullSnapshot
  const withTwoSessions = {
    ...snapshot,
    sessionsById: {
      'ses-keep': {
        sessionId: 'ses-keep',
        userId: 'usr-pg-1',
        createdAt: Date.now() - 10_000,
        expiresAt: Date.now() + 3600_000,
        revoked: false,
        lastActiveAt: Date.now(),
        ipPrefix: '203.0.113.*',
        userAgentSummary: 'Chrome Desktop',
      },
      'ses-revoke': {
        sessionId: 'ses-revoke',
        userId: 'usr-pg-1',
        createdAt: Date.now() - 10_000,
        expiresAt: Date.now() + 3600_000,
        revoked: false,
      },
    },
  };
  await adapter.saveFullSnapshot(withTwoSessions);
  const loadedTwo = await adapter.loadFullSnapshot(snapshot.killSwitch);
  assert.equal(Object.keys(loadedTwo.sessionsById).length, 2);
  assert.equal(loadedTwo.sessionsById['ses-keep'].ipPrefix, '203.0.113.*');
  assert.equal(loadedTwo.sessionsById['ses-keep'].userAgentSummary, 'Chrome Desktop');

  // Remove ses-revoke from in-memory map (simulating logout/revokeSession) and verify PostgreSQL prunes it
  const afterLogoutSnapshot = {
    ...withTwoSessions,
    sessionsById: {
      'ses-keep': withTwoSessions.sessionsById['ses-keep'],
    },
  };
  await adapter.saveFullSnapshot(afterLogoutSnapshot);
  const loadedOne = await adapter.loadFullSnapshot(snapshot.killSwitch);
  assert.deepEqual(Object.keys(loadedOne.sessionsById), ['ses-keep']);

  // Empty sessionsById clears remaining rows cleanly
  await adapter.saveFullSnapshot({ ...afterLogoutSnapshot, sessionsById: {} });
  const loadedZero = await adapter.loadFullSnapshot(snapshot.killSwitch);
  assert.equal(Object.keys(loadedZero.sessionsById).length, 0);

  // Verify transaction rollback + client release when query fails mid-transaction
  txEvents = [];
  const releaseBeforeErr = releaseCount;
  throwOnPattern = 'INSERT INTO nexus_global_state';
  await assert.rejects(() => adapter.saveFullSnapshot(snapshot));
  assert.deepEqual(txEvents, ['BEGIN', 'ROLLBACK']);
  assert.equal(releaseCount, releaseBeforeErr + 1);
  throwOnPattern = null;

  await adapter.close();
});

test('Auth Hardening: LoginAttemptGuard lockouts, strong password policy, cookie extraction & anti-CSRF checks', () => {
  // Strong password policy rejects short or single-class passwords
  assert.equal(validateStrongPassword('123456').valid, false);
  assert.equal(validateStrongPassword('abcdefgh').valid, false);
  assert.equal(validateStrongPassword('12345678').valid, false);
  assert.equal(validateStrongPassword('Nexus2026!').valid, true);

  // Brute-force guard triggers 5-minute lockout after 5 failures and clears after verified success
  const guard = new LoginAttemptGuard(15 * 60_000);
  const t0 = 1_750_000_000_000;
  const keys = ['email:test@nexus.io', 'ip_email:1.2.3.4:test@nexus.io'];
  for (let i = 0; i < 4; i++) {
    const res = guard.recordFailure(keys, t0 + i * 1000);
    assert.equal(res.locked, false);
  }
  const fifth = guard.recordFailure(keys, t0 + 5000);
  assert.equal(fifth.locked, true);
  assert.ok(fifth.retryAfterSec >= 290);
  assert.equal(guard.checkLockout(keys, t0 + 10_000).locked, true);
  // After cooldown expires, checkLockout unlocks
  assert.equal(guard.checkLockout(keys, t0 + 5 * 60_000 + 6000).locked, false);
  guard.clear(keys);
  assert.equal(guard.checkLockout(keys, t0 + 10_000).locked, false);

  // Signed HttpOnly cookie extraction
  assert.equal(
    extractSessionCookieToken({
      headers: { cookie: 'other=1; nexus_sid=abcDef_123.sig_456; theme=dark' },
    } as never),
    'abcDef_123.sig_456'
  );
  assert.equal(
    extractSessionCookieToken({ headers: { cookie: 'nexus_sid=bad$token' } } as never),
    null
  );

  // Cookie CSRF protection requires both X-Requested-With and matching Origin/Host
  assert.equal(
    verifyCookieMutationCsrf({ headers: { host: 'app.nexus.io', origin: 'https://app.nexus.io' } } as never).ok,
    false
  );
  assert.equal(
    verifyCookieMutationCsrf({
      headers: {
        host: 'app.nexus.io',
        origin: 'https://evil-attacker.com',
        'x-requested-with': 'XMLHttpRequest',
      },
    } as never).ok,
    false
  );
  assert.equal(
    verifyCookieMutationCsrf({
      headers: {
        host: 'app.nexus.io',
        origin: 'https://app.nexus.io',
        'x-requested-with': 'XMLHttpRequest',
      },
    } as never).ok,
    true
  );
});

test('Auth Hardening: session list/revocation, password rotation, env admin sync & admin RBAC user status', async () => {
  const storage = await import('./storage');

  // Re-test password rotation & session revocation on trader1 from earlier test
  const loginA = storage.loginAccount({
    email: 'trader1@nexus-crypto.io',
    password: 'TraderPassword123',
    ipAddress: '198.51.100.10',
    userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
  });
  const loginB = storage.loginAccount({
    email: 'trader1@nexus-crypto.io',
    password: 'TraderPassword123',
    ipAddress: '198.51.100.11',
    userAgent: 'Mozilla/5.0 Safari/605.1.15',
  });
  assert.ok(loginA.token && loginB.token && loginA.user);

  const sessionsBefore = storage.listUserActiveSessions(loginA.user!.id);
  assert.ok(sessionsBefore.length >= 2);
  assert.ok(sessionsBefore[0].ipPrefix.includes('*'));

  // Wrong current password rejected
  const wrongPw = storage.changeAccountPassword({
    userId: loginA.user!.id,
    currentPassword: 'WrongCurrentPassword1',
    newPassword: 'RotatedPassword999!',
  });
  assert.equal(wrongPw.statusCode, 401);

  // Valid password rotation revokes all prior sessions and issues a new working token
  const rotated = storage.changeAccountPassword({
    userId: loginA.user!.id,
    currentPassword: 'TraderPassword123',
    newPassword: 'RotatedPassword999!',
    ipAddress: '198.51.100.10',
    userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
  });
  assert.ok(rotated.token && rotated.user);
  assert.equal(storage.resolveAuthenticatedSession(loginA.token!), null);
  assert.equal(storage.resolveAuthenticatedSession(loginB.token!), null);
  assert.ok(storage.resolveAuthenticatedSession(rotated.token!));

  // Admin RBAC: cannot deactivate self, can suspend trader1 (which immediately revokes trader1's session)
  const adminUsers = storage.listUsersForAdmin();
  const adminUser = adminUsers.find((u) => u.role === 'ADMIN');
  assert.ok(adminUser);
  const selfSuspend = storage.setUserActiveStatusForAdmin(adminUser!.id, false, adminUser!.id);
  assert.equal(selfSuspend.statusCode, 400);

  const suspendTrader = storage.setUserActiveStatusForAdmin(loginA.user!.id, false, adminUser!.id);
  assert.equal(suspendTrader.user?.isActive, false);
  assert.equal(storage.resolveAuthenticatedSession(rotated.token!), null);

  // Env-configured admin sync provisions/updates admin strictly from process.env
  const prevEmail = process.env.ADMIN_EMAIL;
  const prevPw = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_EMAIL = 'env.admin@nexus-crypto.io';
  process.env.ADMIN_PASSWORD = 'EnvAdminSecret2026!';
  try {
    storage.syncEnvConfiguredAdminAccount();
    const envLogin = storage.loginAccount({
      email: 'env.admin@nexus-crypto.io',
      password: 'EnvAdminSecret2026!',
    });
    assert.ok(envLogin.user && envLogin.token);
    assert.equal(envLogin.user?.role, 'ADMIN');
  } finally {
    if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = prevEmail;
    if (prevPw === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPw;
  }
});

test('Workspace Alert Isolation: acknowledging, deleting, or clearing global alerts for one user never affects another user', async () => {
  const storage = await import('./storage');

  storage.pushAlertWithCooldown(
    {
      id: 'ALT-GLOBAL-ISO-1',
      type: 'BTC_BREAKOUT',
      priority: 'CAO',
      symbol: 'BTCUSDT',
      title: 'BTC Breakout Test',
      message: 'Global market alert visibility isolation check',
      timestamp: Date.now(),
      acknowledged: false,
    },
    0
  );

  const userAAlertsBefore = storage.getAlerts('usr-iso-a');
  const userBAlertsBefore = storage.getAlerts('usr-iso-b');
  assert.ok(userAAlertsBefore.some((a) => a.id === 'ALT-GLOBAL-ISO-1' && !a.acknowledged));
  assert.ok(userBAlertsBefore.some((a) => a.id === 'ALT-GLOBAL-ISO-1' && !a.acknowledged));

  // User A acknowledges and clears read alerts
  const ackedA = storage.acknowledgeAlerts('ALT-GLOBAL-ISO-1', 'usr-iso-a');
  assert.equal(ackedA.find((a) => a.id === 'ALT-GLOBAL-ISO-1')?.acknowledged, true);
  const clearedA = storage.clearReadAlerts('usr-iso-a');
  assert.equal(clearedA.some((a) => a.id === 'ALT-GLOBAL-ISO-1'), false);

  // User B still sees the global alert unread!
  const userBAlertsAfter = storage.getAlerts('usr-iso-b');
  assert.equal(userBAlertsAfter.find((a) => a.id === 'ALT-GLOBAL-ISO-1')?.acknowledged, false);

  // User A deleting a global alert only dismisses it for User A
  storage.pushAlertWithCooldown(
    {
      id: 'ALT-GLOBAL-ISO-2',
      type: 'DATA_ERROR',
      priority: 'KHẨN CẤP',
      symbol: 'SYSTEM',
      title: 'System Notice 2',
      message: 'Dismissal scope check',
      timestamp: Date.now(),
      acknowledged: false,
    },
    0
  );
  const deletedA = storage.deleteAlertById('ALT-GLOBAL-ISO-2', 'usr-iso-a');
  assert.equal(deletedA.some((a) => a.id === 'ALT-GLOBAL-ISO-2'), false);
  assert.equal(storage.getAlerts('usr-iso-b').some((a) => a.id === 'ALT-GLOBAL-ISO-2'), true);
});

test('Production fail-closed SESSION_SECRET validation and session refresh rotate expiry cleanly', async () => {
  const missingProd = validateSecurityConfiguration({ NODE_ENV: 'production' });
  assert.equal(missingProd.isProduction, true);
  assert.ok(missingProd.criticalFailure && missingProd.criticalFailure.includes('SESSION_SECRET'));

  const weakProd = validateSecurityConfiguration({
    NODE_ENV: 'production',
    SESSION_SECRET: 'short-secret',
  });
  assert.ok(weakProd.criticalFailure !== null);

  const validProd = validateSecurityConfiguration({
    NODE_ENV: 'production',
    SESSION_SECRET: 'nexus-production-secret-32-bytes-minimum-key',
  });
  assert.equal(validProd.criticalFailure, null);
  assert.equal(validProd.sessionSecretStrong, true);

  const storage = await import('./storage');
  const reg = storage.registerTraderAccount({
    email: 'refresh.trader@nexus-crypto.io',
    password: 'StrongRefreshPassword99!',
  });
  assert.ok(reg.user && reg.token);
  const resolved = storage.resolveAuthenticatedSession(reg.token!);
  assert.ok(resolved);
  const refreshed = storage.refreshAuthenticatedSession({
    sessionId: resolved!.sessionId,
    userId: reg.user!.id,
    ipAddress: '203.0.113.45',
    userAgent: 'Chrome/128.0.0.0',
  });
  assert.ok(refreshed.token && refreshed.expiresAt);
  assert.ok(storage.resolveAuthenticatedSession(refreshed.token!));
});

test('Migration Parity & Rollback: /db/migrations/*.sql matches CANONICAL_MIGRATIONS 1:1, reconciles legacy DBs cleanly, and rolls back on failure', async () => {
  // 1. Verify exact 1:1 SQL file normalization match
  const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
  const diskFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.deepEqual(
    diskFiles,
    CANONICAL_MIGRATIONS.map((m) => m.filename)
  );
  const normalizeSql = (s: string) =>
    s
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .replace(/\s+/g, ' ')
      .trim();

  for (const mig of CANONICAL_MIGRATIONS) {
    const filePath = path.join(migrationsDir, mig.filename);
    const diskSql = fs.readFileSync(filePath, 'utf-8');
    assert.equal(
      normalizeSql(diskSql),
      normalizeSql(mig.sql),
      `SQL parity mismatch for ${mig.filename}`
    );
  }
  assert.ok(fs.existsSync(path.join(migrationsDir, 'down/rollback_all.sql')));

  // 2. Legacy alias upgrade without re-running 001 DDL & preserving rows
  const legacyMigrations = new Set<string>(['001_nexus_runtime_core', '002_session_metadata']);
  const executedDdl: string[] = [];
  const legacyTxEvents: string[] = [];
  let failOnMigration004 = false;

  const legacyPool: PgPoolLike = {
    query: (async () => ({ rows: [], rowCount: 0 })) as never,
    async connect(): Promise<PgClientLike> {
      return {
        query: (async (text: string, params?: unknown[]) => {
          const norm = text.trim();
          if (norm === 'BEGIN' || norm === 'COMMIT' || norm === 'ROLLBACK') {
            legacyTxEvents.push(norm);
            return { rows: [], rowCount: 0 } as never;
          }
          if (norm.includes('SELECT version') && norm.includes('FROM schema_migrations')) {
            return {
              rows: Array.from(legacyMigrations).map((version) => ({ version, checksum: null })),
              rowCount: legacyMigrations.size,
            } as never;
          }
          if (norm.includes('INSERT INTO schema_migrations')) {
            legacyMigrations.add(String(params?.[0]));
            return { rows: [], rowCount: 1 } as never;
          }
          if (failOnMigration004 && norm.includes('idx_nexus_sessions_active')) {
            throw new Error('SIMULATED_DDL_INDEX_FAILURE');
          }
          if (!norm.includes('CREATE TABLE IF NOT EXISTS schema_migrations')) {
            executedDdl.push(norm);
          }
          return { rows: [], rowCount: 0 } as never;
        }) as never,
      };
    },
    async end() {
      return;
    },
  };

  const upgradeAdapter = new PostgresStorageAdapter(legacyPool, true);
  // First simulate DDL error on 004: transaction must ROLLBACK and NOT persist 003/004 or reconcile partially
  failOnMigration004 = true;
  await assert.rejects(() => upgradeAdapter.runMigrations(), /SIMULATED_DDL_INDEX_FAILURE/);
  assert.deepEqual(legacyTxEvents, ['BEGIN', 'ROLLBACK']);

  // Reset simulated failure -> clean upgrade from 001_nexus_runtime_core & 002_session_metadata
  failOnMigration004 = false;
  executedDdl.length = 0;
  legacyTxEvents.length = 0;
  // Reset migrations set back to pre-rolled-back state (in real PG transactional ROLLBACK undid previous inserts)
  legacyMigrations.clear();
  legacyMigrations.add('001_nexus_runtime_core');
  legacyMigrations.add('002_session_metadata');

  const upgraded = await upgradeAdapter.runMigrations();
  assert.deepEqual(upgraded, CANONICAL_MIGRATIONS.map((m) => m.version));
  // 001 and 002 DDL were skipped, only 003 and 004 DDL ran!
  assert.equal(
    executedDdl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS nexus_users')),
    false
  );
  assert.equal(
    executedDdl.some((q) => q.includes('ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS last_active_at')),
    false
  );
  assert.equal(
    executedDdl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS nexus_user_risk_settings')),
    true
  );
  assert.equal(
    executedDdl.some((q) => q.includes('idx_nexus_sessions_active')),
    true
  );
  assert.deepEqual(legacyTxEvents, ['BEGIN', 'COMMIT']);
});

test('Security Parity: Edge PBKDF2-SHA256 hashes verify identically inside Node verifyPassword()', () => {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const iterations = 120_000;
  const derivedHex = crypto
    .pbkdf2Sync('NexusZeroVps2026!', Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
    .toString('hex');
  const encoded = `pbkdf2_sha256:${iterations}:${saltHex}:${derivedHex}`;
  assert.equal(verifyPassword('NexusZeroVps2026!', encoded), true);
  assert.equal(verifyPassword('WrongPassword2026!', encoded), false);
});

test('Migration Integrity: checksum drift detection refuses drifted schema and verifySchemaIntegrity catches missing tables/indexes/RPCs', async () => {
  const driftPool: PgPoolLike = {
    query: (async (text: string) => {
      if (text.includes('information_schema.tables')) {
        return { rows: [{ table_name: 'nexus_users' }, { table_name: 'schema_migrations' }], rowCount: 2 } as never;
      }
      if (text.includes('pg_indexes')) {
        return { rows: [{ indexname: 'idx_nexus_sessions_user' }], rowCount: 1 } as never;
      }
      if (text.includes('pg_proc')) {
        return { rows: [{ proname: 'nexus_consume_rate_limit' }], rowCount: 1 } as never;
      }
      if (text.includes('SELECT version, checksum FROM schema_migrations')) {
        return {
          rows: [{ version: '001_initial_core', checksum: 'tampered-bad-checksum-0000' }],
          rowCount: 1,
        } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    }) as never,
    async connect(): Promise<PgClientLike> {
      return {
        query: (async (text: string) => {
          if (text.includes('SELECT version, checksum FROM schema_migrations')) {
            return {
              rows: [{ version: '001_initial_core', checksum: 'tampered-bad-checksum-0000' }],
              rowCount: 1,
            } as never;
          }
          return { rows: [], rowCount: 0 } as never;
        }) as never,
      };
    },
    async end() {
      return;
    },
  };

  const driftAdapter = new PostgresStorageAdapter(driftPool, true);
  await assert.rejects(() => driftAdapter.runMigrations(), /Migration checksum mismatch for 001_initial_core/);

  const integrity = await driftAdapter.verifySchemaIntegrity();
  assert.equal(integrity.ok, false);
  assert.ok(integrity.missingTables.includes('nexus_rate_limits'));
  assert.ok(integrity.missingIndexes.includes('idx_nexus_users_single_active_admin'));
  assert.ok(integrity.missingFunctions.includes('nexus_claim_admin_bootstrap'));
  assert.deepEqual(integrity.checksumMismatches, ['001_initial_core']);
});

test('Production CORS & CSRF lockdown blocks arbitrary localhost origins on deployed non-local hosts', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAppUrl = process.env.APP_URL;
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevAllowLocal = process.env.CORS_ALLOW_LOCALHOST;

  try {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://app.nexus-prod.io';
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.CORS_ALLOW_LOCALHOST;

    // Cross-origin CSRF from http://localhost:5173 against https://app.nexus-prod.io must fail
    const csrfRes = verifyCookieMutationCsrf({
      headers: {
        host: 'app.nexus-prod.io',
        origin: 'http://localhost:5173',
        'x-requested-with': 'XMLHttpRequest',
      },
    } as never);
    assert.equal(csrfRes.ok, false);

    // corsAllowlistMiddleware blocks http://localhost:5173 in production
    let statusCode = 200;
    let bodyPayload: unknown = null;
    let nextCalled = false;
    corsAllowlistMiddleware(
      {
        method: 'GET',
        path: '/api/portfolio',
        headers: {
          host: 'app.nexus-prod.io',
          origin: 'http://localhost:5173',
        },
      } as never,
      {
        setHeader: () => {},
        status(code: number) {
          statusCode = code;
          return {
            json(payload: unknown) {
              bodyPayload = payload;
            },
            end() {},
          };
        },
      } as never,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
    assert.ok(bodyPayload);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
    if (prevAllowLocal === undefined) delete process.env.CORS_ALLOW_LOCALHOST;
    else process.env.CORS_ALLOW_LOCALHOST = prevAllowLocal;
  }
});







