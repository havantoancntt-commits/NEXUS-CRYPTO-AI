# Security Documentation — NEXUS-CRYPTO-AI

## 1. Threat Model & Fail-Closed Design Principles

- **Zero Live Fund Exposure by Default**: `LIVE_TRADING_ENABLED` and `ENABLE_LIVE_EXCHANGE_EXECUTION` default to `false` in code, `.env.example`, and `wrangler.toml`. `isLiveConnectorImplemented()` returns `false`; `POST /api/execution/submit` with `LIVE_EXECUTION_LOCKED` fails closed with `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED` (or `403` if unauthorized/unconfirmed).
- **No Unauthenticated State Mutations**: Portfolio, paper trading, risk settings, kill switch, signal lock/cancel, execution preview/submit, alerts, and admin endpoints require valid database-backed authentication (`nexus_sessions` joined with `is_active = TRUE`).
- **Fail-Closed Persistence**: In production (`Edge` or `NODE_ENV=production`), state-changing endpoints return `503 PERSISTENCE_UNAVAILABLE` if PostgreSQL / Neon HTTP / Supabase REST is unreachable or misconfigured.

## 2. Authentication, RBAC & Bootstrap Protection

- **Password Storage**: Per-user cryptographic random salts with WebCrypto `PBKDF2-SHA256` (`120,000` iterations) and Node `scrypt`, verified using constant-time byte comparison (`timingSafeEqual`).
- **Single-Admin Atomic Bootstrap (`007_atomic_claim_admin_login_lock_and_checksums.sql`)**:
  - Claiming the first administrator (`POST /api/auth/claim-admin`) requires `ADMIN_CLAIM_PASSCODE` (`ADMIN_PASSCODE`) on all hosts including `localhost`.
  - `nexus_claim_admin_bootstrap(...)` acquires `pg_advisory_xact_lock`, checks `admin_bootstrap_lock`, verifies zero existing `ADMIN` accounts (`idx_nexus_users_single_active_admin`), inserts the admin row, and sets `admin_bootstrap_lock = { locked: true }` inside one atomic transaction.
  - Once claimed, repeated requests return uniform `409 Conflict` across both existing and non-existing emails to eliminate account enumeration.
- **Session Revocation**: `nexus_sessions` records allow immediate global invalidation upon logout (`POST /api/auth/logout`), password change, or admin user deactivation (`POST /api/security/users/:id/status`).

## 3. Transport, CORS, CSRF & Error Redaction

- **Production CORS & Cookie CSRF**:
  - Deployed non-local origins reject cross-origin `http://localhost` / `http://127.0.0.1` origins unless explicitly allowlisted via `ALLOWED_ORIGINS` or `CORS_ALLOW_LOCALHOST=true`.
  - Cookie-authenticated mutations require `X-Requested-With` and origin/host verification; HTTPS session cookies carry `HttpOnly; SameSite=None; Secure; Partitioned`.
- **Rate Limiting & Brute-Force Protection**:
  - `nexus_consume_rate_limit` and `nexus_record_login_failure` serialize sliding-window counters and exponential lockouts with PostgreSQL `FOR UPDATE` locks across both Neon HTTP and Supabase PostgREST.
- **Secret & Stack Scrubbing**:
  - `sanitizeDbError()` strips `postgres(ql)?://` connection strings, Bearer tokens, passwords, and API keys before surfacing safe database error strings.
  - Upstream origin proxy failures return generic `Origin backend unavailable` (`502`) without echoing raw upstream exceptions.

## 4. Database Schema & Migration Integrity

- `runMigrations()` and `verifySchemaIntegrity()` (`server/postgresAdapter.ts`) verify normalized SHA-256 checksums (`schema_migrations.checksum`) across `001`–`007` and fail startup if applied migrations drift or required tables/indexes/RPC functions are missing.
- All PostgreSQL queries use parameterized bindings (`$1`, `$2`, ...); CSV exports neutralize leading formula characters (`=`, `+`, `-`, `@`); external RSS headlines are length-bounded, control-char stripped, and tagged `untrustedMarketHeadlines` prior to Gemini prompts.
