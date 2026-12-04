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
}

export interface PersistedWorkspacePayload {
  portfolio: unknown[];
  accountEquityUsd: number;
  paperAccount: unknown;
  alerts: AlertEvent[];
  priceAlertRules: unknown[];
  backtestResults: unknown[];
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
];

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

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1 AS ok');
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

      // Sessions
      await client.query('DELETE FROM nexus_sessions WHERE expires_at < $1 OR revoked = TRUE', [Date.now()]);
      for (const ses of Object.values(snapshot.sessionsById)) {
        if (!snapshot.usersById[ses.userId]) continue;
        await client.query(
          `INSERT INTO nexus_sessions (session_id, user_id, created_at, expires_at, revoked)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (session_id) DO UPDATE SET
             expires_at = EXCLUDED.expires_at,
             revoked = EXCLUDED.revoked`,
          [ses.sessionId, ses.userId, ses.createdAt, ses.expiresAt, ses.revoked]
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
    }>('SELECT session_id, user_id, created_at, expires_at, revoked FROM nexus_sessions WHERE revoked = FALSE');

    const sessionsById: Record<string, StoredSessionRecord> = {};
    for (const row of sessionsRes.rows) {
      sessionsById[row.session_id] = {
        sessionId: row.session_id,
        userId: row.user_id,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        revoked: row.revoked,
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

export function createPgPoolFromEnv(databaseUrl: string): Pool {
  const sslMode = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  const ssl =
    sslMode === 'true' || sslMode === 'require' || databaseUrl.includes('sslmode=require')
      ? { rejectUnauthorized: false }
      : undefined;
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 4_000,
    ssl,
  }) as unknown as Pool & { connect: () => Promise<PoolClient> };
}
