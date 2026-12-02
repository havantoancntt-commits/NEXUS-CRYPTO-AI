import React from 'react';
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
  if (data.length < 2) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-stone-800 bg-[#14120F] text-sm text-stone-400">
        {t('Chưa đủ điểm dữ liệu để vẽ đường cong vốn.', 'Insufficient data points to render equity curve.')}
      </div>
    );
  }

  const width = 760;
  const height = 220;
  const padL = 54;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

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

  return (
    <div className="rounded-xl border border-stone-800 bg-[#14120F] p-3">
      <div className="mb-2 flex items-center justify-between text-xs text-stone-400">
        <span>{t('Đường cong vốn (Equity Curve)', 'Equity Curve')}</span>
        <span className="font-mono tabular-nums text-stone-200">
          {t('Vốn cuối:', 'Final Equity:')} ${lastEq.toLocaleString('en-US', { minimumFractionDigits: 2 })}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {[0, 0.5, 1].map((r) => {
          const val = minEq + (maxEq - minEq) * (1 - r);
          const y = padT + plotH * r;
          return (
            <g key={r}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#26211B" strokeDasharray="3 3" />
              <text x={4} y={y + 4} fill="#64748B" fontSize="10" fontFamily="JetBrains Mono, monospace">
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
        <path d={areaPath} fill={strokeColor} opacity={0.12} />
        <path d={path} fill="none" stroke={strokeColor} strokeWidth="2" />
      </svg>
    </div>
  );
};
