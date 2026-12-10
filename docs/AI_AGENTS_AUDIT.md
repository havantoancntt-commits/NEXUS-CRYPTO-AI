# 15 AI Agents & Decision Gate Audit

## 1. Multi-Agent Architecture (`server/agentsOrchestrator.ts`)

NEXUS-CRYPTO-AI combines a deterministic 15-agent analytical ensemble (`AGENTS_CATALOG` in `src/engine/agentsCatalog.ts`) with bounded optional Gemini reasoning:

1. **Deterministic Evidence Layer (`buildDeterministicAgentReports`)**:
   - Constructs grounded theses, quantitative evidence arrays, counter-evidence, and invalidation triggers across all 15 specialized roles (`AG-01` Market Intel through `AG-15` Risk Gate), consuming live consensus price, multi-timeframe technicals, Hurst/Kalman quant metrics, SMC liquidity, CVD/liquidation divergence, order-book microstructure, Fear & Greed, Mempool fees, macro context, and RSS news sentiment.
   - Explicitly flags `dataAvailable: false` when institutional feeds (e.g., on-chain netflow or macro ETF proxies) are offline instead of inventing numbers.
2. **Adversarial 7-Round Debate & Synthesis**:
   - Supports SSE progressive streaming (`/api/agents/analyze/stream`) and synchronous synthesis (`/api/agents/analyze`), enforcing Risk Gate (`AG-15`) veto authority and `reconcileAgentReportsWithSignal` vote normalization (`normalizeAgentVoteCounts`).

## 2. Gemini SDK Resilience & Circuit Breaker (`server/geminiHelper.ts`)

- **Model Routing & Fallback**: Configured with primary `gemini-4-hydrogen` and fallback `gemini-3.1-flash-lite` using `@google/genai` (`ThinkingLevel` calibration per stage).
- **Strict Server-Side Isolation**: `GEMINI_API_KEY` is read exclusively on the server (`getGeminiClient()`, `getDecisionsGeminiClient()`), never shipped in browser bundles or Vite env variables.
- **Timeouts & Circuit Breaker**:
  - `withPromiseTimeout` enforces bounded execution (`28s` default, `12.5s` macro grounding cap, `10s` decision gate cap).
  - After `4` consecutive failures, `getGeminiCircuitStatus()` trips open for `60s`, immediately shedding upstream wait latency and falling back cleanly to deterministic multi-agent consensus.
- **User-Facing Error Sanitization**: `formatGeminiErrorVi` maps upstream HTTP `503`/`429`/`401`/timeouts to clean diagnostics without exposing raw API keys or JSON stack payloads.

## 3. Honest Calibration & Zero-Look-Ahead Policy

- **Closed-Candle Signal Gate (`enforceClosedCandleSignalPolicy`)**: Signals derived from unclosed open candles (`PREVIEW_ONLY`) are downgraded to `WAIT` (`Chờ xác nhận`) and blocked from directional batch publication.
- **Out-of-Sample Calibration (`computeChronologicalOosCalibration`)**: `evaluateCalibratedDecisionGate` never fabricates probabilities when `GEMINI_API_KEY` is unset (`server/productionHardening.test.ts` / `quantumSignals.test.ts`) and reports `NOT_CALIBRATED` with `calibratedWinProbabilityPct: null` whenever closed sample counts are below `< 50`.
