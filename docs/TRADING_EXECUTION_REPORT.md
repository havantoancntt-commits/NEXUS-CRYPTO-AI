# NEXUS-CRYPTO-AI — Trading Execution & Risk Controls Report

**Document Status:** Verified against local codebase (`183/183` unit & integration tests passing)  
**Scope:** Paper Trading Engine, Pre-Trade Risk Engine (Node + Edge parity), Live Execution Fail-Closed Gate, State Machine Policy

---

## 1. Execution Mode Architecture & Fail-Closed Live Gate

NEXUS-CRYPTO-AI enforces an explicit, fail-closed separation between simulated **Paper Trading** and **Live Exchange Routing**:

1. **Default & Enforced Posture:**
   - `LIVE_TRADING_ENABLED=false`
   - `ENABLE_LIVE_EXCHANGE_EXECUTION=false`
2. **Fail-Closed Route Behavior (`POST /api/orders/live` / live-routed execution):**
   - Both Node (`server/exchangeExecutionService.ts` & `server.ts`) and Cloudflare Edge (`cloud/workers/edgeTrading.ts` & `cloud/workers/apiGateway.ts`) reject live-exchange routing with **`HTTP 501`** (`LIVE_EXECUTION_NOT_IMPLEMENTED` / `"LIVE EXECUTION NOT IMPLEMENTED"`).
   - No real exchange private keys are stored or transmitted in client bundles, and simulated orders never claim live fill confirmation.
3. **Live Execution State Machine (`server/exchangeExecutionService.ts` & `LiveExecutionStateMachine`):**
   - When future live exchange adapters are added and explicitly enabled, order lifecycle transitions must strictly obey:
     `CREATED -> SUBMITTED -> ACKNOWLEDGED -> POLL -> FILLED` (or `CANCELLED` / `REJECTED` / `PARTIAL_FILL`).
   - Direct jumps from `SUBMITTED` to `FILLED` without an exchange acknowledgement ID and reconciliation poll remain structurally blocked.

---

## 2. Paper Trading Engine Mechanics

Implemented identically across:
- **Node Runtime:** `server/storage.ts` & `server/exchangeExecutionService.ts`
- **Cloudflare Edge Runtime:** `cloud/workers/edgeTrading.ts` & `cloud/workers/edgeDbClient.ts`

### Core Execution Rules
- **Isolated Margin Accounting:** Each position allocates isolated initial margin (`notional / leverage`) plus simulated fee deduction. Liquidation price is computed using maintenance margin boundaries and position direction (`LONG` vs `SHORT`).
- **Optimistic Concurrency & Atomic Persistence:**
  - Database-backed state uses PostgreSQL/PostgREST optimistic concurrency (`_rev` revision matching) and atomic claim functions (`db/migrations/007_atomic_claim_admin_login_lock_and_checksums.sql`), preventing double-spend or lost balance updates under concurrent order bursts.
- **Stop-Loss / Take-Profit & Trigger Monitoring:**
  - `evaluateTriggers` monitors mark prices against open stops/targets and closes positions atomically with PnL settlement and trade ledger audit entries.

---

## 3. Pre-Trade Risk Controls (`evaluateExecutionPreview` — Node & Edge Parity)

Both `server/exchangeExecutionService.ts` (`evaluateExecutionPreview`) and `cloud/workers/edgeTrading.ts` (`evaluateEdgeExecutionPreview`) execute the full pre-trade risk gate prior to committing any simulated or routed order:

| Guard | Condition / Threshold | Outcome on Breach |
|---|---|---|
| **Kill Switch Guard** | `riskSettings.killSwitchActive === true` or global halt | `BLOCKED` |
| **Market Data Quality Guard** | Stale tick beyond max age, invalid spread, or zero/non-finite price | `BLOCKED` |
| **Order Parameter Validity** | Non-finite size/leverage, `notional <= 0`, `leverage < 1`, invalid SL/TP orientation | `BLOCKED` |
| **Leverage Cap Guard** | `requestedLeverage > riskSettings.maxLeverage` (default `25x`, user-configurable stricter cap) | `BLOCKED` |
| **Max Open Positions Guard** | `openPositions.length >= riskSettings.maxOpenPositions` (default `25`) | `BLOCKED` |
| **Correlated Exposure Guard** | Gross exposure ratio exceeds `riskSettings.maxCorrelatedExposureRatio` (default `3.0x`) | `BLOCKED` |
| **Single-Trade Equity Risk** | Estimated stop-loss loss / margin risk exceeds `maxRiskPerTradePct` | `BLOCKED` |
| **Daily Loss Guard** | Realized + unrealized daily drawdown exceeds `maxDailyLossPct` | `BLOCKED` |
| **Weekly Drawdown Guard** | Rolling weekly drawdown exceeds `riskSettings.maxWeeklyDrawdownPct` (default `12%`) | `BLOCKED` |
| **Portfolio Drawdown Guard** | Peak-to-trough portfolio drawdown exceeds `maxPortfolioDrawdownPct` | `BLOCKED` |
| **Consecutive Loss Cooldown** | `consecutiveLosses >= riskSettings.maxConsecutiveLosses` (default `5`) within active cooldown window | `BLOCKED` |
| **User Risk Settings Bounds** | Validated server-side via `POST /api/risk/settings` on both Node and Edge | Enforced via PostgreSQL `nexus_risk_settings` |

---

## 4. Verification Summary

- Verified via `server/riskAndDailyLoss.test.ts` and `cloud/workers/edgeZeroVps.test.ts` (including high-concurrency order bursts and multi-user isolation).
- All **183/183** tests in `npm test` pass (`0` skipped, `0` failed), confirming parity between Node and Cloudflare Workers execution gates.
- **Unverified / Blocked:** Real-money exchange routing against Binance/Bybit/OKX live order endpoints remains intentionally disabled (`LIVE_TRADING_ENABLED=false`) and `NOT VERIFIED`.
