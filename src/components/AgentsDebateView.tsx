import React, { useState } from 'react';
import { Cpu, ExternalLink, MessageSquareWarning, Play, ShieldAlert } from 'lucide-react';
import { AGENTS_CATALOG } from '../engine/agentsCatalog';
import { AnalysisMode, DebateSession, DebateStreamEvent, Timeframe } from '../engine/types';
import { formatTimeVi } from '../utils/format';
import { useLocale } from '../i18n/LocaleContext';
import { CoinSearchPicker } from './CoinSearchPicker';

interface AgentsDebateViewProps {
  debates: DebateSession[];
  onRunDebate: (symbol: string, timeframe: Timeframe, mode: AnalysisMode) => Promise<DebateSession | null>;
  isAnalyzing: boolean;
  streamProgress?: DebateStreamEvent | null;
}

export const AgentsDebateView: React.FC<AgentsDebateViewProps> = ({
  debates,
  onRunDebate,
  isAnalyzing,
  streamProgress,
}) => {
  const { locale, t, td } = useLocale();
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [mode, setMode] = useState<AnalysisMode>('full_debate');
  const [selectedSessionIdx, setSelectedSessionIdx] = useState(0);
  const [subTab, setSubTab] = useState<'debate' | 'catalog'>('debate');

  const activeSession = debates[selectedSessionIdx] ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-100">
            {t('Chiến trường Phản biện Đa tác nhân (15 AI Agents)', 'Multi-Agent Adversarial Arena (15 AI Agents)')}
          </h2>
          <p className="text-xs text-stone-400">
            {t(
              'Các Agent phân tích độc lập, phản biện chéo 7 vòng và qua Cổng Kiểm soát Rủi ro trước khi tổng hợp tín hiệu',
              'Independent multi-agent intelligence, 7-round cross-examination, and Risk Gate veto before signal synthesis'
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#12100E] p-1">
          <button
            type="button"
            onClick={() => setSubTab('debate')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md min-h-[36px] ${
              subTab === 'debate' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            {t(`Phiên Tranh luận (${debates.length})`, `Debate Sessions (${debates.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md min-h-[36px] ${
              subTab === 'catalog' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            {t('Hồ sơ 15 Agents', '15 Agents Roster')}
          </button>
        </div>
      </div>

      {/* Debate Launcher Bar */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 flex flex-wrap items-end gap-3">
        <CoinSearchPicker
          id="debate-symbol"
          testId="debate-symbol-picker"
          label={t('Cặp giao dịch', 'Trading Pair')}
          value={symbol}
          onChange={setSymbol}
          className="w-[210px] sm:w-[240px]"
        />

        <div>
          <label htmlFor="debate-tf" className="block text-xs text-stone-400 mb-1">
            {t('Khung thời gian', 'Timeframe')}
          </label>
          <select
            id="debate-tf"
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as Timeframe)}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs text-stone-100 min-h-[42px]"
          >
            {['15m', '1h', '4h', '1d'].map((tf) => (
              <option key={tf} value={tf}>{tf.toUpperCase()}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="debate-mode" className="block text-xs text-stone-400 mb-1">
            {t('Chế độ điều phối', 'Orchestration Mode')}
          </label>
          <select
            id="debate-mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as AnalysisMode)}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs text-stone-100 min-h-[42px]"
          >
            <option value="full_debate">{t('Full Agent Debate (7 vòng)', 'Full Agent Debate (7 Rounds)')}</option>
            <option value="deep_analysis">{t('Deep Analysis (Đa chiều)', 'Deep Analysis (Multi-Factor)')}</option>
            <option value="quick_scan">{t('Quick Scan (Nhanh)', 'Quick Scan (Fast)')}</option>
          </select>
        </div>

        <button
          type="button"
          disabled={isAnalyzing}
          data-testid="launch-agent-debate-btn"
          onClick={async () => {
            await onRunDebate(symbol, timeframe, mode);
            setSelectedSessionIdx(0);
            setSubTab('debate');
          }}
          className="inline-flex items-center gap-2 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
        >
          <Play className="w-4 h-4" />
          <span>{isAnalyzing ? t('Đang kích hoạt 15 Agents...', 'Activating 15 Agents...') : t('Khởi chạy Phiên Phản biện', 'Launch Agent Debate')}</span>
        </button>
      </div>

      {isAnalyzing && streamProgress && (
        <div
          data-testid="agent-stream-progress"
          className="rounded-xl border border-amber-500/35 bg-[#12100E] p-4 space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-amber-300">
              {locale === 'en' ? streamProgress.labelEn : streamProgress.labelVi}
            </span>
            <span className="font-mono tabular-nums text-stone-400">
              {streamProgress.stepNumber}/{streamProgress.totalSteps}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-stone-800 overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.round((streamProgress.stepNumber / Math.max(1, streamProgress.totalSteps)) * 100))}%`,
              }}
            />
          </div>
          {streamProgress.detail && (
            <div className="font-mono text-[11px] text-stone-400">{streamProgress.detail}</div>
          )}
        </div>
      )}

      {subTab === 'catalog' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {AGENTS_CATALOG.map((ag) => (
            <div key={ag.id} className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-amber-400">{ag.code} · {ag.category}</span>
                {ag.hasVetoPower && <span className="text-rose-400 font-semibold">{t('Quyền Phủ quyết', 'Veto Authority')}</span>}
              </div>
              <h3 className="text-sm font-semibold text-stone-100">
                {locale === 'en' ? ag.nameEn || ag.nameVi : ag.nameVi}
              </h3>
              <p className="text-xs text-stone-400 leading-relaxed">{ag.descriptionVi}</p>
              <div className="pt-1 text-[11px] text-stone-500">
                {t('Đầu vào:', 'Inputs:')} {ag.inputsRequired.join(' · ')}
              </div>
            </div>
          ))}
        </div>
      ) : activeSession ? (
        <div className="space-y-4">
          {/* Session selector if multiple */}
          {debates.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {debates.slice(0, 6).map((d, idx) => (
                <button
                  key={d.sessionId}
                  type="button"
                  onClick={() => setSelectedSessionIdx(idx)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono whitespace-nowrap border ${
                    idx === selectedSessionIdx
                      ? 'border-amber-500 bg-amber-950/30 text-amber-200'
                      : 'border-stone-800 bg-[#12100E] text-stone-400'
                  }`}
                >
                  {d.symbol} ({d.timeframe}) · {d.finalSignal.direction}
                </button>
              ))}
            </div>
          )}

          {/* Session Summary Banner */}
          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-5 h-5 text-amber-400" />
                <span className="text-sm font-bold text-stone-100">
                  {activeSession.symbol} · {activeSession.timeframe.toUpperCase()} · {t('Kết luận:', 'Verdict:')} {activeSession.finalSignal.direction}
                </span>
              </div>
              <span className="text-xs font-mono text-stone-400">
                {formatTimeVi(activeSession.completedAt)} ·{' '}
                {activeSession.aiEngine === 'GEMINI_MULTI_AGENT'
                  ? `Gemini Multi-Agent (${activeSession.modelUsed ?? 'gemini-4-hydrogen'}${
                      activeSession.thinkingLevelUsed ? ` · ${activeSession.thinkingLevelUsed}` : ''
                    })`
                  : t('Định lượng Cục bộ', 'Local Quantitative Engine')}
              </span>
            </div>
            <p className="text-xs text-stone-300">{activeSession.aiStatusMessage}</p>
            {activeSession.decisionGate?.available && (
              <div className="text-xs font-mono tabular-nums text-emerald-300">
                {t('Gemini Decision Gate:', 'Gemini Decision Gate:')} Viability{' '}
                {activeSession.decisionGate.tradeViabilityProbPct ?? '—'}% ·{' '}
                {activeSession.decisionGate.macroRegime ?? '—'} ·{' '}
                {activeSession.decisionGate.executionPosture ?? '—'} · Trap Risk{' '}
                {activeSession.decisionGate.trapRiskScoreNormalizedPct ?? '—'}%
              </div>
            )}
            <div className="text-xs text-amber-300">
              {t('Rủi ro chưa giải quyết:', 'Unresolved Risks:')} {activeSession.unresolvedRisks.join(' · ')}
            </div>
            {activeSession.groundingSources && activeSession.groundingSources.length > 0 && (
              <div className="pt-2 border-t border-stone-800/80 space-y-1.5">
                <div className="text-[11px] font-medium text-amber-300">
                  {t('Nguồn xác thực Web thời gian thực (Google Search Grounding):', 'Real-Time Web Grounding Sources:')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeSession.groundingSources.map((src, idx) => (
                    <a
                      key={idx}
                      href={src.uri}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-[#0A0908] px-2.5 py-1 text-[11px] text-stone-300 hover:border-amber-500/40 hover:text-amber-200 transition-colors max-w-[260px]"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0 text-amber-400" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 7-Round Timeline */}
          <div className="space-y-3">
            {activeSession.rounds.map((r) => (
              <div key={r.roundNumber} className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                  <h4 className="text-sm font-semibold text-amber-300">
                    {locale === 'en' ? `Round ${r.roundNumber}: ${r.titleEn || td(r.titleVi)}` : r.titleVi}
                  </h4>
                  {r.participants.length > 0 && (
                    <span className="text-[11px] font-mono text-stone-400">
                      {t('Tham gia:', 'Participants:')} {r.participants.join(', ')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-stone-200 leading-relaxed">{r.summary}</p>

                {r.conflicts.length > 0 && (
                  <div className="space-y-2">
                    {r.conflicts.map((c, idx) => (
                      <div key={idx} className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-3 text-xs space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                          <MessageSquareWarning className="w-4 h-4" />
                          <span>
                            {t('Mâu thuẫn:', 'Conflict:')} {c.topic} ({t('Mức độ:', 'Severity:')} {td(c.severity)})
                          </span>
                        </div>
                        <div className="text-stone-300">• {t('Luồng A:', 'Thesis A:')} {c.sideA}</div>
                        <div className="text-stone-300">• {t('Luồng B:', 'Thesis B:')} {c.sideB}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {r.entries.map((e, i) => (
                    <div key={i} className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 text-xs">
                      <div className="flex items-center justify-between font-mono mb-1">
                        <span className="font-semibold text-stone-200">{e.agentCode} · {e.agentName}</span>
                        <span className="text-amber-400">{e.action}</span>
                      </div>
                      <p className="text-stone-400 leading-relaxed">{e.argument}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-8 text-center space-y-2">
          <ShieldAlert className="w-8 h-8 text-stone-500 mx-auto" />
          <div className="text-sm font-semibold text-stone-200">
            {t('Chưa có phiên tranh luận nào', 'No debate sessions yet')}
          </div>
          <p className="text-xs text-stone-400 max-w-md mx-auto">
            {t(
              'Hệ thống không tạo tranh luận giả tĩnh. Hãy chọn một cặp giao dịch ở thanh công cụ phía trên và nhấn "Khởi chạy Phiên Phản biện" để 15 Agents phân tích dữ liệu thật.',
              'We never fabricate mock debates. Select a pair above and click "Launch Agent Debate" for real-time 15-Agent analysis.'
            )}
          </p>
        </div>
      )}
    </div>
  );
};
