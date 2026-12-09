# 15 AI Agents, Calibration & Circuit Breaker Architecture

## 1. Bounded Execution & Failure Isolation

- **Per-Call Timeouts & Cooldown Circuit Breaker (`server/geminiHelper.ts`)**:
  - Gemini model calls use bounded timeouts and exponential fallback across model aliases (`generateContentWithRetryFallback`, `generateContentStreamWithRetryFallback`, `fetchGroundedMacroContext`).
  - After 4 consecutive Gemini failures, the circuit breaker trips open for 60 seconds (`getGeminiCircuitStatus()`), immediately shedding external AI wait latency until recovery.
- **Orchestrator Isolation (`server/agentsOrchestrator.ts`)**:
  - Grounded macro context (`12.5s` cap) and calibrated decision gate (`10s` cap) execute behind `withPromiseTimeout().catch(...)` boundaries so upstream Gemini timeouts never crash multi-agent debate or signal synthesis.
  - Every debate context explicitly stamps `dataProvenance` metadata (live price, market quality status, freshness, candle count).

## 2. Honest Calibration & Zero-Look-Ahead Signals

- Closed-candle enforcement (`enforceClosedCandleSignalPolicy` in `server/storage.ts`): open-candle `PREVIEW_ONLY` signals are downgraded to `WAIT` / `Chờ xác nhận` and never batch-published as directional entries.
- Out-of-sample chronological probability calibration (`computeChronologicalOosCalibration`) reports `NOT_CALIBRATED` with `calibratedWinProbabilityPct: null` whenever verified sample size is below institutional minimums (`< 50` closed signals).
- Uncalibrated candidates cannot claim `S4` tier or fabricated win rates.
