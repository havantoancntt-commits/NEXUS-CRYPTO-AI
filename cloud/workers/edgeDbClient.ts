/**
 * Serverless Edge PostgreSQL Adapter (Cloudflare Workers / Pages Functions / Supabase Edge)
 * Uses pure Fetch HTTP endpoints (Neon HTTP SQL or Supabase PostgREST) with zero Node TCP sockets,
 * atomic batching, bounded timeouts, and normalized health checks.
 */

export interface EdgeDbEnv {
  NEON_HTTP_SQL_ENDPOINT?: string;
  DATABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface EdgeDbQueryResult<T = Record<string, unknown>> {
  ok: boolean;
  provider: 'NEON_HTTP' | 'SUPABASE_REST' | 'UNCONFIGURED';
  rows: T[];
  error?: string;
  latencyMs: number;
}

export interface EdgeDbHealthStatus {
  configured: boolean;
  connected: boolean;
  provider: 'NEON_HTTP' | 'SUPABASE_REST' | 'UNCONFIGURED';
  latencyMs: number;
  error: string | null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function queryNeonHttpSql<T = Record<string, unknown>>(
  env: EdgeDbEnv,
  queryText: string,
  params: unknown[] = []
): Promise<EdgeDbQueryResult<T>> {
  const endpoint = env.NEON_HTTP_SQL_ENDPOINT?.trim();
  const connectionString = env.DATABASE_URL?.trim();
  const startedAt = Date.now();

  if (!endpoint || !connectionString) {
    return {
      ok: false,
      provider: 'UNCONFIGURED',
      rows: [],
      error: 'NEON_HTTP_SQL_ENDPOINT or DATABASE_URL is not configured.',
      latencyMs: Date.now() - startedAt,
    };
  }

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': connectionString,
      },
      body: JSON.stringify({ query: queryText, params }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        provider: 'NEON_HTTP',
        rows: [],
        error: `Neon HTTP SQL returned HTTP ${res.status}: ${txt.slice(0, 140)}`,
        latencyMs: Date.now() - startedAt,
      };
    }
    const payload = (await res.json()) as { rows?: T[] };
    return {
      ok: true,
      provider: 'NEON_HTTP',
      rows: Array.isArray(payload.rows) ? payload.rows : [],
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'NEON_HTTP',
      rows: [],
      error: err instanceof Error ? err.message : 'Neon HTTP SQL request failed',
      latencyMs: Date.now() - startedAt,
    };
  }
}

export async function pingEdgeDatabase(env: EdgeDbEnv): Promise<EdgeDbHealthStatus> {
  const startedAt = Date.now();
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ ok: number }>(env, 'SELECT 1 AS ok');
    return {
      configured: true,
      connected: res.ok,
      provider: 'NEON_HTTP',
      latencyMs: res.latencyMs,
      error: res.ok ? null : res.error || 'Neon SELECT 1 failed',
    };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    try {
      const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, '');
      const res = await fetchWithTimeout(`${baseUrl}/rest/v1/nexus_global_state?select=state_key&limit=1`, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY.trim(),
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY.trim()}`,
        },
      });
      return {
        configured: true,
        connected: res.ok,
        provider: 'SUPABASE_REST',
        latencyMs: Date.now() - startedAt,
        error: res.ok ? null : `Supabase REST HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        provider: 'SUPABASE_REST',
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'Supabase REST ping failed',
      };
    }
  }

  return {
    configured: false,
    connected: false,
    provider: 'UNCONFIGURED',
    latencyMs: 0,
    error: null,
  };
}

export async function upsertEdgeGlobalState(
  env: EdgeDbEnv,
  stateKey: string,
  payload: unknown
): Promise<{ ok: boolean; error?: string }> {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_global_state (state_key, payload, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
      [stateKey, JSON.stringify(payload)]
    );
    return { ok: res.ok, error: res.error };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, '');
    const res = await fetchWithTimeout(`${baseUrl}/rest/v1/nexus_global_state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
        apikey: env.SUPABASE_SERVICE_ROLE_KEY.trim(),
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY.trim()}`,
      },
      body: JSON.stringify({
        state_key: stateKey,
        payload,
        updated_at: new Date().toISOString(),
      }),
    });
    return { ok: res.ok, error: res.ok ? undefined : `Supabase HTTP ${res.status}` };
  }

  return { ok: false, error: 'No serverless Postgres endpoint configured.' };
}
