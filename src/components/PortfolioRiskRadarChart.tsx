import React, { useMemo } from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import {
  computePortfolioRiskRadarAxes,
  PortfolioRiskRadarPoint,
  PortfolioRiskSummary,
} from '../engine/portfolio';
import { useLocale } from '../i18n/LocaleContext';

interface PortfolioRiskRadarChartProps {
  riskSummary: PortfolioRiskSummary | null;
  accountEquityUsd: number;
}

export const PortfolioRiskRadarChart: React.FC<PortfolioRiskRadarChartProps> = ({
  riskSummary,
  accountEquityUsd,
}) => {
  const { t, td } = useLocale();
  const radar = useMemo(() => {
    if (!riskSummary || riskSummary.totalNotionalUsd <= 0) return null;
    return computePortfolioRiskRadarAxes(riskSummary, accountEquityUsd);
  }, [riskSummary, accountEquityUsd]);

  if (!riskSummary || !radar) {
    return (
      <div
        data-testid="portfolio-risk-radar-empty"
        className="rounded-lg border border-stone-800/90 bg-[#0A0908] px-4 py-6 text-center text-xs text-stone-400"
      >
        {t(
          'Chưa có vị thế đang mở để vẽ biểu đồ Radar đánh giá đa chiều mức độ rủi ro danh mục.',
          'No open positions yet to plot multi-axis portfolio risk radar.'
        )}
      </div>
    );
  }

  const toneStyles =
    radar.severityTone === 'rose'
      ? {
          stroke: '#FB7185',
          fill: '#F43F5E',
          textClass: 'text-rose-400',
          borderClass: 'border-rose-500/40',
        }
      : radar.severityTone === 'amber'
      ? {
          stroke: '#FBBF24',
          fill: '#F59E0B',
          textClass: 'text-amber-400',
          borderClass: 'border-amber-500/40',
        }
      : {
          stroke: '#34D399',
          fill: '#10B981',
          textClass: 'text-emerald-400',
          borderClass: 'border-emerald-500/40',
        };

  return (
    <div
      data-testid="portfolio-risk-radar-chart"
      className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-stone-200">
          {t('Biểu đồ Radar Mức độ Rủi ro Danh mục (Recharts)', 'Portfolio Risk Radar (Recharts)')}
        </span>
        <span className={`font-mono font-bold tabular-nums ${toneStyles.textClass}`}>
          {t('Rủi ro', 'Risk')} {td(radar.severityLabel)} · {riskSummary.portfolioRiskScore}/100
        </span>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-2 rounded-xs inline-block border"
              style={{
                backgroundColor: `${toneStyles.fill}44`,
                borderColor: toneStyles.stroke,
              }}
            />
            <span>{t('Hồ sơ rủi ro hiện tại', 'Current Risk Profile')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-amber-400 inline-block" />
            <span>{t('Ngưỡng an toàn', 'Safe Threshold')}</span>
          </span>
        </div>
        <span className="font-mono text-[10px] text-stone-500">
          {t('Thang chuẩn hóa 0–100', 'Normalized 0–100 Scale')}
        </span>
      </div>

      {/* Recharts Radar */}
      <div className="h-[245px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart cx="50%" cy="50%" outerRadius="65%" data={radar.axes}>
            <PolarGrid stroke="#26211B" />
            <PolarAngleAxis
              dataKey="axis"
              tick={{ fill: '#CBD5E1', fontSize: 11 }}
              tickFormatter={(v) => td(String(v))}
            />
            <PolarRadiusAxis
              angle={30}
              domain={[0, 100]}
              tickCount={4}
              tick={{ fill: '#64748B', fontSize: 9 }}
              axisLine={false}
            />
            <Radar
              name={t('Ngưỡng an toàn', 'Safe Threshold')}
              dataKey="safeThreshold"
              stroke="#F59E0B"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              fill="#F59E0B"
              fillOpacity={0.06}
              isAnimationActive={false}
            />
            <Radar
              name={t('Rủi ro hiện tại', 'Current Risk')}
              dataKey="score"
              stroke={toneStyles.stroke}
              strokeWidth={2.2}
              fill={toneStyles.fill}
              fillOpacity={0.28}
              isAnimationActive={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#14120F',
                border: '1px solid #334155',
                borderRadius: '8px',
                fontSize: '11px',
                color: '#F1F5F9',
              }}
              itemStyle={{ color: '#F1F5F9' }}
              formatter={(value, name, item) => {
                const payload = item?.payload as PortfolioRiskRadarPoint | undefined;
                if (name === 'Ngưỡng an toàn' || name === 'Safe Threshold') {
                  return [`${value}/100 (${payload?.safeDisplay ?? ''})`, t('Ngưỡng an toàn', 'Safe Threshold')];
                }
                return [`${value}/100 (${payload?.rawDisplay ?? ''})`, t('Hiện tại', 'Current')];
              }}
            />
          </RadarChart>
        </ResponsiveContainer>
      </div>

      {/* Exposure Breakdown Strip */}
      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
        <div className="rounded border border-stone-800/80 bg-[#14120F]/70 px-2.5 py-1.5 flex items-center justify-between">
          <span className="text-stone-400">BTC</span>
          <span className="text-stone-100 font-semibold">{riskSummary.btcExposurePct}%</span>
        </div>
        <div className="rounded border border-stone-800/80 bg-[#14120F]/70 px-2.5 py-1.5 flex items-center justify-between">
          <span className="text-stone-400">ETH</span>
          <span className="text-stone-100 font-semibold">{riskSummary.ethExposurePct}%</span>
        </div>
        <div className="rounded border border-stone-800/80 bg-[#14120F]/70 px-2.5 py-1.5 flex items-center justify-between">
          <span className="text-stone-400">Altcoin</span>
          <span className={riskSummary.altExposurePct > 50 ? 'text-amber-300 font-semibold' : 'text-stone-100 font-semibold'}>
            {riskSummary.altExposurePct}%
          </span>
        </div>
      </div>

      {/* Axis Breakdown Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
        {radar.axes.map((ax) => {
          const exceeded = ax.score > ax.safeThreshold;
          return (
            <div
              key={ax.key}
              className="rounded border border-stone-800/80 bg-[#14120F]/60 px-2.5 py-1.5 space-y-0.5"
            >
              <div className="flex items-center justify-between text-stone-400">
                <span>{td(ax.axis)}</span>
                <span className={`font-mono font-semibold tabular-nums ${exceeded ? 'text-rose-400' : 'text-amber-300'}`}>
                  {ax.score}/100
                </span>
              </div>
              <div className="font-mono text-[10px] text-stone-200 truncate" title={ax.rawDisplay}>
                {ax.rawDisplay}
              </div>
            </div>
          );
        })}
      </div>

      {/* Active Risk Alerts or Safe Status */}
      {riskSummary.alerts.length > 0 ? (
        <div
          data-testid="portfolio-risk-warnings"
          className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-2.5 text-xs text-amber-200 space-y-1"
        >
          {riskSummary.alerts.map((msg, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{td(msg)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/15 px-3 py-2 text-[11px] text-emerald-300 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>
            {t(
              'Các chỉ số rủi ro danh mục hiện nằm trong ngưỡng kiểm soát an toàn.',
              'Portfolio risk metrics are currently within safe governance thresholds.'
            )}
          </span>
        </div>
      )}
    </div>
  );
};
