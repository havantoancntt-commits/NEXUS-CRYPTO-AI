import crypto from 'node:crypto';
import type { KillSwitchState } from './securityCore.ts';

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

export function isLiveExchangePermitted(): boolean {
  const flag = process.env.ENABLE_LIVE_EXCHANGE_EXECUTION?.trim().toLowerCase() === 'true';
  const hasServerKeys = Boolean(
    process.env.EXCHANGE_API_KEY?.trim() && process.env.EXCHANGE_API_SECRET?.trim(),
  );
  return flag && hasServerKeys;
}

export function getExecutionReadinessStatus(killSwitch: KillSwitchState) {
  const livePermitted = isLiveExchangePermitted();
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
        status: livePermitted && !killSwitch.enabled ? 'ARMED_SERVER_KEY' : 'LOCKED',
        description: livePermitted
          ? 'Server-side keys verified; requires Admin approval and double confirmation per order.'
          : 'Fail-closed: requires server env ENABLE_LIVE_EXCHANGE_EXECUTION=true and encrypted EXCHANGE_API_KEY/SECRET.',
      },
    ],
    killSwitchActive: killSwitch.enabled,
    liveExecutionEnabled: livePermitted,
    supportedExchanges: ['BINANCE', 'BYBIT', 'OKX'] as const,
  };
}

export function evaluateExecutionPreview(
  req: ExecutionPreviewRequest,
  killSwitch: KillSwitchState,
): ExecutionPreviewResult {
  const checks: ExecutionCheckResult[] = [];
  const liveEnabled = isLiveExchangePermitted();

  checks.push({
    name: 'Global Emergency Kill Switch',
    passed: !killSwitch.enabled,
    detail: killSwitch.enabled
      ? `Trading halted: ${killSwitch.reason || 'Manual emergency halt active'}`
      : 'No global halt active',
  });

  if (req.requestedStage === 'LIVE_EXECUTION_LOCKED' && !liveEnabled) {
    checks.push({
      name: 'Live Exchange Fail-Closed Gate',
      passed: false,
      detail: 'Live execution is locked because server exchange credentials and ENABLE_LIVE_EXCHANGE_EXECUTION=true are not provisioned.',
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

  const equity = Math.max(1, req.accountEquityUsd);
  const notionalUsd = req.marginUsd * req.leverage;
  const stopDistPct = Math.abs(req.entryPrice - req.stopLoss) / req.entryPrice;
  const rewardDistPct = Math.abs(req.takeProfit - req.entryPrice) / req.entryPrice;
  const riskUsd = notionalUsd * stopDistPct;
  const riskPctOfEquity = (riskUsd / equity) * 100;
  const rewardToRisk = stopDistPct > 0 ? rewardDistPct / stopDistPct : 0;
  const projectedExposureRatio = (req.currentOpenExposureUsd + notionalUsd) / equity;

  const slValid =
    req.side === 'LONG'
      ? req.stopLoss < req.entryPrice && req.takeProfit > req.entryPrice
      : req.stopLoss > req.entryPrice && req.takeProfit < req.entryPrice;

  checks.push({
    name: 'Stop-Loss & Take-Profit Geometry',
    passed: slValid && stopDistPct > 0.001,
    detail: slValid
      ? `Valid ${req.side} bracket (${(stopDistPct * 100).toFixed(2)}% SL distance, R:R ${rewardToRisk.toFixed(2)}:1)`
      : 'Stop-Loss and Take-Profit must lie on opposite valid sides of entry price',
  });

  const exposureOk = projectedExposureRatio <= killSwitch.maxTotalExposureRatio;
  checks.push({
    name: 'Portfolio Exposure Ceiling',
    passed: exposureOk,
    detail: `Projected gross exposure ${projectedExposureRatio.toFixed(2)}x vs max ${killSwitch.maxTotalExposureRatio.toFixed(2)}x`,
  });

  const dailyLossOk = Math.abs(req.dailyRealizedLossPct) <= killSwitch.maxDailyLossPct;
  checks.push({
    name: 'Daily Loss Circuit Breaker',
    passed: dailyLossOk,
    detail: `Daily loss ${Math.abs(req.dailyRealizedLossPct).toFixed(2)}% vs limit ${killSwitch.maxDailyLossPct.toFixed(2)}%`,
  });

  const riskCapOk = riskPctOfEquity <= 5.0;
  checks.push({
    name: 'Single-Trade Equity Risk Guard',
    passed: riskCapOk,
    detail: `Trade risk ${riskPctOfEquity.toFixed(2)}% of equity (max institutional cap 5.00%)`,
  });

  const failedCheck = checks.find((c) => !c.passed);
  const approved = !failedCheck;
  const exchangeEndpoint =
    req.exchange === 'BINANCE'
      ? 'https://testnet.binancefuture.com/fapi/v1/order'
      : req.exchange === 'BYBIT'
        ? 'https://api-testnet.bybit.com/v5/order/create'
        : 'https://www.okx.com/api/v5/trade/order (simulated-trading)';

  const quantity = Number((notionalUsd / req.entryPrice).toFixed(6));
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
