import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BackendCircuitBreaker,
  computeAdaptivePollMs,
  computeJitteredBackoffMs,
  getCacheKeyForUrl,
  humanizeApiErrorMessage,
  isHtmlPayload,
  isProxyOrEndpointUnavailable,
  isReadOnlyMarketEndpoint,
  parseDirectExchangeWsFrame,
  SingleFlightCoalescer,
} from './syncCore';
import { computeHealthMonitorSummary } from '../engine/healthMonitor';
import { fetchJsonSafe, parseJsonResponsePayload, resetBackendCircuitBreaker } from './api';
import { tryDirectMarketFallback } from './directMarketFallback';
import { clearStoredEtag, getStoredEtag, readSyncSnapshot, writeSyncSnapshot } from './syncStore';

test('isProxyOrEndpointUnavailable detects static-host 404 & HTML shells while preserving domain errors', () => {
  assert.equal(isProxyOrEndpointUnavailable('The page could not be found', 404, 'text/plain'), true);
  assert.equal(isProxyOrEndpointUnavailable('Cannot GET /api/bootstrap', 404, 'text/plain'), true);
  assert.equal(
    isProxyOrEndpointUnavailable('<!doctype html><html><body>SPA</body></html>', 200, 'text/html'),
    true
  );
  assert.equal(isProxyOrEndpointUnavailable('', 502, 'text/plain'), true);
  assert.equal(isProxyOrEndpointUnavailable('', 503, 'text/plain'), true);
  assert.equal(isProxyOrEndpointUnavailable('', 504, 'text/plain'), true);

  // Legitimate domain JSON errors must NOT trigger missing-proxy failover
  assert.equal(
    isProxyOrEndpointUnavailable(
      JSON.stringify({ error: 'Authentication required', code: 'AUTH_REQUIRED' }),
      401,
      'application/json'
    ),
    false
  );
  assert.equal(
    isProxyOrEndpointUnavailable(
      JSON.stringify({ error: 'Kill switch active', code: 'KILL_SWITCH_ACTIVE' }),
      423,
      'application/json'
    ),
    false
  );
  assert.equal(
    isProxyOrEndpointUnavailable(
      JSON.stringify({ error: 'Market data quality is STALE' }),
      422,
      'application/json'
    ),
    false
  );
  assert.equal(
    isProxyOrEndpointUnavailable(
      JSON.stringify({ error: 'Không tìm thấy lệnh mô phỏng.' }),
      404,
      'application/json'
    ),
    false
  );
});

test('humanizeApiErrorMessage and parseJsonResponsePayload never expose raw proxy 404 text', () => {
  const proxyMsg = humanizeApiErrorMessage('The page could not be found', 404);
  assert.equal(proxyMsg.toLowerCase().includes('page could not be found'), false);
  assert.match(proxyMsg, /404/);

  const netMsg = humanizeApiErrorMessage('Failed to fetch', 0);
  assert.equal(netMsg.toLowerCase().includes('page could not be found'), false);
  assert.match(netMsg, /API/);

  const parsedProxy = parseJsonResponsePayload('The page could not be found', 404, 'text/plain');
  assert.equal(parsedProxy.ok, false);
  if (!parsedProxy.ok) {
    assert.equal(parsedProxy.isProxyMissing, true);
    assert.equal(parsedProxy.error.toLowerCase().includes('page could not be found'), false);
  }

  const parsedHtml = parseJsonResponsePayload('<!DOCTYPE html><html></html>', 200, 'text/html');
  assert.equal(parsedHtml.ok, false);
  if (!parsedHtml.ok) {
    assert.equal(parsedHtml.isHtml, true);
    assert.equal(parsedHtml.isProxyMissing, true);
  }

  const parsedOk = parseJsonResponsePayload<{ price: number }>('{"price": 95000}', 200, 'application/json');
  assert.equal(parsedOk.ok, true);
  if (parsedOk.ok) {
    assert.equal(parsedOk.data.price, 95000);
  }

  assert.equal(isHtmlPayload('<!doctype html><html></html>', 'text/html'), true);
  assert.equal(isHtmlPayload('{"ok":true}', 'application/json'), false);
});

test('SingleFlightCoalescer deduplicates concurrent calls and cleans up after failure', async () => {
  const coalescer = new SingleFlightCoalescer();
  let executions = 0;

  const [a, b, c] = await Promise.all([
    coalescer.run('k1', async () => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { seq: executions };
    }),
    coalescer.run('k1', async () => {
      executions += 1;
      return { seq: 99 };
    }),
    coalescer.run('k1', async () => {
      executions += 1;
      return { seq: 100 };
    }),
  ]);

  assert.equal(executions, 1);
  assert.equal(a.seq, 1);
  assert.equal(b.seq, 1);
  assert.equal(c.seq, 1);
  assert.equal(coalescer.activeCount, 0);

  await assert.rejects(() =>
    coalescer.run('errKey', async () => {
      throw new Error('upstream boom');
    })
  );
  assert.equal(coalescer.has('errKey'), false);
  const recovered = await coalescer.run('errKey', async () => 'ok');
  assert.equal(recovered, 'ok');
});

test('BackendCircuitBreaker enforces threshold, immediate 404 trip, cooldown, and reset', () => {
  const breaker = new BackendCircuitBreaker(2, 10_000);
  const t0 = 1_000_000;

  assert.equal(breaker.isOpen(t0), false);
  assert.equal(breaker.recordTransportFailure(t0, false), false);
  assert.equal(breaker.isOpen(t0 + 10), false);

  // Second failure opens circuit
  assert.equal(breaker.recordTransportFailure(t0 + 20, false), true);
  assert.equal(breaker.isOpen(t0 + 5_000), true);
  assert.equal(breaker.isOpen(t0 + 11_000), false);

  // Success resets counter
  breaker.recordSuccess();
  assert.equal(breaker.isOpen(t0 + 11_001), false);

  // Immediate trip on 404 proxy error
  assert.equal(breaker.recordTransportFailure(t0 + 20_000, true), true);
  assert.equal(breaker.isOpen(t0 + 20_100), true);
  breaker.reset();
  assert.equal(breaker.isOpen(t0 + 20_100), false);
});

test('computeAdaptivePollMs adapts cleanly to visibility, offline state, SSE, and slow networks', () => {
  assert.equal(
    computeAdaptivePollMs({
      baseIntervalMs: 30_000,
      isVisible: false,
      isOnline: true,
      streamConnected: true,
    }),
    null
  );
  assert.equal(
    computeAdaptivePollMs({
      baseIntervalMs: 30_000,
      isVisible: true,
      isOnline: false,
      streamConnected: false,
    }),
    null
  );

  const liveFast = computeAdaptivePollMs({
    baseIntervalMs: 30_000,
    isVisible: true,
    isOnline: true,
    streamConnected: true,
  });
  const degradedFast = computeAdaptivePollMs({
    baseIntervalMs: 30_000,
    isVisible: true,
    isOnline: true,
    streamConnected: false,
  });
  const saveDataPoll = computeAdaptivePollMs({
    baseIntervalMs: 30_000,
    isVisible: true,
    isOnline: true,
    streamConnected: true,
    saveData: true,
  });

  assert.ok(liveFast !== null && degradedFast !== null && saveDataPoll !== null);
  assert.ok(liveFast > degradedFast);
  assert.ok(saveDataPoll > liveFast);
  assert.ok(computeJitteredBackoffMs(0) >= 1000);
  assert.ok(computeJitteredBackoffMs(10) <= 30_000);
});

test('isReadOnlyMarketEndpoint, getCacheKeyForUrl, and syncStore memory fallback work consistently', async () => {
  assert.equal(isReadOnlyMarketEndpoint('/api/bootstrap', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/market/klines/BTCUSDT?timeframe=1h', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/market/macro', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/market/price-forecast/BTCUSDT?timeframe=1h', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/news', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/signals/live-radar?timeframe=1h', 'GET'), true);
  assert.equal(isReadOnlyMarketEndpoint('/api/signals/scan', 'POST'), false);
  assert.equal(isReadOnlyMarketEndpoint('/api/paper-trading/order', 'POST'), false);

  assert.equal(
    getCacheKeyForUrl('/api/market/heatmap?refresh=1&timeframe=1h'),
    '/api/market/heatmap?timeframe=1h'
  );
  assert.equal(getCacheKeyForUrl('/api/market/heatmap?refresh=1'), '/api/market/heatmap');

  await writeSyncSnapshot('/api/market/overview', { price: 96500 }, { etag: 'W/"abc123"', sourceMode: 'BACKEND_REST' });
  const snap = await readSyncSnapshot<{ price: number }>('/api/market/overview', 7 * 24 * 3_600_000);
  assert.ok(snap);
  assert.equal(snap.data.price, 96500);
  assert.equal(await getStoredEtag('/api/market/overview'), 'W/"abc123"');
});

test('tryDirectMarketFallback returns honest unavailable Macro payload without synthetic figures', async () => {
  const macroFallback = await tryDirectMarketFallback<{
    dataAvailable: boolean;
    sourcesAvailableCount: number;
    dxy: unknown;
    us10y: unknown;
    sp500: unknown;
    etfProxies: unknown[];
  }>('/api/market/macro');

  assert.ok(macroFallback);
  assert.equal(macroFallback.dataAvailable, false);
  assert.equal(macroFallback.sourcesAvailableCount, 0);
  assert.equal(macroFallback.dxy, null);
  assert.equal(macroFallback.us10y, null);
  assert.equal(macroFallback.sp500, null);
  assert.deepEqual(macroFallback.etfProxies, []);
});

test('parseDirectExchangeWsFrame parses Binance, Bybit, and OKX live ticks while ignoring pong frames', () => {
  const binanceRes = parseDirectExchangeWsFrame(
    'binance',
    JSON.stringify([
      { s: 'BTCUSDT', c: '96200.50', o: '95000.00', q: '1250000000' },
      { s: 'ETHBTC', c: '0.035', o: '0.034', q: '5000' },
    ])
  );
  assert.equal(binanceRes.pairCount, 1);
  assert.equal(binanceRes.ticks.BTCUSDT.price, 96200.5);
  assert.equal(binanceRes.ticks.ETHBTC, undefined);

  const bybitRes = parseDirectExchangeWsFrame(
    'bybit',
    JSON.stringify({
      topic: 'tickers.ETHUSDT',
      data: { symbol: 'ETHUSDT', lastPrice: '3450.25', price24hPcnt: '0.025', turnover24h: '450000000' },
    })
  );
  assert.equal(bybitRes.pairCount, 1);
  assert.equal(bybitRes.ticks.ETHUSDT.price, 3450.25);
  assert.equal(bybitRes.ticks.ETHUSDT.priceChange24hPct, 2.5);

  const okxRes = parseDirectExchangeWsFrame(
    'okx',
    JSON.stringify({
      arg: { channel: 'tickers', instId: 'SOL-USDT' },
      data: [{ instId: 'SOL-USDT', last: '210.0', open24h: '200.0', volCcy24h: '320000000' }],
    })
  );
  assert.equal(okxRes.pairCount, 1);
  assert.equal(okxRes.ticks.SOLUSDT.price, 210);
  assert.equal(okxRes.ticks.SOLUSDT.priceChange24hPct, 5);

  assert.equal(parseDirectExchangeWsFrame('okx', 'pong').pairCount, 0);
  assert.equal(parseDirectExchangeWsFrame('bybit', JSON.stringify({ op: 'pong', success: true })).pairCount, 0);
});

test('isProxyOrEndpointUnavailable handles static XML 403/405 without masking JSON RBAC 403', () => {
  assert.equal(
    isProxyOrEndpointUnavailable('<Error><Code>AccessDenied</Code></Error>', 403, 'application/xml'),
    true
  );
  assert.equal(
    isProxyOrEndpointUnavailable(
      JSON.stringify({ error: 'Forbidden: ADMIN role required' }),
      403,
      'application/json'
    ),
    false
  );
});

test('computeHealthMonitorSummary recognizes okx_ws failover source accurately', () => {
  const summary = computeHealthMonitorSummary(
    [
      {
        id: 'okx_ws',
        name: 'OKX WebSocket (Direct Edge)',
        role: 'Stream',
        status: 'ONLINE',
        latencyMs: 62,
        lastUpdatedAt: Date.now(),
        recordsCount: 10,
      },
      {
        id: 'binance_spot',
        name: 'Binance Spot',
        role: 'REST',
        status: 'ONLINE',
        latencyMs: 110,
        lastUpdatedAt: Date.now(),
      },
    ],
    false
  );
  assert.equal(summary.wsStatus, 'ONLINE');
  assert.equal(summary.wsLatencyMs, 62);
  assert.equal(summary.totalThirdParty, 1);
});

test('syncStore resolves quickly via memory fallback even if browser indexedDB.open stalls', async () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    indexedDB?: { open: () => Record<string, unknown> };
  };
  const prevWin = g.window;
  const prevIdb = g.indexedDB;
  g.window = {};
  g.indexedDB = {
    open: () => ({}),
  };

  try {
    const start = Date.now();
    await writeSyncSnapshot('/api/market/test-stalled', { ok: 42 }, { etag: 'W/"stall"' });
    const snap = await readSyncSnapshot<{ ok: number }>('/api/market/test-stalled', 60_000);
    const etag = await getStoredEtag('/api/market/test-stalled');
    const elapsed = Date.now() - start;

    assert.equal(snap?.data.ok, 42);
    assert.equal(etag, 'W/"stall"');
    assert.ok(elapsed < 2_000, `Expected non-blocking IDB fallback, took ${elapsed}ms`);
  } finally {
    if (prevWin === undefined) delete g.window;
    else g.window = prevWin;
    if (prevIdb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIdb;
  }
});

test('getStoredEtag purges orphaned ETag mirror entries and fetchJsonSafe recovers from unexpected HTTP 304 without throwing', async () => {
  const lsStore = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (k: string) => lsStore.get(k) ?? null,
      setItem: (k: string, v: string) => lsStore.set(k, v),
      removeItem: (k: string) => lsStore.delete(k),
    },
  };
  const targetUrl = '/api/market/long-term-forecast/BTCUSDT?mode=MONTHLY';
  lsStore.set('nexus_etag_mirror_v1', JSON.stringify({ [targetUrl]: 'W/"orphan-etag"' }));

  const g = globalThis as unknown as {
    window?: unknown;
    fetch?: typeof fetch;
  };
  const prevWin = g.window;
  const prevFetch = g.fetch;
  g.window = mockWindow;
  resetBackendCircuitBreaker();

  try {
    // 1. Without a valid snapshot in syncStore, getStoredEtag must return null & purge orphan mirror
    const etag = await getStoredEtag(targetUrl);
    assert.equal(etag, null);
    const mirrorAfter = JSON.parse(lsStore.get('nexus_etag_mirror_v1') || '{}') as Record<string, string>;
    assert.equal(mirrorAfter[targetUrl], undefined);

    // 2. Even if an upstream proxy/cache still returns 304 on first attempt, fetchJsonSafe retries unconditionally -> 200 OK
    const calls: Array<{ url: string; ifNoneMatch: string | null }> = [];
    g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const reqUrl = typeof input === 'string' ? input : input.toString();
      const hdrs = new Headers(init?.headers || {});
      calls.push({ url: reqUrl, ifNoneMatch: hdrs.get('If-None-Match') });
      if (calls.length === 1) {
        return new Response(null, { status: 304, headers: { ETag: 'W/"upstream-304"' } });
      }
      return new Response(
        JSON.stringify({ symbol: 'BTCUSDT', mode: 'MONTHLY', trendClass: 'XU HƯỚNG TĂNG VỪA' }),
        {
          status: 200,
          headers: { 'content-type': 'application/json', ETag: 'W/"fresh-200"' },
        }
      );
    }) as typeof fetch;

    const payload = await fetchJsonSafe<{ symbol: string; trendClass: string }>(
      targetUrl,
      undefined,
      'Không thể tính toán mô hình hồi quy dài hạn'
    );
    assert.equal(payload.symbol, 'BTCUSDT');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].ifNoneMatch, null);
    assert.ok(calls[1].url.includes('_cb='));
    clearStoredEtag(targetUrl);
  } finally {
    if (prevWin === undefined) delete g.window;
    else g.window = prevWin;
    if (prevFetch === undefined) delete g.fetch;
    else g.fetch = prevFetch;
  }
});

