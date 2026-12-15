import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateExecutionPreview } from './exchangeExecutionService';
import { evaluateSystemHealthState } from './healthMonitorService';
import type { KillSwitchState } from './securityCore';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-risk-daily-'));
process.env.NEXUS_STORE_PATH = path.join(tempDir, 'nexus-risk-store.json');

after(async () => {
  const storage = await import('./storage');
  await storage.closeStorageAdapterForTests();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

test('computeUserDailyRiskSnapshot isolates UTC today realized + unrealized PnL from yesterday losses', async () => {
  const storage = await import('./storage');
  storage.resetInMemoryStoreForTests();

  const reg = storage.registerTraderAccount({
    email: 'daily.risk@nexus.io',
    password: 'StrongPassword123!',
  });
  const uid = reg.user!.id;

  const fixedNow = Date.UTC(2026, 11, 8, 12, 0, 0); // Dec 8, 2026 12:00 UTC
  const utcDayStart = Date.UTC(2026, 11, 8, 0, 0, 0);

  // Place & close yesterday's losing trade ($800 loss) + today's smaller loss ($200) + open unrealized (-$150)
  storage.resetPaperAccountRecord(10000, uid);
  const pYesterday = storage.placePaperOrderRecord(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 2,
      quantity: 0.1,
      liveMarketPrice: 60000,
      stopLoss: 58000,
      takeProfit2: 64000,
    },
    uid
  );
  assert.ok(pYesterday.order);

  // Force timestamps onto the stored order to test UTC midnight boundary deterministically
  const acct = storage.getPaperAccountState(uid);
  acct.orders[0].status = 'CLOSED_SL';
  acct.orders[0].closedAt = utcDayStart - 60_000; // 23:59 UTC yesterday
  acct.orders[0].realizedPnlUsd = -800;

  // Add closed trade today (-$200)
  acct.orders.push({
    ...acct.orders[0],
    orderId: 'PPR-TODAY-LOSS',
    status: 'CLOSED_SL',
    createdAt: utcDayStart + 3600_000,
    filledAt: utcDayStart + 3600_000,
    closedAt: utcDayStart + 7200_000,
    realizedPnlUsd: -200,
    unrealizedPnlUsd: 0,
  });

  // Add open trade today with -$150 unrealized loss and $2000 exposure
  acct.orders.push({
    ...acct.orders[0],
    orderId: 'PPR-OPEN-NOW',
    status: 'OPEN',
    createdAt: utcDayStart + 10_000_000,
    filledAt: utcDayStart + 10_000_000,
    closedAt: undefined,
    remainingQuantity: 0.04,
    markPrice: 50000,
    marginUsedUsd: 1000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: -150,
  });
  acct.balanceUsd = 8000;

  const snap = storage.computeUserDailyRiskSnapshot(uid, fixedNow);
  assert.equal(snap.utcDayIso, '2026-12-08');
  assert.equal(snap.dailyRealizedPnlUsd, -200); // yesterday's -$800 excluded!
  assert.equal(snap.openUnrealizedPnlUsd, -150);
  assert.equal(snap.dailyNetPnlUsd, -350);
  assert.ok(snap.dailyLossPct > 3.0 && snap.dailyLossPct < 5.0);
  assert.ok(snap.portfolioDrawdownPct > 10.0); // equity fell from $10,000 peak to $8,850
});

test('evaluateExecutionPreview enforces custom per-user risk settings, drawdown guard, and market quality gate', () => {
  const killSwitch: KillSwitchState = {
    enabled: false,
    reason: '',
    updatedBy: null,
    updatedAt: null,
    maxDailyLossPct: 5,
    maxPortfolioDrawdownPct: 15,
    maxTotalExposureRatio: 3,
  };

  // Custom stricter user limit: maxRiskPerTradePct = 1.0%, maxDailyLossPct = 2.0%
  const strictUserSettings = {
    maxRiskPerTradePct: 1.0,
    maxDailyLossPct: 2.0,
    maxPortfolioDrawdownPct: 10.0,
    maxTotalExposureRatio: 2.0,
    timezone: 'UTC' as const,
  };

  // Order with 1.5% SL risk exceeds user's 1.0% cap (even though global kill-switch allows >1%)
  const riskTooHigh = evaluateExecutionPreview(
    {
      userId: 'u-strict',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59000,
      takeProfit: 63000,
      marginUsd: 3000,
      leverage: 3, // notional $9000, SL risk $150 = 1.5% of $10,000
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0.2,
      portfolioDrawdownPct: 1.0,
      dataQualityStatus: 'LIVE',
      userRiskSettings: strictUserSettings,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    killSwitch
  );
  assert.equal(riskTooHigh.approved, false);
  assert.equal(riskTooHigh.checks.find((c) => c.name === 'Single-Trade Equity Risk Guard')?.passed, false);

  // Portfolio Drawdown exceeding 10% custom cap is blocked
  const drawdownBlocked = evaluateExecutionPreview(
    {
      userId: 'u-strict',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59500,
      takeProfit: 63000,
      marginUsd: 1000,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0.5,
      portfolioDrawdownPct: 11.4,
      dataQualityStatus: 'LIVE',
      userRiskSettings: strictUserSettings,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    killSwitch
  );
  assert.equal(drawdownBlocked.approved, false);
  assert.equal(drawdownBlocked.checks.find((c) => c.name === 'Portfolio Drawdown Guard')?.passed, false);

  // ERROR market feed status blocks execution
  const errorFeedBlocked = evaluateExecutionPreview(
    {
      userId: 'u-strict',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 60000,
      stopLoss: 59500,
      takeProfit: 63000,
      marginUsd: 1000,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      portfolioDrawdownPct: 0,
      dataQualityStatus: 'ERROR',
      userRiskSettings: strictUserSettings,
      requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
    },
    killSwitch
  );
  assert.equal(errorFeedBlocked.approved, false);
  assert.equal(errorFeedBlocked.checks.find((c) => c.name === 'Market Data Quality Gate')?.passed, false);
});

test('withUserExecutionLock serializes concurrent same-user paper orders without equity race conditions', async () => {
  const storage = await import('./storage');
  const orderLog: string[] = [];

  await Promise.all([
    storage.withUserExecutionLock('usr-race-1', async () => {
      orderLog.push('A-start');
      await new Promise((r) => setTimeout(r, 30));
      orderLog.push('A-end');
    }),
    storage.withUserExecutionLock('usr-race-1', async () => {
      orderLog.push('B-start');
      await new Promise((r) => setTimeout(r, 10));
      orderLog.push('B-end');
    }),
  ]);

  assert.deepEqual(orderLog, ['A-start', 'A-end', 'B-start', 'B-end']);
});

test('evaluateSystemHealthState transitions cleanly across HEALTHY, DEGRADED, OFFLINE, RECOVERING, MAINTENANCE', () => {
  const healthy = evaluateSystemHealthState({
    maintenanceMode: false,
    storage: { dbConfigured: true, dbConnected: true, dbError: null, flushMetrics: { dirty: false, consecutiveFailures: 0 } },
    sourcesHealth: [{ source: 'binance_spot', online: true }],
    streamConnected: true,
    aiCircuitOpen: false,
  });
  assert.equal(healthy.state, 'HEALTHY');
  assert.equal(healthy.ready, true);
  assert.equal(healthy.httpStatus, 200);

  const degradedDb = evaluateSystemHealthState({
    maintenanceMode: false,
    storage: { dbConfigured: true, dbConnected: false, dbError: 'Connection timeout' },
    sourcesHealth: [{ source: 'binance_spot', online: true }],
    streamConnected: true,
    aiCircuitOpen: false,
  });
  assert.equal(degradedDb.state, 'DEGRADED');
  assert.equal(degradedDb.ready, false);
  assert.equal(degradedDb.httpStatus, 503);

  const recovering = evaluateSystemHealthState({
    maintenanceMode: false,
    storage: { dbConfigured: true, dbConnected: true, dbError: null, flushMetrics: { dirty: true, consecutiveFailures: 0 } },
    sourcesHealth: [{ source: 'binance_spot', online: true }],
    streamConnected: true,
    aiCircuitOpen: false,
  });
  assert.equal(recovering.state, 'RECOVERING');
  assert.equal(recovering.ready, true);

  const offline = evaluateSystemHealthState({
    maintenanceMode: false,
    storage: { dbConfigured: true, dbConnected: false, dbError: 'Connection refused' },
    sourcesHealth: [{ source: 'binance_spot', online: false }],
    streamConnected: false,
    aiCircuitOpen: false,
  });
  assert.equal(offline.state, 'OFFLINE');
  assert.equal(offline.httpStatus, 503);

  const maintenance = evaluateSystemHealthState({
    maintenanceMode: true,
    storage: { dbConfigured: true, dbConnected: true, dbError: null },
    sourcesHealth: [{ source: 'binance_spot', online: true }],
    aiCircuitOpen: false,
  });
  assert.equal(maintenance.state, 'MAINTENANCE');
  assert.equal(maintenance.ready, false);
  assert.equal(maintenance.httpStatus, 503);
});

test('Part 9 Risk Controls reject leverage excess, max open positions, weekly drawdown, correlated exposure, consecutive losses, and NaN/malformed orders', () => {
  const killSwitch: KillSwitchState = {
    enabled: false,
    reason: '',
    updatedBy: null,
    updatedAt: null,
    maxDailyLossPct: 5,
    maxPortfolioDrawdownPct: 15,
    maxTotalExposureRatio: 3,
  };

  const baseSettings = {
    maxRiskPerTradePct: 5.0,
    maxDailyLossPct: 5.0,
    maxPortfolioDrawdownPct: 15.0,
    maxTotalExposureRatio: 3.0,
    maxWeeklyDrawdownPct: 8.0,
    maxLeverage: 10,
    maxOpenPositions: 3,
    maxCorrelatedExposureRatio: 1.5,
    maxConsecutiveLosses: 3,
    timezone: 'UTC' as const,
  };

  const baseReq = {
    userId: 'u-part9',
    exchange: 'BINANCE' as const,
    symbol: 'ETHUSDT',
    side: 'LONG' as const,
    orderType: 'MARKET' as const,
    entryPrice: 3000,
    stopLoss: 2940,
    takeProfit: 3180,
    marginUsd: 1000,
    leverage: 2,
    accountEquityUsd: 10000,
    currentOpenExposureUsd: 0,
    dailyRealizedLossPct: 0,
    portfolioDrawdownPct: 0,
    weeklyDrawdownPct: 0,
    openPositionsCount: 1,
    correlatedExposureUsd: 0,
    consecutiveLosses: 0,
    dataQualityStatus: 'LIVE' as const,
    userRiskSettings: baseSettings,
    requestedStage: 'EXCHANGE_TESTNET_DRY_RUN' as const,
  };

  assert.equal(evaluateExecutionPreview(baseReq, killSwitch).approved, true);

  // 1. Leverage cap > 10x
  const levFail = evaluateExecutionPreview({ ...baseReq, leverage: 15, marginUsd: 200 }, killSwitch);
  assert.equal(levFail.approved, false);
  assert.equal(levFail.checks.find((c) => c.name === 'Leverage Cap Guard')?.passed, false);

  // 2. Max open positions reached (3 >= 3)
  const posFail = evaluateExecutionPreview({ ...baseReq, openPositionsCount: 3 }, killSwitch);
  assert.equal(posFail.approved, false);
  assert.equal(posFail.checks.find((c) => c.name === 'Max Open Positions Guard')?.passed, false);

  // 3. Weekly drawdown limit exceeded (9.5% > 8.0%)
  const weekFail = evaluateExecutionPreview({ ...baseReq, weeklyDrawdownPct: 9.5 }, killSwitch);
  assert.equal(weekFail.approved, false);
  assert.equal(weekFail.checks.find((c) => c.name === 'Weekly Drawdown Guard')?.passed, false);

  // 4. Same-symbol correlated exposure exceeds 1.5x ($14,000 + $2,000 = $16,000 / $10,000 = 1.6x)
  const corrFail = evaluateExecutionPreview({ ...baseReq, correlatedExposureUsd: 14000 }, killSwitch);
  assert.equal(corrFail.approved, false);
  assert.equal(corrFail.checks.find((c) => c.name === 'Correlated Exposure Guard')?.passed, false);

  // 5. Consecutive loss cooldown triggered (3 >= 3)
  const streakFail = evaluateExecutionPreview({ ...baseReq, consecutiveLosses: 3 }, killSwitch);
  assert.equal(streakFail.approved, false);
  assert.equal(streakFail.checks.find((c) => c.name === 'Consecutive Loss Cooldown Guard')?.passed, false);

  // 6. Malformed NaN / negative inputs rejected cleanly without NaN receipts
  const nanFail = evaluateExecutionPreview({ ...baseReq, entryPrice: Number.NaN, marginUsd: -50 }, killSwitch);
  assert.equal(nanFail.approved, false);
  assert.equal(nanFail.checks.find((c) => c.name === 'Order Parameter Validity')?.passed, false);
  assert.equal(nanFail.simulatedOrderReceipt, null);
  assert.equal(Number.isFinite(nanFail.notionalUsd), true);
});

