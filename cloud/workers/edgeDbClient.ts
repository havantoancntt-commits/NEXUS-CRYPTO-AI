/**
 * Serverless Edge PostgreSQL Adapter (Cloudflare Workers / Pages Functions / Supabase Edge)
 * Uses pure Fetch HTTP endpoints (Neon HTTP SQL or Supabase PostgREST) with zero Node TCP sockets,
 * atomic optimistic CAS workspace writes, immediate session revocation checks, distributed rate limits,
 * and bounded query timeouts.
 */

import type { AlertEvent, DebateSession, TradingSignal } from '../../src/engine/types';
import type { AuditLogEntry, KillSwitchState, StoredUserRecord, UserRole } from '../../server/securityCore';
import type { PersistedWorkspacePayload, StoredSessionRecord, UserRiskSettings } from '../../server/postgresAdapter';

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
  totalCount?: number;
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

export type EdgeSessionLookupResult =
  | { status: 'ACTIVE'; session: StoredSessionRecord; user: StoredUserRecord }
  | { status: 'INVALID' }
  | { status: 'UNCONFIGURED' }
  | { status: 'DB_ERROR'; error: string };

export interface EdgeWorkspaceInternal extends PersistedWorkspacePayload {
  _rev?: number;
  backtestResults: unknown[];
}

export interface EdgeRateLimitRow {
  bucket_key: string;
  timestamps: number[];
  locked_until: number;
  failures: number;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 4000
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

function getEdgeDbProvider(env: EdgeDbEnv): 'NEON_HTTP' | 'SUPABASE_REST' | 'UNCONFIGURED' {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) return 'NEON_HTTP';
  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return 'SUPABASE_REST';
  return 'UNCONFIGURED';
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
  pathWithQuery: string,
  init: { method?: string; body?: unknown; prefer?: string } = {}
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
    const headers: Record<string, string> = {
      apikey: key,
      Authorization: `Bearer ${key}`,
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (init.prefer) {
      headers.Prefer = init.prefer;
    }
    const res = await fetchWithTimeout(`${baseUrl}/rest/v1/${pathWithQuery}`, {
      method: init.method || 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        provider: 'SUPABASE_REST',
        rows: [],
        error: `Supabase REST HTTP ${res.status}: ${txt.slice(0, 140)}`,
        latencyMs: Date.now() - startedAt,
      };
    }
    const text = await res.text().catch(() => '');
    const parsed = text ? (JSON.parse(text) as T | T[]) : [];
    const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    let totalCount: number | undefined;
    const contentRange = res.headers?.get?.('content-range');
    if (contentRange) {
      const slashIdx = contentRange.lastIndexOf('/');
      if (slashIdx >= 0) {
        const rawTotal = contentRange.slice(slashIdx + 1).trim();
        if (/^\d+$/.test(rawTotal)) {
          totalCount = Number(rawTotal);
        }
      }
    }
    return {
      ok: true,
      provider: 'SUPABASE_REST',
      rows,
      totalCount,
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

// ==================== GLOBAL STATE, SIGNALS, DEBATES, ALERTS ====================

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
    const res = await querySupabaseRest(env, 'nexus_global_state', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        state_key: stateKey,
        payload,
        updated_at: new Date().toISOString(),
      },
    });
    return { ok: res.ok, error: res.error };
  }

  return { ok: false, error: 'No serverless Postgres endpoint configured.' };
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

export async function upsertEdgeSignal(
  env: EdgeDbEnv,
  sig: TradingSignal
): Promise<{ ok: boolean; error?: string }> {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_signals (signal_id, symbol, timeframe, direction, status, detected_at, payload, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
       ON CONFLICT (signal_id) DO UPDATE SET
         status = EXCLUDED.status,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [sig.signalId, sig.symbol, sig.timeframe, sig.direction, sig.status, sig.detectedAt, JSON.stringify(sig)]
    );
    return { ok: res.ok, error: res.error };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest(env, 'nexus_signals', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        signal_id: sig.signalId,
        symbol: sig.symbol,
        timeframe: sig.timeframe,
        direction: sig.direction,
        status: sig.status,
        detected_at: sig.detectedAt,
        payload: sig,
        updated_at: new Date().toISOString(),
      },
    });
    return { ok: res.ok, error: res.error };
  }

  return { ok: false, error: 'Database unconfigured.' };
}

export async function upsertEdgeSignalsBatch(
  env: EdgeDbEnv,
  signals: TradingSignal[]
): Promise<{ ok: boolean; saved: number }> {
  let saved = 0;
  for (const sig of signals.slice(0, 100)) {
    const res = await upsertEdgeSignal(env, sig);
    if (res.ok) saved++;
  }
  return { ok: saved === Math.min(signals.length, 100) || signals.length === 0, saved };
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

export async function insertEdgeDebate(
  env: EdgeDbEnv,
  debate: DebateSession
): Promise<{ ok: boolean; error?: string }> {
  const ts = debate.completedAt || debate.startedAt || Date.now();
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_debates (session_id, symbol, created_at, payload)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (session_id) DO UPDATE SET payload = EXCLUDED.payload`,
      [debate.sessionId, debate.symbol, ts, JSON.stringify(debate)]
    );
    return { ok: res.ok, error: res.error };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest(env, 'nexus_debates', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        session_id: debate.sessionId,
        symbol: debate.symbol,
        created_at: ts,
        payload: debate,
      },
    });
    return { ok: res.ok, error: res.error };
  }

  return { ok: false, error: 'Database unconfigured.' };
}

export async function readEdgeGlobalAlerts(env: EdgeDbEnv): Promise<AlertEvent[]> {
  const alerts = await readEdgeGlobalState<AlertEvent[]>(env, 'global_alerts');
  return Array.isArray(alerts) ? alerts : [];
}

export async function upsertEdgeGlobalAlerts(
  env: EdgeDbEnv,
  alerts: AlertEvent[]
): Promise<{ ok: boolean; error?: string }> {
  return upsertEdgeGlobalState(env, 'global_alerts', alerts.slice(0, 120));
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

// ==================== USERS & DB-BACKED SESSION REVOCATION ====================

interface DbUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

function mapUserRow(row: DbUserRow): StoredUserRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
    role: row.role === 'ADMIN' ? 'ADMIN' : 'TRADER',
    isActive: row.is_active !== false,
    createdAt: String(row.created_at),
  };
}

export async function findEdgeUserByEmail(
  env: EdgeDbEnv,
  email: string
): Promise<{ ok: boolean; user: StoredUserRecord | null; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbUserRow>(
      env,
      'SELECT id, email, display_name, password_hash, role, is_active, created_at FROM nexus_users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [cleanEmail]
    );
    if (!res.ok) return { ok: false, user: null, error: res.error };
    return { ok: true, user: res.rows[0] ? mapUserRow(res.rows[0]) : null };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<DbUserRow>(
      env,
      `nexus_users?email=eq.${encodeURIComponent(cleanEmail)}&select=id,email,display_name,password_hash,role,is_active,created_at&limit=1`
    );
    if (!res.ok) return { ok: false, user: null, error: res.error };
    return { ok: true, user: res.rows[0] ? mapUserRow(res.rows[0]) : null };
  }
  return { ok: false, user: null, error: 'Database unconfigured.' };
}

export async function findEdgeUserById(
  env: EdgeDbEnv,
  userId: string
): Promise<{ ok: boolean; user: StoredUserRecord | null; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbUserRow>(
      env,
      'SELECT id, email, display_name, password_hash, role, is_active, created_at FROM nexus_users WHERE id = $1 LIMIT 1',
      [userId]
    );
    if (!res.ok) return { ok: false, user: null, error: res.error };
    return { ok: true, user: res.rows[0] ? mapUserRow(res.rows[0]) : null };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<DbUserRow>(
      env,
      `nexus_users?id=eq.${encodeURIComponent(userId)}&select=id,email,display_name,password_hash,role,is_active,created_at&limit=1`
    );
    if (!res.ok) return { ok: false, user: null, error: res.error };
    return { ok: true, user: res.rows[0] ? mapUserRow(res.rows[0]) : null };
  }
  return { ok: false, user: null, error: 'Database unconfigured.' };
}

export async function listEdgeUsers(
  env: EdgeDbEnv,
  limit = 100
): Promise<{ ok: boolean; users: StoredUserRecord[]; error?: string }> {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbUserRow>(
      env,
      'SELECT id, email, display_name, password_hash, role, is_active, created_at FROM nexus_users ORDER BY created_at ASC LIMIT $1',
      [safeLimit]
    );
    if (!res.ok) return { ok: false, users: [], error: res.error };
    return { ok: true, users: res.rows.map(mapUserRow) };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<DbUserRow>(
      env,
      `nexus_users?select=id,email,display_name,password_hash,role,is_active,created_at&order=created_at.asc&limit=${safeLimit}`
    );
    if (!res.ok) return { ok: false, users: [], error: res.error };
    return { ok: true, users: res.rows.map(mapUserRow) };
  }
  return { ok: false, users: [], error: 'Database unconfigured.' };
}

export async function createEdgeUser(
  env: EdgeDbEnv,
  user: StoredUserRecord
): Promise<{ ok: boolean; error?: string; conflict?: boolean }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
      [user.id, user.email.toLowerCase(), user.displayName, user.passwordHash, user.role, user.isActive, user.createdAt]
    );
    const conflict = Boolean(res.error && (res.error.includes('duplicate') || res.error.includes('409') || res.error.includes('unique')));
    return { ok: res.ok, error: res.error, conflict };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(env, 'nexus_users', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        id: user.id,
        email: user.email.toLowerCase(),
        display_name: user.displayName,
        password_hash: user.passwordHash,
        role: user.role,
        is_active: user.isActive,
        created_at: user.createdAt,
        updated_at: new Date().toISOString(),
      },
    });
    const conflict = Boolean(res.error && res.error.includes('409'));
    return { ok: res.ok, error: res.error, conflict };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function claimEdgeAdminUser(
  env: EdgeDbEnv,
  user: StoredUserRecord
): Promise<{ ok: boolean; error?: string; conflict?: boolean; adminAlreadyExists?: boolean }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'UNCONFIGURED') {
    return { ok: false, error: 'Database unconfigured.' };
  }

  const existingLock = await readEdgeGlobalState<{ locked?: boolean }>(env, 'admin_bootstrap_lock');
  if (existingLock?.locked) {
    return {
      ok: false,
      error: 'Administrator bootstrap is unavailable or already completed.',
      conflict: true,
      adminAlreadyExists: true,
    };
  }

  const cleanEmail = user.email.toLowerCase();
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<{ id: string }>(
      env,
      `INSERT INTO nexus_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
       SELECT $1, $2, $3, $4, 'ADMIN', TRUE, $5, NOW()
       WHERE NOT EXISTS (
         SELECT 1 FROM nexus_users WHERE role = 'ADMIN' AND is_active = TRUE
       )
       AND NOT EXISTS (
         SELECT 1 FROM nexus_global_state
         WHERE state_key = 'admin_bootstrap_lock' AND COALESCE((payload->>'locked')::boolean, FALSE) = TRUE
       )
       RETURNING id`,
      [user.id, cleanEmail, user.displayName, user.passwordHash, user.createdAt]
    );
    if (!res.ok) {
      const err = res.error || '';
      const adminConflict = err.includes('idx_nexus_users_single_active_admin');
      const dupConflict =
        adminConflict || err.includes('duplicate') || err.includes('409') || err.includes('unique');
      return {
        ok: false,
        error: adminConflict
          ? 'Administrator bootstrap is unavailable or already completed.'
          : res.error,
        conflict: dupConflict,
        adminAlreadyExists: adminConflict,
      };
    }
    if (res.rows.length === 0) {
      return {
        ok: false,
        error: 'Administrator bootstrap is unavailable or already completed.',
        conflict: true,
        adminAlreadyExists: true,
      };
    }
    await upsertEdgeGlobalState(env, 'admin_bootstrap_lock', {
      locked: true,
      claimedAt: Date.now(),
      adminUserId: user.id,
    });
    return { ok: true };
  }

  // SUPABASE_REST
  const created = await createEdgeUser(env, { ...user, role: 'ADMIN', isActive: true });
  if (!created.ok) {
    return { ok: false, error: created.error, conflict: created.conflict };
  }
  const adminsRes = await querySupabaseRest<{ id: string }>(
    env,
    'nexus_users?role=eq.ADMIN&is_active=eq.true&select=id&order=created_at.asc,id.asc&limit=5'
  );
  if (!adminsRes.ok) {
    await querySupabaseRest(env, `nexus_users?id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' });
    return { ok: false, error: adminsRes.error || 'Could not verify single-admin uniqueness.' };
  }
  if (adminsRes.rows.length > 1 && adminsRes.rows[0]?.id !== user.id) {
    await querySupabaseRest(env, `nexus_users?id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' });
    return {
      ok: false,
      error: 'Administrator bootstrap is unavailable or already completed.',
      conflict: true,
      adminAlreadyExists: true,
    };
  }
  await upsertEdgeGlobalState(env, 'admin_bootstrap_lock', {
    locked: true,
    claimedAt: Date.now(),
    adminUserId: user.id,
  });
  return { ok: true };
}

export async function updateEdgeUserPassword(
  env: EdgeDbEnv,
  userId: string,
  newPasswordHash: string
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      'UPDATE nexus_users SET password_hash = $2, updated_at = NOW() WHERE id = $1',
      [userId, newPasswordHash]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(
      env,
      `nexus_users?id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: { password_hash: newPasswordHash, updated_at: new Date().toISOString() },
      }
    );
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function updateEdgeUserActiveStatus(
  env: EdgeDbEnv,
  userId: string,
  isActive: boolean
): Promise<{ ok: boolean; user?: StoredUserRecord; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbUserRow>(
      env,
      'UPDATE nexus_users SET is_active = $2, updated_at = NOW() WHERE id = $1 RETURNING id, email, display_name, password_hash, role, is_active, created_at',
      [userId, isActive]
    );
    if (!res.ok) return { ok: false, error: res.error };
    return res.rows[0] ? { ok: true, user: mapUserRow(res.rows[0]) } : { ok: false, error: 'User not found.' };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<DbUserRow>(
      env,
      `nexus_users?id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { is_active: isActive, updated_at: new Date().toISOString() },
      }
    );
    if (!res.ok) return { ok: false, error: res.error };
    return res.rows[0] ? { ok: true, user: mapUserRow(res.rows[0]) } : { ok: false, error: 'User not found.' };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function createEdgeSession(
  env: EdgeDbEnv,
  ses: StoredSessionRecord
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_sessions (session_id, user_id, created_at, expires_at, revoked, last_active_at, ip_prefix, user_agent_summary)
       VALUES ($1, $2, $3, $4, FALSE, $5, $6, $7)
       ON CONFLICT (session_id) DO UPDATE SET
         expires_at = EXCLUDED.expires_at,
         revoked = FALSE,
         last_active_at = EXCLUDED.last_active_at,
         ip_prefix = EXCLUDED.ip_prefix,
         user_agent_summary = EXCLUDED.user_agent_summary`,
      [
        ses.sessionId,
        ses.userId,
        ses.createdAt,
        ses.expiresAt,
        ses.lastActiveAt ?? ses.createdAt,
        ses.ipPrefix ?? null,
        ses.userAgentSummary ?? null,
      ]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(env, 'nexus_sessions', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        session_id: ses.sessionId,
        user_id: ses.userId,
        created_at: ses.createdAt,
        expires_at: ses.expiresAt,
        revoked: false,
        last_active_at: ses.lastActiveAt ?? ses.createdAt,
        ip_prefix: ses.ipPrefix ?? null,
        user_agent_summary: ses.userAgentSummary ?? null,
      },
    });
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

interface DbSessionJoinRow {
  session_id: string;
  user_id: string;
  created_at: number | string;
  expires_at: number | string;
  revoked: boolean;
  last_active_at?: number | string | null;
  ip_prefix?: string | null;
  user_agent_summary?: string | null;
  u_email?: string;
  u_display_name?: string;
  u_password_hash?: string;
  u_role?: UserRole;
  u_is_active?: boolean;
  u_created_at?: string;
}

/**
 * Authoritative DB check for active, non-revoked session and active user record.
 * Guarantees that a revoked token or suspended user fails IMMEDIATELY even before JWT/HMAC `exp`.
 */
export async function findActiveEdgeSessionWithUser(
  env: EdgeDbEnv,
  sessionId: string
): Promise<EdgeSessionLookupResult> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'UNCONFIGURED') {
    return { status: 'UNCONFIGURED' };
  }

  const now = Date.now();
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbSessionJoinRow>(
      env,
      `SELECT s.session_id, s.user_id, s.created_at, s.expires_at, s.revoked,
              s.last_active_at, s.ip_prefix, s.user_agent_summary,
              u.email AS u_email, u.display_name AS u_display_name, u.password_hash AS u_password_hash,
              u.role AS u_role, u.is_active AS u_is_active, u.created_at AS u_created_at
       FROM nexus_sessions s
       JOIN nexus_users u ON u.id = s.user_id
       WHERE s.session_id = $1
       LIMIT 1`,
      [sessionId]
    );
    if (!res.ok) return { status: 'DB_ERROR', error: res.error || 'Session query failed' };
    const row = res.rows[0];
    if (!row || row.revoked || Number(row.expires_at) < now || row.u_is_active === false) {
      return { status: 'INVALID' };
    }
    return {
      status: 'ACTIVE',
      session: {
        sessionId: row.session_id,
        userId: row.user_id,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        revoked: Boolean(row.revoked),
        lastActiveAt: row.last_active_at != null ? Number(row.last_active_at) : undefined,
        ipPrefix: row.ip_prefix ?? undefined,
        userAgentSummary: row.user_agent_summary ?? undefined,
      },
      user: {
        id: row.user_id,
        email: row.u_email || '',
        displayName: row.u_display_name || (row.u_role === 'ADMIN' ? 'Administrator' : 'Trader'),
        passwordHash: row.u_password_hash || '',
        role: row.u_role === 'ADMIN' ? 'ADMIN' : 'TRADER',
        isActive: true,
        createdAt: String(row.u_created_at || new Date().toISOString()),
      },
    };
  }

  // Supabase REST fallback: query session row + user row explicitly
  const sesRes = await querySupabaseRest<DbSessionJoinRow>(
    env,
    `nexus_sessions?session_id=eq.${encodeURIComponent(sessionId)}&select=session_id,user_id,created_at,expires_at,revoked,last_active_at,ip_prefix,user_agent_summary&limit=1`
  );
  if (!sesRes.ok) return { status: 'DB_ERROR', error: sesRes.error || 'Session lookup failed' };
  const sRow = sesRes.rows[0];
  if (!sRow || sRow.revoked || Number(sRow.expires_at) < now) {
    return { status: 'INVALID' };
  }
  const uRes = await findEdgeUserById(env, sRow.user_id);
  if (!uRes.ok) return { status: 'DB_ERROR', error: uRes.error || 'User lookup failed' };
  if (!uRes.user || !uRes.user.isActive) {
    return { status: 'INVALID' };
  }
  return {
    status: 'ACTIVE',
    session: {
      sessionId: sRow.session_id,
      userId: sRow.user_id,
      createdAt: Number(sRow.created_at),
      expiresAt: Number(sRow.expires_at),
      revoked: Boolean(sRow.revoked),
      lastActiveAt: sRow.last_active_at != null ? Number(sRow.last_active_at) : undefined,
      ipPrefix: sRow.ip_prefix ?? undefined,
      userAgentSummary: sRow.user_agent_summary ?? undefined,
    },
    user: uRes.user,
  };
}

export async function refreshEdgeSessionRecord(
  env: EdgeDbEnv,
  sessionId: string,
  expiresAt: number,
  ipPrefix?: string,
  userAgentSummary?: string
): Promise<{ ok: boolean; error?: string }> {
  const now = Date.now();
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `UPDATE nexus_sessions
       SET expires_at = $2, last_active_at = $3,
           ip_prefix = COALESCE($4, ip_prefix),
           user_agent_summary = COALESCE($5, user_agent_summary)
       WHERE session_id = $1 AND revoked = FALSE`,
      [sessionId, expiresAt, now, ipPrefix ?? null, userAgentSummary ?? null]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(
      env,
      `nexus_sessions?session_id=eq.${encodeURIComponent(sessionId)}&revoked=eq.false`,
      {
        method: 'PATCH',
        body: {
          expires_at: expiresAt,
          last_active_at: now,
          ...(ipPrefix ? { ip_prefix: ipPrefix } : {}),
          ...(userAgentSummary ? { user_agent_summary: userAgentSummary } : {}),
        },
      }
    );
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function revokeEdgeSession(
  env: EdgeDbEnv,
  sessionId: string
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      'UPDATE nexus_sessions SET revoked = TRUE WHERE session_id = $1',
      [sessionId]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(
      env,
      `nexus_sessions?session_id=eq.${encodeURIComponent(sessionId)}`,
      { method: 'PATCH', body: { revoked: true } }
    );
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function revokeOtherEdgeSessions(
  env: EdgeDbEnv,
  userId: string,
  keepSessionId?: string
): Promise<{ ok: boolean; revokedCount: number; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = keepSessionId
      ? await queryNeonHttpSql<{ session_id: string }>(
          env,
          'UPDATE nexus_sessions SET revoked = TRUE WHERE user_id = $1 AND session_id <> $2 AND revoked = FALSE RETURNING session_id',
          [userId, keepSessionId]
        )
      : await queryNeonHttpSql<{ session_id: string }>(
          env,
          'UPDATE nexus_sessions SET revoked = TRUE WHERE user_id = $1 AND revoked = FALSE RETURNING session_id',
          [userId]
        );
    return { ok: res.ok, revokedCount: res.rows.length, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const filter = keepSessionId
      ? `nexus_sessions?user_id=eq.${encodeURIComponent(userId)}&session_id=neq.${encodeURIComponent(keepSessionId)}&revoked=eq.false`
      : `nexus_sessions?user_id=eq.${encodeURIComponent(userId)}&revoked=eq.false`;
    const res = await querySupabaseRest<{ session_id: string }>(env, filter, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { revoked: true },
    });
    return { ok: res.ok, revokedCount: res.rows.length, error: res.error };
  }
  return { ok: false, revokedCount: 0, error: 'Database unconfigured.' };
}

export async function listEdgeUserActiveSessions(
  env: EdgeDbEnv,
  userId: string,
  currentSessionId?: string
) {
  const now = Date.now();
  const provider = getEdgeDbProvider(env);
  let rows: DbSessionJoinRow[] = [];
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<DbSessionJoinRow>(
      env,
      `SELECT session_id, user_id, created_at, expires_at, revoked, last_active_at, ip_prefix, user_agent_summary
       FROM nexus_sessions
       WHERE user_id = $1 AND revoked = FALSE AND expires_at > $2
       ORDER BY COALESCE(last_active_at, created_at) DESC`,
      [userId, now]
    );
    if (res.ok) rows = res.rows;
  } else if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<DbSessionJoinRow>(
      env,
      `nexus_sessions?user_id=eq.${encodeURIComponent(userId)}&revoked=eq.false&expires_at=gt.${now}&select=session_id,user_id,created_at,expires_at,revoked,last_active_at,ip_prefix,user_agent_summary&order=created_at.desc`
    );
    if (res.ok) rows = res.rows;
  }

  return rows.map((s) => ({
    sessionIdSuffix: s.session_id.slice(-6),
    isCurrent: Boolean(currentSessionId && s.session_id === currentSessionId),
    createdAt: Number(s.created_at),
    lastActiveAt: Number(s.last_active_at ?? s.created_at),
    expiresAt: Number(s.expires_at),
    ipPrefix: s.ip_prefix || 'unknown',
    userAgentSummary: s.user_agent_summary || 'Browser',
  }));
}

// ==================== WORKSPACES WITH OPTIMISTIC CAS CONCURRENCY ====================

export function defaultEdgeWorkspace(): EdgeWorkspaceInternal {
  return {
    _rev: 0,
    portfolio: [],
    accountEquityUsd: 10000,
    paperAccount: {
      balanceUsd: 10000,
      initialBalanceUsd: 10000,
      orders: [],
    },
    alerts: [],
    priceAlertRules: [],
    backtestResults: [],
    acknowledgedGlobalAlertIds: [],
    dismissedGlobalAlertIds: [],
    riskSettings: {
      maxRiskPerTradePct: 2,
      maxDailyLossPct: 5,
      maxPortfolioDrawdownPct: 15,
      maxTotalExposureRatio: 3,
      timezone: 'UTC',
    },
  };
}

export async function readEdgeUserWorkspace(
  env: EdgeDbEnv,
  userId: string
): Promise<EdgeWorkspaceInternal | null> {
  if (!userId) return null;
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const res = await queryNeonHttpSql<{ workspace_payload: EdgeWorkspaceInternal }>(
      env,
      'SELECT workspace_payload FROM nexus_user_workspaces WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return res.ok && res.rows[0] ? res.rows[0].workspace_payload : null;
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const res = await querySupabaseRest<{ workspace_payload: EdgeWorkspaceInternal }>(
      env,
      `nexus_user_workspaces?user_id=eq.${encodeURIComponent(userId)}&select=workspace_payload&limit=1`
    );
    return res.ok && res.rows[0] ? res.rows[0].workspace_payload : null;
  }

  return null;
}

/**
 * Optimistic Compare-And-Swap workspace mutation across stateless Edge Worker isolates.
 * Prevents concurrent writes (e.g., dual paper orders) from silently overwriting one another.
 */
export async function mutateEdgeUserWorkspaceAtomic<R = void>(
  env: EdgeDbEnv,
  userId: string,
  mutator: (ws: EdgeWorkspaceInternal) => { nextWorkspace: EdgeWorkspaceInternal; result: R; skipSave?: boolean }
): Promise<{ ok: boolean; result?: R; workspace?: EdgeWorkspaceInternal; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'UNCONFIGURED') {
    return { ok: false, error: 'Database persistence is unconfigured for workspace mutation.' };
  }

  const maxAttempts = 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let existingRaw: EdgeWorkspaceInternal | null = null;
    if (provider === 'NEON_HTTP') {
      const readRes = await queryNeonHttpSql<{ workspace_payload: EdgeWorkspaceInternal }>(
        env,
        'SELECT workspace_payload FROM nexus_user_workspaces WHERE user_id = $1 LIMIT 1',
        [userId]
      );
      if (!readRes.ok) {
        return { ok: false, error: readRes.error || 'Workspace read failed.' };
      }
      existingRaw = readRes.rows[0]?.workspace_payload ?? null;
    } else {
      const readRes = await querySupabaseRest<{ workspace_payload: EdgeWorkspaceInternal }>(
        env,
        `nexus_user_workspaces?user_id=eq.${encodeURIComponent(userId)}&select=workspace_payload&limit=1`
      );
      if (!readRes.ok) {
        return { ok: false, error: readRes.error || 'Workspace read failed.' };
      }
      existingRaw = readRes.rows[0]?.workspace_payload ?? null;
    }

    const base = defaultEdgeWorkspace();
    const current: EdgeWorkspaceInternal = existingRaw
      ? {
          ...base,
          ...existingRaw,
          _rev: typeof existingRaw._rev === 'number' ? existingRaw._rev : 0,
        }
      : base;

    const prevRev = existingRaw ? (typeof existingRaw._rev === 'number' ? existingRaw._rev : 0) : -1;
    const outcome = mutator(structuredClone(current));
    if (outcome.skipSave) {
      return { ok: true, result: outcome.result, workspace: outcome.nextWorkspace };
    }

    const nextPayload: EdgeWorkspaceInternal = {
      ...outcome.nextWorkspace,
      _rev: Math.max(0, prevRev) + 1,
    };

    if (provider === 'NEON_HTTP') {
      if (prevRev === -1) {
        const ins = await queryNeonHttpSql<{ workspace_payload: EdgeWorkspaceInternal }>(
          env,
          `INSERT INTO nexus_user_workspaces (user_id, workspace_payload, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (user_id) DO NOTHING
           RETURNING workspace_payload`,
          [userId, JSON.stringify(nextPayload)]
        );
        if (!ins.ok) return { ok: false, error: ins.error };
        if (ins.rows.length > 0) {
          return { ok: true, result: outcome.result, workspace: nextPayload };
        }
      } else {
        const upd = await queryNeonHttpSql<{ workspace_payload: EdgeWorkspaceInternal }>(
          env,
          `UPDATE nexus_user_workspaces
           SET workspace_payload = $2::jsonb, updated_at = NOW()
           WHERE user_id = $1 AND COALESCE((workspace_payload->>'_rev')::bigint, 0) = $3
           RETURNING workspace_payload`,
          [userId, JSON.stringify(nextPayload), prevRev]
        );
        if (!upd.ok) return { ok: false, error: upd.error };
        if (upd.rows.length > 0) {
          return { ok: true, result: outcome.result, workspace: nextPayload };
        }
      }
    } else {
      if (prevRev === -1) {
        const ins = await querySupabaseRest<{ workspace_payload: EdgeWorkspaceInternal }>(
          env,
          'nexus_user_workspaces',
          {
            method: 'POST',
            prefer: 'return=representation',
            body: { user_id: userId, workspace_payload: nextPayload, updated_at: new Date().toISOString() },
          }
        );
        if (ins.ok && ins.rows.length > 0) {
          return { ok: true, result: outcome.result, workspace: nextPayload };
        }
      } else {
        const upd = await querySupabaseRest<{ workspace_payload: EdgeWorkspaceInternal }>(
          env,
          `nexus_user_workspaces?user_id=eq.${encodeURIComponent(userId)}&workspace_payload->>_rev=eq.${prevRev}`,
          {
            method: 'PATCH',
            prefer: 'return=representation',
            body: { workspace_payload: nextPayload, updated_at: new Date().toISOString() },
          }
        );
        if (upd.ok && upd.rows.length > 0) {
          return { ok: true, result: outcome.result, workspace: nextPayload };
        }
      }
    }
    // CAS conflict detected: loop and retry against latest DB row
  }

  return { ok: false, error: 'Workspace write concurrency contention; please retry.' };
}

export async function upsertEdgeUserRiskSettings(
  env: EdgeDbEnv,
  userId: string,
  settings: UserRiskSettings
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_user_risk_settings (user_id, max_risk_per_trade_pct, max_daily_loss_pct, max_portfolio_drawdown_pct, max_total_exposure_ratio, timezone, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         max_risk_per_trade_pct = EXCLUDED.max_risk_per_trade_pct,
         max_daily_loss_pct = EXCLUDED.max_daily_loss_pct,
         max_portfolio_drawdown_pct = EXCLUDED.max_portfolio_drawdown_pct,
         max_total_exposure_ratio = EXCLUDED.max_total_exposure_ratio,
         timezone = EXCLUDED.timezone,
         updated_at = NOW()`,
      [
        userId,
        settings.maxRiskPerTradePct,
        settings.maxDailyLossPct,
        settings.maxPortfolioDrawdownPct,
        settings.maxTotalExposureRatio,
        settings.timezone,
      ]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(env, 'nexus_user_risk_settings', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        user_id: userId,
        max_risk_per_trade_pct: settings.maxRiskPerTradePct,
        max_daily_loss_pct: settings.maxDailyLossPct,
        max_portfolio_drawdown_pct: settings.maxPortfolioDrawdownPct,
        max_total_exposure_ratio: settings.maxTotalExposureRatio,
        timezone: settings.timezone,
        updated_at: new Date().toISOString(),
      },
    });
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

// ==================== AUDIT LOGS ====================

export async function insertEdgeAuditLog(
  env: EdgeDbEnv,
  entry: AuditLogEntry
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_audit_logs (id, actor_user_id, action, created_at, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [entry.id, entry.actorUserId ?? null, entry.action, entry.timestamp, JSON.stringify(entry)]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(env, 'nexus_audit_logs', {
      method: 'POST',
      body: {
        id: entry.id,
        actor_user_id: entry.actorUserId ?? null,
        action: entry.action,
        created_at: entry.timestamp,
        payload: entry,
      },
    });
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function readEdgeAuditLogs(
  env: EdgeDbEnv,
  actorUserId: string | null,
  limit = 50
): Promise<AuditLogEntry[]> {
  const safeLimit = Math.min(200, Math.max(1, limit));
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = actorUserId
      ? await queryNeonHttpSql<{ payload: AuditLogEntry }>(
          env,
          'SELECT payload FROM nexus_audit_logs WHERE actor_user_id = $1 ORDER BY created_at DESC LIMIT $2',
          [actorUserId, safeLimit]
        )
      : await queryNeonHttpSql<{ payload: AuditLogEntry }>(
          env,
          'SELECT payload FROM nexus_audit_logs ORDER BY created_at DESC LIMIT $1',
          [safeLimit]
        );
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }
  if (provider === 'SUPABASE_REST') {
    const query = actorUserId
      ? `nexus_audit_logs?actor_user_id=eq.${encodeURIComponent(actorUserId)}&select=payload&order=created_at.desc&limit=${safeLimit}`
      : `nexus_audit_logs?select=payload&order=created_at.desc&limit=${safeLimit}`;
    const res = await querySupabaseRest<{ payload: AuditLogEntry }>(env, query);
    return res.ok ? res.rows.map((r) => r.payload).filter(Boolean) : [];
  }
  return [];
}

// ==================== DISTRIBUTED RATE LIMITS & LOCKOUTS ====================

async function readRateLimitBucket(
  env: EdgeDbEnv,
  bucketKey: string
): Promise<{ ok: boolean; row: EdgeRateLimitRow | null; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<EdgeRateLimitRow>(
      env,
      'SELECT bucket_key, timestamps, locked_until, failures FROM nexus_rate_limits WHERE bucket_key = $1 LIMIT 1',
      [bucketKey]
    );
    if (!res.ok) return { ok: false, row: null, error: res.error };
    return { ok: true, row: res.rows[0] ?? null };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest<EdgeRateLimitRow>(
      env,
      `nexus_rate_limits?bucket_key=eq.${encodeURIComponent(bucketKey)}&select=bucket_key,timestamps,locked_until,failures&limit=1`
    );
    if (!res.ok) return { ok: false, row: null, error: res.error };
    return { ok: true, row: res.rows[0] ?? null };
  }
  return { ok: false, row: null, error: 'Database unconfigured.' };
}

async function writeRateLimitBucket(
  env: EdgeDbEnv,
  row: EdgeRateLimitRow
): Promise<{ ok: boolean; error?: string }> {
  const provider = getEdgeDbProvider(env);
  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql(
      env,
      `INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
       VALUES ($1, $2::jsonb, $3, $4, NOW())
       ON CONFLICT (bucket_key) DO UPDATE SET
         timestamps = EXCLUDED.timestamps,
         locked_until = EXCLUDED.locked_until,
         failures = EXCLUDED.failures,
         updated_at = NOW()`,
      [row.bucket_key, JSON.stringify(row.timestamps), row.locked_until, row.failures]
    );
    return { ok: res.ok, error: res.error };
  }
  if (provider === 'SUPABASE_REST') {
    const res = await querySupabaseRest(env, 'nexus_rate_limits', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        bucket_key: row.bucket_key,
        timestamps: row.timestamps,
        locked_until: row.locked_until,
        failures: row.failures,
        updated_at: new Date().toISOString(),
      },
    });
    return { ok: res.ok, error: res.error };
  }
  return { ok: false, error: 'Database unconfigured.' };
}

export async function consumeEdgeRateLimit(
  env: EdgeDbEnv,
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now()
): Promise<{ allowed: boolean; retryAfterSec: number; remaining: number; dbError?: boolean }> {
  if (!isEdgeDbConfigured(env)) {
    return { allowed: true, retryAfterSec: 0, remaining: maxRequests };
  }
  const cutoff = now - windowMs;
  const provider = getEdgeDbProvider(env);

  if (provider === 'NEON_HTTP') {
    const res = await queryNeonHttpSql<{ allowed: boolean; timestamps: number[] }>(
      env,
      `WITH prev AS (
         SELECT timestamps
         FROM nexus_rate_limits
         WHERE bucket_key = $1
       ),
       filtered AS (
         SELECT COALESCE(
           (
             SELECT jsonb_agg(elem::bigint)
             FROM prev, jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(prev.timestamps) = 'array' THEN prev.timestamps ELSE '[]'::jsonb END
             ) AS elem
             WHERE elem::bigint > $3::bigint
           ),
           '[]'::jsonb
         ) AS recent
       ),
       decision AS (
         SELECT
           recent,
           (jsonb_array_length(recent) < $4::int) AS was_allowed
         FROM filtered
       ),
       upserted AS (
         INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
         SELECT
           $1,
           CASE WHEN decision.was_allowed THEN (decision.recent || jsonb_build_array($2::bigint)) ELSE decision.recent END,
           0,
           0,
           NOW()
         FROM decision
         ON CONFLICT (bucket_key) DO UPDATE SET
           timestamps = CASE
             WHEN jsonb_array_length(COALESCE((
               SELECT jsonb_agg(elem::bigint)
               FROM jsonb_array_elements_text(
                 CASE WHEN jsonb_typeof(nexus_rate_limits.timestamps) = 'array' THEN nexus_rate_limits.timestamps ELSE '[]'::jsonb END
               ) AS elem
               WHERE elem::bigint > $3::bigint
             ), '[]'::jsonb)) < $4::int
             THEN COALESCE((
               SELECT jsonb_agg(elem::bigint)
               FROM jsonb_array_elements_text(
                 CASE WHEN jsonb_typeof(nexus_rate_limits.timestamps) = 'array' THEN nexus_rate_limits.timestamps ELSE '[]'::jsonb END
               ) AS elem
               WHERE elem::bigint > $3::bigint
             ), '[]'::jsonb) || jsonb_build_array($2::bigint)
             ELSE nexus_rate_limits.timestamps
           END,
           updated_at = NOW()
         RETURNING timestamps
       )
       SELECT decision.was_allowed AS allowed, upserted.timestamps AS timestamps
       FROM decision, upserted`,
      [bucketKey, now, cutoff, maxRequests]
    );
    if (!res.ok || !res.rows[0]) {
      return { allowed: false, retryAfterSec: 30, remaining: 0, dbError: true };
    }
    const row = res.rows[0];
    const recent = Array.isArray(row.timestamps)
      ? row.timestamps.filter((t) => typeof t === 'number' && t > cutoff)
      : [];
    if (!row.allowed) {
      const oldest = recent.length > 0 ? Math.min(...recent) : now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, maxRequests - recent.length),
    };
  }

  // Atomic PostgREST RPC function (006_atomic_rate_limit_and_bootstrap_lock.sql) for Supabase; fail-closed if unavailable.
  const rpcRes = await querySupabaseRest<{ allowed: boolean; timestamps: number[] }>(
    env,
    'rpc/nexus_consume_rate_limit',
    {
      method: 'POST',
      body: {
        p_bucket_key: bucketKey,
        p_now: now,
        p_window_ms: windowMs,
        p_max_requests: maxRequests,
      },
    }
  );
  if (!rpcRes.ok || !rpcRes.rows[0]) {
    return { allowed: false, retryAfterSec: 30, remaining: 0, dbError: true };
  }
  const rpcRow = rpcRes.rows[0];
  const recent = Array.isArray(rpcRow.timestamps)
    ? rpcRow.timestamps.filter((t) => typeof t === 'number' && t > cutoff)
    : [];
  if (!rpcRow.allowed) {
    const oldest = recent.length > 0 ? Math.min(...recent) : now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec, remaining: 0 };
  }
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, maxRequests - recent.length) };
}

export async function checkEdgeLoginLockout(
  env: EdgeDbEnv,
  keys: string[],
  now = Date.now()
): Promise<{ locked: boolean; retryAfterSec: number; dbError?: boolean }> {
  if (!isEdgeDbConfigured(env)) return { locked: false, retryAfterSec: 0 };
  let maxRetry = 0;
  for (const key of keys) {
    const bucketRes = await readRateLimitBucket(env, `lock:${key}`);
    if (!bucketRes.ok) {
      return { locked: true, retryAfterSec: 30, dbError: true };
    }
    const lockedUntil = Number(bucketRes.row?.locked_until || 0);
    if (lockedUntil > now) {
      maxRetry = Math.max(maxRetry, Math.ceil((lockedUntil - now) / 1000));
    }
  }
  return { locked: maxRetry > 0, retryAfterSec: maxRetry };
}

export async function recordEdgeLoginFailure(
  env: EdgeDbEnv,
  keys: string[],
  now = Date.now(),
  maxAttempts = 5,
  windowMs = 15 * 60_000,
  lockoutMs = 5 * 60_000
): Promise<{ locked: boolean; retryAfterSec: number; failures: number; dbError?: boolean }> {
  if (!isEdgeDbConfigured(env)) return { locked: false, retryAfterSec: 0, failures: 1 };
  let locked = false;
  let retryAfterSec = 0;
  let maxFailures = 0;
  const cutoff = now - windowMs;
  const provider = getEdgeDbProvider(env);

  for (const key of keys) {
    const bucketKey = `lock:${key}`;
    if (provider === 'NEON_HTTP') {
      const res = await queryNeonHttpSql<{ locked_until: number | string; failures: number | string }>(
        env,
        `WITH prev_lock AS (
           SELECT timestamps, locked_until
           FROM nexus_rate_limits
           WHERE bucket_key = $1
         ),
         computed AS (
           SELECT
             COALESCE((
               SELECT jsonb_agg(elem::bigint)
               FROM prev_lock, jsonb_array_elements_text(
                 CASE WHEN jsonb_typeof(prev_lock.timestamps) = 'array' THEN prev_lock.timestamps ELSE '[]'::jsonb END
               ) AS elem
               WHERE elem::bigint > $3::bigint
             ), '[]'::jsonb) || jsonb_build_array($2::bigint) AS next_ts,
             COALESCE((SELECT locked_until FROM prev_lock), 0) AS prev_locked_until
         ),
         upserted AS (
           INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
           SELECT
             $1,
             computed.next_ts,
             CASE
               WHEN jsonb_array_length(computed.next_ts) >= $4::int
               THEN GREATEST(computed.prev_locked_until, $2::bigint + $5::bigint)
               ELSE computed.prev_locked_until
             END,
             jsonb_array_length(computed.next_ts),
             NOW()
           FROM computed
           ON CONFLICT (bucket_key) DO UPDATE SET
             timestamps = EXCLUDED.timestamps,
             locked_until = CASE
               WHEN jsonb_array_length(EXCLUDED.timestamps) >= $4::int
               THEN GREATEST(nexus_rate_limits.locked_until, $2::bigint + $5::bigint)
               ELSE nexus_rate_limits.locked_until
             END,
             failures = EXCLUDED.failures,
             updated_at = NOW()
           RETURNING locked_until, failures
         )
         SELECT locked_until, failures FROM upserted`,
        [bucketKey, now, cutoff, maxAttempts, lockoutMs]
      );
      if (!res.ok || !res.rows[0]) {
        return { locked: true, retryAfterSec: 30, failures: maxAttempts, dbError: true };
      }
      const row = res.rows[0];
      const failCount = Number(row.failures) || 1;
      const lockedUntil = Number(row.locked_until) || 0;
      maxFailures = Math.max(maxFailures, failCount);
      if (lockedUntil > now) {
        locked = true;
        retryAfterSec = Math.max(retryAfterSec, Math.ceil((lockedUntil - now) / 1000));
      }
      continue;
    }

    const bucketRes = await readRateLimitBucket(env, bucketKey);
    if (!bucketRes.ok) {
      return { locked: true, retryAfterSec: 30, failures: maxAttempts, dbError: true };
    }
    const bucket = bucketRes.row;
    const recent = Array.isArray(bucket?.timestamps)
      ? bucket.timestamps.filter((t) => typeof t === 'number' && t > cutoff)
      : [];
    recent.push(now);
    let lockedUntil = Number(bucket?.locked_until || 0);
    if (recent.length >= maxAttempts) {
      lockedUntil = Math.max(lockedUntil, now + lockoutMs);
      locked = true;
      retryAfterSec = Math.max(retryAfterSec, Math.ceil((lockedUntil - now) / 1000));
    }
    maxFailures = Math.max(maxFailures, recent.length);
    const writeRes = await writeRateLimitBucket(env, {
      bucket_key: bucketKey,
      timestamps: recent.slice(-20),
      locked_until: lockedUntil,
      failures: recent.length,
    });
    if (!writeRes.ok) {
      return { locked: true, retryAfterSec: 30, failures: maxAttempts, dbError: true };
    }
  }

  return { locked, retryAfterSec, failures: maxFailures };
}

export async function clearEdgeLoginFailures(env: EdgeDbEnv, keys: string[]): Promise<void> {
  if (!isEdgeDbConfigured(env)) return;
  for (const key of keys) {
    await writeRateLimitBucket(env, {
      bucket_key: `lock:${key}`,
      timestamps: [],
      locked_until: 0,
      failures: 0,
    });
  }
}

export async function readEdgeAuthBootstrapSummary(env: EdgeDbEnv): Promise<EdgeAuthBootstrapSummary> {
  if (env.NEON_HTTP_SQL_ENDPOINT?.trim() && env.DATABASE_URL?.trim()) {
    const [res, lockState] = await Promise.all([
      queryNeonHttpSql<{ total: number | string; admins: number | string }>(
        env,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE role = 'ADMIN' AND is_active = TRUE)::int AS admins
         FROM nexus_users`
      ),
      readEdgeGlobalState<{ locked?: boolean }>(env, 'admin_bootstrap_lock'),
    ]);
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
    const isLocked = Boolean(lockState?.locked);
    return {
      dbAvailable: true,
      hasUsers: total > 0,
      hasAdmin: admins > 0,
      adminClaimAvailable: admins === 0 && !isLocked,
      userCount: total,
    };
  }

  if (env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const [totalRes, adminRes, lockState] = await Promise.all([
      querySupabaseRest<{ id: string }>(env, 'nexus_users?select=id&limit=1', {
        prefer: 'count=exact',
      }),
      querySupabaseRest<{ id: string }>(
        env,
        'nexus_users?role=eq.ADMIN&is_active=eq.true&select=id&limit=1',
        { prefer: 'count=exact' }
      ),
      readEdgeGlobalState<{ locked?: boolean }>(env, 'admin_bootstrap_lock'),
    ]);
    if (!totalRes.ok || !adminRes.ok) {
      return {
        dbAvailable: false,
        hasUsers: false,
        hasAdmin: false,
        adminClaimAvailable: false,
        userCount: 0,
      };
    }
    const total = typeof totalRes.totalCount === 'number' ? totalRes.totalCount : totalRes.rows.length;
    const admins = typeof adminRes.totalCount === 'number' ? adminRes.totalCount : adminRes.rows.length;
    const isLocked = Boolean(lockState?.locked);
    return {
      dbAvailable: true,
      hasUsers: total > 0,
      hasAdmin: admins > 0,
      adminClaimAvailable: admins === 0 && !isLocked,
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

export interface EdgeDeadLetterRecord {
  id: string;
  queue: string;
  attempts: number;
  error: string;
  failedAt: number;
  payload: unknown;
}

export async function appendEdgeDeadLetterEvent(
  env: EdgeDbEnv,
  record: EdgeDeadLetterRecord
): Promise<{ ok: boolean }> {
  const existing = (await readEdgeGlobalState<EdgeDeadLetterRecord[]>(env, 'edge_dead_letter_queue')) || [];
  const next = [record, ...existing].slice(0, 100);
  const res = await upsertEdgeGlobalState(env, 'edge_dead_letter_queue', next);
  return { ok: res.ok };
}
