# Architecture — NEXUS-CRYPTO-AI (Serverless-First & PWA-First)

## 1. High-Level Topology

NEXUS-CRYPTO-AI separates stateful low-latency Edge/Browser presentation from stateless serverless compute and managed transactional storage, removing any dependency on a permanently running VPS process:

```
┌─────────────────────────────────────────────────────────────────────┐
│ Client (React 19 + Vite + Workbox PWA + IndexedDB + OfflineQueue)   │
│  • Direct Exchange WebSocket Failover (Binance / Bybit / OKX)       │
│  • Local Quant WebWorker + Real-Time Candlestick / Conformal Charts │
│  • Safe Offline Queue (alerts, risk limits) & Trade Lock Offline    │
└───────────────────┬─────────────────────────────┬───────────────────┘
                    │ HTTPS / SSE                 │ Edge API (/api/*)
                    ▼                             ▼
┌───────────────────────────────┐   ┌─────────────────────────────────┐
│ Cloudflare Workers / Pages    │   │ Node Express Origin (server.ts) │
│ • /cloud/workers/apiGateway   │◄─►│ • 15 AI Agents Orchestrator     │
│ • /functions/api/[[path]].ts  │   │ • Multi-Exchange Fusion & Feed  │
│ • KV Cache + Cron + Queue     │   │ • Paper Trading & Risk Engine   │
└───────────────┬───────────────┘   └────────────────┬────────────────┘
                │                                    │
                ▼                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Managed PostgreSQL (Neon HTTP SQL / Supabase Pooler + Runtime SQL)  │
│ • nexus_users, nexus_sessions, nexus_user_workspaces                │
│ • nexus_user_risk_settings, nexus_rate_limits, nexus_signals        │
└─────────────────────────────────────────────────────────────────────┘
```

## 2. Key Architectural Boundaries

- **No VPS-Only Singleton Assumptions**: Static assets and SPA shell run on Cloudflare Pages/CDN and service-worker cache; `/api/*` health, auth verification, and market snapshots support Cloudflare Workers (`apiGateway.ts`) and Pages Functions (`functions/api/[[path]].ts`), with Neon HTTP SQL (`edgeDbClient.ts`) or Supabase PostgREST adapters.
- **Resilient Data Access**: `server/storage.ts` maintains monotonic revision synchronization (`storeRevision` vs `flushedRevision`) with deep snapshot cloning and exponential backoff retries, plus health recovery resyncs (`verifyStorageAdapterHealth`).
- **Fail-Closed Risk & Execution**: Paper orders and execution previews serialize per user via `withUserExecutionLock(userId, fn)` and compute strict UTC daily PnL & equity drawdown from `computeUserDailyRiskSnapshot`. Live exchange execution remains fail-closed unless explicit server environment credentials (`ENABLE_LIVE_EXCHANGE_EXECUTION=true`, `EXCHANGE_API_KEY`, `EXCHANGE_API_SECRET`) exist.
- **Circuit-Broken AI Agents**: `server/geminiHelper.ts` and `server/agentsOrchestrator.ts` enforce bounded timeouts and a 4-failure circuit breaker (60s cooldown) so Gemini outages degrade cleanly to deterministic quantitative analysis without crashing API handlers.
