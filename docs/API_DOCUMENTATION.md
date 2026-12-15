# API Documentation — NEXUS-CRYPTO-AI

All routes share functional parity across the Zero-VPS Cloudflare Worker gateway (`cloud/workers/apiGateway.ts`, `edgeAuth.ts`, `edgeTrading.ts`, `edgeAgentsAndMicrostructure.ts`) and Express compatibility server (`server.ts`).

## 1. Public & Health Endpoints

- `GET /api/health` — Returns runtime telemetry (`operationalState`, REST circuit breakers, source latencies, `aiCircuit`, `killSwitch`, and `storage` status — never exposes DB URIs or secrets).
- `GET /api/health/ready` — Readiness probe verifying persistent DB connectivity (`200 READY` or `503 PERSISTENCE_UNAVAILABLE` when unconfigured/down).
- `GET /api/bootstrap` — Initial terminal snapshot (`tickers`, `global`, `regime`, `macro`, `news`, `dataQuality`).

## 2. Authentication & Session Management

Cookie-authenticated mutations (`POST`, `PATCH`, `DELETE`) enforce `X-Requested-With: XMLHttpRequest` (or valid non-browser Bearer header) plus strict origin validation.

- `GET /api/auth/bootstrap-status` — Non-enumerating status returning `hasAdmin` & `bootstrapLocked`.
- `POST /api/auth/claim-admin` — One-time admin bootstrap requiring `ADMIN_CLAIM_PASSCODE`. Atomically locked via `nexus_claim_admin_bootstrap` (`403` missing/wrong passcode, `409` already claimed, `503` DB unavailable).
- `POST /api/auth/register` — Public trader account creation (permanently assigns `TRADER`).
- `POST /api/auth/login` — Rate-limited & lockout-protected login (`429` via `nexus_consume_rate_limit` / `nexus_record_login_failure`).
- `POST /api/auth/logout` — Revokes active session in `nexus_sessions` immediately (`401` on subsequent token replay).

## 3. Market, Macro & Quantitative Endpoints

- `GET /api/market/overview` — Multi-exchange ticker consensus (`Binance`, `Bybit`, `OKX`) + data quality report.
- `GET /api/market/macro` — Normalized DXY, US10Y (`^TNX` auto-scaled to `%` yield + `change1dBps` + `freshnessStatus`), SPX, US Treasury T-Bills, and secondary Spot ETF metrics (`etfTotalShareVolume`, `etfTotalDollarVolumeUsd`, `etfWeightedChange1dPct`) strictly separated from primary Creation/Redemption & Net Inflow (`status: "UNAVAILABLE"`).
- `GET /api/market/coin/:symbol` — Multi-timeframe candles, quant indicators, SMC liquidity, CVD/Liquidation clusters, and macro alignment.
- `GET /api/market/heatmap` — Top 50 cryptocurrency treemap metrics.
- `GET /api/market/onchain-flow` — Mempool, blockchain, stablecoin supply, and exchange taker flow metrics.
- `GET /api/news` — Deduplicated RSS market headlines with deterministic sentiment tagging.

## 4. Signals, Paper Trading, Risk & Fail-Closed Execution

All state-changing trading/risk routes require authentication, active session check, kill-switch check, and fail closed (`503`) if persistent storage is unavailable.

- `GET /api/signals/live-radar` — Deterministic multi-timeframe radar summary (`CLOSED_CANDLE` enforcement).
- `POST /api/signals/scan` | `POST /api/signals/lock` | `POST /api/signals/:id/cancel` — Authenticated signal publishing/cancellation (refuses `STALE`/`ERROR` or `PREVIEW_ONLY` candles with `422`).
- `GET/POST/DELETE /api/portfolio` & `GET /api/portfolio/risk-hedge` — Optimistic CAS (`_rev`) portfolio tracking and VaR/CVaR + BTC-Beta hedge analysis.
- `GET /api/paper-trading`, `POST /api/paper-trading/order`, `PATCH/POST /api/paper-trading/order/:id(/close)`, `POST /api/paper-trading/reset` — Isolated margin paper execution with `Idempotency-Key` deduplication and fee/funding/liquidation accounting.
- `GET/POST /api/risk/settings`, `POST /api/risk/kill-switch` (`ADMIN` only) — Daily loss circuit breaker, max drawdown, exposure caps, and emergency kill switch.
- `GET /api/execution/status`, `GET /api/execution/lifecycle`, `POST /api/execution/preview`, `POST /api/execution/submit` — Execution readiness (`LIVE_TRADING_ENABLED=false`), risk preview, and fail-closed lifecycle (`HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED` for real-money routing).
- `POST /api/backtest` & `GET /api/backtest/history` — Causal next-bar-open backtesting with 4-regime breakdown and sample sufficiency (`SUFFICIENT` >= 30 trades).
- `GET /api/agents/analyze/:symbol` & `POST /api/agents/debate` (SSE) — 15-Agent 7-round adversarial debate with `gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `LOCAL_QUANT_FALLBACK`.
