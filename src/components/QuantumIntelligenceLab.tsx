import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Scale, ShieldCheck, Waves } from 'lucide-react';
import { formatChartAxisPrice } from '../engine/candlestick';
import { QuantumConformalAnalysis, QuantumHorizonPoint } from '../engine/quantumSignals';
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

function resolveNonOverlappingBadges(
  items: Array<{ id: string; rawY: number; minGap: number }>,
  minY: number,
  maxY: number
): Record<string, number> {
  const sorted = [...items].sort((a, b) => a.rawY - b.rawY);
  const placed: Array<{ id: string; y: number; minGap: number }> = [];

  for (const item of sorted) {
    let y = Math.max(minY, Math.min(maxY, item.rawY));
    if (placed.length > 0) {
      const prev = placed[placed.length - 1];
      if (y - prev.y < item.minGap) {
        y = prev.y + item.minGap;
      }
    }
    placed.push({ id: item.id, y, minGap: item.minGap });
  }

  for (let i = placed.length - 1; i >= 0; i--) {
    if (i === placed.length - 1 && placed[i].y > maxY) {
      placed[i].y = maxY;
    }
    if (i < placed.length - 1 && placed[i + 1].y - placed[i].y < placed[i + 1].minGap) {
      placed[i].y = Math.max(minY, placed[i + 1].y - placed[i + 1].minGap);
    }
  }

  return placed.reduce<Record<string, number>>((acc, item) => {
    acc[item.id] = item.y;
    return acc;
  }, {});
}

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

  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(640);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);

  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const nextW = Math.floor(el.getBoundingClientRect().width);
      if (Number.isFinite(nextW) && nextW >= 260) {
        setChartWidth(nextW);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [analysis?.ready]);

  useEffect(() => {
    if (initialDecisionGate) {
      setDecisionGate(initialDecisionGate);
      setGateError(null);
    }
  }, [initialDecisionGate]);

  useEffect(() => {
    setDecisionGate(initialDecisionGate ?? null);
    setGateError(null);
    setHoveredStep(null);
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
    const width = Math.max(280, chartWidth);
    const isCompact = width < 480;
    const height = isCompact ? 236 : 258;
    const padLeft = isCompact ? 8 : 14;
    const padRight = isCompact ? 72 : 84;
    const padTop = 16;
    const padBottom = 28;
    const plotW = Math.max(120, width - padLeft - padRight);
    const plotH = Math.max(100, height - padTop - padBottom);

    const allPrices = [
      analysis.currentPrice,
      ...pts.flatMap((p) => [p.conformalLow95, p.conformalHigh95, p.p10, p.p90]),
    ].filter((v) => Number.isFinite(v) && v > 0);

    if (allPrices.length === 0) return null;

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

    const lastPoint = pts[pts.length - 1];
    const endUpperY = yForPrice(lastPoint.conformalHigh95);
    const endMedianY = yForPrice(lastPoint.p50);
    const endLowerY = yForPrice(lastPoint.conformalLow95);

    const resolvedBadges = resolveNonOverlappingBadges(
      [
        { id: 'upper', rawY: endUpperY, minGap: 20 },
        { id: 'median', rawY: endMedianY, minGap: 20 },
        { id: 'lower', rawY: endLowerY, minGap: 20 },
      ],
      padTop + 9,
      padTop + plotH - 9
    );

    const gridTicks = [0.2, 0.45, 0.7, 0.92].map((ratio) => {
      const price = minY + rangeY * (1 - ratio);
      const y = padTop + plotH * ratio;
      const nearBadge = Object.values(resolvedBadges).some((by) => Math.abs(by - y) < 16);
      return { price, y, hideLabel: nearBadge };
    });

    const stepInterval = pts.length <= 6 ? 2 : pts.length <= 12 ? 3 : 6;
    const xTicks: number[] = [];
    for (let s = 0; s <= pts.length; s += stepInterval) {
      xTicks.push(s);
    }
    if (xTicks[xTicks.length - 1] !== pts.length) {
      xTicks.push(pts.length);
    }

    return {
      width,
      height,
      isCompact,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      plotRight: width - padRight,
      plotBottom: padTop + plotH,
      spotY: startPt.y,
      conf95Area: toPolygon(confUpper, confLower),
      iqrArea: toPolygon(p75Line, p25Line),
      confUpperLine: toPolyline(confUpper),
      confLowerLine: toPolyline(confLower),
      medianPoints: toPolyline(medianLine),
      endX: xForStep(pts.length),
      endMedianY,
      endUpperY,
      endLowerY,
      badgeUpperY: resolvedBadges.upper,
      badgeMedianY: resolvedBadges.median,
      badgeLowerY: resolvedBadges.lower,
      gridTicks,
      xTicks,
      xForStep,
      yForPrice,
      pts,
      lastPoint,
    };
  }, [analysis, chartWidth]);

  const activeHoverPoint: QuantumHorizonPoint | null = useMemo(() => {
    if (!chartGeometry || hoveredStep === null || hoveredStep < 1) return null;
    return chartGeometry.pts.find((p) => p.step === hoveredStep) ?? null;
  }, [chartGeometry, hoveredStep]);

  const handlePointerInspect = (e: React.PointerEvent<SVGRectElement>) => {
    if (!chartGeometry) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const relX = ((e.clientX - rect.left) / rect.width) * chartGeometry.plotW;
    const rawStep = Math.round((relX / chartGeometry.plotW) * chartGeometry.pts.length);
    const clampedStep = Math.max(1, Math.min(chartGeometry.pts.length, rawStep));
    setHoveredStep(clampedStep);
  };

  const regimeText =
    analysis?.spectralRegime === 'STRUCTURED_TREND'
      ? t('Xu hướng có cấu trúc', 'Structured Trend')
      : analysis?.spectralRegime === 'CYCLICAL_ROTATION'
      ? t('Dao động chu kỳ', 'Cyclical Rotation')
      : t('Nhiễu Entropy cao', 'High-Entropy Noise');

  const spotBaseline = currentPrice || analysis?.currentPrice || 0;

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
            <Scale className="w-3.5 h-3.5 shrink-0" />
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
          <div ref={chartBoxRef} className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 sm:p-4 space-y-2.5">
            {/* Key Header Metrics */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
              <div className="text-stone-300">
                <span className="text-stone-400">Spot</span>{' '}
                <span className="font-semibold text-stone-100">{formatPrice(spotBaseline)}</span>
                <span className="text-stone-600 mx-1.5">·</span>
                <span className="text-stone-400">Kalman</span>{' '}
                <span className="text-stone-200">{formatPrice(analysis.kalmanFairPrice)}</span>{' '}
                <span className={analysis.kalmanSlopePerBarPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  ({analysis.kalmanSlopePerBarPct >= 0 ? '+' : ''}
                  {analysis.kalmanSlopePerBarPct}%/bar)
                </span>
              </div>
              <div className="text-stone-300">
                <span className="text-stone-400">P50 (T+{horizonBars}):</span>{' '}
                <strong className="text-amber-300">{formatPrice(analysis.terminalMedianPrice)}</strong>{' '}
                <span className={analysis.expectedMedianReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  ({analysis.expectedMedianReturnPct >= 0 ? '+' : ''}
                  {analysis.expectedMedianReturnPct}%)
                </span>
              </div>
            </div>

            {/* Clean Legend + Live Tap/Hover Readout */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-stone-800/70 py-1.5 text-[11px] text-stone-400">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-3.5 bg-amber-400 rounded-full" />
                  <span className="text-stone-300">P50 {t('Trung vị', 'Median')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500/35 border border-amber-400/50" />
                  <span>P25–P75 Student-t</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500/12 border border-dashed border-emerald-400/60" />
                  <span>Conformal 95%</span>
                </span>
              </div>
              {activeHoverPoint ? (
                <div
                  data-testid="quantum-fan-hover-readout"
                  className="font-mono tabular-nums text-[11px] text-stone-200 flex flex-wrap items-center gap-x-2.5"
                >
                  <span className="font-semibold text-amber-300">T+{activeHoverPoint.step}</span>
                  <span>P50 {formatPrice(activeHoverPoint.p50)}</span>
                  <span className="text-stone-400">
                    IQR {formatChartAxisPrice(activeHoverPoint.p25)}–{formatChartAxisPrice(activeHoverPoint.p75)}
                  </span>
                  <span className="text-emerald-300">+{formatChartAxisPrice(activeHoverPoint.conformalHigh95)}</span>
                  <span className="text-rose-300">{formatChartAxisPrice(activeHoverPoint.conformalLow95)}</span>
                </div>
              ) : (
                <span className="text-[10.5px] text-stone-500">
                  {t('Chạm hoặc rê chuột lên biểu đồ để xem từng mốc T+k', 'Hover or tap chart to inspect T+k values')}
                </span>
              )}
            </div>

            {chartGeometry && (
              <svg
                data-testid="quantum-fan-chart"
                width={chartGeometry.width}
                height={chartGeometry.height}
                viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                className="block w-full select-none touch-pan-y"
                role="img"
                aria-label={t('Biểu đồ hình quạt Conformal 95% và Student-t Monte Carlo', 'Conformal 95% and Student-t Monte Carlo fan chart')}
              >
                {/* Horizontal Price Gridlines + Right-Axis Scale Ticks */}
                {chartGeometry.gridTicks.map((tick, idx) => (
                  <g key={idx}>
                    <line
                      x1={chartGeometry.padLeft}
                      y1={tick.y}
                      x2={chartGeometry.plotRight}
                      y2={tick.y}
                      stroke="#1E1B18"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                    {!tick.hideLabel && (
                      <text
                        x={chartGeometry.plotRight + 6}
                        y={tick.y + 3.5}
                        fill="#78716C"
                        fontSize="10.5"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {formatChartAxisPrice(tick.price)}
                      </text>
                    )}
                  </g>
                ))}

                {/* Conformal 95% outer envelope */}
                <path d={chartGeometry.conf95Area} fill="rgba(245, 158, 11, 0.10)" />
                {/* Student-t P25-P75 interquartile range */}
                <path d={chartGeometry.iqrArea} fill="rgba(245, 158, 11, 0.25)" />

                {/* Spot reference hairline */}
                <line
                  x1={chartGeometry.padLeft}
                  y1={chartGeometry.spotY}
                  x2={chartGeometry.plotRight}
                  y2={chartGeometry.spotY}
                  stroke="rgba(168, 162, 158, 0.5)"
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                <text
                  x={chartGeometry.padLeft + 4}
                  y={Math.max(chartGeometry.padTop + 10, chartGeometry.spotY - 5)}
                  fill="#A8A29E"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  Spot
                </text>

                {/* Upper & lower Conformal 95% bounds */}
                <polyline
                  fill="none"
                  stroke="rgba(52, 211, 153, 0.85)"
                  strokeWidth={1.35}
                  strokeDasharray="3 3"
                  points={chartGeometry.confUpperLine}
                />
                <polyline
                  fill="none"
                  stroke="rgba(251, 113, 133, 0.85)"
                  strokeWidth={1.35}
                  strokeDasharray="3 3"
                  points={chartGeometry.confLowerLine}
                />

                {/* Median P50 curve */}
                <polyline
                  fill="none"
                  stroke="#FBBF24"
                  strokeWidth={2.25}
                  points={chartGeometry.medianPoints}
                />

                {/* X-Axis Baseline & Crisp Step Ticks */}
                <line
                  x1={chartGeometry.padLeft}
                  y1={chartGeometry.plotBottom}
                  x2={chartGeometry.plotRight}
                  y2={chartGeometry.plotBottom}
                  stroke="#292524"
                  strokeWidth={1}
                />
                {chartGeometry.xTicks.map((step, i) => {
                  const tx = chartGeometry.xForStep(step);
                  const anchor = i === 0 ? 'start' : i === chartGeometry.xTicks.length - 1 ? 'end' : 'middle';
                  return (
                    <g key={step}>
                      <line
                        x1={tx}
                        y1={chartGeometry.plotBottom}
                        x2={tx}
                        y2={chartGeometry.plotBottom + 4}
                        stroke="#44403C"
                        strokeWidth={1}
                      />
                      <text
                        x={tx}
                        y={chartGeometry.plotBottom + 16}
                        textAnchor={anchor}
                        fill="#A8A29E"
                        fontSize="10.5"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        T+{step}
                      </text>
                    </g>
                  );
                })}

                {/* End markers */}
                <circle cx={chartGeometry.endX} cy={chartGeometry.endUpperY} r={2.5} fill="#34D399" />
                <circle cx={chartGeometry.endX} cy={chartGeometry.endMedianY} r={4} fill="#FBBF24" stroke="#0A0908" strokeWidth={1.5} />
                <circle cx={chartGeometry.endX} cy={chartGeometry.endLowerY} r={2.5} fill="#FB7185" />

                {/* Non-overlapping Right-Axis Price Badges (1:1 CSS px, always legible on mobile) */}
                {/* Upper Conformal 95% */}
                <g transform={`translate(${chartGeometry.endX + 4}, ${chartGeometry.badgeUpperY - 9})`}>
                  <rect
                    width={chartGeometry.padRight - 6}
                    height={18}
                    rx={3}
                    fill="#064E3B"
                    stroke="#34D399"
                    strokeOpacity={0.55}
                    strokeWidth={0.9}
                  />
                  <text
                    x={5}
                    y={12.5}
                    fill="#A7F3D0"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    {formatChartAxisPrice(chartGeometry.lastPoint.conformalHigh95)}
                  </text>
                </g>

                {/* Median P50 Terminal Highlight Pill */}
                <g transform={`translate(${chartGeometry.endX + 4}, ${chartGeometry.badgeMedianY - 9.5})`}>
                  <rect
                    width={chartGeometry.padRight - 6}
                    height={19}
                    rx={3}
                    fill="#F59E0B"
                    stroke="#0A0908"
                    strokeWidth={1}
                  />
                  <text
                    x={5}
                    y={13}
                    fill="#0A0908"
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    {formatChartAxisPrice(chartGeometry.lastPoint.p50)}
                  </text>
                </g>

                {/* Lower Conformal 95% */}
                <g transform={`translate(${chartGeometry.endX + 4}, ${chartGeometry.badgeLowerY - 9})`}>
                  <rect
                    width={chartGeometry.padRight - 6}
                    height={18}
                    rx={3}
                    fill="#4C0519"
                    stroke="#FB7185"
                    strokeOpacity={0.55}
                    strokeWidth={0.9}
                  />
                  <text
                    x={5}
                    y={12.5}
                    fill="#FECDD3"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    {formatChartAxisPrice(chartGeometry.lastPoint.conformalLow95)}
                  </text>
                </g>

                {/* Active Interactive Crosshair */}
                {activeHoverPoint && (
                  <g pointerEvents="none">
                    <line
                      x1={chartGeometry.xForStep(activeHoverPoint.step)}
                      y1={chartGeometry.padTop}
                      x2={chartGeometry.xForStep(activeHoverPoint.step)}
                      y2={chartGeometry.plotBottom}
                      stroke="#A8A29E"
                      strokeDasharray="2 2"
                      strokeWidth={1}
                    />
                    <circle
                      cx={chartGeometry.xForStep(activeHoverPoint.step)}
                      cy={chartGeometry.yForPrice(activeHoverPoint.conformalHigh95)}
                      r={3}
                      fill="#34D399"
                    />
                    <circle
                      cx={chartGeometry.xForStep(activeHoverPoint.step)}
                      cy={chartGeometry.yForPrice(activeHoverPoint.p50)}
                      r={4.5}
                      fill="#FBBF24"
                      stroke="#0A0908"
                      strokeWidth={1.5}
                    />
                    <circle
                      cx={chartGeometry.xForStep(activeHoverPoint.step)}
                      cy={chartGeometry.yForPrice(activeHoverPoint.conformalLow95)}
                      r={3}
                      fill="#FB7185"
                    />
                  </g>
                )}

                {/* Pointer Capture Hitbox */}
                <rect
                  x={chartGeometry.padLeft}
                  y={chartGeometry.padTop}
                  width={chartGeometry.plotW}
                  height={chartGeometry.plotH}
                  fill="transparent"
                  className="cursor-crosshair"
                  onPointerDown={handlePointerInspect}
                  onPointerMove={handlePointerInspect}
                  onPointerLeave={() => setHoveredStep(null)}
                />
              </svg>
            )}

            {/* Terminal Bound Summary Strip (Always Readable Numerals on Mobile & Desktop) */}
            <div className="grid grid-cols-3 gap-2 border-t border-stone-800/70 pt-2 text-[11px] font-mono tabular-nums">
              <div>
                <div className="text-stone-500 text-[10px]">{t('Cận dưới 95%', 'Lower 95%')}</div>
                <div className="font-semibold text-rose-300">{formatPrice(analysis.conformal95LowerEnd)}</div>
              </div>
              <div className="text-center">
                <div className="text-stone-500 text-[10px]">{t('Trung vị P50', 'Median P50')}</div>
                <div className="font-bold text-amber-300">{formatPrice(analysis.terminalMedianPrice)}</div>
              </div>
              <div className="text-right">
                <div className="text-stone-500 text-[10px]">{t('Cận trên 95%', 'Upper 95%')}</div>
                <div className="font-semibold text-emerald-300">{formatPrice(analysis.conformal95UpperEnd)}</div>
              </div>
            </div>
          </div>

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
