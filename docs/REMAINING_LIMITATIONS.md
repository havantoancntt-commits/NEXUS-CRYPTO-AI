# Remaining Limitations & Operational Disclosures

This document states known system boundaries, intentionally unimplemented capabilities, and environment-specific items not runnable inside the sandbox.

## 1. Intentionally Unimplemented Live Real-Money Trading

- **Status**: `LIVE_TRADING_ENABLED=false`, `liveConnectorImplemented=false`, `liveReadinessState='LOCKED' | 'CONFIGURED' | 'PREFLIGHT_READY'`, Edge routes `/api/execution/live*` return `501 LIVE_EXECUTION_NOT_IMPLEMENTED`.
- **Limitation**: Signed live order placement, exchange API credential vaulting, exchange-side OCO bracket management, and exchange execution WebSocket/polling reconciliation against real funds are intentionally disabled. Do not enable live execution flags without building dedicated exchange adapters, KMS secret custody, and live reconciliation tests.

## 2. Features Requiring `ORIGIN_BACKEND_URL` in Hybrid Mode

While all public market consensus, klines failover, charts, scanner, heatmap, forecasts, sentiment, news, health, and DB read hydration work purely on Cloudflare Workers + Neon/Supabase without a VPS, the following stateful/heavy capabilities require either `ORIGIN_BACKEND_URL` or future migration to Cloudflare Durable Objects / Workflows:
- Private write mutations (`POST/PATCH/DELETE` auth sessions, user registration, password changes, portfolio positions, paper trading orders, risk settings persistence, price alert rules, signal lock/cancel).
- Server-Sent Events multiplex stream (`/api/stream/market` — automatically superseded by browser-direct Binance/Bybit/OKX WebSockets when origin is absent).
- Full L2 order-book depth & futures OI/funding microstructure (`/api/market/microstructure/:symbol`, `/api/market/cvd-liquidation/:symbol` — Edge provides spot-derived CVD baseline).
- Gemini 15-agent interactive debate streaming (`/api/agents/analyze*`, `/api/ai/decision-gate`) and backtest history persistence (`/api/backtest`).
- Live US Treasury / DXY / ETF institutional macro proxies (`/api/market/macro` honestly returns `dataAvailable: false` on Edge without `ORIGIN_BACKEND_URL`).

## 3. Browser & Android PWA Constraints

- **Background Execution**: Standard browser PWAs cannot run persistent background trading daemons when killed by Android OS battery management; offline mutations are strictly restricted to non-trading preferences (`ALERT_ACK`, `PRICE_ALERT_TOGGLE`, `RISK_SETTINGS_SAVE`).
- **Rate Limits on Public Exchange APIs**: Direct browser WebSockets and unauthenticated Cloudflare Worker fetches share exchange edge IP pools; KV caching (`NEXUS_CACHE_KV`) must be bound in production to avoid upstream rate throttling (`HTTP 429`).

## 4. Environment & Repository Disclosures (`NOT VERIFIED IN SANDBOX`)

- **No Git Repository (`NO_GIT_REPO`)**: `/app/applet` has no `.git` directory; git history, branches, and remote pushes could not be inspected or created from this environment.
- **Unverified Cloud Targets**: Live `wrangler deploy`, production Cloudflare KV/Cron/Queue bindings, live Neon/Supabase network queries, live Gemini API latency under `GEMINI_API_KEY`, and physical Android device WebAPK installation remain `NOT VERIFIED IN SANDBOX`.
