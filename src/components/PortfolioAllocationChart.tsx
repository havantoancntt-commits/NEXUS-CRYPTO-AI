import React, { useMemo } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { computePortfolioAllocation } from '../engine/portfolio';
import { PortfolioPosition } from '../engine/types';
import { formatCompactUsd } from '../utils/format';
import { useLocale } from '../i18n/LocaleContext';

interface PortfolioAllocationChartProps {
  positions: PortfolioPosition[];
  priceMap: Record<string, number>;
}

export const PortfolioAllocationChart: React.FC<PortfolioAllocationChartProps> = ({
  positions,
  priceMap,
}) => {
  const { t } = useLocale();
  const slices = useMemo(
    () => computePortfolioAllocation(positions, priceMap),
    [positions, priceMap]
  );

  const totalNotional = useMemo(
    () => slices.reduce((sum, s) => sum + s.notionalUsd, 0),
    [slices]
  );

  if (slices.length === 0) {
    return (
      <div
        data-testid="portfolio-allocation-empty"
        className="rounded-lg border border-stone-800/90 bg-[#0A0908] px-4 py-6 text-center text-xs text-stone-400"
      >
        {t(
          'Chưa có vị thế nào trong danh mục để vẽ biểu đồ phân bổ tài sản theo giá trực tiếp.',
          'No open positions yet to plot live portfolio asset allocation.'
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="portfolio-allocation-chart"
      className="rounded-lg border border-stone-800/90 bg-[#0A0908] p-3.5"
    >
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold text-stone-200">
          {t('Phân bổ Tài sản (Theo giá trực tiếp)', 'Asset Allocation (Live Mark)')}
        </span>
        <span className="font-mono text-[11px] text-stone-400">
          {slices.length} {t('tài sản', 'assets')}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="relative h-[190px] w-[190px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={slices}
                dataKey="notionalUsd"
                nameKey="asset"
                cx="50%"
                cy="50%"
                innerRadius={54}
                outerRadius={80}
                paddingAngle={slices.length > 1 ? 3 : 0}
                stroke="#0A0908"
                strokeWidth={2}
                isAnimationActive={false}
              >
                {slices.map((slice) => (
                  <Cell key={slice.symbol} fill={slice.color} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: '#14120F',
                  border: '1px solid #334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#F1F5F9',
                }}
                itemStyle={{ color: '#F1F5F9' }}
                formatter={(value, _name, item) => {
                  const num = Number(value) || 0;
                  const pct = (item?.payload as { sharePct?: number } | undefined)?.sharePct ?? 0;
                  return [`${formatCompactUsd(num)} (${pct}%)`, t('Giá trị', 'Notional')];
                }}
              />
            </PieChart>
          </ResponsiveContainer>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-[10px] text-stone-400">{t('Tổng Exposure', 'Total Exposure')}</span>
            <span className="text-sm font-bold font-mono tabular-nums text-stone-100">
              {formatCompactUsd(totalNotional)}
            </span>
          </div>
        </div>

        <div className="w-full flex-1 space-y-2 text-xs">
          {slices.map((slice) => (
            <div
              key={slice.symbol}
              className="flex items-center justify-between gap-2 rounded-md border border-stone-800/70 bg-[#14120F]/70 px-2.5 py-1.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: slice.color }}
                />
                <span className="font-semibold text-stone-100 truncate">{slice.asset}</span>
              </div>
              <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                <span className="text-stone-300">{formatCompactUsd(slice.notionalUsd)}</span>
                <span className="text-amber-400 font-semibold w-11 text-right">{slice.sharePct}%</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
