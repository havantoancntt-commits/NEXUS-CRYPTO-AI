# Environment Variables Reference

This document defines all runtime environment variables and encrypted secrets required across **NEXUS-CRYPTO-AI** (Cloudflare Workers Zero-VPS Edge, Cloudflare Pages Functions, and Node.js Express compatibility runtime). Never commit `.env` or real credential values into Git or `wrangler.toml` `[vars]`.

## 1. Mandatory Production Secrets (Fail-Closed)

| Variable | Runtime Scope | Requirement | Purpose & Failure Behavior |
|---|---|---|---|
| `SESSION_SECRET` | Edge & Node | **Mandatory (`>= 32` chars)** | HMAC-SHA256 signing key for session cookies (`nexus_sid`) and Bearer tokens. Edge auth and `/api/health/ready` fail closed (`503`) if `< 16` chars when DB is configured. |
| `ADMIN_CLAIM_PASSCODE` | Edge & Node | **Mandatory (non-empty)** | Single-use bootstrap secret required for `POST /api/auth/claim-admin`. Fails closed (`403 ADMIN_PASSCODE_REQUIRED`) on all hosts—including `localhost`—if missing or blank. |
| `NEON_HTTP_SQL_ENDPOINT` | Edge | Neon mode | HTTPS SQL endpoint (`https://<project>.neon.tech/sql`). |
| `DATABASE_URL` | Edge & Node | Neon / Postgres | Managed PostgreSQL connection URL (`sslmode=require`). |
| `SUPABASE_URL` | Edge | Supabase mode | Supabase project base URL (`https://<ref>.supabase.co`) used when Neon HTTP vars are unset. |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge | Supabase mode | Server-only service role key (`Bearer`) for PostgREST & atomic RPC rate limiting (`nexus_consume_rate_limit`). Never expose to client bundles (`VITE_*`). |

## 2. AI & Intelligence Secrets (Server-Side Only)

| Variable | Default | Requirement | Notes |
|---|---|---|---|
| `GEMINI_API_KEY` | Empty | Optional | Used server-side via `@google/genai` (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-decision-1` on `v1beta`). If unset, the 15-Agent engine operates transparently in deterministic `LOCAL_QUANT_FALLBACK` mode without synthetic AI claims. |
| `GEMINI_REQUEST_TIMEOUT_MS` | `28000` | Node optional | Timeout budget per Gemini synthesis request on Node origin. |

## 3. Operational & Safety Controls (Fail-Closed Defaults)

| Variable | Default | Production Value | Description |
|---|---|---|---|
| `APP_URL` | Hosting URL | `https://<domain>` | Origin allowlist host for CORS and anti-CSRF verification (`Origin` / `Referer`). |
| `LIVE_TRADING_ENABLED` | `false` | **`false`** | Locked fail-closed default. Signed exchange order placement is intentionally unimplemented (`501 LIVE_EXECUTION_NOT_IMPLEMENTED`). |
| `ENABLE_LIVE_EXCHANGE_EXECUTION` | `false` | **`false`** | Secondary fail-closed safety flag; must remain `false`. |
| `NEXUS_MAINTENANCE_MODE` | `false` | `false` | Set `"true"` to pause all API routes (`503 MAINTENANCE`) except `/api/health/live`. |
| `ALLOW_EPHEMERAL_PRODUCTION_STORAGE` | `false` | **`false`** | Node origin guard; keeps mutations fail-closed when Postgres is disconnected. |
| `ORIGIN_BACKEND_URL` | Empty | Optional | **Strictly optional**. Zero-VPS Edge handles Market Consensus, Macro (Yahoo/Treasury), L2 Microstructure, Auth, Paper Trading, Risk, Backtests, Cron, and 15-Agent SSE natively. |

## 4. Cloudflare Bindings (`wrangler.toml`)

| Binding | Type | Optional / Recommended | Usage |
|---|---|---|---|
| `ASSETS` | Static Assets | Mandatory | Serves Vite SPA + PWA (`./dist`, SPA fallback). |
| `NEXUS_CACHE_KV` | KV Namespace | Recommended | Hot multi-exchange ticker, heatmap, macro (`120s`), and stale fallback cache. |
| `NEXUS_EVENTS_QUEUE` | Cloudflare Queue | Optional | Async signal alert fan-out & bounded Dead-Letter Queue (`edge_dead_letter_queue`). |
