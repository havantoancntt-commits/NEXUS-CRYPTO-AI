# AI AGENT VALIDATION REPORT — NEXUS-CRYPTO-AI

**Validation Verdict:** **LOCAL LOGIC, REGISTRY, SAFETY & STREAMING PASS / LIVE PAID QUOTA `BLOCKED_EXTERNAL_ACCESS`**

---

## 1. Multi-Agent Architecture (15 Specialized Agents × 7 Debate Rounds)

NEXUS-CRYPTO-AI runs a deterministic 15-agent quantitative ensemble (`AG-01` through `AG-15`, including an adversarial devil's advocate and Risk Gate Veto) coupled with optional Gemini structured reasoning across identical contracts on Node (`server/agentsOrchestrator.ts`, `server/geminiHelper.ts`) and Cloudflare Edge (`cloud/workers/edgeAgentsAndMicrostructure.ts`):
- **7-Round Structured Debate (`src/engine/debateEngine.ts`)**:
  1. Macro Liquidity & Cross-Market Regime
  2. Derivatives OI, Funding & Basis Crowding
  3. Orderbook Depth & Microstructure Imbalance
  4. Volatility, Hurst Exponent & Entropy Regime
  5. On-Chain / Network Stress & ETF Flow Context
  6. Multi-Timeframe Quantitative Confluence
  7. Risk Gate Veto & Capital Sizing Constraint
- **Streaming Progress Delivery**: `POST /api/agents/analyze/stream` emits incremental SSE phase updates (`phase`, `stepNumber`, `totalSteps`, `labelVi`/`labelEn`) before terminating cleanly with the structured `DebateSession` payload.

---

## 2. Canonical Gemini Model Registry (`src/engine/geminiRegistry.ts`)

| Registry Role | Model Identifier | Fallback / Fail-Closed Posture | Verified Endpoints |
|---|---|---|---|
| **Primary Reasoning & Debate Synthesis** | `gemini-4-hydrogen` | Steps down to `gemini-3.5-flash-lite` or `LOCAL_QUANT_FALLBACK` | `GET /api/health`, `GET /api/health/ready`, `POST /api/agents/analyze/stream` |
| **Fast Lightweight Fallback** | `gemini-3.5-flash-lite` | Degrades cleanly to deterministic local quant ensemble | `server/geminiHelper.ts`, `cloud/workers/edgeAgentsAndMicrostructure.ts` |
| **Calibrated Execution Decision Gate** | `gemini-decision-1` | Fail-closed (`available: false`, `tradeViabilityProbPct: null`) without fabricated probabilities | `server/decisionGateService.ts`, `POST /api/ai/decision-gate` |

Live runtime spot-check against `http://localhost:3000/api/health/ready` confirmed `geminiConfigured: true` and all three canonical model slots populated in `aiModelRegistry.models`, with circuit breaker telemetry initialized cleanly (`circuitOpen: false`, `consecutiveFailures: 0`).

---

## 3. Prompt Safety, Sanitization & Fail-Closed Guarantees

- **Strict Schema Constraints & Output Sanitization**: External LLM completions enforce structured JSON output (`responseMimeType: 'application/json'`) and pass through `sanitizeAiString` + bounded length caps before entering client state or `nexus_debates`.
- **Circuit Breaker & Timeout Protection**: Calls respect configurable `GEMINI_REQUEST_TIMEOUT_MS` (`28000ms` default in `.env.example`) and trip an isolated AI circuit breaker on repeated upstream failures rather than blocking trading or UI views.
- **No Fake Intelligence**: When `GEMINI_API_KEY` is missing, placeholder, rate-limited, or timed out, debate sessions tag `aiEngine: 'LOCAL_QUANT_FALLBACK'` (`Đang chạy chế độ Định lượng Độc lập`) and the calibrated decision gate explicitly refuses to synthesize synthetic win probabilities.

---

## 4. Verification Summary

- **`src/engine/engine.test.ts` (`88/88 PASS`)**: Tests `63`–`64` validate `geminiRegistry.ts` canonical model definitions and 7-round `debateEngine.ts` parity.
- **`cloud/workers/edgeZeroVps.test.ts` (`9/9 PASS`)**: Test `9` confirms Edge parity on `aiModelRegistry` `/api/health` exposure and fail-closed `gemini-decision-1` behavior.
- **External Quota Disclosure (`BLOCKED_EXTERNAL_ACCESS`)**: Live billed calls to external Google Gemini API endpoints with a production `GEMINI_API_KEY` depend on external cloud secrets/billing quota and were not charged inside automated tests.
