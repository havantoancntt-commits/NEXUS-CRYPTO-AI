# NEXUS-CRYPTO-AI

Multi-exchange cryptocurrency market intelligence, quantitative analytics, 15-agent AI debate terminal, and fail-closed paper/testnet execution workspace built with React 19, TypeScript, Vite PWA, D3/Recharts/Three.js, Express, and Cloudflare Workers.

## Architecture Overview

- **Frontend (Android-First PWA)**: React 19 + Vite 8 + Tailwind CSS v4 + `vite-plugin-pwa` (`Workbox` runtime caching, `67` precached assets, and offline queue safety guards) with route-level and vendor-level code splitting (`314.22 kB` / `78.89 kB` gzip entry JS).
- **Quantitative & Visualization Engine (`src/engine/`, `src/components/`)**: Pure TypeScript modules (`0` Node-only runtime dependencies) powering multi-exchange consensus fusion, Kalman/EWMA & conformal trend forecasting, Hurst/volatility regime detection, 3D correlation topology, and D3 interactive candlesticks.
- **Zero-VPS Cloudflare Edge Gateway (`cloud/workers/apiGateway.ts`, `cloud/workers/edgeDbClient.ts`, `functions/api/[[path]].ts`)**: Five-class `/api/*` serverless router serving public multi-exchange consensus, klines failover, Top 50 heatmap, scanner, forecasts, sentiment, news, Neon HTTP / Supabase PostgREST reads, Cron/Queue refreshes, optional `ORIGIN_BACKEND_URL` forwarding, and fail-closed live execution (`501`).
- **Stateful Origin & Multi-Tenant Backend (`server.ts`, `server/`)**: Express runtime with HMAC-SHA256 sessions, `scrypt` authentication, per-user execution locking (`withUserExecutionLock`), PostgreSQL adapter with strict TLS defaults, and fail-closed live trading controls (`LIVE EXECUTION NOT IMPLEMENTED`).

## Quick Start

```bash
# Install dependencies (Bun recommended for lockfile & audit parity)
bun install

# Copy safe environment template and configure secrets locally
cp .env.example .env

# Run full automated test suite (15 test files, 165 tests)
npm test

# Run type-check, security audit & production PWA build
bun audit --audit-level=moderate
npm run lint
npm run build

# Run local development server on port 3000
npm run dev
```

## Security & Execution Safety

- `LIVE_TRADING_ENABLED` and `ENABLE_LIVE_EXCHANGE_EXECUTION` default to `false`; signed live order submission is intentionally not implemented and fails closed (`LOCKED` / `501 LIVE_EXECUTION_NOT_IMPLEMENTED`).
- Secrets must never be committed to `.env` or source files; see [`.env.example`](.env.example) and [`docs/ENVIRONMENT_CONFIGURATION.md`](docs/ENVIRONMENT_CONFIGURATION.md).

## Audit, Architecture & Operations Documentation

1. [Complete Audit Report](docs/COMPLETE_AUDIT_REPORT.md)
2. [Root Cause Analysis](docs/ROOT_CAUSE_ANALYSIS.md)
3. [Security Audit Report](docs/SECURITY_AUDIT_REPORT.md)
4. [Market Data Audit](docs/MARKET_DATA_AUDIT.md)
5. [Quantitative Engine Validation](docs/QUANT_ENGINE_VALIDATION.md)
6. [AI Agents Audit](docs/AI_AGENTS_AUDIT.md)
7. [Zero-VPS Serverless Architecture](docs/ZERO_VPS_ARCHITECTURE.md)
8. [PWA & Android Performance Audit](docs/PWA_ANDROID_AUDIT.md)
9. [Database & Persistence Audit](docs/DATABASE_AUDIT.md)
10. [Automated Verification & Test Results](docs/TEST_RESULTS.md)
11. [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
12. [Environment Configuration](docs/ENVIRONMENT_CONFIGURATION.md)
13. [Changelog](docs/CHANGELOG.md)
14. [Remaining Limitations](docs/REMAINING_LIMITATIONS.md)
