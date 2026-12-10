/**
 * NEXUS-CRYPTO-AI — Cloudflare Workers & Pages Functions Serverless API Gateway
 *
 * Designed to eliminate VPS dependency cleanly:
 * - Stateless Web-Standard Fetch API router (/api/health*, /api/market/overview, /api/market/klines/:sym, /api/auth/verify)
 * - WebCrypto HMAC-SHA256 stateless token verification matching server/securityCore.ts
 * - Edge KV caching + Neon/Supabase HTTP PostgreSQL persistence
 * - Cloudflare Cron trigger (`scheduled`) replacing VPS continuous polling loops
 * - Cloudflare Queue consumer (`queue`) for async signal/audit durability
 */

import { EdgeDbEnv, pingEdgeDatabase, upsertEdgeGlobalState } from './edgeDbClient';

export interface EdgeKvNamespace {
  get(key: string, type?: 'text' | 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface EdgeQueueBatch<T = unknown> {
  queue: string;
  messages: Array<{
    id: string;
    timestamp: Date;
    body: T;
    ack(): void;
    retry(): void;
  }>;
}

export interface EdgeExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface EdgeGatewayEnv extends EdgeDbEnv {
  SESSION_SECRET?: string;
  APP_URL?: string;
  NEXUS_MAINTENANCE_MODE?: string;
  ORIGIN_BACKEND_URL?: string;
  NEXUS_CACHE_KV?: EdgeKvNamespace;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-XSS-Protection': '0',
};

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function verifyEdgeSessionToken(
  token: string,
  secret: string
): Promise<{ uid: string; sid: string; role: 'ADMIN' | 'TRADER'; exp: number } | null> {
  if (!token || !secret || secret.length < 16) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToBytes(sig);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(encoded)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(base64UrlToBytes(encoded));
    const parsed = JSON.parse(payloadJson) as {
      uid?: string;
      sid?: string;
      role?: string;
      exp?: number;
    };
    if (
      !parsed.uid ||
      !parsed.sid ||
      (parsed.role !== 'ADMIN' && parsed.role !== 'TRADER') ||
      !parsed.exp ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      sid: parsed.sid,
      role: parsed.role,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function buildCorsHeaders(request: Request, env: EdgeGatewayEnv): Record<string, string> | null {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  try {
    const originUrl = new URL(origin);
    const reqUrl = new URL(request.url);
    const isLocal = originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';
    const allowedAppHost = env.APP_URL ? new URL(env.APP_URL).host : null;
    if (originUrl.host === reqUrl.host || originUrl.host === allowedAppHost || isLocal) {
      return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Requested-With',
        Vary: 'Origin',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchUpstreamExchangeTickers(): Promise<{
  ok: boolean;
  source: string;
  fetchedAt: number;
  tickers: Array<{ symbol: string; price: number; priceChange24hPct: number; volume24hQuote: number }>;
}> {
  const hosts = [
    { name: 'Binance Spot', url: 'https://data-api.binance.vision/api/v3/ticker/24hr' },
    { name: 'Bybit Spot', url: 'https://api.bybit.com/v5/market/tickers?category=spot' },
  ];
  for (const h of hosts) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3800);
      const res = await fetch(h.url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'NexusCryptoEdge/2.0', Accept: 'application/json' },
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      if (h.name === 'Binance Spot') {
        const rows = (await res.json()) as Array<{
          symbol: string;
          lastPrice: string;
          priceChangePercent: string;
          quoteVolume: string;
        }>;
        const top = rows
          .filter((r) => r.symbol.endsWith('USDT') && Number(r.quoteVolume) > 5_000_000)
          .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
          .slice(0, 60)
          .map((r) => ({
            symbol: r.symbol,
            price: Number(r.lastPrice),
            priceChange24hPct: Number(r.priceChangePercent),
            volume24hQuote: Number(r.quoteVolume),
          }));
        if (top.length > 0) {
          return { ok: true, source: h.name, fetchedAt: Date.now(), tickers: top };
        }
      } else {
        const raw = (await res.json()) as {
          result?: { list?: Array<{ symbol: string; lastPrice: string; price24hPcnt: string; turnover24h: string }> };
        };
        const list = raw.result?.list ?? [];
        const top = list
          .filter((r) => r.symbol.endsWith('USDT') && Number(r.turnover24h) > 5_000_000)
          .sort((a, b) => Number(b.turnover24h) - Number(a.turnover24h))
          .slice(0, 60)
          .map((r) => ({
            symbol: r.symbol,
            price: Number(r.lastPrice),
            priceChange24hPct: Number(r.price24hPcnt) * 100,
            volume24hQuote: Number(r.turnover24h),
          }));
        if (top.length > 0) {
          return { ok: true, source: h.name, fetchedAt: Date.now(), tickers: top };
        }
      }
    } catch {
      // Try next exchange mirror
    }
  }
  return { ok: false, source: 'OFFLINE', fetchedAt: Date.now(), tickers: [] };
}

export async function handleEdgeRequest(
  request: Request,
  env: EdgeGatewayEnv,
  ctx?: EdgeExecutionContext
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);
  if (corsHeaders === null) {
    return jsonResponse({ error: 'Cross-origin request blocked by CORS allowlist' }, 403);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders } });
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (env.NEXUS_MAINTENANCE_MODE === 'true' && path !== '/api/health/live') {
    return jsonResponse(
      {
        status: 'maintenance',
        operationalState: 'MAINTENANCE',
        ready: false,
        error: 'Platform is temporarily in scheduled maintenance.',
      },
      503,
      corsHeaders
    );
  }

  if (path === '/api/health/live') {
    return jsonResponse({ live: true, runtime: 'CLOUDFLARE_EDGE_WORKER', timestamp: Date.now() }, 200, corsHeaders);
  }

  if (path === '/api/health' || path === '/api/health/ready') {
    const db = await pingEdgeDatabase(env);
    const dbDown = db.configured && !db.connected;
    const state = dbDown ? 'DEGRADED' : 'HEALTHY';
    const ready = !dbDown;
    const statusCode = path === '/api/health/ready' && !ready ? 503 : 200;
    return jsonResponse(
      {
        status: ready ? 'ok' : 'degraded',
        operationalState: state,
        ready,
        runtime: 'CLOUDFLARE_EDGE_WORKER',
        timestamp: Date.now(),
        storage: {
          adapterMode: db.connected ? 'SERVERLESS_PG_HTTP' : db.configured ? 'DEGRADED' : 'STATELESS_EDGE',
          dbConfigured: db.configured,
          dbConnected: db.connected,
          provider: db.provider,
          dbError: db.error,
          latencyMs: db.latencyMs,
        },
      },
      statusCode,
      corsHeaders
    );
  }

  if ((path === '/api/market/overview' || path === '/api/market/coins') && request.method === 'GET') {
    const cacheKey = 'edge:market:overview:v1';
    if (env.NEXUS_CACHE_KV) {
      const cached = (await env.NEXUS_CACHE_KV.get(cacheKey, 'json')) as Record<string, unknown> | null;
      if (cached) {
        return jsonResponse({ ...cached, edgeCacheHit: true }, 200, {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
        });
      }
    }

    const upstream = await fetchUpstreamExchangeTickers();
    if (!upstream.ok) {
      return jsonResponse(
        {
          error: 'Upstream spot market feeds temporarily unavailable.',
          dataQuality: { status: 'ERROR', isStale: true, completenessPct: 0 },
        },
        503,
        corsHeaders
      );
    }

    const payload = {
      source: upstream.source,
      fetchedAt: upstream.fetchedAt,
      tickers: upstream.tickers,
      dataQuality: {
        status: 'LIVE',
        isStale: false,
        completenessPct: 100,
        provenance: {
          source: upstream.source,
          marketType: 'SPOT',
          timestamp: upstream.fetchedAt,
          receivedAt: Date.now(),
          isStale: false,
          qualityStatus: 'LIVE',
        },
      },
    };
    if (env.NEXUS_CACHE_KV && ctx) {
      ctx.waitUntil(env.NEXUS_CACHE_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: 30 }));
    }
    return jsonResponse(payload, 200, {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
    });
  }

  if (path === '/api/storage/status' && request.method === 'GET' && !env.ORIGIN_BACKEND_URL?.trim()) {
    const db = await pingEdgeDatabase(env);
    return jsonResponse(
      {
        adapterMode: db.connected ? 'SERVERLESS_PG_HTTP' : db.configured ? 'DEGRADED' : 'STATELESS_EDGE',
        isDurableProductionDb: db.connected,
        dbConfigured: db.configured,
        dbConnected: db.connected,
        dbError: db.error,
        schemaFile: 'db/schema.sql',
        warning: db.connected
          ? null
          : 'Running in Edge stateless mode without ORIGIN_BACKEND_URL or managed PostgreSQL HTTP persistence.',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/execution/status' && request.method === 'GET' && !env.ORIGIN_BACKEND_URL?.trim()) {
    return jsonResponse(
      {
        stages: [
          {
            stage: 'PAPER_SIMULATION',
            status: env.NEXUS_MAINTENANCE_MODE === 'true' ? 'HALTED_BY_KILL_SWITCH' : 'ACTIVE',
            description: 'Client/Origin paper simulation mode.',
          },
          {
            stage: 'EXCHANGE_TESTNET_DRY_RUN',
            status: env.ORIGIN_BACKEND_URL?.trim() ? 'READY' : 'LOCKED',
            description: 'Requires ORIGIN_BACKEND_URL for server-side pre-trade execution preview.',
          },
          {
            stage: 'LIVE_EXECUTION_LOCKED',
            status: 'LOCKED',
            description: 'LIVE EXECUTION NOT IMPLEMENTED — Fail-closed at Edge gateway.',
          },
        ],
        fillConfirmationPolicy: 'STRICT_EXCHANGE_POLL_REQUIRED',
        liveTradingEnabled: false,
        liveExecutionEnabled: false,
        liveReadinessState: 'LOCKED',
        liveConnectorImplemented: false,
        liveStatusNotice: 'LIVE EXECUTION NOT IMPLEMENTED',
        supportedExchanges: ['BINANCE', 'BYBIT', 'OKX'],
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/auth/verify' && request.method === 'GET') {
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const verified = env.SESSION_SECRET
      ? await verifyEdgeSessionToken(token, env.SESSION_SECRET)
      : null;
    return jsonResponse(
      {
        authenticated: Boolean(verified),
        userId: verified?.uid ?? null,
        role: verified?.role ?? null,
        expiresAt: verified?.exp ?? null,
      },
      verified ? 200 : 401,
      corsHeaders
    );
  }

  // Forward remaining stateful / AI routes to origin Node backend if configured (hybrid migration mode)
  if (env.ORIGIN_BACKEND_URL?.trim()) {
    try {
      const target = `${env.ORIGIN_BACKEND_URL.trim().replace(/\/+$/, '')}${path}${url.search}`;
      const forwardedHeaders = new Headers(request.headers);
      for (const h of ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'cf-connecting-ip']) {
        forwardedHeaders.delete(h);
      }
      const controller = new AbortController();
      const timeoutTimer = setTimeout(() => controller.abort(), 15_000);
      let proxied: Response;
      try {
        proxied = await fetch(target, {
          method: request.method,
          headers: forwardedHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutTimer);
      }
      const nextHeaders = new Headers(proxied.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) nextHeaders.set(k, v);
      for (const [k, v] of Object.entries(corsHeaders)) nextHeaders.set(k, v);
      return new Response(proxied.body, { status: proxied.status, headers: nextHeaders });
    } catch (err) {
      return jsonResponse(
        {
          error: err instanceof Error ? `Origin gateway error: ${err.message}` : 'Origin backend unavailable',
          code: 'ORIGIN_PROXY_ERROR',
        },
        502,
        corsHeaders
      );
    }
  }

  const isStatefulApi =
    path.startsWith('/api/auth') ||
    path.startsWith('/api/paper-trading') ||
    path.startsWith('/api/portfolio') ||
    path.startsWith('/api/risk') ||
    path.startsWith('/api/execution') ||
    path.startsWith('/api/signals') ||
    path.startsWith('/api/price-alerts') ||
    path.startsWith('/api/agents') ||
    path.startsWith('/api/stream');

  if (isStatefulApi) {
    return jsonResponse(
      {
        error: 'Stateful API route requires ORIGIN_BACKEND_URL (managed Node.js backend) configured on Cloudflare Edge.',
        code: 'ORIGIN_BACKEND_REQUIRED',
      },
      503,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      error: `Edge gateway route not handled locally: ${path}. Configure ORIGIN_BACKEND_URL or deploy specialized edge handlers.`,
      code: 'EDGE_ROUTE_NOT_CONFIGURED',
    },
    404,
    corsHeaders
  );
}

export async function handleEdgeCronScheduled(env: EdgeGatewayEnv): Promise<void> {
  const upstream = await fetchUpstreamExchangeTickers();
  if (!upstream.ok) return;

  const snapshot = {
    source: upstream.source,
    fetchedAt: upstream.fetchedAt,
    count: upstream.tickers.length,
    topSymbols: upstream.tickers.slice(0, 15),
  };

  if (env.NEXUS_CACHE_KV) {
    await env.NEXUS_CACHE_KV.put('edge:market:cron:latest', JSON.stringify(snapshot), {
      expirationTtl: 600,
    });
  }
  await upsertEdgeGlobalState(env, 'edge_cron_market_pulse', snapshot);
}

export async function handleEdgeQueueBatch(
  batch: EdgeQueueBatch<Record<string, unknown>>,
  env: EdgeGatewayEnv
): Promise<void> {
  for (const msg of batch.messages) {
    try {
      const key = `edge_queue_event:${msg.id}`;
      const res = await upsertEdgeGlobalState(env, key, {
        queue: batch.queue,
        receivedAt: Date.now(),
        payload: msg.body,
      });
      if (res.ok || !env.NEON_HTTP_SQL_ENDPOINT) {
        msg.ack();
      } else {
        msg.retry();
      }
    } catch {
      msg.retry();
    }
  }
}

export default {
  fetch: handleEdgeRequest,
  scheduled: (_event: unknown, env: EdgeGatewayEnv, ctx: EdgeExecutionContext) => {
    ctx.waitUntil(handleEdgeCronScheduled(env));
  },
  queue: (batch: EdgeQueueBatch<Record<string, unknown>>, env: EdgeGatewayEnv) =>
    handleEdgeQueueBatch(batch, env),
};
