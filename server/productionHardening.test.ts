import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPgSslConfigFromEnv } from './postgresAdapter';
import {
  evaluateExecutionPreview,
  executeGuardedLifecycleSubmission,
  LiveExecutionStateMachine,
} from './exchangeExecutionService';
import { ExchangeRestResilienceManager, parseRetryAfterMs } from './marketService';
import type { KillSwitchState } from './securityCore';
import {
  computePaperAccountSummary,
  createPaperOrder,
  evaluatePaperAccountWithPrices,
  closeOrCancelPaperOrderPure,
} from '../src/engine/paperTrading';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hardening-'));
process.env.NEXUS_STORE_PATH = path.join(tempDir, 'nexus-hardening-store.json');

after(async () => {
  const storage = await import('./storage');
  await storage.closeStorageAdapterForTests();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
});

const baseKillSwitch: KillSwitchState = {
  enabled: false,
  reason: '',
  updatedBy: null,
  updatedAt: null,
  maxDailyLossPct: 5,
  maxPortfolioDrawdownPct: 15,
  maxTotalExposureRatio: 3,
};

test('PostgreSQL TLS defaults to strict certificate verification and honors custom CA & explicit opt-out warning', () => {
  const plain = buildPgSslConfigFromEnv('postgres://user:pass@localhost:5432/nexus', {});
  assert.equal(plain.ssl, undefined);
  assert.equal(plain.warnings.length, 0);

  const strictDefault = buildPgSslConfigFromEnv(
    'postgres://user:pass@db.example.com:5432/nexus?sslmode=require',
    {}
  );
  assert.deepEqual(strictDefault.ssl, { rejectUnauthorized: true });
  assert.equal(strictDefault.warnings.length, 0);

  const inlineCa = buildPgSslConfigFromEnv('postgres://user:pass@db.example.com:5432/nexus', {
    DATABASE_SSL: 'true',
    DATABASE_SSL_CA: '-----BEGIN CERTIFICATE-----\\nABC123\\n-----END CERTIFICATE-----',
  });
  assert.equal(inlineCa.ssl?.rejectUnauthorized, true);
  assert.equal(
    inlineCa.ssl?.ca,
    '-----BEGIN CERTIFICATE-----\nABC123\n-----END CERTIFICATE-----'
  );

  const caFilePath = path.join(tempDir, 'rds-ca.pem');
  fs.writeFileSync(caFilePath, '-----BEGIN CERTIFICATE-----\nFILECA\n-----END CERTIFICATE-----', 'utf-8');
  const fileCa = buildPgSslConfigFromEnv('postgres://user:pass@db.example.com:5432/nexus', {
    DATABASE_SSL: 'verify-full',
    DATABASE_SSL_CA_FILE: caFilePath,
  });
  assert.equal(fileCa.ssl?.rejectUnauthorized, true);
  assert.match(fileCa.ssl?.ca || '', /FILECA/);

  assert.throws(() =>
    buildPgSslConfigFromEnv('postgres://user:pass@db.example.com:5432/nexus', {
      DATABASE_SSL: 'true',
      DATABASE_SSL_CA_FILE: path.join(tempDir, 'missing-ca.pem'),
    })
  );

  const optOut = buildPgSslConfigFromEnv('postgres://user:pass@db.example.com:5432/nexus', {
    DATABASE_SSL: 'true',
    DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
  });
  assert.equal(optOut.ssl?.rejectUnauthorized, false);
  assert.equal(optOut.warnings.length, 1);
});

test('evaluatePersistenceWriteGuard fails closed in production when PostgreSQL is disconnected unless explicitly overridden', async () => {
  const storage = await import('./storage');
  storage.resetInMemoryStoreForTests();

  const devGuard = storage.evaluatePersistenceWriteGuard(
    { NODE_ENV: 'development' },
    { ...storage.getStorageAdapterStatus(), isDurableProductionDb: false }
  );
  assert.equal(devGuard.allowed, true);

  const prodBlocked = storage.evaluatePersistenceWriteGuard(
    { NODE_ENV: 'production' },
    { ...storage.getStorageAdapterStatus(), isDurableProductionDb: false, dbError: 'PG offline' }
  );
  assert.equal(prodBlocked.allowed, false);
  assert.equal(prodBlocked.code, 'PERSISTENCE_UNAVAILABLE');

  const prodConnected = storage.evaluatePersistenceWriteGuard(
    { NODE_ENV: 'production' },
    { ...storage.getStorageAdapterStatus(), isDurableProductionDb: true }
  );
  assert.equal(prodConnected.allowed, true);

  const prodOverride = storage.evaluatePersistenceWriteGuard(
    { NODE_ENV: 'production', ALLOW_EPHEMERAL_PRODUCTION_STORAGE: 'true' },
    { ...storage.getStorageAdapterStatus(), isDurableProductionDb: false }
  );
  assert.equal(prodOverride.allowed, true);
});

test('Market Data Quality Gate rejects STALE and unverified feeds alongside ERROR feeds', () => {
  const staleRes = evaluateExecutionPreview(
    {
      userId: 'usr-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59400,
      takeProfit: 62000,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      dataQualityStatus: 'STALE',
      requestedStage: 'PAPER_SIMULATION',
    },
    baseKillSwitch
  );
  assert.equal(staleRes.approved, false);
  assert.equal(staleRes.checks.find((c) => c.name === 'Market Data Quality Gate')?.passed, false);

  const unverifiedRes = evaluateExecutionPreview(
    {
      userId: 'usr-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59400,
      takeProfit: 62000,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      dataQualityStatus: 'LIVE',
      isIntegrityVerified: false,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    baseKillSwitch
  );
  assert.equal(unverifiedRes.approved, false);
});

test('LiveExecutionStateMachine enforces lifecycle order, blocks HTTP-ACK-as-FILLED, and guards idempotency', () => {
  const machine = new LiveExecutionStateMachine(50);

  // Testnet dry run stops cleanly at ACKNOWLEDGED (never auto-FILLED)
  const dryRun = executeGuardedLifecycleSubmission(
    {
      userId: 'usr-exec-1',
      actorRole: 'TRADER',
      idempotencyKey: 'idemp-dry-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59400,
      takeProfit: 62400,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      dataQualityStatus: 'LIVE',
      isIntegrityVerified: true,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    baseKillSwitch,
    machine
  );
  assert.equal(dryRun.preview.approved, true);
  assert.equal(dryRun.record.state, 'ACKNOWLEDGED');
  assert.deepEqual(
    dryRun.record.history.map((h) => h.toState),
    ['CREATED', 'VALIDATED', 'AUTHORIZED', 'SUBMITTED', 'ACKNOWLEDGED']
  );

  // Repeating identical idempotencyKey returns existing record without creating a duplicate
  const replay = executeGuardedLifecycleSubmission(
    {
      userId: 'usr-exec-1',
      actorRole: 'TRADER',
      idempotencyKey: 'idemp-dry-1',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59400,
      takeProfit: 62400,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      dataQualityStatus: 'LIVE',
      isIntegrityVerified: true,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    baseKillSwitch,
    machine
  );
  assert.equal(replay.record.executionId, dryRun.record.executionId);

  // Direct SUBMITTED -> FILLED transition is strictly illegal
  const manual = machine.createOrder({
    userId: 'usr-exec-2',
    exchange: 'BYBIT',
    symbol: 'ETHUSDT',
    side: 'LONG',
    orderType: 'LIMIT',
    entryPrice: 3000,
    stopLoss: 2900,
    takeProfit: 3300,
    marginUsd: 400,
    leverage: 2,
    accountEquityUsd: 10000,
    currentOpenExposureUsd: 0,
    dailyRealizedLossPct: 0,
    requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
  });
  machine.transition(manual.executionId, 'VALIDATED', { actorUserId: 'usr-exec-2', reason: 'validated' });
  machine.transition(manual.executionId, 'AUTHORIZED', { actorUserId: 'usr-exec-2', reason: 'authorized' });
  machine.transition(manual.executionId, 'SUBMITTED', { actorUserId: 'usr-exec-2', reason: 'submitted' });
  assert.throws(() =>
    machine.transition(manual.executionId, 'FILLED', {
      actorUserId: 'usr-exec-2',
      reason: 'Premature HTTP ACK fill attempt',
      fillConfirmation: { verifiedByExchangePoll: true, executedQty: 0.26, avgFillPrice: 3000 },
    })
  );

  // Move to ACKNOWLEDGED -> still cannot FILLED without verifiedByExchangePoll === true
  machine.transition(manual.executionId, 'ACKNOWLEDGED', {
    actorUserId: 'usr-exec-2',
    exchangeOrderId: 'BYB-999',
    reason: 'ack',
  });
  assert.throws(() =>
    machine.transition(manual.executionId, 'FILLED', {
      actorUserId: 'usr-exec-2',
      reason: 'Unverified fill attempt',
      fillConfirmation: { verifiedByExchangePoll: false, executedQty: 0.26, avgFillPrice: 3000 },
    })
  );

  // Partial fill -> verified final fill succeeds cleanly
  machine.transition(manual.executionId, 'PARTIALLY_FILLED', {
    actorUserId: 'usr-exec-2',
    reason: 'Poll 50% fill',
    fillConfirmation: { verifiedByExchangePoll: true, executedQty: 0.13, avgFillPrice: 3000 },
  });
  const filled = machine.transition(manual.executionId, 'FILLED', {
    actorUserId: 'usr-exec-2',
    reason: 'Poll 100% fill',
    fillConfirmation: { verifiedByExchangePoll: true, executedQty: 0.26, avgFillPrice: 2999.5 },
  });
  assert.equal(filled.state, 'FILLED');
  assert.equal(filled.executedQty, 0.26);

  // Fail-closed Live gate rejects non-armed LIVE_EXECUTION_LOCKED
  const liveAttempt = executeGuardedLifecycleSubmission(
    {
      userId: 'usr-exec-1',
      actorRole: 'TRADER',
      idempotencyKey: 'idemp-live-blocked',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59400,
      takeProfit: 62400,
      marginUsd: 500,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      dataQualityStatus: 'LIVE',
      isIntegrityVerified: true,
      requestedStage: 'LIVE_EXECUTION_LOCKED',
    },
    baseKillSwitch,
    machine
  );
  assert.equal(liveAttempt.record.state, 'REJECTED');
});

test('Pending paper limit order maintains equity invariance on cancel and tightens liquidationPrice honestly when maker fee consumes margin', () => {
  const created = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'LIMIT',
      leverage: 10,
      quantity: 0.1,
      liveMarketPrice: 62000,
      limitPrice: 60000, // notional 6000, exact margin 600
      stopLoss: 57000,
      takeProfit2: 65000,
    },
    10000
  );
  assert.ok(created.order);
  assert.equal(created.order.status, 'PENDING');
  assert.equal(created.marginReservedUsd, 600);
  assert.equal(created.feePaidUsd, 0);

  const acctAfterPlace = {
    balanceUsd: Number((10000 - created.marginReservedUsd).toFixed(2)),
    initialBalanceUsd: 10000,
    orders: [created.order],
  };
  assert.equal(computePaperAccountSummary(acctAfterPlace).totalEquityUsd, 10000);

  // Cancel pending order refunds marginUsedUsd cleanly
  const cancelled = closeOrCancelPaperOrderPure(acctAfterPlace, created.order.orderId);
  assert.equal(cancelled.order?.status, 'CANCELLED');
  assert.equal(cancelled.account.balanceUsd, 10000);
  assert.equal(computePaperAccountSummary(cancelled.account).totalEquityUsd, 10000);

  // Full-margin fill (balanceUsd = 0) absorbs maker fee into isolated margin AND tightens liquidationPrice closer to entry
  const zeroBalAcct = {
    balanceUsd: 0,
    initialBalanceUsd: 600,
    orders: [created.order],
  };
  const filledEval = evaluatePaperAccountWithPrices(zeroBalAcct, { BTCUSDT: 60000 });
  const filledOrder = filledEval.account.orders[0];
  assert.equal(filledOrder.status, 'OPEN');
  assert.equal(filledEval.account.balanceUsd, 0);
  assert.equal(filledOrder.marginUsedUsd, 598.8);
  assert.equal(filledOrder.feesPaidUsd, 1.2);
  assert.ok(
    filledOrder.liquidationPrice > created.order.liquidationPrice,
    `Expected tightened LONG liquidation price (${filledOrder.liquidationPrice} > ${created.order.liquidationPrice}) reflecting post-fee isolated margin`
  );
});

test('ExchangeRestResilienceManager enforces Retry-After cooldown, circuit open threshold, and half-open recovery', () => {
  assert.equal(parseRetryAfterMs('10'), 10_000);
  assert.equal(parseRetryAfterMs('999'), 120_000);

  const mgr = new ExchangeRestResilienceManager(3, 5_000);
  const host = 'api.bybit.com';
  const t0 = 1_000_000;

  assert.equal(mgr.canAttempt(host, t0).allowed, true);
  mgr.recordFailure(host, 'HTTP 429', { status: 429, retryAfterHeader: '4', now: t0 });
  assert.equal(mgr.canAttempt(host, t0 + 1000).allowed, false);
  assert.equal(mgr.canAttempt(host, t0 + 4500).allowed, true);

  // Trip circuit after 3 consecutive failures
  mgr.recordFailure(host, 'HTTP 503', { status: 503, now: t0 + 5000 });
  mgr.recordFailure(host, 'HTTP 503', { status: 503, now: t0 + 5100 });
  assert.equal(mgr.canAttempt(host, t0 + 5200).allowed, false);

  // Second concurrent half-open probe is prevented while first probe is in flight
  const probe1 = mgr.canAttempt(host, t0 + 10_200);
  const probe2 = mgr.canAttempt(host, t0 + 10_210);
  assert.equal(probe1.allowed, true);
  assert.equal(probe1.halfOpenProbe, true);
  assert.equal(probe2.allowed, false);

  mgr.recordSuccess(host);
  assert.equal(mgr.canAttempt(host, t0 + 10_300).allowed, true);
});

test('withUserExecutionLock prevents double refund when closing the same paper order concurrently', async () => {
  const storage = await import('./storage');
  storage.resetInMemoryStoreForTests();

  const reg = storage.registerTraderAccount({
    email: 'double.close@nexus.io',
    password: 'StrongPassword123!',
  });
  const uid = reg.user!.id;
  storage.resetPaperAccountRecord(10000, uid);

  const placed = storage.placePaperOrderRecord(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 2,
      quantity: 0.05,
      liveMarketPrice: 60000,
      stopLoss: 58000,
      takeProfit2: 64000,
    },
    uid
  );
  assert.ok(placed.order);
  const orderId = placed.order.orderId;

  const [r1, r2] = await Promise.all([
    storage.withUserExecutionLock(uid, async () => {
      await new Promise((r) => setTimeout(r, 15));
      return storage.closeOrCancelPaperOrderRecord(orderId, 60000, uid);
    }),
    storage.withUserExecutionLock(uid, () => storage.closeOrCancelPaperOrderRecord(orderId, 60000, uid)),
  ]);

  const successes = [r1, r2].filter((r) => !r.error);
  const failures = [r1, r2].filter((r) => Boolean(r.error));
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
});
