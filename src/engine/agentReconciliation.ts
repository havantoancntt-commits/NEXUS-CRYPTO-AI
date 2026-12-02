import { AgentReport, SignalDirection, TradingSignal } from './types';

export const TOTAL_SYSTEM_AGENTS = 15;

/**
 * Normalizes agent vote counts so agreeingAgents + opposingAgents never exceeds
 * the 15 system agents and stays aligned with Risk Gate veto & actual AgentReports.
 */
export function normalizeAgentVoteCounts(params: {
  finalDirection: SignalDirection;
  riskGateVerdict: TradingSignal['riskGateVerdict'];
  aiAgreeingAgents?: number;
  aiOpposingAgents?: number;
  reports?: AgentReport[];
}): { agreeingAgents: number; opposingAgents: number } {
  const { finalDirection, riskGateVerdict, aiAgreeingAgents, aiOpposingAgents, reports } = params;

  if (finalDirection === 'DATA INSUFFICIENT' || riskGateVerdict === 'TẠM DỪNG PHÂN TÍCH') {
    return { agreeingAgents: 0, opposingAgents: TOTAL_SYSTEM_AGENTS };
  }

  if (finalDirection === 'NO TRADE' || riskGateVerdict === 'KHÔNG GIAO DỊCH') {
    const baseOppose =
      typeof aiOpposingAgents === 'number' && Number.isFinite(aiOpposingAgents)
        ? Math.max(9, Math.min(TOTAL_SYSTEM_AGENTS, Math.round(aiOpposingAgents)))
        : 11;
    return {
      agreeingAgents: TOTAL_SYSTEM_AGENTS - baseOppose,
      opposingAgents: baseOppose,
    };
  }

  if (reports && reports.length > 0) {
    const targetSide = finalDirection === 'LONG' || finalDirection === 'SHORT' ? finalDirection : 'WAIT';
    let agree = 0;
    let oppose = 0;
    for (const r of reports) {
      if (targetSide === 'WAIT') {
        if (r.stance === 'WAIT' || r.stance === 'VETO') agree++;
        else oppose++;
      } else if (r.stance === targetSide) {
        agree++;
      } else {
        oppose++;
      }
    }
    const total = agree + oppose;
    if (total === TOTAL_SYSTEM_AGENTS) {
      return { agreeingAgents: agree, opposingAgents: oppose };
    }
  }

  if (
    typeof aiAgreeingAgents === 'number' &&
    Number.isFinite(aiAgreeingAgents) &&
    typeof aiOpposingAgents === 'number' &&
    Number.isFinite(aiOpposingAgents) &&
    aiAgreeingAgents + aiOpposingAgents > 0
  ) {
    const rawAgree = Math.max(0, aiAgreeingAgents);
    const rawOppose = Math.max(0, aiOpposingAgents);
    const sum = rawAgree + rawOppose;
    const agree = Math.max(0, Math.min(TOTAL_SYSTEM_AGENTS, Math.round((rawAgree / sum) * TOTAL_SYSTEM_AGENTS)));
    return {
      agreeingAgents: agree,
      opposingAgents: TOTAL_SYSTEM_AGENTS - agree,
    };
  }

  if (finalDirection === 'WAIT') {
    return { agreeingAgents: 8, opposingAgents: 7 };
  }
  if (finalDirection === 'HIGH RISK') {
    return { agreeingAgents: 7, opposingAgents: 8 };
  }
  return { agreeingAgents: 10, opposingAgents: 5 };
}

/**
 * Synchronizes supervisory/synthesizing agent reports (Risk Gate, Contrarian,
 * Execution, Final Synthesis) with the final post-AI & post-Risk-Gate signal so
 * the 15-Agent Debate view and Final Signal card never contradict each other.
 */
export function reconcileAgentReportsWithSignal(
  reports: AgentReport[],
  finalSignal: TradingSignal
): AgentReport[] {
  const dir = finalSignal.direction;
  const isVetoed =
    dir === 'NO TRADE' ||
    dir === 'DATA INSUFFICIENT' ||
    finalSignal.riskGateVerdict === 'KHÔNG GIAO DỊCH' ||
    finalSignal.riskGateVerdict === 'TẠM DỪNG PHÂN TÍCH';

  return reports.map((r) => {
    if (r.agentId === 'AGENT_11_RISK_GATE') {
      return {
        ...r,
        stance: isVetoed ? 'VETO' : 'WAIT',
        confidence: isVetoed ? 92 : Math.max(76, r.confidence),
        thesis: `Phán quyết Risk Gate: ${finalSignal.riskGateVerdict}. ${finalSignal.riskGateNotes}`,
      };
    }

    if (r.agentId === 'AGENT_12_CONTRARIAN') {
      const contrarianStance: AgentReport['stance'] =
        dir === 'LONG' ? 'SHORT' : dir === 'SHORT' ? 'LONG' : 'WAIT';
      return {
        ...r,
        stance: contrarianStance,
        thesis: finalSignal.contrarianThesis || r.thesis,
      };
    }

    if (r.agentId === 'AGENT_14_EXECUTION') {
      const execStance: AgentReport['stance'] =
        dir === 'LONG' || dir === 'SHORT' ? dir : 'WAIT';
      const suffix =
        dir === 'NO TRADE' || dir === 'DATA INSUFFICIENT'
          ? ' Tạm khóa lệnh thị trường do Risk Gate / Chất lượng dữ liệu chưa cho phép giao dịch.'
          : dir === 'WAIT'
          ? ' Đứng ngoài chờ kích hoạt xác nhận đa khung trước khi đặt Limit.'
          : dir === 'HIGH RISK'
          ? ' Chỉ khớp Limit phân rã khối lượng nhỏ tại biên Entry Zone do ATR cao.'
          : '';
      return {
        ...r,
        stance: execStance,
        thesis: suffix && !r.thesis.includes(suffix.trim()) ? `${r.thesis}${suffix}` : r.thesis,
      };
    }

    if (r.agentId === 'AGENT_15_SYNTHESIS') {
      const synthStance: AgentReport['stance'] =
        dir === 'LONG' || dir === 'SHORT' ? dir : isVetoed ? 'VETO' : 'WAIT';
      return {
        ...r,
        stance: synthStance,
        confidence: finalSignal.confidenceScore,
        thesis: `Tổng hợp 14 tác nhân độc lập: Quyết định cuối cùng ${dir} (${finalSignal.qualityTier}, Độ tin cậy ${finalSignal.confidenceScore}/100, R:R ${finalSignal.riskReward}) — ${finalSignal.riskGateVerdict}.`,
      };
    }

    return r;
  });
}
