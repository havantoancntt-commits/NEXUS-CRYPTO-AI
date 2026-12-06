import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Crosshair,
  ExternalLink,
  Lock,
  Radar,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { recomputeLiveRadarCandidateTick } from '../engine/signalRadar';
import {
  LiveSignalRadarResponse,
  RadarSignalCandidate,
  Timeframe,
  TradingSignal,
} from '../engine/types';
import { fetchJsonSafe } from '../utils/api';
import { formatPrice } from '../utils/format';
import { PaperOrderDraft } from './PaperTradingView';
import { PriceFlashValue } from './PriceFlashValue';
import { useLocale } from '../i18n/LocaleContext';

interface LiveSignalRadarPanelProps {
  priceMap: Record<string, number>;
  existingSignals: TradingSignal[];
  onOpenCoin: (symbol: string) => void;
  onOpenPaperTrade?: (draft: PaperOrderDraft) => void;
  onLockSignal: (symbol: string, timeframe: Timeframe) => Promise<{ ok: boolean; message: string }>;
  onScanAndPublish: (timeframe: Timeframe) => Promise<{ ok: boolean; message: string }>;
  onRunAgentDebate?: (symbol: string, timeframe: Timeframe) => Promise<void>;
  isRunningAgentDebate?: boolean;
}

const RADAR_TIMEFRAMES: Array<{ id: Timeframe; label: string }> = [
  { id: '15m', label: '15M' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
];

export const LiveSignalRadarPanel: React.FC<LiveSignalRadarPanelProps> = ({
  priceMap,
  existingSignals,
  onOpenCoin,
  onOpenPaperTrade,
  onLockSignal,
  onScanAndPublish,
  onRunAgentDebate,
  isRunningAgentDebate = false,
}) => {
  const { locale, t, td, fmtRelTime } = useLocale();
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [onlyActionable, setOnlyActionable] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [radar, setRadar] = useState<LiveSignalRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [lockingSymbol, setLockingSymbol] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);

  const loadRadar = useCallback(
    async (tf: Timeframe, force = false) => {
      if (force) setRefreshing(true);
      else if (!radar) setLoading(true);
      try {
        const res = await fetchJsonSafe<LiveSignalRadarResponse>(
          `/api/signals/live-radar?timeframe=${tf}&refresh=${force ? '1' : '0'}`,
          undefined,
          t('Không thể quét Radar tín hiệu trực tiếp', 'Unable to scan Live Signal Radar')
        );
        setRadar(res);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : t('Lỗi kết nối Radar', 'Radar connection error')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [radar, locale]
  );

  useEffect(() => {
    void loadRadar(timeframe, false);
  }, [timeframe]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!autoSync) return;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void loadRadar(timeframe, false);
      }
    }, 20_000);
    return () => clearInterval(timer);
  }, [autoSync, timeframe, loadRadar]);

  // Patch live SSE WebSocket prices into every radar row at sub-second frequency
  const liveCandidates = useMemo<RadarSignalCandidate[]>(() => {
    if (!radar) return [];
    const patched = radar.candidates.map((c) => {
      const livePrice = priceMap[c.signal.symbol];
      return recomputeLiveRadarCandidateTick(c, livePrice);
    });
    if (!onlyActionable) return patched;
    return patched.filter(
      (c) => c.signal.direction === 'LONG' || c.signal.direction === 'SHORT'
    );
  }, [radar, priceMap, onlyActionable]);

  const handleScanPublish = async () => {
    setPublishing(true);
    setStatusNote(null);
    try {
      const res = await onScanAndPublish(timeframe);
      setStatusNote(res.message);
      await loadRadar(timeframe, false);
    } finally {
      setPublishing(false);
    }
  };

  const handleLock = async (symbol: string) => {
    setLockingSymbol(symbol);
    setStatusNote(null);
    try {
      const res = await onLockSignal(symbol, timeframe);
      setStatusNote(res.message);
    } finally {
      setLockingSymbol(null);
    }
  };

  const isRecentlyLocked = (sig: TradingSignal): boolean =>
    existingSignals.some(
      (ex) =>
        ex.symbol === sig.symbol &&
        ex.timeframe === sig.timeframe &&
        ex.direction === sig.direction &&
        (ex.status === 'Mới phát hiện' || ex.status === 'Đang hoạt động' || Date.now() - ex.detectedAt < 900_000)
    );

  return (
    <section
      data-testid="live-signal-radar"
      aria-label={t('Radar Tín hiệu Đa sàn Thời gian thực', 'Real-Time Multi-Exchange Signal Radar')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-3.5"
    >
      {/* Header & Execution Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Radar className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-stone-100">
              {t('Radar Tín hiệu Trực tiếp Đa sàn', 'Live Multi-Exchange Signal Radar')}
            </h3>
            {radar && (
              <span className="text-[11px] font-mono tabular-nums text-stone-400">
                <span className="hidden sm:inline text-stone-600 mr-1.5">·</span>
                {radar.pairsScanned} {t('cặp', 'pairs')} · {radar.scanLatencyMs}ms · {t('Vĩ mô', 'Macro')}{' '}
                <strong className="text-amber-300">
                  {radar.macroScore !== null ? `${radar.macroScore}/100` : '—'}
                </strong>
              </span>
            )}
          </div>
          <p className="text-xs text-stone-400">
            {t(
              'Tính toán đồng bộ từ nến Spot/Perp, phân kỳ CVD, cụm thanh lý OI và Risk Gate 9 nhân tố · cập nhật giá từng giây qua WebSocket',
              'Synchronized Spot/Perp candles, CVD divergence, OI liquidation clusters & 9-factor Risk Gate · sub-second WebSocket ticks'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {/* Timeframe Switcher */}
          <div className="inline-flex items-center rounded-lg border border-stone-800 bg-[#0A0908] p-0.5">
            {RADAR_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTimeframe(tf.id)}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md whitespace-nowrap transition-colors min-h-[30px] ${
                  timeframe === tf.id
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setOnlyActionable((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap min-h-[34px] transition-colors ${
              onlyActionable
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                : 'border-stone-800 bg-[#0A0908] text-stone-300 hover:text-stone-100'
            }`}
          >
            {onlyActionable ? t('Chỉ kèo LONG/SHORT', 'LONG/SHORT Only') : t('Tất cả trạng thái', 'All Setups')}
          </button>

          <button
            type="button"
            onClick={() => setAutoSync((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono tabular-nums whitespace-nowrap min-h-[34px] transition-colors ${
              autoSync
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
            }`}
            title={t('Tự động đồng bộ Radar mỗi 20 giây', 'Auto-sync Radar every 20s')}
          >
            {autoSync ? t('Auto 20s: BẬT', 'Auto 20s: ON') : t('Auto 20s: TẮT', 'Auto 20s: OFF')}
          </button>

          <button
            type="button"
            onClick={() => void loadRadar(timeframe, true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-50 whitespace-nowrap min-h-[34px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t('Quét lại', 'Rescan')}</span>
          </button>

          <button
            type="button"
            data-testid="radar-publish-btn"
            onClick={() => void handleScanPublish()}
            disabled={publishing || loading}
            className="nexus-pressable nexus-cta-gold inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap min-h-[34px]"
          >
            <Zap className={`w-3.5 h-3.5 ${publishing ? 'animate-pulse' : ''}`} />
            <span>{publishing ? t('Đang phát hành...', 'Publishing...') : t('Phát hành Top Tín hiệu', 'Publish Top Signals')}</span>
          </button>
        </div>
      </div>

      {/* Live Radar Summary & Feedback Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400 font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            {t('Khả thi:', 'Actionable:')}{' '}
            <strong className="text-emerald-400">{radar?.actionableCount ?? 0}</strong>
          </span>
          <span className="text-stone-600">·</span>
          <span>
            {t('Quan sát / Biến động cao:', 'Watch / High Vol:')}{' '}
            <strong className="text-amber-300">{radar?.waitCount ?? 0}</strong>
          </span>
          <span className="text-stone-600">·</span>
          <span>
            {t('Risk Gate chặn:', 'Risk Vetoed:')}{' '}
            <strong className="text-rose-400">{radar?.vetoedCount ?? 0}</strong>
          </span>
          {radar && (radar.junkFilteredCount ?? 0) > 0 && (
            <>
              <span className="text-stone-600">·</span>
              <span
                data-testid="radar-junk-filtered-stat"
                title={
                  radar.junkFilteredSymbols && radar.junkFilteredSymbols.length > 0
                    ? `${t('Đã loại khỏi Radar:', 'Filtered from Radar:')} ${radar.junkFilteredSymbols.join(', ')}`
                    : undefined
                }
              >
                {t('Đã lọc', 'Filtered')}{' '}
                <strong className="text-stone-200">{radar.junkFilteredCount}</strong> {t('coin rác', 'junk coins')}
              </span>
            </>
          )}
          {radar && (
            <>
              <span className="text-stone-600">·</span>
              <span>{t('Cập nhật:', 'Updated:')} {fmtRelTime(radar.generatedAt)}</span>
            </>
          )}
        </div>

        {statusNote && (
          <span role="status" className="text-amber-300 font-sans font-medium">
            {statusNote}
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/20 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {loading && !radar ? (
        <div className="space-y-2 py-2">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-12 rounded-lg border border-stone-800/80 bg-[#0A0908] nexus-skeleton" />
          ))}
        </div>
      ) : liveCandidates.length === 0 ? (
        <div className="rounded-lg border border-stone-800/80 bg-[#0A0908] p-6 text-center text-xs text-stone-400 space-y-2">
          <div>
            {onlyActionable
              ? t(
                  `Hiện chưa có thiết lập LONG/SHORT đạt chuẩn Risk Gate trên khung ${timeframe.toUpperCase()}.`,
                  `No Risk-Gate verified LONG/SHORT setups found on ${timeframe.toUpperCase()} yet.`
                )
              : t(
                  `Hiện chưa có thiết lập phù hợp trên khung ${timeframe.toUpperCase()}.`,
                  `No matching setups on ${timeframe.toUpperCase()} right now.`
                )}
          </div>
          {onlyActionable && (
            <button
              type="button"
              onClick={() => setOnlyActionable(false)}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
            >
              {t('Hiển thị cả WAIT & Risk Gate', 'Show WAIT & Risk Gate Setups')}
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop High-Density Institutional Table */}
          <div className="hidden lg:block overflow-x-auto rounded-lg border border-stone-800/90 bg-[#0A0908]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-stone-800 text-[11px] text-stone-400 font-medium">
                  <th className="py-2.5 px-3 text-left">{t('Cặp · Khung', 'Pair · TF')}</th>
                  <th className="py-2.5 px-3 text-left">{t('Hướng · Hạng', 'Side · Tier')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Giá Live · Entry', 'Live Price · Entry')}</th>
                  <th className="py-2.5 px-3 text-right">Entry Zone / SL / TP1–TP2</th>
                  <th className="py-2.5 px-3 text-right">Conf · R:R · CVD</th>
                  <th className="py-2.5 px-3 text-right">{t('Thao tác nhanh', 'Quick Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/70">
                {liveCandidates.map((item) => {
                  const sig = item.signal;
                  const dirTone =
                    sig.direction === 'LONG'
                      ? 'text-emerald-400'
                      : sig.direction === 'SHORT'
                      ? 'text-rose-400'
                      : sig.direction === 'NO TRADE' || sig.direction === 'HIGH RISK'
                      ? 'text-rose-300'
                      : 'text-amber-300';
                  const isOpen = expandedSymbol === sig.symbol;
                  const locked = isRecentlyLocked(sig);

                  return (
                    <React.Fragment key={`${sig.symbol}-${sig.timeframe}`}>
                      <tr
                        data-testid={`radar-row-${sig.symbol}`}
                        className="hover:bg-stone-900/50 transition-colors"
                      >
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenCoin(sig.symbol)}
                              className="font-bold text-stone-100 hover:text-amber-300 inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <span>{sig.asset}/USDT</span>
                              <ExternalLink className="w-3 h-3 text-stone-500" />
                            </button>
                            <span className="font-mono text-[11px] text-stone-500">
                              {sig.timeframe.toUpperCase()}
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-400 mt-0.5 truncate max-w-[190px]">
                            {item.setupTagVi}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <div className={`font-bold ${dirTone}`}>
                            {sig.direction} · {sig.qualityTier}
                          </div>
                          <div className="text-[11px] text-stone-400">{td(sig.riskGateVerdict)}</div>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-stone-100">
                            <PriceFlashValue value={sig.lastCheckedPrice || sig.referencePrice} />
                          </div>
                          <div
                            className={`text-[11px] ${
                              sig.direction !== 'LONG' && sig.direction !== 'SHORT'
                                ? 'text-stone-400'
                                : item.inEntryZone
                                ? 'text-emerald-400 font-semibold'
                                : 'text-amber-300/90'
                            }`}
                          >
                            {sig.direction === 'NO TRADE'
                              ? t('Risk Gate chặn', 'Risk Gate Veto')
                              : sig.direction === 'HIGH RISK'
                              ? t('Biến động cao', 'High Volatility')
                              : sig.direction === 'WAIT'
                              ? t('Chờ xác nhận', 'Awaiting Confirmation')
                              : item.inEntryZone
                              ? t('Trong Entry Zone', 'Inside Entry Zone')
                              : t(
                                  `Cách Entry ${item.distanceToEntryPct >= 0 ? '+' : ''}${item.distanceToEntryPct}%`,
                                  `${item.distanceToEntryPct >= 0 ? '+' : ''}${item.distanceToEntryPct}% from Entry`
                                )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="text-stone-200">
                            {formatPrice(sig.entryZone.min)} – {formatPrice(sig.entryZone.max)}
                          </div>
                          <div className="text-[11px] mt-0.5">
                            <span className="text-rose-400">SL {formatPrice(sig.stopLoss)}</span>
                            <span className="text-stone-600 mx-1">·</span>
                            <span className="text-emerald-400">
                              TP {formatPrice(sig.takeProfit1)} / {formatPrice(sig.takeProfit2)}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="text-amber-300 font-semibold">
                            {sig.confidenceScore}/100 · 1:{sig.riskReward}
                          </div>
                          <div className="text-[11px] text-stone-400 mt-0.5">
                            {td(item.cvdRegime || 'CÂN BẰNG')}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleLock(sig.symbol)}
                              disabled={lockingSymbol === sig.symbol || locked}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                                locked
                                  ? 'border-stone-800 bg-stone-900/60 text-stone-500 cursor-default'
                                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                              }`}
                            >
                              <Lock className="w-3 h-3" />
                              <span>
                                {locked
                                  ? t('Đã lưu', 'Locked')
                                  : lockingSymbol === sig.symbol
                                  ? t('Đang lưu...', 'Saving...')
                                  : t('Lưu', 'Lock')}
                              </span>
                            </button>

                            {onRunAgentDebate && (
                              <button
                                type="button"
                                disabled={isRunningAgentDebate}
                                onClick={() => void onRunAgentDebate(sig.symbol, sig.timeframe)}
                                className="inline-flex items-center gap-1 rounded border border-stone-700 bg-[#12100E] px-2 py-1 text-[11px] font-medium text-stone-200 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-50 whitespace-nowrap"
                                title={t('Chạy 15 AI Agents phản biện 7 vòng cho cặp này', 'Run 7-round 15-Agent debate for this pair')}
                              >
                                <Cpu className="w-3 h-3 text-amber-400" />
                                <span>15 AI</span>
                              </button>
                            )}

                            {onOpenPaperTrade && (sig.direction === 'LONG' || sig.direction === 'SHORT') && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPaperTrade({
                                    symbol: sig.symbol,
                                    side: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
                                    stopLoss: sig.stopLoss,
                                    takeProfit1: sig.takeProfit1,
                                    takeProfit2: sig.takeProfit2,
                                    signalId: sig.signalId,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap"
                              >
                                <Crosshair className="w-3 h-3" />
                                <span>{t('Lệnh', 'Trade')}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              aria-label={t(`Chi tiết luận điểm ${sig.symbol}`, `Thesis details for ${sig.symbol}`)}
                              aria-expanded={isOpen}
                              onClick={() => setExpandedSymbol(isOpen ? null : sig.symbol)}
                              className="inline-flex items-center justify-center rounded border border-stone-800 bg-[#12100E] p-1 text-stone-400 hover:text-stone-100"
                            >
                              {isOpen ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-[#12100E]/80">
                          <td colSpan={6} className="px-4 py-3 text-xs space-y-1.5 border-t border-stone-800/60">
                            <div className="text-stone-200">
                              <strong className="text-amber-300">{t('Luận điểm Radar:', 'Radar Thesis:')}</strong> {sig.mainThesis}
                            </div>
                            <div className="text-amber-200/85">
                              <strong>{t('Phản biện & Rủi ro:', 'Counter-Thesis & Risk:')}</strong> {sig.contrarianThesis}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-stone-400 flex flex-wrap gap-x-4 gap-y-1">
                              <span>{t('Chiến lược:', 'Strategy:')} {sig.strategyName}</span>
                              {sig.coinQuality && (
                                <span>
                                  {t('Chất lượng tài sản:', 'Asset Quality:')} {sig.coinQuality.score}/100 ({td(sig.coinQuality.verdict)})
                                </span>
                              )}
                              <span>Risk Gate: {sig.riskGateNotes}</span>
                              {item.dominantMagnetSide && (
                                <span>{t('Nam châm Thanh lý:', 'Liquidation Magnet:')} {item.dominantMagnetSide}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards (< lg) */}
          <div className="lg:hidden space-y-2.5">
            {liveCandidates.map((item) => {
              const sig = item.signal;
              const dirTone =
                sig.direction === 'LONG'
                  ? 'text-emerald-400'
                  : sig.direction === 'SHORT'
                  ? 'text-rose-400'
                  : sig.direction === 'NO TRADE' || sig.direction === 'HIGH RISK'
                  ? 'text-rose-300'
                  : 'text-amber-300';
              const locked = isRecentlyLocked(sig);

              return (
                <div
                  key={`${sig.symbol}-${sig.timeframe}`}
                  data-testid={`radar-mobile-card-${sig.symbol}`}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <button
                        type="button"
                        onClick={() => onOpenCoin(sig.symbol)}
                        className="font-bold text-stone-100 hover:text-amber-300 inline-flex items-center gap-1"
                      >
                        <span>{sig.asset}/USDT</span>
                        <ExternalLink className="w-3 h-3 text-stone-500" />
                      </button>
                      <span className={`font-mono font-bold ${dirTone}`}>
                        {sig.direction} ({sig.qualityTier})
                      </span>
                      <span className="font-mono text-stone-500">{sig.timeframe.toUpperCase()}</span>
                    </div>
                    <div className="font-mono tabular-nums text-right">
                      <PriceFlashValue
                        value={sig.lastCheckedPrice || sig.referencePrice}
                        className="font-semibold text-stone-100"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-stone-400">
                    <span>
                      Conf <strong className="text-amber-300">{sig.confidenceScore}/100</strong> · R:R{' '}
                      <strong className="text-stone-200">1:{sig.riskReward}</strong>
                    </span>
                    <span
                      className={
                        sig.direction !== 'LONG' && sig.direction !== 'SHORT'
                          ? 'text-stone-400'
                          : item.inEntryZone
                          ? 'text-emerald-400 font-semibold'
                          : 'text-amber-300'
                      }
                    >
                      {sig.direction === 'NO TRADE'
                        ? t('Risk Gate chặn', 'Risk Gate Veto')
                        : sig.direction === 'HIGH RISK'
                        ? t('Biến động cao', 'High Volatility')
                        : sig.direction === 'WAIT'
                        ? t('Chờ xác nhận', 'Awaiting Confirmation')
                        : item.inEntryZone
                        ? t('Trong Entry Zone', 'Inside Entry Zone')
                        : `Entry ${item.distanceToEntryPct >= 0 ? '+' : ''}${item.distanceToEntryPct}%`}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums border-t border-stone-800/70 pt-2">
                    <div>
                      <div className="text-stone-500">Entry</div>
                      <div className="text-stone-200">{formatPrice(sig.entryZone.min)}</div>
                    </div>
                    <div>
                      <div className="text-stone-500">Stop Loss</div>
                      <div className="text-rose-400">{formatPrice(sig.stopLoss)}</div>
                    </div>
                    <div>
                      <div className="text-stone-500">TP1 / TP2</div>
                      <div className="text-emerald-400">{formatPrice(sig.takeProfit1)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleLock(sig.symbol)}
                      disabled={lockingSymbol === sig.symbol || locked}
                      className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium min-h-[32px] ${
                        locked
                          ? 'border-stone-800 text-stone-500'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      <Lock className="w-3 h-3" />
                      <span>{locked ? t('Đã lưu', 'Locked') : t('Lưu sổ cái', 'Lock Signal')}</span>
                    </button>

                    {onRunAgentDebate && (
                      <button
                        type="button"
                        disabled={isRunningAgentDebate}
                        onClick={() => void onRunAgentDebate(sig.symbol, sig.timeframe)}
                        className="inline-flex items-center gap-1 rounded border border-stone-700 bg-[#12100E] px-2.5 py-1 text-[11px] text-stone-200 min-h-[32px]"
                      >
                        <Cpu className="w-3 h-3 text-amber-400" />
                        <span>15 AI Agents</span>
                      </button>
                    )}

                    {onOpenPaperTrade && (sig.direction === 'LONG' || sig.direction === 'SHORT') && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPaperTrade({
                            symbol: sig.symbol,
                            side: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
                            stopLoss: sig.stopLoss,
                            takeProfit1: sig.takeProfit1,
                            takeProfit2: sig.takeProfit2,
                            signalId: sig.signalId,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 min-h-[32px]"
                      >
                        <Crosshair className="w-3 h-3" />
                        <span>{t('Mô phỏng', 'Paper Trade')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
};
