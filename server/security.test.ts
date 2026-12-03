import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SlidingWindowRateLimiter,
  hashPassword,
  sanitizeEmail,
  sanitizeSymbol,
  sanitizeText,
  signSessionToken,
  stripPrototypeKeys,
  verifyPassword,
  verifySessionToken,
} from './securityCore';
import { evaluateExecutionPreview, getExecutionReadinessStatus } from './exchangeExecutionService';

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

