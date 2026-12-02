import { AGENTS_CATALOG } from './agentsCatalog';
import { AgentDefinition, AgentReport } from './types';

export type FocusAgentFilter = 'ALL' | 'RING_1' | 'RING_2' | 'RING_3' | 'RISK_VETO';

export interface FocusAgentEntry {
  definition: AgentDefinition;
  report: AgentReport | null;
}

export interface FocusAnalysisSummary {
  totalReports: number;
  longCount: number;
  shortCount: number;
  waitCount: number;
  vetoCount: number;
  avgConfidence: number;
  dominantStance: 'LONG' | 'SHORT' | 'WAIT' | 'VETO' | 'CHƯA CÓ';
}

export function summarizeAgentReportsForFocus(reports: AgentReport[]): FocusAnalysisSummary {
  if (!reports || reports.length === 0) {
    return {
      totalReports: 0,
      longCount: 0,
      shortCount: 0,
      waitCount: 0,
      vetoCount: 0,
      avgConfidence: 0,
      dominantStance: 'CHƯA CÓ',
    };
  }

  let longCount = 0;
  let shortCount = 0;
  let waitCount = 0;
  let vetoCount = 0;
  let confSum = 0;

  for (const r of reports) {
    confSum += Number.isFinite(r.confidence) ? r.confidence : 0;
    if (r.stance === 'LONG') longCount++;
    else if (r.stance === 'SHORT') shortCount++;
    else if (r.stance === 'VETO') vetoCount++;
    else waitCount++;
  }

  let dominantStance: FocusAnalysisSummary['dominantStance'] = 'WAIT';
  if (vetoCount > 0) dominantStance = 'VETO';
  else if (longCount > shortCount && longCount >= waitCount) dominantStance = 'LONG';
  else if (shortCount > longCount && shortCount >= waitCount) dominantStance = 'SHORT';

  return {
    totalReports: reports.length,
    longCount,
    shortCount,
    waitCount,
    vetoCount,
    avgConfidence: Math.round(confSum / reports.length),
    dominantStance,
  };
}

export function buildFocusAgentEntries(
  reports: AgentReport[],
  filter: FocusAgentFilter = 'ALL'
): FocusAgentEntry[] {
  const byId = new Map<string, AgentReport>();
  for (const r of reports) {
    byId.set(r.agentId, r);
  }

  return AGENTS_CATALOG.filter((def) => {
    const rep = byId.get(def.id) || null;
    if (filter === 'RING_1') return def.ring === 1;
    if (filter === 'RING_2') return def.ring === 2;
    if (filter === 'RING_3') return def.ring === 3;
    if (filter === 'RISK_VETO') {
      return def.hasVetoPower || rep?.stance === 'VETO' || def.category === 'PHẢN BIỆN & RỦI RO';
    }
    return true;
  }).map((definition) => ({
    definition,
    report: byId.get(definition.id) || null,
  }));
}
