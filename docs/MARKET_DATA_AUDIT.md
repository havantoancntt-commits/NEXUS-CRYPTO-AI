# Market Data Integrity & Multi-Exchange Failover Audit

## 1. Multi-Exchange Consensus & Failover Architecture

NEXUS-CRYPTO-AI aggregates live spot and derivatives data across **Binance**, **Bybit**, and **OKX** with zero single-exchange dependency:

1. **Cross-Exchange Spot Consensus (`fuseExchangePrices` in `src/engine/dataFusion.ts`)**:
   - Computes median consensus price from active exchanges, rejects single-venue outlier spikes (`hasOutlier`, `outlierSymbols`), measures cross-venue divergence in basis points (`crossExchangeSpreadBps`), and rejects stablecoin-pegged noise pairs (`isStablecoinPair`).
2. **OHLCV Candlestick Validation (`src/engine/dataIntegrity.ts`)**:
   - `validateOHLCVSeries` strips corrupt or non-finite bars (`corruptBarsRemoved`, `invalidBarsRemoved`), distinguishes verified high-volatility wicks from data corruption (`verifiedHighVolatilityBars`), detects timestamp gaps (`gapCount`, `missingGapBars`), and enforces `CLOSED_CANDLE` vs `PREVIEW_ONLY` splits (`splitClosedAndLiveCandle`).
3. **Failover Chains (Origin + Edge + Browser)**:
   - **Edge Gateway (`cloud/workers/apiGateway.ts`)**: Fetches spot 24h consensus across `data-api.binance.vision` / `api.binance.com`, `api.bybit.com`, and `www.okx.com`; runs klines failover `Binance Mirrors -> Bybit Spot -> OKX Spot -> Explicit STALE LKG KV Cache`.
   - **Origin Backend (`server/marketService.ts`)**: Adds `ExchangeRestResilienceManager` with per-host `Retry-After` cooldown parsing, consecutive-failure circuit breaking, and single-flight half-open probes alongside perpetual futures (`fundingRate`, `openInterestUsd`), L2 order book depth, and SSE live tick streaming.
   - **Client Browser Fallback (`src/utils/directMarketFallback.ts`)**: Opens direct exchange WebSockets (`Binance -> Bybit -> OKX`) within 3 seconds if `/api/stream/market` SSE stalls, falling back cleanly to adaptive REST polling when WebSockets are blocked.

## 2. Explicit Data Quality & Honest Unavailability

- **No Synthetic Fabrication**: Neither Edge nor Origin synthesizes fake candles, prices, or institutional macro flows when upstream providers fail.
  - `/api/market/macro` returns `dataAvailable: false`, `agentStance: 'WAIT'`, and explicit diagnostic notes (`unavailableMacroContext`) when US Treasury/DXY/ETF feeds are unavailable (e.g., stateless Edge mode without `ORIGIN_BACKEND_URL`).
  - Stale KV fallbacks explicitly tag `status: 'STALE'`, `statusLevel: 'STALE'`, `isStale: true`, and `isIntegrityVerified: false`, preventing paper orders or execution previews from accepting stale prices (`HTTP 422`).
- **Monotonic Price Synchronization (`src/engine/liveStateSync.ts`)**:
  - `reconcileMonotonicPriceMap`, `reconcileScannerRowsWithLiveState`, and `reconcileTickerWithLiveStream` enforce monotonic timestamp ordering so delayed REST responses never overwrite fresher `STREAM` ticks.

## 3. Verified Coverage

- Covered by `src/engine/engine.test.ts`, `src/engine/liveStateSync.test.ts`, `src/utils/syncCore.test.ts`, and `server/productionHardening.test.ts` (multi-exchange consensus merging, Binance-to-Bybit kline failover, explicit `STALE` KV fallback, and `ExchangeRestResilienceManager` circuit recovery).
