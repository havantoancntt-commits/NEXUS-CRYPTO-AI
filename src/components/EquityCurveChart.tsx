import React, { useEffect, useRef, useState } from 'react';
import { useLocale } from '../i18n/LocaleContext';

interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export const EquityCurveChart: React.FC<{ data: EquityPoint[]; initialCapital: number }> = ({
  data,
  initialCapital,
}) => {
  const { t } = useLocale();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(640);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (Number.isFinite(next) && next >= 260) {
        setChartWidth(next);
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [data.length]);

  if (data.length < 2) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-stone-800 bg-[#14120F] text-sm text-stone-400">
        {t('Chưa đủ điểm dữ liệu để vẽ đường cong vốn.', 'Insufficient data points to render equity curve.')}
      </div>
    );
  }

  const width = Math.max(280, chartWidth);
  const isCompact = width < 480;
  const height = isCompact ? 200 : 220;
  const padL = isCompact ? 56 : 64;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const plotW = Math.max(120, width - padL - padR);
  const plotH = Math.max(90, height - padT - padB);

  const equities = data.map((d) => d.equity);
  const minEq = Math.min(initialCapital, ...equities) * 0.99;
  const maxEq = Math.max(initialCapital, ...equities) * 1.01;
  const xStep = plotW / (data.length - 1);

  const yOf = (eq: number) => padT + plotH * (1 - (eq - minEq) / Math.max(1, maxEq - minEq));
  const path = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${(padL + i * xStep).toFixed(1)},${yOf(d.equity).toFixed(1)}`)
    .join(' ');

  const areaPath = `${path} L${(padL + (data.length - 1) * xStep).toFixed(1)},${padT + plotH} L${padL},${padT + plotH} Z`;
  const lastEq = data[data.length - 1].equity;
  const strokeColor = lastEq >= initialCapital ? '#10B981' : '#EF4444';
  const activePoint = hoveredIdx !== null ? data[hoveredIdx] ?? null : null;

  const handleInspect = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const relX = ((e.clientX - rect.left) / rect.width) * plotW;
    const idx = Math.max(0, Math.min(data.length - 1, Math.round(relX / xStep)));
    setHoveredIdx(idx);
  };

  return (
    <div ref={containerRef} className="rounded-xl border border-stone-800 bg-[#14120F] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
        <span>{t('Đường cong vốn (Equity Curve)', 'Equity Curve')}</span>
        <span className="font-mono tabular-nums text-stone-200">
          {activePoint ? (
            <>
              ${activePoint.equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              <span className="text-rose-400 ml-2">DD -{activePoint.drawdownPct.toFixed(2)}%</span>
            </>
          ) : (
            <>
              {t('Vốn cuối:', 'Final Equity:')} ${lastEq.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </>
          )}
        </span>
      </div>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block w-full select-none">
        {[0, 0.5, 1].map((r) => {
          const val = minEq + (maxEq - minEq) * (1 - r);
          const y = padT + plotH * r;
          return (
            <g key={r}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#26211B" strokeDasharray="3 3" />
              <text
                x={padL - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="#94A3B8"
                fontSize="10.5"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                ${Math.round(val).toLocaleString('en-US')}
              </text>
            </g>
          );
        })}
        <line
          x1={padL}
          x2={width - padR}
          y1={yOf(initialCapital)}
          y2={yOf(initialCapital)}
          stroke="#475569"
          strokeDasharray="4 4"
        />
        <path d={areaPath} fill={strokeColor} opacity={0.14} />
        <path d={path} fill="none" stroke={strokeColor} strokeWidth="2.2" />
        {activePoint && hoveredIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={padL + hoveredIdx * xStep}
              x2={padL + hoveredIdx * xStep}
              y1={padT}
              y2={padT + plotH}
              stroke="#94A3B8"
              strokeDasharray="2 2"
            />
            <circle
              cx={padL + hoveredIdx * xStep}
              cy={yOf(activePoint.equity)}
              r={4}
              fill={strokeColor}
              stroke="#14120F"
              strokeWidth={1.5}
            />
          </g>
        )}
        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          fill="transparent"
          className="cursor-crosshair"
          onPointerDown={handleInspect}
          onPointerMove={handleInspect}
          onPointerLeave={() => setHoveredIdx(null)}
        />
      </svg>
    </div>
  );
};
