# NEXUS-CRYPTO-AI — Zero-VPS Edge & Database Deployment Report

**Document Status:** Locally verified via test suite (`183/183`) & build (`compile_applet`); Remote Cloudflare/Neon/Supabase deployment **`NOT VERIFIED / BLOCKED`** (credentials unavailable in sandbox)

---

## 1. Zero-VPS Architecture Overview

NEXUS-CRYPTO-AI is architected to operate without a dedicated stateful VPS by splitting static frontend delivery, serverless API execution, hot caching, scheduled jobs, and durable ACID persistence across serverless primitives:

1. **Frontend & Pages Function Proxy:**
   - Static SPA bundle built via `vite build` for Cloudflare Pages (`dist/`).
   - Cloudflare Pages catch-all proxy `functions/api/[[path]].ts` forwards API calls seamlessly to the Worker service binding or same-origin gateway.
2. **Cloudflare Workers Edge Gateway & Modules (`cloud/workers/`):**
   - `apiGateway.ts`: Unified Hono/fetch edge router handling CORS allowlist, security headers, rate limiting, SSE market streams, `/api/health`, auth routes, trading routes, and multi-agent endpoints.
   - `edgeAuth.ts`: PBKDF2-SHA256 password verification, HMAC-SHA256 stateless/session-checked JWT verification, CSRF origin checks, fail-closed admin MFA/lockout handling.
   - `edgeDbClient.ts`: Stateless HTTP SQL / REST persistence adapter supporting **Neon Serverless HTTP** (`NEON_DATABASE_URL` / SQL-over-HTTP) and **Supabase PostgREST** RPC calls with zero persistent TCP socket dependency.
   - `edgeTrading.ts`: Edge paper-trading ledger, optimistic revision CAS (`_rev`), pre-trade risk guards (`evaluateEdgeExecutionPreview`), and fail-closed live gate (`HTTP 501`).
   - `edgeAgentsAndMicrostructure.ts`: Edge AI orchestrator wired to `geminiRegistry.ts`, 7-round adversarial debate engine (`debateEngine.ts`), and microstructure feeds.
3. **Bindings & Asynchronous Primitives (`wrangler.toml` & `cloud/wrangler.toml.example`):**
   - **KV Namespace:** Hot/stale market cache and short-lived rate-limit fallback counters.
   - **Cron Triggers (`*/5 * * * *`):** Periodic market snapshot refresh and stale-position trigger sweeps.
   - **Queues & DLQ:** Asynchronous audit/event ingestion with dead-letter recovery.

---

## 2. Database Schema & Migration Integrity (`db/`)

- **Migrations:** `db/migrations/001_initial_core.sql` through `007_atomic_claim_admin_login_lock_and_checksums.sql`, mirrored in `db/schema.sql`, `db/migrationsManifest.ts`, and `db/migrations/down/rollback_all.sql`.
- **Key Consistency & Concurrency Guarantees:**
  - `002_session_metadata.sql`: Session revocation metadata, user-agent/IP hashes, expiration indexes.
  - `003_risk_settings_and_rate_limits.sql`: Per-user risk caps (`nexus_risk_settings`) and shared SQL rate-limiter buckets.
  - `004_covering_indexes.sql`: Covering indexes for open positions, trade history, and active sessions.
  - `007_atomic_claim_admin_login_lock_and_checksums.sql`: Atomic conditional updates for admin login lockout windows, migration checksum verification, and atomic paper-account balance/order claims.
- **CI Migration Gate (`.github/workflows/ci.yml`):**
  - Verifies schema hash parity, SQL syntax/order across migrations `001..007`, and clean rollback script alignment.

---

## 3. Local Verification vs. Unverified Remote Operations

| Component / Check | Local Evidence | Remote Live Status |
|---|---|---|
| Edge Worker routes, auth, risk & concurrency tests | **PASS** (`cloud/workers/edgeZeroVps.test.ts`, part of `183/183`) | `NOT VERIFIED` |
| Node ↔ Edge DB client contract & CAS logic | **PASS** (`server/postgresAdapter.ts` vs `edgeDbClient.ts`) | `NOT VERIFIED` |
| Production SPA + Server Vite build | **PASS** (`compile_applet` & `lint_applet`) | `NOT VERIFIED` |
| Live `wrangler deploy` to Cloudflare Edge | N/A in local sandbox | **`BLOCKED / NOT VERIFIED`** (requires Cloudflare API token & account binding) |
| Live Neon HTTP / Supabase PostgREST DB connection | Mocked/unit-tested in CI & local tests | **`BLOCKED / NOT VERIFIED`** (requires live `DATABASE_URL` / `NEON_DATABASE_URL` / `SUPABASE_URL` secrets) |
