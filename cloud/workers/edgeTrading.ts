/**
 * Serverless Zero-VPS Trading, Portfolio, Risk, Execution, Signals, Backtest & Alerts Handlers
 * Executes natively on Cloudflare Workers / Pages Functions against Neon HTTP / Supabase REST
 * using optimistic Compare-And-Swap workspace updates and strict security & risk fail-closed gates.
 */

import {
  ExecutionStage,
  LiveExecutionStateMachine,
  LiveOrderLifecycleRecord,
  evaluateExecutionPreview,
  executeGuardedLifecycleSubmission,
  getExecutionReadinessStatus,
} from '../../server/exchangeExecutionService';
import {
  type SupportedTestnetExchange,
  type TestnetVenueCredentials,
  cancelTestnetOrder,
  pollTestnetOrderStatus,
  submitTestnetOrder,
} from '../../server/exchangeTestnetConnector';
import type { UserRiskSettings } from '../../server/postgresAdapter';
import type { KillSwitchState, StoredUserRecord } from '../../server/securityCore';
import { runBacktest } from '../../src/engine/backtest';
import { applyLiveTickToCandles } from '../../src/engine/candlestick';
import { computeCvdAndLiquidationMap } from '../../src/engine/cvdLiquidation';
import { splitClosedAndLiveCandle } from '../../src/engine/dataIntegrity';
import { computeSignalPerformanceStats } from '../../src/engine/liveStateSync';
import {
  computePaperAccountSummary,
  createPaperOrder,
  closeOrCancelPaperOrderPure,
  evaluatePaperAccountWithPrices,
} from '../../src/engine/paperTrading';
import { analyzePortfolioRisk } from '../../src/engine/portfolio';
import { computePortfolioVarAndHedge } from '../../src/engine/portfolioHedge';
import { createPriceAlertRule } from '../../src/engine/priceAlerts';
import { analyzeLiquidityAndSMC, analyzeQuantMetrics, analyzeTechnicals } from '../../src/engine/quant';
import { evaluateSignalsWithPrices, validatePaperOrderModificationPure } from '../../src/engine/signalLifecycle';
import { buildLiveRadarSummary, scoreAndRankRadarCandidate, selectNewSignalsToPublish } from '../../src/engine/signalRadar';
import { buildDeterministicSignal } from '../../src/engine/signals';
import type {
  AlertEvent,
  BacktestConfig,
  DataQualityReport,
  MarketTicker,
  OHLCV,
  PaperAccountState,
  PortfolioPosition,
  PriceAlertRule,
  RadarSignalCandidate,
  Timeframe,
  TradingSignal,
} from '../../src/engine/types';
import {
  EdgeAuthEnv,
  authenticateEdgeRequest,
  buildAuditRecord,
  getEdgeClientIp,
  sanitizeTextEdge,
} from './edgeAuth';
import {
  EdgeWorkspaceInternal,
  consumeEdgeRateLimit,
  insertEdgeAuditLog,
  isEdgeDbConfigured,
  listEdgeUsers,
  mutateEdgeUserWorkspaceAtomic,
  readEdgeAuditLogs,
  readEdgeGlobalAlerts,
  readEdgeGlobalState,
  readEdgeKillSwitch,
  readEdgeSignals,
  readEdgeUserWorkspace,
  revokeOtherEdgeSessions,
  updateEdgeUserActiveStatus,
  upsertEdgeGlobalAlerts,
  upsertEdgeGlobalState,
  upsertEdgeSignal,
  upsertEdgeSignalsBatch,
  upsertEdgeUserRiskSettings,
} from './edgeDbClient';

export interface EdgeTradingMarketBridge {
  fetchAllTickers(): Promise<{ tickers: MarketTicker[]; quality: DataQualityReport } | null>;
  fetchKlines(symbol: string, interval: Timeframe, limit: number): Promise<{ candles: OHLCV[]; quality: DataQualityReport } | null>;
  fetchOrderBookBestBidAsk(symbol: string): Promise<{ bestBid?: number; bestAsk?: number }>;
  fetchGlobalFearGreed(): Promise<number | null>;
  sanitizeSymbol(raw: unknown): string | null;
  normalizeTimeframe(raw: unknown, fallback?: Timeframe): Timeframe;
}

export interface EdgeExecutionRecordEnvelope {
  ordersByUser?: Record<string, LiveOrderLifecycleRecord[]>;
}

const DEFAULT_RISK_SETTINGS: UserRiskSettings = {
  maxRiskPerTradePct: 2,
  maxDailyLossPct: 5,
  maxPortfolioDrawdownPct: 15,
  maxTotalExposureRatio: 3,
  maxWeeklyDrawdownPct: 12,
  maxLeverage: 25,
  maxOpenPositions: 25,
  maxCorrelatedExposureRatio: 3.0,
  maxConsecutiveLosses: 5,
  timezone: 'UTC',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizeRiskSettings(
  raw: Partial<UserRiskSettings> | undefined,
  fallback: UserRiskSettings = DEFAULT_RISK_SETTINGS
): UserRiskSettings {
  return {
    maxRiskPerTradePct:
      typeof raw?.maxRiskPerTradePct === 'number' && Number.isFinite(raw.maxRiskPerTradePct)
        ? Number(clamp(raw.maxRiskPerTradePct, 0.1, 10).toFixed(2))
        : fallback.maxRiskPerTradePct,
    maxDailyLossPct:
      typeof raw?.maxDailyLossPct === 'number' && Number.isFinite(raw.maxDailyLossPct)
        ? Number(clamp(raw.maxDailyLossPct, 0.5, 25).toFixed(2))
        : fallback.maxDailyLossPct,
    maxPortfolioDrawdownPct:
      typeof raw?.maxPortfolioDrawdownPct === 'number' && Number.isFinite(raw.maxPortfolioDrawdownPct)
        ? Number(clamp(raw.maxPortfolioDrawdownPct, 2, 60).toFixed(2))
        : fallback.maxPortfolioDrawdownPct,
    maxTotalExposureRatio:
      typeof raw?.maxTotalExposureRatio === 'number' && Number.isFinite(raw.maxTotalExposureRatio)
        ? Number(clamp(raw.maxTotalExposureRatio, 0.5, 10).toFixed(2))
        : fallback.maxTotalExposureRatio,
    maxWeeklyDrawdownPct:
      typeof raw?.maxWeeklyDrawdownPct === 'number' && Number.isFinite(raw.maxWeeklyDrawdownPct)
        ? Number(clamp(raw.maxWeeklyDrawdownPct, 1, 50).toFixed(2))
        : fallback.maxWeeklyDrawdownPct ?? 12,
    maxLeverage:
      typeof raw?.maxLeverage === 'number' && Number.isFinite(raw.maxLeverage)
        ? Math.round(clamp(raw.maxLeverage, 1, 50))
        : fallback.maxLeverage ?? 25,
    maxOpenPositions:
      typeof raw?.maxOpenPositions === 'number' && Number.isFinite(raw.maxOpenPositions)
        ? Math.round(clamp(raw.maxOpenPositions, 1, 50))
        : fallback.maxOpenPositions ?? 25,
    maxCorrelatedExposureRatio:
      typeof raw?.maxCorrelatedExposureRatio === 'number' && Number.isFinite(raw.maxCorrelatedExposureRatio)
        ? Number(clamp(raw.maxCorrelatedExposureRatio, 0.25, 10).toFixed(2))
        : fallback.maxCorrelatedExposureRatio ?? 3.0,
    maxConsecutiveLosses:
      typeof raw?.maxConsecutiveLosses === 'number' && Number.isFinite(raw.maxConsecutiveLosses)
        ? Math.round(clamp(raw.maxConsecutiveLosses, 1, 20))
        : fallback.maxConsecutiveLosses ?? 5,
    timezone: 'UTC',
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
  };
}

function asPaperAccount(raw: unknown): PaperAccountState {
  if (raw && typeof raw === 'object' && Array.isArray((raw as PaperAccountState).orders)) {
    const p = raw as PaperAccountState;
    return {
      balanceUsd: Number.isFinite(p.balanceUsd) ? p.balanceUsd : 10000,
      initialBalanceUsd: Number.isFinite(p.initialBalanceUsd) && p.initialBalanceUsd > 0 ? p.initialBalanceUsd : 10000,
      orders: p.orders,
    };
  }
  return { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] };
}

export function computeEdgeDailyRiskSnapshot(ws: EdgeWorkspaceInternal, nowMs = Date.now()) {
  const d = new Date(nowMs);
  const utcDayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const paper = asPaperAccount(ws.paperAccount);
  const orders = paper.orders;
  const openOrders = orders.filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1');
  const openExposureUsd = openOrders.reduce(
    (acc, o) => acc + o.remainingQuantity * (o.markPrice || o.entryPrice),
    0
  );
  const openMarginUsd = openOrders.reduce((acc, o) => acc + (o.marginUsedUsd || 0), 0);
  const openUnrealizedPnlUsd = openOrders.reduce(
    (acc, o) => acc + (Number.isFinite(o.unrealizedPnlUsd) ? o.unrealizedPnlUsd : 0),
    0
  );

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
        order.events.find((e) => e.label.includes('TP1'))?.time ?? order.filledAt ?? order.createdAt;
      if (partialAt >= utcDayStart) {
        dailyRealizedPnlUsd += order.realizedPnlUsd;
      }
    }
  }

  const initialBal = Math.max(100, paper.initialBalanceUsd || 10000);
  const totalEquity = Math.max(100, (paper.balanceUsd || 0) + openMarginUsd + openUnrealizedPnlUsd);

  const openExposureBySymbolUsd: Record<string, number> = {};
  for (const o of openOrders) {
    const sym = String(o.symbol || '').toUpperCase();
    if (!sym) continue;
    openExposureBySymbolUsd[sym] = Number(
      ((openExposureBySymbolUsd[sym] || 0) + o.remainingQuantity * (o.markPrice || o.entryPrice)).toFixed(2)
    );
  }
  const portfolioPositions = Array.isArray(ws.portfolio) ? (ws.portfolio as PortfolioPosition[]) : [];
  for (const pos of portfolioPositions) {
    const sym = String(pos.symbol || '').toUpperCase();
    if (!sym || !Number.isFinite(pos.quantity) || !Number.isFinite(pos.entryPrice)) continue;
    openExposureBySymbolUsd[sym] = Number(
      ((openExposureBySymbolUsd[sym] || 0) + pos.quantity * pos.entryPrice).toFixed(2)
    );
  }

  let runningEquity = initialBal;
  let peakEquity = initialBal;
  const weekStart = nowMs - 7 * 86_400_000;
  let weeklyRealizedPnlUsd = 0;
  let consecutiveLosses = 0;

  let hasClosed = false;
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (o.closedAt && Number.isFinite(o.realizedPnlUsd)) {
      hasClosed = true;
      break;
    }
  }

  if (hasClosed) {
    const chronologicalClosed = orders
      .filter((o) => o.closedAt && Number.isFinite(o.realizedPnlUsd))
      .sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
    for (const ord of chronologicalClosed) {
      runningEquity += ord.realizedPnlUsd;
      if (runningEquity > peakEquity) peakEquity = runningEquity;
      if ((ord.closedAt ?? 0) >= weekStart) {
        weeklyRealizedPnlUsd += ord.realizedPnlUsd;
      }
    }
    for (let i = chronologicalClosed.length - 1; i >= 0; i--) {
      if (chronologicalClosed[i].realizedPnlUsd < 0) {
        consecutiveLosses += 1;
      } else {
        break;
      }
    }
  }
  peakEquity = Math.max(peakEquity, totalEquity);

  const weeklyNetPnlUsd = weeklyRealizedPnlUsd + openUnrealizedPnlUsd;
  const weeklyDrawdownPct =
    weeklyNetPnlUsd < 0 ? (Math.abs(weeklyNetPnlUsd) / Math.max(100, totalEquity)) * 100 : 0;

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

interface WorkspaceWithIdempotency extends EdgeWorkspaceInternal {
  _idempotency?: Record<string, { status: number; body: unknown; at: number }>;
  _executionRecords?: LiveOrderLifecycleRecord[];
}

function getCachedIdemp(ws: EdgeWorkspaceInternal, scopeKey: string) {
  const rec = (ws as WorkspaceWithIdempotency)._idempotency?.[scopeKey];
  if (!rec) return null;
  if (Date.now() - rec.at > 15 * 60_000) return null;
  return rec;
}

function setCachedIdemp(ws: EdgeWorkspaceInternal, scopeKey: string, status: number, body: unknown): WorkspaceWithIdempotency {
  const prev = ((ws as WorkspaceWithIdempotency)._idempotency || {}) as Record<
    string,
    { status: number; body: unknown; at: number }
  >;
  const entries = Object.entries(prev)
    .filter(([, v]) => Date.now() - v.at <= 15 * 60_000)
    .slice(-24);
  entries.push([scopeKey, { status, body, at: Date.now() }]);
  return {
    ...(ws as WorkspaceWithIdempotency),
    _idempotency: Object.fromEntries(entries),
  };
}

export async function handleEdgeTradingRoutes(
  request: Request,
  path: string,
  env: EdgeAuthEnv,
  bridge: EdgeTradingMarketBridge,
  jsonRes: (data: unknown, status?: number, extra?: Record<string, string>) => Response,
  corsHeaders: Record<string, string>
): Promise<Response | null> {
  const maintenanceMode = env.NEXUS_MAINTENANCE_MODE?.trim().toLowerCase() === 'true';
  const clientIp = getEdgeClientIp(request);

  const requireEdgeAuth = async () => {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.csrfError) {
      return { errorRes: jsonRes({ error: auth.csrfError, code: 'CSRF_REJECTED' }, 403, corsHeaders) };
    }
    if (auth.dbUnavailable) {
      return {
        errorRes: jsonRes(
          { error: 'Database session verification unavailable.', code: 'PERSISTENCE_UNAVAILABLE' },
          503,
          corsHeaders
        ),
      };
    }
    if (!auth.authenticated || !auth.user) {
      return {
        errorRes: jsonRes({ error: 'Authentication required. Please sign in.' }, 401, corsHeaders),
      };
    }
    return { user: auth.user };
  };

  const requireEdgePersistence = (): Response | null => {
    if (!isEdgeDbConfigured(env)) {
      return jsonRes(
        {
          error:
            'Persistent Postgres HTTP endpoint (NEON_HTTP_SQL_ENDPOINT or SUPABASE_URL) is required for state-changing mutations on Edge.',
          code: 'PERSISTENCE_UNAVAILABLE',
        },
        503,
        corsHeaders
      );
    }
    return null;
  };

  const requireKillSwitchOff = async (): Promise<{ killSwitch: KillSwitchState; errorRes?: Response }> => {
    const killSwitch = await readEdgeKillSwitch(env, maintenanceMode);
    if (killSwitch.enabled) {
      return {
        killSwitch,
        errorRes: jsonRes(
          {
            error: `Emergency Kill Switch đang bật (${killSwitch.reason || 'HALTED'}) — mọi lệnh giao dịch bị khóa bảo vệ.`,
            code: 'KILL_SWITCH_ACTIVE',
            killSwitch,
          },
          423,
          corsHeaders
        ),
      };
    }
    return { killSwitch };
  };

  const checkMutRateLimit = async (bucket: string): Promise<Response | null> => {
    const rl = await consumeEdgeRateLimit(env, `rl:mut:${bucket}:${clientIp}`, 60, 60_000);
    if (rl.dbError) {
      return jsonRes(
        { error: 'Rate limit persistence unavailable.', code: 'PERSISTENCE_UNAVAILABLE' },
        503,
        corsHeaders
      );
    }
    if (!rl.allowed) {
      return jsonRes(
        { error: 'Too many requests; rate limit active.', code: 'RATE_LIMITED', retryAfterSec: rl.retryAfterSec },
        429,
        { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) }
      );
    }
    return null;
  };

  // ==================== EXECUTION ROUTES ====================

  if (path === '/api/execution/status' && request.method === 'GET') {
    const ks = await readEdgeKillSwitch(env, maintenanceMode);
    return jsonRes(getExecutionReadinessStatus(ks), 200, corsHeaders);
  }

  if (path === '/api/execution/lifecycle' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const [ws, ks] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      readEdgeKillSwitch(env, maintenanceMode),
    ]);
    const orders = ((ws as WorkspaceWithIdempotency | null)?._executionRecords ?? []).slice(0, 40);
    return jsonRes(
      {
        orders,
        readiness: getExecutionReadinessStatus(ks),
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/execution/preview' && request.method === 'POST') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const rlRes = await checkMutRateLimit('exec_preview');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid symbol format.' }, 400, corsHeaders);

    const exchange = body.exchange === 'BYBIT' || body.exchange === 'OKX' ? body.exchange : 'BINANCE';
    const side = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const requestedStage: ExecutionStage =
      body.requestedStage === 'EXCHANGE_TESTNET_DRY_RUN' || body.requestedStage === 'LIVE_EXECUTION_LOCKED'
        ? body.requestedStage
        : 'PAPER_SIMULATION';

    const entryPrice = Number(body.entryPrice);
    const stopLoss = Number(body.stopLoss);
    const takeProfit = Number(body.takeProfit);
    const marginUsd = Number(body.marginUsd);
    const leverage = Math.min(50, Math.max(1, Math.round(Number(body.leverage) || 1)));
    if (
      !Number.isFinite(entryPrice) || entryPrice <= 0 ||
      !Number.isFinite(stopLoss) || stopLoss <= 0 ||
      !Number.isFinite(takeProfit) || takeProfit <= 0 ||
      !Number.isFinite(marginUsd) || marginUsd <= 0
    ) {
      return jsonRes({ error: 'Invalid numeric parameters for execution preview.' }, 400, corsHeaders);
    }

    const [tickerPayload, ws, ks] = await Promise.all([
      bridge.fetchAllTickers(),
      readEdgeUserWorkspace(env, auth.user.id),
      readEdgeKillSwitch(env, maintenanceMode),
    ]);
    const quality = tickerPayload?.quality ?? {
      status: 'STALE' as const,
      isIntegrityVerified: false,
      freshnessSec: 9999,
    };
    const effectiveWs = ws ?? {
      portfolio: [],
      accountEquityUsd: 10000,
      paperAccount: { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] },
      alerts: [],
      priceAlertRules: [],
      backtestResults: [],
    };
    const dailyRisk = computeEdgeDailyRiskSnapshot(effectiveWs as EdgeWorkspaceInternal);
    const riskSettings = sanitizeRiskSettings(effectiveWs.riskSettings);

    const result = evaluateExecutionPreview(
      {
        userId: auth.user.id,
        exchange,
        symbol,
        side,
        orderType,
        entryPrice,
        stopLoss,
        takeProfit,
        marginUsd,
        leverage,
        accountEquityUsd: dailyRisk.accountEquityUsd,
        currentOpenExposureUsd: dailyRisk.openExposureUsd,
        dailyRealizedLossPct: dailyRisk.dailyLossPct,
        portfolioDrawdownPct: dailyRisk.portfolioDrawdownPct,
        weeklyDrawdownPct: dailyRisk.weeklyDrawdownPct,
        openPositionsCount: dailyRisk.openPositionsCount,
        correlatedExposureUsd: dailyRisk.openExposureBySymbolUsd[symbol] ?? 0,
        consecutiveLosses: dailyRisk.consecutiveLosses,
        userRiskSettings: riskSettings,
        dataQualityStatus: quality.status,
        isIntegrityVerified: quality.isIntegrityVerified,
        freshnessSec: quality.freshnessSec,
        requestedStage,
      },
      ks
    );

    if (isEdgeDbConfigured(env)) {
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: `EXECUTION_PREVIEW_${requestedStage}`,
          resourceType: 'EXECUTION',
          resourceId: result.payloadDigest,
          outcome: result.approved ? 'ALLOWED' : 'DENIED',
          ipAddress: clientIp,
          details: `${exchange} ${symbol} ${side} ${leverage}x (${result.approved ? 'APPROVED' : result.rejectionReason})`,
        })
      );
    }

    return jsonRes(result, 200, corsHeaders);
  }

  if (path === '/api/execution/submit' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;
    const rlRes = await checkMutRateLimit('exec_submit');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid symbol format.' }, 400, corsHeaders);

    const exchange = body.exchange === 'BYBIT' || body.exchange === 'OKX' ? body.exchange : 'BINANCE';
    const side = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const requestedStage: ExecutionStage =
      body.requestedStage === 'EXCHANGE_TESTNET_DRY_RUN' || body.requestedStage === 'LIVE_EXECUTION_LOCKED'
        ? body.requestedStage
        : 'PAPER_SIMULATION';

    const entryPrice = Number(body.entryPrice);
    const stopLoss = Number(body.stopLoss);
    const takeProfit = Number(body.takeProfit);
    const marginUsd = Number(body.marginUsd);
    const leverage = Math.min(50, Math.max(1, Math.round(Number(body.leverage) || 1)));
    if (
      !Number.isFinite(entryPrice) || entryPrice <= 0 ||
      !Number.isFinite(stopLoss) || stopLoss <= 0 ||
      !Number.isFinite(takeProfit) || takeProfit <= 0 ||
      !Number.isFinite(marginUsd) || marginUsd <= 0
    ) {
      return jsonRes({ error: 'Invalid numeric order parameters.' }, 400, corsHeaders);
    }

    const idempKey =
      (request.headers.get('Idempotency-Key') || '').trim() ||
      (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
      `exec-${crypto.randomUUID()}`;

    const tickerPayload = await bridge.fetchAllTickers();
    const marketQuality = tickerPayload?.quality ?? {
      status: 'ERROR' as const,
      isIntegrityVerified: false,
      freshnessSec: 9999,
    };

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const w = ws as WorkspaceWithIdempotency;
      const existing = (w._executionRecords || []).find((r) => r.idempotencyKey === idempKey);
      const dailyRisk = computeEdgeDailyRiskSnapshot(ws);
      const riskSettings = sanitizeRiskSettings(ws.riskSettings);

      if (existing) {
        const preview = evaluateExecutionPreview(
          {
            userId: auth.user.id,
            exchange,
            symbol,
            side,
            orderType,
            entryPrice,
            stopLoss,
            takeProfit,
            marginUsd,
            leverage,
            accountEquityUsd: dailyRisk.accountEquityUsd,
            currentOpenExposureUsd: dailyRisk.openExposureUsd,
            dailyRealizedLossPct: dailyRisk.dailyLossPct,
            portfolioDrawdownPct: dailyRisk.portfolioDrawdownPct,
            weeklyDrawdownPct: dailyRisk.weeklyDrawdownPct,
            openPositionsCount: dailyRisk.openPositionsCount,
            correlatedExposureUsd: dailyRisk.openExposureBySymbolUsd[symbol] ?? 0,
            consecutiveLosses: dailyRisk.consecutiveLosses,
            userRiskSettings: riskSettings,
            dataQualityStatus: marketQuality.status,
            isIntegrityVerified: marketQuality.isIntegrityVerified,
            freshnessSec: marketQuality.freshnessSec,
            requestedStage,
          },
          ksGate.killSwitch
        );
        return { nextWorkspace: ws, result: { record: existing, preview }, skipSave: true };
      }

      const { record, preview } = executeGuardedLifecycleSubmission(
        {
          userId: auth.user.id,
          actorRole: auth.user.role,
          idempotencyKey: idempKey,
          exchange,
          symbol,
          side,
          orderType,
          entryPrice,
          stopLoss,
          takeProfit,
          marginUsd,
          leverage,
          accountEquityUsd: dailyRisk.accountEquityUsd,
          currentOpenExposureUsd: dailyRisk.openExposureUsd,
          dailyRealizedLossPct: dailyRisk.dailyLossPct,
          portfolioDrawdownPct: dailyRisk.portfolioDrawdownPct,
          weeklyDrawdownPct: dailyRisk.weeklyDrawdownPct,
          openPositionsCount: dailyRisk.openPositionsCount,
          correlatedExposureUsd: dailyRisk.openExposureBySymbolUsd[symbol] ?? 0,
          consecutiveLosses: dailyRisk.consecutiveLosses,
          userRiskSettings: riskSettings,
          dataQualityStatus: marketQuality.status,
          isIntegrityVerified: marketQuality.isIntegrityVerified,
          freshnessSec: marketQuality.freshnessSec,
          requestedStage,
          confirmLiveToken: typeof body.confirmLiveToken === 'string' ? body.confirmLiveToken : undefined,
          explicitLiveConfirm: body.explicitLiveConfirm === true,
        },
        ksGate.killSwitch
      );

      const nextRecords = [record, ...(w._executionRecords || [])].slice(0, 50);
      return {
        nextWorkspace: { ...w, _executionRecords: nextRecords },
        result: { record, preview },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Execution record save failed.' }, 503, corsHeaders);
    }

    const { record, preview } = mutated.result;
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: `EXECUTION_LIFECYCLE_${requestedStage}`,
        resourceType: 'EXECUTION_ORDER',
        resourceId: record.executionId,
        outcome: record.state === 'ACKNOWLEDGED' ? 'ALLOWED' : 'DENIED',
        ipAddress: clientIp,
        details: `state=${record.state}${record.failureReason ? ` · ${record.failureReason}` : ''}`,
      })
    );

    const isNotImplemented =
      record.state === 'REJECTED' &&
      Boolean(record.failureReason?.includes('LIVE EXECUTION NOT IMPLEMENTED'));
    const httpStatus = isNotImplemented
      ? 501
      : record.state === 'REJECTED'
      ? 403
      : record.state === 'FAILED'
      ? 423
      : 200;
    return jsonRes({ record, preview }, httpStatus, corsHeaders);
  }

  if (path === '/api/execution/testnet/order' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;
    const rlRes = await checkMutRateLimit('testnet_submit');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid symbol format.' }, 400, corsHeaders);

    const exchange: SupportedTestnetExchange =
      body.exchange === 'BYBIT' || body.exchange === 'OKX' ? body.exchange : 'BINANCE';
    const side = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const entryPrice = Number(body.entryPrice);
    const stopLoss = Number(body.stopLoss);
    const takeProfit = Number(body.takeProfit);
    const marginUsd = Number(body.marginUsd);
    const leverage = Math.min(50, Math.max(1, Math.round(Number(body.leverage) || 1)));
    if (
      !Number.isFinite(entryPrice) || entryPrice <= 0 ||
      !Number.isFinite(stopLoss) || stopLoss <= 0 ||
      !Number.isFinite(takeProfit) || takeProfit <= 0 ||
      !Number.isFinite(marginUsd) || marginUsd <= 0
    ) {
      return jsonRes({ error: 'Invalid numeric order parameters for Testnet order.' }, 400, corsHeaders);
    }

    const idempKey =
      (request.headers.get('Idempotency-Key') || '').trim() ||
      (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
      `tn-${crypto.randomUUID()}`;

    const envRecord = env as unknown as Record<string, string | undefined>;
    const pickCreds = (ex: SupportedTestnetExchange): TestnetVenueCredentials | null => {
      if (ex === 'BINANCE') {
        const apiKey = String(envRecord.BINANCE_TESTNET_API_KEY || '').trim();
        const apiSecret = String(envRecord.BINANCE_TESTNET_API_SECRET || '').trim();
        return apiKey && apiSecret ? { exchange: 'BINANCE', apiKey, apiSecret } : null;
      }
      if (ex === 'BYBIT') {
        const apiKey = String(envRecord.BYBIT_TESTNET_API_KEY || '').trim();
        const apiSecret = String(envRecord.BYBIT_TESTNET_API_SECRET || '').trim();
        return apiKey && apiSecret ? { exchange: 'BYBIT', apiKey, apiSecret } : null;
      }
      const apiKey = String(envRecord.OKX_DEMO_API_KEY || '').trim();
      const apiSecret = String(envRecord.OKX_DEMO_API_SECRET || '').trim();
      const passphrase = String(envRecord.OKX_DEMO_PASSPHRASE || '').trim();
      return apiKey && apiSecret && passphrase ? { exchange: 'OKX', apiKey, apiSecret, passphrase } : null;
    };

    const [tickerPayload, ws] = await Promise.all([
      bridge.fetchAllTickers(),
      readEdgeUserWorkspace(env, auth.user.id),
    ]);
    const effectiveWs = (ws ?? {
      portfolio: [],
      accountEquityUsd: 10000,
      paperAccount: { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] },
      alerts: [],
      priceAlertRules: [],
      backtestResults: [],
    }) as EdgeWorkspaceInternal;
    const dailyRisk = computeEdgeDailyRiskSnapshot(effectiveWs);
    const quality = tickerPayload?.quality ?? {
      status: 'ERROR' as const,
      isIntegrityVerified: false,
      freshnessSec: 9999,
    };

    const machine = new LiveExecutionStateMachine(100);
    const result = await submitTestnetOrder(
      {
        userId: auth.user.id,
        actorRole: auth.user.role,
        exchange,
        symbol,
        side,
        orderType,
        entryPrice,
        stopLoss,
        takeProfit,
        marginUsd,
        leverage,
        accountEquityUsd: dailyRisk.accountEquityUsd,
        currentOpenExposureUsd: dailyRisk.openExposureUsd,
        dailyRealizedLossPct: dailyRisk.dailyLossPct,
        portfolioDrawdownPct: dailyRisk.portfolioDrawdownPct,
        weeklyDrawdownPct: dailyRisk.weeklyDrawdownPct,
        openPositionsCount: dailyRisk.openPositionsCount,
        correlatedExposureUsd: dailyRisk.openExposureBySymbolUsd[symbol] ?? 0,
        consecutiveLosses: dailyRisk.consecutiveLosses,
        dataQualityStatus: quality.status,
        isIntegrityVerified: quality.isIntegrityVerified,
        freshnessSec: quality.freshnessSec,
        idempotencyKey: idempKey,
      },
      ksGate.killSwitch,
      { machine, credentialsOverride: pickCreds(exchange) }
    );

    if (result.record) {
      await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (curr) => {
        const w = curr as WorkspaceWithIdempotency;
        const prevRecords = (w._executionRecords || []).filter(
          (r) => r.executionId !== result.record!.executionId
        );
        return {
          nextWorkspace: {
            ...w,
            _executionRecords: [result.record!, ...prevRecords].slice(0, 60),
          },
          result: undefined,
        };
      });
    }

    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: `EDGE_TESTNET_ORDER_SUBMIT_${exchange}`,
        resourceType: 'TESTNET_ORDER',
        resourceId: result.exchangeOrderId || result.clientOrderId,
        outcome: result.ok ? 'ALLOWED' : 'DENIED',
        ipAddress: clientIp,
        details: `venueStatus=${result.venueStatus} status=${result.status} msg=${result.message}`,
      })
    );

    return jsonRes(result, result.httpStatus, corsHeaders);
  }

  if (path.startsWith('/api/execution/testnet/order/') && (request.method === 'GET' || request.method === 'POST')) {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const isCancel = path.endsWith('/cancel') && request.method === 'POST';
    const executionId = decodeURIComponent(
      path.replace('/api/execution/testnet/order/', '').replace(/\/cancel$/, '').trim()
    );
    if (!executionId) {
      return jsonRes({ error: 'Missing executionId.' }, 400, corsHeaders);
    }

    const ws = (await readEdgeUserWorkspace(env, auth.user.id)) as WorkspaceWithIdempotency | null;
    const rec = (ws?._executionRecords || []).find((r) => r.executionId === executionId);
    if (!rec || (rec.userId !== auth.user.id && auth.user.role !== 'ADMIN')) {
      return jsonRes({ error: 'Testnet execution record not found.' }, 404, corsHeaders);
    }

    const envRecord = env as unknown as Record<string, string | undefined>;
    const creds: TestnetVenueCredentials | null =
      rec.exchange === 'BINANCE'
        ? envRecord.BINANCE_TESTNET_API_KEY && envRecord.BINANCE_TESTNET_API_SECRET
          ? {
              exchange: 'BINANCE',
              apiKey: envRecord.BINANCE_TESTNET_API_KEY.trim(),
              apiSecret: envRecord.BINANCE_TESTNET_API_SECRET.trim(),
            }
          : null
        : rec.exchange === 'BYBIT'
          ? envRecord.BYBIT_TESTNET_API_KEY && envRecord.BYBIT_TESTNET_API_SECRET
            ? {
                exchange: 'BYBIT',
                apiKey: envRecord.BYBIT_TESTNET_API_KEY.trim(),
                apiSecret: envRecord.BYBIT_TESTNET_API_SECRET.trim(),
              }
            : null
          : envRecord.OKX_DEMO_API_KEY && envRecord.OKX_DEMO_API_SECRET && envRecord.OKX_DEMO_PASSPHRASE
            ? {
                exchange: 'OKX',
                apiKey: envRecord.OKX_DEMO_API_KEY.trim(),
                apiSecret: envRecord.OKX_DEMO_API_SECRET.trim(),
                passphrase: envRecord.OKX_DEMO_PASSPHRASE.trim(),
              }
            : null;

    if (!creds) {
      return jsonRes(
        {
          ok: false,
          venueStatus: 'IMPLEMENTED_NOT_LIVE_VERIFIED',
          exchange: rec.exchange,
          environment: 'TESTNET_DEMO',
          exchangeOrderId: rec.exchangeOrderId,
          clientOrderId: rec.idempotencyKey,
          symbol: rec.symbol,
          status: 'UNCONFIGURED',
          httpStatus: 424,
          message: `${rec.exchange} Testnet credentials missing on Edge Worker.`,
        },
        424,
        corsHeaders
      );
    }

    const machine = new LiveExecutionStateMachine(20);
    // Hydrate record onto Edge ephemeral machine for poll/cancel reconciliation
    (machine as unknown as { records: Map<string, LiveOrderLifecycleRecord> }).records.set(
      rec.executionId,
      JSON.parse(JSON.stringify(rec)) as LiveOrderLifecycleRecord
    );

    const actionRes = isCancel
      ? await cancelTestnetOrder(executionId, auth.user.id, { machine, credentialsOverride: creds })
      : await pollTestnetOrderStatus(executionId, auth.user.id, { machine, credentialsOverride: creds });
    if (actionRes.record) {
      await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (curr) => {
        const w = curr as WorkspaceWithIdempotency;
        const nextList = [
          actionRes.record!,
          ...(w._executionRecords || []).filter((r) => r.executionId !== actionRes.record!.executionId),
        ].slice(0, 60);
        return {
          nextWorkspace: { ...w, _executionRecords: nextList },
          result: undefined,
        };
      });
    }
    return jsonRes(actionRes, actionRes.httpStatus, corsHeaders);
  }

  // ==================== RISK & SECURITY ROUTES ====================

  if (path === '/api/risk/settings' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const [ws, ks] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      readEdgeKillSwitch(env, maintenanceMode),
    ]);
    const effectiveWs = ws ?? {
      portfolio: [],
      accountEquityUsd: 10000,
      paperAccount: { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] },
      alerts: [],
      priceAlertRules: [],
      backtestResults: [],
    };
    return jsonRes(
      {
        settings: sanitizeRiskSettings(effectiveWs.riskSettings),
        dailyRiskSnapshot: computeEdgeDailyRiskSnapshot(effectiveWs as EdgeWorkspaceInternal),
        globalKillSwitch: ks,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/risk/settings' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const rlRes = await checkMutRateLimit('risk_settings');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const current = sanitizeRiskSettings(ws.riskSettings);
      const nextSettings = sanitizeRiskSettings(
        {
          ...current,
          maxRiskPerTradePct: body.maxRiskPerTradePct !== undefined ? Number(body.maxRiskPerTradePct) : undefined,
          maxDailyLossPct: body.maxDailyLossPct !== undefined ? Number(body.maxDailyLossPct) : undefined,
          maxPortfolioDrawdownPct:
            body.maxPortfolioDrawdownPct !== undefined ? Number(body.maxPortfolioDrawdownPct) : undefined,
          maxTotalExposureRatio:
            body.maxTotalExposureRatio !== undefined ? Number(body.maxTotalExposureRatio) : undefined,
          maxWeeklyDrawdownPct:
            body.maxWeeklyDrawdownPct !== undefined ? Number(body.maxWeeklyDrawdownPct) : undefined,
          maxLeverage: body.maxLeverage !== undefined ? Number(body.maxLeverage) : undefined,
          maxOpenPositions: body.maxOpenPositions !== undefined ? Number(body.maxOpenPositions) : undefined,
          maxCorrelatedExposureRatio:
            body.maxCorrelatedExposureRatio !== undefined ? Number(body.maxCorrelatedExposureRatio) : undefined,
          maxConsecutiveLosses:
            body.maxConsecutiveLosses !== undefined ? Number(body.maxConsecutiveLosses) : undefined,
          updatedAt: new Date().toISOString(),
        },
        current
      );
      const nextWs = { ...ws, riskSettings: nextSettings };
      return {
        nextWorkspace: nextWs,
        result: {
          settings: nextSettings,
          dailyRiskSnapshot: computeEdgeDailyRiskSnapshot(nextWs),
        },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Risk settings update failed.' }, 503, corsHeaders);
    }

    await upsertEdgeUserRiskSettings(env, auth.user.id, mutated.result.settings);
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'USER_RISK_SETTINGS_UPDATE',
        resourceType: 'RISK_CONTROL',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `maxRisk=${mutated.result.settings.maxRiskPerTradePct}%, maxDailyLoss=${mutated.result.settings.maxDailyLossPct}%`,
      })
    );

    return jsonRes(mutated.result, 200, corsHeaders);
  }

  if (path === '/api/risk/kill-switch' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    if (auth.user.role !== 'ADMIN') {
      return jsonRes({ error: 'Forbidden: ADMIN role required to toggle global kill switch.' }, 403, corsHeaders);
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const prev = await readEdgeKillSwitch(env, false);
    const next: KillSwitchState = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
      reason:
        typeof body.reason === 'string'
          ? sanitizeTextEdge(body.reason, 200)
          : prev.reason,
      updatedBy: auth.user.email,
      updatedAt: new Date().toISOString(),
      maxDailyLossPct:
        body.maxDailyLossPct !== undefined && Number.isFinite(Number(body.maxDailyLossPct))
          ? clamp(Number(body.maxDailyLossPct), 0.5, 25)
          : prev.maxDailyLossPct,
      maxPortfolioDrawdownPct:
        body.maxPortfolioDrawdownPct !== undefined && Number.isFinite(Number(body.maxPortfolioDrawdownPct))
          ? clamp(Number(body.maxPortfolioDrawdownPct), 2, 60)
          : prev.maxPortfolioDrawdownPct,
      maxTotalExposureRatio:
        body.maxTotalExposureRatio !== undefined && Number.isFinite(Number(body.maxTotalExposureRatio))
          ? clamp(Number(body.maxTotalExposureRatio), 0.5, 10)
          : prev.maxTotalExposureRatio,
    };

    const saved = await upsertEdgeGlobalState(env, 'kill_switch', next);
    if (!saved.ok) {
      return jsonRes({ error: saved.error || 'Could not update kill switch.' }, 503, corsHeaders);
    }

    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: 'ADMIN',
        action: next.enabled ? 'KILL_SWITCH_ENGAGED' : 'KILL_SWITCH_RELEASED',
        resourceType: 'RISK_CONTROL',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: next.reason || 'Updated via Edge API',
      })
    );

    const effective = await readEdgeKillSwitch(env, maintenanceMode);
    return jsonRes(
      { killSwitch: effective, execution: getExecutionReadinessStatus(effective) },
      200,
      corsHeaders
    );
  }

  if (path === '/api/security/audit-logs' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get('limit') || 50);
    const logs = await readEdgeAuditLogs(
      env,
      auth.user.role === 'ADMIN' ? null : auth.user.id,
      limit
    );
    return jsonRes(
      {
        logs,
        scope: auth.user.role === 'ADMIN' ? 'ALL_USERS' : 'SELF_ONLY',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/security/users' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    if (auth.user.role !== 'ADMIN') {
      return jsonRes({ error: 'Forbidden: ADMIN role required.' }, 403, corsHeaders);
    }
    const res = await listEdgeUsers(env, 100);
    if (!res.ok) {
      return jsonRes({ error: res.error || 'Could not list users.' }, 503, corsHeaders);
    }
    const sanitized = res.users.map((u: StoredUserRecord) => ({
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt,
    }));
    return jsonRes({ users: sanitized }, 200, corsHeaders);
  }

  if (path.startsWith('/api/security/users/') && path.endsWith('/status') && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    if (auth.user.role !== 'ADMIN') {
      return jsonRes({ error: 'Forbidden: ADMIN role required.' }, 403, corsHeaders);
    }
    const targetUserId = decodeURIComponent(path.slice('/api/security/users/'.length, -'/status'.length)).trim();
    if (!targetUserId) {
      return jsonRes({ error: 'Invalid user id.' }, 400, corsHeaders);
    }
    if (targetUserId === auth.user.id) {
      return jsonRes({ error: 'Cannot change active status of your own administrator account.' }, 400, corsHeaders);
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON body.' }, 400, corsHeaders);
    }

    const isActive = Boolean(body.isActive);
    const upd = await updateEdgeUserActiveStatus(env, targetUserId, isActive);
    if (!upd.ok || !upd.user) {
      return jsonRes({ error: upd.error || 'User update failed.' }, upd.error === 'User not found.' ? 404 : 503, corsHeaders);
    }
    if (!isActive) {
      await revokeOtherEdgeSessions(env, targetUserId);
    }
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: 'ADMIN',
        action: 'ADMIN_USER_STATUS_UPDATE',
        resourceType: 'USER',
        resourceId: targetUserId,
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `Set ${upd.user.email} isActive=${String(isActive)}`,
      })
    );

    const list = await listEdgeUsers(env, 100);
    return jsonRes(
      {
        user: {
          id: upd.user.id,
          email: upd.user.email,
          displayName: upd.user.displayName,
          role: upd.user.role,
          isActive: upd.user.isActive,
          createdAt: upd.user.createdAt,
        },
        users: list.users.map((u) => ({
          id: u.id,
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          isActive: u.isActive,
          createdAt: u.createdAt,
        })),
      },
      200,
      corsHeaders
    );
  }

  // ==================== PORTFOLIO ROUTES ====================

  if (path === '/api/portfolio' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const [ws, tickerPayload] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      bridge.fetchAllTickers(),
    ]);
    const positions = (Array.isArray(ws?.portfolio) ? ws.portfolio : []) as PortfolioPosition[];
    const accountEquityUsd =
      typeof ws?.accountEquityUsd === 'number' && Number.isFinite(ws.accountEquityUsd)
        ? ws.accountEquityUsd
        : 10000;
    const priceMap: Record<string, number> = {};
    for (const tk of tickerPayload?.tickers ?? []) priceMap[tk.symbol] = tk.price;
    const riskSummary = analyzePortfolioRisk(positions, priceMap, accountEquityUsd);
    return jsonRes({ positions, accountEquityUsd, priceMap, riskSummary }, 200, corsHeaders);
  }

  if (path === '/api/portfolio/risk-hedge' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const url = new URL(request.url);
    const rawRatio = url.searchParams.get('hedgeRatioPct');
    const hedgeRatioPct = rawRatio !== null && Number.isFinite(Number(rawRatio)) ? Number(rawRatio) : undefined;
    const includePaperOrders =
      url.searchParams.get('includePaper') !== '0' && url.searchParams.get('includePaper') !== 'false';

    const [ws, tickerPayload] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      bridge.fetchAllTickers(),
    ]);
    const positions = (Array.isArray(ws?.portfolio) ? ws.portfolio : []) as PortfolioPosition[];
    const accountEquityUsd =
      typeof ws?.accountEquityUsd === 'number' && Number.isFinite(ws.accountEquityUsd)
        ? ws.accountEquityUsd
        : 10000;
    const paperAccount = asPaperAccount(ws?.paperAccount);
    const priceMap: Record<string, number> = {};
    for (const tk of tickerPayload?.tickers ?? []) priceMap[tk.symbol] = tk.price;

    const neededSyms = Array.from(
      new Set([
        'BTCUSDT',
        ...positions.map((p) => p.symbol.toUpperCase()),
        ...paperAccount.orders
          .filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1')
          .map((o) => o.symbol.toUpperCase()),
      ])
    ).slice(0, 8);
    const klineEntries = await Promise.all(
      neededSyms.map(async (sym) => {
        const res = await bridge.fetchKlines(sym, '1h', 96);
        return [sym, res?.candles ?? []] as const;
      })
    );
    const candlesBySymbol = Object.fromEntries(klineEntries);

    const analysis = computePortfolioVarAndHedge({
      positions,
      paperOrders: paperAccount.orders,
      priceMap,
      accountEquityUsd,
      candlesBySymbol,
      overrideHedgeRatioPct: hedgeRatioPct,
      includePaperOrders,
    });
    return jsonRes(analysis, 200, corsHeaders);
  }

  if (path === '/api/portfolio' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;
    const rlRes = await checkMutRateLimit('portfolio');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    if (body.onlyEquity) {
      const eq = Number(body.accountEquityUsd);
      if (!Number.isFinite(eq) || eq <= 0 || eq > 1_000_000_000) {
        return jsonRes({ error: 'Vốn tài khoản (accountEquityUsd) phải lớn hơn 0.' }, 400, corsHeaders);
      }
      const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => ({
        nextWorkspace: { ...ws, accountEquityUsd: eq },
        result: { positions: ws.portfolio as PortfolioPosition[], accountEquityUsd: eq },
      }));
      if (!mutated.ok || !mutated.result) {
        return jsonRes({ error: mutated.error || 'Could not update equity.' }, 503, corsHeaders);
      }
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: 'PORTFOLIO_EQUITY_UPDATE',
          resourceType: 'PORTFOLIO',
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: `Equity updated to $${eq}`,
        })
      );
      return jsonRes(mutated.result, 200, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol);
    const side: 'LONG' | 'SHORT' = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const entryPrice = Number(body.entryPrice);
    const quantity = Number(body.quantity);
    const stopLoss = Number(body.stopLoss);
    const rawLeverage = body.leverage !== undefined ? Number(body.leverage) : 1;

    if (
      !symbol ||
      !Number.isFinite(entryPrice) || entryPrice <= 0 ||
      !Number.isFinite(quantity) || quantity <= 0 ||
      !Number.isFinite(stopLoss) || stopLoss <= 0
    ) {
      return jsonRes(
        { error: 'Thông tin vị thế bắt buộc không hợp lệ (Mã, Giá vào > 0, Khối lượng > 0, Stop Loss > 0).' },
        400,
        corsHeaders
      );
    }
    if (!Number.isFinite(rawLeverage) || rawLeverage < 1 || rawLeverage > 50) {
      return jsonRes({ error: 'Đòn bẩy danh mục phải nằm trong khoảng 1x – 50x.' }, 400, corsHeaders);
    }

    const takeProfit =
      body.takeProfit !== undefined
        ? Number(body.takeProfit)
        : side === 'SHORT'
        ? entryPrice * 0.95
        : entryPrice * 1.05;
    if (!Number.isFinite(takeProfit) || takeProfit <= 0) {
      return jsonRes({ error: 'Take Profit phải lớn hơn 0.' }, 400, corsHeaders);
    }
    if (side === 'LONG' && (stopLoss >= entryPrice || takeProfit <= entryPrice)) {
      return jsonRes({ error: 'Vị thế LONG yêu cầu Stop Loss < Giá vào < Take Profit.' }, 400, corsHeaders);
    }
    if (side === 'SHORT' && (stopLoss <= entryPrice || takeProfit >= entryPrice)) {
      return jsonRes({ error: 'Vị thế SHORT yêu cầu Take Profit < Giá vào < Stop Loss.' }, 400, corsHeaders);
    }

    const safeEquity =
      body.accountEquityUsd !== undefined &&
      Number.isFinite(Number(body.accountEquityUsd)) &&
      Number(body.accountEquityUsd) > 0
        ? Number(body.accountEquityUsd)
        : undefined;
    const idempKey = (request.headers.get('Idempotency-Key') || '').trim();
    const pos: PortfolioPosition = {
      id: `POS-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      symbol,
      side,
      entryPrice,
      quantity,
      leverage: Math.round(rawLeverage),
      stopLoss,
      takeProfit,
      openedAt:
        Number.isFinite(Number(body.openedAt)) && Number(body.openedAt) > 0
          ? Number(body.openedAt)
          : Date.now(),
    };

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      if (idempKey) {
        const hit = getCachedIdemp(ws, `portfolio:${idempKey}`);
        if (hit) {
          return { nextWorkspace: ws, result: { cached: true, payload: hit.body, posId: pos.id }, skipSave: true };
        }
      }
      const nextPositions = [pos, ...(Array.isArray(ws.portfolio) ? (ws.portfolio as PortfolioPosition[]) : [])].slice(0, 100);
      const nextEquity = safeEquity ?? ws.accountEquityUsd;
      const responseBody = { positions: nextPositions, accountEquityUsd: nextEquity };
      let nextWs: EdgeWorkspaceInternal = {
        ...ws,
        portfolio: nextPositions,
        accountEquityUsd: nextEquity,
      };
      if (idempKey) {
        nextWs = setCachedIdemp(nextWs, `portfolio:${idempKey}`, 200, responseBody);
      }
      return { nextWorkspace: nextWs, result: { cached: false, payload: responseBody, posId: pos.id } };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Portfolio save failed.' }, 503, corsHeaders);
    }

    if (!mutated.result.cached) {
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: 'PORTFOLIO_ADD_POSITION',
          resourceType: 'PORTFOLIO',
          resourceId: mutated.result.posId,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: `${pos.symbol} ${pos.side} qty=${pos.quantity}`,
        })
      );
    }

    return jsonRes(mutated.result.payload, 200, corsHeaders);
  }

  if (path.startsWith('/api/portfolio/') && request.method === 'DELETE') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const posId = sanitizeTextEdge(decodeURIComponent(path.replace('/api/portfolio/', '')), 80);

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const nextPositions = (Array.isArray(ws.portfolio) ? (ws.portfolio as PortfolioPosition[]) : []).filter(
        (p) => p.id !== posId
      );
      return {
        nextWorkspace: { ...ws, portfolio: nextPositions },
        result: { positions: nextPositions, accountEquityUsd: ws.accountEquityUsd },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Portfolio position delete failed.' }, 503, corsHeaders);
    }

    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'PORTFOLIO_REMOVE_POSITION',
        resourceType: 'PORTFOLIO',
        resourceId: posId,
        outcome: 'ALLOWED',
        ipAddress: clientIp,
      })
    );

    return jsonRes(mutated.result, 200, corsHeaders);
  }

  // ==================== PAPER TRADING ROUTES ====================

  if (path === '/api/paper-trading' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const [ws, tickerPayload] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      bridge.fetchAllTickers(),
    ]);

    const priceMap: Record<string, number> = {};
    for (const tk of tickerPayload?.tickers ?? []) priceMap[tk.symbol] = tk.price;
    const currentAccount = asPaperAccount(ws?.paperAccount);
    const evalRes = evaluatePaperAccountWithPrices(currentAccount, priceMap);

    if (evalRes.changed && isEdgeDbConfigured(env)) {
      await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (liveWs) => {
        const latestPaper = asPaperAccount(liveWs.paperAccount);
        const reEval = evaluatePaperAccountWithPrices(latestPaper, priceMap);
        return {
          nextWorkspace: { ...liveWs, paperAccount: reEval.account },
          result: reEval.account,
        };
      });
    }

    return jsonRes(
      {
        account: evalRes.account,
        summary: computePaperAccountSummary(evalRes.account),
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/paper-trading/order' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;
    const rlRes = await checkMutRateLimit('paper_order');
    if (rlRes) return rlRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);

    const side = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const leverage = Number(body.leverage);
    const quantity = Number(body.quantity);
    const limitPrice = body.limitPrice !== undefined ? Number(body.limitPrice) : undefined;
    const stopLoss = Number(body.stopLoss);
    const takeProfit2 = Number(body.takeProfit2);

    if (
      !Number.isFinite(quantity) || quantity <= 0 ||
      !Number.isFinite(leverage) || leverage < 1 || leverage > 50 ||
      !Number.isFinite(stopLoss) || stopLoss <= 0 ||
      !Number.isFinite(takeProfit2) || takeProfit2 <= 0 ||
      (orderType === 'LIMIT' && (!limitPrice || !Number.isFinite(limitPrice) || limitPrice <= 0))
    ) {
      return jsonRes(
        {
          error:
            'Tham số đặt lệnh không hợp lệ (Khối lượng > 0, Đòn bẩy 1–50x, Stop Loss > 0, Take Profit > 0).',
        },
        400,
        corsHeaders
      );
    }

    const tickerPayload = await bridge.fetchAllTickers();
    const ticker = tickerPayload?.tickers.find((t) => t.symbol === symbol);
    const liveMarketPrice = ticker?.price || 0;
    const tickerQuality = tickerPayload?.quality ?? {
      status: 'ERROR' as const,
      isIntegrityVerified: false,
      freshnessSec: 9999,
    };

    if (!liveMarketPrice || liveMarketPrice <= 0) {
      return jsonRes(
        { error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.`, code: 'MARKET_DATA_UNAVAILABLE' },
        422,
        corsHeaders
      );
    }

    if (
      tickerQuality.status === 'ERROR' ||
      tickerQuality.status === 'STALE' ||
      tickerQuality.isIntegrityVerified === false
    ) {
      return jsonRes(
        {
          error: `Market data feed for ${symbol} is ${tickerQuality.status} — refusing paper trade until verified live feed recovers.`,
          code: 'MARKET_DATA_STALE_OR_ERROR',
          dataQuality: tickerQuality,
        },
        422,
        corsHeaders
      );
    }

    const ob = await bridge.fetchOrderBookBestBidAsk(symbol);
    const refEntry = orderType === 'LIMIT' && limitPrice ? limitPrice : liveMarketPrice;
    const idempKey = (request.headers.get('Idempotency-Key') || '').trim();

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      if (idempKey) {
        const hit = getCachedIdemp(ws, `paper:${idempKey}`);
        if (hit) {
          return {
            nextWorkspace: ws,
            result: { status: hit.status, body: hit.body, cached: true, orderId: '' },
            skipSave: true,
          };
        }
      }

      const paperAccount = asPaperAccount(ws.paperAccount);
      const dailyRisk = computeEdgeDailyRiskSnapshot(ws);
      const riskSettings = sanitizeRiskSettings(ws.riskSettings);
      const marginUsd = (quantity * refEntry) / Math.max(1, Math.round(leverage));

      const gate = evaluateExecutionPreview(
        {
          userId: auth.user.id,
          exchange: 'BINANCE',
          symbol,
          side,
          orderType,
          entryPrice: refEntry,
          stopLoss,
          takeProfit: takeProfit2,
          marginUsd,
          leverage: Math.round(leverage),
          accountEquityUsd: dailyRisk.accountEquityUsd,
          currentOpenExposureUsd: dailyRisk.openExposureUsd,
          dailyRealizedLossPct: dailyRisk.dailyLossPct,
          portfolioDrawdownPct: dailyRisk.portfolioDrawdownPct,
          weeklyDrawdownPct: dailyRisk.weeklyDrawdownPct,
          openPositionsCount: dailyRisk.openPositionsCount,
          correlatedExposureUsd: dailyRisk.openExposureBySymbolUsd[symbol] ?? 0,
          consecutiveLosses: dailyRisk.consecutiveLosses,
          userRiskSettings: riskSettings,
          dataQualityStatus: tickerQuality.status,
          isIntegrityVerified: tickerQuality.isIntegrityVerified,
          freshnessSec: tickerQuality.freshnessSec,
          requestedStage: 'PAPER_SIMULATION',
        },
        ksGate.killSwitch
      );

      if (!gate.approved) {
        return {
          nextWorkspace: ws,
          result: {
            status: 400,
            body: { error: gate.rejectionReason || 'Order rejected by portfolio risk guard.' },
            cached: false,
            orderId: '',
          },
          skipSave: true,
        };
      }

      const created = createPaperOrder(
        {
          symbol,
          side,
          orderType,
          leverage: Math.round(leverage),
          quantity,
          liveMarketPrice,
          bestBid: ob.bestBid,
          bestAsk: ob.bestAsk,
          limitPrice,
          stopLoss,
          takeProfit1: body.takeProfit1 ? Number(body.takeProfit1) : undefined,
          takeProfit2,
          trailingStopPct: body.trailingStopPct ? Number(body.trailingStopPct) : undefined,
          autoBreakeven: Boolean(body.autoBreakeven),
          signalId: typeof body.signalId === 'string' ? sanitizeTextEdge(body.signalId, 80) : undefined,
        },
        paperAccount.balanceUsd
      );

      if (created.error || !created.order) {
        return {
          nextWorkspace: ws,
          result: {
            status: 400,
            body: { error: created.error || 'Không thể đặt lệnh mô phỏng.' },
            cached: false,
            orderId: '',
          },
          skipSave: true,
        };
      }

      const nextAccount: PaperAccountState = {
        ...paperAccount,
        balanceUsd: Number(
          Math.max(0, paperAccount.balanceUsd - created.marginReservedUsd - created.feePaidUsd).toFixed(2)
        ),
        orders: [created.order, ...paperAccount.orders].slice(0, 120),
      };
      const payload = {
        order: created.order,
        account: nextAccount,
        summary: computePaperAccountSummary(nextAccount),
      };

      let nextWs: EdgeWorkspaceInternal = {
        ...ws,
        paperAccount: nextAccount,
      };
      if (idempKey) {
        nextWs = setCachedIdemp(nextWs, `paper:${idempKey}`, 200, payload);
      }
      return {
        nextWorkspace: nextWs,
        result: { status: 200, body: payload, cached: false, orderId: created.order.orderId },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Paper order mutation failed.' }, 503, corsHeaders);
    }

    if (mutated.result.status === 200 && !mutated.result.cached) {
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: 'PAPER_ORDER_PLACE',
          resourceType: 'PAPER_ORDER',
          resourceId: mutated.result.orderId,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: `${symbol} ${side} ${Math.round(leverage)}x`,
        })
      );
    }

    return jsonRes(mutated.result.body, mutated.result.status, corsHeaders);
  }

  if (path.startsWith('/api/paper-trading/order/') && request.method === 'PATCH') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const orderId = sanitizeTextEdge(decodeURIComponent(path.replace('/api/paper-trading/order/', '')), 80);

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const mutated = await mutateEdgeUserWorkspaceAtomic<{
      status: number;
      body: Record<string, unknown>;
    }>(env, auth.user.id, (ws) => {
      const account = asPaperAccount(ws.paperAccount);
      const idx = account.orders.findIndex((o) => o.orderId === orderId);
      if (idx === -1) {
        return { nextWorkspace: ws, result: { status: 404, body: { error: 'Không tìm thấy lệnh mô phỏng.' } }, skipSave: true };
      }
      const cur = account.orders[idx];
      const check = validatePaperOrderModificationPure(cur, {
        stopLoss: body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
        takeProfit1: body.takeProfit1 !== undefined ? Number(body.takeProfit1) : undefined,
        takeProfit2: body.takeProfit2 !== undefined ? Number(body.takeProfit2) : undefined,
        trailingStopPct: body.trailingStopPct !== undefined ? Number(body.trailingStopPct) : undefined,
        autoBreakeven: typeof body.autoBreakeven === 'boolean' ? body.autoBreakeven : undefined,
      });
      if (!check.valid) {
        return { nextWorkspace: ws, result: { status: 400, body: { error: check.error } }, skipSave: true };
      }
      const updatedOrder = {
        ...cur,
        stopLoss: check.stopLoss!,
        takeProfit1: check.takeProfit1,
        takeProfit2: check.takeProfit2!,
        trailingStopPct: check.trailingStopPct,
        autoBreakeven: Boolean(check.autoBreakeven),
        events: [
          ...cur.events,
          { time: Date.now(), label: 'Cập nhật SL/TP bảo vệ', price: cur.markPrice || cur.entryPrice },
        ],
      };
      const nextOrders = [...account.orders];
      nextOrders[idx] = updatedOrder;
      const nextAccount = { ...account, orders: nextOrders };
      return {
        nextWorkspace: { ...ws, paperAccount: nextAccount },
        result: {
          status: 200,
          body: { order: updatedOrder, account: nextAccount, summary: computePaperAccountSummary(nextAccount) },
        },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not update paper order.' }, 503, corsHeaders);
    }
    return jsonRes(mutated.result.body, mutated.result.status, corsHeaders);
  }

  if (path.startsWith('/api/paper-trading/order/') && path.endsWith('/close') && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const orderId = sanitizeTextEdge(
      decodeURIComponent(path.slice('/api/paper-trading/order/'.length, -'/close'.length)),
      80
    );

    const tickerPayload = await bridge.fetchAllTickers();
    const priceMap: Record<string, number> = {};
    for (const tk of tickerPayload?.tickers ?? []) priceMap[tk.symbol] = tk.price;

    const mutated = await mutateEdgeUserWorkspaceAtomic<{
      status: number;
      body: Record<string, unknown>;
    }>(env, auth.user.id, (ws) => {
      const account = asPaperAccount(ws.paperAccount);
      const target = account.orders.find((o) => o.orderId === orderId);
      if (!target) {
        return { nextWorkspace: ws, result: { status: 404, body: { error: 'Không tìm thấy lệnh mô phỏng.' } }, skipSave: true };
      }
      const closed = closeOrCancelPaperOrderPure(account, orderId, priceMap[target.symbol]);
      if (closed.error || !closed.order) {
        return { nextWorkspace: ws, result: { status: 400, body: { error: closed.error } }, skipSave: true };
      }
      return {
        nextWorkspace: { ...ws, paperAccount: closed.account },
        result: {
          status: 200,
          body: {
            order: closed.order,
            account: closed.account,
            summary: computePaperAccountSummary(closed.account),
          },
        },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not close paper order.' }, 503, corsHeaders);
    }
    if (mutated.result.status === 200) {
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: 'PAPER_ORDER_CLOSE',
          resourceType: 'PAPER_ORDER',
          resourceId: orderId,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
        })
      );
    }
    return jsonRes(mutated.result.body, mutated.result.status, corsHeaders);
  }

  if (path === '/api/paper-trading/reset' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    let initialBalanceUsd = 10000;
    if (body.initialBalanceUsd !== undefined) {
      const parsed = Number(body.initialBalanceUsd);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000_000) {
        return jsonRes({ error: 'Số dư khởi tạo tài khoản mô phỏng phải lớn hơn 0.' }, 400, corsHeaders);
      }
      initialBalanceUsd = parsed;
    }

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const nextAcc: PaperAccountState = {
        balanceUsd: initialBalanceUsd,
        initialBalanceUsd,
        orders: [],
      };
      return {
        nextWorkspace: { ...ws, paperAccount: nextAcc },
        result: { account: nextAcc, summary: computePaperAccountSummary(nextAcc) },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not reset paper account.' }, 503, corsHeaders);
    }

    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'PAPER_ACCOUNT_RESET',
        resourceType: 'PAPER_ACCOUNT',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `Reset balance to $${initialBalanceUsd}`,
      })
    );
    return jsonRes(mutated.result, 200, corsHeaders);
  }

  // ==================== SIGNALS MUTATIONS ====================

  if (path === '/api/signals/scan' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const tf = bridge.normalizeTimeframe(body.timeframe, '1h');
    const higherTf: Timeframe =
      tf === '1m' || tf === '5m' ? '15m' : tf === '15m' || tf === '30m' ? '1h' : tf === '1h' ? '4h' : '1d';
    const maxPublish = Math.min(5, Math.max(1, Number(body.maxPublish) || 3));

    const [tickerPayload, fearGreed, existingSignals] = await Promise.all([
      bridge.fetchAllTickers(),
      bridge.fetchGlobalFearGreed(),
      readEdgeSignals(env, 100),
    ]);

    if (
      !tickerPayload ||
      tickerPayload.quality.status === 'ERROR' ||
      tickerPayload.quality.status === 'STALE' ||
      tickerPayload.quality.isIntegrityVerified === false
    ) {
      return jsonRes(
        {
          error: `Market data quality is ${tickerPayload?.quality.status || 'ERROR'} — refusing to issue new signals until feed recovers.`,
          dataQuality: tickerPayload?.quality,
        },
        422,
        corsHeaders
      );
    }

    const majors = tickerPayload.tickers.slice(0, 8);
    const kResults = await Promise.allSettled(
      majors.map(async (tk) => {
        const [pRes, hRes] = await Promise.all([
          bridge.fetchKlines(tk.symbol, tf, 120),
          bridge.fetchKlines(tk.symbol, higherTf, 80),
        ]);
        return { tk, pRes, hRes };
      })
    );

    const candidates: RadarSignalCandidate[] = kResults
      .filter(
        (
          r
        ): r is PromiseFulfilledResult<{
          tk: MarketTicker;
          pRes: { candles: OHLCV[]; quality: DataQualityReport } | null;
          hRes: { candles: OHLCV[]; quality: DataQualityReport } | null;
        }> => r.status === 'fulfilled' && Boolean(r.value.pRes)
      )
      .map(({ value: { tk, pRes, hRes } }) => {
        const primary = pRes!;
        const synced = applyLiveTickToCandles(primary.candles, tk.price, tf, Date.now(), 260);
        const split = splitClosedAndLiveCandle(synced, tf);
        const hSplit = hRes ? splitClosedAndLiveCandle(hRes.candles, higherTf) : null;
        const tech = analyzeTechnicals(split.analysisCandles, tf);
        const hTech =
          hSplit && hSplit.analysisCandles.length >= 25
            ? analyzeTechnicals(hSplit.analysisCandles, higherTf)
            : undefined;
        const quant = analyzeQuantMetrics(split.analysisCandles, tf, split.analysisCandles);
        const liq = analyzeLiquidityAndSMC(split.analysisCandles);
        const quality: DataQualityReport = {
          ...primary.quality,
          candleConfirmationStatus: split.candleConfirmationStatus,
        };
        const sig = buildDeterministicSignal({
          ticker: tk,
          timeframe: tf,
          primaryTech: tech,
          higherTech: hTech,
          quant,
          liquidity: liq,
          dataQuality: quality,
          fearGreedValue: fearGreed,
          candleCloseTime: split.lastClosedCandleTime,
        });
        return scoreAndRankRadarCandidate(sig, { macro: null });
      });

    const radar = {
      ...buildLiveRadarSummary(tf, candidates, 150, null),
      dataQuality: tickerPayload.quality,
    };

    const chosen = selectNewSignalsToPublish(radar.candidates, existingSignals, { maxPublish });
    if (chosen.length > 0) {
      await upsertEdgeSignalsBatch(env, chosen);
    }

    const globalAlerts = await readEdgeGlobalAlerts(env);
    const newAlerts: AlertEvent[] = chosen
      .filter((sig) => sig.candleConfirmationStatus === 'CLOSED_CANDLE' && (sig.qualityTier === 'S3' || sig.qualityTier === 'S4'))
      .map((sig) => ({
        id: `ALT-SIG-${sig.signalId}`,
        type: 'SIGNAL_CONFIRMATION',
        priority: sig.qualityTier === 'S4' ? 'KHẨN CẤP' : 'CAO',
        symbol: sig.symbol,
        title: `Tín hiệu Radar mới: ${sig.symbol} ${sig.direction} (${sig.qualityTier})`,
        message: `Khung ${sig.timeframe.toUpperCase()} · Entry ${sig.entryZone.min}–${sig.entryZone.max} · R:R 1:${sig.riskReward} · Conf ${sig.confidenceScore}/100`,
        timestamp: Date.now(),
        acknowledged: false,
        suggestedSide: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
      }));
    const mergedGlobalAlerts = [...newAlerts, ...globalAlerts].slice(0, 120);
    if (newAlerts.length > 0) {
      await upsertEdgeGlobalAlerts(env, mergedGlobalAlerts);
    }

    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'SIGNAL_SCAN_PUBLISH',
        resourceType: 'SIGNAL',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `Published ${chosen.length} signals (${tf}) on Edge`,
      })
    );

    const allSignals = [...chosen, ...existingSignals].slice(0, 120);
    const stats = computeSignalPerformanceStats(allSignals);
    return jsonRes({ added: chosen, signals: allSignals, stats, radar, alerts: mergedGlobalAlerts }, 200, corsHeaders);
  }

  if (path === '/api/signals/lock' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ksGate = await requireKillSwitchOff();
    if (ksGate.errorRes) return ksGate.errorRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol);
    if (!symbol) return jsonRes({ error: 'Invalid or missing asset symbol.' }, 400, corsHeaders);
    const tf = bridge.normalizeTimeframe(body.timeframe, '1h');
    const higherTf: Timeframe =
      tf === '1m' || tf === '5m' ? '15m' : tf === '15m' || tf === '30m' ? '1h' : tf === '1h' ? '4h' : '1d';

    const [tickerPayload, kRes, hRes, fearGreed, existingSignals] = await Promise.all([
      bridge.fetchAllTickers(),
      bridge.fetchKlines(symbol, tf, 160),
      bridge.fetchKlines(symbol, higherTf, 100),
      bridge.fetchGlobalFearGreed(),
      readEdgeSignals(env, 100),
    ]);

    if (
      !tickerPayload ||
      !kRes ||
      kRes.quality.status === 'ERROR' ||
      kRes.quality.status === 'STALE' ||
      tickerPayload.quality.isIntegrityVerified === false
    ) {
      return jsonRes(
        {
          error: `Market data quality for ${symbol} is ${kRes?.quality.status || 'ERROR'} — signal publication refused.`,
          dataQuality: kRes?.quality || tickerPayload?.quality,
        },
        422,
        corsHeaders
      );
    }

    const ticker = tickerPayload.tickers.find((t) => t.symbol === symbol);
    const price = ticker?.price || kRes.candles[kRes.candles.length - 1]?.close || 0;
    const synced = applyLiveTickToCandles(kRes.candles, price, tf, Date.now(), 260);
    const split = splitClosedAndLiveCandle(synced, tf);
    const hSplit = hRes ? splitClosedAndLiveCandle(hRes.candles, higherTf) : null;
    const tech = analyzeTechnicals(split.analysisCandles, tf);
    const hTech =
      hSplit && hSplit.analysisCandles.length >= 25
        ? analyzeTechnicals(hSplit.analysisCandles, higherTf)
        : undefined;
    const quant = analyzeQuantMetrics(split.analysisCandles, tf, split.analysisCandles);
    const liq = analyzeLiquidityAndSMC(split.analysisCandles);
    const cvdLiquidation = computeCvdAndLiquidationMap({
      spotCandles: split.analysisCandles,
      perpCandles: [],
      liquidity: liq,
      currentPrice: price,
      spotSource: kRes.quality.source,
      perpSource: 'Edge spot verification',
    });

    const effectiveTicker: MarketTicker = ticker ?? {
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      exchange: kRes.quality.source,
      marketType: 'SPOT',
      price,
      priceChange24hPct: 0,
      high24h: price,
      low24h: price,
      volume24hQuote: 0,
      volume24hBase: 0,
    };

    const sig = buildDeterministicSignal({
      ticker: effectiveTicker,
      timeframe: tf,
      primaryTech: tech,
      higherTech: hTech,
      quant,
      liquidity: liq,
      dataQuality: {
        ...kRes.quality,
        isIntegrityVerified: true,
        candleConfirmationStatus: split.candleConfirmationStatus,
      },
      fearGreedValue: fearGreed,
      cvdLiquidation,
      candleCloseTime: split.lastClosedCandleTime,
    });

    if (sig.candleConfirmationStatus !== 'CLOSED_CANDLE' || (sig.direction !== 'LONG' && sig.direction !== 'SHORT')) {
      return jsonRes(
        {
          error:
            sig.candleConfirmationStatus !== 'CLOSED_CANDLE'
              ? `Nến ${symbol} (${tf}) đang ở trạng thái PREVIEW_ONLY — không thể khóa hoặc phát hành tín hiệu giao dịch.`
              : `Tín hiệu ${symbol} (${tf}) đang ở trạng thái ${sig.direction} — không đủ điều kiện phát hành.`,
          signal: sig,
        },
        422,
        corsHeaders
      );
    }

    const recentDup = existingSignals.find(
      (ex) =>
        ex.symbol === sig.symbol &&
        ex.timeframe === sig.timeframe &&
        ex.direction === sig.direction &&
        Date.now() - ex.detectedAt < 900_000
    );
    if (recentDup) {
      return jsonRes(
        {
          signal: recentDup,
          alreadyExists: true,
          signals: existingSignals,
          stats: computeSignalPerformanceStats(existingSignals),
        },
        200,
        corsHeaders
      );
    }

    await upsertEdgeSignal(env, sig);
    const updatedSignals = [sig, ...existingSignals].slice(0, 120);
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'SIGNAL_LOCK',
        resourceType: 'SIGNAL',
        resourceId: sig.signalId,
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `${sig.symbol} ${sig.direction} (${sig.timeframe})`,
      })
    );

    return jsonRes(
      {
        signal: sig,
        alreadyExists: false,
        signals: updatedSignals,
        stats: computeSignalPerformanceStats(updatedSignals),
      },
      200,
      corsHeaders
    );
  }

  if (path.startsWith('/api/signals/') && path.endsWith('/cancel') && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const signalId = sanitizeTextEdge(
      decodeURIComponent(path.slice('/api/signals/'.length, -'/cancel'.length)),
      80
    );

    const existing = await readEdgeSignals(env, 150);
    const target = existing.find((s) => s.signalId === signalId);
    if (!target) {
      return jsonRes({ error: 'Không tìm thấy tín hiệu' }, 404, corsHeaders);
    }
    const terminalStatuses = new Set<TradingSignal['status']>(['SL đạt', 'TP3 đạt', 'Hết hiệu lực', 'Hủy']);
    if (terminalStatuses.has(target.status)) {
      return jsonRes({ error: 'Tín hiệu đã đóng — không thể chỉnh sửa.' }, 409, corsHeaders);
    }

    const cancelled: TradingSignal = { ...target, status: 'Hủy', lastCheckedAt: Date.now() };
    await upsertEdgeSignal(env, cancelled);
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'SIGNAL_CANCEL',
        resourceType: 'SIGNAL',
        resourceId: signalId,
        outcome: 'ALLOWED',
        ipAddress: clientIp,
      })
    );
    return jsonRes({ signal: cancelled }, 200, corsHeaders);
  }

  // ==================== BACKTEST ROUTES ====================

  if (path === '/api/backtest' && request.method === 'POST') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    let body: Partial<BacktestConfig> = {};
    try {
      body = (await request.json()) as Partial<BacktestConfig>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);

    const checkOpt = (val: unknown, min: number, max: number, label: string): string | null => {
      if (val === undefined) return null;
      if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
        return `Tham số ${label} không hợp lệ (${min}..${max}).`;
      }
      return null;
    };
    const err =
      checkOpt(body.initialCapital, 100, 10_000_000, 'initialCapital') ||
      checkOpt(body.feePct, 0, 2, 'feePct') ||
      checkOpt(body.slippageBps, 0, 200, 'slippageBps') ||
      checkOpt(body.spreadBps, 0, 150, 'spreadBps') ||
      checkOpt(body.leverage, 1, 25, 'leverage') ||
      checkOpt(body.fundingRatePer8hPct, -1, 1, 'fundingRatePer8hPct') ||
      checkOpt(body.riskPerTradePct, 0.2, 10, 'riskPerTradePct') ||
      checkOpt(body.stopLossAtrMult, 0.5, 6, 'stopLossAtrMult') ||
      checkOpt(body.takeProfitRR, 1.0, 10, 'takeProfitRR');
    if (err) return jsonRes({ error: err }, 400, corsHeaders);

    const timeframe = bridge.normalizeTimeframe(body.timeframe, '1h');
    const kRes = await bridge.fetchKlines(symbol, timeframe, 500);
    if (!kRes || kRes.candles.length < 40 || kRes.quality.status === 'ERROR') {
      return jsonRes(
        { error: 'Không đủ dữ liệu nến lịch sử thực tế từ sàn để chạy Backtest.', warnings: kRes?.quality.warnings },
        400,
        corsHeaders
      );
    }

    const config: BacktestConfig = {
      symbol,
      strategy: body.strategy || 'Trend Following',
      timeframe,
      initialCapital: body.initialCapital ?? 10000,
      feePct: body.feePct ?? 0.05,
      slippageBps: body.slippageBps ?? 5,
      spreadBps: body.spreadBps ?? 2,
      leverage: body.leverage ?? 1,
      fundingRatePer8hPct: body.fundingRatePer8hPct ?? 0.01,
      riskPerTradePct: body.riskPerTradePct ?? 1.5,
      stopLossAtrMult: body.stopLossAtrMult ?? 1.8,
      takeProfitRR: body.takeProfitRR ?? 2.2,
      allowShort: body.allowShort !== false,
    };

    try {
      const result = runBacktest(kRes.candles, config);
      let history: unknown[] = [];
      if (isEdgeDbConfigured(env)) {
        const entry = {
          id: `BT-${crypto.randomUUID().slice(0, 10).toUpperCase()}`,
          symbol: result.config.symbol,
          timeframe: result.config.timeframe,
          strategy: result.config.strategy,
          totalReturnPct: result.totalReturnPct,
          sharpeRatio: result.sharpeRatio,
          maxDrawdownPct: result.maxDrawdownPct,
          winRatePct: result.winRatePct,
          totalTrades: result.totalTrades,
          sampleSufficiency: result.sampleSufficiency,
          createdAt: Date.now(),
        };
        const mut = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
          const nextHist = [entry, ...(Array.isArray(ws.backtestResults) ? ws.backtestResults : [])].slice(0, 50);
          return { nextWorkspace: { ...ws, backtestResults: nextHist }, result: nextHist };
        });
        if (mut.ok && mut.result) history = mut.result;
      }
      return jsonRes({ result, dataQuality: kRes.quality, history }, 200, corsHeaders);
    } catch (e) {
      return jsonRes({ error: e instanceof Error ? e.message : 'Backtest error' }, 400, corsHeaders);
    }
  }

  if (path === '/api/backtest/history' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ws = await readEdgeUserWorkspace(env, auth.user.id);
    return jsonRes({ history: Array.isArray(ws?.backtestResults) ? ws.backtestResults : [] }, 200, corsHeaders);
  }

  // ==================== ALERTS & PRICE ALERTS ROUTES ====================

  if (path === '/api/alerts/ack' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const alertId = typeof body.id === 'string' ? sanitizeTextEdge(body.id, 80) : undefined;
    const globalAlerts = await readEdgeGlobalAlerts(env);

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const ackIds = new Set<string>(ws.acknowledgedGlobalAlertIds || []);
      const priv = (Array.isArray(ws.alerts) ? ws.alerts : []).map((a) =>
        !alertId || a.id === alertId ? { ...a, acknowledged: true } : a
      );
      for (const ga of globalAlerts) {
        if (!alertId || ga.id === alertId) ackIds.add(ga.id);
      }
      const nextAckList = Array.from(ackIds).slice(-200);
      const dismissSet = new Set(ws.dismissedGlobalAlertIds || []);
      const combined = [
        ...priv,
        ...globalAlerts
          .filter((ga) => !dismissSet.has(ga.id))
          .map((ga) => ({ ...ga, acknowledged: ga.acknowledged || ackIds.has(ga.id) })),
      ].slice(0, 80);

      return {
        nextWorkspace: {
          ...ws,
          alerts: priv,
          acknowledgedGlobalAlertIds: nextAckList,
        },
        result: combined,
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not acknowledge alerts.' }, 503, corsHeaders);
    }
    return jsonRes({ alerts: mutated.result }, 200, corsHeaders);
  }

  if (path === '/api/alerts/clear-read' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const globalAlerts = await readEdgeGlobalAlerts(env);

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const ackSet = new Set<string>(ws.acknowledgedGlobalAlertIds || []);
      const dismissSet = new Set<string>(ws.dismissedGlobalAlertIds || []);
      const priv = (Array.isArray(ws.alerts) ? ws.alerts : []).filter((a) => !a.acknowledged);
      for (const ga of globalAlerts) {
        if (ga.acknowledged || ackSet.has(ga.id)) dismissSet.add(ga.id);
      }
      const combined = [
        ...priv,
        ...globalAlerts
          .filter((ga) => !dismissSet.has(ga.id))
          .map((ga) => ({ ...ga, acknowledged: ga.acknowledged || ackSet.has(ga.id) })),
      ].slice(0, 80);

      return {
        nextWorkspace: {
          ...ws,
          alerts: priv,
          dismissedGlobalAlertIds: Array.from(dismissSet).slice(-200),
        },
        result: combined,
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not clear read alerts.' }, 503, corsHeaders);
    }
    return jsonRes({ alerts: mutated.result }, 200, corsHeaders);
  }

  if (path.startsWith('/api/alerts/') && request.method === 'DELETE') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const alertId = sanitizeTextEdge(decodeURIComponent(path.replace('/api/alerts/', '')), 80);
    const globalAlerts = await readEdgeGlobalAlerts(env);

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const priv = (Array.isArray(ws.alerts) ? ws.alerts : []).filter((a) => a.id !== alertId);
      const dismissSet = new Set<string>(ws.dismissedGlobalAlertIds || []);
      dismissSet.add(alertId);
      const ackSet = new Set<string>(ws.acknowledgedGlobalAlertIds || []);
      const combined = [
        ...priv,
        ...globalAlerts
          .filter((ga) => !dismissSet.has(ga.id))
          .map((ga) => ({ ...ga, acknowledged: ga.acknowledged || ackSet.has(ga.id) })),
      ].slice(0, 80);
      return {
        nextWorkspace: {
          ...ws,
          alerts: priv,
          dismissedGlobalAlertIds: Array.from(dismissSet).slice(-200),
        },
        result: combined,
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not delete alert.' }, 503, corsHeaders);
    }
    return jsonRes({ alerts: mutated.result }, 200, corsHeaders);
  }

  if (path === '/api/price-alerts' && request.method === 'GET') {
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const [ws, globalAlerts] = await Promise.all([
      readEdgeUserWorkspace(env, auth.user.id),
      readEdgeGlobalAlerts(env),
    ]);
    const rules = (Array.isArray(ws?.priceAlertRules) ? ws.priceAlertRules : []) as PriceAlertRule[];
    const priv = (Array.isArray(ws?.alerts) ? ws.alerts : []) as AlertEvent[];
    return jsonRes({ rules, alerts: [...priv, ...globalAlerts].slice(0, 80) }, 200, corsHeaders);
  }

  if (path === '/api/price-alerts' && request.method === 'POST') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const symbol = bridge.sanitizeSymbol(body.symbol || 'BTCUSDT');
    if (!symbol) return jsonRes({ error: 'Invalid asset symbol format.' }, 400, corsHeaders);

    const tickerPayload = await bridge.fetchAllTickers();
    const liveMarketPrice = tickerPayload?.tickers.find((t) => t.symbol === symbol)?.price || 0;
    if (!liveMarketPrice || liveMarketPrice <= 0) {
      return jsonRes({ error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.` }, 400, corsHeaders);
    }

    const condition =
      body.condition === 'ABOVE' || body.condition === 'BELOW' || body.condition === 'CROSS_ENTRY_ZONE'
        ? body.condition
        : 'ABOVE';

    const mutated = await mutateEdgeUserWorkspaceAtomic<{
      status: number;
      body: Record<string, unknown>;
    }>(env, auth.user.id, (ws) => {
      const existingRules = (Array.isArray(ws.priceAlertRules) ? ws.priceAlertRules : []) as PriceAlertRule[];
      const created = createPriceAlertRule(
        {
          symbol,
          condition,
          targetPrice: body.targetPrice !== undefined ? Number(body.targetPrice) : undefined,
          zoneMin: body.zoneMin !== undefined ? Number(body.zoneMin) : undefined,
          zoneMax: body.zoneMax !== undefined ? Number(body.zoneMax) : undefined,
          note: typeof body.note === 'string' ? sanitizeTextEdge(body.note, 180) : undefined,
          suggestedSide:
            body.suggestedSide === 'LONG' || body.suggestedSide === 'SHORT' ? body.suggestedSide : undefined,
          repeatMode: body.repeatMode === 'RECURRING' ? 'RECURRING' : 'ONCE',
          pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : true,
        },
        liveMarketPrice,
        existingRules
      );

      if (created.error || !created.rule) {
        return {
          nextWorkspace: ws,
          result: { status: 400, body: { error: created.error } },
          skipSave: true,
        };
      }

      const nextRules = [created.rule, ...existingRules].slice(0, 80);
      return {
        nextWorkspace: { ...ws, priceAlertRules: nextRules },
        result: {
          status: 200,
          body: {
            rule: created.rule,
            rules: nextRules,
            alerts: ws.alerts || [],
            newlyTriggeredAlerts: [],
          },
        },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not create price alert rule.' }, 503, corsHeaders);
    }
    return jsonRes(mutated.result.body, mutated.result.status, corsHeaders);
  }

  if (path.startsWith('/api/price-alerts/') && request.method === 'PATCH') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ruleId = sanitizeTextEdge(decodeURIComponent(path.replace('/api/price-alerts/', '')), 80);

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const mutated = await mutateEdgeUserWorkspaceAtomic<{
      status: number;
      body: Record<string, unknown>;
    }>(env, auth.user.id, (ws) => {
      const existing = (Array.isArray(ws.priceAlertRules) ? ws.priceAlertRules : []) as PriceAlertRule[];
      const idx = existing.findIndex((r) => r.id === ruleId);
      if (idx === -1) {
        return { nextWorkspace: ws, result: { status: 404, body: { error: 'Không tìm thấy ngưỡng cảnh báo.' } }, skipSave: true };
      }
      const cur = existing[idx];
      const nextRule: PriceAlertRule = {
        ...cur,
        status: body.status === 'ACTIVE' || body.status === 'PAUSED' ? body.status : cur.status,
        pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : cur.pushEnabled,
        note: typeof body.note === 'string' ? sanitizeTextEdge(body.note, 180) : cur.note,
        repeatMode:
          body.repeatMode === 'ONCE' || body.repeatMode === 'RECURRING' ? body.repeatMode : cur.repeatMode,
        targetPrice:
          body.targetPrice !== undefined && Number.isFinite(Number(body.targetPrice)) && Number(body.targetPrice) > 0
            ? Number(body.targetPrice)
            : cur.targetPrice,
        zoneMin:
          body.zoneMin !== undefined && Number.isFinite(Number(body.zoneMin)) && Number(body.zoneMin) > 0
            ? Number(body.zoneMin)
            : cur.zoneMin,
        zoneMax:
          body.zoneMax !== undefined && Number.isFinite(Number(body.zoneMax)) && Number(body.zoneMax) > 0
            ? Number(body.zoneMax)
            : cur.zoneMax,
      };
      const nextRules = [...existing];
      nextRules[idx] = nextRule;
      return {
        nextWorkspace: { ...ws, priceAlertRules: nextRules },
        result: { status: 200, body: { rule: nextRule, rules: nextRules } },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not update alert rule.' }, 503, corsHeaders);
    }
    return jsonRes(mutated.result.body, mutated.result.status, corsHeaders);
  }

  if (path.startsWith('/api/price-alerts/') && request.method === 'DELETE') {
    const dbErr = requireEdgePersistence();
    if (dbErr) return dbErr;
    const auth = await requireEdgeAuth();
    if (auth.errorRes) return auth.errorRes;
    const ruleId = sanitizeTextEdge(decodeURIComponent(path.replace('/api/price-alerts/', '')), 80);

    const mutated = await mutateEdgeUserWorkspaceAtomic(env, auth.user.id, (ws) => {
      const nextRules = ((Array.isArray(ws.priceAlertRules) ? ws.priceAlertRules : []) as PriceAlertRule[]).filter(
        (r) => r.id !== ruleId
      );
      return {
        nextWorkspace: { ...ws, priceAlertRules: nextRules },
        result: { rules: nextRules },
      };
    });

    if (!mutated.ok || !mutated.result) {
      return jsonRes({ error: mutated.error || 'Could not delete price alert rule.' }, 503, corsHeaders);
    }
    return jsonRes(mutated.result, 200, corsHeaders);
  }

  return null;
}
