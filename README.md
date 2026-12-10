# NEXUS-CRYPTO-AI

Multi-exchange cryptocurrency market intelligence, quantitative analytics, 15-agent AI debate terminal, and fail-closed paper/testnet execution workspace built with React 19, TypeScript, Vite PWA, D3/Recharts/Three.js, Express, and Cloudflare Workers.

## Architecture Overview

- **Frontend (Android-First PWA)**: React 19 + Vite 8 + Tailwind CSS v4 + `vite-plugin-pwa` (`Workbox` runtime caching & offline queue safety guards) with route-level and vendor-level code splitting for mobile performance.
- **Quantitative & Visualization Engine (`src/engine/`, `src/components/`)**: Deterministic multi-exchange consensus fusion, Kalman/EWMA & conformal trend forecasting, volatility regime detection, 3D correlation topology, and D3 interactive candlesticks.
- **API & Multi-Tenant Backend (`server.ts`, `server/`)**: Express backend with HMAC-SHA256 sessions, `scrypt` authentication, per-user execution locking (`withUserExecutionLock`), PostgreSQL adapter with strict TLS defaults, and fail-closed live trading controls (`LIVE EXECUTION NOT IMPLEMENTED`).
- **Cloudflare Edge Gateway (`cloud/workers/apiGateway.ts`, `functions/api/[[path]].ts`)**: Serverless `/api/*` router handling public market feeds, Edge KV caching, storage/execution status telemetry, and authenticated origin forwarding (`ORIGIN_BACKEND_URL`).

## Quick Start

```bash
# Install dependencies (Bun recommended for lockfile & audit parity)
bun install

# Copy safe environment template and configure secrets locally
cp .env.example .env

# Run full automated test suite (15 test files)
npm test

# Run type-check & production PWA build
npm run lint
npm run build

# Run local development server on port 3000
npm run dev
```

## Security & Execution Safety

- `LIVE_TRADING_ENABLED` and `ENABLE_LIVE_EXCHANGE_EXECUTION` default to `false`; signed live order submission is intentionally not implemented and fails closed (`LOCKED`).
- Secrets must never be committed to `.env` or source files; see [docs/SECURITY.md](docs/SECURITY.md) and [.env.example](.env.example).
- Deployment & Cloudflare Edge setup details live in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), and automated test coverage in [docs/TEST_REPORT.md](docs/TEST_REPORT.md).
