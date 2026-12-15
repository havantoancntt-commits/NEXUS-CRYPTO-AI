# NEXUS-CRYPTO-AI

Institutional multi-exchange cryptocurrency intelligence, quantitative analytics, 15-agent AI debate terminal, and fail-closed paper/testnet execution workspace built with React 19, TypeScript, Vite PWA, D3/Recharts/Three.js, Express, and Zero-VPS Cloudflare Workers.

## Architecture Overview

- **Zero-VPS Cloudflare Edge Runtime (`cloud/workers/`, `functions/api/[[path]].ts`, `wrangler.toml`)**: Executes API domains natively on Cloudflare Edge (`[env.staging]` and `[env.production]`) against **Neon HTTP SQL** or **Supabase PostgREST** + **KV / Queues / Cron**:
  - `cloud/workers/apiGateway.ts` — Multi-exchange consensus (`Binance -> Bybit -> OKX -> KV`), hot overview KV caching (`NEXUS_CACHE_KV`, `15s` TTL), klines failover, scanner, Top 50 heatmap, quant forecasts, news, Cron signal monitor, Queue DLQ consumer, and `/api/health` readiness diagnostics (`ORIGIN_BACKEND_URL` strictly optional).
  - `cloud/workers/edgeAuth.ts` & `edgeDbClient.ts` — Dual `scrypt` + WebCrypto `PBKDF2-SHA256` auth, DB-backed immediate session revocation (`nexus_sessions`), anti-CSRF cookie guards, and atomic rate limits/lockouts (`nexus_rate_limits`).
  - `cloud/workers/edgeTrading.ts` — Atomic CAS (`_rev`) workspace mutations + `Idempotency-Key` protection for Portfolio, Paper Trading, Testnet Exchange execution lifecycle (`BINANCE`, `BYBIT`, `OKX`), Risk Settings, Kill Switch, Backtest history, Price Alerts, and fail-closed Live Execution Lock (`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
  - `cloud/workers/edgeAgentsAndMicrostructure.ts` — 15 AI Agents + 7-Round Debate + SSE stream, Gemini REST (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `LOCAL_QUANT_FALLBACK`), `gemini-decision-1` Gate, L2 Orderbook Microstructure, CVD/Liquidation, and Market SSE Stream.
- **Database Single Source of Truth (`db/migrationsManifest.ts`, `db/migrations/001..007.sql`, `db/migrations/down/001..007.down.sql`, `db/migrations/down/rollback_all.sql`)**: Unified schema, covering indexes, single-admin unique index, SHA-256 migration checksum verification (`schema_migrations.checksum`), atomic PL/pgSQL RPCs (`nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`), and complete down-migrations shared across SQL deployments, `server/postgresAdapter.ts`, Neon HTTP, and Supabase PostgREST.
- **Signed Testnet Connectors & Execution Safety (`server/exchangeTestnetConnector.ts`, `server/exchangeExecutionService.ts`, `cloud/workers/edgeTrading.ts`)**: Server-side HMAC-signed adapters for Binance Futures Testnet, Bybit V5 Testnet, and OKX Demo Trading with `stepSize`/`tickSize` quantization, `STRICT_EXCHANGE_POLL_REQUIRED` reconciliation, and honest `IMPLEMENTED_NOT_LIVE_VERIFIED` (`HTTP 424`) status when credentials are absent.
- **Macro & ETF Integrity (`src/engine/macroIntelligence.ts`, `server/macroService.ts`, `cloud/workers/apiGateway.ts`)**: Normalizes `^TNX` 10× index-tenths quotes into exact `%` yields (`change1dBps` delta, anomaly rejection, `regularMarketTime` staleness), and strictly separates secondary ETF price/share/dollar volume from primary Creation/Redemption & Net Inflow metrics (`UNAVAILABLE` unless an issuer flow feed is connected).
- **Android-First Vietnamese PWA (`src/`, `vite.config.ts`)**: React 19 + Tailwind CSS v4 + Workbox (strict `NetworkOnly` on private/trading/auth APIs), Vietnamese manifest shortcuts, 8 deterministic operational connection/execution states (`src/engine/healthMonitor.ts`), and explicit 4-mode execution separation in `GovernanceExecutionPanel.tsx`.
- **Local / VPS Express Compatibility (`server.ts`, `server/`)**: Full Node.js Express runtime parity with per-user locking and TLS-verified PostgreSQL persistence.

## Quick Start

```bash
# Install dependencies
npm install

# Copy safe environment template and configure secrets locally
cp .env.example .env

# Run TypeScript check, full test suite (18 suites / 190 tests), and PWA build
npm run lint
npm test
npm run build

# Run local development server on port 3000
npm run dev
```

## Security & Execution Safety

- `LIVE_TRADING_ENABLED` and `ENABLE_LIVE_EXCHANGE_EXECUTION` default to `false`; real-money live exchange execution is intentionally unimplemented and fails closed (`LOCKED` / `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
- Exchange Testnet keys (`BINANCE_TESTNET_API_*`, `BYBIT_TESTNET_API_*`, `OKX_DEMO_*`) remain strictly server-side (`process.env` or Cloudflare Secrets) and are never serialized to clients.
- Never commit `.env` secrets or plain-text database URLs; see [`.env.example`](.env.example), [`docs/ENVIRONMENT_VARIABLES.md`](docs/ENVIRONMENT_VARIABLES.md), and [`docs/CLOUDFLARE_DEPLOYMENT.md`](docs/CLOUDFLARE_DEPLOYMENT.md).

## Validation & Audit Documentation (`docs/`)

- **Core Final Validation Deliverables**:
  - [Final Forensic Audit](docs/FINAL_FORENSIC_AUDIT.md)
  - [Database Production Validation](docs/DATABASE_PRODUCTION_VALIDATION.md)
  - [Market Data Integrity Report](docs/MARKET_DATA_INTEGRITY_REPORT.md)
  - [Quant Engine Validation](docs/QUANT_ENGINE_VALIDATION.md)
  - [AI Agent Validation Report](docs/AI_AGENT_VALIDATION_REPORT.md)
  - [Exchange Execution Validation](docs/EXCHANGE_EXECUTION_VALIDATION.md)
  - [Zero-VPS Production Report](docs/ZERO_VPS_PRODUCTION_REPORT.md)
  - [Android PWA QA Report](docs/ANDROID_PWA_QA_REPORT.md)
  - [Final Test & Regression Report](docs/FINAL_TEST_AND_REGRESSION_REPORT.md)
  - [Production Readiness (Verdict & Gate 1–18)](docs/PRODUCTION_READINESS.md)
  - [Repair Changelog](docs/REPAIR_CHANGELOG.md)
- **Operator Runbooks & Environment Guides**:
  - [API Documentation](docs/API_DOCUMENTATION.md) · [Environment Variables](docs/ENVIRONMENT_VARIABLES.md) · [Cloudflare Zero-VPS Deployment](docs/CLOUDFLARE_DEPLOYMENT.md) · [Database Setup & Migrations](docs/DATABASE_SETUP.md) · [Production Operations Runbook](docs/PRODUCTION_RUNBOOK.md) · [Rollback Guide](docs/ROLLBACK_GUIDE.md)
