import fs from 'node:fs';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import type { AuditLogEntry, KillSwitchState, StoredUserRecord } from './securityCore';
import type { AlertEvent, DebateSession, TradingSignal } from '../src/engine/types';

export interface PgClientLike {
  query<T extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
  release?: () => void;
}

export interface PgPoolLike {
  query<T extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

export interface StoredSessionRecord {
  sessionId: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
  lastActiveAt?: number;
  ipPrefix?: string;
  userAgentSummary?: string;
}

export interface UserRiskSettings {
  maxRiskPerTradePct: number;
  maxDailyLossPct: number;
  maxPortfolioDrawdownPct: number;
  maxTotalExposureRatio: number;
  timezone: 'UTC';
  updatedAt?: string;
}

export interface PersistedWorkspacePayload {
  portfolio: unknown[];
  accountEquityUsd: number;
  paperAccount: unknown;
  alerts: AlertEvent[];
  priceAlertRules: unknown[];
  backtestResults: unknown[];
  acknowledgedGlobalAlertIds?: string[];
  dismissedGlobalAlertIds?: string[];
  riskSettings?: UserRiskSettings;
}

export interface PersistedSnapshot {
  signals: TradingSignal[];
  debates: DebateSession[];
  usersById: Record<string, StoredUserRecord>;
  sessionsById: Record<string, StoredSessionRecord>;
  userWorkspaces: Record<string, PersistedWorkspacePayload>;
  globalAlerts: AlertEvent[];
  killSwitch: KillSwitchState;
  auditLogs: AuditLogEntry[];
}

export interface PostgresConnectionStatus {
  dbConfigured: boolean;
  dbConnected: boolean;
  lastVerifiedAt: number | null;
  dbError: string | null;
  migrationsApplied: string[];
}

const RUNTIME_MIGRATIONS: Array<{ version: string; description: string; sql: string }> = [
  {
    version: '001_nexus_runtime_core',
    description: 'Create schema_migrations, runtime users, sessions, workspaces, signals, debates, audit_logs, and global state tables',
    sql: `
      CREATE TABLE IF NOT EXISTS nexus_users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('ADMIN', 'TRADER')) DEFAULT 'TRADER',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS nexus_sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES nexus_users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE INDEX IF NOT EXISTS idx_nexus_sessions_user ON nexus_sessions(user_id, expires_at);

      CREATE TABLE IF NOT EXISTS nexus_user_workspaces (
        user_id TEXT PRIMARY KEY,
        workspace_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS nexus_signals (
        signal_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        direction TEXT NOT NULL,
        status TEXT NOT NULL,
        detected_at BIGINT NOT NULL,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_nexus_signals_detected ON nexus_signals(detected_at DESC);

      CREATE TABLE IF NOT EXISTS nexus_debates (
        session_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        payload JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_nexus_debates_created ON nexus_debates(created_at DESC);

      CREATE TABLE IF NOT EXISTS nexus_audit_logs (
        id TEXT PRIMARY KEY,
        actor_user_id TEXT,
        action TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        payload JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_nexus_audit_created ON nexus_audit_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS nexus_global_state (
        state_key TEXT PRIMARY KEY,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `,
  },
  {
    version: '002_session_metadata',
    description: 'Persist last_active_at, ip_prefix, and user_agent_summary on nexus_sessions',
    sql: `
      ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS last_active_at BIGINT;
      ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS ip_prefix TEXT;
      ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS user_agent_summary TEXT;
    `,
  },
  {
    version: '003_risk_settings_and_rate_limits',
    description: 'Create nexus_user_risk_settings and nexus_rate_limits tables for isolated risk caps and distributed throttling',
    sql: `
      CREATE TABLE IF NOT EXISTS nexus_user_risk_settings (
        user_id TEXT PRIMARY KEY REFERENCES nexus_users(id) ON DELETE CASCADE,
        max_risk_per_trade_pct NUMERIC(5, 2) NOT NULL DEFAULT 2.00,
        max_daily_loss_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
        max_portfolio_drawdown_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00,
        max_total_exposure_ratio NUMERIC(6, 2) NOT NULL DEFAULT 3.00,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS nexus_rate_limits (
        bucket_key TEXT PRIMARY KEY,
        timestamps JSONB NOT NULL DEFAULT '[]'::jsonb,
        locked_until BIGINT NOT NULL DEFAULT 0,
        failures INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_nexus_rate_limits_updated ON nexus_rate_limits(updated_at);
    `,
  },
  {
    version: '004_covering_indexes',
    description: 'Create covering indexes for active sessions, signals by symbol/status, audit actions, and workspace updates',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_nexus_sessions_active
        ON nexus_sessions(revoked, expires_at DESC, user_id);
      CREATE INDEX IF NOT EXISTS idx_nexus_signals_symbol_status
        ON nexus_signals(symbol, status, detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_nexus_audit_action_created
        ON nexus_audit_logs(action, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_nexus_workspaces_updated
        ON nexus_user_workspaces(updated_at DESC);
    `,
  },
];

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class PostgresStorageAdapter {
  private pool: PgPoolLike;
  private status: PostgresConnectionStatus;

  constructor(pool: PgPoolLike, dbConfigured = true) {
    this.pool = pool;
    this.status = {
      dbConfigured,
      dbConnected: false,
      lastVerifiedAt: null,
      dbError: null,
      migrationsApplied: [],
    };
  }

  getStatus(): PostgresConnectionStatus {
    return {
      ...this.status,
      migrationsApplied: [...this.status.migrationsApplied],
    };
  }

  async withTransaction<T>(fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback failure if connection dropped
      }
      throw err;
    } finally {
      if (typeof client.release === 'function') {
        client.release();
      }
    }
  }

  async ping(timeoutMs = 3500): Promise<boolean> {
    try {
      await withTimeout(this.pool.query('SELECT 1 AS ok'), timeoutMs, 'PostgreSQL health ping');
      this.status.dbConnected = true;
      this.status.lastVerifiedAt = Date.now();
      this.status.dbError = null;
      return true;
    } catch (err) {
      this.status.dbConnected = false;
      this.status.lastVerifiedAt = Date.now();
      this.status.dbError = err instanceof Error ? err.message : 'PostgreSQL health ping failed';
      return false;
    }
  }

  async runMigrations(): Promise<string[]> {
    return this.withTransaction(async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      const existingRes = await client.query<{ version: string }>(
        'SELECT version FROM schema_migrations ORDER BY version ASC'
      );
      const appliedSet = new Set(existingRes.rows.map((r) => r.version));

      for (const mig of RUNTIME_MIGRATIONS) {
        if (appliedSet.has(mig.version)) continue;
        await client.query(mig.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING',
          [mig.version, mig.description]
        );
        appliedSet.add(mig.version);
      }

      const applied = Array.from(appliedSet);
      this.status.migrationsApplied = applied;
      this.status.dbConnected = true;
      this.status.lastVerifiedAt = Date.now();
      this.status.dbError = null;
      return applied;
    });
  }

  async isDatabaseEmpty(): Promise<boolean> {
    const usersCount = await this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM nexus_users');
    const signalsCount = await this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM nexus_signals');
    return Number(usersCount.rows[0]?.cnt ?? 0) === 0 && Number(signalsCount.rows[0]?.cnt ?? 0) === 0;
  }

  async saveFullSnapshot(snapshot: PersistedSnapshot): Promise<void> {
    await this.withTransaction(async (client) => {
      // Users
      for (const user of Object.values(snapshot.usersById)) {
        await client.query(
          `INSERT INTO nexus_users (id, email, display_name, password_hash, role, is_active, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET
             email = EXCLUDED.email,
             display_name = EXCLUDED.display_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             is_active = EXCLUDED.is_active,
             updated_at = NOW()`,
          [
            user.id,
            user.email,
            user.displayName,
            user.passwordHash,
            user.role,
            user.isActive,
            user.createdAt,
          ]
        );
      }

      // Sessions: delete expired, revoked, or explicitly removed sessions so revocations survive restarts
      const activeSessions = Object.values(snapshot.sessionsById).filter(
        (ses) => Boolean(snapshot.usersById[ses.userId]) && !ses.revoked
      );
      const activeSessionIds = activeSessions.map((ses) => ses.sessionId);
      if (activeSessionIds.length === 0) {
        await client.query('DELETE FROM nexus_sessions');
      } else {
        await client.query(
          'DELETE FROM nexus_sessions WHERE expires_at < $1 OR revoked = TRUE OR NOT (session_id = ANY($2::text[]))',
          [Date.now(), activeSessionIds]
        );
      }
      for (const ses of activeSessions) {
        await client.query(
          `INSERT INTO nexus_sessions (session_id, user_id, created_at, expires_at, revoked, last_active_at, ip_prefix, user_agent_summary)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (session_id) DO UPDATE SET
             expires_at = EXCLUDED.expires_at,
             revoked = EXCLUDED.revoked,
             last_active_at = EXCLUDED.last_active_at,
             ip_prefix = EXCLUDED.ip_prefix,
             user_agent_summary = EXCLUDED.user_agent_summary`,
          [
            ses.sessionId,
            ses.userId,
            ses.createdAt,
            ses.expiresAt,
            ses.revoked,
            ses.lastActiveAt ?? ses.createdAt,
            ses.ipPrefix ?? null,
            ses.userAgentSummary ?? null,
          ]
        );
      }

      // User workspaces (user-scoped isolation preserved via primary key user_id)
      for (const [userId, ws] of Object.entries(snapshot.userWorkspaces)) {
        await client.query(
          `INSERT INTO nexus_user_workspaces (user_id, workspace_payload, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (user_id) DO UPDATE SET
             workspace_payload = EXCLUDED.workspace_payload,
             updated_at = NOW()`,
          [userId, JSON.stringify(ws)]
        );
        if (ws.riskSettings && snapshot.usersById[userId]) {
          await client.query(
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
              ws.riskSettings.maxRiskPerTradePct,
              ws.riskSettings.maxDailyLossPct,
              ws.riskSettings.maxPortfolioDrawdownPct,
              ws.riskSettings.maxTotalExposureRatio,
              ws.riskSettings.timezone,
            ]
          );
        }
      }

      // Signals (keep latest 200)
      for (const sig of snapshot.signals.slice(0, 200)) {
        await client.query(
          `INSERT INTO nexus_signals (signal_id, symbol, timeframe, direction, status, detected_at, payload, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
           ON CONFLICT (signal_id) DO UPDATE SET
             status = EXCLUDED.status,
             payload = EXCLUDED.payload,
             updated_at = NOW()`,
          [
            sig.signalId,
            sig.symbol,
            sig.timeframe,
            sig.direction,
            sig.status,
            sig.detectedAt,
            JSON.stringify(sig),
          ]
        );
      }

      // Debates (keep latest 40)
      for (const deb of snapshot.debates.slice(0, 40)) {
        await client.query(
          `INSERT INTO nexus_debates (session_id, symbol, created_at, payload)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (session_id) DO UPDATE SET payload = EXCLUDED.payload`,
          [deb.sessionId, deb.symbol, deb.completedAt || deb.startedAt, JSON.stringify(deb)]
        );
      }

      // Audit logs (keep latest 500)
      for (const log of snapshot.auditLogs.slice(0, 500)) {
        await client.query(
          `INSERT INTO nexus_audit_logs (id, actor_user_id, action, created_at, payload)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [log.id, log.actorUserId ?? null, log.action, log.timestamp, JSON.stringify(log)]
        );
      }

      // Global kill switch & alerts
      await client.query(
        `INSERT INTO nexus_global_state (state_key, payload, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        ['kill_switch', JSON.stringify(snapshot.killSwitch)]
      );
      await client.query(
        `INSERT INTO nexus_global_state (state_key, payload, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        ['global_alerts', JSON.stringify(snapshot.globalAlerts.slice(0, 120))]
      );
    });
  }

  async loadFullSnapshot(defaultKillSwitch: KillSwitchState): Promise<PersistedSnapshot> {
    const usersRes = await this.pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      role: 'ADMIN' | 'TRADER';
      is_active: boolean;
      created_at: Date | string;
    }>('SELECT id, email, display_name, password_hash, role, is_active, created_at FROM nexus_users');

    const usersById: Record<string, StoredUserRecord> = {};
    for (const row of usersRes.rows) {
      usersById[row.id] = {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        passwordHash: row.password_hash,
        role: row.role,
        isActive: row.is_active,
        createdAt:
          row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      };
    }

    const sessionsRes = await this.pool.query<{
      session_id: string;
      user_id: string;
      created_at: string | number;
      expires_at: string | number;
      revoked: boolean;
      last_active_at?: string | number | null;
      ip_prefix?: string | null;
      user_agent_summary?: string | null;
    }>(
      'SELECT session_id, user_id, created_at, expires_at, revoked, last_active_at, ip_prefix, user_agent_summary FROM nexus_sessions WHERE revoked = FALSE'
    );

    const sessionsById: Record<string, StoredSessionRecord> = {};
    for (const row of sessionsRes.rows) {
      sessionsById[row.session_id] = {
        sessionId: row.session_id,
        userId: row.user_id,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        revoked: row.revoked,
        lastActiveAt: row.last_active_at != null ? Number(row.last_active_at) : undefined,
        ipPrefix: row.ip_prefix ?? undefined,
        userAgentSummary: row.user_agent_summary ?? undefined,
      };
    }

    const wsRes = await this.pool.query<{ user_id: string; workspace_payload: PersistedWorkspacePayload }>(
      'SELECT user_id, workspace_payload FROM nexus_user_workspaces'
    );
    const userWorkspaces: Record<string, PersistedWorkspacePayload> = {};
    for (const row of wsRes.rows) {
      userWorkspaces[row.user_id] = row.workspace_payload;
    }

    const sigRes = await this.pool.query<{ payload: TradingSignal }>(
      'SELECT payload FROM nexus_signals ORDER BY detected_at DESC LIMIT 200'
    );
    const signals = sigRes.rows.map((r) => r.payload);

    const debRes = await this.pool.query<{ payload: DebateSession }>(
      'SELECT payload FROM nexus_debates ORDER BY created_at DESC LIMIT 40'
    );
    const debates = debRes.rows.map((r) => r.payload);

    const audRes = await this.pool.query<{ payload: AuditLogEntry }>(
      'SELECT payload FROM nexus_audit_logs ORDER BY created_at DESC LIMIT 500'
    );
    const auditLogs = audRes.rows.map((r) => r.payload);

    const globalRes = await this.pool.query<{ state_key: string; payload: unknown }>(
      'SELECT state_key, payload FROM nexus_global_state WHERE state_key = ANY($1)',
      [['kill_switch', 'global_alerts']]
    );
    let killSwitch = { ...defaultKillSwitch };
    let globalAlerts: AlertEvent[] = [];
    for (const row of globalRes.rows) {
      if (row.state_key === 'kill_switch' && row.payload && typeof row.payload === 'object') {
        killSwitch = { ...defaultKillSwitch, ...(row.payload as Partial<KillSwitchState>) };
      }
      if (row.state_key === 'global_alerts' && Array.isArray(row.payload)) {
        globalAlerts = row.payload as AlertEvent[];
      }
    }

    return {
      signals,
      debates,
      usersById,
      sessionsById,
      userWorkspaces,
      globalAlerts,
      killSwitch,
      auditLogs,
    };
  }

  async getUserWorkspace(userId: string): Promise<PersistedWorkspacePayload | null> {
    const res = await this.pool.query<{ workspace_payload: PersistedWorkspacePayload }>(
      'SELECT workspace_payload FROM nexus_user_workspaces WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return res.rows[0]?.workspace_payload ?? null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export interface PgSslConfigResult {
  ssl: undefined | { rejectUnauthorized: boolean; ca?: string };
  warnings: string[];
}

export function buildPgSslConfigFromEnv(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env
): PgSslConfigResult {
  const warnings: string[] = [];
  const sslMode = (env.DATABASE_SSL || '').trim().toLowerCase();
  const normalizedUrl = databaseUrl.toLowerCase();
  const explicitNoVerify =
    (env.DATABASE_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase() === 'false' ||
    normalizedUrl.includes('sslmode=no-verify') ||
    sslMode === 'no-verify';

  const sslEnabled =
    sslMode === 'true' ||
    sslMode === 'require' ||
    sslMode === 'verify-ca' ||
    sslMode === 'verify-full' ||
    sslMode === 'no-verify' ||
    normalizedUrl.includes('sslmode=require') ||
    normalizedUrl.includes('sslmode=verify-ca') ||
    normalizedUrl.includes('sslmode=verify-full') ||
    normalizedUrl.includes('sslmode=no-verify');

  if (!sslEnabled) {
    return { ssl: undefined, warnings };
  }

  let ca: string | undefined;
  const inlineCa = env.DATABASE_SSL_CA?.trim();
  const caFile = env.DATABASE_SSL_CA_FILE?.trim();
  if (inlineCa) {
    ca = inlineCa.replace(/\\n/g, '\n');
  } else if (caFile) {
    if (!fs.existsSync(caFile)) {
      throw new Error(`DATABASE_SSL_CA_FILE does not exist or is unreadable: ${caFile}`);
    }
    ca = fs.readFileSync(caFile, 'utf-8');
  }

  if (explicitNoVerify) {
    warnings.push(
      'DATABASE_SSL_REJECT_UNAUTHORIZED=false (or sslmode=no-verify) disables TLS certificate verification for PostgreSQL. Use DATABASE_SSL_CA or DATABASE_SSL_CA_FILE in production.'
    );
    return {
      ssl: ca ? { rejectUnauthorized: false, ca } : { rejectUnauthorized: false },
      warnings,
    };
  }

  return {
    ssl: ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true },
    warnings,
  };
}

export function createPgPoolFromEnv(databaseUrl: string): Pool {
  const { ssl, warnings } = buildPgSslConfigFromEnv(databaseUrl, process.env);
  for (const w of warnings) {
    console.warn(`[Storage TLS Warning] ${w}`);
  }
  return new Pool({
    connectionString: databaseUrl,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 4_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
    ssl,
  }) as unknown as Pool & { connect: () => Promise<PoolClient> };
}
