import { CalibratedDecisionGateResult } from '../src/engine/types';
import {
  recordSharedGeminiModelOutcome,
  updateSharedGeminiRegistryConfig,
} from '../src/engine/geminiRegistry';
import { formatGeminiErrorVi, getDecisionsGeminiClient } from './geminiHelper';

const TRAP_RISK_RUBRIC = [
  'Low trap risk: balanced L2 orderbook liquidity, organic spot accumulation, and no stop-hunt or spoofing evidence.',
  'Moderate caution: mild orderflow divergence, elevated funding, or thin nearby liquidity clusters.',
  'High sweep risk: recent stop-hunt wick or skewed L2 liquidation cluster close to spot price.',
  'Severe manipulation risk: high spoofing score, crossed/anomalous venue spread, or extreme crowded leverage.',
];

export async function evaluateCalibratedDecisionGate(
  marketSnapshotPayload: Record<string, unknown>
): Promise<CalibratedDecisionGateResult> {
  const evaluatedAt = Date.now();
  const decisionsAi = getDecisionsGeminiClient();
  updateSharedGeminiRegistryConfig(Boolean(decisionsAi));

  if (!decisionsAi) {
    return {
      available: false,
      model: null,
      evaluatedAt,
      reason: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ để chạy Gemini Decisions API (gemini-decision-1).',
      tradeViabilityProbPct: null,
      tradeViabilityConfidencePct: null,
      macroRegime: null,
      trapRiskScoreNormalizedPct: null,
      executionPosture: null,
      executionPostureConfidencePct: null,
    };
  }

  const started = Date.now();
  try {
    const serialized = JSON.stringify(marketSnapshotPayload);
    const result = await decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: [
        {
          type: 'text',
          text: `Institutional quantitative market & microstructure snapshot (JSON):\n${serialized}`,
        },
      ],
      questions: {
        trade_viability: {
          type: 'noul',
          instructions:
            'Given net risk-reward after costs, candle confirmation status, cross-exchange liquidity, and microstructure, is a directional trade structurally viable right now?',
          criteria: {
            true_description:
              'Confirmed closed-candle setup with positive net risk-reward, aligned momentum or clean sweep absorption, and no fatal data errors.',
            false_description:
              'Unconfirmed preview candle, poor net risk-reward, severe conflicting signals, extreme volatility risk, or Risk Gate veto.',
          },
        },
        macro_regime: {
          type: 'choice',
          instructions: 'Which institutional market regime best matches the current quantitative and macro snapshot?',
          criteria: {
            defensive_chop: 'Mean-reverting high-entropy chop, conflicting timeframes, or thin directional edge.',
            neutral_rotation: 'Balanced rotation with moderate volatility and mixed spot/perp leadership.',
            risk_off_shock: 'Broad selloff pressure, negative macro/ETF flow, or systemic drawdown stress.',
            risk_on_expansion: 'Persistent trending regime with spot accumulation and healthy liquidity depth.',
          },
        },
        trap_manipulation_risk: {
          type: 'score',
          instructions: 'Rate the immediate liquidity trap, stop-hunt sweep, and L2 spoofing risk on the rubric.',
          criteria: TRAP_RISK_RUBRIC,
        },
        execution_posture: {
          type: 'choice',
          instructions: 'What is the most disciplined institutional execution posture given current calibration and risk?',
          criteria: {
            execute_scaled: 'Enter via limit/TWAP tranches strictly inside verified stop-loss budget.',
            stand_aside: 'Do not deploy capital; preserve equity due to negative edge, unconfirmed bars, or risk veto.',
            wait_confirmation: 'Wait for candle close confirmation or L2 liquidity absorption before entry.',
          },
        },
      },
    });

    const answers = result.answers;
    if (!answers) {
      const latencyMs = Date.now() - started;
      recordSharedGeminiModelOutcome({
        model: 'gemini-decision-1',
        ok: false,
        latencyMs,
        error: 'Decisions API returned empty answers (safety or feedback filter)',
      });
      return {
        available: false,
        model: 'gemini-decision-1',
        evaluatedAt,
        latencyMs,
        reason: 'Decisions API không trả về kết quả đánh giá (prompt_feedback hoặc safety filter).',
        tradeViabilityProbPct: null,
        tradeViabilityConfidencePct: null,
        macroRegime: null,
        trapRiskScoreNormalizedPct: null,
        executionPosture: null,
        executionPostureConfidencePct: null,
      };
    }

    const latencyMs = Date.now() - started;
    recordSharedGeminiModelOutcome({
      model: 'gemini-decision-1',
      ok: true,
      latencyMs,
    });

    const viability = answers.trade_viability;
    const regime = answers.macro_regime;
    const trap = answers.trap_manipulation_risk;
    const posture = answers.execution_posture;

    const macroProbs: Record<string, number> | undefined =
      regime?.type === 'choice' && regime.probabilities
        ? Object.fromEntries(
            Object.entries(regime.probabilities).map(([k, v]) => [k, Number((Number(v) * 100).toFixed(1))])
          )
        : undefined;

    let trapTopLabel: string | null = null;
    if (trap?.type === 'score' && trap.probabilities) {
      const topIdx = Object.entries(trap.probabilities).sort(([, a], [, b]) => Number(b) - Number(a))[0]?.[0];
      if (topIdx && trap.legend?.[topIdx]) {
        trapTopLabel = trap.legend[topIdx];
      }
    }

    return {
      available: true,
      model: 'gemini-decision-1',
      evaluatedAt,
      latencyMs,
      tradeViabilityProbPct:
        viability?.type === 'noul' ? Number((viability.noul * 100).toFixed(1)) : null,
      tradeViabilityConfidencePct:
        viability?.type === 'noul' ? Number((viability.confidence * 100).toFixed(1)) : null,
      macroRegime: regime?.type === 'choice' ? regime.choice : null,
      macroRegimeProbabilities: macroProbs,
      trapRiskScoreNormalizedPct:
        trap?.type === 'score'
          ? Number(((trap.score / Math.max(1, TRAP_RISK_RUBRIC.length - 1)) * 100).toFixed(1))
          : null,
      trapRiskLevelLabel: trapTopLabel,
      executionPosture: posture?.type === 'choice' ? posture.choice : null,
      executionPostureConfidencePct:
        posture?.type === 'choice' ? Number((posture.confidence * 100).toFixed(1)) : null,
      zeroOutputTokensVerified: true,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    recordSharedGeminiModelOutcome({
      model: 'gemini-decision-1',
      ok: false,
      latencyMs,
      error: err,
    });
    return {
      available: false,
      model: 'gemini-decision-1',
      evaluatedAt,
      latencyMs,
      reason: formatGeminiErrorVi(err),
      tradeViabilityProbPct: null,
      tradeViabilityConfidencePct: null,
      macroRegime: null,
      trapRiskScoreNormalizedPct: null,
      executionPosture: null,
      executionPostureConfidencePct: null,
    };
  }
}
