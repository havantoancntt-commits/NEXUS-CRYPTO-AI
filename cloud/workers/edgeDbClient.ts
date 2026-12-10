/**
 * Serverless Edge PostgreSQL Adapter (Cloudflare Workers / Pages Functions / Supabase Edge)
 * Uses pure Fetch HTTP endpoints (Neon HTTP SQL or Supabase PostgREST) with zero Node TCP sockets,
 * atomic batching, bounded timeouts, and normalized health/read helpers.
 */

import type { AlertEvent, DebateSession, TradingSignal } from '../../src/engine/types';
import type { KillSwitchState } from '../../server/securityCore';
import type { PersistedWorkspacePayload } from '../../server/postgresAdapter';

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

export interface EdgeAuthBootstrapSummary {
  dbAvailable: boolean;
  hasUsers: boolean;
  hasAdmin: boolean;
  adminClaimAvailable: boolean;
  userCount: number;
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

export function isEdgeDbConfigured(env: EdgeDbEnv): boolean {
  return Boolean(
    (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) ||
      (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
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

async function querySupabaseRest<T = Record<string, unknown>>(
  env: EdgeDbEnv,
  pathWithQuery: string
): Promise<EdgeDbQueryResult<T>> {
  const baseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const startedAt = Date.now();
  if (!baseUrl || !key) {
    return {
      ok: false,
      provider: 'UNCONFIGURED',
      rows: [],
      error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.',
      latencyMs: 0,
    };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${pathWithQuery}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        provider: 'SUPABASE_REST',
        rows: [],
        error: `Supabase REST HTTP ${res.status}`,
        latencyMs: Date.now() - startedAt,
      };
    }
    const rows = (await res.json()) as T[];
    return {
      ok: true,
      provider: 'SUPABASE_REST',
      rows: Array.isArray(rows) ? rows : [],
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'SUPABASE_REST',
      rows: [],
      error: err instanceof Error ? err.message : 'Supabase REST query failed',
      latencyMs: Date.now() - startedAt,
    };
  }
}

export async function pingEdgeDatabase(env: EdgeDbEnv): Promise<EdgeDbHealthStatus> {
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
    const res = await querySupabaseRest<{ state_key?: string }>(
      env,
      'nexus_global_state?select=state_key&limit=1'
    );
    return {
      configured: true,
      connected: res.ok,
      provider: 'SUPABASE_REST',
      latencyMs: res.latencyMs,
      error: res.ok ? null : res.error || 'Supabase REST ping failed',
    };
  }

  return {
    configured: false,
    connected: false,
    provider: 'UNCONFIGURED',
    latencyMs: 0,
    error: null,
  };
}

export async function readEdgeGlobalState<T = unknown>(
  env: EdgeDbEnv,
  stateKey: string
): Promise<T | null> {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ payload: T }>(
      env,
      'SELECT payload FROM nexus_global_state WHERE state_key = $1 LIMIT 1',
      [stateKey]
    );
    return res.ok && res.rows[0] ? res.rows[0].payload : null;
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ payload: T }>(
      env,
      `nexus_global_state?state_key=eq.${encodeURIComponent(stateKey)}&select=payload&limit=1`
    );
    return res.ok && res.rows[0] ? res.rows[0].payload : null;
  }

  return null;
}

export async function readEdgeSignals(env: EdgeDbEnv, limit = 80): Promise<TradingSignal[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ payload: TradingSignal }>(
      env,
      'SELECT payload FROM nexus_signals ORDER BY detected_at DESC LIMIT $1',
      [safeLimit]
    );
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ payload: TradingSignal }>(
      env,
      `nexus_signals?select=payload&order=detected_at.desc&limit=${safeLimit}`
    );
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }

  return [];
}

export async function readEdgeDebates(env: EdgeDbEnv, limit = 25): Promise<DebateSession[]> {
  const safeLimit = Math.min(40, Math.max(1, Math.round(limit)));
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ payload: DebateSession }>(
      env,
      'SELECT payload FROM nexus_debates ORDER BY created_at DESC LIMIT $1',
      [safeLimit]
    );
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ payload: DebateSession }>(
      env,
      `nexus_debates?select=payload&order=created_at.desc&limit=${safeLimit}`
    );
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }

  return [];
}

export async function readEdgeGlobalAlerts(env: EdgeDbEnv): Promise<AlertEvent[]> {
  const alerts = await readEdgeGlobalState<AlertEvent[]>(env, 'global_alerts');
  return Array.isArray(alerts) ? alerts : [];
}

export async function readEdgeKillSwitch(
  env: EdgeDbEnv,
  maintenanceMode = false
): Promise<KillSwitchState> {
  const fallback: KillSwitchState = {
    enabled: maintenanceMode,
    reason: maintenanceMode ? 'Platform maintenance mode enabled on Edge.' : '',
    updatedBy: maintenanceMode ? 'edge-env' : null,
    updatedAt: null,
    maxDailyLossPct: 5,
    maxPortfolioDrawdownPct: 15,
    maxTotalExposureRatio: 3,
  };
  const stored = await readEdgeGlobalState<Partial<KillSwitchState>>(env, 'kill_switch');
  if (!stored || typeof stored !== 'object') {
    return fallback;
  }
  return {
    ...fallback,
    ...stored,
    enabled: Boolean(stored.enabled) || maintenanceMode,
    reason:
      maintenanceMode && !stored.reason
        ? 'Platform maintenance mode enabled on Edge.'
        : stored.reason || '',
  };
}

export async function readEdgeUserWorkspace(
  env: EdgeDbEnv,
  userId: string
): Promise<PersistedWorkspacePayload | null> {
  if (!userId) return null;
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ workspace_payload: PersistedWorkspacePayload }>(
      env,
      'SELECT workspace_payload FROM nexus_user_workspaces WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return res.ok && res.rows[0] ? res.rows[0].workspace_payload : null;
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ workspace_payload: PersistedWorkspacePayload }>(
      env,
      `nexus_user_workspaces?user_id=eq.${encodeURIComponent(userId)}&select=workspace_payload&limit=1`
    );
    return res.ok && res.rows[0] ? res.rows[0].workspace_payload : null;
  }

  return null;
}

export async function readEdgeAuthBootstrapSummary(env: EdgeDbEnv): Promise<EdgeAuthBootstrapSummary> {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ total: number | string; admins: number | string }>(
      env,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE role = 'ADMIN' AND is_active = TRUE)::int AS admins
       FROM nexus_users`
    );
    if (!res.ok || !res.rows[0]) {
      return {
        dbAvailable: false,
        hasUsers: false,
        hasAdmin: false,
        adminClaimAvailable: false,
        userCount: 0,
      };
    }
    const total = Number(res.rows[0].total) || 0;
    const admins = Number(res.rows[0].admins) || 0;
    return {
      dbAvailable: true,
      hasUsers: total > 0,
      hasAdmin: admins > 0,
      adminClaimAvailable: admins === 0,
      userCount: total,
    };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ role: string; is_active: boolean }>(
      env,
      'nexus_users?select=role,is_active&limit=200'
    );
    if (!res.ok) {
      return {
        dbAvailable: false,
        hasUsers: false,
        hasAdmin: false,
        adminClaimAvailable: false,
        userCount: 0,
      };
    }
    const total = res.rows.length;
    const admins = res.rows.filter((r) => r.role === 'ADMIN' && r.is_active).length;
    return {
      dbAvailable: true,
      hasUsers: total > 0,
      hasAdmin: admins > 0,
      adminClaimAvailable: admins === 0,
      userCount: total,
    };
  }

  return {
    dbAvailable: false,
    hasUsers: false,
    hasAdmin: false,
    adminClaimAvailable: false,
    userCount: 0,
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
