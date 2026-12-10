# Environment Configuration Reference

Copy `.env.example` to `.env` for local development or provision variables via Cloudflare Secrets / platform Secret Manager in production. Never commit `.env` or secret tokens.

## 1. Core Application & AI Variables

| Variable | Scope | Default / Requirement | Description |
|---|---|---|---|
| `NODE_ENV` | Origin (`server.ts`) | `development` / `production` | Enables fail-closed `SESSION_SECRET` and durable PostgreSQL mutation checks when set to `production`. |
| `PORT` | Origin (`server.ts`) | `3000` | HTTP server port (container requires `3000`). |
| `APP_URL` | Origin & Edge | Hosting URL | Origin allowlist host for CORS, CSRF validation, and OAuth/self links. |
| `GEMINI_API_KEY` | Origin only (Secret) | Optional | Server-side key for `@google/genai` multi-agent synthesis & macro grounding. Never prefixed with `VITE_`. |
| `GEMINI_REQUEST_TIMEOUT_MS` | Origin | `28000` | Upper bound timeout (ms) per Gemini API call. |

## 2. Security, Authentication & Operations

| Variable | Scope | Default / Requirement | Description |
|---|---|---|---|
| `SESSION_SECRET` | Origin & Edge (Secret) | **Mandatory (`>= 32` chars)** in prod | HMAC-SHA256 signing secret shared across `server/securityCore.ts` and `cloud/workers/apiGateway.ts`. Production boot refuses startup if missing or `< 16` chars. |
| `ADMIN_EMAIL` | Origin (Secret) | Optional | Provisions or syncs initial `ADMIN` account server-side on startup. |
| `ADMIN_PASSWORD` | Origin (Secret) | Optional | Password for env-synced `ADMIN` account (hashed via `scrypt`). |
| `ADMIN_PASSCODE` | Origin (Secret) | Optional | Legacy secondary admin gate if configured. |
| `NEXUS_MAINTENANCE_MODE` | Origin & Edge | `false` | When `true`, pauses readiness and blocks non-health Edge endpoints (`503 MAINTENANCE`). |

## 3. PostgreSQL & Serverless Edge Persistence

| Variable | Scope | Default / Requirement | Description |
|---|---|---|---|
| `DATABASE_URL` | Origin & Edge (Secret) | Required for durable DB | Managed PostgreSQL URL (`sslmode=require` recommended). |
| `DATABASE_SSL` | Origin | Auto from URL / optional | Accepts `true`, `require`, `verify-ca`, `verify-full`, `no-verify`. Remote SSL defaults to `rejectUnauthorized: true`. |
| `DATABASE_SSL_CA` / `DATABASE_SSL_CA_FILE` | Origin | Optional | Inline PEM or path to Root CA bundle for strict TLS pinning. |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Origin | `true` | Must remain unset/`true` in production; setting `false` emits TLS downgrade warning. |
| `DATABASE_POOL_MAX` | Origin | `10` | Maximum concurrent PostgreSQL connections per container instance. |
| `ALLOW_EPHEMERAL_PRODUCTION_STORAGE` | Origin | `false` | Must stay `false` in production so disconnected DB mutations fail closed (`503`). |
| `NEON_HTTP_SQL_ENDPOINT` | Edge (`apiGateway.ts`) | Required for Neon Edge reads | Neon HTTP SQL endpoint URL (e.g., `https://<host>/sql`). |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Edge (`apiGateway.ts`) | Alternative to Neon HTTP | Supabase project URL and service-role secret for Edge PostgREST hydration. |
| `ORIGIN_BACKEND_URL` | Edge (`apiGateway.ts`) | Optional | Managed origin URL for stateful Class D mutations, SSE streams, L2 depth, and Gemini debates. |

## 4. Execution Governance (Fail-Closed Defaults)

| Variable | Scope | Default / Requirement | Description |
|---|---|---|---|
| `LIVE_TRADING_ENABLED` | Origin & Edge | **`false`** | Must remain `false`; signed live exchange connectors are not implemented. |
| `ENABLE_LIVE_EXCHANGE_EXECUTION` | Origin & Edge | **`false`** | Legacy fail-closed alias; must remain `false`. |
| `EXCHANGE_API_KEY` / `EXCHANGE_API_SECRET` | Origin (Secret) | Empty | Optional preflight detection only; does not enable live execution while connector is unimplemented. |
