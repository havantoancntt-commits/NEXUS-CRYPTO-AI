# MARKET DATA INTEGRITY REPORT — NEXUS-CRYPTO-AI

**Audit Date:** 2026-12-15  
**Scope:** Multi-exchange ticker consensus, klines OHLCV validation, L2 orderbook/CVD microstructure, Macro Treasury/Equity normalization, Crypto ETF 5-metric separation, and Edge hot KV caching.

---

## 1. Multi-Exchange Data Integrity Controls

1. **Median-Anchored MAD Outlier Rejection (`src/engine/dataFusion.ts`)**:
   - Spot prices fuse **Binance**, **Bybit**, and **OKX** quotes, computing cross-exchange spread (`bps`) and flagging anomalies beyond median + adaptive MAD tolerance.
   - Stablecoin pairs (`USDCUSDT`, `FDUSDUSDT`, etc.) and low-quality / wash-traded anomalies are isolated via `src/engine/junkFilter.ts`.
2. **Closed-Candle Separation & Monotonic Reconciliation (`src/engine/dataIntegrity.ts`, `src/engine/candlestick.ts`)**:
   - `splitClosedAndLiveCandle()` strictly separates completed closed bars from the currently forming preview bar (`CLOSED_CANDLE` vs `PREVIEW_ONLY`), preventing unclosed candle wicks from triggering signals prematurely.
   - `applyLiveTickToCandles()` reconciles incoming WebSocket ticks monotonically without fabricating missing timestamps.
3. **Edge KV Hot Cache (`cloud/workers/apiGateway.ts`)**:
   - `/api/market/overview` caches hot market snapshots under `NEXUS_CACHE_KV` (`edge:market:overview:hot:v1`, `15s` TTL) and bypasses cache deterministically when `?refresh=1` is requested.
4. **Freshness TTL & Fail-Closed Execution Guard**:
   - Freshness tiers (`LIVE`, `FRESH`, `DELAYED`, `STALE`, `ERROR`) gate both Signal Radar emission and pre-trade order preview/submission (`MARKET_DATA_STALE_OR_ERROR`, HTTP `422`).

---

## 2. Macro & ETF 5-Metric Integrity (`src/engine/macroIntelligence.ts`)

1. **`^TNX` 10× Yield Normalization**:
   - Yahoo Finance `^TNX` returns index-tenths (`42.5` = `4.25%`). `normalizeUs10yYieldPct()` divides values `> 20` by `10`, rejects out-of-range yields (`<= 0`, `> 200`, `NaN`), computes exact basis-point change (`change1dBps`), and enforces `regularMarketTime` staleness (`96h` weekend/holiday window -> `STALE`).
2. **Strict 5-Metric Crypto ETF Separation (`MacroInstitutionalPanel.tsx`, `src/engine/macroIntelligence.ts`, `src/utils/directMarketFallback.ts`)**:
   - **Metric 1 (`etfWeightedChange1dPct`)**: Secondary market price performance weighted by USD turnover (IBIT, FBTC, ETHA).
   - **Metric 2 (`etfTotalDollarVolumeUsd` / `etfTotalShareVolume`)**: Secondary exchange dollar & share volume (`$B` / share count).
   - **Metric 3 (`etfNetInflows`)**: Primary fund net inflows — explicitly **`UNAVAILABLE`** (`netInflowUsd: null`, `verified: false`) when no issuer flow feed is connected.
   - **Metric 4 (`etfNetOutflows`)**: Primary fund net outflows — explicitly **`UNAVAILABLE`** (`netOutflowUsd: null`, `verified: false`) without fabrication.
   - **Metric 5 (`etfAssetsUnderManagement`)**: Primary total AUM — explicitly **`UNAVAILABLE`** (`aumUsd: null`, `verified: false`) without verified shares outstanding × NAV.
   - Client direct-market fallback (`tryDirectMarketFallback()`) never synthesizes macro yields or ETF flows when backend endpoints are unreachable.

---

## 3. Verification Evidence

- **Live API & Chromium Check (`http://localhost:3000/api/health/ready`)**: Confirmed live Multi-Venue WS (`ONLINE`, `52ms`, `530` pairs across Binance/Bybit/OKX WS), `SSE: LIVE`, `3/3` RSS news streams, and all **11/11** external 3P feeds online (`binance_spot`: `3773`, `binance_futures`: `971`, `bybit_spot`: `381`, `okx_spot`: `496`, `macro_institutional` online at `460ms`).
- **`src/engine/engine.test.ts` (`88/88 PASS`)**: Verifies `^TNX` scaling, anomaly rejection, `change1dBps`, `STALE` status detection, and all 5 distinct ETF properties (`Test 62`).
