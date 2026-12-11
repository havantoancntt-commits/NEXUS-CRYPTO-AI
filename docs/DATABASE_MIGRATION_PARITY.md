# DATABASE & MIGRATION PARITY — NEXUS-CRYPTO-AI

## 1. Single Source of Truth Architecture

Database schema definitions across SQL migrations, documentation, Express PostgreSQL boot (`server/postgresAdapter.ts`), and Edge HTTP queries (`cloud/workers/edgeDbClient.ts`) are unified via:
- **`db/migrationsManifest.ts`**: Defines the canonical `MIGRATIONS_MANIFEST` array and builds `RUNTIME_MIGRATIONS` and `COMBINED_CANONICAL_SCHEMA_SQL`.
- **`db/migrations/`**:
  - `001_initial_core.sql` — Core tables (`nexus_schema_migrations`, `nexus_users`, `nexus_sessions`, `nexus_user_workspaces`, `nexus_signals`, `nexus_debates`, `nexus_global_state`, `nexus_audit_logs`).
  - `002_session_metadata.sql` — Session telemetry columns (`last_active_at`, `ip_prefix`, `user_agent_summary`) for active device listing and auditing.
  - `003_risk_settings_and_rate_limits.sql` — Per-user risk guard table (`nexus_user_risk_settings`) and Edge distributed rate-limit/lockout table (`nexus_rate_limits`).
  - `004_covering_indexes.sql` — Covering/composite indexes across sessions, signals (`created_at DESC`, `symbol`), debates (`created_at DESC`), audit logs (`created_at DESC`, `actor_user_id`), and rate-limit expiration sweeps.
- **`db/migrations/down/rollback_all.sql`**: Explicit reversible teardown statements (`DROP INDEX IF EXISTS` -> `DROP TABLE IF EXISTS`) for clean rollback in staging environments.
- **`db/schema.sql`**: Full consolidated snapshot aligned 1:1 with `MIGRATIONS_MANIFEST`.

---

## 2. Express & Edge Query Parity

| Capability | Express (`server/postgresAdapter.ts`) | Edge (`cloud/workers/edgeDbClient.ts`) |
|---|---|---|
| **Session Verification** | `verifySessionToken` checks active `sessionsById` backed by PostgreSQL `nexus_sessions` | `findActiveEdgeSessionWithUser` queries `nexus_sessions JOIN nexus_users` (`revoked = FALSE`, `expires_at > now`, `is_active = TRUE`) |
| **Workspace Concurrency** | Per-user mutex `withUserExecutionLock` + monotonic `storeRevision` flush | Optimistic JSONB `_rev` Compare-And-Swap (`mutateEdgeUserWorkspaceAtomic`, up to 6 retries) |
| **Risk Limits** | Upserted into `nexus_user_risk_settings` | Upserted into `nexus_user_risk_settings` via `upsertEdgeUserRiskSettings` |
| **Rate Limits & Lockouts** | Sliding-window limiter (`server/securityCore.ts`) | Persistent DB table `nexus_rate_limits` (`consumeEdgeRateLimit`, `checkEdgeLoginLockout`) |
| **TLS Enforcement** | Default `rejectUnauthorized: true` for remote PG hosts + CA pinning (`DATABASE_SSL_CA`) | HTTPS transport to Neon HTTP SQL / Supabase REST |
| **Production Fail-Closed** | `evaluatePersistenceWriteGuard` rejects writes (`503`) if DB disconnected in production | `requireEdgePersistence()` rejects mutations (`503`) if Neon/Supabase unconfigured |
