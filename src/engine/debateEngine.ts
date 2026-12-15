import {
  AgentReport,
  AnalysisMode,
  DebateRound,
  LiquidityMetrics,
  MacroContextSummary,
  QuantMetrics,
  TechnicalMetrics,
  TradingSignal,
} from './types';

export interface AdversarialDebateInput {
  reports: AgentReport[];
  finalSignal: TradingSignal;
  primaryTech: TechnicalMetrics;
  quant: QuantMetrics;
  liquidity: LiquidityMetrics;
  macroContext?: MacroContextSummary | null;
  onChainConnected?: boolean;
  onChainNote?: string;
  mode?: AnalysisMode;
  existingAiRounds?: DebateRound[];
  now?: number;
}

type ConflictItem = DebateRound['conflicts'][number];

function pickAgent(reports: AgentReport[], code: string): AgentReport | undefined {
  return reports.find((r) => r.agentCode === code);
}

function extractDynamicPairwiseConflicts(input: AdversarialDebateInput): {
  directional: ConflictItem[];
  microstructure: ConflictItem[];
  contrarian: ConflictItem[];
  dataGaps: ConflictItem[];
  riskGate: ConflictItem[];
} {
  const { reports, primaryTech, liquidity, finalSignal, quant, onChainConnected, onChainNote } = input;

  const longAgents = reports.filter((r) => r.stance === 'LONG' && r.agentCode !== 'AG-15');
  const shortAgents = reports.filter((r) => r.stance === 'SHORT' && r.agentCode !== 'AG-15');
  const unavailableAgents = reports.filter((r) => !r.dataAvailable);

  const directional: ConflictItem[] = [];
  if (longAgents.length > 0 && shortAgents.length > 0) {
    const bullLead = [...longAgents].sort((a, b) => b.confidence - a.confidence)[0];
    const bearLead = [...shortAgents].sort((a, b) => b.confidence - a.confidence)[0];
    directional.push({
      topic: `Xung đột phe Giá Lên (${longAgents.length} Agents) vs Phe Giá Xuống (${shortAgents.length} Agents)`,
      sideA: `${bullLead.agentCode} (${bullLead.stance}, ${bullLead.confidence}%): ${bullLead.thesis}`,
      sideB: `${bearLead.agentCode} (${bearLead.stance}, ${bearLead.confidence}%): ${bearLead.thesis}`,
      severity: longAgents.length >= 2 && shortAgents.length >= 2 ? 'CAO' : 'TRUNG BÌNH',
    });
  }

  const ag02 = pickAgent(reports, 'AG-02');
  const ag03 = pickAgent(reports, 'AG-03');
  if (ag02 && ag03 && ag02.stance !== ag03.stance && ag02.stance !== 'WAIT' && ag03.stance !== 'WAIT') {
    directional.push({
      topic: 'Phân kỳ giữa Xu hướng Kỹ thuật (AG-02) và Xác suất Định lượng (AG-03)',
      sideA: `AG-02 (${ag02.stance}): ${ag02.thesis}`,
      sideB: `AG-03 (${ag03.stance}): ${ag03.thesis}`,
      severity: 'CAO',
    });
  }

  const ag04 = pickAgent(reports, 'AG-04');
  const ag05 = pickAgent(reports, 'AG-05');
  const microstructure: ConflictItem[] = [];
  if (ag04 && ag05 && ag04.stance !== ag05.stance) {
    microstructure.push({
      topic: 'Độ lệch Dòng tiền Thanh khoản L2 (AG-04) vs Phái sinh/CVD (AG-05)',
      sideA: `AG-04 (${ag04.stance}): ${ag04.thesis}`,
      sideB: `AG-05 (${ag05.stance}): ${ag05.thesis}`,
      severity: ag04.stance !== 'WAIT' && ag05.stance !== 'WAIT' ? 'CAO' : 'TRUNG BÌNH',
    });
  }
  if (liquidity.trapRisk !== 'THẤP') {
    microstructure.push({
      topic: `Cảnh báo Bẫy Thanh khoản (${liquidity.trapRisk})`,
      sideA: `Quét thanh khoản: ${liquidity.liquiditySweep} tại cấu trúc ${primaryTech.structure}`,
      sideB: 'Động lượng ngắn hạn có nguy cơ bị hấp thụ ngược (Stop-Hunt reversal)',
      severity: 'CAO',
    });
  }

  const ag12 = pickAgent(reports, 'AG-12');
  const contrarian: ConflictItem[] = [];
  if (ag12) {
    const primaryDriver = ag02 || longAgents[0] || shortAgents[0];
    contrarian.push({
      topic: 'Phản biện Ngược chiều (Contrarian Stress-Test)',
      sideA: primaryDriver
        ? `${primaryDriver.agentCode} (${primaryDriver.stance}): ${primaryDriver.thesis}`
        : `Xu hướng khung ${primaryTech.timeframe}: ${primaryTech.structure}`,
      sideB: `AG-12 (${ag12.stance}, ${ag12.confidence}%): ${ag12.thesis}`,
      severity:
        ag12.stance !== 'WAIT' && primaryDriver && ag12.stance !== primaryDriver.stance
          ? 'CAO'
          : 'TRUNG BÌNH',
    });
  }

  const dataGaps: ConflictItem[] = [];
  if (unavailableAgents.length > 0) {
    dataGaps.push({
      topic: `Khoảng trống dữ liệu thực tế (${unavailableAgents.length} nguồn thiếu/ngoại tuyến)`,
      sideA: unavailableAgents.map((a) => `${a.agentCode} (${a.agentName})`).join(', '),
      sideB: 'AG-13 Kiểm toán bắt buộc giảm trọng số và giữ nguyên cờ dataAvailable=false (không suy diễn)',
      severity: unavailableAgents.length >= 2 ? 'CAO' : 'TRUNG BÌNH',
    });
  } else if (onChainConnected === false || !quant.isCalibrated) {
    dataGaps.push({
      topic: 'Độ đầy đủ Hiệu chuẩn OOS & Nguồn On-chain',
      sideA: quant.isCalibrated
        ? `OOS đạt chuẩn (n=${quant.sampleSize})`
        : `Mẫu chưa hiệu chuẩn OOS (n=${quant.sampleSize})`,
      sideB: onChainNote || 'AG-13 chỉ cho phép tính xác suất lịch sử tham khảo, không khẳng định kỳ vọng dương',
      severity: 'TRUNG BÌNH',
    });
  }

  const ag11 = pickAgent(reports, 'AG-11');
  const riskGate: ConflictItem[] = [];
  if (
    finalSignal.riskGateVerdict === 'KHÔNG GIAO DỊCH' ||
    finalSignal.riskGateVerdict === 'HẠ CẤP TÍN HIỆU' ||
    finalSignal.riskGateVerdict === 'CẦN XÁC NHẬN THÊM' ||
    ag11?.stance === 'VETO'
  ) {
    riskGate.push({
      topic: `Cổng Kiểm soát Rủi ro (Risk Gate) can thiệp: ${finalSignal.riskGateVerdict}`,
      sideA: `Đồng thuận ban đầu: ${longAgents.length} LONG / ${shortAgents.length} SHORT`,
      sideB: `AG-11 (${ag11?.stance ?? finalSignal.riskGateVerdict}): ${finalSignal.riskGateNotes}`,
      severity: finalSignal.riskGateVerdict === 'KHÔNG GIAO DỊCH' ? 'CAO' : 'TRUNG BÌNH',
    });
  }

  return { directional, microstructure, contrarian, dataGaps, riskGate };
}

export function synthesizeAdversarialDebateRounds(input: AdversarialDebateInput): DebateRound[] {
  const now = input.now ?? Date.now();
  const { reports, finalSignal, primaryTech, quant, existingAiRounds } = input;
  const conflicts = extractDynamicPairwiseConflicts(input);

  // If Gemini returned >= 7 structured rounds, preserve prose while enriching real conflicts & risk override tracking
  if (Array.isArray(existingAiRounds) && existingAiRounds.length >= 7) {
    return existingAiRounds.slice(0, 7).map((round, idx) => {
      const injectedConflicts: ConflictItem[] =
        round.conflicts && round.conflicts.length > 0
          ? round.conflicts
          : idx === 1
            ? conflicts.directional
            : idx === 2
              ? [...conflicts.microstructure, ...conflicts.contrarian].slice(0, 3)
              : idx === 3
                ? conflicts.dataGaps
                : idx === 5
                  ? conflicts.riskGate
                  : [];
      return {
        ...round,
        roundNumber: idx + 1,
        conflicts: injectedConflicts,
      };
    });
  }

  const byCode = (code: string, fallbackIdx: number): AgentReport =>
    pickAgent(reports, code) ??
    reports[fallbackIdx] ?? {
      agentId: 'AGENT_01_MARKET_INTEL',
      agentCode: code,
      agentName: code,
      stance: 'WAIT',
      confidence: 50,
      thesis: 'Không đủ dữ liệu cho tác nhân này.',
      evidence: [],
      counterEvidence: [],
      invalidationCondition: 'N/A',
      dataAvailable: false,
    };

  const ag01 = byCode('AG-01', 0);
  const ag02 = byCode('AG-02', 1);
  const ag03 = byCode('AG-03', 2);
  const ag04 = byCode('AG-04', 3);
  const ag05 = byCode('AG-05', 4);
  const ag06 = byCode('AG-06', 5);
  const ag07 = byCode('AG-07', 6);
  const ag08 = byCode('AG-08', 7);
  const ag09 = byCode('AG-09', 8);
  const ag10 = byCode('AG-10', 9);
  const ag12 = byCode('AG-12', 10);
  const ag13 = byCode('AG-13', 11);
  const ag14 = byCode('AG-14', 12);
  const ag11 = byCode('AG-11', 13);
  const ag15 = byCode('AG-15', 14);

  const isRiskOverridden =
    finalSignal.riskGateVerdict === 'KHÔNG GIAO DỊCH' ||
    finalSignal.riskGateVerdict === 'HẠ CẤP TÍN HIỆU' ||
    finalSignal.riskGateVerdict === 'CẦN XÁC NHẬN THÊM' ||
    finalSignal.direction === 'WAIT' ||
    finalSignal.direction === 'NO TRADE';

  const preliminaryDirectionalBias =
    ag02.stance === 'LONG' || ag02.stance === 'SHORT'
      ? ag02.stance
      : ag04.stance === 'LONG' || ag04.stance === 'SHORT'
        ? ag04.stance
        : 'WAIT';

  const biasFlippedByGate =
    (preliminaryDirectionalBias === 'LONG' || preliminaryDirectionalBias === 'SHORT') &&
    finalSignal.direction !== preliminaryDirectionalBias;

  return [
    {
      roundNumber: 1,
      titleVi: 'Vòng 1 — Kiểm toán Dữ liệu & Tình báo Đa tầng',
      timestamp: now,
      participants: ['AG-01', 'AG-06', 'AG-07', 'AG-08', 'AG-10'],
      summary: `Kiểm tra độ tươi (${finalSignal.dataFreshnessSec}s), độ đầy đủ (${finalSignal.dataCompletenessPct}%) và phân tách rõ các nguồn thiếu dữ liệu trước khi suy luận.`,
      conflicts: conflicts.dataGaps,
      entries: [ag01, ag06, ag07, ag08, ag10].map((r) => ({
        agentCode: r.agentCode,
        agentName: r.agentName,
        action: r.stance,
        argument: r.dataAvailable ? r.thesis : `[DATA_GAP] ${r.thesis}`,
      })),
    },
    {
      roundNumber: 2,
      titleVi: 'Vòng 2 — Kỹ thuật Đa khung vs Xác suất Định lượng',
      timestamp: now + 1,
      participants: ['AG-02', 'AG-03', 'AG-09'],
      summary: `AG-02 (${ag02.stance}, TrendScore=${primaryTech.trendScore}) đối chiếu AG-03 (${ag03.stance}, Bull=${quant.historicalBullContinuationProb}% / Bear=${quant.historicalBearContinuationProb}%, n=${quant.sampleSize}).`,
      conflicts: conflicts.directional,
      entries: [ag02, ag03, ag09].map((r) => ({
        agentCode: r.agentCode,
        agentName: r.agentName,
        action: r.stance,
        argument: `${r.thesis} Vô hiệu: ${r.invalidationCondition}`,
      })),
    },
    {
      roundNumber: 3,
      titleVi: 'Vòng 3 — Thanh khoản SMC, Sổ lệnh L2 & Phái sinh CVD',
      timestamp: now + 2,
      participants: ['AG-04', 'AG-05'],
      summary: `Đối chiếu tường thanh khoản L2 (${ag04.stance}) với áp lực Funding/OI/CVD Spot-Perp (${ag05.stance}).`,
      conflicts: conflicts.microstructure,
      entries: [ag04, ag05].map((r) => ({
        agentCode: r.agentCode,
        agentName: r.agentName,
        action: r.stance,
        argument: r.thesis,
      })),
    },
    {
      roundNumber: 4,
      titleVi: 'Vòng 4 — Đối chất Phản biện Ngược chiều (Contrarian)',
      timestamp: now + 3,
      participants: ['AG-12', 'AG-02', 'AG-04'],
      summary: `Contrarian AG-12 (${ag12.stance}, ${ag12.confidence}%) tấn công giả thuyết chính để lộ bẫy Stop-Hunt và vùng vô hiệu hóa.`,
      conflicts: conflicts.contrarian,
      entries: [
        {
          agentCode: ag12.agentCode,
          agentName: ag12.agentName,
          action: ag12.stance,
          argument: ag12.thesis,
        },
        {
          agentCode: ag02.agentCode,
          agentName: ag02.agentName,
          action: ag02.stance,
          argument: `Phản hồi AG-12: Giữ cấu trúc ${primaryTech.structure}; chỉ hủy luận điểm khi ${ag02.invalidationCondition}`,
        },
      ],
    },
    {
      roundNumber: 5,
      titleVi: 'Vòng 5 — Kiểm toán Chiến lược & Tối ưu Thực thi',
      timestamp: now + 4,
      participants: ['AG-13', 'AG-14'],
      summary: `AG-13 kiểm tra hiệu chuẩn OOS (${quant.isCalibrated ? 'CALIBRATED' : 'NOT_CALIBRATED'}) & chi phí R:R ròng (${finalSignal.netRiskReward ?? finalSignal.riskReward}:1); AG-14 rà soát Entry Zone.`,
      conflicts: [],
      entries: [
        {
          agentCode: ag13.agentCode,
          agentName: ag13.agentName,
          action: ag13.stance,
          argument: ag13.thesis,
          changedPosition: !quant.isCalibrated && ag13.stance === 'WAIT',
          changeReason: !quant.isCalibrated
            ? 'Giữ thái độ thận trọng vì mô hình chưa có đủ mẫu OOS hiệu chuẩn.'
            : undefined,
        },
        {
          agentCode: ag14.agentCode,
          agentName: ag14.agentName,
          action: ag14.stance,
          argument: ag14.thesis,
          changedPosition: biasFlippedByGate,
          changeReason: biasFlippedByGate
            ? `Điều chỉnh từ ${preliminaryDirectionalBias} sang ${finalSignal.direction} theo kiểm soát rủi ro và chất lượng thực thi.`
            : undefined,
        },
      ],
    },
    {
      roundNumber: 6,
      titleVi: 'Vòng 6 — Cổng Kiểm soát Rủi ro Tối cao (Risk Gate)',
      timestamp: now + 5,
      participants: ['AG-11'],
      summary: `Risk Management Agent (AG-11) áp dụng quyền phủ quyết: ${finalSignal.riskGateVerdict}.`,
      conflicts: conflicts.riskGate,
      entries: [
        {
          agentCode: 'AG-11',
          agentName: ag11.agentName,
          action: finalSignal.riskGateVerdict,
          argument: finalSignal.riskGateNotes,
          changedPosition: isRiskOverridden,
          changeReason: isRiskOverridden
            ? `Risk Gate áp dụng kỷ luật bảo toàn vốn (${finalSignal.riskGateVerdict}) lên toàn bộ 14 Agents.`
            : undefined,
        },
      ],
    },
    {
      roundNumber: 7,
      titleVi: 'Vòng 7 — Kết luận Tổng chỉ huy & Hiệu chuẩn Cuối cùng',
      timestamp: now + 6,
      participants: ['AG-15'],
      summary: `Tổng hợp 15 Agents: ${finalSignal.direction} | Tin cậy ${finalSignal.confidenceScore}/100 (${finalSignal.qualityTier}) | Net R:R ${finalSignal.netRiskReward ?? finalSignal.riskReward}:1 | Đồng thuận ${finalSignal.agreeingAgents} vs Phản đối ${finalSignal.opposingAgents}.`,
      conflicts: [],
      entries: [
        {
          agentCode: 'AG-15',
          agentName: ag15.agentName,
          action: finalSignal.direction,
          argument: `${finalSignal.mainThesis} (${finalSignal.calibrationNotice})`,
          changedPosition: biasFlippedByGate,
          changeReason: biasFlippedByGate
            ? `Tổng chỉ huy hạ vị thế từ ${preliminaryDirectionalBias} xuống ${finalSignal.direction} để tuân thủ Risk Gate (${finalSignal.riskGateVerdict}).`
            : undefined,
        },
      ],
    },
  ];
}
