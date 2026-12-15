# Database Setup & Migration Guide (Neon & Supabase Parity)

**NEXUS-CRYPTO-AI** shares a single canonical PostgreSQL migration chain across Node (`server/postgresAdapter.ts`), Neon HTTP SQL, and Supabase PostgREST (`cloud/workers/edgeDbClient.ts`), defined in `/db/migrationsManifest.ts`.

## 1. Canonical Migration Order

Apply migrations `001` through `007` sequentially in strict order:

1. `db/migrations/001_initial_core.sql` — `pgcrypto`, `schema_migrations`, `nexus_users`, `nexus_sessions`, `nexus_user_workspaces`, `nexus_signals`, `nexus_debates`, `nexus_audit_logs`, `nexus_global_state`.
2. `db/migrations/002_session_metadata.sql` — Adds `last_active_at`, `ip_prefix`, and `user_agent_summary` to `nexus_sessions`.
3. `db/migrations/003_risk_settings_and_rate_limits.sql` — Creates `nexus_user_risk_settings` (with DB `CHECK` bounds) and `nexus_rate_limits`.
4. `db/migrations/004_covering_indexes.sql` — Adds composite covering indexes for active sessions, symbol/status signals, audit timelines, and workspace revisions.
5. `db/migrations/005_single_active_admin_and_atomic_guards.sql` — Adds partial unique index `idx_nexus_users_single_active_admin` guaranteeing at most one active `ADMIN`.
6. `db/migrations/006_atomic_rate_limit_and_bootstrap_lock.sql` — Creates atomic PL/pgSQL function `nexus_consume_rate_limit(p_bucket_key, p_now, p_window_ms, p_max_requests)` with row-level `FOR UPDATE` serialization.
7. `db/migrations/007_atomic_claim_admin_login_lock_and_checksums.sql` — Adds `schema_migrations.checksum` for SHA-256 drift detection and atomic `FOR UPDATE` / advisory-locked RPCs `nexus_record_login_failure(...)` and `nexus_claim_admin_bootstrap(...)`.

## 2. Applying Migrations via `psql`

```bash
export DATABASE_URL="postgres://<user>:<password>@<host>/<db>?sslmode=require"

for file in db/migrations/00*.sql; do
  echo "Applying $file..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$file"
done
```

For **Supabase**, execute `001` through `007` in order via `psql` or the Supabase SQL Editor, ensuring `nexus_consume_rate_limit`, `nexus_record_login_failure`, and `nexus_claim_admin_bootstrap` are callable via PostgREST `/rest/v1/rpc/...` using `SUPABASE_SERVICE_ROLE_KEY`.

## 3. Verification Queries

Confirm all runtime tables, unique constraints, migration checksums, and RPC functions exist:

```sql
SELECT id, checksum FROM schema_migrations ORDER BY id;
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'nexus_%' ORDER BY tablename;
SELECT indexname FROM pg_indexes WHERE tablename = 'nexus_users';
SELECT proname FROM pg_proc WHERE proname IN ('nexus_consume_rate_limit', 'nexus_record_login_failure', 'nexus_claim_admin_bootstrap');
```

Expected:
- Tables: `nexus_audit_logs`, `nexus_debates`, `nexus_global_state`, `nexus_rate_limits`, `nexus_sessions`, `nexus_signals`, `nexus_user_risk_settings`, `nexus_user_workspaces`, `nexus_users`, `schema_migrations`.
- Index: `idx_nexus_users_single_active_admin`.
- Functions: `nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`.

## 4. Concurrency & Consistency Guarantees

- **Workspace CAS (`_rev`)**: Concurrent paper orders or portfolio edits increment `_rev` atomically (`WHERE user_id = $1 AND _rev = prevRev`), retrying safely on conflict (`maxAttempts = 6`).
- **One-Time Atomic Admin Bootstrap (`nexus_claim_admin_bootstrap`)**: Acquires `pg_advisory_xact_lock`, verifies zero existing `ADMIN` and zero `admin_bootstrap_lock`, inserts the sole admin user, and writes `admin_bootstrap_lock` inside a single DB transaction.
- **Migration Drift Protection**: `runMigrations()` and `verifySchemaIntegrity()` compute normalized SHA-256 checksums for every migration and abort startup if an applied migration has been edited out of band.
