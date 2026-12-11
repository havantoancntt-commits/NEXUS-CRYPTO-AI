# MARKET DATA VALIDATION — NEXUS-CRYPTO-AI

## 1. Multi-Exchange Aggregation & Cross-Exchange Consensus

- **Primary & Failover Sources**:
  - Tickers & Depth: **Binance** (`api.binance.com` / `fapi.binance.com`) -> **Bybit** (`api.bybit.com`) -> **OKX** (`okx.com`).
  - Klines Failover: Binance Spot Klines -> Bybit Klines -> OKX Candles -> Cloudflare KV Last-Known-Good (`STALE` flagged explicitly when all upstream exchanges fail).
  - Global Market Overview & Sentiment: CoinGecko Global + Alternative.me Fear & Greed Index + CoinPaprika fallback.
- **Cross-Exchange Spread Integrity (`computeConsensusSpread`)**:
  - Compares live mid-prices across venues; spreads above `150 bps` classify the asset's integrity as `CROSS_EXCHANGE_ANOMALY` and block execution.

---

## 2. OHLCV Integrity Validator (`validateOHLCVSeries`)

Every candle series consumed by charts, scanners, signals, or backtests passes through deterministic sanitization:
- Filters non-finite or non-positive OHLC prices and negative volumes.
- Repairs or discards corrupted high/low bounds (`high < max(open, close)` or `low > min(open, close)`).
- Detects timestamp gaps (`gapCount`, `missingGapBars`) and flags `completenessPct` relative to `expectedBars`.
- Flags statistical return outliers without discarding legitimate verified high-volatility bars (`verifiedHighVolatilityBars`).

---

## 3. Live Failover & Execution Quality Gate Verification

- **Edge Fault Injection Proof (`cloud/workers/edgeZeroVps.test.ts`)**:
  1. Simulated `ETIMEDOUT` on Binance + `HTTP 429` on Bybit -> Gateway seamlessly failed over to OKX (`source: "OKX Edge Klines"`) with `HTTP 200`.
  2. Simulated total exchange outage (`ALL_OFFLINE`) -> `POST /api/paper-trading/order` evaluated `dataQuality.status === 'ERROR' / 'STALE'` and failed closed with `HTTP 422 MARKET_DATA_STALE_OR_ERROR`.
- **Live Browser Feed Telemetry (`http://localhost:3000`)**:
  - Observed WS status: `ONLINE` (`58–177ms`, `193`–`467` live pairs), SSE: `LIVE`, `3P Sources: 11/11` (Binance, Bybit, OKX, CoinGecko, CoinPaprika).
- **L2 Microstructure & CVD Edge Parity (`cloud/workers/edgeAgentsAndMicrostructure.ts`)**:
  - `/api/market/microstructure/:symbol` and `/api/market/cvd-liquidation/:symbol` fetch live orderbooks (`limit=50`) and perp/spot klines, compute bid-ask imbalance, depth concentration, spoofing wall risk, and liquidation magnets directly at the Edge.
