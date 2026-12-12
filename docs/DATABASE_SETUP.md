# Database Setup & Migration Guide (Neon & Supabase Parity)

**NEXUS-CRYPTO-AI** shares a single canonical PostgreSQL migration chain across Node (`server/postgresAdapter.ts`), Neon HTTP SQL, and Supabase PostgREST (`cloud/workers/edgeDbClient.ts`), defined in `/db/migrationsManifest.ts`.

## 1. Canonical Migration Order

Apply migrations `001` through `006` sequentially in strict order:

1. `db/migrations/001_initial_core.sql` — `pgcrypto`, `schema_migrations`, `nexus_users`, `nexus_sessions`, `nexus_user_workspaces`, `nexus_signals`, `nexus_debates`, `nexus_audit_logs`, `nexus_global_state`.
2. `db/migrations/002_session_metadata.sql` — Adds `last_active_at`, `ip_prefix`, and `user_agent_summary` to `nexus_sessions`.
3. `db/migrations/003_risk_settings_and_rate_limits.sql` — Creates `nexus_user_risk_settings` (with DB `CHECK` bounds) and `nexus_rate_limits`.
4. `db/migrations/004_covering_indexes.sql` — Adds composite covering indexes for active sessions, symbol/status signals, audit timelines, and workspace revisions.
5. `db/migrations/005_single_active_admin_and_atomic_guards.sql` — Adds partial unique index `idx_nexus_users_single_active_admin` guaranteeing at most one active `ADMIN`.
6. `db/migrations/006_atomic_rate_limit_and_bootstrap_lock.sql` — Creates atomic PL/pgSQL function `nexus_consume_rate_limit(p_bucket_key, p_now, p_window_ms, p_max_requests)` with row-level `FOR UPDATE` serialization for race-free Supabase PostgREST RPC rate limiting.

## 2. Applying Migrations via `psql`

```bash
export DATABASE_URL="postgres://<user>:<password>@<host>/<db>?sslmode=require"

for file in db/migrations/00*.sql; do
  echo "Applying $file..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$file"
done
```

For **Supabase**, you may execute `001` through `006` in order using `psql` against the direct/pooler connection string or via the Supabase SQL Editor, ensuring `nexus_consume_rate_limit` is callable via PostgREST `/rest/v1/rpc/nexus_consume_rate_limit` using `SUPABASE_SERVICE_ROLE_KEY`.

## 3. Verification Queries

Confirm all runtime tables, unique constraints, and RPC function exist:

```sql
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'nexus_%' ORDER BY tablename;
SELECT indexname FROM pg_indexes WHERE tablename = 'nexus_users';
SELECT proname FROM pg_proc WHERE proname = 'nexus_consume_rate_limit';
```

Expected:
- Tables: `nexus_audit_logs`, `nexus_debates`, `nexus_global_state`, `nexus_rate_limits`, `nexus_sessions`, `nexus_signals`, `nexus_user_risk_settings`, `nexus_user_workspaces`, `nexus_users`.
- Index: `idx_nexus_users_single_active_admin`.
- Function: `nexus_consume_rate_limit`.

## 4. Concurrency & Consistency Guarantees

- **Workspace CAS (`_rev`)**: Concurrent paper orders or portfolio edits increment `_rev` atomically (`WHERE user_id = $1 AND _rev = prevRev`), retrying safely on conflict (`maxAttempts = 6`).
- **One-Time Admin Bootstrap Lock**: Claiming the first admin writes `admin_bootstrap_lock` (`locked: true`) in `nexus_global_state` alongside `idx_nexus_users_single_active_admin`.
- **Large User Counts (>200)**: Supabase bootstrap checks use `Prefer: count=exact` (`Content-Range`) rather than row-capped scans.
