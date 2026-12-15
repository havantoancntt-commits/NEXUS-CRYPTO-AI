-- Rollback 006_atomic_rate_limit_and_bootstrap_lock
DROP FUNCTION IF EXISTS nexus_consume_rate_limit(TEXT, BIGINT, BIGINT, INTEGER);
