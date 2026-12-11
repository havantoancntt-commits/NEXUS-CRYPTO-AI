-- Migration 004: Covering Query Indexes
-- Single Source of Truth synced with db/migrationsManifest.ts (004_covering_indexes)

CREATE INDEX IF NOT EXISTS idx_nexus_sessions_active
  ON nexus_sessions(revoked, expires_at DESC, user_id);

CREATE INDEX IF NOT EXISTS idx_nexus_signals_symbol_status
  ON nexus_signals(symbol, status, detected_at DESC);

CREATE INDEX IF NOT EXISTS idx_nexus_audit_action_created
  ON nexus_audit_logs(action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_nexus_workspaces_updated
  ON nexus_user_workspaces(updated_at DESC);
