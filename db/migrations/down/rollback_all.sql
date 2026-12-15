-- Down scripts for 007 -> 001 (manual disaster rollback reference; reverse application order)
DROP FUNCTION IF EXISTS nexus_claim_admin_bootstrap(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT);
DROP FUNCTION IF EXISTS nexus_record_login_failure(TEXT, BIGINT, BIGINT, INTEGER, BIGINT);
ALTER TABLE schema_migrations DROP COLUMN IF EXISTS checksum;

DROP FUNCTION IF EXISTS nexus_consume_rate_limit(TEXT, BIGINT, BIGINT, INTEGER);
DROP INDEX IF EXISTS idx_nexus_users_single_active_admin;

DROP INDEX IF EXISTS idx_nexus_workspaces_updated;
DROP INDEX IF EXISTS idx_nexus_audit_action_created;
DROP INDEX IF EXISTS idx_nexus_signals_symbol_status;
DROP INDEX IF EXISTS idx_nexus_sessions_active;

DROP INDEX IF EXISTS idx_nexus_rate_limits_updated;
DROP TABLE IF EXISTS nexus_rate_limits;
DROP TABLE IF EXISTS nexus_user_risk_settings;

ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS user_agent_summary;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS ip_prefix;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS last_active_at;

DROP TABLE IF EXISTS nexus_global_state;
DROP TABLE IF EXISTS nexus_audit_logs;
DROP TABLE IF EXISTS nexus_debates;
DROP TABLE IF EXISTS nexus_signals;
DROP TABLE IF EXISTS nexus_user_workspaces;
DROP TABLE IF EXISTS nexus_sessions;
DROP TABLE IF EXISTS nexus_users;
