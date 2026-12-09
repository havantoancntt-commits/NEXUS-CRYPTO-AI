# Deployment Guide (Zero-VPS Serverless + Managed PostgreSQL)

## 1. Prerequisites

- Managed PostgreSQL database: **Neon** or **Supabase** (connection string in `DATABASE_URL`).
- Static/Edge Host: **Cloudflare Pages + Workers** (see `cloud/wrangler.toml.example`) or any Node 22+ container/serverless runtime running `npm run build && npm start`.
- Copy `.env.example` to `.env` (never commit secrets).

## 2. Database Setup & Migrations

SQL migration files live in `/db/migrations/` and runtime idempotent migrations also run automatically when `DATABASE_URL` is configured:

1. `/db/migrations/001_initial_core.sql` — users, sessions, user workspaces, signals, debates, audit logs, global state.
2. `/db/migrations/002_risk_settings_and_daily_pnl.sql` — `nexus_user_risk_settings` (per-user UTC risk caps) & `nexus_rate_limits`.

## 3. Environment Variables (Required in Production)

| Variable | Required in Prod | Description |
|---|---|---|
| `NODE_ENV` | Yes (`production`) | Enables fail-closed `SESSION_SECRET` verification on boot. |
| `SESSION_SECRET` | **Mandatory (`>= 32 chars`)** | HMAC-SHA256 signing key. Server refuses boot in production if missing or `< 16` chars. |
| `DATABASE_URL` | Recommended | Managed PostgreSQL URL (`sslmode=require` enabled automatically outside localhost). |
| `DATABASE_POOL_MAX` | Optional (default `10`) | Bounded pool size for serverless/managed PG. |
| `GEMINI_API_KEY` | Optional | Enables AI narrative/macro grounding; quantitative baseline runs deterministically without it. |
| `ENABLE_LIVE_EXCHANGE_EXECUTION` | Keep `false` | Fail-closed safeguard; never enable without audited server keys. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | Bootstraps/syncs initial ADMIN account strictly server-side. |

## 4. Cloudflare Pages + Workers Deployment

1. Build static + PWA bundle:
   ```bash
   npm run build
   ```
2. Configure `/cloud/wrangler.toml.example` -> `wrangler.toml`:
   - Bind `NEXUS_CACHE` KV namespace for Edge market caching.
   - Set Edge secrets (`SESSION_SECRET`, `NEON_HTTP_SQL_ENDPOINT` or `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, optional `ORIGIN_BACKEND_URL`).
3. `/functions/api/[[path]].ts` routes all `/api/*` requests directly through `handleEdgeApiRequest` on Cloudflare Pages.

## 5. Health Probes & Monitoring

- `GET /api/health/live` — Process liveness check (`200`).
- `GET /api/health/ready` — Readiness probe returning `503` if `MAINTENANCE_MODE=true` or configured PostgreSQL is disconnected (`DEGRADED` / `OFFLINE`).
- `GET /api/health` — Full diagnostic payload (`HEALTHY`, `DEGRADED`, `OFFLINE`, `RECOVERING`, `MAINTENANCE`), DB latency/flush metrics, AI circuit breaker state, and upstream feed telemetry.
