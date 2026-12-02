import React from 'react';
import { Activity, Cpu, Gauge, ShieldAlert, TrendingUp } from 'lucide-react';
import { QuantMetrics } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatPrice } from '../utils/format';

interface QuantIntelligenceMatrixProps {
  quant: QuantMetrics;
  symbol: string;
  currentPrice: number;
}

const HURST_LABEL: Record<'TRENDING_PERSISTENT' | 'RANDOM_WALK' | 'MEAN_REVERTING', { vi: string; en: string }> = {
  TRENDING_PERSISTENT: { vi: 'Xu hướng bền vững (Trend)', en: 'Persistent Trend' },
  RANDOM_WALK: { vi: 'Nhiễu ngẫu nhiên (Random Walk)', en: 'Random Walk Noise' },
  MEAN_REVERTING: { vi: 'Đảo chiều cân bằng (Mean-Rev)', en: 'Mean-Reverting Regime' },
};

export const QuantIntelligenceMatrix: React.FC<QuantIntelligenceMatrixProps> = ({
  quant,
  symbol,
  currentPrice,
}) => {
  const { locale, t } = useLocale();
  const adv = quant.advanced;
  if (!adv) return null;

  const kalmanGapPct =
    adv.kalmanFairValue > 0 ? ((currentPrice - adv.kalmanFairValue) / adv.kalmanFairValue) * 100 : 0;

  return (
    <section
      data-testid="quant-intelligence-matrix"
      aria-label={t('Ma trận Thuật toán Định lượng Chuyên sâu', 'Deep Quantitative Algorithm Matrix')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm sm:text-base font-semibold text-stone-100">
            {t('Thuật toán Định lượng Thế hệ mới', 'Next-Gen Quantitative Models')} · {symbol}
          </h3>
        </div>
        <div className="text-xs font-mono tabular-nums text-stone-400">
          Hurst R/S · Kalman State-Space · Shannon Entropy · Garman-Klass · Half-Kelly
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        {/* 1. Hurst Exponent */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-stone-400">
            <span>Hurst Exponent (R/S)</span>
            <Activity className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-stone-50">
            {adv.hurstExponent.toFixed(3)}
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              adv.hurstRegime === 'TRENDING_PERSISTENT'
                ? 'text-emerald-400'
                : adv.hurstRegime === 'MEAN_REVERTING'
                ? 'text-amber-300'
                : 'text-amber-300'
            }`}
          >
            {HURST_LABEL[adv.hurstRegime][locale]}
          </div>
        </div>

        {/* 2. Kalman Filter Fair Value */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-stone-400">
            <span>Kalman Fair Value</span>
            <TrendingUp className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 text-base font-bold font-mono tabular-nums text-stone-50">
            {formatPrice(adv.kalmanFairValue)}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400">
            {t('Lệch', 'Dev')} {adv.kalmanZScore >= 0 ? '+' : ''}
            {adv.kalmanZScore.toFixed(2)}σ ({kalmanGapPct >= 0 ? '+' : ''}
            {kalmanGapPct.toFixed(2)}%)
          </div>
        </div>

        {/* 3. Shannon Clarity & Kaufman Efficiency */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-stone-400">
            <span>{t('Độ rõ Tín hiệu', 'Signal Clarity')}</span>
            <Gauge className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-amber-300">
            {adv.signalClarityScore}/100
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400">
            Entropy {adv.shannonEntropy.toFixed(2)} · KER {adv.kaufmanEfficiency.toFixed(2)}
          </div>
        </div>

        {/* 4. Garman-Klass & CVaR 95% */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-stone-400">
            <span>{t('Rủi ro Đuôi (CVaR 95%)', 'Tail Risk (CVaR 95%)')}</span>
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-rose-300">
            -{adv.cvar95Pct.toFixed(2)}%
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400">
            VaR -{adv.var95Pct.toFixed(2)}% · GK Vol {adv.garmanKlassVolPct}%
          </div>
        </div>

        {/* 5. Microstructure CVD & VWAP Z */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="text-stone-400">{t('Áp lực Dòng lệnh (CVD)', 'Orderflow Bias (CVD)')}</div>
          <div
            className={`mt-1.5 text-lg font-bold font-mono tabular-nums ${
              adv.cvdFlowBias > 8
                ? 'text-emerald-400'
                : adv.cvdFlowBias < -8
                ? 'text-rose-400'
                : 'text-stone-200'
            }`}
          >
            {adv.cvdFlowBias > 0 ? `+${adv.cvdFlowBias}` : adv.cvdFlowBias}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400">
            VWAP Z-Score: {adv.vwapZScore >= 0 ? '+' : ''}
            {adv.vwapZScore.toFixed(2)}σ
          </div>
        </div>

        {/* 6. Half-Kelly & BTC Beta/Alpha */}
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between">
          <div className="text-stone-400">{t('Vốn tối ưu Half-Kelly', 'Optimal Half-Kelly')}</div>
          <div className="mt-1.5 text-lg font-bold font-mono tabular-nums text-emerald-300">
            {adv.halfKellyPct.toFixed(2)}%
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-stone-400">
            {adv.btcBeta !== null && adv.btcCorrelation !== null
              ? `β=${adv.btcBeta} · ρ=${adv.btcCorrelation} · α ${
                  (adv.idiosyncraticAlphaPct ?? 0) >= 0 ? '+' : ''
                }${adv.idiosyncraticAlphaPct}%`
              : t('Chuẩn tham chiếu BTC', 'BTC Benchmark Asset')}
          </div>
        </div>
      </div>
    </section>
  );
};
