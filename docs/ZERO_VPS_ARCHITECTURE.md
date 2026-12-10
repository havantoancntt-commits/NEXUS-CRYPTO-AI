# Zero-VPS Serverless Architecture & Route Taxonomy

## 1. Architectural Shift: Eliminating Mandatory VPS Dependencies

NEXUS-CRYPTO-AI separates static CDN delivery, stateless Edge quantitative compute, HTTP-based serverless PostgreSQL reads, and optional managed origin workloads (`ORIGIN_BACKEND_URL`) so core platform capabilities operate without a permanently running VPS.

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Browser / Android PWA (React 19 + Workbox SW + IndexedDB + Direct WS)     │
│ • Direct Binance / Bybit / OKX WS Tick Failover                           │
│ • Local Quant WebWorker + D3 Candlestick / Forecast Rendering             │
│ • Safe Offline Queue (Settings/Alerts Only; Trading Refused Offline)      │
└──────────────────────────────┬────────────────────────────────────────────┘
                               │ HTTPS /api/*
                               ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Cloudflare Pages / Workers Edge Gateway (/cloud/workers/apiGateway.ts)    │
│ • Class A (Edge Local): Market Consensus, Klines Failover, Heatmap,       │
│   Scanner, Coins, Deep Dive Quant, Forecasts, Sentiment, News, Radar      │
│ • Class B (Edge DB Read): Neon HTTP SQL / Supabase REST Hydration         │
│ • Class C (Managed Async): Cron (`*/5 * * * *`) + Queue Consumer          │
│ • Class D (Origin Proxy): Optional `ORIGIN_BACKEND_URL` for Writes/SSE/AI │
│ • Class E (Fail-Closed): Live Real-Money Trading (`501 NOT_IMPLEMENTED`)  │
└──────────────┬─────────────────────────────────────────┬──────────────────┘
               │ Neon HTTP SQL / Supabase REST           │ Optional Hybrid Proxy
               ▼                                         ▼
┌──────────────────────────────┐         ┌──────────────────────────────────┐
│ Managed Serverless Postgres  │         │ Stateless Origin Container (`ts`)  │
│ (Neon / Supabase + KV Cache) │         │ (15-Agent LLM Debate, Paper/Auth │
└──────────────────────────────┘         │  Mutations, SSE, L2 Microstructure)│
                                         └──────────────────────────────────┘
```

## 2. Five-Class Route Classification Matrix (`classifyEdgeRoute`)

| Class | Routes | Execution Location | Behavior Without `ORIGIN_BACKEND_URL` |
|---|---|---|---|
| **A — Edge Local** | `GET /api/health/live`, `/api/execution/status`, `/api/auth/verify`, `/api/market/overview`, `/api/market/scanner`, `/api/market/coins`, `/api/market/heatmap`, `/api/market/klines/:symbol`, `/api/market/coin/:symbol`, `/api/market/early-alpha`, `/api/market/volatility-analysis-24h`, `/api/market/volatility-forecast/:symbol`, `/api/market/correlation-matrix`, `/api/market/long-term-forecast/:symbol`, `/api/market/price-forecast/:symbol`, `/api/market/trend-prediction`, `/api/market/sentiment`, `/api/market/onchain-flow`, `/api/market/macro`, `/api/signals/live-radar`, `/api/news`, `/api/news/digest` | Cloudflare Worker (`apiGateway.ts` + `src/engine/*` + `NEXUS_CACHE_KV`) | **200 OK** served natively at the Edge (or honest `503` if all upstream exchanges & KV cache fail; `/api/market/macro` returns honest `dataAvailable: false`). |
| **B — Edge DB Read** | `GET /api/health`, `/api/health/ready`, `/api/storage/status`, `/api/risk/kill-switch`, `/api/auth/status`, `/api/signals`, `/api/debates`, `/api/alerts`, `/api/bootstrap` | Cloudflare Worker + `edgeDbClient.ts` (Neon HTTP SQL / Supabase PostgREST) | **200 OK** hydrated from serverless PostgreSQL HTTP + Edge market consensus; authenticates `Authorization: Bearer` and `nexus_sid` HttpOnly cookie via WebCrypto HMAC-SHA256 without exposing emails/secrets. |
| **C — Managed Async** | `scheduled` (`handleEdgeCronScheduled`, every 5m), `queue` (`handleEdgeQueueBatch`) | Cloudflare Cron Trigger & Queues | Refreshes multi-exchange consensus into `NEXUS_CACHE_KV` (`edge:market:cron:latest`) and `nexus_global_state` (`edge_cron_market_pulse`), and acks/retries async events safely. |
| **D — Stateful Origin / External AI** | `POST/PATCH/DELETE` auth/portfolio/paper-trading/risk/alerts/signals/backtest, `GET /api/stream/market`, `GET /api/market/microstructure/:symbol`, `/api/market/cvd-liquidation/:symbol`, `POST /api/agents/analyze*`, `POST /api/ai/decision-gate` | Proxied to `ORIGIN_BACKEND_URL` (bounded 15s timeout, hop-by-hop headers stripped) | Returns explicit structured **`503 ORIGIN_BACKEND_REQUIRED`** (`routeClass: 'D_STATEFUL_ORIGIN'`) rather than crashing or faking state; client degrades gracefully via Direct Exchange WS + local state safeguards. |
| **E — Not Implemented (Fail-Closed)** | `/api/execution/live*` (plus `LIVE_EXECUTION_LOCKED` submissions) | Cloudflare Edge & Origin Gate | Always returns **`501 LIVE_EXECUTION_NOT_IMPLEMENTED`** (`liveTradingEnabled: false`, `liveConnectorImplemented: false`). |

## 3. KV Stale Cache Policy & Honest Degradation

- Hot market snapshots cache briefly in `NEXUS_CACHE_KV` (`15s–30s` klines, `25s` spot consensus, `60s` heatmap, `120s` global telemetry, `300s` news).
- Long-lived Last-Known-Good (`lkg`) backups (`3600s` TTL) activate **only** when Binance, Bybit, and OKX are all unreachable, explicitly marking `dataQuality.status = 'STALE'`, `isStale = true`, and `isIntegrityVerified = false` so downstream execution gates refuse stale orders.
