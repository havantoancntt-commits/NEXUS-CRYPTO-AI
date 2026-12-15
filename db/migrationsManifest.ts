import { createHash } from 'node:crypto';

export interface CanonicalMigration {
  version: string;
  filename: string;
  downFilename: string;
  description: string;
  sql: string;
  downSql: string;
}

export function normalizeMigrationSql(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeMigrationChecksum(sql: string): string {
  return createHash('sha256').update(normalizeMigrationSql(sql), 'utf8').digest('hex');
}

export const REQUIRED_RUNTIME_TABLES = [
  'schema_migrations',
  'nexus_users',
  'nexus_sessions',
  'nexus_user_workspaces',
  'nexus_user_risk_settings',
  'nexus_signals',
  'nexus_debates',
  'nexus_audit_logs',
  'nexus_global_state',
  'nexus_rate_limits',
] as const;

export const REQUIRED_RUNTIME_INDEXES = [
  'idx_nexus_sessions_user',
  'idx_nexus_signals_detected',
  'idx_nexus_debates_created',
  'idx_nexus_audit_created',
  'idx_nexus_rate_limits_updated',
  'idx_nexus_sessions_active',
  'idx_nexus_signals_symbol_status',
  'idx_nexus_audit_action_created',
  'idx_nexus_workspaces_updated',
  'idx_nexus_users_single_active_admin',
] as const;

export const REQUIRED_RUNTIME_FUNCTIONS = [
  'nexus_consume_rate_limit',
  'nexus_record_login_failure',
  'nexus_claim_admin_bootstrap',
] as const;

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
  {
    version: '007_atomic_claim_admin_login_lock_and_checksums',
    filename: '007_atomic_claim_admin_login_lock_and_checksums.sql',
    downFilename: 'down/007_atomic_claim_admin_login_lock_and_checksums.down.sql',
    description:
      'Add schema_migrations.checksum column and atomic FOR UPDATE PL/pgSQL RPC functions nexus_record_login_failure and nexus_claim_admin_bootstrap',
    sql: `ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT;

CREATE OR REPLACE FUNCTION nexus_record_login_failure(
  p_bucket_key TEXT,
  p_now BIGINT,
  p_window_ms BIGINT,
  p_max_attempts INTEGER,
  p_lockout_ms BIGINT
)
RETURNS TABLE (locked_until BIGINT, failures INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
  v_cutoff BIGINT := p_now - p_window_ms;
  v_recent JSONB;
  v_prev_locked BIGINT;
  v_failures INTEGER;
  v_next_locked BIGINT;
BEGIN
  INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
  VALUES (p_bucket_key, '[]'::jsonb, 0, 0, NOW())
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(elem::bigint)
        FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(rl.timestamps) = 'array' THEN rl.timestamps ELSE '[]'::jsonb END
        ) AS elem
        WHERE elem::bigint > v_cutoff
      ),
      '[]'::jsonb
    ) || jsonb_build_array(p_now),
    COALESCE(rl.locked_until, 0)
  INTO v_recent, v_prev_locked
  FROM nexus_rate_limits rl
  WHERE rl.bucket_key = p_bucket_key
  FOR UPDATE;

  v_failures := jsonb_array_length(v_recent);
  v_next_locked := CASE
    WHEN v_failures >= p_max_attempts THEN GREATEST(v_prev_locked, p_now + p_lockout_ms)
    ELSE v_prev_locked
  END;

  UPDATE nexus_rate_limits
  SET timestamps = v_recent,
      locked_until = v_next_locked,
      failures = v_failures,
      updated_at = NOW()
  WHERE bucket_key = p_bucket_key;

  RETURN QUERY SELECT v_next_locked, v_failures;
END;
$$;

CREATE OR REPLACE FUNCTION nexus_claim_admin_bootstrap(
  p_user_id TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_password_hash TEXT,
  p_created_at TIMESTAMPTZ,
  p_now BIGINT
)
RETURNS TABLE (claimed BOOLEAN, conflict BOOLEAN, admin_already_exists BOOLEAN, reason TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_locked BOOLEAN := FALSE;
  v_has_admin BOOLEAN := FALSE;
  v_email_exists BOOLEAN := FALSE;
  v_clean_email TEXT := LOWER(TRIM(p_email));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('nexus_admin_bootstrap_lock'));

  INSERT INTO nexus_global_state (state_key, payload, updated_at)
  VALUES ('admin_bootstrap_lock', '{"locked":false}'::jsonb, NOW())
  ON CONFLICT (state_key) DO NOTHING;

  SELECT COALESCE((payload->>'locked')::boolean, FALSE)
  INTO v_locked
  FROM nexus_global_state
  WHERE state_key = 'admin_bootstrap_lock'
  FOR UPDATE;

  SELECT EXISTS (
    SELECT 1 FROM nexus_users WHERE role = 'ADMIN' AND is_active = TRUE
  ) INTO v_has_admin;

  IF v_locked OR v_has_admin THEN
    RETURN QUERY SELECT FALSE, TRUE, TRUE, 'Administrator bootstrap is unavailable or already completed.';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM nexus_users WHERE LOWER(email) = v_clean_email
  ) INTO v_email_exists;

  IF v_email_exists THEN
    RETURN QUERY SELECT FALSE, TRUE, FALSE, 'Administrator bootstrap cannot be completed for the supplied credentials.';
    RETURN;
  END IF;

  INSERT INTO nexus_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
  VALUES (p_user_id, v_clean_email, p_display_name, p_password_hash, 'ADMIN', TRUE, p_created_at, NOW());

  UPDATE nexus_global_state
  SET payload = jsonb_build_object(
        'locked', TRUE,
        'claimedAt', p_now,
        'adminUserId', p_user_id
      ),
      updated_at = NOW()
  WHERE state_key = 'admin_bootstrap_lock';

  RETURN QUERY SELECT TRUE, FALSE, FALSE, 'OK';
EXCEPTION
  WHEN unique_violation THEN
    SELECT EXISTS (
      SELECT 1 FROM nexus_users WHERE role = 'ADMIN' AND is_active = TRUE
    ) INTO v_has_admin;
    RETURN QUERY SELECT
      FALSE,
      TRUE,
      v_has_admin,
      CASE WHEN v_has_admin
        THEN 'Administrator bootstrap is unavailable or already completed.'
        ELSE 'Administrator bootstrap cannot be completed for the supplied credentials.'
      END;
END;
$$;`,
    downSql: `DROP FUNCTION IF EXISTS nexus_claim_admin_bootstrap(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT);
DROP FUNCTION IF EXISTS nexus_record_login_failure(TEXT, BIGINT, BIGINT, INTEGER, BIGINT);
ALTER TABLE schema_migrations DROP COLUMN IF EXISTS checksum;`,
  },
];
