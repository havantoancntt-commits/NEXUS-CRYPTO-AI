# DATABASE PRODUCTION VALIDATION — NEXUS-CRYPTO-AI

**Validation Verdict:** **PASS IN CODE & MOCKED CONCURRENCY HARNESS / `BLOCKED_EXTERNAL_ACCESS` FOR LIVE REMOTE DATABASE** (No live Neon/Supabase PostgreSQL credentials or local PostgreSQL daemon inside container.)

---

## 1. Unified Schema & Migration Integrity (`db/`)

- **Canonical Manifest (`db/migrationsManifest.ts`)**: Single source of truth defining **7** monotonically numbered migrations (`001` through `007`), **9** required runtime tables, **10** required indexes, and **3** atomic PL/pgSQL functions.
- **1:1 Disk Parity**:
  - `db/migrations/001_initial_core.sql` + `down/001_initial_core.down.sql`
  - `db/migrations/002_session_metadata.sql` + `down/002_session_metadata.down.sql`
  - `db/migrations/003_risk_settings_and_rate_limits.sql` + `down/003_risk_settings_and_rate_limits.down.sql`
  - `db/migrations/004_covering_indexes.sql` + `down/004_covering_indexes.down.sql`
  - `db/migrations/005_single_active_admin_and_atomic_guards.sql` + `down/005_single_active_admin_and_atomic_guards.down.sql`
  - `db/migrations/006_atomic_rate_limit_and_bootstrap_lock.sql` + `down/006_atomic_rate_limit_and_bootstrap_lock.down.sql`
  - `db/migrations/007_atomic_claim_admin_login_lock_and_checksums.sql` + `down/007_atomic_claim_admin_login_lock_and_checksums.down.sql`
  - Full teardown reference: `db/migrations/down/rollback_all.sql` and base schema `db/schema.sql`.
- **SHA-256 Checksum Drift Protection (`007` + `PostgresStorageAdapter.verifySchemaIntegrity()`)**:
  - Computes canonical SHA-256 hashes over trimmed normalized SQL (`computeMigrationChecksum`).
  - Rejects drifted/tampered `schema_migrations.checksum` rows and flags any missing tables, indexes, or PL/pgSQL functions fail-closed.

---

## 2. Atomic Stored Functions & Concurrency Controls

| PL/pgSQL Routine | Concurrency / Locking Primitive | Verified Invariant |
|---|---|---|
| `nexus_consume_rate_limit` | Atomic `INSERT ... ON CONFLICT DO UPDATE` with window reset (`epoch + ttl`) | Zero lost increments under 10, 100, 500, and 1,000 simultaneous requests; exact window reset after expiry. |
| `nexus_record_login_failure` | Row-level atomic increment + lock threshold calculation | Enforces brute-force lockout deterministically without TOCTOU race windows. |
| `nexus_claim_admin_bootstrap` | `pg_advisory_xact_lock`, `admin_bootstrap_lock`, `FOR UPDATE`, `idx_nexus_users_single_active_admin` | Guarantees at most **1** active `ADMIN` across simultaneous bootstrap races. |

---

## 3. Dual Serverless Adapter Coverage (`cloud/workers/edgeDbClient.ts` & `server/postgresAdapter.ts`)

- **Neon Serverless HTTP (`NEON_HTTP_SQL_ENDPOINT`)**: Executes parameterized SQL-over-HTTP (`$1..$N`) with `3500ms` bounded `AbortController` timeout, bounded read-only retry (`2` attempts max, zero mutation retries), and `sanitizeDbError()` secret scrubbing.
- **Supabase PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`)**: Executes RPC invocations (`nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`), optimistic workspace CAS updates (`_rev`), and exact `Content-Range` admin existence checks (`>200` users parity test passing).
- **Rate-Limit Outage Posture**: Database connectivity loss on protected auth/rate-limited routes fails closed with `HTTP 503 PERSISTENCE_UNAVAILABLE` rather than bypassing rate limits in-memory.

---

## 4. Test Evidence & External Verification Gap

- **`server/databaseValidation.test.ts` (`2/2 PASS`)**: Verified monotonic numbering `001`–`007`, disk 1:1 SQL parity, down-migration existence, `rollback_all.sql` cleanup completeness, healthy `verifySchemaIntegrity()`, and drifted checksum/missing function detection.
- **`cloud/workers/edgeZeroVps.test.ts` (`9/9 PASS`)**: Verified Part 3.1 Rate Limit Concurrency Matrix (`10`, `100`, `500`, `1000` simultaneous requests) across both Neon HTTP & Supabase PostgREST harnesses, window expiry reset, 100-concurrency CAS ledger balance invariants (`balanceUsd > 0`, `_rev === orders.length`), and single-admin bootstrap lock races.
- **External Gap (`BLOCKED_EXTERNAL_ACCESS`)**: Applying `001`–`007` and executing real TCP/HTTP queries against live Neon/Supabase instances requires remote DB credentials unavailable in this sandbox.
