# Deployment Guide (Cloud-First Serverless + Managed PostgreSQL)

## 1. Prerequisites

- Managed PostgreSQL database: **Neon** or **Supabase** (connection string in `DATABASE_URL`, TLS verification enabled by default outside `localhost`).
- Static/Edge Host: **Cloudflare Pages + Workers** (see `cloud/wrangler.toml.example` and `/functions/api/[[path]].ts`), optionally paired with a managed container runtime (`npm run build && npm start`) for stateful Node.js endpoints (`ORIGIN_BACKEND_URL`).
- Copy `.env.example` to `.env` before deployment and never commit real credentials.

## 2. Database Setup & Migrations

SQL migration files live in `/db/migrations/` and idempotent migrations also apply automatically on Node startup when `DATABASE_URL` is configured:

1. `/db/migrations/001_initial_core.sql` — users, sessions, user workspaces, signals, debates, audit logs, global state.
2. `/db/migrations/002_risk_settings_and_daily_pnl.sql` — `nexus_user_risk_settings` (per-user UTC risk caps) & `nexus_rate_limits`.
3. `/db/migrations/003_session_metadata_and_indexes.sql` — session activity tracking and query indexes.

## 3. Environment Variables (Required in Production)

| Variable | Required in Prod | Description |
|---|---|---|
| `NODE_ENV` | Yes (`production`) | Enables fail-closed `SESSION_SECRET` & durable DB persistence checks. |
| `SESSION_SECRET` | **Mandatory (`>= 32 chars`)** | HMAC-SHA256 signing key. Server refuses boot in production if missing or `< 16` chars. |
| `DATABASE_URL` | Yes for durable state | Managed PostgreSQL URL (`sslmode=require` + `rejectUnauthorized: true` outside localhost). |
| `DATABASE_SSL_CA` / `DATABASE_SSL_CA_FILE` | Optional | Inline PEM or path to custom Root CA certificate for strict TLS pinning. |
| `DATABASE_POOL_MAX` | Optional (default `10`) | Bounded pool size for serverless/managed PG. |
| `ALLOW_EPHEMERAL_PRODUCTION_STORAGE` | Keep `false` | Leave `false` in production so writes fail closed (`503`) if PG disconnects. |
| `LIVE_TRADING_ENABLED` | Keep `false` | Fail-closed safeguard; signed live exchange routing is not implemented. |
| `ENABLE_LIVE_EXCHANGE_EXECUTION` | Keep `false` | Legacy fail-closed alias (must stay `false`). |
| `GEMINI_API_KEY` | Optional | Enables AI narrative/macro grounding; quantitative pipeline runs deterministically without it. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | Bootstraps/syncs initial `ADMIN` account strictly server-side. |

## 4. Cloudflare Pages + Workers Deployment

1. Build static + PWA bundle:
   ```bash
   npm run build
   ```
2. Configure `/cloud/wrangler.toml.example` -> `wrangler.toml`:
   - Bind `NEXUS_CACHE_KV` namespace for Edge market caching.
   - Set Edge secrets (`SESSION_SECRET`, `NEON_HTTP_SQL_ENDPOINT` or `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, optional `ORIGIN_BACKEND_URL`).
   - Keep `LIVE_TRADING_ENABLED = "false"`.
3. `/functions/api/[[path]].ts` routes `/api/*` directly through `handleEdgeRequest` on Cloudflare Pages:
   - Handles `/api/health*`, `/api/market/overview`, `/api/market/coins`, `/api/storage/status`, `/api/execution/status`, and `/api/auth/verify` natively at the Edge.
   - Proxies remaining routes to `ORIGIN_BACKEND_URL` when configured, or returns structured `503 ORIGIN_BACKEND_REQUIRED` on stateful routes without an origin.

## 5. Health Probes, Backup & Rollback

- `GET /api/health/live` — Process liveness check (`200`).
- `GET /api/health/ready` — Readiness probe returning `503` if `MAINTENANCE_MODE=true` or configured PostgreSQL is disconnected (`DEGRADED` / `OFFLINE`).
- `GET /api/health` — Full diagnostic payload (`HEALTHY`, `DEGRADED`, `OFFLINE`, `RECOVERING`, `MAINTENANCE`), DB latency/flush metrics, AI circuit breaker state, and upstream feed telemetry.
- **Backup & Restore**: Take daily automated snapshots in Neon/Supabase before schema migrations; schema migrations in `/db/migrations/` are additive (`IF NOT EXISTS`).
- **Rollback**: Re-deploy previous immutable Cloudflare Pages / container build artifact and toggle `NEXUS_MAINTENANCE_MODE=true` + admin Kill Switch (`POST /api/security/kill-switch`) during emergency incident mitigation.
