export interface CanonicalMigration {
  version: string;
  filename: string;
  downFilename: string;
  description: string;
  sql: string;
  downSql: string;
}

/**
 * Legacy version identifiers created before Round 2 canonicalization.
 * Existing databases that recorded these IDs in `schema_migrations` are treated
 * as having satisfied the corresponding canonical migration without destructive re-runs.
 */
export const LEGACY_MIGRATION_ALIASES: Record<string, string> = {
  '001_nexus_runtime_core': '001_initial_core',
  '002_risk_settings_and_daily_pnl': '003_risk_settings_and_rate_limits',
  '003_session_metadata_and_indexes': '004_covering_indexes',
};

export const CANONICAL_MIGRATIONS: CanonicalMigration[] = [
  {
    version: '001_initial_core',
    filename: '001_initial_core.sql',
    downFilename: 'down/001_initial_core.down.sql',
    description:
      'Create pgcrypto, schema_migrations, runtime users, sessions, workspaces, signals, debates, audit_logs, and global state tables',
    sql: `CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
);`,
    downSql: `DROP TABLE IF EXISTS nexus_global_state;
DROP TABLE IF EXISTS nexus_audit_logs;
DROP TABLE IF EXISTS nexus_debates;
DROP TABLE IF EXISTS nexus_signals;
DROP TABLE IF EXISTS nexus_user_workspaces;
DROP TABLE IF EXISTS nexus_sessions;
DROP TABLE IF EXISTS nexus_users;`,
  },
  {
    version: '002_session_metadata',
    filename: '002_session_metadata.sql',
    downFilename: 'down/002_session_metadata.down.sql',
    description: 'Persist last_active_at, ip_prefix, and user_agent_summary on nexus_sessions',
    sql: `ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS last_active_at BIGINT;
ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS ip_prefix TEXT;
ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS user_agent_summary TEXT;`,
    downSql: `ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS user_agent_summary;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS ip_prefix;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS last_active_at;`,
  },
  {
    version: '003_risk_settings_and_rate_limits',
    filename: '003_risk_settings_and_rate_limits.sql',
    downFilename: 'down/003_risk_settings_and_rate_limits.down.sql',
    description:
      'Create nexus_user_risk_settings and nexus_rate_limits tables for isolated risk caps and distributed throttling',
    sql: `CREATE TABLE IF NOT EXISTS nexus_user_risk_settings (
  user_id TEXT PRIMARY KEY REFERENCES nexus_users(id) ON DELETE CASCADE,
  max_risk_per_trade_pct NUMERIC(5, 2) NOT NULL DEFAULT 2.00 CHECK (max_risk_per_trade_pct BETWEEN 0.10 AND 10.00),
  max_daily_loss_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00 CHECK (max_daily_loss_pct BETWEEN 0.50 AND 50.00),
  max_portfolio_drawdown_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00 CHECK (max_portfolio_drawdown_pct BETWEEN 1.00 AND 80.00),
  max_total_exposure_ratio NUMERIC(6, 2) NOT NULL DEFAULT 3.00 CHECK (max_total_exposure_ratio BETWEEN 0.50 AND 20.00),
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
CREATE INDEX IF NOT EXISTS idx_nexus_rate_limits_updated ON nexus_rate_limits(updated_at);`,
    downSql: `DROP INDEX IF EXISTS idx_nexus_rate_limits_updated;
DROP TABLE IF EXISTS nexus_rate_limits;
DROP TABLE IF EXISTS nexus_user_risk_settings;`,
  },
  {
    version: '004_covering_indexes',
    filename: '004_covering_indexes.sql',
    downFilename: 'down/004_covering_indexes.down.sql',
    description:
      'Create covering indexes for active sessions, signals by symbol/status, audit actions, and workspace updates',
    sql: `CREATE INDEX IF NOT EXISTS idx_nexus_sessions_active
  ON nexus_sessions(revoked, expires_at DESC, user_id);
CREATE INDEX IF NOT EXISTS idx_nexus_signals_symbol_status
  ON nexus_signals(symbol, status, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_nexus_audit_action_created
  ON nexus_audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_nexus_workspaces_updated
  ON nexus_user_workspaces(updated_at DESC);`,
    downSql: `DROP INDEX IF EXISTS idx_nexus_workspaces_updated;
DROP INDEX IF EXISTS idx_nexus_audit_action_created;
DROP INDEX IF EXISTS idx_nexus_signals_symbol_status;
DROP INDEX IF EXISTS idx_nexus_sessions_active;`,
  },
  {
    version: '005_single_active_admin_and_atomic_guards',
    filename: '005_single_active_admin_and_atomic_guards.sql',
    downFilename: 'down/005_single_active_admin_and_atomic_guards.down.sql',
    description:
      'Enforce database-level partial unique index guaranteeing at most one active ADMIN user against concurrent claim races',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_nexus_users_single_active_admin
  ON nexus_users ((1))
  WHERE role = 'ADMIN' AND is_active = TRUE;`,
    downSql: `DROP INDEX IF EXISTS idx_nexus_users_single_active_admin;`,
  },
  {
    version: '006_atomic_rate_limit_and_bootstrap_lock',
    filename: '006_atomic_rate_limit_and_bootstrap_lock.sql',
    downFilename: 'down/006_atomic_rate_limit_and_bootstrap_lock.down.sql',
    description:
      'Add atomic PL/pgSQL nexus_consume_rate_limit RPC function for race-free Supabase PostgREST and Neon HTTP rate limiting',
    sql: `CREATE OR REPLACE FUNCTION nexus_consume_rate_limit(
  p_bucket_key TEXT,
  p_now BIGINT,
  p_window_ms BIGINT,
  p_max_requests INTEGER
)
RETURNS TABLE (allowed BOOLEAN, timestamps JSONB)
LANGUAGE plpgsql
AS $$
DECLARE
  v_cutoff BIGINT := p_now - p_window_ms;
  v_recent JSONB;
  v_allowed BOOLEAN;
  v_next JSONB;
BEGIN
  INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
  VALUES (p_bucket_key, '[]'::jsonb, 0, 0, NOW())
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT COALESCE(
    (
      SELECT jsonb_agg(elem::bigint)
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(rl.timestamps) = 'array' THEN rl.timestamps ELSE '[]'::jsonb END
      ) AS elem
      WHERE elem::bigint > v_cutoff
    ),
    '[]'::jsonb
  )
  INTO v_recent
  FROM nexus_rate_limits rl
  WHERE rl.bucket_key = p_bucket_key
  FOR UPDATE;

  v_allowed := jsonb_array_length(v_recent) < p_max_requests;
  v_next := CASE WHEN v_allowed THEN (v_recent || jsonb_build_array(p_now)) ELSE v_recent END;

  UPDATE nexus_rate_limits
  SET timestamps = v_next,
      updated_at = NOW()
  WHERE bucket_key = p_bucket_key;

  RETURN QUERY SELECT v_allowed, v_next;
END;
$$;`,
    downSql: `DROP FUNCTION IF EXISTS nexus_consume_rate_limit(TEXT, BIGINT, BIGINT, INTEGER);`,
  },
];
