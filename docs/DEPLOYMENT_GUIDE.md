# Deployment Guide — Zero-VPS Serverless + Optional Origin Hybrid

## 1. Deployment Modes

NEXUS-CRYPTO-AI supports two zero-application-VPS topologies:
1. **Pure Serverless Zero-VPS (Cloudflare Pages + Workers + Neon/Supabase)**:
   - Serves static PWA (`dist/`), Class A Edge market/quant/forecast APIs, Class B Edge DB read APIs (`GET /api/bootstrap`, `/api/signals`, `/api/debates`, `/api/alerts`, `/api/auth/status`, `/api/health*`), Class C Cron/Queue background refreshes, and Class E fail-closed live trading endpoints (`501`).
2. **Hybrid Serverless (Cloudflare Pages + Workers + Managed Origin Container e.g. Cloud Run / Fly.io)**:
   - Adds `ORIGIN_BACKEND_URL` on Cloudflare Edge so authenticated mutations (`POST/PATCH/DELETE`), SSE streaming (`/api/stream/market`), L2 microstructure, and Gemini 15-agent orchestration proxy cleanly through the Edge.

## 2. Database Provisioning & Migrations (Neon or Supabase)

1. Provision a PostgreSQL database (Neon serverless recommended for HTTP SQL edge access, or Supabase).
2. Apply SQL migrations in order (or let Node `server.ts` apply `RUNTIME_MIGRATIONS` automatically on boot):
   - `/db/migrations/001_initial_core.sql`
   - `/db/migrations/002_risk_settings_and_daily_pnl.sql`
   - `/db/migrations/003_session_metadata_and_indexes.sql`
3. Verify `schema_migrations` records applied versions and ensure TLS (`sslmode=require`) is enabled.

## 3. Cloudflare Pages & Workers Deployment

1. Install and verify locally:
   ```bash
   bun install --frozen-lockfile
   bun audit --audit-level=moderate
   npm run lint
   npm test
   npm run build
   ```
2. Copy `/cloud/wrangler.toml.example` to `wrangler.toml`:
   - Provision a Cloudflare KV namespace and bind it as `NEXUS_CACHE_KV`.
   - Optionally provision Cloudflare Queue `nexus-events-queue` for async Class C persistence.
   - Keep `LIVE_TRADING_ENABLED = "false"` and `ENABLE_LIVE_EXCHANGE_EXECUTION = "false"`.
3. Provision secrets via Wrangler (never commit plain-text credentials):
   ```bash
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put NEON_HTTP_SQL_ENDPOINT
   npx wrangler secret put DATABASE_URL
   # Optional if using Supabase REST instead of Neon HTTP:
   # npx wrangler secret put SUPABASE_URL
   # npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   # Optional if deploying stateful Node origin container:
   # npx wrangler secret put ORIGIN_BACKEND_URL
   ```
4. Deploy static assets (`dist/`) + Pages Functions (`/functions/api/[[path]].ts`) or Worker (`cloud/workers/apiGateway.ts`).

## 4. Optional Managed Container Origin (`server.ts`)

If deploying the stateful origin for multi-user mutations, paper trading, SSE, and 15-Agent LLM debate:
- Build with `npm run build` and launch with `NODE_ENV=production npm start` (`tsx server.ts`).
- Ensure `SESSION_SECRET` (`>= 32` chars) is **identical** on both Cloudflare Edge secrets and the origin container so Edge HMAC cookie/bearer verification validates origin-issued sessions seamlessly.

## 5. Health Checks, Backup & Rollback

- **Liveness**: `GET /api/health/live` -> `200 { live: true }`.
- **Readiness**: `GET /api/health/ready` -> `200` when DB healthy; `503` if configured DB is unreachable or maintenance mode active.
- **Emergency Mitigation**: Set `NEXUS_MAINTENANCE_MODE=true` or engage Admin Kill Switch (`POST /api/risk/kill-switch`), and roll back via immutable Cloudflare Pages deployment history.
