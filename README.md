# NEXUS-CRYPTO-AI

Institutional multi-exchange cryptocurrency intelligence, quantitative analytics, 15-agent AI debate terminal, and fail-closed paper/testnet execution workspace built with React 19, TypeScript, Vite PWA, D3/Recharts/Three.js, Express, and Zero-VPS Cloudflare Workers.

## Architecture Overview

- **Zero-VPS Cloudflare Edge Runtime (`cloud/workers/`, `functions/api/[[path]].ts`, `wrangler.toml`)**: Executes every API domain natively on Cloudflare Edge against **Neon HTTP SQL** or **Supabase PostgREST** + optional **KV / Queues / Cron**:
  - `cloud/workers/apiGateway.ts` — Multi-exchange consensus (`Binance -> Bybit -> OKX -> KV`), klines failover, scanner, Top 50 heatmap, quant forecasts, news, Cron signal monitor, and Queue DLQ consumer (`ORIGIN_BACKEND_URL` strictly optional).
  - `cloud/workers/edgeAuth.ts` & `edgeDbClient.ts` — Dual `scrypt` + WebCrypto `PBKDF2-SHA256` auth, DB-backed immediate session revocation (`nexus_sessions`), anti-CSRF cookie guards, and distributed rate limits/lockouts (`nexus_rate_limits`).
  - `cloud/workers/edgeTrading.ts` — Atomic CAS (`_rev`) workspace mutations + `Idempotency-Key` protection for Portfolio, Paper Trading, Risk Settings, Kill Switch, Backtest history, Price Alerts, and fail-closed Execution (`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
  - `cloud/workers/edgeAgentsAndMicrostructure.ts` — 15 AI Agents + 7-Round Debate + SSE stream, Gemini REST (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `LOCAL_QUANT_FALLBACK`), `gemini-decision-1` Gate, L2 Orderbook Microstructure, CVD/Liquidation, and Market SSE Stream.
- **Database Single Source of Truth (`db/migrationsManifest.ts`, `db/migrations/001..006.sql`, `db/migrations/down/rollback_all.sql`)**: Unified schema, covering indexes, single-admin unique index, atomic rate-limit RPC, and rollback scripts shared across SQL deployments and `server/postgresAdapter.ts`.
- **Android-First PWA (`src/`, `vite.config.ts`)**: React 19 + Tailwind CSS v4 + Workbox (`67` precached assets, strict `NetworkOnly` on private/trading APIs).
- **Local / VPS Express Compatibility (`server.ts`, `server/`)**: Full Node.js Express runtime parity with per-user mutex locking (`withUserExecutionLock`) and TLS-verified PostgreSQL persistence.

## Quick Start

```bash
# Install dependencies
npm install

# Copy safe environment template and configure secrets locally
cp .env.example .env

# Run TypeScript check, full test suite, and PWA build
npm run lint
npm test
npm run build

# Run local development server on port 3000
npm run dev
```

## Security & Execution Safety

- `LIVE_TRADING_ENABLED` and `ENABLE_LIVE_EXCHANGE_EXECUTION` default to `false`; real-money exchange execution is intentionally unimplemented and fails closed (`LOCKED` / `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
- Never commit `.env` secrets or plain-text database URLs; see [`.env.example`](.env.example), [`docs/ENVIRONMENT_VARIABLES.md`](docs/ENVIRONMENT_VARIABLES.md), and [`docs/CLOUDFLARE_DEPLOYMENT.md`](docs/CLOUDFLARE_DEPLOYMENT.md).

## Operator & Audit Documentation

- **Operator Guides**:
  - [Environment Variables](docs/ENVIRONMENT_VARIABLES.md)
  - [Cloudflare Zero-VPS Deployment](docs/CLOUDFLARE_DEPLOYMENT.md)
  - [Database Setup & Migrations](docs/DATABASE_SETUP.md)
  - [Production Operations Runbook](docs/PRODUCTION_RUNBOOK.md)
  - [Rollback Guide](docs/ROLLBACK_GUIDE.md)
- **Audit & Architecture Reports**:
  - [Master System Audit](docs/MASTER_SYSTEM_AUDIT.md)
  - [Root Cause Analysis](docs/ROOT_CAUSE_ANALYSIS.md)
  - [Zero-VPS Final Architecture](docs/ZERO_VPS_FINAL_ARCHITECTURE.md)
  - [Database Migration Parity](docs/DATABASE_MIGRATION_PARITY.md)
  - [Security Final Audit](docs/SECURITY_FINAL_AUDIT.md)
  - [Market Data Validation](docs/MARKET_DATA_VALIDATION.md)
  - [Quant Engine Validation](docs/QUANT_ENGINE_VALIDATION.md)
  - [AI Agents Validation](docs/AI_AGENTS_VALIDATION.md)
  - [Risk Management Audit](docs/RISK_MANAGEMENT_AUDIT.md)
  - [PWA & Android Final Audit](docs/PWA_ANDROID_FINAL_AUDIT.md)
  - [Test Evidence](docs/TEST_EVIDENCE.md)
  - [Remaining Limitations](docs/REMAINING_LIMITATIONS.md)
  - [Production Readiness](docs/PRODUCTION_READINESS.md)
