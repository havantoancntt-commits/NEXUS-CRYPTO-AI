import React, { useState } from 'react';
import { Cpu, ExternalLink, MessageSquareWarning, Play, ShieldAlert } from 'lucide-react';
import { AGENTS_CATALOG } from '../engine/agentsCatalog';
import { AnalysisMode, DebateSession, Timeframe } from '../engine/types';
import { formatTimeVi } from '../utils/format';

interface AgentsDebateViewProps {
  debates: DebateSession[];
  onRunDebate: (symbol: string, timeframe: Timeframe, mode: AnalysisMode) => Promise<DebateSession | null>;
  isAnalyzing: boolean;
}

export const AgentsDebateView: React.FC<AgentsDebateViewProps> = ({
  debates,
  onRunDebate,
  isAnalyzing,
}) => {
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
          <h2 className="text-lg font-bold text-stone-100">Chiến trường Phản biện Đa tác nhân (15 AI Agents)</h2>
          <p className="text-xs text-stone-400">
            Các Agent phân tích độc lập, phản biện chéo 7 vòng và qua Cổng Kiểm soát Rủi ro trước khi tổng hợp tín hiệu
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
            Phiên Tranh luận ({debates.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md min-h-[36px] ${
              subTab === 'catalog' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Hồ sơ 15 Agents
          </button>
        </div>
      </div>

      {/* Debate Launcher Bar */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="debate-symbol" className="block text-xs text-stone-400 mb-1">
            Cặp giao dịch
          </label>
          <select
            id="debate-symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs text-stone-100 min-h-[42px]"
          >
            {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT', 'ADAUSDT'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="debate-tf" className="block text-xs text-stone-400 mb-1">
            Khung thời gian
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
            Chế độ điều phối
          </label>
          <select
            id="debate-mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as AnalysisMode)}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs text-stone-100 min-h-[42px]"
          >
            <option value="full_debate">Full Agent Debate (7 vòng)</option>
            <option value="deep_analysis">Deep Analysis (Đa chiều)</option>
            <option value="quick_scan">Quick Scan (Nhanh)</option>
          </select>
        </div>

        <button
          type="button"
          disabled={isAnalyzing}
          onClick={async () => {
            await onRunDebate(symbol, timeframe, mode);
            setSelectedSessionIdx(0);
            setSubTab('debate');
          }}
          className="inline-flex items-center gap-2 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
        >
          <Play className="w-4 h-4" />
          <span>{isAnalyzing ? 'Đang kích hoạt 15 Agents...' : 'Khởi chạy Phiên Phản biện'}</span>
        </button>
      </div>

      {subTab === 'catalog' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {AGENTS_CATALOG.map((ag) => (
            <div key={ag.id} className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-amber-400">{ag.code} · {ag.category}</span>
                {ag.hasVetoPower && <span className="text-rose-400 font-semibold">Quyền Phủ quyết</span>}
              </div>
              <h3 className="text-sm font-semibold text-stone-100">{ag.nameVi}</h3>
              <p className="text-xs text-stone-400 leading-relaxed">{ag.descriptionVi}</p>
              <div className="pt-1 text-[11px] text-stone-500">Đầu vào: {ag.inputsRequired.join(' · ')}</div>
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
                  {activeSession.symbol} · {activeSession.timeframe.toUpperCase()} · Kết luận: {activeSession.finalSignal.direction}
                </span>
              </div>
              <span className="text-xs font-mono text-stone-400">
                {formatTimeVi(activeSession.completedAt)} ·{' '}
                {activeSession.aiEngine === 'GEMINI_MULTI_AGENT'
                  ? `Gemini Multi-Agent (${activeSession.modelUsed ?? 'gemini-4-hydrogen'}${
                      activeSession.thinkingLevelUsed ? ` · ${activeSession.thinkingLevelUsed}` : ''
                    })`
                  : 'Định lượng Cục bộ'}
              </span>
            </div>
            <p className="text-xs text-stone-300">{activeSession.aiStatusMessage}</p>
            <div className="text-xs text-amber-300">
              Rủi ro chưa giải quyết: {activeSession.unresolvedRisks.join(' · ')}
            </div>
            {activeSession.groundingSources && activeSession.groundingSources.length > 0 && (
              <div className="pt-2 border-t border-stone-800/80 space-y-1.5">
                <div className="text-[11px] font-medium text-amber-300">
                  Nguồn xác thực Web thời gian thực (Google Search Grounding):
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
                  <h4 className="text-sm font-semibold text-amber-300">{r.titleVi}</h4>
                  <span className="text-[11px] font-mono text-stone-400">
                    Tham gia: {r.participants.join(', ')}
                  </span>
                </div>
                <p className="text-xs text-stone-200 leading-relaxed">{r.summary}</p>

                {r.conflicts.length > 0 && (
                  <div className="space-y-2">
                    {r.conflicts.map((c, idx) => (
                      <div key={idx} className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-3 text-xs space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                          <MessageSquareWarning className="w-4 h-4" />
                          <span>Mâu thuẫn: {c.topic} (Mức độ: {c.severity})</span>
                        </div>
                        <div className="text-stone-300">• Luồng A: {c.sideA}</div>
                        <div className="text-stone-300">• Luồng B: {c.sideB}</div>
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
          <div className="text-sm font-semibold text-stone-200">Chưa có phiên tranh luận nào</div>
          <p className="text-xs text-stone-400 max-w-md mx-auto">
            Hệ thống không tạo tranh luận giả tĩnh. Hãy chọn một cặp giao dịch ở thanh công cụ phía trên và nhấn &ldquo;Khởi chạy Phiên Phản biện&rdquo; để 15 Agents phân tích dữ liệu thật.
          </p>
        </div>
      )}
    </div>
  );
};
