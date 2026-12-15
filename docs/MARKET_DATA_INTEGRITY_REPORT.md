# MARKET DATA INTEGRITY REPORT — NEXUS-CRYPTO-AI

**Audit Date:** 2026-12-14  
**Scope:** Multi-exchange ticker consensus, klines OHLCV validation, L2 orderbook/CVD microstructure, Macro Treasury/Equity normalization, and Crypto ETF 5-metric separation.

---

## 1. Multi-Exchange Data Integrity Controls

1. **Median-Anchored MAD Outlier Rejection (`src/engine/dataFusion.ts`)**:
   - Spot prices fuse **Binance**, **Bybit**, and **OKX** quotes, computing cross-exchange spread (`bps`) and flagging anomalies beyond median + adaptive MAD tolerance.
   - Stablecoin pairs (`USDCUSDT`, `FDUSDUSDT`, etc.) and wash-traded / micro-cap anomalies are systematically isolated by `src/engine/junkFilter.ts`.
2. **Closed-Candle Separation & Monotonic Reconciliation (`src/engine/dataIntegrity.ts`, `src/engine/candlestick.ts`)**:
   - `splitClosedAndLiveCandle()` strictly separates completed closed bars from the currently forming preview bar (`CLOSED_CANDLE` vs `PREVIEW_ONLY`), preventing unclosed candle wicks from triggering signals prematurely.
   - `applyLiveTickToCandles()` reconciles incoming WebSocket ticks monotonically without fabricating missing timestamps.
3. **Freshness TTL & Fail-Closed Execution Guard**:
   - Freshness tiers (`LIVE`, `FRESH`, `DELAYED`, `STALE`, `ERROR`) gate both Signal Radar emission and pre-trade order preview/submission (`MARKET_DATA_STALE_OR_ERROR`, HTTP 422).

---

## 2. Macro & ETF 5-Metric Integrity (`src/engine/macroIntelligence.ts`)

1. **`^TNX` 10× Yield Normalization**:
   - Yahoo Finance `^TNX` returns index-tenths (`42.5` = `4.25%`). `normalizeUs10yYieldPct()` divides values `> 20` by `10`, rejects out-of-range yields (`<= 0`, `> 200`, `NaN`), computes exact basis-point change (`change1dBps`), and enforces `regularMarketTime` staleness (`96h` weekend/holiday window -> `STALE`).
2. **Strict 5-Metric Crypto ETF Separation (`MacroInstitutionalPanel.tsx`, `src/engine/macroIntelligence.ts`, `src/utils/directMarketFallback.ts`)**:
   - **Metric 1 (`etfWeightedChange1dPct`)**: Secondary market price performance weighted by USD turnover (IBIT, FBTC, ETHA).
   - **Metric 2 (`etfTotalDollarVolumeUsd` / `etfTotalShareVolume`)**: Secondary exchange dollar & share volume (`$B` / share count).
   - **Metric 3 (`etfNetInflows`)**: Primary fund net inflows — explicitly **`UNAVAILABLE`** (`netInflowUsd: null`, `verified: false`) when no issuer/Farside/SoSoValue feed is connected.
   - **Metric 4 (`etfNetOutflows`)**: Primary fund net outflows — explicitly **`UNAVAILABLE`** (`netOutflowUsd: null`, `verified: false`) without fabrication.
   - **Metric 5 (`etfAssetsUnderManagement`)**: Primary total AUM — explicitly **`UNAVAILABLE`** (`aumUsd: null`, `verified: false`) without verified shares outstanding × NAV.
   - Client direct-market fallback (`tryDirectMarketFallback()`) never synthesizes macro yields or ETF flows when backend endpoints are unreachable.

---

## 3. Verification Evidence

- Live runtime Playwright check confirmed `WS: ONLINE` (`323–479` live streams, `~27–70ms`), `SSE: LIVE`, and **11/11** external 3P sources online cleanly.
- `engine.test.ts` Test 62 verifies `^TNX` scaling, anomaly rejection, `change1dBps`, `STALE` status detection, and all 5 distinct ETF properties.
