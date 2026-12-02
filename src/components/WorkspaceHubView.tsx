import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Bell,
  BrainCircuit,
  Calculator,
  CandlestickChart,
  Cpu,
  Database,
  Eye,
  EyeOff,
  Focus,
  Lock,
  Network,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { PaperAccountSummary } from '../engine/paperTrading';
import {
  analyzePortfolioRisk,
  calculatePositionSizing,
  PortfolioRiskSummary,
} from '../engine/portfolio';
import {
  buildFocusAgentEntries,
  FocusAgentFilter,
  summarizeAgentReportsForFocus,
} from '../engine/workspaceFocus';
import {
  AgentReport,
  AlertEvent,
  DataSourceHealth,
  DebateSession,
  GlobalMarketOverview,
  NewsItem,
  PaperAccountState,
  PaperOrderType,
  PortfolioPosition,
  PriceAlertCondition,
  PriceAlertRule,
  ScannerRow,
} from '../engine/types';
import {
  formatCompactUsd,
  formatDateOnlyVi,
  formatDurationVi,
  formatPrice,
  formatShortDateTimeVi,
  toDateInputValue,
} from '../utils/format';
import { BrowserPushPermission } from '../utils/notifications';
import { PaperOrderDraft, PaperTradingView } from './PaperTradingView';
import { PortfolioAllocationChart } from './PortfolioAllocationChart';
import { PortfolioRiskRadarChart } from './PortfolioRiskRadarChart';
import { PriceAlertDraft, PriceAlertsManagerView } from './PriceAlertsManagerView';
import { Workspace3D } from './Workspace3D';
import { WorkspaceSystemicCorrelationView } from './WorkspaceSystemicCorrelationView';

interface WorkspaceHubViewProps {
  agentReports: AgentReport[];
  latestDebate?: DebateSession | null;
  isRunningDebate: boolean;
  global: GlobalMarketOverview | null;
  sourcesHealth: DataSourceHealth[];
  news: NewsItem[];
  alerts: AlertEvent[];
  positions: PortfolioPosition[];
  accountEquityUsd: number;
  priceMap: Record<string, number>;
  riskSummary: PortfolioRiskSummary | null;
  paperAccount: PaperAccountState;
  paperSummary: PaperAccountSummary;
  scannerRows: ScannerRow[];
  paperDraft?: PaperOrderDraft | null;
  priceAlertRules: PriceAlertRule[];
  priceAlertDraft?: PriceAlertDraft | null;
  pushPermission: BrowserPushPermission;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onRequestPushPermission: () => Promise<void>;
  onSendTestPush: () => void;
  onClearPriceAlertDraft?: () => void;
  onCreatePriceAlert: (payload: {
    symbol: string;
    condition: PriceAlertCondition;
    targetPrice?: number;
    zoneMin?: number;
    zoneMax?: number;
    note?: string;
    suggestedSide?: 'LONG' | 'SHORT';
    repeatMode: 'ONCE' | 'RECURRING';
    pushEnabled: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdatePriceAlert: (
    id: string,
    patch: { status?: 'ACTIVE' | 'PAUSED'; pushEnabled?: boolean; repeatMode?: 'ONCE' | 'RECURRING' }
  ) => Promise<void>;
  onDeletePriceAlert: (id: string) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  onClearReadAlerts: () => Promise<void>;
  onOpenCoin: (symbol: string) => void;
  onOpenPaperTrade: (draft: PaperOrderDraft) => void;
  requestedSubTab?: '3d' | 'portfolio' | 'correlation' | 'paper' | 'data' | 'alerts';
  onSubTabChange?: (tab: '3d' | 'portfolio' | 'correlation' | 'paper' | 'data' | 'alerts') => void;
  onClearPaperDraft?: () => void;
  onPlacePaperOrder: (payload: {
    symbol: string;
    side: 'LONG' | 'SHORT';
    orderType: PaperOrderType;
    leverage: number;
    quantity: number;
    limitPrice?: number;
    stopLoss: number;
    takeProfit1?: number;
    takeProfit2: number;
    trailingStopPct?: number;
    autoBreakeven: boolean;
    signalId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onModifyPaperOrder: (
    orderId: string,
    patch: { stopLoss?: number; takeProfit2?: number; trailingStopPct?: number; autoBreakeven?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  onCloseOrCancelPaperOrder: (orderId: string) => Promise<{ ok: boolean; error?: string }>;
  onResetPaperAccount: (initialBalanceUsd: number) => Promise<void>;
  onAckAlerts: (id?: string) => void;
  onAddPosition: (pos: Omit<PortfolioPosition, 'id' | 'openedAt'>, equity?: number) => Promise<void>;
  onDeletePosition: (id: string) => Promise<void>;
}

export const WorkspaceHubView: React.FC<WorkspaceHubViewProps> = ({
  agentReports,
  latestDebate,
  isRunningDebate,
  global,
  sourcesHealth,
  news,
  alerts,
  positions,
  accountEquityUsd,
  priceMap,
  riskSummary,
  paperAccount,
  paperSummary,
  scannerRows,
  paperDraft,
  priceAlertRules,
  priceAlertDraft,
  pushPermission,
  soundEnabled,
  onToggleSound,
  onRequestPushPermission,
  onSendTestPush,
  onClearPriceAlertDraft,
  onCreatePriceAlert,
  onUpdatePriceAlert,
  onDeletePriceAlert,
  onDeleteAlert,
  onClearReadAlerts,
  onOpenCoin,
  onOpenPaperTrade,
  requestedSubTab,
  onSubTabChange,
  onClearPaperDraft,
  onPlacePaperOrder,
  onModifyPaperOrder,
  onCloseOrCancelPaperOrder,
  onResetPaperAccount,
  onAckAlerts,
  onAddPosition,
  onDeletePosition,
}) => {
  const [subTab, setSubTab] = useState<'3d' | 'portfolio' | 'correlation' | 'paper' | 'data' | 'alerts'>(
    paperDraft ? 'paper' : priceAlertDraft ? 'alerts' : requestedSubTab || '3d'
  );
  const [focusMode, setFocusMode] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('nexus_workspace_focus_mode') === '1';
    } catch {
      return false;
    }
  });
  const [focusAgentFilter, setFocusAgentFilter] = useState<FocusAgentFilter>('ALL');

  const toggleFocusMode = (next?: boolean) => {
    setFocusMode((prev) => {
      const target = typeof next === 'boolean' ? next : !prev;
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem('nexus_workspace_focus_mode', target ? '1' : '0');
        }
      } catch {
        // Ignore storage restrictions
      }
      return target;
    });
  };

  useEffect(() => {
    if (paperDraft) {
      setSubTab('paper');
    } else if (priceAlertDraft) {
      setSubTab('alerts');
    } else if (requestedSubTab) {
      setSubTab(requestedSubTab);
    }
  }, [paperDraft, priceAlertDraft, requestedSubTab]);

  const focusSummary = useMemo(() => summarizeAgentReportsForFocus(agentReports), [agentReports]);
  const focusEntries = useMemo(
    () => buildFocusAgentEntries(agentReports, focusAgentFilter),
    [agentReports, focusAgentFilter]
  );

  // Position Sizer state
  const [calcEquity, setCalcEquity] = useState(accountEquityUsd || 10000);
  const [calcRiskPct, setCalcRiskPct] = useState(1.5);
  const [calcEntry, setCalcEntry] = useState(60000);
  const [calcSl, setCalcSl] = useState(58500);
  const [calcTp, setCalcTp] = useState(63500);
  const [calcLev, setCalcLev] = useState(3);
  const [calcSide, setCalcSide] = useState<'LONG' | 'SHORT'>('LONG');

  // Add Position state
  const [newSym, setNewSym] = useState('BTCUSDT');
  const [newSide, setNewSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [newEntry, setNewEntry] = useState('60000');
  const [newQty, setNewQty] = useState('0.1');
  const [newLev, setNewLev] = useState('2');
  const [newSl, setNewSl] = useState('58000');
  const [newOpenedDate, setNewOpenedDate] = useState(() => toDateInputValue(Date.now()));

  const sizing = useMemo(
    () =>
      calculatePositionSizing({
        accountEquityUsd: calcEquity,
        riskPerTradePct: calcRiskPct,
        entryPrice: calcEntry,
        stopLossPrice: calcSl,
        takeProfitPrice: calcTp,
        leverage: calcLev,
        side: calcSide,
      }),
    [calcEquity, calcRiskPct, calcEntry, calcSl, calcTp, calcLev, calcSide]
  );

  const liveRiskSummary = useMemo(
    () =>
      positions.length > 0
        ? analyzePortfolioRisk(positions, priceMap, accountEquityUsd || calcEquity)
        : riskSummary,
    [positions, priceMap, accountEquityUsd, calcEquity, riskSummary]
  );

  const handleAddPos = async (e: React.FormEvent) => {
    e.preventDefault();
    let openedAt = Date.now();
    if (newOpenedDate && /^\d{4}-\d{2}-\d{2}$/.test(newOpenedDate)) {
      const todayVal = toDateInputValue(Date.now());
      if (newOpenedDate !== todayVal) {
        const [y, m, d] = newOpenedDate.split('-').map(Number);
        openedAt = new Date(y, m - 1, d, 9, 0, 0).getTime();
      }
    }
    await onAddPosition(
      {
        symbol: newSym.toUpperCase(),
        side: newSide,
        entryPrice: Number(newEntry),
        quantity: Number(newQty),
        leverage: Number(newLev),
        stopLoss: Number(newSl),
        takeProfit: Number(newEntry) * (newSide === 'LONG' ? 1.08 : 0.92),
        openedAt,
      } as Omit<PortfolioPosition, 'id' | 'openedAt'> & { openedAt: number },
      calcEquity
    );
  };

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-stone-100">Workspace — Chỉ huy 3D, Rủi ro Danh mục &amp; Hệ thống</h2>
          <p className="text-xs text-stone-400">
            Trung tâm tương tác 3D/2D, Quản trị Danh mục, Dữ liệu On-chain/Tin tức và Cảnh báo Bảo mật
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto max-w-full min-w-0">
          <button
            type="button"
            data-testid="workspace-focus-toggle"
            aria-pressed={focusMode}
            onClick={() => toggleFocusMode()}
            className={`nexus-pressable inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors min-h-[38px] shrink-0 whitespace-nowrap ${
              focusMode
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 shadow-sm'
                : 'border-stone-700 bg-[#12100E] text-stone-200 hover:border-amber-500/50 hover:text-amber-200'
            }`}
          >
            {focusMode ? <Eye className="w-3.5 h-3.5" /> : <Focus className="w-3.5 h-3.5 text-amber-400" />}
            <span>{focusMode ? 'Đang bật: Chế độ tập trung' : 'Chế độ tập trung'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1 w-full sm:w-auto max-w-full min-w-0 rounded-lg border border-stone-800 bg-[#12100E] p-1">
            {[
              { id: '3d' as const, label: focusMode ? 'Phân tích AI (Tập trung)' : 'Lõi 3D / 2D', icon: Cpu },
              {
                id: 'paper' as const,
                label: `Mô phỏng (${paperSummary.openCount + paperSummary.pendingCount})`,
                icon: CandlestickChart,
              },
              { id: 'portfolio' as const, label: 'Danh mục & Rủi ro', icon: Calculator },
              { id: 'correlation' as const, label: 'Ma trận Tương quan', icon: Network },
              { id: 'data' as const, label: 'On-chain & Tin tức', icon: Database },
              {
                id: 'alerts' as const,
                label: `Cảnh báo (${alerts.filter((a) => !a.acknowledged).length})`,
                icon: Bell,
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`workspace-subtab-${t.id}`}
                onClick={() => {
                  setSubTab(t.id);
                  onSubTabChange?.(t.id);
                }}
                className={`relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap min-h-[36px] transition-colors ${
                  subTab === t.id ? 'text-amber-200 font-semibold' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {subTab === t.id && (
                  <motion.span
                    layoutId="workspace-subtab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-md bg-amber-500/20 border border-amber-400/45"
                  />
                )}
                <t.icon className="relative z-10 w-3.5 h-3.5" />
                <span className="relative z-10">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {focusMode && (
        <div
          data-testid="workspace-focus-banner"
          className="rounded-xl border border-amber-500/35 bg-amber-950/20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 text-amber-100">
            <EyeOff className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Chế độ tập trung AI đang bật:</strong> Đã ẩn các biểu đồ trực quan phụ trợ (Lõi 3D/2D, Biểu đồ Phân bổ &amp; Radar Rủi ro) để mở rộng không gian đọc phân tích chuyên sâu.
            </span>
          </div>
          <button
            type="button"
            onClick={() => toggleFocusMode(false)}
            className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/20 whitespace-nowrap"
          >
            Hiện lại toàn bộ biểu đồ
          </button>
        </div>
      )}

      {subTab === '3d' && !focusMode && (
        <Workspace3D agentReports={agentReports} isRunningDebate={isRunningDebate} />
      )}

      {subTab === '3d' && focusMode && (
        <div data-testid="workspace-ai-focus-panel" className="space-y-4">
          {/* Executive AI Synthesis & Consensus Card */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
              <div className="flex items-center gap-2.5">
                <BrainCircuit className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <h3 className="text-base font-bold text-stone-100">
                    Không gian Phân tích Chuyên sâu 15 AI Agents
                    {latestDebate ? ` · ${latestDebate.symbol} (${latestDebate.timeframe})` : ''}
                  </h3>
                  <p className="text-xs text-stone-400">
                    {latestDebate
                      ? `Phiên cập nhật ${formatShortDateTimeVi(latestDebate.completedAt)} · ${latestDebate.aiStatusMessage}`
                      : 'Chế độ tập trung ưu tiên hiển thị lập luận, bằng chứng định lượng và phản biện của hội đồng AI.'}
                  </p>
                </div>
              </div>

              {latestDebate && (
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                  <span
                    className={`rounded-md border px-2.5 py-1 font-bold ${
                      latestDebate.finalSignal.direction === 'LONG'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : latestDebate.finalSignal.direction === 'SHORT'
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {latestDebate.finalSignal.direction} ({latestDebate.finalSignal.qualityTier})
                  </span>
                  <span className="rounded-md border border-stone-700 bg-[#0A0908] px-2.5 py-1 text-amber-300">
                    Tin cậy: {latestDebate.finalSignal.confidenceScore}/100
                  </span>
                  <span className="rounded-md border border-stone-700 bg-[#0A0908] px-2.5 py-1 text-stone-200">
                    {latestDebate.finalSignal.riskGateVerdict}
                  </span>
                </div>
              )}
            </div>

            {/* Stance Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs font-mono tabular-nums">
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400 text-[11px]">Báo cáo AI</div>
                <div className="mt-0.5 text-base font-bold text-stone-100">{focusSummary.totalReports}/15</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400 text-[11px]">Ủng hộ LONG</div>
                <div className="mt-0.5 text-base font-bold text-emerald-400">{focusSummary.longCount}</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400 text-[11px]">Ủng hộ SHORT</div>
                <div className="mt-0.5 text-base font-bold text-rose-400">{focusSummary.shortCount}</div>
              </div>
              <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400 text-[11px]">Quan sát / VETO</div>
                <div className="mt-0.5 text-base font-bold text-amber-300">
                  {focusSummary.waitCount} / {focusSummary.vetoCount}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1 rounded-lg border border-stone-800 bg-[#0A0908] p-3">
                <div className="text-stone-400 text-[11px]">Độ tin cậy TB</div>
                <div className="mt-0.5 text-base font-bold text-amber-300">{focusSummary.avgConfidence}%</div>
              </div>
            </div>

            {latestDebate && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2">
                  <div className="font-semibold text-amber-300">Luận điểm Tổng hợp Hội đồng AI</div>
                  <p className="text-stone-200 leading-relaxed">{latestDebate.finalSignal.mainThesis}</p>
                  {latestDebate.finalSignal.confirmationConditions.length > 0 && (
                    <div className="pt-1 text-[11px] text-emerald-300/90 space-y-1">
                      <div className="font-semibold">Điều kiện xác nhận:</div>
                      {latestDebate.finalSignal.confirmationConditions.map((c, idx) => (
                        <div key={idx}>• {c}</div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2">
                  <div className="font-semibold text-amber-300">Phản biện Đối lập &amp; Kiểm soát Rủi ro</div>
                  <p className="text-stone-200 leading-relaxed">{latestDebate.finalSignal.contrarianThesis}</p>
                  <div className="text-[11px] text-rose-300/90">
                    <strong>Risk Gate:</strong> {latestDebate.finalSignal.riskGateNotes}
                  </div>
                  {latestDebate.unresolvedRisks.length > 0 && (
                    <div className="pt-1 text-[11px] text-stone-400 space-y-1">
                      {latestDebate.unresolvedRisks.slice(0, 3).map((r, idx) => (
                        <div key={idx}>• {r}</div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Ring Filter & Expanded 15 Agent Deep Reports */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-stone-100">
                Chi tiết Lập luận Chuyên sâu từng AI Agent ({focusEntries.length})
              </h4>
              <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-stone-800 bg-[#0A0908] p-1">
                {(
                  [
                    { id: 'ALL', label: 'Tất cả (15)' },
                    { id: 'RING_1', label: 'Vòng 1: Tình báo' },
                    { id: 'RING_2', label: 'Vòng 2: Định lượng' },
                    { id: 'RING_3', label: 'Vòng 3: Rủi ro' },
                    { id: 'RISK_VETO', label: 'Phản biện & Veto' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    data-testid={`focus-agent-filter-${f.id}`}
                    onClick={() => setFocusAgentFilter(f.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors ${
                      focusAgentFilter === f.id
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {focusEntries.map(({ definition, report }) => (
                <div
                  key={definition.id}
                  className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-stone-800/80 pb-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-amber-400">{definition.code}</span>
                        <span className="font-semibold text-stone-100">{definition.nameVi}</span>
                      </div>
                      <div className="text-[11px] text-stone-400 mt-0.5">{definition.roleVi}</div>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      {report ? (
                        <span
                          className={`font-bold ${
                            report.stance === 'LONG'
                              ? 'text-emerald-400'
                              : report.stance === 'SHORT'
                              ? 'text-rose-400'
                              : report.stance === 'VETO'
                              ? 'text-rose-300'
                              : 'text-amber-300'
                          }`}
                        >
                          {report.stance} · {report.confidence}%
                        </span>
                      ) : (
                        <span className="text-stone-500">CHỜ PHÂN TÍCH</span>
                      )}
                    </div>
                  </div>

                  {report ? (
                    <div className="space-y-1.5">
                      <p className="text-stone-200 leading-relaxed">{report.thesis}</p>
                      {report.evidence.length > 0 && (
                        <div className="text-[11px] text-stone-400 space-y-0.5">
                          {report.evidence.slice(0, 3).map((ev, idx) => (
                            <div key={idx}>+ {ev}</div>
                          ))}
                        </div>
                      )}
                      {report.counterEvidence.length > 0 && (
                        <div className="text-[11px] text-amber-300/85 space-y-0.5">
                          {report.counterEvidence.slice(0, 2).map((ce, idx) => (
                            <div key={idx}>− {ce}</div>
                          ))}
                        </div>
                      )}
                      <div className="text-[11px] text-stone-500">
                        Vô hiệu hóa: {report.invalidationCondition}
                      </div>
                    </div>
                  ) : (
                    <p className="text-stone-400 leading-relaxed">{definition.descriptionVi}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'paper' && (
        <PaperTradingView
          account={paperAccount}
          summary={paperSummary}
          priceMap={priceMap}
          scannerRows={scannerRows}
          draft={paperDraft}
          onClearDraft={onClearPaperDraft}
          onPlaceOrder={onPlacePaperOrder}
          onModifyOrder={onModifyPaperOrder}
          onCloseOrCancelOrder={onCloseOrCancelPaperOrder}
          onResetAccount={onResetPaperAccount}
        />
      )}

      {subTab === 'correlation' && (
        <WorkspaceSystemicCorrelationView
          scannerRows={scannerRows}
          positions={positions}
          paperOrders={paperAccount.orders}
          onOpenCoin={onOpenCoin}
        />
      )}

      {subTab === 'portfolio' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Position Size & Risk Calculator */}
          <div className="lg:col-span-6 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-4">
            <div className="flex items-center gap-2 border-b border-stone-800/80 pb-2.5">
              <Calculator className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-stone-100">Tính toán Kích thước Vị thế & Rủi ro Thanh lý</h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label htmlFor="ps-eq" className="block text-stone-400 mb-1">Vốn tài khoản ($)</label>
                <input
                  id="ps-eq"
                  type="number"
                  value={calcEquity}
                  onChange={(e) => setCalcEquity(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="ps-risk" className="block text-stone-400 mb-1">Rủi ro/Lệnh (%)</label>
                <input
                  id="ps-risk"
                  type="number"
                  step="0.25"
                  value={calcRiskPct}
                  onChange={(e) => setCalcRiskPct(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="ps-lev" className="block text-stone-400 mb-1">Đòn bẩy (x)</label>
                <input
                  id="ps-lev"
                  type="number"
                  min={1}
                  max={50}
                  value={calcLev}
                  onChange={(e) => setCalcLev(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="ps-entry" className="block text-stone-400 mb-1">Giá Entry ($)</label>
                <input
                  id="ps-entry"
                  type="number"
                  value={calcEntry}
                  onChange={(e) => setCalcEntry(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="ps-sl" className="block text-stone-400 mb-1">Stop Loss ($)</label>
                <input
                  id="ps-sl"
                  type="number"
                  value={calcSl}
                  onChange={(e) => setCalcSl(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="ps-tp" className="block text-stone-400 mb-1">Take Profit ($)</label>
                <input
                  id="ps-tp"
                  type="number"
                  value={calcTp}
                  onChange={(e) => setCalcTp(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
            </div>

            <div className="flex gap-2">
              {(['LONG', 'SHORT'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setCalcSide(s)}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold min-h-[40px] ${
                    calcSide === s
                      ? s === 'LONG'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                      : 'bg-[#0A0908] border border-stone-800 text-stone-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div>
                <div className="text-stone-400 text-[11px]">Số tiền chịu rủi ro</div>
                <div className="text-sm font-bold text-rose-300">${sizing.riskAmountUsd} ({sizing.slDistancePct}% SL)</div>
              </div>
              <div>
                <div className="text-stone-400 text-[11px]">Khối lượng lệnh</div>
                <div className="text-sm font-bold text-amber-300">{sizing.positionSizeUnits} đơn vị</div>
              </div>
              <div>
                <div className="text-stone-400 text-[11px]">Giá trị danh nghĩa / Ký quỹ</div>
                <div className="text-stone-100">${sizing.positionNotionalUsd} / ${sizing.requiredMarginUsd}</div>
              </div>
              <div>
                <div className="text-stone-400 text-[11px]">Thanh lý ước tính · R:R</div>
                <div className="text-amber-300">{formatPrice(sizing.estimatedLiquidationPrice)} · 1:{sizing.riskReward}</div>
              </div>
            </div>

            {sizing.warnings.length > 0 && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/20 p-3 text-xs text-rose-200 space-y-1">
                {sizing.warnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}
          </div>

          {/* Portfolio Positions & Exposure */}
          <div className="lg:col-span-6 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-stone-100">Danh mục Đang theo dõi</h3>
              </div>
              <span className="text-xs font-mono text-stone-300">
                Điểm rủi ro: {liveRiskSummary?.portfolioRiskScore ?? 0}/100
              </span>
            </div>

            {liveRiskSummary && (
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="rounded-lg bg-[#0A0908] border border-stone-800 p-2.5">
                  <div className="text-stone-400 text-[11px]">Tổng Exposure</div>
                  <div className="font-bold text-stone-100">{formatCompactUsd(liveRiskSummary.totalNotionalUsd)}</div>
                </div>
                <div className="rounded-lg bg-[#0A0908] border border-stone-800 p-2.5">
                  <div className="text-stone-400 text-[11px]">Đòn bẩy thực</div>
                  <div className="font-bold text-amber-300">{liveRiskSummary.exposureRatio}x</div>
                </div>
                <div className="rounded-lg bg-[#0A0908] border border-stone-800 p-2.5">
                  <div className="text-stone-400 text-[11px]">Rủi ro tại SL</div>
                  <div className="font-bold text-rose-400">${liveRiskSummary.totalRiskAtSlUsd}</div>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-stone-300">
                <Network className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Kiểm tra tương quan giá &amp; rủi ro lây lan hệ thống giữa các đồng coin đầu bảng</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSubTab('correlation');
                  onSubTabChange?.('correlation');
                }}
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-400/20 whitespace-nowrap"
              >
                Mở Ma trận Tương quan
              </button>
            </div>

            {focusMode ? (
              <div
                data-testid="portfolio-charts-hidden-notice"
                className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-amber-300 font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Đã ẩn Biểu đồ Phân bổ &amp; Radar Rủi ro (Chế độ tập trung)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleFocusMode(false)}
                    className="text-[11px] font-medium text-stone-300 hover:text-amber-300 underline underline-offset-2"
                  >
                    Hiện biểu đồ
                  </button>
                </div>
                {liveRiskSummary && liveRiskSummary.alerts.length > 0 ? (
                  <div className="space-y-1 text-[11px] text-amber-200/90">
                    {liveRiskSummary.alerts.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-stone-400">
                    Tỷ trọng rủi ro danh mục hiện nằm trong ngưỡng an toàn; ưu tiên theo dõi khuyến nghị từ AG-11 Risk Gate.
                  </div>
                )}
              </div>
            ) : (
              <div data-testid="portfolio-charts-container" className="space-y-4">
                <PortfolioAllocationChart positions={positions} priceMap={priceMap} />

                <PortfolioRiskRadarChart
                  riskSummary={liveRiskSummary}
                  accountEquityUsd={accountEquityUsd || calcEquity}
                />
              </div>
            )}

            <form onSubmit={handleAddPos} className="grid grid-cols-2 sm:grid-cols-7 gap-2 text-xs">
              <input
                aria-label="Mã coin"
                value={newSym}
                onChange={(e) => setNewSym(e.target.value)}
                placeholder="BTCUSDT"
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 text-stone-100 min-h-[40px]"
              />
              <select
                aria-label="Chiều vị thế"
                value={newSide}
                onChange={(e) => setNewSide(e.target.value as 'LONG' | 'SHORT')}
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2 py-2 text-stone-100 min-h-[40px]"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
              <input
                aria-label="Giá vào"
                type="number"
                step="any"
                value={newEntry}
                onChange={(e) => setNewEntry(e.target.value)}
                placeholder="Giá vào"
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
              <input
                aria-label="Số lượng"
                type="number"
                step="any"
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                placeholder="KL"
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
              <input
                aria-label="Stop Loss"
                type="number"
                step="any"
                value={newSl}
                onChange={(e) => setNewSl(e.target.value)}
                placeholder="SL"
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
              <input
                aria-label="Ngày mở vị thế"
                type="date"
                value={newOpenedDate}
                onChange={(e) => setNewOpenedDate(e.target.value)}
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-2 py-2 font-mono text-[11px] text-stone-100 min-h-[40px]"
              />
              <button
                type="submit"
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1 rounded-lg nexus-cta-gold px-3 py-2 font-semibold min-h-[40px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm</span>
              </button>
            </form>

            {positions.length === 0 ? (
              <p className="text-xs text-stone-400 py-4 text-center">
                Danh mục đang trống. Thêm vị thế thủ công để hệ thống đo lường mức độ tập trung và rủi ro thanh lý.
              </p>
            ) : (
              <div className="space-y-2">
                {positions.map((p) => {
                  const cur = priceMap[p.symbol] || p.entryPrice;
                  const pnl =
                    p.side === 'LONG' ? (cur - p.entryPrice) * p.quantity : (p.entryPrice - cur) * p.quantity;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-lg border border-stone-800 bg-[#0A0908] p-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-stone-100">
                          {p.symbol} · {p.side} ({p.leverage}x)
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-stone-400">
                          KL: {p.quantity} · Entry {formatPrice(p.entryPrice)} · SL {formatPrice(p.stopLoss)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-stone-500 mt-0.5">
                          Mở: {formatDateOnlyVi(p.openedAt)} · Giữ {formatDurationVi(Math.max(0, Date.now() - p.openedAt))}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`font-mono font-bold ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          aria-label={`Xóa vị thế ${p.symbol}`}
                          onClick={() => onDeletePosition(p.id)}
                          className="p-1.5 text-stone-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'data' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!focusMode && (
          <div className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-stone-100">Trạng thái Nguồn Dữ liệu & On-chain</h3>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-stone-400">Phí Mempool BTC (Nhanh)</span>
                <span className="text-stone-100">{global?.btcMempoolFastFeeSat ?? 'Chưa nối'} sat/vB</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Hashrate mạng BTC</span>
                <span className="text-stone-100">{global?.btcHashrateEh ?? 'Chưa nối'} EH/s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-400">Giao dịch BTC 24h</span>
                <span className="text-stone-100">{global?.btcTx24h?.toLocaleString('en-US') ?? 'Chưa nối'}</span>
              </div>
            </div>
            <p className="text-stone-300 leading-relaxed">{global?.onChainNote}</p>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-200">
                <span>Ma trận Sức khỏe Đa nguồn (Real-time)</span>
                <span className="font-mono text-[11px] text-amber-400">
                  {sourcesHealth.filter((s) => s.status === 'ONLINE').length}/{sourcesHealth.length} ONLINE
                </span>
              </div>
              <div className="divide-y divide-stone-800/70">
                {sourcesHealth.map((s) => (
                  <div key={s.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-medium text-stone-200 truncate">{s.name}</div>
                      <div className="text-stone-500 truncate">{s.detail || s.role}</div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div
                        className={
                          s.status === 'ONLINE'
                            ? 'text-emerald-400 font-semibold'
                            : s.status === 'DEGRADED'
                            ? 'text-amber-400 font-semibold'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {s.status}
                      </div>
                      <div className="text-stone-500">{s.latencyMs > 0 ? `${s.latencyMs}ms` : '—'}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex items-start gap-2">
              <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-stone-400 leading-relaxed">
                <strong className="text-stone-200">Kiến trúc Bảo mật:</strong> Toàn bộ khóa AI Gemini và Proxy dữ liệu chạy độc quyền tại máy chủ Express (`server.ts`), không lộ thông tin xác thực ra trình duyệt và không tự động thực thi lệnh giao dịch thật.
              </div>
            </div>
          </div>
          )}

          <div className={`${focusMode ? 'lg:col-span-12' : 'lg:col-span-7'} rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3`}>
            <h3 className="text-sm font-semibold text-stone-100">Nguồn Tin tức Crypto Thực tế (RSS Live)</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {news.map((n) => (
                <a
                  key={n.id}
                  href={n.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg border border-stone-800 bg-[#0A0908] p-3 hover:border-stone-700"
                >
                  <div className="text-xs font-medium text-stone-100">{n.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-400">
                    <span className={n.impact === 'TÍCH CỰC' ? 'text-emerald-400' : n.impact === 'TIÊU CỰC' ? 'text-rose-400' : 'text-stone-400'}>
                      Tác động: {n.impact}
                    </span>
                    <span>·</span>
                    <span>{n.horizon}</span>
                    <span>·</span>
                    <span>{n.source}</span>
                    <span>·</span>
                    <span className="font-mono">{n.ageMinutes} phút trước</span>
                  </div>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'alerts' && (
        <PriceAlertsManagerView
          rules={priceAlertRules}
          alerts={alerts}
          priceMap={priceMap}
          scannerRows={scannerRows}
          draft={priceAlertDraft}
          pushPermission={pushPermission}
          soundEnabled={soundEnabled}
          onToggleSound={onToggleSound}
          onRequestPushPermission={onRequestPushPermission}
          onSendTestPush={onSendTestPush}
          onClearDraft={onClearPriceAlertDraft}
          onCreateRule={onCreatePriceAlert}
          onUpdateRule={onUpdatePriceAlert}
          onDeleteRule={onDeletePriceAlert}
          onAckAlerts={onAckAlerts}
          onDeleteAlert={onDeleteAlert}
          onClearReadAlerts={onClearReadAlerts}
          onOpenCoin={onOpenCoin}
          onOpenPaperTrade={onOpenPaperTrade}
        />
      )}
    </div>
  );
};
