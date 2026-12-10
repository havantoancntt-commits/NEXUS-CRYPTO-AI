# Database & Persistence Audit Report

## 1. Schema Inventory & Migration Parity

NEXUS-CRYPTO-AI maintains both relational reference definitions (`/db/schema.sql`) and additive, idempotent runtime migrations (`/db/migrations/001`–`003` + `server/postgresAdapter.ts`):

| Artifact | Purpose | Tables / Indexes Created |
|---|---|---|
| `/db/migrations/001_initial_core.sql` | Core runtime relational schema | `schema_migrations`, `nexus_users`, `nexus_sessions` (+ `idx_nexus_sessions_user`), `nexus_user_workspaces`, `nexus_signals` (+ `idx_nexus_signals_detected`), `nexus_debates` (+ `idx_nexus_debates_created`), `nexus_audit_logs` (+ `idx_nexus_audit_created`), `nexus_global_state` |
| `/db/migrations/002_risk_settings_and_daily_pnl.sql` | Per-user risk limits & distributed rate limits | `nexus_user_risk_settings` (with DB `CHECK` bounds), `nexus_rate_limits` (+ `idx_nexus_rate_limits_updated`) |
| `/db/migrations/003_session_metadata_and_indexes.sql` | Session metadata & covering query indexes | Idempotent `last_active_at`, `ip_prefix`, `user_agent_summary` columns + `idx_nexus_sessions_active`, `idx_nexus_signals_symbol_status`, `idx_nexus_audit_action_created`, `idx_nexus_workspaces_updated` |
| `server/postgresAdapter.ts` (`RUNTIME_MIGRATIONS`) | Auto-applied transactional migrations on Node boot | `001_nexus_runtime_core`, `002_session_metadata`, `003_risk_settings_and_rate_limits`, `004_covering_indexes` (100% parity with SQL files) |

## 2. Serverless Edge Database Client (`cloud/workers/edgeDbClient.ts`)

- Operates with zero Node TCP sockets over HTTPS `fetch` (`3500ms` bounded `AbortController` timeout):
  - **Primary Serverless SQL**: Neon HTTP SQL (`NEON_HTTP_SQL_ENDPOINT` + `DATABASE_URL`) using parameterized queries (`$1..$N`).
  - **Secondary Serverless REST**: Supabase PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
- Provides read hydration (`readEdgeSignals`, `readEdgeDebates`, `readEdgeGlobalAlerts`, `readEdgeKillSwitch`, `readEdgeUserWorkspace`, `readEdgeAuthBootstrapSummary`), connectivity health probing (`pingEdgeDatabase`), and global state upserts for Cron/Queue jobs (`upsertEdgeGlobalState`).

## 3. Concurrency, Durability, TLS & Fail-Closed Controls

- **Monotonic Revision Loop (`server/storage.ts`)**: `storeRevision` / `flushedRevision` loop clones snapshots (`toPersistedSnapshot`) and retries transient PostgreSQL failures up to `3` times with jittered backoff (`120ms`, `240ms`), ensuring concurrent mid-flush mutations are never lost.
- **Transactional Integrity & Session Pruning**: `PostgresStorageAdapter.saveFullSnapshot` wraps all writes in `BEGIN ... COMMIT` (with `ROLLBACK` and `client.release()` on error) and deletes expired, revoked, or logged-out sessions (`NOT (session_id = ANY($2::text[]))`).
- **Strict TLS & Ephemeral Write Block**: Remote SSL defaults to `rejectUnauthorized: true` (`buildPgSslConfigFromEnv`) with optional CA pinning (`DATABASE_SSL_CA` / `DATABASE_SSL_CA_FILE`). In `NODE_ENV=production`, disconnected PostgreSQL blocks durable-state mutations with **`503 PERSISTENCE_UNAVAILABLE`** unless `ALLOW_EPHEMERAL_PRODUCTION_STORAGE=true`.
- **Pool Timeouts**: `connectionTimeoutMillis: 4000`, `idleTimeoutMillis: 30000`, `statement_timeout: 15000`, `query_timeout: 15000`, `pool.max = Number(DATABASE_POOL_MAX) || 10`.
