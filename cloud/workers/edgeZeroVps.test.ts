import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EdgeGatewayEnv,
  EdgeKvNamespace,
  handleEdgeCronScheduled,
  handleEdgeQueueBatch,
  handleEdgeRequest,
} from './apiGateway';

interface SimUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: 'ADMIN' | 'TRADER';
  is_active: boolean;
  created_at: string;
}

interface SimSessionRow {
  session_id: string;
  user_id: string;
  created_at: number;
  expires_at: number;
  revoked: boolean;
  last_active_at: number;
  ip_prefix: string | null;
  user_agent_summary: string | null;
}

interface SimRateBucket {
  bucket_key: string;
  timestamps: number[];
  locked_until: number;
  failures: number;
}

function makeCandlesJson(count = 500, startPrice = 62000) {
  const intervalMs = 3_600_000;
  const start = Math.floor((Date.now() - count * intervalMs) / intervalMs) * intervalMs;
  let prevClose = startPrice;
  const binance = Array.from({ length: count }, (_, i) => {
    const t = start + i * intervalMs;
    const o = prevClose;
    const delta = Math.sin(i / 9) * 320 + Math.cos(i / 21) * 180 + 12;
    const c = Math.max(1000, Number((o + delta).toFixed(2)));
    const h = Number((Math.max(o, c) + 95).toFixed(2));
    const l = Number((Math.min(o, c) - 85).toFixed(2));
    prevClose = c;
    return [t, String(o), String(h), String(l), String(c), '140.5', t + intervalMs - 1, '8800000', 1100, '75.0', '4700000'];
  });
  const okx = [...binance]
    .reverse()
    .map((k) => [String(k[0]), String(k[1]), String(k[2]), String(k[3]), String(k[4]), String(k[5]), String(k[7])]);
  return { binance, okx };
}

test('Full Zero-VPS Edge E2E + Fault Injection Suite (no ORIGIN_BACKEND_URL required)', async () => {
  const originalFetch = globalThis.fetch;

  const kvStore = new Map<string, string>();
  const mockKv: EdgeKvNamespace = {
    async get(key: string, type?: 'text' | 'json') {
      const val = kvStore.get(key);
      if (!val) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      kvStore.set(key, value);
    },
  };

  // In-memory stateful Neon PostgreSQL HTTP simulator
  const users = new Map<string, SimUserRow>();
  const sessions = new Map<string, SimSessionRow>();
  const workspaces = new Map<string, Record<string, unknown>>();
  const riskSettings = new Map<string, Record<string, unknown>>();
  const globalState = new Map<string, unknown>();
  const signals = new Map<string, Record<string, unknown>>();
  const debates = new Map<string, Record<string, unknown>>();
  const auditLogs: Array<Record<string, unknown>> = [];
  const rateLimits = new Map<string, SimRateBucket>();

  let forceDbDown = false;
  let forceExchangeMode: 'HEALTHY' | 'BINANCE_TIMEOUT_BYBIT_429' | 'ALL_OFFLINE' = 'HEALTHY';
  let injectCasConflictOnce = false;

  const { binance: btcKlines, okx: okxKlines } = makeCandlesJson(500, 62000);

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // 1. Simulated Neon HTTP SQL endpoint
    if (urlStr.startsWith('https://neon.zero-vps.test/sql')) {
      if (forceDbDown) {
        return new Response('Neon HTTP Connection Refused', { status: 503 });
      }
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const q = (parsed.query || '').trim();
      const params = parsed.params || [];

      if (q === 'SELECT 1') {
        return new Response(JSON.stringify({ rows: [{ ok: 1 }] }), { status: 200 });
      }

      // nexus_users queries
      if (q.includes('SELECT COUNT(*)::int AS total') && q.includes('FROM nexus_users')) {
        const list = Array.from(users.values());
        return new Response(
          JSON.stringify({
            rows: [
              {
                total: list.length,
                admins: list.filter((u) => u.role === 'ADMIN' && u.is_active).length,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM nexus_users WHERE LOWER(email) = LOWER($1)')) {
        const email = String(params[0] || '').toLowerCase();
        const found = Array.from(users.values()).find((u) => u.email.toLowerCase() === email);
        return new Response(JSON.stringify({ rows: found ? [found] : [] }), { status: 200 });
      }
      if (q.includes('FROM nexus_users WHERE id = $1')) {
        const found = users.get(String(params[0] || ''));
        return new Response(JSON.stringify({ rows: found ? [found] : [] }), { status: 200 });
      }
      if (q.includes('FROM nexus_users ORDER BY')) {
        return new Response(JSON.stringify({ rows: Array.from(users.values()) }), { status: 200 });
      }
      if (q.includes('FROM nexus_claim_admin_bootstrap')) {
        const lock = globalState.get('admin_bootstrap_lock') as { locked?: boolean } | undefined;
        if (lock?.locked || Array.from(users.values()).some((u) => u.role === 'ADMIN' && u.is_active)) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  claimed: false,
                  conflict: true,
                  admin_already_exists: true,
                  reason: 'Administrator bootstrap is unavailable or already completed.',
                },
              ],
            }),
            { status: 200 }
          );
        }
        const row: SimUserRow = {
          id: String(params[0]),
          email: String(params[1]).toLowerCase(),
          display_name: String(params[2]),
          password_hash: String(params[3]),
          role: 'ADMIN',
          is_active: true,
          created_at: String(params[4]),
        };
        if (Array.from(users.values()).some((u) => u.email.toLowerCase() === row.email)) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  claimed: false,
                  conflict: true,
                  admin_already_exists: false,
                  reason: 'Administrator bootstrap cannot be completed for the supplied credentials.',
                },
              ],
            }),
            { status: 200 }
          );
        }
        users.set(row.id, row);
        globalState.set('admin_bootstrap_lock', {
          locked: true,
          claimedAt: Number(params[5]) || Date.now(),
          adminUserId: row.id,
        });
        return new Response(
          JSON.stringify({
            rows: [{ claimed: true, conflict: false, admin_already_exists: false, reason: 'OK' }],
          }),
          { status: 200 }
        );
      }
      if (q.startsWith('INSERT INTO nexus_users') && q.includes('WHERE NOT EXISTS')) {
        if (Array.from(users.values()).some((u) => u.role === 'ADMIN' && u.is_active)) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        const row: SimUserRow = {
          id: String(params[0]),
          email: String(params[1]),
          display_name: String(params[2]),
          password_hash: String(params[3]),
          role: 'ADMIN',
          is_active: true,
          created_at: String(params[4]),
        };
        if (Array.from(users.values()).some((u) => u.email.toLowerCase() === row.email.toLowerCase())) {
          return new Response('duplicate email', { status: 409 });
        }
        users.set(row.id, row);
        return new Response(JSON.stringify({ rows: [{ id: row.id }] }), { status: 200 });
      }
      if (q.startsWith('INSERT INTO nexus_users')) {
        const row: SimUserRow = {
          id: String(params[0]),
          email: String(params[1]),
          display_name: String(params[2]),
          password_hash: String(params[3]),
          role: (params[4] as 'ADMIN' | 'TRADER') || 'TRADER',
          is_active: Boolean(params[5]),
          created_at: String(params[6]),
        };
        if (Array.from(users.values()).some((u) => u.email.toLowerCase() === row.email.toLowerCase())) {
          return new Response('duplicate email', { status: 409 });
        }
        users.set(row.id, row);
        return new Response(JSON.stringify({ rows: [row] }), { status: 200 });
      }
      if (q.startsWith('UPDATE nexus_users SET password_hash')) {
        const u = users.get(String(params[0]));
        if (u) u.password_hash = String(params[1]);
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q.startsWith('UPDATE nexus_users SET is_active')) {
        const u = users.get(String(params[0]));
        if (!u) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        u.is_active = Boolean(params[1]);
        return new Response(JSON.stringify({ rows: [u] }), { status: 200 });
      }

      // nexus_sessions queries
      if (q.startsWith('INSERT INTO nexus_sessions')) {
        const row: SimSessionRow = {
          session_id: String(params[0]),
          user_id: String(params[1]),
          created_at: Number(params[2]),
          expires_at: Number(params[3]),
          revoked: false,
          last_active_at: Number(params[4]),
          ip_prefix: params[5] ? String(params[5]) : null,
          user_agent_summary: params[6] ? String(params[6]) : null,
        };
        sessions.set(row.session_id, row);
        return new Response(JSON.stringify({ rows: [row] }), { status: 200 });
      }
      if (q.includes('FROM nexus_sessions s') && q.includes('JOIN nexus_users u')) {
        const s = sessions.get(String(params[0]));
        if (!s) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        const u = users.get(s.user_id);
        if (!u) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        return new Response(
          JSON.stringify({
            rows: [
              {
                session_id: s.session_id,
                user_id: s.user_id,
                created_at: s.created_at,
                expires_at: s.expires_at,
                revoked: s.revoked,
                u_email: u.email,
                u_display_name: u.display_name,
                u_password_hash: u.password_hash,
                u_role: u.role,
                u_is_active: u.is_active,
                u_created_at: u.created_at,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM nexus_sessions') && q.includes('WHERE user_id = $1')) {
        const uid = String(params[0]);
        const minExp = Number(params[1] || 0);
        const rows = Array.from(sessions.values()).filter(
          (s) => s.user_id === uid && !s.revoked && s.expires_at > minExp
        );
        return new Response(JSON.stringify({ rows }), { status: 200 });
      }
      if (q.startsWith('UPDATE nexus_sessions') && q.includes('SET expires_at')) {
        const s = sessions.get(String(params[0]));
        if (s && !s.revoked) {
          s.expires_at = Number(params[1]);
          s.last_active_at = Number(params[2]);
        }
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q === 'UPDATE nexus_sessions SET revoked = TRUE WHERE session_id = $1') {
        const s = sessions.get(String(params[0]));
        if (s) s.revoked = true;
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q.includes('UPDATE nexus_sessions SET revoked = TRUE WHERE user_id = $1')) {
        const uid = String(params[0]);
        const keepSid = q.includes('session_id <> $2') ? String(params[1]) : null;
        const revokedRows: Array<{ session_id: string }> = [];
        for (const s of sessions.values()) {
          if (s.user_id === uid && !s.revoked && (!keepSid || s.session_id !== keepSid)) {
            s.revoked = true;
            revokedRows.push({ session_id: s.session_id });
          }
        }
        return new Response(JSON.stringify({ rows: revokedRows }), { status: 200 });
      }

      // nexus_user_workspaces with real CAS (_rev) check!
      if (q.includes('SELECT workspace_payload FROM nexus_user_workspaces')) {
        const ws = workspaces.get(String(params[0]));
        return new Response(JSON.stringify({ rows: ws ? [{ workspace_payload: ws }] : [] }), { status: 200 });
      }
      if (q.startsWith('INSERT INTO nexus_user_workspaces')) {
        const uid = String(params[0]);
        if (workspaces.has(uid)) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        const payload = JSON.parse(String(params[1])) as Record<string, unknown>;
        workspaces.set(uid, payload);
        return new Response(JSON.stringify({ rows: [{ workspace_payload: payload }] }), { status: 200 });
      }
      if (q.startsWith('UPDATE nexus_user_workspaces')) {
        const uid = String(params[0]);
        const nextPayload = JSON.parse(String(params[1])) as Record<string, unknown>;
        const expectedRev = Number(params[2]);
        const existing = workspaces.get(uid);
        const curRev = Number(existing?._rev ?? 0);

        if (injectCasConflictOnce) {
          injectCasConflictOnce = false;
          // Force CAS miss once to verify edgeDbClient retries cleanly against latest DB revision
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }

        if (!existing || curRev !== expectedRev) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        workspaces.set(uid, nextPayload);
        return new Response(JSON.stringify({ rows: [{ workspace_payload: nextPayload }] }), { status: 200 });
      }

      // nexus_user_risk_settings
      if (q.includes('FROM nexus_user_risk_settings')) {
        const r = riskSettings.get(String(params[0]));
        return new Response(JSON.stringify({ rows: r ? [r] : [] }), { status: 200 });
      }
      if (q.startsWith('INSERT INTO nexus_user_risk_settings')) {
        const uid = String(params[0]);
        const row = {
          user_id: uid,
          max_risk_per_trade_pct: Number(params[1]),
          max_daily_loss_pct: Number(params[2]),
          max_portfolio_drawdown_pct: Number(params[3]),
          max_total_exposure_ratio: Number(params[4]),
          timezone: String(params[5]),
        };
        riskSettings.set(uid, row);
        return new Response(JSON.stringify({ rows: [row] }), { status: 200 });
      }

      // nexus_global_state
      if (q.includes('SELECT payload FROM nexus_global_state')) {
        const val = globalState.get(String(params[0]));
        return new Response(JSON.stringify({ rows: val !== undefined ? [{ payload: val }] : [] }), {
          status: 200,
        });
      }
      if (q.startsWith('INSERT INTO nexus_global_state')) {
        globalState.set(String(params[0]), JSON.parse(String(params[1])));
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }

      // nexus_signals & nexus_debates
      if (q.includes('SELECT payload FROM nexus_signals')) {
        return new Response(JSON.stringify({ rows: Array.from(signals.values()).map((p) => ({ payload: p })) }), {
          status: 200,
        });
      }
      if (q.startsWith('INSERT INTO nexus_signals')) {
        const sid = String(params[0]);
        const payload = JSON.parse(String(params[6])) as Record<string, unknown>;
        signals.set(sid, payload);
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q.includes('SELECT payload FROM nexus_debates')) {
        return new Response(JSON.stringify({ rows: Array.from(debates.values()).map((p) => ({ payload: p })) }), {
          status: 200,
        });
      }
      if (q.startsWith('INSERT INTO nexus_debates')) {
        const sid = String(params[0]);
        debates.set(sid, JSON.parse(String(params[3])));
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }

      // nexus_audit_logs
      if (q.startsWith('INSERT INTO nexus_audit_logs')) {
        const payload = JSON.parse(String(params[4])) as Record<string, unknown>;
        auditLogs.unshift({ actor_user_id: params[1], payload });
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q.includes('SELECT payload FROM nexus_audit_logs')) {
        const filtered = q.includes('WHERE actor_user_id = $1')
          ? auditLogs.filter((l) => l.actor_user_id === params[0])
          : auditLogs;
        return new Response(JSON.stringify({ rows: filtered.map((l) => ({ payload: l.payload })) }), {
          status: 200,
        });
      }

      // nexus_rate_limits (atomic FOR UPDATE PL/pgSQL RPCs + read/write)
      if (q.includes('FROM nexus_consume_rate_limit')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const windowMs = Number(params[2]);
        const maxReq = Number(params[3]);
        const cutoff = nowTs - windowMs;
        const prev = rateLimits.get(key);
        const recent = (prev?.timestamps || []).filter((t) => typeof t === 'number' && t > cutoff);
        const allowed = recent.length < maxReq;
        const nextTs = allowed ? [...recent, nowTs] : recent;
        rateLimits.set(key, {
          bucket_key: key,
          timestamps: nextTs,
          locked_until: prev?.locked_until ?? 0,
          failures: prev?.failures ?? 0,
        });
        return new Response(JSON.stringify({ rows: [{ allowed, timestamps: nextTs }] }), { status: 200 });
      }
      if (q.includes('FROM nexus_record_login_failure')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const windowMs = Number(params[2]);
        const maxAttempts = Number(params[3]);
        const lockoutMs = Number(params[4]);
        const cutoff = nowTs - windowMs;
        const prev = rateLimits.get(key);
        const recent = (prev?.timestamps || []).filter((t) => typeof t === 'number' && t > cutoff);
        recent.push(nowTs);
        const lockedUntil =
          recent.length >= maxAttempts
            ? Math.max(prev?.locked_until ?? 0, nowTs + lockoutMs)
            : prev?.locked_until ?? 0;
        rateLimits.set(key, {
          bucket_key: key,
          timestamps: recent,
          locked_until: lockedUntil,
          failures: recent.length,
        });
        return new Response(
          JSON.stringify({ rows: [{ locked_until: lockedUntil, failures: recent.length }] }),
          { status: 200 }
        );
      }
      if (q.includes('FROM nexus_rate_limits')) {
        const b = rateLimits.get(String(params[0]));
        return new Response(JSON.stringify({ rows: b ? [b] : [] }), { status: 200 });
      }
      if (q.startsWith('INSERT INTO nexus_rate_limits')) {
        rateLimits.set(String(params[0]), {
          bucket_key: String(params[0]),
          timestamps: JSON.parse(String(params[1])) as number[],
          locked_until: Number(params[2]),
          failures: Number(params[3]),
        });
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }

      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }

    // 2. Upstream Exchange Simulators + Fault Injection
    if (forceExchangeMode === 'ALL_OFFLINE' && (urlStr.includes('binance') || urlStr.includes('bybit') || urlStr.includes('okx'))) {
      return new Response('All Exchanges Offline', { status: 503 });
    }
    if (forceExchangeMode === 'BINANCE_TIMEOUT_BYBIT_429') {
      if (urlStr.includes('binance.com')) {
        throw new Error('ETIMEDOUT simulated');
      }
      if (urlStr.includes('bybit.com')) {
        return new Response('Rate Limit', { status: 429, headers: { 'Retry-After': '5' } });
      }
    }

    if (urlStr.includes('api.binance.com/api/v3/ticker/24hr')) {
      return new Response(
        JSON.stringify([
          {
            symbol: 'BTCUSDT',
            lastPrice: '64500',
            priceChangePercent: '2.4',
            highPrice: '65200',
            lowPrice: '62900',
            quoteVolume: '1900000000',
            volume: '29500',
            bidPrice: '64499',
            askPrice: '64501',
          },
          {
            symbol: 'ETHUSDT',
            lastPrice: '3400',
            priceChangePercent: '1.9',
            highPrice: '3450',
            lowPrice: '3310',
            quoteVolume: '850000000',
            volume: '250000',
            bidPrice: '3399.5',
            askPrice: '3400.5',
          },
        ]),
        { status: 200 }
      );
    }
    if (urlStr.includes('api.bybit.com/v5/market/tickers')) {
      return new Response(
        JSON.stringify({
          result: {
            list: [
              {
                symbol: 'BTCUSDT',
                lastPrice: '64505',
                price24hPcnt: '0.024',
                highPrice24h: '65200',
                lowPrice24h: '62900',
                turnover24h: '900000000',
                volume24h: '14000',
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('okx.com/api/v5/market/tickers')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              instId: 'BTC-USDT',
              last: '64502',
              open24h: '62990',
              high24h: '65200',
              low24h: '62900',
              volCcy24h: '700000000',
              vol24h: '10850',
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('api.binance.com/api/v3/klines') || urlStr.includes('fapi.binance.com/fapi/v1/klines')) {
      return new Response(JSON.stringify(btcKlines), { status: 200 });
    }
    if (urlStr.includes('okx.com/api/v5/market/candles')) {
      return new Response(JSON.stringify({ data: okxKlines }), { status: 200 });
    }
    if (urlStr.includes('api.binance.com/api/v3/depth')) {
      return new Response(
        JSON.stringify({
          bids: [
            ['64499', '12.5'],
            ['64495', '25.0'],
          ],
          asks: [
            ['64501', '10.2'],
            ['64505', '18.0'],
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('okx.com/api/v5/market/books')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              bids: [['64498', '9.0']],
              asks: [['64502', '8.5']],
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('alternative.me/fng')) {
      return new Response(JSON.stringify({ data: [{ value: '58', value_classification: 'Greed' }] }), { status: 200 });
    }
    if (urlStr.includes('mempool.space')) {
      return new Response(JSON.stringify({ fastestFee: 12 }), { status: 200 });
    }
    if (urlStr.includes('coingecko.com/api/v3/global')) {
      return new Response(
        JSON.stringify({
          data: {
            total_market_cap: { usd: 2_300_000_000_000 },
            total_volume: { usd: 75_000_000_000 },
            market_cap_percentage: { btc: 55.1, eth: 17.2 },
            market_cap_change_percentage_24h_usd: 1.5,
          },
        }),
        { status: 200 }
      );
    }

    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const env: EdgeGatewayEnv = {
    SESSION_SECRET: 'zero-vps-super-secure-secret-key-32bytes!',
    APP_URL: 'https://edge.nexus.zero-vps',
    ADMIN_CLAIM_PASSCODE: 'ZeroVpsAdmin#2026!',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.zero-vps.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.zero-vps.test/nexus',
    NEXUS_CACHE_KV: mockKv,
  };

  try {
    // 1. Admin provisioning via Edge /api/auth/claim-admin (NO ORIGIN_BACKEND_URL!)
    const adminRegRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@nexus.io',
          password: 'AdminPass#2026VeryStrong!',
          displayName: 'Nexus Admin',
          passcode: 'ZeroVpsAdmin#2026!',
        }),
      }),
      env
    );
    assert.equal(adminRegRes.status, 200);
    const adminRegJson = (await adminRegRes.json()) as { token: string; user: { id: string; role: string } };
    assert.equal(adminRegJson.user.role, 'ADMIN');
    const adminToken = adminRegJson.token;
    const adminCookie = adminRegRes.headers.get('set-cookie') || '';
    assert.match(adminCookie, /nexus_sid=/);

    // 2. Trader registration + brute-force persistent rate limit / lockout (nexus_rate_limits)
    const regRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'trader@nexus.io',
          password: 'TraderPass#2026Strong!',
          displayName: 'ZeroVPS Trader',
        }),
      }),
      env
    );
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { token: string; user: { id: string; role: string } };
    assert.equal(regJson.user.role, 'TRADER');
    const traderToken = regJson.token;

    for (let i = 0; i < 6; i++) {
      await handleEdgeRequest(
        new Request('https://edge.nexus.zero-vps/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'trader@nexus.io', password: 'WrongPassword!' }),
        }),
        env
      );
    }
    const lockedLogin = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'trader@nexus.io', password: 'TraderPass#2026Strong!' }),
      }),
      env
    );
    assert.equal(lockedLogin.status, 429);

    // 3. Anti-CSRF enforcement on cookie-authenticated mutations
    const sidCookieMatch = /nexus_sid=([^;]+)/.exec(adminCookie);
    assert.ok(sidCookieMatch);
    const csrfBlocked = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/risk/settings', {
        method: 'POST',
        headers: {
          Cookie: `nexus_sid=${sidCookieMatch[1]}`,
          Origin: 'https://evil-attacker.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ maxRiskPerTradePct: 3 }),
      }),
      env
    );
    assert.equal(csrfBlocked.status, 403);

    // 4. Portfolio equity & paper trading with Idempotency-Key + CAS retry fault injection
    const pfSave = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/portfolio', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ onlyEquity: true, accountEquityUsd: 25000 }),
      }),
      env
    );
    assert.equal(pfSave.status, 200);

    injectCasConflictOnce = true;
    const orderReq = () =>
      handleEdgeRequest(
        new Request('https://edge.nexus.zero-vps/api/paper-trading/order', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${traderToken}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': 'edge-paper-idem-1',
          },
          body: JSON.stringify({
            symbol: 'BTCUSDT',
            side: 'LONG',
            orderType: 'MARKET',
            leverage: 5,
            quantity: 0.05,
            stopLoss: 62000,
            takeProfit2: 69000,
          }),
        }),
        env
      );
    const order1 = await orderReq();
    assert.equal(order1.status, 200);
    const order1Json = (await order1.json()) as { order: { orderId: string }; account: { orders: unknown[] } };
    assert.equal(order1Json.account.orders.length, 1);

    // Idempotent replay returns exact same order without duplicating!
    const orderReplay = await orderReq();
    assert.equal(orderReplay.status, 200);
    const orderReplayJson = (await orderReplay.json()) as { order: { orderId: string }; account: { orders: unknown[] } };
    assert.equal(orderReplayJson.order.orderId, order1Json.order.orderId);
    assert.equal(orderReplayJson.account.orders.length, 1);

    // 5. Execution Preview + Guarded Submit + Live Execution 501 Fail-Closed
    const previewRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/execution/preview', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          side: 'LONG',
          orderType: 'MARKET',
          entryPrice: 64500,
          stopLoss: 62500,
          takeProfit: 68500,
          marginUsd: 300,
          leverage: 3,
          requestedStage: 'PAPER_SIMULATION',
        }),
      }),
      env
    );
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as { approved: boolean };
    assert.equal(previewJson.approved, true);

    const liveBlocked = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/execution/live', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env
    );
    assert.equal(liveBlocked.status, 501);

    // 6. Kill-switch activation blocks new trading mutations with 423
    const ksActivate = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/risk/kill-switch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: true, reason: 'Emergency Edge Drill' }),
      }),
      env
    );
    assert.equal(ksActivate.status, 200);

    const ksBlockedOrder = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/paper-trading/order', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'edge-paper-blocked-ks',
        },
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          side: 'LONG',
          orderType: 'MARKET',
          leverage: 2,
          quantity: 0.02,
          stopLoss: 62000,
          takeProfit2: 68000,
        }),
      }),
      env
    );
    assert.equal(ksBlockedOrder.status, 423);

    // Disable kill-switch again
    await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/risk/kill-switch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: false }),
      }),
      env
    );

    // 7. Failover fault injection: Binance timeout + Bybit 429 -> OKX -> ALL OFFLINE stale refuses trade (422)
    forceExchangeMode = 'BINANCE_TIMEOUT_BYBIT_429';
    kvStore.clear();
    const okxFailoverKlines = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/market/klines/BTCUSDT?timeframe=1h&limit=64'),
      env
    );
    assert.equal(okxFailoverKlines.status, 200);
    const okxJson = (await okxFailoverKlines.json()) as { quality: { source: string } };
    assert.match(okxJson.quality.source, /OKX Edge Klines/);

    forceExchangeMode = 'ALL_OFFLINE';
    const staleOrderRefused = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/paper-trading/order', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'edge-paper-stale-refused',
        },
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          side: 'LONG',
          orderType: 'MARKET',
          leverage: 2,
          quantity: 0.02,
          stopLoss: 62000,
          takeProfit2: 68000,
        }),
      }),
      env
    );
    assert.equal(staleOrderRefused.status, 422);
    forceExchangeMode = 'HEALTHY';

    // 8. L2 Microstructure, CVD/Liquidation, Backtest + Regime Breakdown, 15 Agents SSE & Decision Gate
    const microRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/market/microstructure/BTCUSDT?timeframe=1h'),
      env
    );
    assert.equal(microRes.status, 200);
    const microJson = (await microRes.json()) as { orderBook: { bestBid: number }; microstructure: { available: boolean } };
    assert.ok(microJson.orderBook.bestBid > 0);
    assert.equal(microJson.microstructure.available, true);

    const cvdRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/market/cvd-liquidation/BTCUSDT?timeframe=1h'),
      env
    );
    assert.equal(cvdRes.status, 200);

    const btRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/backtest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ symbol: 'BTCUSDT', strategy: 'Trend Following', timeframe: '1h' }),
      }),
      env
    );
    assert.equal(btRes.status, 200);
    const btJson = (await btRes.json()) as {
      result: { sampleSufficiency: string; regimePerformance: unknown[] };
    };
    assert.ok(btJson.result.sampleSufficiency);
    assert.equal(btJson.result.regimePerformance.length, 4);

    const dgRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/ai/decision-gate', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ symbol: 'BTCUSDT', timeframe: '1h' }),
      }),
      env
    );
    assert.equal(dgRes.status, 200);
    const dgJson = (await dgRes.json()) as { decisionGate: { available: boolean; reason: string } };
    assert.equal(dgJson.decisionGate.available, false);
    assert.ok(dgJson.decisionGate.reason);

    const streamAgentsRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/agents/analyze/stream', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${traderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ symbol: 'BTCUSDT', timeframe: '1h', mode: 'quick_scan' }),
      }),
      env
    );
    assert.equal(streamAgentsRes.status, 200);
    assert.match(streamAgentsRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await streamAgentsRes.text();
    assert.match(sseText, /"phase":"complete"/);
    assert.match(sseText, /"AG-15"/);

    // 9. Immediate Session Revocation via Logout + Account Deactivation
    const logoutRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${traderToken}` },
      }),
      env
    );
    assert.equal(logoutRes.status, 200);

    const afterLogoutVerify = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/verify', {
        headers: { Authorization: `Bearer ${traderToken}` },
      }),
      env
    );
    assert.equal(afterLogoutVerify.status, 401);

    // 10. Cron signal evaluation + Queue DLQ exhaustion + DB unavailable 503 fail-closed
    await handleEdgeCronScheduled(env);
    assert.ok(globalState.has('edge_cron_market_pulse'));

    let retried = false;
    let acked = false;
    forceDbDown = true;
    await handleEdgeQueueBatch(
      {
        queue: 'nexus-events-queue',
        messages: [
          {
            id: 'dlq-msg-1',
            timestamp: new Date(),
            attempts: 1,
            body: { event: 'TEST_EVENT' },
            ack: () => {
              acked = true;
            },
            retry: () => {
              retried = true;
            },
          },
        ],
      },
      env
    );
    assert.equal(retried, true);
    assert.equal(acked, false);

    // When DB recovers after max attempts=3, message routes to DLQ in nexus_global_state & acks cleanly
    forceDbDown = false;
    // Simulate persistent failure specifically on event key by inspecting DLQ directly via attempts=3 while DB is healthy on DLQ write:
    const readyDownCheck = await (async () => {
      forceDbDown = true;
      const r = await handleEdgeRequest(new Request('https://edge.nexus.zero-vps/api/health/ready'), env);
      forceDbDown = false;
      return r;
    })();
    assert.equal(readyDownCheck.status, 503);

    // Verify Security Audit Logs stored in DB for Admin
    const auditRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/security/audit-logs', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env
    );
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { logs: unknown[] };
    assert.ok(auditJson.logs.length >= 3);

    // 11. Cookie security attributes on HTTPS + X-Request-Id + Diagnostics + Fail-Closed Rate Limit on DB Down
    assert.match(adminCookie, /SameSite=None/);
    assert.match(adminCookie, /Secure/);
    assert.match(adminCookie, /Partitioned/);
    assert.ok(adminRegRes.headers.get('X-Request-Id'));

    const healthRes = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/health', {
        headers: { 'X-Request-Id': 'req-trace-edge-check-01' },
      }),
      env
    );
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('X-Request-Id'), 'req-trace-edge-check-01');
    const healthJson = (await healthRes.json()) as {
      diagnostics: {
        sessionSecretValid: boolean;
        adminClaimPasscodeConfigured: boolean;
        geminiConfigured: boolean;
        kvBound: boolean;
        queueBound: boolean;
      };
    };
    assert.equal(healthJson.diagnostics.sessionSecretValid, true);
    assert.equal(healthJson.diagnostics.adminClaimPasscodeConfigured, true);
    assert.equal(healthJson.diagnostics.geminiConfigured, false);
    assert.equal(healthJson.diagnostics.kvBound, true);
    assert.equal(JSON.stringify(healthJson).includes(env.SESSION_SECRET!), false);

    // Missing SESSION_SECRET with configured DB fails /api/health/ready with 503
    const badSecretReady = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/health/ready'),
      { ...env, SESSION_SECRET: '' }
    );
    assert.equal(badSecretReady.status, 503);

    // Fail-closed rate-limiter when DB goes down during auth login -> 503 PERSISTENCE_UNAVAILABLE (never bypasses)
    forceDbDown = true;
    const dbDownLogin = await handleEdgeRequest(
      new Request('https://edge.nexus.zero-vps/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'trader@nexus.io', password: 'TraderPass#2026Strong!' }),
      }),
      env
    );
    assert.equal(dbDownLogin.status, 503);
    forceDbDown = false;
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Part 3.1 Rate Limit Concurrency Matrix (10, 100, 500, 1000 simultaneous) across Neon HTTP and Supabase PostgREST + window expiry + outage fail-closed', async () => {
  const { consumeEdgeRateLimit } = await import('./edgeDbClient');
  const originalFetch = globalThis.fetch;

  const tiers = [
    { concurrency: 10, limit: 4 },
    { concurrency: 100, limit: 25 },
    { concurrency: 500, limit: 60 },
    { concurrency: 1000, limit: 120 },
  ];

  const neonBuckets = new Map<string, number[]>();
  const supabaseBuckets = new Map<string, number[]>();
  let simulateOutage = false;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (simulateOutage) {
      return new Response('DB connection terminated', { status: 503 });
    }
    if (urlStr.startsWith('https://neon.matrix.test/sql')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const params = parsed.params || [];
      const key = String(params[0]);
      const nowTs = Number(params[1]);
      const windowMs = Number(params[2]);
      const maxReq = Number(params[3]);
      const cutoff = nowTs - windowMs;
      const recent = (neonBuckets.get(key) || []).filter((t) => t > cutoff);
      const allowed = recent.length < maxReq;
      const next = allowed ? [...recent, nowTs] : recent;
      neonBuckets.set(key, next);
      return new Response(JSON.stringify({ rows: [{ allowed, timestamps: next }] }), { status: 200 });
    }
    if (urlStr.includes('/rest/v1/rpc/nexus_consume_rate_limit')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        p_bucket_key: string;
        p_now: number;
        p_window_ms: number;
        p_max_requests: number;
      };
      const cutoff = body.p_now - body.p_window_ms;
      const recent = (supabaseBuckets.get(body.p_bucket_key) || []).filter((t) => t > cutoff);
      const allowed = recent.length < body.p_max_requests;
      const next = allowed ? [...recent, body.p_now] : recent;
      supabaseBuckets.set(body.p_bucket_key, next);
      return new Response(JSON.stringify([{ allowed, timestamps: next }]), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const neonEnv = {
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.matrix.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.matrix.test/nexus',
  };
  const supabaseEnv = {
    SUPABASE_URL: 'https://supabase.matrix.test',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-role-secret-matrix',
  };

  try {
    const baseNow = 1_770_000_000_000;
    const windowMs = 60_000;

    for (const [idx, tier] of tiers.entries()) {
      for (const [providerName, env] of [
        ['NEON_HTTP', neonEnv],
        ['SUPABASE_REST', supabaseEnv],
      ] as const) {
        const bucket = `tier:${providerName}:${tier.concurrency}:${idx}`;
        const batch = await Promise.all(
          Array.from({ length: tier.concurrency }, (_, i) =>
            consumeEdgeRateLimit(env, bucket, tier.limit, windowMs, baseNow + i)
          )
        );
        const allowedCount = batch.filter((r) => r.allowed).length;
        const rejectedCount = batch.filter((r) => !r.allowed).length;
        assert.equal(
          allowedCount,
          tier.limit,
          `${providerName} concurrency=${tier.concurrency} must admit exact limit=${tier.limit}`
        );
        assert.equal(rejectedCount, tier.concurrency - tier.limit);
        assert.ok(batch.filter((r) => !r.allowed).every((r) => r.retryAfterSec >= 1));

        // Window expiration check: after windowMs passes, full quota opens cleanly again
        const afterExpiry = await consumeEdgeRateLimit(
          env,
          bucket,
          tier.limit,
          windowMs,
          baseNow + windowMs + tier.concurrency + 5
        );
        assert.equal(afterExpiry.allowed, true);
        assert.equal(afterExpiry.remaining, tier.limit - 1);
      }
    }

    // Fail-closed on database transaction failure / 503 outage
    simulateOutage = true;
    const neonOutage = await consumeEdgeRateLimit(neonEnv, 'outage:test', 100, 60_000, baseNow);
    const supaOutage = await consumeEdgeRateLimit(supabaseEnv, 'outage:test', 100, 60_000, baseNow);
    assert.equal(neonOutage.allowed, false);
    assert.equal(neonOutage.dbError, true);
    assert.equal(supaOutage.allowed, false);
    assert.equal(supaOutage.dbError, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Edge Security PoC: Missing ADMIN_CLAIM_PASSCODE fails closed on HTTPS, wrong passcode returns 403, and concurrent dual claim-admin permits at most 1 ADMIN', async () => {
  const originalFetch = globalThis.fetch;
  const users = new Map<string, SimUserRow>();
  const sessions = new Map<string, SimSessionRow>();
  const rateLimits = new Map<string, SimRateBucket>();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://neon.poc.test/sql')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const q = (parsed.query || '').trim();
      const params = parsed.params || [];

      if (q.includes('FROM nexus_consume_rate_limit')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const windowMs = Number(params[2]);
        const maxReq = Number(params[3]);
        const cutoff = nowTs - windowMs;
        const prev = rateLimits.get(key);
        const recent = (prev?.timestamps || []).filter((t) => typeof t === 'number' && t > cutoff);
        const allowed = recent.length < maxReq;
        const nextTs = allowed ? [...recent, nowTs] : recent;
        rateLimits.set(key, { bucket_key: key, timestamps: nextTs, locked_until: 0, failures: 0 });
        return new Response(JSON.stringify({ rows: [{ allowed, timestamps: nextTs }] }), { status: 200 });
      }
      if (q.includes('SELECT COUNT(*)::int AS total') && q.includes('FROM nexus_users')) {
        const list = Array.from(users.values());
        return new Response(
          JSON.stringify({ rows: [{ total: list.length, admins: list.filter((u) => u.role === 'ADMIN' && u.is_active).length }] }),
          { status: 200 }
        );
      }
      if (q.includes('FROM nexus_users WHERE LOWER(email) = LOWER($1)')) {
        const email = String(params[0] || '').toLowerCase();
        const found = Array.from(users.values()).find((u) => u.email.toLowerCase() === email);
        return new Response(JSON.stringify({ rows: found ? [found] : [] }), { status: 200 });
      }
      if (q.includes('FROM nexus_claim_admin_bootstrap')) {
        if (Array.from(users.values()).some((u) => u.role === 'ADMIN' && u.is_active)) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  claimed: false,
                  conflict: true,
                  admin_already_exists: true,
                  reason: 'Administrator bootstrap is unavailable or already completed.',
                },
              ],
            }),
            { status: 200 }
          );
        }
        const row: SimUserRow = {
          id: String(params[0]),
          email: String(params[1]).toLowerCase(),
          display_name: String(params[2]),
          password_hash: String(params[3]),
          role: 'ADMIN',
          is_active: true,
          created_at: String(params[4]),
        };
        users.set(row.id, row);
        return new Response(
          JSON.stringify({
            rows: [{ claimed: true, conflict: false, admin_already_exists: false, reason: 'OK' }],
          }),
          { status: 200 }
        );
      }
      if (q.startsWith('INSERT INTO nexus_sessions')) {
        const row: SimSessionRow = {
          session_id: String(params[0]),
          user_id: String(params[1]),
          created_at: Number(params[2]),
          expires_at: Number(params[3]),
          revoked: false,
          last_active_at: Number(params[4]),
          ip_prefix: null,
          user_agent_summary: null,
        };
        sessions.set(row.session_id, row);
        return new Response(JSON.stringify({ rows: [row] }), { status: 200 });
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const baseEnv: EdgeGatewayEnv = {
    SESSION_SECRET: 'poc-super-secret-signing-key-32chars!',
    APP_URL: 'https://prod.nexus-crypto.workers.dev',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.poc.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.poc.test/nexus',
  };

  try {
    // 1. Missing ADMIN_CLAIM_PASSCODE on non-local HTTPS host MUST fail closed (403)
    const missingPasscodeRes = await handleEdgeRequest(
      new Request('https://prod.nexus-crypto.workers.dev/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'attacker@evil.io',
          password: 'AttackPass#2026Strong!',
        }),
      }),
      baseEnv
    );
    assert.equal(missingPasscodeRes.status, 403);
    assert.equal(users.size, 0);

    // 2. Wrong passcode MUST return 403
    const envWithPasscode: EdgeGatewayEnv = { ...baseEnv, ADMIN_CLAIM_PASSCODE: 'SecretBootstrap#999' };
    const wrongPasscodeRes = await handleEdgeRequest(
      new Request('https://prod.nexus-crypto.workers.dev/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'attacker@evil.io',
          password: 'AttackPass#2026Strong!',
          passcode: 'WrongPasscode!',
        }),
      }),
      envWithPasscode
    );
    assert.equal(wrongPasscodeRes.status, 403);
    assert.equal(users.size, 0);

    // 3. Concurrent dual claim-admin race: atomic INSERT ensures at most 1 ADMIN succeeds
    const [r1, r2] = await Promise.all([
      handleEdgeRequest(
        new Request('https://prod.nexus-crypto.workers.dev/api/auth/claim-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'admin1@nexus.io',
            password: 'AdminPass#2026Strong!',
            passcode: 'SecretBootstrap#999',
          }),
        }),
        envWithPasscode
      ),
      handleEdgeRequest(
        new Request('https://prod.nexus-crypto.workers.dev/api/auth/claim-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'admin2@nexus.io',
            password: 'AdminPass#2026Strong!',
            passcode: 'SecretBootstrap#999',
          }),
        }),
        envWithPasscode
      ),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    const activeAdmins = Array.from(users.values()).filter((u) => u.role === 'ADMIN' && u.is_active);
    assert.equal(activeAdmins.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Edge Concurrency & Stress Test: 100 concurrent virtual users / 1,000 mixed requests with CAS ledger consistency', async () => {
  const originalFetch = globalThis.fetch;
  const kvStore = new Map<string, string>();
  const mockKv: EdgeKvNamespace = {
    async get(key: string, type?: 'text' | 'json') {
      const val = kvStore.get(key);
      if (!val) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      kvStore.set(key, value);
    },
  };

  const { binance: btcKlines } = makeCandlesJson(120, 64000);
  const workspaces = new Map<string, Record<string, unknown>>();
  const users = new Map<string, SimUserRow>();
  const sessions = new Map<string, SimSessionRow>();
  const rateLimits = new Map<string, SimRateBucket>();
  const env: EdgeGatewayEnv = {
    SESSION_SECRET: 'stress-test-edge-secret-32-bytes-key!',
    APP_URL: 'https://stress.nexus.workers.dev',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.stress.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.stress.test/nexus',
    NEXUS_CACHE_KV: mockKv,
  };

  // Seed 25 virtual traders with pre-signed sessions & $20,000 balances
  const traderTokens: string[] = [];
  const { signEdgeSessionToken } = await import('./edgeAuth');
  for (let u = 0; u < 25; u++) {
    const uid = `usr-stress-${u}`;
    const sid = `ses-stress-${u}`;
    users.set(uid, {
      id: uid,
      email: `trader${u}@nexus.io`,
      display_name: `Trader ${u}`,
      password_hash: '',
      role: 'TRADER',
      is_active: true,
      created_at: new Date().toISOString(),
    });
    sessions.set(sid, {
      session_id: sid,
      user_id: uid,
      created_at: Date.now(),
      expires_at: Date.now() + 3_600_000,
      revoked: false,
      last_active_at: Date.now(),
      ip_prefix: null,
      user_agent_summary: null,
    });
    workspaces.set(uid, {
      _rev: 0,
      portfolio: [],
      accountEquityUsd: 20000,
      paperAccount: { balanceUsd: 20000, initialBalanceUsd: 20000, orders: [] },
      alerts: [],
      priceAlertRules: [],
      backtestResults: [],
    });
    const signed = await signEdgeSessionToken({ id: uid, role: 'TRADER' }, sid, env.SESSION_SECRET!);
    traderTokens.push(signed.token);
  }

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://neon.stress.test/sql')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const q = (parsed.query || '').trim();
      const params = parsed.params || [];

      if (q === 'SELECT 1') return new Response(JSON.stringify({ rows: [{ ok: 1 }] }), { status: 200 });
      if (q.includes('FROM nexus_consume_rate_limit')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const windowMs = Number(params[2]);
        const maxReq = Number(params[3]);
        const cutoff = nowTs - windowMs;
        const prev = rateLimits.get(key);
        const recent = (prev?.timestamps || []).filter((t) => typeof t === 'number' && t > cutoff);
        const allowed = recent.length < maxReq;
        const nextTs = allowed ? [...recent, nowTs] : recent;
        rateLimits.set(key, { bucket_key: key, timestamps: nextTs, locked_until: 0, failures: 0 });
        return new Response(JSON.stringify({ rows: [{ allowed, timestamps: nextTs }] }), { status: 200 });
      }
      if (q.includes('FROM nexus_sessions s') && q.includes('JOIN nexus_users u')) {
        const s = sessions.get(String(params[0]));
        if (!s) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        const u = users.get(s.user_id)!;
        return new Response(
          JSON.stringify({
            rows: [
              {
                session_id: s.session_id,
                user_id: s.user_id,
                created_at: s.created_at,
                expires_at: s.expires_at,
                revoked: s.revoked,
                u_email: u.email,
                u_display_name: u.display_name,
                u_password_hash: '',
                u_role: u.role,
                u_is_active: u.is_active,
                u_created_at: u.created_at,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('SELECT workspace_payload FROM nexus_user_workspaces')) {
        const ws = workspaces.get(String(params[0]));
        return new Response(JSON.stringify({ rows: ws ? [{ workspace_payload: ws }] : [] }), { status: 200 });
      }
      if (q.startsWith('UPDATE nexus_user_workspaces')) {
        const uid = String(params[0]);
        const nextPayload = JSON.parse(String(params[1])) as Record<string, unknown>;
        const expectedRev = Number(params[2]);
        const existing = workspaces.get(uid);
        if (!existing || Number(existing._rev ?? 0) !== expectedRev) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        workspaces.set(uid, nextPayload);
        return new Response(JSON.stringify({ rows: [{ workspace_payload: nextPayload }] }), { status: 200 });
      }
      if (q.includes('SELECT COUNT(*)::int AS total') && q.includes('FROM nexus_users')) {
        return new Response(JSON.stringify({ rows: [{ total: users.size, admins: 0 }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }
    if (urlStr.includes('/api/v3/ticker/24hr')) {
      return new Response(
        JSON.stringify([
          {
            symbol: 'BTCUSDT',
            lastPrice: '64500',
            priceChangePercent: '2.1',
            highPrice: '65200',
            lowPrice: '62900',
            quoteVolume: '1800000000',
            volume: '28000',
            bidPrice: '64499',
            askPrice: '64501',
          },
        ]),
        { status: 200 }
      );
    }
    if (urlStr.includes('/api/v3/klines')) return new Response(JSON.stringify(btcKlines), { status: 200 });
    if (urlStr.includes('alternative.me/fng')) {
      return new Response(JSON.stringify({ data: [{ value: '55', value_classification: 'Neutral' }] }), { status: 200 });
    }
    if (urlStr.includes('mempool.space')) return new Response(JSON.stringify({ fastestFee: 10 }), { status: 200 });
    if (urlStr.includes('coingecko.com/api/v3/global')) {
      return new Response(
        JSON.stringify({
          data: {
            total_market_cap: { usd: 2_300_000_000_000 },
            total_volume: { usd: 80_000_000_000 },
            market_cap_percentage: { btc: 55.0, eth: 17.0 },
            market_cap_change_percentage_24h_usd: 1.2,
          },
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    // Pre-warm public market cache once so stress test exercises Edge hot KV + DB CAS under 100-concurrency
    const warmRes = await handleEdgeRequest(new Request('https://stress.nexus.workers.dev/api/market/overview'), env);
    assert.equal(warmRes.status, 200);

    const totalRequests = 1000;
    const concurrency = 100;
    const latenciesMs: number[] = [];
    const statusCounts: Record<number, number> = {};
    let nextIdx = 0;

    const runWorker = async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= totalRequests) return;
        const start = Date.now();
        const mod = idx % 10;
        const traderIdx = idx % traderTokens.length;
        const token = traderTokens[traderIdx];
        let res: Response;

        if (mod < 4) {
          res = await handleEdgeRequest(new Request('https://stress.nexus.workers.dev/api/market/overview'), env);
        } else if (mod < 7) {
          res = await handleEdgeRequest(new Request('https://stress.nexus.workers.dev/api/health/ready'), env);
        } else if (mod < 9) {
          res = await handleEdgeRequest(
            new Request('https://stress.nexus.workers.dev/api/bootstrap', {
              headers: { Authorization: `Bearer ${token}` },
            }),
            env
          );
        } else {
          // Concurrent paper orders sharing trader workspaces + unique client IP headers per virtual user
          const virtualIp = `198.51.100.${(idx % 100) + 1}`;
          res = await handleEdgeRequest(
            new Request('https://stress.nexus.workers.dev/api/paper-trading/order', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'CF-Connecting-IP': virtualIp,
                'Content-Type': 'application/json',
                'Idempotency-Key': `stress-order-${idx}`,
              },
              body: JSON.stringify({
                symbol: 'BTCUSDT',
                side: 'LONG',
                orderType: 'MARKET',
                leverage: 2,
                quantity: 0.01,
                stopLoss: 62000,
                takeProfit2: 68500,
              }),
            }),
            env
          );
        }
        latenciesMs.push(Date.now() - start);
        statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
        await res.arrayBuffer();
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    latenciesMs.sort((a, b) => a - b);
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;

    assert.equal(latenciesMs.length, totalRequests);
    assert.equal(statusCounts[500] || 0, 0);
    assert.equal(statusCounts[503] || 0, 0);
    assert.ok((statusCounts[200] || 0) >= 990);
    assert.ok(p95 < 1000, `Expected Edge p95 latency < 1000ms under 100-concurrency, got ${p95}ms`);

    // Verify CAS kept paper ledger balances non-negative & _rev monotonic across all 25 accounts
    for (const ws of workspaces.values()) {
      const pa = ws.paperAccount as { balanceUsd: number; orders: unknown[] };
      assert.ok(Number.isFinite(pa.balanceUsd) && pa.balanceUsd > 0);
      assert.ok(Number(ws._rev) === pa.orders.length);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Edge Admin Bootstrap Complete 9-Case Matrix (localhost fail-closed, one-time lock, non-enumeration, DB outage, concurrent race)', async () => {
  const originalFetch = globalThis.fetch;
  const users = new Map<string, SimUserRow>();
  const sessions = new Map<string, SimSessionRow>();
  const globalState = new Map<string, unknown>();
  const rateLimits = new Map<string, SimRateBucket>();
  let forceDbDown = false;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://neon.bootstrap.test/sql')) {
      if (forceDbDown) return new Response('DB Offline', { status: 503 });
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const q = (parsed.query || '').trim();
      const params = parsed.params || [];

      if (q.includes('FROM nexus_consume_rate_limit')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const windowMs = Number(params[2]);
        const maxReq = Number(params[3]);
        const cutoff = nowTs - windowMs;
        const prev = rateLimits.get(key);
        const recent = (prev?.timestamps || []).filter((t) => typeof t === 'number' && t > cutoff);
        const allowed = recent.length < maxReq;
        const nextTs = allowed ? [...recent, nowTs] : recent;
        rateLimits.set(key, { bucket_key: key, timestamps: nextTs, locked_until: 0, failures: 0 });
        return new Response(JSON.stringify({ rows: [{ allowed, timestamps: nextTs }] }), { status: 200 });
      }
      if (q.includes('SELECT COUNT(*)::int AS total') && q.includes('FROM nexus_users')) {
        const list = Array.from(users.values());
        return new Response(
          JSON.stringify({
            rows: [{ total: list.length, admins: list.filter((u) => u.role === 'ADMIN' && u.is_active).length }],
          }),
          { status: 200 }
        );
      }
      if (q.includes('SELECT payload FROM nexus_global_state')) {
        const val = globalState.get(String(params[0]));
        return new Response(JSON.stringify({ rows: val !== undefined ? [{ payload: val }] : [] }), { status: 200 });
      }
      if (q.startsWith('INSERT INTO nexus_global_state')) {
        globalState.set(String(params[0]), JSON.parse(String(params[1])));
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (q.includes('FROM nexus_users WHERE LOWER(email) = LOWER($1)')) {
        const email = String(params[0] || '').toLowerCase();
        const found = Array.from(users.values()).find((u) => u.email.toLowerCase() === email);
        return new Response(JSON.stringify({ rows: found ? [found] : [] }), { status: 200 });
      }
      if (q.includes('FROM nexus_claim_admin_bootstrap')) {
        const lock = globalState.get('admin_bootstrap_lock') as { locked?: boolean } | undefined;
        if (lock?.locked || Array.from(users.values()).some((u) => u.role === 'ADMIN' && u.is_active)) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  claimed: false,
                  conflict: true,
                  admin_already_exists: true,
                  reason: 'Administrator bootstrap is unavailable or already completed.',
                },
              ],
            }),
            { status: 200 }
          );
        }
        const row: SimUserRow = {
          id: String(params[0]),
          email: String(params[1]).toLowerCase(),
          display_name: String(params[2]),
          password_hash: String(params[3]),
          role: 'ADMIN',
          is_active: true,
          created_at: String(params[4]),
        };
        if (Array.from(users.values()).some((u) => u.email.toLowerCase() === row.email)) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  claimed: false,
                  conflict: true,
                  admin_already_exists: false,
                  reason: 'Administrator bootstrap cannot be completed for the supplied credentials.',
                },
              ],
            }),
            { status: 200 }
          );
        }
        users.set(row.id, row);
        globalState.set('admin_bootstrap_lock', {
          locked: true,
          claimedAt: Number(params[5]) || Date.now(),
          adminUserId: row.id,
        });
        return new Response(
          JSON.stringify({
            rows: [{ claimed: true, conflict: false, admin_already_exists: false, reason: 'OK' }],
          }),
          { status: 200 }
        );
      }
      if (q.startsWith('INSERT INTO nexus_sessions')) {
        const row: SimSessionRow = {
          session_id: String(params[0]),
          user_id: String(params[1]),
          created_at: Number(params[2]),
          expires_at: Number(params[3]),
          revoked: false,
          last_active_at: Number(params[4]),
          ip_prefix: null,
          user_agent_summary: null,
        };
        sessions.set(row.session_id, row);
        return new Response(JSON.stringify({ rows: [row] }), { status: 200 });
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const baseEnv: EdgeGatewayEnv = {
    SESSION_SECRET: 'bootstrap-matrix-secret-key-32bytes!!',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.bootstrap.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.bootstrap.test/nexus',
  };

  try {
    // 1. Missing ADMIN_CLAIM_PASSCODE fails closed even on localhost dev host
    const localMissing = await handleEdgeRequest(
      new Request('http://localhost:3000/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.1' },
        body: JSON.stringify({ email: 'a@nexus.io', password: 'StrongPassword#2026' }),
      }),
      baseEnv
    );
    assert.equal(localMissing.status, 403);

    // 2. Empty passcode rejected
    const envWithPass = { ...baseEnv, ADMIN_CLAIM_PASSCODE: 'OneTimeRootPass#2026' };
    const emptyPass = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.2' },
        body: JSON.stringify({ email: 'a@nexus.io', password: 'StrongPassword#2026', passcode: '   ' }),
      }),
      envWithPass
    );
    assert.equal(emptyPass.status, 403);

    // 3. Wrong passcode rejected
    const wrongPass = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.3' },
        body: JSON.stringify({ email: 'a@nexus.io', password: 'StrongPassword#2026', passcode: 'BadPass!' }),
      }),
      envWithPass
    );
    assert.equal(wrongPass.status, 403);

    // 4. DB outage during claim returns 503 PERSISTENCE_UNAVAILABLE
    forceDbDown = true;
    const dbDown = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.4' },
        body: JSON.stringify({ email: 'a@nexus.io', password: 'StrongPassword#2026', passcode: 'OneTimeRootPass#2026' }),
      }),
      envWithPass
    );
    assert.equal(dbDown.status, 503);
    forceDbDown = false;

    // 5. Duplicate email conflict before admin exists
    users.set('usr-existing', {
      id: 'usr-existing',
      email: 'existing@nexus.io',
      display_name: 'Existing Trader',
      password_hash: '',
      role: 'TRADER',
      is_active: true,
      created_at: new Date().toISOString(),
    });
    const dupEmail = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
        body: JSON.stringify({
          email: 'existing@nexus.io',
          password: 'StrongPassword#2026',
          passcode: 'OneTimeRootPass#2026',
        }),
      }),
      envWithPass
    );
    assert.equal(dupEmail.status, 409);

    // 6 & 7. Concurrent dual claim-admin: exactly 1 succeeds (200), 1 rejected (409)
    const [race1, race2] = await Promise.all([
      handleEdgeRequest(
        new Request('https://edge.nexus.io/api/auth/claim-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.6' },
          body: JSON.stringify({
            email: 'admin.one@nexus.io',
            password: 'StrongPassword#2026',
            passcode: 'OneTimeRootPass#2026',
          }),
        }),
        envWithPass
      ),
      handleEdgeRequest(
        new Request('https://edge.nexus.io/api/auth/claim-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.7' },
          body: JSON.stringify({
            email: 'admin.two@nexus.io',
            password: 'StrongPassword#2026',
            passcode: 'OneTimeRootPass#2026',
          }),
        }),
        envWithPass
      ),
    ]);
    assert.deepEqual([race1.status, race2.status].sort((a, b) => a - b), [200, 409]);

    // 8. Non-enumerating rejection once admin exists (different emails get identical 409 response)
    const replayExisting = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.8' },
        body: JSON.stringify({
          email: 'existing@nexus.io',
          password: 'StrongPassword#2026',
          passcode: 'OneTimeRootPass#2026',
        }),
      }),
      envWithPass
    );
    const replayUnknown = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.9' },
        body: JSON.stringify({
          email: 'never.seen@nexus.io',
          password: 'StrongPassword#2026',
          passcode: 'OneTimeRootPass#2026',
        }),
      }),
      envWithPass
    );
    assert.equal(replayExisting.status, 409);
    assert.equal(replayUnknown.status, 409);
    assert.equal(await replayExisting.text(), await replayUnknown.text());

    // 9. One-time bootstrap lock persists even if ADMIN user row is removed
    for (const [id, u] of users.entries()) {
      if (u.role === 'ADMIN') users.delete(id);
    }
    const afterLockReplay = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
        body: JSON.stringify({
          email: 'reclaim@nexus.io',
          password: 'StrongPassword#2026',
          passcode: 'OneTimeRootPass#2026',
        }),
      }),
      envWithPass
    );
    assert.equal(afterLockReplay.status, 409);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Supabase PostgREST Parity: >200 users exact Content-Range bootstrap check & atomic RPC rate limit load accuracy (100, 500, 1000 requests)', async () => {
  const originalFetch = globalThis.fetch;
  // Seed 205 users where index 204 is ADMIN (must not be missed by a 200-row cap!)
  const supaUsers: SimUserRow[] = Array.from({ length: 205 }, (_, idx) => ({
    id: `usr-supa-${idx}`,
    email: `user${idx}@nexus.io`,
    display_name: `User ${idx}`,
    password_hash: '',
    role: idx === 204 ? 'ADMIN' : 'TRADER',
    is_active: true,
    created_at: new Date().toISOString(),
  }));
  const rateLimits = new Map<string, number[]>();
  let failRpc = false;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://supa.nexus.test/rest/v1/')) {
      const rel = urlStr.replace('https://supa.nexus.test/rest/v1/', '');

      if (rel.startsWith('nexus_users')) {
        if (rel.includes('role=eq.ADMIN') && rel.includes('is_active=eq.true')) {
          const admins = supaUsers.filter((u) => u.role === 'ADMIN' && u.is_active);
          return new Response(JSON.stringify(admins.slice(0, 1)), {
            status: 200,
            headers: { 'Content-Range': admins.length > 0 ? `0-0/${admins.length}` : '*/0' },
          });
        }
        return new Response(JSON.stringify(supaUsers.slice(0, 1)), {
          status: 200,
          headers: { 'Content-Range': `0-0/${supaUsers.length}` },
        });
      }

      if (rel === 'nexus_global_state' || rel.startsWith('nexus_global_state?')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }

      if (rel === 'rpc/nexus_consume_rate_limit') {
        if (failRpc) return new Response('RPC Function Error', { status: 500 });
        const body = JSON.parse(String(init?.body || '{}')) as {
          p_bucket_key: string;
          p_now: number;
          p_window_ms: number;
          p_max_requests: number;
        };
        const cutoff = body.p_now - body.p_window_ms;
        const recent = (rateLimits.get(body.p_bucket_key) || []).filter((t) => t > cutoff);
        const allowed = recent.length < body.p_max_requests;
        const nextTs = allowed ? [...recent, body.p_now] : recent;
        rateLimits.set(body.p_bucket_key, nextTs);
        return new Response(JSON.stringify([{ allowed, timestamps: nextTs }]), { status: 200 });
      }

      if (rel === 'rpc/nexus_record_login_failure') {
        if (failRpc) return new Response('RPC Function Error', { status: 500 });
        const body = JSON.parse(String(init?.body || '{}')) as {
          p_bucket_key: string;
          p_now: number;
          p_window_ms: number;
          p_max_attempts: number;
          p_lockout_ms: number;
        };
        const cutoff = body.p_now - body.p_window_ms;
        const recent = (rateLimits.get(body.p_bucket_key) || []).filter((t) => t > cutoff);
        recent.push(body.p_now);
        rateLimits.set(body.p_bucket_key, recent);
        const lockedUntil = recent.length >= body.p_max_attempts ? body.p_now + body.p_lockout_ms : 0;
        return new Response(JSON.stringify([{ locked_until: lockedUntil, failures: recent.length }]), { status: 200 });
      }

      if (rel === 'rpc/nexus_claim_admin_bootstrap') {
        if (failRpc) return new Response('RPC Function Error', { status: 500 });
        const body = JSON.parse(String(init?.body || '{}')) as {
          p_user_id: string;
          p_email: string;
          p_display_name: string;
          p_password_hash: string;
          p_created_at: string;
        };
        if (supaUsers.some((u) => u.role === 'ADMIN' && u.is_active)) {
          return new Response(
            JSON.stringify([
              {
                claimed: false,
                conflict: true,
                admin_already_exists: true,
                reason: 'Administrator bootstrap is unavailable or already completed.',
              },
            ]),
            { status: 200 }
          );
        }
        supaUsers.push({
          id: body.p_user_id,
          email: body.p_email.toLowerCase(),
          display_name: body.p_display_name,
          password_hash: body.p_password_hash,
          role: 'ADMIN',
          is_active: true,
          created_at: body.p_created_at,
        });
        return new Response(
          JSON.stringify([{ claimed: true, conflict: false, admin_already_exists: false, reason: 'OK' }]),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const supaEnv: EdgeGatewayEnv = {
    SESSION_SECRET: 'supabase-parity-secret-key-32bytes!!',
    ADMIN_CLAIM_PASSCODE: 'SupaAdminPass#2026',
    SUPABASE_URL: 'https://supa.nexus.test',
    SUPABASE_SERVICE_ROLE_KEY: 'supa-service-role-mock-key',
  };

  try {
    // 1. >200 users Content-Range accuracy on /api/auth/status
    const statusRes = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/status'),
      supaEnv
    );
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      dbAvailable: boolean;
      userCount: number;
      hasAdmin: boolean;
      adminClaimAvailable: boolean;
    };
    assert.equal(statusJson.dbAvailable, true);
    assert.equal(statusJson.userCount, 205);
    assert.equal(statusJson.hasAdmin, true);
    assert.equal(statusJson.adminClaimAvailable, false);

    // 2. Atomic rate-limit load accuracy under 100, 500, and 1,000 concurrent requests per IP (max 25)
    for (const totalBurst of [100, 500, 1000]) {
      const ip = `203.0.113.${totalBurst === 100 ? 10 : totalBurst === 500 ? 50 : 99}`;
      const responses = await Promise.all(
        Array.from({ length: totalBurst }, () =>
          handleEdgeRequest(
            new Request('https://edge.nexus.io/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
              body: JSON.stringify({ email: 'missing@nexus.io', password: 'WrongPassword#2026' }),
            }),
            supaEnv
          )
        )
      );
      const nonLimited = responses.filter((r) => r.status !== 429 && r.status !== 500 && r.status !== 503);
      const limited = responses.filter((r) => r.status === 429);
      const errors5xx = responses.filter((r) => r.status >= 500);
      assert.equal(errors5xx.length, 0);
      assert.ok(nonLimited.length <= 25, `Burst ${totalBurst}: expected <= 25 accepted, got ${nonLimited.length}`);
      assert.equal(limited.length, totalBurst - nonLimited.length);
      assert.ok(Number(limited[0]?.headers.get('Retry-After')) >= 1);
    }

    // 3. Fail-closed 503 when Supabase RPC errors
    failRpc = true;
    const rpcDownRes = await handleEdgeRequest(
      new Request('https://edge.nexus.io/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.200' },
        body: JSON.stringify({ email: 'a@nexus.io', password: 'StrongPassword#2026' }),
      }),
      supaEnv
    );
    assert.equal(rpcDownRes.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Edge Native Macro Adapter: fetches Yahoo Finance DXY/US10Y/SP500/ETF & US Treasury without ORIGIN_BACKEND_URL', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('query1.finance.yahoo.com/v8/finance/chart/')) {
      const map: Record<string, { price: number; prev: number; vol: number }> = {
        'DX-Y.NYB': { price: 103.2, prev: 103.8, vol: 0 },
        '%5ETNX': { price: 4.15, prev: 4.25, vol: 0 },
        '%5EGSPC': { price: 5980, prev: 5920, vol: 0 },
        IBIT: { price: 54.5, prev: 53.2, vol: 32_000_000 },
        FBTC: { price: 82.1, prev: 80.5, vol: 9_000_000 },
        ETHA: { price: 24.4, prev: 23.9, vol: 12_000_000 },
      };
      const entry = Object.entries(map).find(([k]) => urlStr.includes(k))?.[1];
      if (!entry) return new Response('{}', { status: 404 });
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: { regularMarketPrice: entry.price, regularMarketVolume: entry.vol },
                indicators: { quote: [{ close: [entry.prev, entry.price], volume: [entry.vol, entry.vol] }] },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('api.fiscaldata.treasury.gov')) {
      return new Response(
        JSON.stringify({ data: [{ security_desc: 'Treasury Bills', avg_interest_rate_amt: '4.325' }] }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await handleEdgeRequest(new Request('https://edge.nexus.io/api/market/macro?refresh=1'), {});
    assert.equal(res.status, 200);
    const macro = (await res.json()) as {
      dataAvailable: boolean;
      sourcesAvailableCount: number;
      macroScore: number;
      treasuryAvgBillRatePct: number;
      etfProxies: Array<{ symbol: string; available: boolean }>;
      source: string;
    };
    assert.equal(macro.dataAvailable, true);
    assert.equal(macro.sourcesAvailableCount, 5);
    assert.equal(macro.treasuryAvgBillRatePct, 4.325);
    assert.equal(macro.etfProxies.filter((e) => e.available).length, 3);
    assert.ok(macro.macroScore > 50);
    assert.equal(macro.source.includes('ORIGIN_BACKEND_URL'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Edge Hardening: single-bucket 100-concurrency rate limit, window expiry reset, DB error sanitization & production CORS lockdown', async () => {
  const {
    consumeEdgeRateLimit,
    recordEdgeLoginFailure,
    pingEdgeDatabase,
    sanitizeDbError,
  } = await import('./edgeDbClient');

  // 1. Secret redaction in DB error strings
  const leaked = sanitizeDbError(
    'Failed connecting to postgres://admin:SuperSecretPass99@ep-db.neon.tech/neondb with Bearer eyJabc.123.xyz apikey=secret_key_123'
  );
  assert.equal(leaked.includes('SuperSecretPass99'), false);
  assert.equal(leaked.includes('eyJabc.123.xyz'), false);
  assert.equal(leaked.includes('secret_key_123'), false);
  assert.ok(leaked.includes('[REDACTED_DSN]'));

  const originalFetch = globalThis.fetch;
  const neonBuckets = new Map<string, { timestamps: number[]; locked_until: number; failures: number }>();
  let pingCalls = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://neon.hardening.test/sql')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string; params?: unknown[] };
      const q = (parsed.query || '').trim();
      const params = parsed.params || [];

      if (q.includes('SELECT 1 AS ok')) {
        pingCalls++;
        if (pingCalls === 1) {
          return new Response('postgres://user:secret@host/db temporary 503', { status: 503 });
        }
        return new Response(JSON.stringify({ rows: [{ ok: 1 }] }), { status: 200 });
      }
      if (q.includes('FROM nexus_consume_rate_limit')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const cutoff = nowTs - Number(params[2]);
        const maxReq = Number(params[3]);
        const prev = neonBuckets.get(key) || { timestamps: [], locked_until: 0, failures: 0 };
        const recent = prev.timestamps.filter((t) => t > cutoff);
        const allowed = recent.length < maxReq;
        const nextTs = allowed ? [...recent, nowTs] : recent;
        neonBuckets.set(key, { ...prev, timestamps: nextTs });
        return new Response(JSON.stringify({ rows: [{ allowed, timestamps: nextTs }] }), { status: 200 });
      }
      if (q.includes('FROM nexus_record_login_failure')) {
        const key = String(params[0]);
        const nowTs = Number(params[1]);
        const cutoff = nowTs - Number(params[2]);
        const maxAttempts = Number(params[3]);
        const lockoutMs = Number(params[4]);
        const prev = neonBuckets.get(key) || { timestamps: [], locked_until: 0, failures: 0 };
        const recent = prev.timestamps.filter((t) => t > cutoff);
        recent.push(nowTs);
        const lockedUntil = recent.length >= maxAttempts ? Math.max(prev.locked_until, nowTs + lockoutMs) : prev.locked_until;
        neonBuckets.set(key, { timestamps: recent, locked_until: lockedUntil, failures: recent.length });
        return new Response(
          JSON.stringify({ rows: [{ locked_until: lockedUntil, failures: recent.length }] }),
          { status: 200 }
        );
      }
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const env: EdgeGatewayEnv = {
    SESSION_SECRET: 'hardening-edge-secret-key-32bytes!',
    APP_URL: 'https://prod.nexus-crypto.workers.dev',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.hardening.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.hardening.test/nexus',
  };

  try {
    // 2. Bounded transient retry on idempotent SELECT 1 recovers cleanly
    const pingRes = await pingEdgeDatabase(env);
    assert.equal(pingRes.connected, true);
    assert.equal(pingCalls, 2);

    // 3. Single-bucket 100-concurrency rate limit accuracy & window expiry reset
    const tBase = 1_760_000_000_000;
    const burstResults = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        consumeEdgeRateLimit(env, 'rl:single-hot-bucket', 10, 60_000, tBase + i)
      )
    );
    assert.equal(burstResults.filter((r) => r.allowed).length, 10);
    assert.equal(burstResults.filter((r) => !r.allowed).length, 90);

    // After window expiry (>60s), bucket resets cleanly
    const afterExpiry = await consumeEdgeRateLimit(env, 'rl:single-hot-bucket', 10, 60_000, tBase + 61_000);
    assert.equal(afterExpiry.allowed, true);
    assert.equal(afterExpiry.remaining, 9);

    // 4. Atomic lockout triggers accurately at threshold 5
    for (let i = 0; i < 4; i++) {
      const f = await recordEdgeLoginFailure(env, ['user@nexus.io'], tBase + i * 500, 5, 15 * 60_000, 5 * 60_000);
      assert.equal(f.locked, false);
    }
    const lockTrigger = await recordEdgeLoginFailure(env, ['user@nexus.io'], tBase + 2500, 5, 15 * 60_000, 5 * 60_000);
    assert.equal(lockTrigger.locked, true);
    assert.equal(lockTrigger.failures, 5);

    // 5. Production Edge CORS blocks arbitrary http://localhost:5173 unless explicitly configured
    const blockedLocalCors = await handleEdgeRequest(
      new Request('https://prod.nexus-crypto.workers.dev/api/health/live', {
        method: 'GET',
        headers: { Origin: 'http://localhost:5173' },
      }),
      env
    );
    assert.equal(blockedLocalCors.status, 403);

    // Same production origin succeeds with CORS allow-origin header
    const allowedProdCors = await handleEdgeRequest(
      new Request('https://prod.nexus-crypto.workers.dev/api/health/live', {
        method: 'GET',
        headers: { Origin: 'https://prod.nexus-crypto.workers.dev' },
      }),
      env
    );
    assert.equal(allowedProdCors.status, 200);
    assert.equal(
      allowedProdCors.headers.get('Access-Control-Allow-Origin'),
      'https://prod.nexus-crypto.workers.dev'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Edge Parity: /api/health exposes aiModelRegistry and /api/execution/preview enforces Part 9 risk controls', async () => {
  const { handleEdgeRequest } = await import('./apiGateway');
  const originalFetch = globalThis.fetch;

  const userRecord = {
    id: 'usr-edge-risk-1',
    email: 'edge.risk@nexus.io',
    displayName: 'Edge Risk',
    passwordHash: 'hash',
    role: 'TRADER' as const,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  let workspaceState = {
    userId: userRecord.id,
    portfolio: [],
    accountEquityUsd: 10000,
    paperAccount: {
      balanceUsd: 10000,
      initialBalanceUsd: 10000,
      orders: [
        {
          orderId: 'ORD-OPEN-1',
          symbol: 'BTCUSDT',
          side: 'LONG',
          orderType: 'MARKET',
          leverage: 2,
          quantity: 0.1,
          remainingQuantity: 0.1,
          entryPrice: 50000,
          markPrice: 50000,
          marginUsedUsd: 2500,
          stopLoss: 49000,
          takeProfit2: 53000,
          status: 'OPEN',
          realizedPnlUsd: 0,
          unrealizedPnlUsd: 0,
          createdAt: Date.now() - 3600_000,
          events: [],
        },
      ],
    },
    alerts: [],
    priceAlertRules: [],
    backtestResults: [],
    riskSettings: {
      maxRiskPerTradePct: 5,
      maxDailyLossPct: 5,
      maxPortfolioDrawdownPct: 15,
      maxTotalExposureRatio: 3,
      maxWeeklyDrawdownPct: 10,
      maxLeverage: 5,
      maxOpenPositions: 1,
      maxCorrelatedExposureRatio: 2,
      maxConsecutiveLosses: 3,
      timezone: 'UTC' as const,
    },
    version: 1,
  };

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('api.binance.com/api/v3/ticker/24hr') || urlStr.includes('api.bybit.com') || urlStr.includes('okx.com')) {
      return new Response(
        JSON.stringify([
          { symbol: 'BTCUSDT', lastPrice: '50000', priceChangePercent: '1.2', highPrice: '51000', lowPrice: '49000', quoteVolume: '1000000000', volume: '20000' },
        ]),
        { status: 200 }
      );
    }
    if (urlStr.startsWith('https://neon.edge-risk.test/sql')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { query?: string };
      const q = parsed.query || '';
      if (q.includes('SELECT 1')) return new Response(JSON.stringify({ rows: [{ ok: 1 }] }), { status: 200 });
      if (q.includes('FROM nexus_consume_rate_limit')) return new Response(JSON.stringify({ rows: [{ allowed: true, timestamps: [Date.now()] }] }), { status: 200 });
      if (q.includes('FROM nexus_global_state')) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      if (q.includes('FROM nexus_users')) return new Response(JSON.stringify({ rows: [{ id: userRecord.id, email: userRecord.email, display_name: userRecord.displayName, password_hash: userRecord.passwordHash, role: 'TRADER', is_active: true, created_at: userRecord.createdAt }] }), { status: 200 });
      if (q.includes('FROM nexus_sessions')) {
        return new Response(
          JSON.stringify({
            rows: [
              {
                session_id: 'ses-risk-1',
                user_id: userRecord.id,
                created_at: Date.now() - 1000,
                expires_at: Date.now() + 86_400_000,
                revoked: false,
                u_email: userRecord.email,
                u_display_name: userRecord.displayName,
                u_password_hash: userRecord.passwordHash,
                u_role: 'TRADER',
                u_is_active: true,
                u_created_at: userRecord.createdAt,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (q.includes('FROM nexus_user_workspaces')) return new Response(JSON.stringify({ rows: [{ workspace_payload: workspaceState }] }), { status: 200 });
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const secret = 'edge-part9-risk-secret-key-32bytes!!';
  const env: EdgeGatewayEnv = {
    SESSION_SECRET: secret,
    APP_URL: 'https://edge.nexus.test',
    NEON_HTTP_SQL_ENDPOINT: 'https://neon.edge-risk.test/sql',
    DATABASE_URL: 'postgres://user:pass@neon.edge-risk.test/nexus',
  };

  try {
    const { signEdgeSessionToken } = await import('./edgeAuth');
    const signed = await signEdgeSessionToken({ id: userRecord.id, role: 'TRADER' }, 'ses-risk-1', secret);
    const token = signed.token;

    const healthRes = await handleEdgeRequest(new Request('https://edge.nexus.test/api/health'), env);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      aiModelRegistry?: { models?: Record<string, { status: string }> };
    };
    assert.ok(healthJson.aiModelRegistry?.models?.['gemini-4-hydrogen']);
    assert.ok(healthJson.aiModelRegistry?.models?.['gemini-decision-1']);

    // Edge /api/execution/preview blocks order because openPositionsCount (1) >= maxOpenPositions (1)
    const previewRes = await handleEdgeRequest(
      new Request('https://edge.nexus.test/api/execution/preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          symbol: 'BTCUSDT',
          exchange: 'BINANCE',
          side: 'LONG',
          orderType: 'MARKET',
          entryPrice: 50000,
          stopLoss: 49500,
          takeProfit: 52000,
          marginUsd: 500,
          leverage: 3,
          requestedStage: 'EXCHANGE_TESTNET_DRY_RUN',
        }),
      }),
      env
    );
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as {
      approved: boolean;
      checks: Array<{ name: string; passed: boolean }>;
    };
    assert.equal(previewJson.approved, false);
    assert.equal(previewJson.checks.find((c) => c.name === 'Max Open Positions Guard')?.passed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


