/**
 * NEXUS-CRYPTO-AI — Real Exchange Testnet Connectors (Binance Testnet, Bybit V5 Testnet, OKX Demo Trading)
 *
 * Security & Honesty Rules:
 * - Server-side credentials ONLY (never serialized or returned to frontend clients).
 * - Never fakes an exchange-generated order ID if Testnet credentials are absent.
 * - Marks unprovisioned connectors as `IMPLEMENTED_NOT_LIVE_VERIFIED`.
 * - Live real-money exchange execution stays fail-closed unless explicitly implemented & authorized.
 */

import crypto from 'node:crypto';
import type {
  ExecutionPreviewRequest,
  LiveExecutionStateMachine,
  LiveOrderLifecycleRecord,
} from './exchangeExecutionService.ts';
import type { KillSwitchState } from './securityCore.ts';
import { evaluateExecutionPreview, globalLiveExecutionStateMachine } from './exchangeExecutionService.ts';

export type SupportedTestnetExchange = 'BINANCE' | 'BYBIT' | 'OKX';

export interface TestnetVenueCredentials {
  exchange: SupportedTestnetExchange;
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export interface TestnetSymbolFilter {
  symbol: string;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotionalUsd: number;
}

export interface TestnetOrderSubmitInput {
  userId: string;
  actorRole: 'ADMIN' | 'TRADER';
  exchange: SupportedTestnetExchange;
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
  dataQualityStatus?: 'FRESH' | 'LIVE' | 'STALE' | 'ERROR';
  isIntegrityVerified?: boolean;
  freshnessSec?: number;
  idempotencyKey: string;
}

export interface NormalizedTestnetOrderResult {
  ok: boolean;
  venueStatus: 'LIVE_VERIFIED' | 'IMPLEMENTED_NOT_LIVE_VERIFIED' | 'REJECTED_RISK' | 'EXCHANGE_ERROR';
  exchange: SupportedTestnetExchange;
  environment: 'TESTNET_DEMO';
  exchangeOrderId: string | null;
  clientOrderId: string;
  symbol: string;
  status: 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED' | 'UNCONFIGURED';
  requestedQty: number;
  executedQty: number;
  avgFillPrice: number | null;
  clockSkewMs: number;
  httpStatus: number;
  message: string;
  record?: LiveOrderLifecycleRecord;
}

export const TESTNET_BASE_URLS: Record<SupportedTestnetExchange, string> = {
  BINANCE: 'https://testnet.binancefuture.com',
  BYBIT: 'https://api-testnet.bybit.com',
  OKX: 'https://www.okx.com',
};

const DEFAULT_FILTERS: Record<string, TestnetSymbolFilter> = {
  BTCUSDT: { symbol: 'BTCUSDT', tickSize: 0.1, stepSize: 0.001, minQty: 0.001, minNotionalUsd: 5 },
  ETHUSDT: { symbol: 'ETHUSDT', tickSize: 0.01, stepSize: 0.001, minQty: 0.001, minNotionalUsd: 5 },
  SOLUSDT: { symbol: 'SOLUSDT', tickSize: 0.001, stepSize: 0.01, minQty: 0.01, minNotionalUsd: 5 },
};

function readEnv(key: string): string {
  return typeof process !== 'undefined' && process?.env ? String(process.env[key] || '').trim() : '';
}

export function getTestnetVenueCredentials(
  exchange: SupportedTestnetExchange
): TestnetVenueCredentials | null {
  if (exchange === 'BINANCE') {
    const apiKey = readEnv('BINANCE_TESTNET_API_KEY');
    const apiSecret = readEnv('BINANCE_TESTNET_API_SECRET');
    return apiKey && apiSecret ? { exchange, apiKey, apiSecret } : null;
  }
  if (exchange === 'BYBIT') {
    const apiKey = readEnv('BYBIT_TESTNET_API_KEY');
    const apiSecret = readEnv('BYBIT_TESTNET_API_SECRET');
    return apiKey && apiSecret ? { exchange, apiKey, apiSecret } : null;
  }
  const apiKey = readEnv('OKX_DEMO_API_KEY');
  const apiSecret = readEnv('OKX_DEMO_API_SECRET');
  const passphrase = readEnv('OKX_DEMO_PASSPHRASE');
  return apiKey && apiSecret && passphrase ? { exchange, apiKey, apiSecret, passphrase } : null;
}

export function getTestnetConnectorsStatus() {
  const venues: SupportedTestnetExchange[] = ['BINANCE', 'BYBIT', 'OKX'];
  return venues.map((exchange) => {
    const creds = getTestnetVenueCredentials(exchange);
    return {
      exchange,
      environment: exchange === 'OKX' ? 'DEMO_TRADING' : 'TESTNET',
      baseUrl: TESTNET_BASE_URLS[exchange],
      configured: Boolean(creds),
      status: creds ? 'CONFIGURED' : 'IMPLEMENTED_NOT_LIVE_VERIFIED',
    };
  });
}

export function normalizeExchangeSymbol(symbol: string, exchange: SupportedTestnetExchange): string {
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (exchange === 'OKX') {
    if (clean.endsWith('USDT')) {
      return `${clean.slice(0, -4)}-USDT-SWAP`;
    }
    return clean;
  }
  return clean;
}

export function quantizeToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(step) || step <= 0) return Number(value.toFixed(6));
  const decimals = step.toString().includes('.') ? step.toString().split('.')[1].length : 0;
  const quantized = Math.floor(value / step) * step;
  return Number(quantized.toFixed(Math.min(8, decimals)));
}

export function getSymbolFilter(symbol: string): TestnetSymbolFilter {
  const upper = symbol.trim().toUpperCase();
  return (
    DEFAULT_FILTERS[upper] || {
      symbol: upper,
      tickSize: 0.0001,
      stepSize: 0.01,
      minQty: 0.01,
      minNotionalUsd: 5,
    }
  );
}

export function signBinanceTestnetQuery(queryParams: Record<string, string | number>, apiSecret: string): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    search.set(k, String(v));
  }
  const qs = search.toString();
  const sig = crypto.createHmac('sha256', apiSecret).update(qs).digest('hex');
  return `${qs}&signature=${sig}`;
}

export function signBybitV5Payload(input: {
  timestampMs: number;
  apiKey: string;
  recvWindowMs: number;
  payload: string;
  apiSecret: string;
}): string {
  const prehash = `${input.timestampMs}${input.apiKey}${input.recvWindowMs}${input.payload}`;
  return crypto.createHmac('sha256', input.apiSecret).update(prehash).digest('hex');
}

export function signOkxDemoRequest(input: {
  isoTimestamp: string;
  method: 'GET' | 'POST' | 'DELETE';
  requestPath: string;
  body?: string;
  apiSecret: string;
}): string {
  const prehash = `${input.isoTimestamp}${input.method}${input.requestPath}${input.body || ''}`;
  return crypto.createHmac('sha256', input.apiSecret).update(prehash).digest('base64');
}

export function normalizeExchangeError(exchange: SupportedTestnetExchange, rawBody: string, status: number): string {
  const cleaned = rawBody
    .replace(/\b(apikey|signature|secret|passphrase|OK-ACCESS-SIGN|X-MBX-APIKEY)[=:]\s*[^\s,"}]+/gi, '$1=[REDACTED]')
    .slice(0, 220);
  try {
    const parsed = JSON.parse(rawBody) as { msg?: string; retMsg?: string; code?: number | string };
    const msg = parsed.msg || parsed.retMsg;
    if (msg) {
      return `${exchange} Testnet rejected (HTTP ${status}, code=${parsed.code ?? 'n/a'}): ${msg}`;
    }
  } catch {
    // fallback to cleaned text
  }
  return `${exchange} Testnet HTTP ${status}: ${cleaned || 'Unknown exchange error'}`;
}

async function fetchJsonTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 5000
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text().catch(() => '');
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

export async function synchronizeExchangeClock(
  exchange: SupportedTestnetExchange,
  localNowMs = Date.now()
): Promise<{ serverTimeMs: number; skewMs: number }> {
  try {
    if (exchange === 'BINANCE') {
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BINANCE}/fapi/v1/time`, { method: 'GET' }, 3000);
      if (res.status === 200) {
        const parsed = JSON.parse(res.text) as { serverTime?: number };
        if (typeof parsed.serverTime === 'number' && Number.isFinite(parsed.serverTime)) {
          return { serverTimeMs: parsed.serverTime, skewMs: parsed.serverTime - localNowMs };
        }
      }
    } else if (exchange === 'BYBIT') {
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BYBIT}/v5/market/time`, { method: 'GET' }, 3000);
      if (res.status === 200) {
        const parsed = JSON.parse(res.text) as { result?: { timeNano?: string; timeSecond?: string } };
        const sec = Number(parsed.result?.timeSecond);
        if (Number.isFinite(sec) && sec > 0) {
          const srvMs = sec * 1000;
          return { serverTimeMs: srvMs, skewMs: srvMs - localNowMs };
        }
      }
    } else {
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.OKX}/api/v5/public/time`, { method: 'GET' }, 3000);
      if (res.status === 200) {
        const parsed = JSON.parse(res.text) as { data?: Array<{ ts?: string }> };
        const ts = Number(parsed.data?.[0]?.ts);
        if (Number.isFinite(ts) && ts > 0) {
          return { serverTimeMs: ts, skewMs: ts - localNowMs };
        }
      }
    }
  } catch {
    // Fallback cleanly with 0 skew when public time ping fails offline
  }
  return { serverTimeMs: localNowMs, skewMs: 0 };
}

export async function submitTestnetOrder(
  input: TestnetOrderSubmitInput,
  killSwitch: KillSwitchState,
  opts: {
    machine?: LiveExecutionStateMachine;
    credentialsOverride?: TestnetVenueCredentials | null;
    maxClockSkewMs?: number;
  } = {}
): Promise<NormalizedTestnetOrderResult> {
  const machine = opts.machine ?? globalLiveExecutionStateMachine;
  const maxSkewMs = opts.maxClockSkewMs ?? 5000;

  const previewReq: ExecutionPreviewRequest = {
    ...input,
    requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
  };
  const preview = evaluateExecutionPreview(previewReq, killSwitch);
  const clientOrderId = `NX-${preview.payloadDigest.slice(0, 12).toUpperCase()}`;

  if (!preview.approved) {
    return {
      ok: false,
      venueStatus: 'REJECTED_RISK',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId,
      symbol: input.symbol.toUpperCase(),
      status: 'REJECTED',
      requestedQty: 0,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: 0,
      httpStatus: 400,
      message: preview.rejectionReason || 'Blocked by pre-trade risk gate.',
    };
  }

  const filter = getSymbolFilter(input.symbol);
  const rawQty = (input.marginUsd * input.leverage) / input.entryPrice;
  const quantizedQty = quantizeToStep(rawQty, filter.stepSize);
  const quantizedPrice = quantizeToStep(input.entryPrice, filter.tickSize);
  const notionalUsd = quantizedQty * (input.orderType === 'LIMIT' ? quantizedPrice : input.entryPrice);

  if (quantizedQty < filter.minQty || notionalUsd < filter.minNotionalUsd) {
    return {
      ok: false,
      venueStatus: 'REJECTED_RISK',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId,
      symbol: filter.symbol,
      status: 'REJECTED',
      requestedQty: quantizedQty,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: 0,
      httpStatus: 400,
      message: `Quantity ${quantizedQty} or notional $${notionalUsd.toFixed(2)} violates ${input.exchange} min filter (minQty=${filter.minQty}, minNotional=$${filter.minNotionalUsd}).`,
    };
  }

  const creds =
    opts.credentialsOverride !== undefined
      ? opts.credentialsOverride
      : getTestnetVenueCredentials(input.exchange);

  if (!creds) {
    return {
      ok: false,
      venueStatus: 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId,
      symbol: filter.symbol,
      status: 'UNCONFIGURED',
      requestedQty: quantizedQty,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: 0,
      httpStatus: 424,
      message: `${input.exchange} Testnet credentials are not provisioned on the server (IMPLEMENTED_NOT_LIVE_VERIFIED). Real Testnet orders are never fabricated.`,
    };
  }

  // Check idempotent duplicate submission first
  const existing = machine.getByIdempotencyKey(input.userId, input.idempotencyKey);
  if (existing && existing.exchangeOrderId) {
    return {
      ok: true,
      venueStatus: 'LIVE_VERIFIED',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: existing.exchangeOrderId,
      clientOrderId,
      symbol: filter.symbol,
      status: existing.state === 'FILLED' ? 'FILLED' : existing.state === 'PARTIALLY_FILLED' ? 'PARTIALLY_FILLED' : 'NEW',
      requestedQty: existing.quantity,
      executedQty: existing.executedQty,
      avgFillPrice: existing.avgFillPrice,
      clockSkewMs: 0,
      httpStatus: 200,
      message: 'Idempotent replay: existing Testnet order matched.',
      record: existing,
    };
  }

  const clock = await synchronizeExchangeClock(input.exchange);
  if (Math.abs(clock.skewMs) > maxSkewMs) {
    return {
      ok: false,
      venueStatus: 'EXCHANGE_ERROR',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId,
      symbol: filter.symbol,
      status: 'REJECTED',
      requestedQty: quantizedQty,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: clock.skewMs,
      httpStatus: 409,
      message: `Clock skew ${clock.skewMs}ms exceeds +/-${maxSkewMs}ms tolerance for signed ${input.exchange} requests.`,
    };
  }

  const record = machine.createOrder(
    {
      ...previewReq,
      idempotencyKey: input.idempotencyKey,
      actorUserId: input.userId,
    },
    clock.serverTimeMs
  );
  machine.transition(record.executionId, 'VALIDATED', {
    actorUserId: input.userId,
    reason: 'Precision filters & pre-trade risk gate passed',
  });
  machine.transition(record.executionId, 'AUTHORIZED', {
    actorUserId: input.userId,
    reason: `Testnet server credentials authorized for ${input.exchange}`,
  });
  machine.transition(record.executionId, 'SUBMITTED', {
    actorUserId: input.userId,
    reason: `Sending signed order ${clientOrderId} to ${input.exchange} Testnet`,
  });

  const recvWindow = 5000;
  const venueSymbol = normalizeExchangeSymbol(filter.symbol, input.exchange);
  const orderSide = input.side === 'LONG' ? 'BUY' : 'SELL';

  try {
    let exchangeOrderId = '';
    let executedQty = 0;
    let avgFillPrice: number | null = null;
    let status: NormalizedTestnetOrderResult['status'] = 'NEW';

    if (input.exchange === 'BINANCE') {
      const signedQs = signBinanceTestnetQuery(
        {
          symbol: venueSymbol,
          side: orderSide,
          type: input.orderType,
          quantity: quantizedQty,
          ...(input.orderType === 'LIMIT' ? { price: quantizedPrice, timeInForce: 'GTC' } : {}),
          newClientOrderId: clientOrderId,
          recvWindow,
          timestamp: clock.serverTimeMs,
        },
        creds.apiSecret
      );
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BINANCE}/fapi/v1/order?${signedQs}`, {
        method: 'POST',
        headers: { 'X-MBX-APIKEY': creds.apiKey },
      });
      if (res.status < 200 || res.status >= 300) {
        const errMsg = normalizeExchangeError('BINANCE', res.text, res.status);
        machine.transition(record.executionId, 'REJECTED', { actorUserId: input.userId, reason: errMsg });
        return {
          ok: false,
          venueStatus: 'EXCHANGE_ERROR',
          exchange: 'BINANCE',
          environment: 'TESTNET_DEMO',
          exchangeOrderId: null,
          clientOrderId,
          symbol: filter.symbol,
          status: 'REJECTED',
          requestedQty: quantizedQty,
          executedQty: 0,
          avgFillPrice: null,
          clockSkewMs: clock.skewMs,
          httpStatus: res.status,
          message: errMsg,
          record,
        };
      }
      const data = JSON.parse(res.text) as {
        orderId?: number | string;
        executedQty?: string;
        avgPrice?: string;
        status?: string;
      };
      exchangeOrderId = String(data.orderId ?? '');
      executedQty = Number(data.executedQty || 0);
      avgFillPrice = Number(data.avgPrice) > 0 ? Number(data.avgPrice) : null;
      status =
        data.status === 'FILLED' ? 'FILLED' : data.status === 'PARTIALLY_FILLED' ? 'PARTIALLY_FILLED' : 'NEW';
    } else if (input.exchange === 'BYBIT') {
      const payloadObj: Record<string, unknown> = {
        category: 'linear',
        symbol: venueSymbol,
        side: input.side === 'LONG' ? 'Buy' : 'Sell',
        orderType: input.orderType === 'MARKET' ? 'Market' : 'Limit',
        qty: String(quantizedQty),
        ...(input.orderType === 'LIMIT' ? { price: String(quantizedPrice) } : {}),
        orderLinkId: clientOrderId,
      };
      const bodyStr = JSON.stringify(payloadObj);
      const sign = signBybitV5Payload({
        timestampMs: clock.serverTimeMs,
        apiKey: creds.apiKey,
        recvWindowMs: recvWindow,
        payload: bodyStr,
        apiSecret: creds.apiSecret,
      });
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BYBIT}/v5/order/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BAPI-API-KEY': creds.apiKey,
          'X-BAPI-SIGN': sign,
          'X-BAPI-TIMESTAMP': String(clock.serverTimeMs),
          'X-BAPI-RECV-WINDOW': String(recvWindow),
        },
        body: bodyStr,
      });
      const data = JSON.parse(res.text || '{}') as {
        retCode?: number;
        retMsg?: string;
        result?: { orderId?: string };
      };
      if (res.status < 200 || res.status >= 300 || (data.retCode !== undefined && data.retCode !== 0)) {
        const errMsg = normalizeExchangeError('BYBIT', res.text, res.status);
        machine.transition(record.executionId, 'REJECTED', { actorUserId: input.userId, reason: errMsg });
        return {
          ok: false,
          venueStatus: 'EXCHANGE_ERROR',
          exchange: 'BYBIT',
          environment: 'TESTNET_DEMO',
          exchangeOrderId: null,
          clientOrderId,
          symbol: filter.symbol,
          status: 'REJECTED',
          requestedQty: quantizedQty,
          executedQty: 0,
          avgFillPrice: null,
          clockSkewMs: clock.skewMs,
          httpStatus: res.status >= 400 ? res.status : 400,
          message: errMsg,
          record,
        };
      }
      exchangeOrderId = String(data.result?.orderId ?? '');
      status = 'NEW';
    } else {
      const isoTs = new Date(clock.serverTimeMs).toISOString();
      const requestPath = '/api/v5/trade/order';
      const bodyStr = JSON.stringify({
        instId: venueSymbol,
        tdMode: 'isolated',
        side: input.side === 'LONG' ? 'buy' : 'sell',
        ordType: input.orderType === 'MARKET' ? 'market' : 'limit',
        sz: String(quantizedQty),
        ...(input.orderType === 'LIMIT' ? { px: String(quantizedPrice) } : {}),
        clOrdId: clientOrderId.replace(/[^A-Za-z0-9]/g, '').slice(0, 32),
      });
      const sign = signOkxDemoRequest({
        isoTimestamp: isoTs,
        method: 'POST',
        requestPath,
        body: bodyStr,
        apiSecret: creds.apiSecret,
      });
      const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.OKX}${requestPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'OK-ACCESS-KEY': creds.apiKey,
          'OK-ACCESS-SIGN': sign,
          'OK-ACCESS-TIMESTAMP': isoTs,
          'OK-ACCESS-PASSPHRASE': creds.passphrase || '',
          'x-simulated-trading': '1',
        },
        body: bodyStr,
      });
      const data = JSON.parse(res.text || '{}') as {
        code?: string;
        data?: Array<{ ordId?: string; sCode?: string; sMsg?: string }>;
      };
      const firstRow = data.data?.[0];
      if (res.status < 200 || res.status >= 300 || (data.code && data.code !== '0') || (firstRow?.sCode && firstRow.sCode !== '0')) {
        const errMsg = normalizeExchangeError('OKX', res.text, res.status);
        machine.transition(record.executionId, 'REJECTED', { actorUserId: input.userId, reason: errMsg });
        return {
          ok: false,
          venueStatus: 'EXCHANGE_ERROR',
          exchange: 'OKX',
          environment: 'TESTNET_DEMO',
          exchangeOrderId: null,
          clientOrderId,
          symbol: filter.symbol,
          status: 'REJECTED',
          requestedQty: quantizedQty,
          executedQty: 0,
          avgFillPrice: null,
          clockSkewMs: clock.skewMs,
          httpStatus: res.status >= 400 ? res.status : 400,
          message: errMsg,
          record,
        };
      }
      exchangeOrderId = String(firstRow?.ordId ?? '');
      status = 'NEW';
    }

    if (!exchangeOrderId) {
      machine.transition(record.executionId, 'FAILED', {
        actorUserId: input.userId,
        reason: `${input.exchange} Testnet response missing exchange order ID`,
      });
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: input.exchange,
        environment: 'TESTNET_DEMO',
        exchangeOrderId: null,
        clientOrderId,
        symbol: filter.symbol,
        status: 'REJECTED',
        requestedQty: quantizedQty,
        executedQty: 0,
        avgFillPrice: null,
        clockSkewMs: clock.skewMs,
        httpStatus: 502,
        message: `${input.exchange} Testnet did not return an exchange-generated order ID.`,
        record,
      };
    }

    // Strict lifecycle rule: SUBMITTED -> ACKNOWLEDGED first, never directly to FILLED
    machine.transition(record.executionId, 'ACKNOWLEDGED', {
      actorUserId: input.userId,
      exchangeOrderId,
      reason: `Order accepted by ${input.exchange} Testnet (orderId=${exchangeOrderId})`,
    });

    if ((status === 'FILLED' || status === 'PARTIALLY_FILLED') && executedQty > 0 && avgFillPrice && avgFillPrice > 0) {
      machine.transition(record.executionId, status, {
        actorUserId: input.userId,
        exchangeOrderId,
        reason: `Verified Testnet execution (${status})`,
        fillConfirmation: {
          verifiedByExchangePoll: true,
          executedQty,
          avgFillPrice,
          exchangeOrderId,
        },
      });
    }

    return {
      ok: true,
      venueStatus: 'LIVE_VERIFIED',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId,
      clientOrderId,
      symbol: filter.symbol,
      status,
      requestedQty: quantizedQty,
      executedQty,
      avgFillPrice,
      clockSkewMs: clock.skewMs,
      httpStatus: 200,
      message: `${input.exchange} Testnet order ${exchangeOrderId} acknowledged (${status}).`,
      record,
    };
  } catch (err) {
    const errMsg = normalizeExchangeError(
      input.exchange,
      err instanceof Error ? err.message : 'Network timeout',
      504
    );
    machine.transition(record.executionId, 'FAILED', {
      actorUserId: input.userId,
      reason: errMsg,
    });
    return {
      ok: false,
      venueStatus: 'EXCHANGE_ERROR',
      exchange: input.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId,
      symbol: filter.symbol,
      status: 'REJECTED',
      requestedQty: quantizedQty,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: clock.skewMs,
      httpStatus: 504,
      message: errMsg,
      record,
    };
  }
}

export async function pollTestnetOrderStatus(
  executionId: string,
  actorUserId: string,
  opts: {
    machine?: LiveExecutionStateMachine;
    credentialsOverride?: TestnetVenueCredentials | null;
  } = {}
): Promise<NormalizedTestnetOrderResult> {
  const machine = opts.machine ?? globalLiveExecutionStateMachine;
  const rec = machine.getById(executionId);
  if (!rec) {
    return {
      ok: false,
      venueStatus: 'EXCHANGE_ERROR',
      exchange: 'BINANCE',
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId: '',
      symbol: '',
      status: 'REJECTED',
      requestedQty: 0,
      executedQty: 0,
      avgFillPrice: null,
      clockSkewMs: 0,
      httpStatus: 404,
      message: 'Execution order record not found.',
    };
  }
  if (!rec.exchangeOrderId) {
    return {
      ok: false,
      venueStatus: 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      exchange: rec.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: 'UNCONFIGURED',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: 0,
      httpStatus: 409,
      message: 'No exchangeOrderId recorded for polling.',
      record: rec,
    };
  }
  const creds =
    opts.credentialsOverride !== undefined
      ? opts.credentialsOverride
      : getTestnetVenueCredentials(rec.exchange);
  if (!creds) {
    return {
      ok: false,
      venueStatus: 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      exchange: rec.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: rec.exchangeOrderId,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: 'UNCONFIGURED',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: 0,
      httpStatus: 424,
      message: `${rec.exchange} Testnet credentials missing on server.`,
      record: rec,
    };
  }

  const clock = await synchronizeExchangeClock(rec.exchange);
  const venueSymbol = normalizeExchangeSymbol(rec.symbol, rec.exchange);

  if (rec.exchange === 'BINANCE') {
    const qs = signBinanceTestnetQuery(
      { symbol: venueSymbol, orderId: rec.exchangeOrderId, recvWindow: 5000, timestamp: clock.serverTimeMs },
      creds.apiSecret
    );
    const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BINANCE}/fapi/v1/order?${qs}`, {
      method: 'GET',
      headers: { 'X-MBX-APIKEY': creds.apiKey },
    });
    if (res.status !== 200) {
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: 'BINANCE',
        environment: 'TESTNET_DEMO',
        exchangeOrderId: rec.exchangeOrderId,
        clientOrderId: rec.idempotencyKey,
        symbol: rec.symbol,
        status: 'REJECTED',
        requestedQty: rec.quantity,
        executedQty: rec.executedQty,
        avgFillPrice: rec.avgFillPrice,
        clockSkewMs: clock.skewMs,
        httpStatus: res.status,
        message: normalizeExchangeError('BINANCE', res.text, res.status),
        record: rec,
      };
    }
    const data = JSON.parse(res.text) as { status?: string; executedQty?: string; avgPrice?: string };
    const execQty = Number(data.executedQty || 0);
    const avgPx = Number(data.avgPrice || 0);
    const nextState =
      data.status === 'FILLED'
        ? 'FILLED'
        : data.status === 'PARTIALLY_FILLED'
          ? 'PARTIALLY_FILLED'
          : data.status === 'CANCELED'
            ? 'CANCELED'
            : null;
    if (
      nextState &&
      rec.state !== nextState &&
      (nextState === 'CANCELED' || (execQty > 0 && avgPx > 0))
    ) {
      machine.transition(rec.executionId, nextState, {
        actorUserId,
        exchangeOrderId: rec.exchangeOrderId,
        reason: `Reconciled from BINANCE Testnet poll (${data.status})`,
        fillConfirmation:
          nextState === 'FILLED' || nextState === 'PARTIALLY_FILLED'
            ? { verifiedByExchangePoll: true, executedQty: execQty, avgFillPrice: avgPx, exchangeOrderId: rec.exchangeOrderId }
            : undefined,
      });
    }
    return {
      ok: true,
      venueStatus: 'LIVE_VERIFIED',
      exchange: 'BINANCE',
      environment: 'TESTNET_DEMO',
      exchangeOrderId: rec.exchangeOrderId,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: nextState ?? 'NEW',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: clock.skewMs,
      httpStatus: 200,
      message: `BINANCE Testnet order ${rec.exchangeOrderId} status=${data.status}`,
      record: rec,
    };
  }

  if (rec.exchange === 'BYBIT') {
    const query = `category=linear&symbol=${venueSymbol}&orderId=${encodeURIComponent(rec.exchangeOrderId)}`;
    const sign = signBybitV5Payload({
      timestampMs: clock.serverTimeMs,
      apiKey: creds.apiKey,
      recvWindowMs: 5000,
      payload: query,
      apiSecret: creds.apiSecret,
    });
    const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BYBIT}/v5/order/realtime?${query}`, {
      method: 'GET',
      headers: {
        'X-BAPI-API-KEY': creds.apiKey,
        'X-BAPI-SIGN': sign,
        'X-BAPI-TIMESTAMP': String(clock.serverTimeMs),
        'X-BAPI-RECV-WINDOW': '5000',
      },
    });
    const data = JSON.parse(res.text || '{}') as {
      retCode?: number;
      result?: { list?: Array<{ orderStatus?: string; cumExecQty?: string; avgPrice?: string }> };
    };
    const row = data.result?.list?.[0];
    if (res.status !== 200 || data.retCode !== 0 || !row) {
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: 'BYBIT',
        environment: 'TESTNET_DEMO',
        exchangeOrderId: rec.exchangeOrderId,
        clientOrderId: rec.idempotencyKey,
        symbol: rec.symbol,
        status: 'REJECTED',
        requestedQty: rec.quantity,
        executedQty: rec.executedQty,
        avgFillPrice: rec.avgFillPrice,
        clockSkewMs: clock.skewMs,
        httpStatus: res.status >= 400 ? res.status : 400,
        message: normalizeExchangeError('BYBIT', res.text, res.status),
        record: rec,
      };
    }
    const execQty = Number(row.cumExecQty || 0);
    const avgPx = Number(row.avgPrice || 0);
    const nextState =
      row.orderStatus === 'Filled'
        ? 'FILLED'
        : row.orderStatus === 'PartiallyFilled'
          ? 'PARTIALLY_FILLED'
          : row.orderStatus === 'Cancelled'
            ? 'CANCELED'
            : null;
    if (nextState && rec.state !== nextState && (nextState === 'CANCELED' || (execQty > 0 && avgPx > 0))) {
      machine.transition(rec.executionId, nextState, {
        actorUserId,
        exchangeOrderId: rec.exchangeOrderId,
        reason: `Reconciled from BYBIT Testnet poll (${row.orderStatus})`,
        fillConfirmation:
          nextState === 'FILLED' || nextState === 'PARTIALLY_FILLED'
            ? { verifiedByExchangePoll: true, executedQty: execQty, avgFillPrice: avgPx, exchangeOrderId: rec.exchangeOrderId }
            : undefined,
      });
    }
    return {
      ok: true,
      venueStatus: 'LIVE_VERIFIED',
      exchange: 'BYBIT',
      environment: 'TESTNET_DEMO',
      exchangeOrderId: rec.exchangeOrderId,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: nextState ?? 'NEW',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: clock.skewMs,
      httpStatus: 200,
      message: `BYBIT Testnet order ${rec.exchangeOrderId} status=${row.orderStatus}`,
      record: rec,
    };
  }

  // OKX Demo poll
  const isoTs = new Date(clock.serverTimeMs).toISOString();
  const requestPath = `/api/v5/trade/order?instId=${encodeURIComponent(venueSymbol)}&ordId=${encodeURIComponent(rec.exchangeOrderId)}`;
  const sign = signOkxDemoRequest({
    isoTimestamp: isoTs,
    method: 'GET',
    requestPath,
    apiSecret: creds.apiSecret,
  });
  const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.OKX}${requestPath}`, {
    method: 'GET',
    headers: {
      'OK-ACCESS-KEY': creds.apiKey,
      'OK-ACCESS-SIGN': sign,
      'OK-ACCESS-TIMESTAMP': isoTs,
      'OK-ACCESS-PASSPHRASE': creds.passphrase || '',
      'x-simulated-trading': '1',
    },
  });
  const data = JSON.parse(res.text || '{}') as {
    code?: string;
    data?: Array<{ state?: string; accFillSz?: string; avgPx?: string }>;
  };
  const okxRow = data.data?.[0];
  if (res.status !== 200 || data.code !== '0' || !okxRow) {
    return {
      ok: false,
      venueStatus: 'EXCHANGE_ERROR',
      exchange: 'OKX',
      environment: 'TESTNET_DEMO',
      exchangeOrderId: rec.exchangeOrderId,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: 'REJECTED',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: clock.skewMs,
      httpStatus: res.status >= 400 ? res.status : 400,
      message: normalizeExchangeError('OKX', res.text, res.status),
      record: rec,
    };
  }
  const execQty = Number(okxRow.accFillSz || 0);
  const avgPx = Number(okxRow.avgPx || 0);
  const nextState =
    okxRow.state === 'filled'
      ? 'FILLED'
      : okxRow.state === 'partially_filled'
        ? 'PARTIALLY_FILLED'
        : okxRow.state === 'canceled'
          ? 'CANCELED'
          : null;
  if (nextState && rec.state !== nextState && (nextState === 'CANCELED' || (execQty > 0 && avgPx > 0))) {
    machine.transition(rec.executionId, nextState, {
      actorUserId,
      exchangeOrderId: rec.exchangeOrderId,
      reason: `Reconciled from OKX Demo poll (${okxRow.state})`,
      fillConfirmation:
        nextState === 'FILLED' || nextState === 'PARTIALLY_FILLED'
          ? { verifiedByExchangePoll: true, executedQty: execQty, avgFillPrice: avgPx, exchangeOrderId: rec.exchangeOrderId }
          : undefined,
    });
  }
  return {
    ok: true,
    venueStatus: 'LIVE_VERIFIED',
    exchange: 'OKX',
    environment: 'TESTNET_DEMO',
    exchangeOrderId: rec.exchangeOrderId,
    clientOrderId: rec.idempotencyKey,
    symbol: rec.symbol,
    status: nextState ?? 'NEW',
    requestedQty: rec.quantity,
    executedQty: rec.executedQty,
    avgFillPrice: rec.avgFillPrice,
    clockSkewMs: clock.skewMs,
    httpStatus: 200,
    message: `OKX Demo order ${rec.exchangeOrderId} status=${okxRow.state}`,
    record: rec,
  };
}

export async function cancelTestnetOrder(
  executionId: string,
  actorUserId: string,
  opts: {
    machine?: LiveExecutionStateMachine;
    credentialsOverride?: TestnetVenueCredentials | null;
  } = {}
): Promise<NormalizedTestnetOrderResult> {
  const machine = opts.machine ?? globalLiveExecutionStateMachine;
  const rec = machine.getById(executionId);
  if (!rec || !rec.exchangeOrderId) {
    return {
      ok: false,
      venueStatus: 'EXCHANGE_ERROR',
      exchange: rec?.exchange ?? 'BINANCE',
      environment: 'TESTNET_DEMO',
      exchangeOrderId: null,
      clientOrderId: rec?.idempotencyKey ?? '',
      symbol: rec?.symbol ?? '',
      status: 'REJECTED',
      requestedQty: rec?.quantity ?? 0,
      executedQty: rec?.executedQty ?? 0,
      avgFillPrice: rec?.avgFillPrice ?? null,
      clockSkewMs: 0,
      httpStatus: 404,
      message: 'Testnet order record or exchangeOrderId not found.',
    };
  }
  const creds =
    opts.credentialsOverride !== undefined
      ? opts.credentialsOverride
      : getTestnetVenueCredentials(rec.exchange);
  if (!creds) {
    return {
      ok: false,
      venueStatus: 'IMPLEMENTED_NOT_LIVE_VERIFIED',
      exchange: rec.exchange,
      environment: 'TESTNET_DEMO',
      exchangeOrderId: rec.exchangeOrderId,
      clientOrderId: rec.idempotencyKey,
      symbol: rec.symbol,
      status: 'UNCONFIGURED',
      requestedQty: rec.quantity,
      executedQty: rec.executedQty,
      avgFillPrice: rec.avgFillPrice,
      clockSkewMs: 0,
      httpStatus: 424,
      message: `${rec.exchange} Testnet credentials missing on server.`,
      record: rec,
    };
  }

  const clock = await synchronizeExchangeClock(rec.exchange);
  const venueSymbol = normalizeExchangeSymbol(rec.symbol, rec.exchange);

  if (rec.exchange === 'BINANCE') {
    const qs = signBinanceTestnetQuery(
      { symbol: venueSymbol, orderId: rec.exchangeOrderId, recvWindow: 5000, timestamp: clock.serverTimeMs },
      creds.apiSecret
    );
    const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BINANCE}/fapi/v1/order?${qs}`, {
      method: 'DELETE',
      headers: { 'X-MBX-APIKEY': creds.apiKey },
    });
    if (res.status !== 200) {
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: 'BINANCE',
        environment: 'TESTNET_DEMO',
        exchangeOrderId: rec.exchangeOrderId,
        clientOrderId: rec.idempotencyKey,
        symbol: rec.symbol,
        status: 'REJECTED',
        requestedQty: rec.quantity,
        executedQty: rec.executedQty,
        avgFillPrice: rec.avgFillPrice,
        clockSkewMs: clock.skewMs,
        httpStatus: res.status,
        message: normalizeExchangeError('BINANCE', res.text, res.status),
        record: rec,
      };
    }
  } else if (rec.exchange === 'BYBIT') {
    const bodyStr = JSON.stringify({ category: 'linear', symbol: venueSymbol, orderId: rec.exchangeOrderId });
    const sign = signBybitV5Payload({
      timestampMs: clock.serverTimeMs,
      apiKey: creds.apiKey,
      recvWindowMs: 5000,
      payload: bodyStr,
      apiSecret: creds.apiSecret,
    });
    const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.BYBIT}/v5/order/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BAPI-API-KEY': creds.apiKey,
        'X-BAPI-SIGN': sign,
        'X-BAPI-TIMESTAMP': String(clock.serverTimeMs),
        'X-BAPI-RECV-WINDOW': '5000',
      },
      body: bodyStr,
    });
    const parsed = JSON.parse(res.text || '{}') as { retCode?: number };
    if (res.status !== 200 || (parsed.retCode !== undefined && parsed.retCode !== 0)) {
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: 'BYBIT',
        environment: 'TESTNET_DEMO',
        exchangeOrderId: rec.exchangeOrderId,
        clientOrderId: rec.idempotencyKey,
        symbol: rec.symbol,
        status: 'REJECTED',
        requestedQty: rec.quantity,
        executedQty: rec.executedQty,
        avgFillPrice: rec.avgFillPrice,
        clockSkewMs: clock.skewMs,
        httpStatus: res.status >= 400 ? res.status : 400,
        message: normalizeExchangeError('BYBIT', res.text, res.status),
        record: rec,
      };
    }
  } else {
    const isoTs = new Date(clock.serverTimeMs).toISOString();
    const requestPath = '/api/v5/trade/cancel-order';
    const bodyStr = JSON.stringify({ instId: venueSymbol, ordId: rec.exchangeOrderId });
    const sign = signOkxDemoRequest({
      isoTimestamp: isoTs,
      method: 'POST',
      requestPath,
      body: bodyStr,
      apiSecret: creds.apiSecret,
    });
    const res = await fetchJsonTimeout(`${TESTNET_BASE_URLS.OKX}${requestPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'OK-ACCESS-KEY': creds.apiKey,
        'OK-ACCESS-SIGN': sign,
        'OK-ACCESS-TIMESTAMP': isoTs,
        'OK-ACCESS-PASSPHRASE': creds.passphrase || '',
        'x-simulated-trading': '1',
      },
      body: bodyStr,
    });
    const parsed = JSON.parse(res.text || '{}') as { code?: string };
    if (res.status !== 200 || parsed.code !== '0') {
      return {
        ok: false,
        venueStatus: 'EXCHANGE_ERROR',
        exchange: 'OKX',
        environment: 'TESTNET_DEMO',
        exchangeOrderId: rec.exchangeOrderId,
        clientOrderId: rec.idempotencyKey,
        symbol: rec.symbol,
        status: 'REJECTED',
        requestedQty: rec.quantity,
        executedQty: rec.executedQty,
        avgFillPrice: rec.avgFillPrice,
        clockSkewMs: clock.skewMs,
        httpStatus: res.status >= 400 ? res.status : 400,
        message: normalizeExchangeError('OKX', res.text, res.status),
        record: rec,
      };
    }
  }

  machine.transition(rec.executionId, 'CANCELED', {
    actorUserId,
    exchangeOrderId: rec.exchangeOrderId,
    reason: `Canceled via ${rec.exchange} Testnet API`,
  });

  return {
    ok: true,
    venueStatus: 'LIVE_VERIFIED',
    exchange: rec.exchange,
    environment: 'TESTNET_DEMO',
    exchangeOrderId: rec.exchangeOrderId,
    clientOrderId: rec.idempotencyKey,
    symbol: rec.symbol,
    status: 'CANCELED',
    requestedQty: rec.quantity,
    executedQty: rec.executedQty,
    avgFillPrice: rec.avgFillPrice,
    clockSkewMs: clock.skewMs,
    httpStatus: 200,
    message: `${rec.exchange} Testnet order ${rec.exchangeOrderId} canceled.`,
    record: rec,
  };
}
