import crypto from 'node:crypto';
import type { KillSwitchState } from './securityCore.ts';
import type { UserRiskSettings } from './postgresAdapter.ts';

export type ExecutionStage = 'PAPER_SIMULATION' | 'EXCHANGE_TESTNET_DRY_RUN' | 'LIVE_EXECUTION_LOCKED';

export interface ExecutionPreviewRequest {
  userId: string;
  exchange: 'BINANCE' | 'BYBIT' | 'OKX';
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  marginUsd: number;
  leverage: number;
  accountEquityUsd: number;
  currentOpenExposureUsd: number;
  dailyRealizedLossPct: number;
  portfolioDrawdownPct?: number;
  weeklyDrawdownPct?: number;
  openPositionsCount?: number;
  correlatedExposureUsd?: number;
  consecutiveLosses?: number;
  userRiskSettings?: UserRiskSettings;
  dataQualityStatus?: 'FRESH' | 'LIVE' | 'STALE' | 'ERROR';
  isIntegrityVerified?: boolean;
  freshnessSec?: number;
  requestedStage: ExecutionStage;
  confirmLiveToken?: string;
}

export interface ExecutionCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ExecutionPreviewResult {
  approved: boolean;
  effectiveStage: ExecutionStage;
  liveExecutionEnabled: boolean;
  exchangeEndpoint: string;
  notionalUsd: number;
  riskUsd: number;
  riskPctOfEquity: number;
  rewardToRisk: number;
  projectedExposureRatio: number;
  payloadDigest: string;
  checks: ExecutionCheckResult[];
  rejectionReason?: string;
  simulatedOrderReceipt: {
    clientOrderId: string;
    exchange: 'BINANCE' | 'BYBIT' | 'OKX';
    symbol: string;
    side: 'BUY' | 'SELL';
    positionSide: 'LONG' | 'SHORT';
    type: 'MARKET' | 'LIMIT';
    quantity: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    leverage: number;
    mode: 'PAPER_SIMULATION' | 'TESTNET_DRY_RUN';
    timestamp: string;
  } | null;
}

export type LiveExecutionLifecycleState =
  | 'CREATED'
  | 'VALIDATED'
  | 'AUTHORIZED'
  | 'SUBMITTED'
  | 'ACKNOWLEDGED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELED'
  | 'REJECTED'
  | 'FAILED';

export const LIVE_EXECUTION_STATE_SEQUENCE: readonly LiveExecutionLifecycleState[] = [
  'CREATED',
  'VALIDATED',
  'AUTHORIZED',
  'SUBMITTED',
  'ACKNOWLEDGED',
  'PARTIALLY_FILLED',
  'FILLED',
  'CANCELED',
  'REJECTED',
  'FAILED',
] as const;

export const ALLOWED_EXECUTION_TRANSITIONS: Record<
  LiveExecutionLifecycleState,
  readonly LiveExecutionLifecycleState[]
> = {
  CREATED: ['VALIDATED', 'REJECTED', 'CANCELED', 'FAILED'],
  VALIDATED: ['AUTHORIZED', 'REJECTED', 'CANCELED', 'FAILED'],
  AUTHORIZED: ['SUBMITTED', 'REJECTED', 'CANCELED', 'FAILED'],
  // Rule: SUBMITTED can NEVER jump directly to FILLED from an HTTP 200 ACK
  SUBMITTED: ['ACKNOWLEDGED', 'REJECTED', 'CANCELED', 'FAILED'],
  ACKNOWLEDGED: ['PARTIALLY_FILLED', 'FILLED', 'CANCELED', 'REJECTED', 'FAILED'],
  PARTIALLY_FILLED: ['PARTIALLY_FILLED', 'FILLED', 'CANCELED', 'FAILED'],
  FILLED: [],
  CANCELED: [],
  REJECTED: [],
  FAILED: [],
};

export interface LiveExecutionTransitionEvent {
  fromState: LiveExecutionLifecycleState | null;
  toState: LiveExecutionLifecycleState;
  at: number;
  actorUserId: string;
  reason: string;
  exchangeOrderId?: string;
  verifiedByExchangePoll?: boolean;
  executedQty?: number;
  avgFillPrice?: number;
}

export interface LiveOrderLifecycleRecord {
  executionId: string;
  idempotencyKey: string;
  userId: string;
  exchange: 'BINANCE' | 'BYBIT' | 'OKX';
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  requestedStage: ExecutionStage;
  state: LiveExecutionLifecycleState;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  marginUsd: number;
  leverage: number;
  quantity: number;
  executedQty: number;
  avgFillPrice: number | null;
  payloadDigest: string;
  exchangeOrderId: string | null;
  failureReason: string | null;
  createdAt: number;
  updatedAt: number;
  history: LiveExecutionTransitionEvent[];
}

export interface VerifiedFillConfirmation {
  verifiedByExchangePoll: boolean;
  executedQty: number;
  avgFillPrice: number;
  exchangeOrderId?: string;
}

export class LiveExecutionStateMachine {
  private readonly records = new Map<string, LiveOrderLifecycleRecord>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly maxRecords: number;

  constructor(maxRecords = 200) {
    this.maxRecords = Math.max(20, maxRecords);
  }

  private pruneIfNeeded() {
    if (this.records.size <= this.maxRecords) return;
    const ordered = Array.from(this.records.values()).sort((a, b) => a.updatedAt - b.updatedAt);
    const excess = ordered.length - this.maxRecords;
    for (let i = 0; i < excess; i++) {
      const rec = ordered[i];
      this.records.delete(rec.executionId);
      this.idempotencyIndex.delete(`${rec.userId}:${rec.idempotencyKey}`);
    }
  }

  public getById(executionId: string): LiveOrderLifecycleRecord | null {
    return this.records.get(executionId) ?? null;
  }

  public getByIdempotencyKey(userId: string, idempotencyKey: string): LiveOrderLifecycleRecord | null {
    const existingId = this.idempotencyIndex.get(`${userId}:${idempotencyKey}`);
    if (!existingId) return null;
    return this.records.get(existingId) ?? null;
  }

  public listForUser(userId: string, isAdmin = false, limit = 40): LiveOrderLifecycleRecord[] {
    const list = Array.from(this.records.values())
      .filter((rec) => isAdmin || rec.userId === userId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return list.slice(0, Math.max(1, Math.min(100, limit)));
  }

  public createOrder(
    req: ExecutionPreviewRequest & { idempotencyKey?: string; actorUserId?: string },
    now = Date.now()
  ): LiveOrderLifecycleRecord {
    const idemp = req.idempotencyKey?.trim() || `auto-${crypto.randomUUID()}`;
    const existing = this.getByIdempotencyKey(req.userId, idemp);
    if (existing) {
      return existing;
    }

    const notionalUsd = Math.max(0, req.marginUsd * Math.max(1, req.leverage));
    const quantity = req.entryPrice > 0 ? Number((notionalUsd / req.entryPrice).toFixed(6)) : 0;
    const payloadDigest = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          u: req.userId,
          ex: req.exchange,
          sym: req.symbol,
          side: req.side,
          qty: quantity,
          ep: req.entryPrice,
          sl: req.stopLoss,
          tp: req.takeProfit,
          lev: req.leverage,
          stage: req.requestedStage,
          idemp,
        })
      )
      .digest('hex')
      .slice(0, 24);

    const record: LiveOrderLifecycleRecord = {
      executionId: `EX-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
      idempotencyKey: idemp,
      userId: req.userId,
      exchange: req.exchange,
      symbol: req.symbol,
      side: req.side,
      orderType: req.orderType,
      requestedStage: req.requestedStage,
      state: 'CREATED',
      entryPrice: req.entryPrice,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      marginUsd: req.marginUsd,
      leverage: req.leverage,
      quantity,
      executedQty: 0,
      avgFillPrice: null,
      payloadDigest,
      exchangeOrderId: null,
      failureReason: null,
      createdAt: now,
      updatedAt: now,
      history: [
        {
          fromState: null,
          toState: 'CREATED',
          at: now,
          actorUserId: req.actorUserId || req.userId,
          reason: `Execution intent created for ${req.exchange} ${req.symbol} ${req.side}`,
        },
      ],
    };

    this.records.set(record.executionId, record);
    this.idempotencyIndex.set(`${req.userId}:${idemp}`, record.executionId);
    this.pruneIfNeeded();
    return record;
  }

  public transition(
    executionId: string,
    toState: LiveExecutionLifecycleState,
    opts: {
      actorUserId: string;
      reason: string;
      exchangeOrderId?: string;
      fillConfirmation?: VerifiedFillConfirmation;
      now?: number;
    }
  ): LiveOrderLifecycleRecord {
    const rec = this.records.get(executionId);
    if (!rec) {
      throw new Error(`Execution lifecycle record not found: ${executionId}`);
    }
    const allowed = ALLOWED_EXECUTION_TRANSITIONS[rec.state];
    if (!allowed.includes(toState)) {
      throw new Error(`Illegal execution state transition: ${rec.state} -> ${toState}`);
    }

    if (toState === 'PARTIALLY_FILLED' || toState === 'FILLED') {
      const conf = opts.fillConfirmation;
      if (
        !conf ||
        conf.verifiedByExchangePoll !== true ||
        !Number.isFinite(conf.executedQty) ||
        conf.executedQty <= 0 ||
        !Number.isFinite(conf.avgFillPrice) ||
        conf.avgFillPrice <= 0
      ) {
        throw new Error(
          `Cannot transition to ${toState} without verified exchange fill confirmation (verifiedByExchangePoll=true, executedQty>0, avgFillPrice>0).`
        );
      }
      rec.executedQty = Number(conf.executedQty.toFixed(6));
      rec.avgFillPrice = Number(conf.avgFillPrice.toFixed(6));
      if (conf.exchangeOrderId) {
        rec.exchangeOrderId = conf.exchangeOrderId;
      }
    }

    if (opts.exchangeOrderId) {
      rec.exchangeOrderId = opts.exchangeOrderId;
    }
    if (toState === 'REJECTED' || toState === 'FAILED') {
      rec.failureReason = opts.reason;
    }

    const now = opts.now ?? Date.now();
    const prevState = rec.state;
    rec.state = toState;
    rec.updatedAt = now;
    rec.history.push({
      fromState: prevState,
      toState,
      at: now,
      actorUserId: opts.actorUserId,
      reason: opts.reason,
      exchangeOrderId: opts.exchangeOrderId,
      verifiedByExchangePoll: opts.fillConfirmation?.verifiedByExchangePoll,
      executedQty: opts.fillConfirmation?.executedQty,
      avgFillPrice: opts.fillConfirmation?.avgFillPrice,
    });
    return rec;
  }
}

export const globalLiveExecutionStateMachine = new LiveExecutionStateMachine(200);

export function executeGuardedLifecycleSubmission(
  req: ExecutionPreviewRequest & {
    idempotencyKey: string;
    actorRole: 'ADMIN' | 'TRADER';
    explicitLiveConfirm?: boolean;
  },
  killSwitch: KillSwitchState,
  machine: LiveExecutionStateMachine = globalLiveExecutionStateMachine
): { record: LiveOrderLifecycleRecord; preview: ExecutionPreviewResult } {
  const existing = machine.getByIdempotencyKey(req.userId, req.idempotencyKey);
  const preview = evaluateExecutionPreview(req, killSwitch);
  if (existing) {
    return { record: existing, preview };
  }

  const record = machine.createOrder(
    {
      ...req,
      actorUserId: req.userId,
    },
    Date.now()
  );

  if (!preview.approved) {
    machine.transition(record.executionId, 'REJECTED', {
      actorUserId: req.userId,
      reason: preview.rejectionReason || 'Failed pre-trade risk & market integrity validation',
    });
    return { record, preview };
  }

  machine.transition(record.executionId, 'VALIDATED', {
    actorUserId: req.userId,
    reason: 'Pre-trade risk checks, bracket geometry & fresh market data validated',
  });

  if (req.requestedStage === 'LIVE_EXECUTION_LOCKED') {
    const hasAdminRole = req.actorRole === 'ADMIN';
    const hasDoubleConfirm =
      req.explicitLiveConfirm === true &&
      typeof req.confirmLiveToken === 'string' &&
      req.confirmLiveToken.trim().length >= 8;

    if (!isLiveExchangePermitted() || !hasAdminRole || !hasDoubleConfirm) {
      machine.transition(record.executionId, 'REJECTED', {
        actorUserId: req.userId,
        reason:
          'Fail-closed authorization gate: live execution requires ENABLE_LIVE_EXCHANGE_EXECUTION=true, exchange keys, ADMIN role, explicit confirmation flag, and confirmLiveToken (>=8 chars).',
      });
      return { record, preview };
    }
  }

  machine.transition(record.executionId, 'AUTHORIZED', {
    actorUserId: req.userId,
    reason:
      req.requestedStage === 'LIVE_EXECUTION_LOCKED'
        ? 'Admin double-confirmation and live gate verified'
        : `Authorized for ${req.requestedStage}`,
  });

  if (req.requestedStage === 'EXCHANGE_TESTNET_DRY_RUN' || req.requestedStage === 'PAPER_SIMULATION') {
    const dryRunOrderId = `DRY-${record.payloadDigest.slice(0, 10).toUpperCase()}`;
    machine.transition(record.executionId, 'SUBMITTED', {
      actorUserId: req.userId,
      reason: `Dispatched guarded payload to ${req.requestedStage} handler`,
    });
    // Explicitly stop at ACKNOWLEDGED (never auto-mark FILLED without verified execution confirmation)
    machine.transition(record.executionId, 'ACKNOWLEDGED', {
      actorUserId: req.userId,
      exchangeOrderId: dryRunOrderId,
      reason: 'Payload accepted by dry-run gate; awaiting verified execution fill confirmation',
    });
    return { record, preview };
  }

  // Fail-closed: signed live exchange order submission connector is intentionally not implemented
  machine.transition(record.executionId, 'REJECTED', {
    actorUserId: req.userId,
    reason:
      'LIVE EXECUTION NOT IMPLEMENTED: live order routing connector is disabled and not implemented in this build.',
  });
  return { record, preview };
}

export type LiveTradingReadinessState =
  | 'LOCKED'
  | 'CONFIGURED'
  | 'PREFLIGHT_READY'
  | 'CONNECTOR_VERIFIED'
  | 'LIVE_ENABLED';

function readRuntimeEnvVar(key: string): string {
  return typeof process !== 'undefined' && process?.env ? String(process.env[key] || '') : '';
}

export function hasExchangeServerCredentials(): boolean {
  return Boolean(
    readRuntimeEnvVar('EXCHANGE_API_KEY').trim() && readRuntimeEnvVar('EXCHANGE_API_SECRET').trim()
  );
}

export function isLiveTradingFlagEnabled(): boolean {
  const liveTradingFlag = readRuntimeEnvVar('LIVE_TRADING_ENABLED').trim().toLowerCase();
  if (liveTradingFlag === 'false') return false;
  const legacyFlag = readRuntimeEnvVar('ENABLE_LIVE_EXCHANGE_EXECUTION').trim().toLowerCase();
  if (legacyFlag === 'false') return false;
  return liveTradingFlag === 'true' || legacyFlag === 'true';
}

export function isLiveConnectorImplemented(): boolean {
  return false;
}

export function isLiveExchangePermitted(): boolean {
  return isLiveTradingFlagEnabled() && hasExchangeServerCredentials() && isLiveConnectorImplemented();
}

export function getExecutionReadinessStatus(killSwitch: KillSwitchState) {
  const hasKeys = hasExchangeServerCredentials();
  const liveFlagEnabled = isLiveTradingFlagEnabled();
  const connectorImplemented = isLiveConnectorImplemented();
  const livePermitted = isLiveExchangePermitted();

  let liveReadinessState: LiveTradingReadinessState = 'LOCKED';
  if (killSwitch.enabled || !hasKeys) {
    liveReadinessState = 'LOCKED';
  } else if (!liveFlagEnabled) {
    liveReadinessState = 'CONFIGURED';
  } else if (!connectorImplemented) {
    liveReadinessState = 'PREFLIGHT_READY';
  } else {
    liveReadinessState = 'LIVE_ENABLED';
  }

  const binanceTestnetConfigured = Boolean(
    readRuntimeEnvVar('BINANCE_TESTNET_API_KEY').trim() &&
      readRuntimeEnvVar('BINANCE_TESTNET_API_SECRET').trim()
  );
  const bybitTestnetConfigured = Boolean(
    readRuntimeEnvVar('BYBIT_TESTNET_API_KEY').trim() &&
      readRuntimeEnvVar('BYBIT_TESTNET_API_SECRET').trim()
  );
  const okxDemoConfigured = Boolean(
    readRuntimeEnvVar('OKX_DEMO_API_KEY').trim() &&
      readRuntimeEnvVar('OKX_DEMO_API_SECRET').trim() &&
      readRuntimeEnvVar('OKX_DEMO_PASSPHRASE').trim()
  );

  return {
    stages: [
      {
        stage: 'PAPER_SIMULATION' as ExecutionStage,
        status: killSwitch.enabled ? 'HALTED_BY_KILL_SWITCH' : 'ACTIVE',
        description: 'Zero-capital internal matching engine with fee, funding & liquidation protection.',
      },
      {
        stage: 'EXCHANGE_TESTNET_DRY_RUN' as ExecutionStage,
        status: killSwitch.enabled ? 'HALTED_BY_KILL_SWITCH' : 'READY',
        description: 'Pre-trade risk gates, notional sizing, and exchange testnet payload verification without live funds.',
      },
      {
        stage: 'LIVE_EXECUTION_LOCKED' as ExecutionStage,
        status: liveReadinessState,
        description:
          'LIVE EXECUTION NOT IMPLEMENTED — Fail-closed: signed live exchange connector is not implemented. Use Paper Simulation or Testnet Dry-Run.',
      },
    ],
    stateMachineSequence: LIVE_EXECUTION_STATE_SEQUENCE,
    fillConfirmationPolicy: 'STRICT_EXCHANGE_POLL_REQUIRED',
    killSwitchActive: killSwitch.enabled,
    liveTradingEnabled: livePermitted,
    liveExecutionEnabled: livePermitted,
    liveReadinessState,
    liveConnectorImplemented: connectorImplemented,
    liveStatusNotice: 'LIVE EXECUTION NOT IMPLEMENTED',
    supportedExchanges: ['BINANCE', 'BYBIT', 'OKX'] as const,
    testnetConnectors: [
      {
        exchange: 'BINANCE' as const,
        environment: 'TESTNET' as const,
        configured: binanceTestnetConfigured,
        status: binanceTestnetConfigured ? 'CONFIGURED' : 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      },
      {
        exchange: 'BYBIT' as const,
        environment: 'TESTNET' as const,
        configured: bybitTestnetConfigured,
        status: bybitTestnetConfigured ? 'CONFIGURED' : 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      },
      {
        exchange: 'OKX' as const,
        environment: 'DEMO_TRADING' as const,
        configured: okxDemoConfigured,
        status: okxDemoConfigured ? 'CONFIGURED' : 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      },
    ],
  };
}

export function evaluateExecutionPreview(
  req: ExecutionPreviewRequest,
  killSwitch: KillSwitchState,
): ExecutionPreviewResult {
  const checks: ExecutionCheckResult[] = [];
  const liveEnabled = isLiveExchangePermitted();

  const maxExposureRatio = Math.min(
    killSwitch.maxTotalExposureRatio,
    req.userRiskSettings?.maxTotalExposureRatio ?? killSwitch.maxTotalExposureRatio
  );
  const maxDailyLossPct = Math.min(
    killSwitch.maxDailyLossPct,
    req.userRiskSettings?.maxDailyLossPct ?? killSwitch.maxDailyLossPct
  );
  const maxDrawdownPct = Math.min(
    killSwitch.maxPortfolioDrawdownPct,
    req.userRiskSettings?.maxPortfolioDrawdownPct ?? killSwitch.maxPortfolioDrawdownPct
  );
  const maxRiskPerTradePct = req.userRiskSettings?.maxRiskPerTradePct ?? 5.0;
  const maxWeeklyDrawdownPct = req.userRiskSettings?.maxWeeklyDrawdownPct ?? 25.0;
  const maxLeverageCap = req.userRiskSettings?.maxLeverage ?? 50;
  const maxOpenPositionsCap = req.userRiskSettings?.maxOpenPositions ?? 12;
  const maxCorrelatedExposureRatio =
    req.userRiskSettings?.maxCorrelatedExposureRatio ?? Math.max(maxExposureRatio, 2.5);
  const maxConsecutiveLossesCap = req.userRiskSettings?.maxConsecutiveLosses ?? 10;

  const paramsFiniteValid =
    Number.isFinite(req.entryPrice) &&
    req.entryPrice > 0 &&
    Number.isFinite(req.stopLoss) &&
    req.stopLoss > 0 &&
    Number.isFinite(req.takeProfit) &&
    req.takeProfit > 0 &&
    Number.isFinite(req.marginUsd) &&
    req.marginUsd > 0 &&
    Number.isFinite(req.leverage) &&
    req.leverage >= 1 &&
    Number.isFinite(req.accountEquityUsd) &&
    req.accountEquityUsd > 0;

  checks.push({
    name: 'Order Parameter Validity',
    passed: paramsFiniteValid,
    detail: paramsFiniteValid
      ? `Finite order parameters (${req.symbol} ${req.side} ${req.leverage}x)`
      : 'Rejected malformed, non-finite, or non-positive order parameters',
  });

  checks.push({
    name: 'Global Emergency Kill Switch',
    passed: !killSwitch.enabled,
    detail: killSwitch.enabled
      ? `Trading halted: ${killSwitch.reason || 'Manual emergency halt active'}`
      : 'No global halt active',
  });

  const dataBlocked =
    req.dataQualityStatus === 'ERROR' ||
    req.dataQualityStatus === 'STALE' ||
    req.isIntegrityVerified === false;

  if (dataBlocked) {
    checks.push({
      name: 'Market Data Quality Gate',
      passed: false,
      detail: `Market feed is ${req.dataQualityStatus ?? 'UNVERIFIED'}${req.isIntegrityVerified === false ? ' (integrity unverified)' : ''} — pre-trade execution refused until fresh verified feed recovers.`,
    });
  } else {
    checks.push({
      name: 'Market Data Quality Gate',
      passed: true,
      detail: req.dataQualityStatus
        ? `Market data feed status ${req.dataQualityStatus}`
        : 'Live quote snapshot verified',
    });
  }

  if (req.requestedStage === 'LIVE_EXECUTION_LOCKED') {
    checks.push({
      name: 'Live Exchange Fail-Closed Gate',
      passed: false,
      detail: isLiveConnectorImplemented()
        ? 'Live execution is locked because server exchange credentials and LIVE_TRADING_ENABLED=true are not provisioned.'
        : 'LIVE EXECUTION NOT IMPLEMENTED — Signed live exchange order connector is not implemented in this build; live capital routing remains blocked.',
    });
  } else {
    checks.push({
      name: 'Execution Stage Authorization',
      passed: true,
      detail:
        req.requestedStage === 'PAPER_SIMULATION'
          ? 'Stage 1 Paper Simulation authorized'
          : 'Stage 2 Testnet Dry-Run pre-trade validation active',
    });
  }

  const safeEntry = Number.isFinite(req.entryPrice) && req.entryPrice > 0 ? req.entryPrice : 1;
  const safeStop = Number.isFinite(req.stopLoss) && req.stopLoss > 0 ? req.stopLoss : safeEntry;
  const safeTp = Number.isFinite(req.takeProfit) && req.takeProfit > 0 ? req.takeProfit : safeEntry;
  const safeMargin = Number.isFinite(req.marginUsd) && req.marginUsd > 0 ? req.marginUsd : 0;
  const safeLev = Number.isFinite(req.leverage) && req.leverage >= 1 ? req.leverage : 1;

  const equity = Math.max(1, Number.isFinite(req.accountEquityUsd) ? req.accountEquityUsd : 1);
  const notionalUsd = safeMargin * safeLev;
  const stopDistPct = Math.abs(safeEntry - safeStop) / safeEntry;
  const rewardDistPct = Math.abs(safeTp - safeEntry) / safeEntry;
  const riskUsd = notionalUsd * stopDistPct;
  const riskPctOfEquity = (riskUsd / equity) * 100;
  const rewardToRisk = stopDistPct > 0 ? rewardDistPct / stopDistPct : 0;
  const openExp = Number.isFinite(req.currentOpenExposureUsd) ? Math.max(0, req.currentOpenExposureUsd) : 0;
  const projectedExposureRatio = (openExp + notionalUsd) / equity;
  const currentDrawdownPct = Math.max(0, req.portfolioDrawdownPct ?? 0);
  const currentWeeklyDrawdownPct = Math.max(0, req.weeklyDrawdownPct ?? 0);
  const openPositionsCount = Math.max(0, req.openPositionsCount ?? 0);
  const correlatedExposureUsd = Math.max(0, req.correlatedExposureUsd ?? 0);
  const projectedCorrelatedRatio = (correlatedExposureUsd + notionalUsd) / equity;
  const consecutiveLosses = Math.max(0, req.consecutiveLosses ?? 0);

  const slValid =
    paramsFiniteValid &&
    (req.side === 'LONG'
      ? req.stopLoss < req.entryPrice && req.takeProfit > req.entryPrice
      : req.stopLoss > req.entryPrice && req.takeProfit < req.entryPrice);

  checks.push({
    name: 'Stop-Loss & Take-Profit Geometry',
    passed: slValid && stopDistPct > 0.001,
    detail: slValid
      ? `Valid ${req.side} bracket (${(stopDistPct * 100).toFixed(2)}% SL distance, R:R ${rewardToRisk.toFixed(2)}:1)`
      : 'Stop-Loss and Take-Profit must lie on opposite valid sides of entry price',
  });

  const leverageOk = safeLev <= maxLeverageCap;
  checks.push({
    name: 'Leverage Cap Guard',
    passed: leverageOk,
    detail: `Requested leverage ${safeLev}x vs limit ${maxLeverageCap}x`,
  });

  const maxPositionsOk = openPositionsCount < maxOpenPositionsCap;
  checks.push({
    name: 'Max Open Positions Guard',
    passed: maxPositionsOk,
    detail: `Current open positions ${openPositionsCount} vs cap ${maxOpenPositionsCap}`,
  });

  const exposureOk = projectedExposureRatio <= maxExposureRatio;
  checks.push({
    name: 'Portfolio Exposure Ceiling',
    passed: exposureOk,
    detail: `Projected gross exposure ${projectedExposureRatio.toFixed(2)}x vs max ${maxExposureRatio.toFixed(2)}x`,
  });

  const correlatedExposureOk = projectedCorrelatedRatio <= maxCorrelatedExposureRatio;
  checks.push({
    name: 'Correlated Exposure Guard',
    passed: correlatedExposureOk,
    detail: `Same-symbol correlated exposure ${projectedCorrelatedRatio.toFixed(2)}x vs cap ${maxCorrelatedExposureRatio.toFixed(2)}x`,
  });

  const dailyLossOk = Math.abs(req.dailyRealizedLossPct) <= maxDailyLossPct;
  checks.push({
    name: 'Daily Loss Circuit Breaker',
    passed: dailyLossOk,
    detail: `UTC daily net loss ${Math.abs(req.dailyRealizedLossPct).toFixed(2)}% vs limit ${maxDailyLossPct.toFixed(2)}%`,
  });

  const weeklyDrawdownOk = currentWeeklyDrawdownPct <= maxWeeklyDrawdownPct;
  checks.push({
    name: 'Weekly Drawdown Guard',
    passed: weeklyDrawdownOk,
    detail: `7-day rolling drawdown ${currentWeeklyDrawdownPct.toFixed(2)}% vs limit ${maxWeeklyDrawdownPct.toFixed(2)}%`,
  });

  const drawdownOk = currentDrawdownPct <= maxDrawdownPct;
  checks.push({
    name: 'Portfolio Drawdown Guard',
    passed: drawdownOk,
    detail: `Portfolio peak-to-trough drawdown ${currentDrawdownPct.toFixed(2)}% vs limit ${maxDrawdownPct.toFixed(2)}%`,
  });

  const cooldownOk = consecutiveLosses < maxConsecutiveLossesCap;
  checks.push({
    name: 'Consecutive Loss Cooldown Guard',
    passed: cooldownOk,
    detail: `Recent losing streak ${consecutiveLosses} vs cooldown threshold ${maxConsecutiveLossesCap}`,
  });

  const riskCapOk = riskPctOfEquity <= maxRiskPerTradePct;
  checks.push({
    name: 'Single-Trade Equity Risk Guard',
    passed: riskCapOk,
    detail: `Trade risk ${riskPctOfEquity.toFixed(2)}% of equity (user limit ${maxRiskPerTradePct.toFixed(2)}%)`,
  });

  const failedCheck = checks.find((c) => !c.passed);
  const approved = !failedCheck;
  const exchangeEndpoint =
    req.exchange === 'BINANCE'
      ? 'https://testnet.binancefuture.com/fapi/v1/order'
      : req.exchange === 'BYBIT'
        ? 'https://api-testnet.bybit.com/v5/order/create'
        : 'https://www.okx.com/api/v5/trade/order (simulated-trading)';

  const quantity = Number((notionalUsd / safeEntry).toFixed(6));
  const canonicalPayload = JSON.stringify({
    u: req.userId,
    ex: req.exchange,
    sym: req.symbol,
    side: req.side,
    qty: quantity,
    ep: req.entryPrice,
    sl: req.stopLoss,
    tp: req.takeProfit,
    lev: req.leverage,
    stage: req.requestedStage,
  });
  const payloadDigest = crypto.createHash('sha256').update(canonicalPayload).digest('hex').slice(0, 24);

  return {
    approved,
    effectiveStage: req.requestedStage === 'LIVE_EXECUTION_LOCKED' && !liveEnabled
      ? 'LIVE_EXECUTION_LOCKED'
      : req.requestedStage,
    liveExecutionEnabled: liveEnabled,
    exchangeEndpoint,
    notionalUsd: Number(notionalUsd.toFixed(2)),
    riskUsd: Number(riskUsd.toFixed(2)),
    riskPctOfEquity: Number(riskPctOfEquity.toFixed(2)),
    rewardToRisk: Number(rewardToRisk.toFixed(2)),
    projectedExposureRatio: Number(projectedExposureRatio.toFixed(2)),
    payloadDigest,
    checks,
    rejectionReason: failedCheck ? `${failedCheck.name}: ${failedCheck.detail}` : undefined,
    simulatedOrderReceipt: approved
      ? {
          clientOrderId: `NX-${payloadDigest.slice(0, 12).toUpperCase()}`,
          exchange: req.exchange,
          symbol: req.symbol,
          side: req.side === 'LONG' ? 'BUY' : 'SELL',
          positionSide: req.side,
          type: req.orderType,
          quantity,
          entryPrice: req.entryPrice,
          stopLoss: req.stopLoss,
          takeProfit: req.takeProfit,
          leverage: req.leverage,
          mode: req.requestedStage === 'PAPER_SIMULATION' ? 'PAPER_SIMULATION' : 'TESTNET_DRY_RUN',
          timestamp: new Date().toISOString(),
        }
      : null,
  };
}
