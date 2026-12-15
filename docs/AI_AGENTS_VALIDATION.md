# AI AGENTS VALIDATION — NEXUS-CRYPTO-AI

## 1. Multi-Agent Architecture (15 Agents × 7 Debate Rounds)

Both Express (`server.ts` + `server/geminiHelper.ts`) and Zero-VPS Edge (`cloud/workers/edgeAgentsAndMicrostructure.ts`) execute deterministic 15-agent quantitative analysis (`AG-01` through `AG-15`, including contrarian devil's advocate and Risk Gate Veto) paired with optional Gemini reasoning enhancement:
1. **Round 1–7 Structured Adversarial Debate**: Macro Liquidity, Derivatives OI/Funding, Orderbook Microstructure, Volatility/Hurst Regime, On-Chain/Flow Proxy, Multi-Timeframe Confluence, and Risk Gate Capital Protection.
2. **Streaming Delivery**: `POST /api/agents/analyze/stream` emits granular SSE progress events (`phase`, `stepNumber`, `totalSteps`, `labelVi`/`labelEn`) before closing cleanly with the structured `DebateSession`.

---

## 2. Shared Gemini Capability Registry & Model Governance (`src/engine/geminiRegistry.ts` & `src/engine/debateEngine.ts`)

| Role | Primary Model | Fallback / Gate Model | Location |
|---|---|---|---|
| **Multi-Agent Thesis Synthesis** | `gemini-4-hydrogen` | `gemini-3.5-flash-lite` | `src/engine/geminiRegistry.ts`, `server/geminiHelper.ts`, `cloud/workers/edgeAgentsAndMicrostructure.ts` |
| **Calibrated Decision Gate** | `gemini-decision-1` | Fail-closed (`available: false`, zero synthetic probs) | `src/engine/geminiRegistry.ts`, `server/decisionGateService.ts`, `cloud/workers/edgeAgentsAndMicrostructure.ts` |

- **Unified Registry & Debate Engine**: `src/engine/geminiRegistry.ts` defines canonical model capability slots (`["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-decision-1"]`), verified live via `GET /api/health` (`registryModels`) on both Express and Cloudflare Workers. `src/engine/debateEngine.ts` coordinates the deterministic 7-round adversarial debate flow (`engine.test.ts` Tests 63–64).
- **Verified Repair**: Updated `FALLBACK_GEMINI_MODEL` in `server/geminiHelper.ts` from legacy `gemini-3.0-flash` to `gemini-3.5-flash-lite`, matching `edgeAgentsAndMicrostructure.ts`.
- **Prompt Injection Defense & Sanitization**: Strict JSON response schemas (`responseMimeType: 'application/json'`), control-character/script stripping (`sanitizeAiString`), and length caps before persisting `nexus_debates`.

---

## 3. Fail-Closed Calibration & Honest Degradation

- When `GEMINI_API_KEY` is unset, placeholder, rate-limited, or timed out:
  - Agent Debate explicitly returns `aiEngine: 'LOCAL_QUANT_FALLBACK'` with transparent status copy (`Đang chạy chế độ Định lượng Độc lập`) rather than faking LLM reasoning.
  - `POST /api/ai/decision-gate` returns `{ available: false, reason: '...', tradeViabilityProbPct: null, ... }`—verified in `engine.test.ts` and `cloud/workers/edgeZeroVps.test.ts`.
- **Live Gemini API Verification Note**: Live calls to external Google Gemini endpoints with a real paid `GEMINI_API_KEY` depend on external runtime quota (`NOT VERIFIED` against live billing quota inside automated tests; failover paths, registry wiring, and schema handling are verified cleanly).
