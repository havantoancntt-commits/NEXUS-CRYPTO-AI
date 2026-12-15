import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveExecutionStateMachine } from './exchangeExecutionService.ts';
import {
  cancelTestnetOrder,
  getTestnetConnectorsStatus,
  normalizeExchangeError,
  pollTestnetOrderStatus,
  quantizeToStep,
  signBinanceTestnetQuery,
  signBybitV5Payload,
  signOkxDemoRequest,
  submitTestnetOrder,
} from './exchangeTestnetConnector.ts';
import type { KillSwitchState } from './securityCore.ts';

const activeKillSwitchOff: KillSwitchState = {
  enabled: false,
  reason: '',
  updatedBy: null,
  updatedAt: null,
  maxDailyLossPct: 5,
  maxPortfolioDrawdownPct: 15,
  maxTotalExposureRatio: 3,
};

test('Part 7.1 Cryptographic request signatures, symbol filter quantization & secret redaction', () => {
  const binanceQs = signBinanceTestnetQuery(
    { symbol: 'BTCUSDT', side: 'BUY', quantity: 0.01, timestamp: 1700000000000 },
    'test-binance-secret'
  );
  assert.ok(binanceQs.includes('symbol=BTCUSDT'));
  assert.match(binanceQs, /&signature=[a-f0-9]{64}$/);

  const bybitSig = signBybitV5Payload({
    timestampMs: 1700000000000,
    apiKey: 'bybit-key',
    recvWindowMs: 5000,
    payload: '{"category":"linear"}',
    apiSecret: 'bybit-secret',
  });
  assert.match(bybitSig, /^[a-f0-9]{64}$/);

  const okxSig = signOkxDemoRequest({
    isoTimestamp: '2026-12-14T12:00:00.000Z',
    method: 'POST',
    requestPath: '/api/v5/trade/order',
    body: '{"instId":"BTC-USDT-SWAP"}',
    apiSecret: 'okx-secret',
  });
  assert.ok(okxSig.length > 20 && okxSig.endsWith('='));

  assert.equal(quantizeToStep(0.12349, 0.001), 0.123);
  assert.equal(quantizeToStep(64501.28, 0.1), 64501.2);

  const redacted = normalizeExchangeError('BINANCE', 'X-MBX-APIKEY=secret123 signature=abc999 {"code":-2015,"msg":"Invalid API-key"}', 401);
  assert.equal(redacted.includes('secret123'), false);
  assert.equal(redacted.includes('abc999'), false);
  assert.ok(redacted.includes('[REDACTED]'));
});

test('Part 7.2 Unprovisioned Testnet credentials fail honestly with IMPLEMENTED_NOT_LIVE_VERIFIED (HTTP 424) without fabricating order IDs', async () => {
  const machine = new LiveExecutionStateMachine(50);
  const res = await submitTestnetOrder(
    {
      userId: 'usr-1',
      actorRole: 'TRADER',
      exchange: 'BINANCE',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      entryPrice: 64000,
      stopLoss: 62500,
      takeProfit: 68000,
      marginUsd: 200,
      leverage: 2,
      accountEquityUsd: 10000,
      currentOpenExposureUsd: 0,
      dailyRealizedLossPct: 0,
      idempotencyKey: 'no-keys-1',
    },
    activeKillSwitchOff,
    { machine, credentialsOverride: null }
  );

  assert.equal(res.ok, false);
  assert.equal(res.venueStatus, 'IMPLEMENTED_NOT_LIVE_VERIFIED');
  assert.equal(res.status, 'UNCONFIGURED');
  assert.equal(res.exchangeOrderId, null);
  assert.equal(res.httpStatus, 424);

  const statusList = getTestnetConnectorsStatus();
  assert.equal(statusList.length, 3);
  assert.ok(statusList.every((v) => !('apiKey' in v) && !('apiSecret' in v)));
});

test('Part 7.1 & 7.2 Full Binance Testnet, Bybit Testnet, and OKX Demo signed submission, polling, partial fill, cancellation & reconciliation', async () => {
  const originalFetch = globalThis.fetch;
  const machine = new LiveExecutionStateMachine(50);
  const now = Date.now();
  let binancePollStep = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // Clock endpoints
    if (urlStr.includes('testnet.binancefuture.com/fapi/v1/time')) {
      return new Response(JSON.stringify({ serverTime: now }), { status: 200 });
    }
    if (urlStr.includes('api-testnet.bybit.com/v5/market/time')) {
      return new Response(JSON.stringify({ result: { timeSecond: String(Math.floor(now / 1000)) } }), { status: 200 });
    }
    if (urlStr.includes('www.okx.com/api/v5/public/time')) {
      return new Response(JSON.stringify({ data: [{ ts: String(now) }] }), { status: 200 });
    }

    // Binance Testnet order lifecycle
    if (urlStr.includes('testnet.binancefuture.com/fapi/v1/order')) {
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['X-MBX-APIKEY'], 'bin-key');
      if (init?.method === 'POST') {
        assert.ok(urlStr.includes('signature='));
        return new Response(JSON.stringify({ orderId: 99001122, status: 'NEW', executedQty: '0', avgPrice: '0' }), { status: 200 });
      }
      if (init?.method === 'GET') {
        binancePollStep += 1;
        if (binancePollStep === 1) {
          return new Response(JSON.stringify({ orderId: 99001122, status: 'PARTIALLY_FILLED', executedQty: '0.003', avgPrice: '64010.5' }), { status: 200 });
        }
        return new Response(JSON.stringify({ orderId: 99001122, status: 'FILLED', executedQty: '0.006', avgPrice: '64012.0' }), { status: 200 });
      }
    }

    // Bybit V5 Testnet order + cancel
    if (urlStr.includes('api-testnet.bybit.com/v5/order/create')) {
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['X-BAPI-API-KEY'], 'byb-key');
      assert.ok(headers['X-BAPI-SIGN']);
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: { orderId: 'bybit-ord-88' } }), { status: 200 });
    }
    if (urlStr.includes('api-testnet.bybit.com/v5/order/cancel')) {
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK' }), { status: 200 });
    }

    // OKX Demo order + poll
    if (urlStr.includes('www.okx.com/api/v5/trade/order') && init?.method === 'POST') {
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['x-simulated-trading'], '1');
      assert.equal(headers['OK-ACCESS-PASSPHRASE'], 'okx-pass');
      return new Response(JSON.stringify({ code: '0', data: [{ ordId: 'okx-demo-77', sCode: '0' }] }), { status: 200 });
    }
    if (urlStr.includes('www.okx.com/api/v5/trade/order') && init?.method === 'GET') {
      return new Response(JSON.stringify({ code: '0', data: [{ state: 'filled', accFillSz: '0.1', avgPx: '3200.5' }] }), { status: 200 });
    }

    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    // 1. Binance submit -> poll PARTIALLY_FILLED -> poll FILLED + idempotency replay check
    const binSubmit = await submitTestnetOrder(
      {
        userId: 'usr-bin',
        actorRole: 'TRADER',
        exchange: 'BINANCE',
        symbol: 'BTCUSDT',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 64000,
        stopLoss: 62000,
        takeProfit: 68000,
        marginUsd: 200,
        leverage: 2,
        accountEquityUsd: 10000,
        currentOpenExposureUsd: 0,
        dailyRealizedLossPct: 0,
        idempotencyKey: 'bin-idemp-1',
      },
      activeKillSwitchOff,
      { machine, credentialsOverride: { exchange: 'BINANCE', apiKey: 'bin-key', apiSecret: 'bin-sec' } }
    );
    assert.equal(binSubmit.ok, true);
    assert.equal(binSubmit.exchangeOrderId, '99001122');
    assert.equal(binSubmit.record?.state, 'ACKNOWLEDGED');

    // Duplicate idempotency key does NOT create second order
    const binReplay = await submitTestnetOrder(
      {
        userId: 'usr-bin',
        actorRole: 'TRADER',
        exchange: 'BINANCE',
        symbol: 'BTCUSDT',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 64000,
        stopLoss: 62000,
        takeProfit: 68000,
        marginUsd: 200,
        leverage: 2,
        accountEquityUsd: 10000,
        currentOpenExposureUsd: 0,
        dailyRealizedLossPct: 0,
        idempotencyKey: 'bin-idemp-1',
      },
      activeKillSwitchOff,
      { machine, credentialsOverride: { exchange: 'BINANCE', apiKey: 'bin-key', apiSecret: 'bin-sec' } }
    );
    assert.equal(binReplay.record?.executionId, binSubmit.record?.executionId);

    const poll1 = await pollTestnetOrderStatus(binSubmit.record!.executionId, 'usr-bin', {
      machine,
      credentialsOverride: { exchange: 'BINANCE', apiKey: 'bin-key', apiSecret: 'bin-sec' },
    });
    assert.equal(poll1.status, 'PARTIALLY_FILLED');
    assert.equal(poll1.executedQty, 0.003);

    const poll2 = await pollTestnetOrderStatus(binSubmit.record!.executionId, 'usr-bin', {
      machine,
      credentialsOverride: { exchange: 'BINANCE', apiKey: 'bin-key', apiSecret: 'bin-sec' },
    });
    assert.equal(poll2.status, 'FILLED');
    assert.equal(poll2.executedQty, 0.006);

    // 2. Bybit V5 submit + cancel
    const bybitSubmit = await submitTestnetOrder(
      {
        userId: 'usr-byb',
        actorRole: 'TRADER',
        exchange: 'BYBIT',
        symbol: 'BTCUSDT',
        side: 'SHORT',
        orderType: 'LIMIT',
        entryPrice: 65000,
        stopLoss: 66500,
        takeProfit: 62000,
        marginUsd: 300,
        leverage: 2,
        accountEquityUsd: 10000,
        currentOpenExposureUsd: 0,
        dailyRealizedLossPct: 0,
        idempotencyKey: 'byb-idemp-1',
      },
      activeKillSwitchOff,
      { machine, credentialsOverride: { exchange: 'BYBIT', apiKey: 'byb-key', apiSecret: 'byb-sec' } }
    );
    assert.equal(bybitSubmit.ok, true);
    assert.equal(bybitSubmit.exchangeOrderId, 'bybit-ord-88');

    const bybitCancel = await cancelTestnetOrder(bybitSubmit.record!.executionId, 'usr-byb', {
      machine,
      credentialsOverride: { exchange: 'BYBIT', apiKey: 'byb-key', apiSecret: 'byb-sec' },
    });
    assert.equal(bybitCancel.ok, true);
    assert.equal(bybitCancel.status, 'CANCELED');

    // 3. OKX Demo submit + poll FILLED
    const okxSubmit = await submitTestnetOrder(
      {
        userId: 'usr-okx',
        actorRole: 'TRADER',
        exchange: 'OKX',
        symbol: 'ETHUSDT',
        side: 'LONG',
        orderType: 'MARKET',
        entryPrice: 3200,
        stopLoss: 3050,
        takeProfit: 3500,
        marginUsd: 160,
        leverage: 2,
        accountEquityUsd: 10000,
        currentOpenExposureUsd: 0,
        dailyRealizedLossPct: 0,
        idempotencyKey: 'okx-idemp-1',
      },
      activeKillSwitchOff,
      { machine, credentialsOverride: { exchange: 'OKX', apiKey: 'okx-key', apiSecret: 'okx-sec', passphrase: 'okx-pass' } }
    );
    assert.equal(okxSubmit.ok, true);
    assert.equal(okxSubmit.exchangeOrderId, 'okx-demo-77');

    const okxPoll = await pollTestnetOrderStatus(okxSubmit.record!.executionId, 'usr-okx', {
      machine,
      credentialsOverride: { exchange: 'OKX', apiKey: 'okx-key', apiSecret: 'okx-sec', passphrase: 'okx-pass' },
    });
    assert.equal(okxPoll.status, 'FILLED');
    assert.equal(okxPoll.executedQty, 0.1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
