# Database & Storage Reliability

## 1. Schema & Migrations

- **Versioned SQL Files**: `/db/migrations/001_initial_core.sql` and `/db/migrations/002_risk_settings_and_daily_pnl.sql` define 10 core tables (`schema_migrations`, `nexus_users`, `nexus_sessions`, `nexus_user_workspaces`, `nexus_user_risk_settings`, `nexus_signals`, `nexus_debates`, `nexus_audit_logs`, `nexus_global_state`, `nexus_rate_limits`).
- **Idempotent Runtime Migrations**: `PostgresStorageAdapter.runMigrations()` executes `001_nexus_runtime_core`, `002_session_metadata`, and `003_risk_settings_and_rate_limits` inside transactions recorded in `schema_migrations`.

## 2. Concurrency, Retries & Crash-Safe Persistence

- **Zero Lost-Update Revision Loop**: `writeStore()` increments a monotonic `storeRevision`. `schedulePostgresFlush()` snapshots state via deep clone (`toPersistedSnapshot`) and loops while `flushedRevision < storeRevision`, guaranteeing concurrent mutations arriving mid-flush are never dropped.
- **Exponential Backoff + Timeouts**: PostgreSQL pool enforces `statement_timeout = 15000ms` and `query_timeout = 15000ms`; `ping()` enforces a `3500ms` timeout; snapshot flushes retry up to 3 times with jittered backoff (`120ms`, `240ms` + jitter).
- **Automatic Recovery & Resync**: `verifyStorageAdapterHealth()` probes DB connectivity (`SELECT 1`). If a disconnected DB recovers, `recoverPostgresConnection()` re-runs migrations and flushes any dirty in-memory state immediately.
- **Transactional Integrity**: All snapshot writes run inside `BEGIN ... COMMIT` with automatic `ROLLBACK` and client `release()` on error, and delete revoked/logged-out sessions absent from `sessionsById`.
- **Honest Fallback**: When `DATABASE_URL` is omitted or unreachable, `getStorageAdapterStatus()` reports `FILESYSTEM_EPHEMERAL` (`isDurableProductionDb: false`) with atomic temp-file-and-rename writes (`fs.writeFileSync` + `fs.renameSync`) and exposes real errors via `/api/health` and Governance UI.
