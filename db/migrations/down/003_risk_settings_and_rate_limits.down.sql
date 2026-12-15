-- Rollback 003_risk_settings_and_rate_limits
DROP INDEX IF EXISTS idx_nexus_rate_limits_updated;
DROP TABLE IF EXISTS nexus_rate_limits;
DROP TABLE IF EXISTS nexus_user_risk_settings;
