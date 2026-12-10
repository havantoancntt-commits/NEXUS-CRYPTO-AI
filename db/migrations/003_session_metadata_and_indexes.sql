-- Migration 003: Session Activity Metadata & Covering Query Indexes
-- Idempotently aligns session metadata columns and adds covering indexes matching runtime migration 004_covering_indexes

ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS last_active_at BIGINT;
ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS ip_prefix TEXT;
ALTER TABLE nexus_sessions ADD COLUMN IF NOT EXISTS user_agent_summary TEXT;

CREATE INDEX IF NOT EXISTS idx_nexus_sessions_active
  ON nexus_sessions(revoked, expires_at DESC, user_id);

CREATE INDEX IF NOT EXISTS idx_nexus_signals_symbol_status
  ON nexus_signals(symbol, status, detected_at DESC);

CREATE INDEX IF NOT EXISTS idx_nexus_audit_action_created
  ON nexus_audit_logs(action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_nexus_workspaces_updated
  ON nexus_user_workspaces(updated_at DESC);
