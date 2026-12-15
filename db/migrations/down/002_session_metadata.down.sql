-- Rollback 002_session_metadata
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS user_agent_summary;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS ip_prefix;
ALTER TABLE nexus_sessions DROP COLUMN IF EXISTS last_active_at;
