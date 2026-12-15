# DATABASE & MIGRATION PARITY — NEXUS-CRYPTO-AI

## 1. Single Source of Truth Architecture

Database schema definitions across SQL migrations, documentation, Express PostgreSQL boot (`server/postgresAdapter.ts`), and Edge HTTP queries (`cloud/workers/edgeDbClient.ts`) are unified via:
- **`db/migrationsManifest.ts`**: Defines the canonical `MIGRATIONS_MANIFEST` (`001`–`007`), SHA-256 checksum normalization (`normalizeMigrationSql`, `computeMigrationChecksum`), required tables/indexes/functions lists (`REQUIRED_RUNTIME_TABLES`, `REQUIRED_RUNTIME_INDEXES`, `REQUIRED_RUNTIME_FUNCTIONS`), and `COMBINED_CANONICAL_SCHEMA_SQL`.
- **`db/migrations/`**:
  - `001_initial_core.sql` — Core tables (`schema_migrations`, `nexus_users`, `nexus_sessions`, `nexus_user_workspaces`, `nexus_signals`, `nexus_debates`, `nexus_global_state`, `nexus_audit_logs`).
  - `002_session_metadata.sql` — Session telemetry columns (`last_active_at`, `ip_prefix`, `user_agent_summary`).
  - `003_risk_settings_and_rate_limits.sql` — Per-user risk guard table (`nexus_user_risk_settings`) and Edge distributed rate-limit/lockout table (`nexus_rate_limits`).
  - `004_covering_indexes.sql` — Covering/composite indexes across sessions, signals, debates, audit logs, and rate-limit expiration sweeps.
  - `005_single_active_admin_and_atomic_guards.sql` — Single-active-admin partial unique index `idx_nexus_users_single_active_admin`.
  - `006_atomic_rate_limit_and_bootstrap_lock.sql` — Atomic PL/pgSQL `nexus_consume_rate_limit` (`FOR UPDATE`).
  - `007_atomic_claim_admin_login_lock_and_checksums.sql` — `schema_migrations.checksum TEXT` + atomic RPCs `nexus_record_login_failure` and `nexus_claim_admin_bootstrap`.
- **`db/migrations/down/007_atomic_claim_admin_login_lock_and_checksums.down.sql` & `rollback_all.sql`**: Explicit reversible teardown scripts.
- **`db/schema.sql`**: Full consolidated snapshot aligned 1:1 with `MIGRATIONS_MANIFEST` through `007`.

---

## 2. Express & Edge Query Parity

| Capability | Express (`server/postgresAdapter.ts`) | Edge (`cloud/workers/edgeDbClient.ts`) |
|---|---|---|
| **Schema Integrity & Checksums** | `runMigrations()` records & verifies SHA-256 `checksum`; `verifySchemaIntegrity()` validates tables, indexes, and RPC functions | Targets the same `001`–`007` schema, indexes, and PL/pgSQL RPCs |
| **Session Verification** | `verifySessionToken` checks active `sessionsById` backed by `nexus_sessions` | `findActiveEdgeSessionWithUser` queries active sessions + active user flags |
| **Workspace Concurrency** | Per-user mutex `withUserExecutionLock` + monotonic `storeRevision` flush | Optimistic JSONB `_rev` Compare-And-Swap (`mutateEdgeUserWorkspaceAtomic`, up to 6 retries) |
| **Rate Limits, Lockouts & Admin Claim** | Sliding-window limiter + serialized PG user/admin guards | Both Neon HTTP & Supabase REST invoke atomic RPCs `nexus_consume_rate_limit`, `nexus_record_login_failure`, and `nexus_claim_admin_bootstrap` |
| **Error Redaction & Retries** | TLS pinning (`rejectUnauthorized: true` + `DATABASE_SSL_CA`) & safe error messages | `sanitizeDbError()` strips URIs/tokens; bounded 2-attempt retry strictly on idempotent reads; zero retries on writes |
| **Production Fail-Closed** | `evaluatePersistenceWriteGuard` rejects writes (`503`) if DB disconnected | `requireEdgePersistence()` rejects mutations (`503`) if Neon/Supabase unconfigured |
