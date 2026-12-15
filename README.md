# NEXUS-CRYPTO-AI

Institutional multi-exchange cryptocurrency intelligence, quantitative analytics, 15-agent AI debate terminal, and fail-closed paper/testnet execution workspace built with React 19, TypeScript, Vite PWA, D3/Recharts/Three.js, Express, and Zero-VPS Cloudflare Workers.

## Architecture Overview

- **Zero-VPS Cloudflare Edge Runtime (`cloud/workers/`, `functions/api/[[path]].ts`, `wrangler.toml`)**: Executes every API domain natively on Cloudflare Edge against **Neon HTTP SQL** or **Supabase PostgREST** + optional **KV / Queues / Cron**:
  - `cloud/workers/apiGateway.ts` — Multi-exchange consensus (`Binance -> Bybit -> OKX -> KV`), klines failover, scanner, Top 50 heatmap, quant forecasts, news, Cron signal monitor, and Queue DLQ consumer (`ORIGIN_BACKEND_URL` strictly optional).
  - `cloud/workers/edgeAuth.ts` & `edgeDbClient.ts` — Dual `scrypt` + WebCrypto `PBKDF2-SHA256` auth, DB-backed immediate session revocation (`nexus_sessions`), anti-CSRF cookie guards, and distributed rate limits/lockouts (`nexus_rate_limits`).
  - `cloud/workers/edgeTrading.ts` — Atomic CAS (`_rev`) workspace mutations + `Idempotency-Key` protection for Portfolio, Paper Trading, Risk Settings, Kill Switch, Backtest history, Price Alerts, and fail-closed Execution (`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
  - `cloud/workers/edgeAgentsAndMicrostructure.ts` — 15 AI Agents + 7-Round Debate + SSE stream, Gemini REST (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `LOCAL_QUANT_FALLBACK`), `gemini-decision-1` Gate, L2 Orderbook Microstructure, CVD/Liquidation, and Market SSE Stream.
- **Database Single Source of Truth (`db/migrationsManifest.ts`, `db/migrations/001..007.sql`, `db/migrations/down/rollback_all.sql`)**: Unified schema, covering indexes, single-admin unique index, SHA-256 migration checksum verification (`schema_migrations.checksum`), atomic PL/pgSQL RPCs (`nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`), and rollback scripts shared across SQL deployments, `server/postgresAdapter.ts`, Neon HTTP, and Supabase PostgREST.
- **Macro & ETF Integrity (`src/engine/macroIntelligence.ts`, `server/macroService.ts`, `cloud/workers/apiGateway.ts`)**: Normalizes `^TNX` 10× index-tenths quotes into exact `%` yields (`change1dBps` delta, anomaly rejection, `regularMarketTime` staleness), and strictly separates secondary ETF price/share/dollar volume from primary Creation/Redemption & Net Inflow metrics (`UNAVAILABLE` unless an issuer flow feed is connected).
- **Android-First PWA (`src/`, `vite.config.ts`)**: React 19 + Tailwind CSS v4 + Workbox (strict `NetworkOnly` on private/trading/auth APIs).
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
  - [API Documentation](docs/API_DOCUMENTATION.md)
  - [Security Documentation](docs/SECURITY_DOCUMENTATION.md)
  - [Environment Variables](docs/ENVIRONMENT_VARIABLES.md)
  - [Cloudflare Zero-VPS Deployment](docs/CLOUDFLARE_DEPLOYMENT.md)
  - [Database Setup & Migrations](docs/DATABASE_SETUP.md)
  - [Production Operations Runbook](docs/PRODUCTION_RUNBOOK.md)
  - [Rollback Guide](docs/ROLLBACK_GUIDE.md)
- **Audit, Architecture & Validation Reports (15 Core Deliverables)**:
  - [System Inventory](docs/SYSTEM_INVENTORY.md)
  - [Full System Audit](docs/FULL_SYSTEM_AUDIT.md)
  - [Root Cause Analysis](docs/ROOT_CAUSE_ANALYSIS.md)
  - [Security Repair Report](docs/SECURITY_REPAIR_REPORT.md)
  - [Market Data Integrity Report](docs/MARKET_DATA_INTEGRITY_REPORT.md)
  - [Quant Validation Report](docs/QUANT_VALIDATION_REPORT.md)
  - [AI Agents Validation](docs/AI_AGENTS_VALIDATION.md)
  - [Trading Execution Report](docs/TRADING_EXECUTION_REPORT.md)
  - [Zero-VPS Deployment Report](docs/ZERO_VPS_DEPLOYMENT_REPORT.md)
  - [PWA & Android Report](docs/PWA_ANDROID_REPORT.md)
  - [Test Evidence](docs/TEST_EVIDENCE.md)
  - [Production Readiness](docs/PRODUCTION_READINESS.md)
  - [Remaining Limitations](docs/REMAINING_LIMITATIONS.md)
  - [Production Operations Runbook](docs/PRODUCTION_RUNBOOK.md)
  - [Changelog](docs/CHANGELOG.md)
