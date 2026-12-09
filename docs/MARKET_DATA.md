# Market Data Integrity & Multi-Exchange Failover

## 1. Real-Data Only & Provenance Transparency

- NEXUS-CRYPTO-AI never fabricates synthetic candles, fake market metrics, or artificial macro statistics when external sources fail.
- `DataQualityReport` (`src/engine/types.ts`, `server/marketService.ts`) records `dataProvenance`:
  - `primarySource`
  - `fallbackSources`
  - `liveExchangeFeedAvailable`
  - `candlesCount`
  - `staleThresholdSec`
  - `generatedAt`

## 2. Multi-Source Consensus & Outlier Rejection

- `fuseExchangePrices` (`src/engine/marketFusion.ts`) gathers spot/linear prices across Binance, Bybit, and OKX, detects anomalous single-exchange flash spikes (`hasOutlier`), rejects outlier venues, and computes consensus spread (`crossExchangeSpreadBps`).
- Browser-side Direct Exchange WebSocket failover (`src/utils/directMarketFallback.ts`) engages automatically within 3 seconds if `/api/stream/market` SSE stalls or backend proxy is unavailable, with REST polling fallback behind corporate/mobile firewalls.

## 3. Monotonic Live State Synchronization

- `src/engine/liveStateSync.ts` prevents older REST poll snapshots (`snapshotFetchedAtMs`) from overwriting fresher real-time WebSocket ticks (`STREAM`), keeping overview tiles, scanner rows, candlestick active candles, forecast anchors, and paper trading mark-to-market aligned without UI price flicker.
