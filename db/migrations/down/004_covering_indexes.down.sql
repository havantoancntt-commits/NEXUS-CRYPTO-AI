-- Rollback 004_covering_indexes
DROP INDEX IF EXISTS idx_nexus_workspaces_updated;
DROP INDEX IF EXISTS idx_nexus_audit_action_created;
DROP INDEX IF EXISTS idx_nexus_signals_symbol_status;
DROP INDEX IF EXISTS idx_nexus_sessions_active;
