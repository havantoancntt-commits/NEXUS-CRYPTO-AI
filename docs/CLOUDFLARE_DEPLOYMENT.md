# Cloudflare Zero-VPS Deployment Guide

**NEXUS-CRYPTO-AI** deploys directly to **Cloudflare Workers + Static Assets** (with optional KV, Queues, and Cron Triggers) requiring zero dedicated VPS or Node origin server.

## 1. Prerequisites

- Cloudflare account with Workers (and optional KV + Queues) enabled.
- Managed serverless PostgreSQL database provisioned with [`db/migrations/001`–`007`](DATABASE_SETUP.md):
  - **Option A (Recommended)**: Neon PostgreSQL (`NEON_HTTP_SQL_ENDPOINT` + `DATABASE_URL`).
  - **Option B**: Supabase PostgreSQL (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
- Node.js `22+`, `npm` / `bun`, and Wrangler CLI (`npx wrangler`).

## 2. Configure Cloudflare Bindings

1. Review `/wrangler.toml` (`main = "cloud/workers/apiGateway.ts"`, `[assets] directory = "./dist"`).
2. Provision KV and Queue resources if enabling edge hot caching and async event queuing:

```bash
npx wrangler kv namespace create NEXUS_CACHE_KV
npx wrangler queues create nexus-events-queue
```

3. Uncomment the `[[kv_namespaces]]`, `[[queues.producers]]`, and `[[queues.consumers]]` sections in `wrangler.toml` and insert the generated IDs.
4. Set `[vars]` `APP_URL` to your custom domain or `https://<worker>.workers.dev`, keeping `LIVE_TRADING_ENABLED = "false"` and `ENABLE_LIVE_EXCHANGE_EXECUTION = "false"`. In production, cross-origin `localhost` / `127.0.0.1` origins are rejected by default; set `ALLOWED_ORIGINS` (or `CORS_ALLOW_LOCALHOST=true` temporarily for local UI testing against staging) only if needed.

## 3. Set Encrypted Cloudflare Secrets

Never place credentials in `wrangler.toml` or `.env` committed to Git:

```bash
npx wrangler secret put SESSION_SECRET          # >= 32 cryptographically random bytes
npx wrangler secret put ADMIN_CLAIM_PASSCODE    # Single-use bootstrap passcode (required)
npx wrangler secret put GEMINI_API_KEY          # Optional Gemini AI key

# Option A — Neon HTTP SQL:
npx wrangler secret put NEON_HTTP_SQL_ENDPOINT
npx wrangler secret put DATABASE_URL

# Option B — Supabase PostgREST:
# npx wrangler secret put SUPABASE_URL
# npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

## 4. Build Verification & Deploy

Run the full verification pipeline locally before deploying:

```bash
npm run lint
npm test
npm run build
npx wrangler deploy
```

## 5. Post-Deployment Verification Checklist

> Note: Cloud deployment requires live Cloudflare & Postgres credentials and has not been run from inside the offline build sandbox. Execute these checks against your live Worker URL:

```bash
# 1. Confirm DB connectivity, SESSION_SECRET validity, and bindings (no secrets exposed)
curl -fsS https://<your-domain>/api/health/ready

# 2. Verify live real-money execution stays fail-closed (HTTP 501)
curl -i -X POST https://<your-domain>/api/execution/live

# 3. Verify native Edge macro telemetry (Yahoo Finance + US Treasury)
curl -fsS https://<your-domain>/api/market/macro

# 4. Provision the single administrator account (one-time bootstrap lock)
# Open the Security / Account modal in the UI or call POST /api/auth/claim-admin with ADMIN_CLAIM_PASSCODE.
```
