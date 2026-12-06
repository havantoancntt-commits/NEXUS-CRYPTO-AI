import React, { useEffect, useMemo, useState } from 'react';
import { BrainCircuit, RefreshCw, ShieldCheck, Waves } from 'lucide-react';
import { QuantumConformalAnalysis } from '../engine/quantumSignals';
import { CalibratedDecisionGateResult, OHLCV, Timeframe } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatPrice } from '../utils/format';
import { runQuantumAnalysisInWorker } from '../utils/quantWorkerClient';

interface QuantumIntelligenceLabProps {
  candles: OHLCV[];
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  initialDecisionGate?: CalibratedDecisionGateResult;
}

const HORIZON_OPTIONS = [6, 12, 24] as const;

export const QuantumIntelligenceLab: React.FC<QuantumIntelligenceLabProps> = ({
  candles,
  symbol,
  timeframe,
  currentPrice,
  initialDecisionGate,
}) => {
  const { t } = useLocale();
  const [horizonBars, setHorizonBars] = useState<6 | 12 | 24>(12);
  const [seedNonce, setSeedNonce] = useState(0);
  const [analysis, setAnalysis] = useState<QuantumConformalAnalysis | null>(null);
  const [engineUsed, setEngineUsed] = useState<'WEB_WORKER' | 'MAIN_THREAD'>('WEB_WORKER');
  const [computing, setComputing] = useState(false);

  const [decisionGate, setDecisionGate] = useState<CalibratedDecisionGateResult | null>(
    initialDecisionGate ?? null
  );
  const [gateLoading, setGateLoading] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

  useEffect(() => {
    if (initialDecisionGate) {
      setDecisionGate(initialDecisionGate);
      setGateError(null);
    }
  }, [initialDecisionGate]);

  useEffect(() => {
    setDecisionGate(initialDecisionGate ?? null);
    setGateError(null);
  }, [symbol, timeframe]);

  useEffect(() => {
    let cancelled = false;
    if (!candles || candles.length === 0) {
      setAnalysis(null);
      return;
    }
    setComputing(true);
    const customSeed = seedNonce > 0 ? seedNonce * 7919 + horizonBars * 101 : undefined;
    void runQuantumAnalysisInWorker({
      candles,
      symbol,
      timeframe,
      horizonBars,
      simulations: 5000,
      seed: customSeed,
    })
      .then((res) => {
        if (cancelled) return;
        setAnalysis(res.analysis);
        setEngineUsed(res.executionEngine);
      })
      .finally(() => {
        if (!cancelled) setComputing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [candles.length, candles[candles.length - 1]?.close, symbol, timeframe, horizonBars, seedNonce]);

  const handleRunDecisionGate = async () => {
    setGateLoading(true);
    setGateError(null);
    try {
      const res = await fetchJsonSafe<{ decisionGate: CalibratedDecisionGateResult }>(
        '/api/ai/decision-gate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol, timeframe }),
        },
        t('Không thể chạy Gemini Decision Gate', 'Failed to invoke Gemini Decision Gate')
      );
      setDecisionGate(res.decisionGate);
    } catch (err) {
      setGateError(err instanceof Error ? err.message : t('Lỗi gọi Decision Gate', 'Decision Gate error'));
    } finally {
      setGateLoading(false);
    }
  };

  const chartGeometry = useMemo(() => {
    if (!analysis || !analysis.ready || analysis.horizonPoints.length === 0) return null;
    const pts = analysis.horizonPoints;
    const width = 760;
    const height = 220;
    const padLeft = 18;
    const padRight = 76;
    const padTop = 18;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const allPrices = [
      analysis.currentPrice,
      ...pts.flatMap((p) => [p.conformalLow95, p.conformalHigh95, p.p10, p.p90]),
    ].filter((v) => Number.isFinite(v) && v > 0);

    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    const span = Math.max(1e-9, maxP - minP);
    const minY = minP - span * 0.08;
    const maxY = maxP + span * 0.08;
    const rangeY = Math.max(1e-9, maxY - minY);

    const xForStep = (step: number) => padLeft + (step / pts.length) * plotW;
    const yForPrice = (price: number) => padTop + (1 - (price - minY) / rangeY) * plotH;

    const startPt = { x: xForStep(0), y: yForPrice(analysis.currentPrice) };

    const confUpper = [startPt, ...pts.map((p) => ({ x: xForStep(p.step), y: yForPrice(p.conformalHigh95) }))];
    const confLower = [startPt, ...pts.map((p) => ({ x: xForStep(p.step), y: yForPrice(p.conformalLow95) }))];
    const p75Line = [startPt, ...pts.map((p) => ({ x: xForStep(p.step), y: yForPrice(p.p75) }))];
    const p25Line = [startPt, ...pts.map((p) => ({ x: xForStep(p.step), y: yForPrice(p.p25) }))];
    const medianLine = [startPt, ...pts.map((p) => ({ x: xForStep(p.step), y: yForPrice(p.p50) }))];

    const toPolyline = (arr: Array<{ x: number; y: number }>) =>
      arr.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');

    const toPolygon = (
      upper: Array<{ x: number; y: number }>,
      lower: Array<{ x: number; y: number }>
    ) => {
      const merged = [...upper, ...[...lower].reverse()];
      return merged.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ') + ' Z';
    };

    return {
      width,
      height,
      padLeft,
      padRight,
      spotY: startPt.y,
      plotRight: width - padRight,
      conf95Area: toPolygon(confUpper, confLower),
      iqrArea: toPolygon(p75Line, p25Line),
      confUpperLine: toPolyline(confUpper),
      confLowerLine: toPolyline(confLower),
      medianPoints: toPolyline(medianLine),
      endX: xForStep(pts.length),
      endMedianY: yForPrice(pts[pts.length - 1].p50),
      endUpperY: yForPrice(pts[pts.length - 1].conformalHigh95),
      endLowerY: yForPrice(pts[pts.length - 1].conformalLow95),
      lastPoint: pts[pts.length - 1],
    };
  }, [analysis]);

  const regimeText =
    analysis?.spectralRegime === 'STRUCTURED_TREND'
      ? t('Xu hướng có cấu trúc', 'Structured Trend')
      : analysis?.spectralRegime === 'CYCLICAL_ROTATION'
      ? t('Dao động chu kỳ', 'Cyclical Rotation')
      : t('Nhiễu Entropy cao', 'High-Entropy Noise');

  return (
    <section
      data-testid="quantum-intelligence-lab"
      aria-label={t('Phòng thí nghiệm Conformal & Monte Carlo', 'Conformal & Fat-Tail Monte Carlo Lab')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Waves className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm sm:text-base font-semibold text-stone-100 truncate">
              {t('Mô phỏng Conformal & Đuôi dày Student-t', 'Conformal Prediction & Fat-Tail Simulation')} · {symbol}
            </h3>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-stone-400">
            Split-Conformal OOS · Student-t (df=5, 5,000 paths) ·{' '}
            {engineUsed === 'WEB_WORKER' ? 'Web Worker Off-Thread' : 'Sync Compute'}
            {analysis?.computeMs !== undefined ? ` (${analysis.computeMs}ms)` : ''}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('Chân trời mô phỏng', 'Forecast Horizon')}
            className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1"
          >
            {HORIZON_OPTIONS.map((h) => (
              <button
                key={h}
                type="button"
                data-testid={`quantum-horizon-${h}`}
                onClick={() => setHorizonBars(h)}
                className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md transition-colors whitespace-nowrap min-h-[34px] ${
                  horizonBars === h
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {h} {t('nến', 'bars')}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={computing}
            onClick={() => setSeedNonce((n) => n + 1)}
            data-testid="quantum-reseed-btn"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-50 min-h-[38px] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${computing ? 'animate-spin' : ''}`} />
            <span>{t('Chạy lại 5,000 mẫu', 'Resample 5,000 Paths')}</span>
          </button>

          <button
            type="button"
            disabled={gateLoading}
            onClick={handleRunDecisionGate}
            data-testid="quantum-decision-gate-btn"
            className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-3 py-1.5 text-xs font-semibold disabled:opacity-50 min-h-[38px] whitespace-nowrap"
          >
            <BrainCircuit className="w-3.5 h-3.5" />
            <span>
              {gateLoading
                ? t('Đang hiệu chuẩn...', 'Calibrating...')
                : t('Gemini Decision Gate', 'Gemini Decision Gate')}
            </span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      {!analysis || !analysis.ready ? (
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-5 text-xs text-stone-400 text-center">
          {computing
            ? t('Đang chạy 5,000 kịch bản Student-t trong Web Worker...', 'Running 5,000 Student-t simulations in Web Worker...')
            : analysis?.reasonVi || t('Chưa đủ dữ liệu nến để hiệu chuẩn Conformal Prediction.', 'Insufficient candle history for Conformal calibration.')}
        </div>
      ) : (
        <div className="space-y-4">
          {/* SVG Conformal & Student-t Fan Chart */}
          {chartGeometry && (
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400 mb-2">
                <span>
                  Spot {formatPrice(currentPrice || analysis.currentPrice)} · Kalman Fair{' '}
                  {formatPrice(analysis.kalmanFairPrice)} ({analysis.kalmanSlopePerBarPct >= 0 ? '+' : ''}
                  {analysis.kalmanSlopePerBarPct}%/bar)
                </span>
                <span>
                  P50 End: <strong className="text-amber-300">{formatPrice(analysis.terminalMedianPrice)}</strong> (
                  {analysis.expectedMedianReturnPct >= 0 ? '+' : ''}
                  {analysis.expectedMedianReturnPct}%)
                </span>
              </div>

              <svg
                data-testid="quantum-fan-chart"
                viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                className="w-full h-44 sm:h-52 overflow-visible"
                role="img"
                aria-label={t('Biểu đồ hình quạt Conformal 95% và Student-t Monte Carlo', 'Conformal 95% and Student-t Monte Carlo fan chart')}
              >
                {/* Conformal 95% outer envelope */}
                <path d={chartGeometry.conf95Area} fill="rgba(245, 158, 11, 0.10)" />
                {/* Student-t P25-P75 interquartile range */}
                <path d={chartGeometry.iqrArea} fill="rgba(245, 158, 11, 0.24)" />
                {/* Spot reference hairline */}
                <line
                  x1={chartGeometry.padLeft}
                  y1={chartGeometry.spotY}
                  x2={chartGeometry.plotRight}
                  y2={chartGeometry.spotY}
                  stroke="rgba(168, 162, 158, 0.45)"
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                {/* Upper & lower Conformal 95% bounds */}
                <polyline
                  fill="none"
                  stroke="rgba(16, 185, 129, 0.7)"
                  strokeWidth={1.25}
                  strokeDasharray="3 3"
                  points={chartGeometry.confUpperLine}
                />
                <polyline
                  fill="none"
                  stroke="rgba(244, 63, 94, 0.7)"
                  strokeWidth={1.25}
                  strokeDasharray="3 3"
                  points={chartGeometry.confLowerLine}
                />
                {/* Median P50 curve */}
                <polyline
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth={2.25}
                  points={chartGeometry.medianPoints}
                />
                {/* End markers & crisp right-edge values */}
                <circle cx={chartGeometry.endX} cy={chartGeometry.endMedianY} r={3.5} fill="#fbbf24" />
                <text
                  x={chartGeometry.endX + 6}
                  y={chartGeometry.endUpperY + 4}
                  fill="#34d399"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {formatPrice(chartGeometry.lastPoint.conformalHigh95)}
                </text>
                <text
                  x={chartGeometry.endX + 6}
                  y={chartGeometry.endMedianY + 4}
                  fill="#fbbf24"
                  fontSize="10"
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  {formatPrice(chartGeometry.lastPoint.p50)}
                </text>
                <text
                  x={chartGeometry.endX + 6}
                  y={chartGeometry.endLowerY + 4}
                  fill="#fb7185"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {formatPrice(chartGeometry.lastPoint.conformalLow95)}
                </text>
              </svg>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-stone-500 pt-1">
                <span>T+0</span>
                <span>
                  {t('Vùng mờ: Conformal 95% (phi tham số)', 'Outer Shaded: 95% Split-Conformal')} ·{' '}
                  {t('Vùng đậm: P25–P75 Student-t', 'Inner Band: P25–P75 Student-t')}
                </span>
                <span>T+{horizonBars}</span>
              </div>
            </div>
          )}

          {/* 4-Column Quant Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1">
              <div className="text-stone-400">{t('Biên Conformal 95%', 'Conformal 95% Envelope')}</div>
              <div className="font-mono tabular-nums font-bold text-stone-100">
                {formatPrice(analysis.conformal95LowerEnd)} – {formatPrice(analysis.conformal95UpperEnd)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                OOS Coverage: {analysis.empiricalCoverage95Pct}% (q95={analysis.conformalQ95Mult}σ)
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1">
              <div className="text-stone-400">{t('Rủi ro Đuôi & Bứt phá', 'Tail Drawdown / Breakout')}</div>
              <div className="font-mono tabular-nums font-bold">
                <span className="text-rose-400">P05 {analysis.p05TailDrawdownPct}%</span>
                <span className="text-stone-600 mx-1.5">/</span>
                <span className="text-emerald-400">P95 +{analysis.p95UpsideTargetPct}%</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                Breakout {analysis.upwardBreakoutProbPct}% · Stress {analysis.downwardStressProbPct}%
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1">
              <div className="text-stone-400">{t('Phổ Chu kỳ & Entropy', 'Spectral Cycle & Entropy')}</div>
              <div className="font-mono tabular-nums font-bold text-amber-300">
                {analysis.dominantCycleBars ? `${analysis.dominantCycleBars} ${t('nến/chu kỳ', 'bars/cycle')}` : t('Phi chu kỳ', 'Aperiodic')}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-400">
                H={analysis.normalizedEntropy} · {regimeText}
              </div>
            </div>

            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1" data-testid="quantum-decision-gate-card">
              <div className="flex items-center justify-between text-stone-400">
                <span>Gemini Decisions API</span>
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
              </div>
              {gateError ? (
                <div className="text-[11px] text-rose-300 leading-snug">{gateError}</div>
              ) : decisionGate ? (
                decisionGate.available ? (
                  <div className="space-y-1">
                    <div className="font-mono tabular-nums font-bold text-emerald-300">
                      Viability {decisionGate.tradeViabilityProbPct ?? '—'}% · {decisionGate.executionPosture ?? '—'}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-stone-400">
                      {decisionGate.macroRegime} · Trap {decisionGate.trapRiskScoreNormalizedPct ?? '—'}% ({decisionGate.latencyMs ?? 0}ms)
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-amber-200/90 leading-snug">
                    {decisionGate.reason || t('Chưa kích hoạt Gemini Decisions API.', 'Gemini Decisions API unavailable.')}
                  </div>
                )
              ) : (
                <div className="text-[11px] text-stone-400 leading-snug">
                  {t(
                    'Nhấn "Gemini Decision Gate" để chấm xác suất hiệu chuẩn (0 output tokens).',
                    'Click "Gemini Decision Gate" for calibrated probability scoring.'
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
