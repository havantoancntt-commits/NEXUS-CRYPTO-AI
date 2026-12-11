# ZERO-VPS FINAL ARCHITECTURE — NEXUS-CRYPTO-AI

## 1. Zero-VPS Architecture Principle

**NEXUS-CRYPTO-AI** runs completely without a Node.js VPS using **Cloudflare Workers + Static Assets** (`wrangler.toml`) or **Cloudflare Pages Functions** (`functions/api/[[path]].ts`) paired with **Serverless PostgreSQL** (`NEON_HTTP_SQL_ENDPOINT` or Supabase PostgREST) and optional **Cloudflare KV / Queues / Cron Triggers**.

`ORIGIN_BACKEND_URL` is strictly **optional**—used only if an operator chooses to proxy custom extensions. Every core API endpoint runs natively in Edge isolates.

---

## 2. Edge Module Topology

```
Browser / Android PWA (dist/ via Cloudflare Assets + Workbox SW)
        │
        ├── HTTPS API / SSE ───────────────────────────► Cloudflare Worker / Pages Function
        │                                                    (`cloud/workers/apiGateway.ts`)
        │                                                            │
        │   ┌────────────────────────────────────────────────────────┴──────────────────────┐
        │   ▼                                                        ▼                        ▼
        │ Edge Market & Quant                             Edge Auth & Trading          Edge AI & L2 Engine
        │ • Multi-exchange consensus                      • `edgeAuth.ts`             • `edgeAgentsAndMicrostructure.ts`
        │   (Binance -> Bybit -> OKX -> KV)               • `edgeTrading.ts`          • 15 Agents + 7-Round Debate
        │ • Klines failover + validation                  • Portfolio / Paper CRUD    • Gemini REST + Decision Gate
        │ • Heatmap, Scanner, Forecasts                   • Idempotency + CAS `_rev`  • Binance/Bybit/OKX L2 Orderbook
        │ • Cron monitor + Queue DLQ                      • Risk Guard + Kill Switch  • CVD / Liquidation & Market SSE
        │                                                 • `501` Live Exec Locked
        │                                                            │
        │                                                            ▼
        │                                             `cloud/workers/edgeDbClient.ts`
        │                                              ├─ Neon HTTP SQL (`queryNeonHttpSql`)
        │                                              └─ Supabase PostgREST fallback
        │
        └── Direct Exchange WebSockets (client failover telemetry)
```

---

## 3. Complete Edge Endpoint Coverage

| Domain | Endpoints Handled Natively on Edge |
|---|---|
| **Health & Storage** | `/api/health`, `/api/health/live`, `/api/health/ready`, `/api/storage/status` |
| **Auth & Security** | `/api/auth/bootstrap`, `/api/auth/claim-admin`, `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/refresh`, `/api/auth/verify`, `/api/auth/change-password`, `/api/auth/sessions`, `/api/auth/sessions/revoke-others`, `/api/security/audit-logs`, `/api/security/users`, `/api/security/users/:id/status` |
| **Market Intelligence** | `/api/bootstrap`, `/api/market/overview`, `/api/market/scanner`, `/api/market/coins`, `/api/market/heatmap`, `/api/market/klines/:symbol`, `/api/market/coin/:symbol`, `/api/market/early-alpha`, `/api/market/volatility-analysis-24h`, `/api/market/volatility-forecast/:symbol`, `/api/market/correlation-matrix`, `/api/market/long-term-forecast/:symbol`, `/api/market/price-forecast/:symbol`, `/api/market/trend-prediction`, `/api/market/sentiment`, `/api/market/onchain-flow`, `/api/market/macro`, `/api/market/microstructure/:symbol`, `/api/market/cvd-liquidation/:symbol`, `/api/stream/market` |
| **News** | `/api/news`, `/api/news/digest` |
| **Portfolio & Risk** | `/api/portfolio` (GET/POST), `/api/portfolio/:id` (DELETE), `/api/portfolio/risk-hedge`, `/api/risk/settings` (GET/POST), `/api/risk/kill-switch` (GET/POST) |
| **Paper Trading & Execution** | `/api/paper-trading` (GET), `/api/paper-trading/order` (POST/PATCH/`/close`), `/api/paper-trading/reset`, `/api/execution/status`, `/api/execution/preview`, `/api/execution/submit`, `/api/execution/records`, `/api/execution/live*` (`501`) |
| **Signals, Backtest & Alerts** | `/api/signals`, `/api/signals/live-radar`, `/api/signals/scan`, `/api/signals/lock`, `/api/signals/:id/cancel`, `/api/backtest`, `/api/backtest/history`, `/api/alerts`, `/api/alerts/ack`, `/api/alerts/clear-read`, `/api/alerts/:id`, `/api/price-alerts` (GET/POST/PATCH/DELETE) |
| **15 AI Agents & Decision Gate** | `/api/debates`, `/api/agents/analyze`, `/api/agents/analyze/stream`, `/api/ai/decision-gate` |

---

## 4. Stateless Concurrency & Background Jobs

- **Workspace Concurrency (`_rev` CAS)**: `mutateEdgeUserWorkspaceAtomic` performs read-modify-write against PostgreSQL JSONB with optimistic `_rev` checks and up to `6` automatic retries.
- **Queue & DLQ (`handleEdgeQueueBatch`)**: Retries transient DB failures up to 3 attempts; exhausted messages record dead-letter payloads into `nexus_global_state` (`edge_dlq_events`) via `appendEdgeDeadLetterEvent` before calling `msg.ack()`.
- **Cron Trigger (`handleEdgeCronScheduled`)**: Runs on `"*/5 * * * *"` schedule to refresh multi-exchange tickers into `NEXUS_CACHE_KV`, re-evaluate active signals against live spot prices, emit new alerts, and persist telemetry into `nexus_global_state`.
