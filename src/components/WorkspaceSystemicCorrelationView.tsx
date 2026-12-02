import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  GitMerge,
  Network,
  ShieldCheck,
  ShieldX,
  Sliders,
} from 'lucide-react';
import { buildFallbackCorrelationFromScanner } from '../engine/correlationMatrix';
import { assessSystemicRisk } from '../engine/systemicRisk';
import {
  CorrelationMatrixSummary,
  PaperOrder,
  PortfolioPosition,
  ScannerRow,
} from '../engine/types';
import { CorrelationMatrixRechartsPanel } from './CorrelationMatrixRechartsPanel';
import { useLocale } from '../i18n/LocaleContext';

interface WorkspaceSystemicCorrelationViewProps {
  scannerRows: ScannerRow[];
  positions: PortfolioPosition[];
  paperOrders: PaperOrder[];
  onOpenCoin: (symbol: string) => void;
}

export const WorkspaceSystemicCorrelationView: React.FC<WorkspaceSystemicCorrelationViewProps> = ({
  scannerRows,
  positions,
  paperOrders,
  onOpenCoin,
}) => {
  const { locale, t, td } = useLocale();
  const initialSummary = useMemo(
    () => buildFallbackCorrelationFromScanner(scannerRows, '7d', 8),
    [scannerRows]
  );

  const [liveSummary, setLiveSummary] = useState<CorrelationMatrixSummary | null>(null);
  const activeSummary = liveSummary && liveSummary.assets.length > 0 ? liveSummary : initialSummary;

  const assessment = useMemo(
    () => assessSystemicRisk(activeSummary, scannerRows, positions, paperOrders),
    [activeSummary, scannerRows, positions, paperOrders]
  );

  const topHedge = assessment.hedgeCandidates[0] ?? null;

  const regimeTextColor =
    assessment.regime === 'RỦI RO ĐỒNG LOẠT CAO'
      ? 'text-rose-400'
      : assessment.regime === 'LIÊN THÔNG TRUNG BÌNH'
      ? 'text-amber-300'
      : 'text-emerald-400';

  const regimeBorderClass =
    assessment.regime === 'RỦI RO ĐỒNG LOẠT CAO'
      ? 'border-rose-500/40 bg-rose-950/20'
      : assessment.regime === 'LIÊN THÔNG TRUNG BÌNH'
      ? 'border-amber-500/35 bg-amber-950/15'
      : 'border-emerald-500/35 bg-emerald-950/15';

  return (
    <div data-testid="workspace-systemic-correlation-view" className="space-y-4 min-w-0 max-w-full">
      {/* Systemic Risk Synthesis & Portfolio Concentration Audit */}
      <section className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b border-stone-800/80 pb-3.5 min-w-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Network className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="text-base font-bold text-stone-100">
                {t('Nhận diện Rủi ro Hệ thống & Cộng hưởng Danh mục', 'Systemic Risk & Portfolio Contagion Audit')}
              </h3>
            </div>
            <p className="mt-1 text-xs text-stone-400">
              {t(
                'Đo lường số vị thế độc lập thực chất (N_eff), tâm điểm lây lan biến động và kiểm định trùng lặp rủi ro Stop Loss giữa các lệnh đang mở.',
                'Quantifies effective independent bets (N_eff), volatility contagion hubs, and overlapping Stop Loss risk across open positions.'
              )}
            </p>
          </div>

          <div
            data-testid="systemic-risk-regime-box"
            className={`rounded-lg border px-3 py-2 text-xs font-mono tabular-nums flex flex-wrap items-center gap-2 shrink-0 max-w-full ${regimeBorderClass}`}
          >
            {assessment.regime === 'RỦI RO ĐỒNG LOẠT CAO' ? (
              <ShieldX className="w-4 h-4 text-rose-400 shrink-0" />
            ) : assessment.regime === 'LIÊN THÔNG TRUNG BÌNH' ? (
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className={`font-bold ${regimeTextColor}`}>{td(assessment.regime)}</span>
            <span className="text-stone-500">·</span>
            <span className="text-stone-200 font-semibold">
              {assessment.systemicRiskScore}/100
            </span>
          </div>
        </div>

        {/* 4 Systemic Risk Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[11px] text-stone-400">
              <span>{t('Điểm Rủi ro Hệ thống', 'Systemic Risk Score')}</span>
              <Sliders className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            </div>
            <div className="mt-1 font-mono tabular-nums">
              <div className={`text-base sm:text-lg font-bold ${regimeTextColor}`}>
                {assessment.systemicRiskScore}
                <span className="text-xs font-normal text-stone-500">/100</span>
              </div>
              <div className="text-[11px] text-stone-400 leading-snug">
                {t('Tương quan TB', 'Avg Corr')} {activeSummary.avgMarketCorrelation >= 0 ? '+' : ''}
                {activeSummary.avgMarketCorrelation.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[11px] text-stone-400">
              <span>{t('Vị thế Độc lập Thực chất', 'Effective Independent Bets')}</span>
              <GitMerge className="w-3.5 h-3.5 text-orange-400 shrink-0" />
            </div>
            <div className="mt-1 font-mono tabular-nums">
              <div className="text-base sm:text-lg font-bold text-orange-300">
                {assessment.effectiveIndependentBets.toFixed(2)}
                <span className="text-xs font-normal text-stone-500">
                  {' '}
                  / {assessment.totalAssetsCount} {t('coin', 'coins')}
                </span>
              </div>
              <div className="text-[11px] text-stone-400 leading-snug">
                {t('Hiệu suất phân tán', 'Diversification eff.')} {assessment.diversificationEfficiencyPct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[11px] text-stone-400">
              <span>{t('Tâm điểm Lây lan (Hub)', 'Contagion Hub')}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            </div>
            {assessment.contagionHubAsset ? (
              <div className="mt-1 font-mono tabular-nums">
                <button
                  type="button"
                  onClick={() => onOpenCoin(assessment.contagionHubAsset!.symbol)}
                  className="text-base sm:text-lg font-bold text-amber-300 hover:underline whitespace-nowrap block"
                >
                  {assessment.contagionHubAsset.baseAsset}
                </button>
                <div className="text-[11px] text-stone-400 leading-snug">
                  {t('r TB', 'Avg r')} +{assessment.contagionHubAsset.avgCorrelation.toFixed(2)} · {t('Biên 24h', '24h Range')}{' '}
                  {assessment.contagionHubAsset.volatilityPct.toFixed(1)}%
                </div>
              </div>
            ) : (
              <div className="mt-1 text-sm font-mono text-stone-500">—</div>
            )}
          </div>

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 min-w-0">
            <div className="flex items-center justify-between gap-1 text-[11px] text-stone-400">
              <span>{t('Cặp Phân hóa / Phòng hộ', 'Top Hedge Pair')}</span>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            </div>
            {topHedge ? (
              <div className="mt-1 font-mono tabular-nums">
                <div className="text-sm sm:text-lg font-bold text-emerald-300">
                  {topHedge.pairLabel}
                </div>
                <div className="text-[11px] text-stone-400 leading-snug">
                  r = {topHedge.correlation >= 0 ? '+' : ''}
                  {topHedge.correlation.toFixed(2)} · {t('Ít đồng pha nhất', 'Least correlated')}
                </div>
              </div>
            ) : (
              <div className="mt-1 text-sm font-mono text-stone-500">—</div>
            )}
          </div>
        </div>

        {/* Actionable Playbook & Portfolio Overlap Audit */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-7 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 space-y-1.5">
            <div className="font-semibold text-stone-200">
              {t('Chiến lược Kiểm soát Rủi ro Hệ thống', 'Systemic Risk Mitigation Playbook')} ({activeSummary.window.toUpperCase()})
            </div>
            <p className="text-stone-300 leading-relaxed">
              {locale === 'en'
                ? assessment.regime === 'RỦI RO ĐỒNG LOẠT CAO'
                  ? `High systemic synchronization (${assessment.systemicRiskScore}/100, N_eff = ${assessment.effectiveIndependentBets.toFixed(2)}). Cap gross beta exposure, stagger Stop Loss tiers, and pair directional trades with ${topHedge?.pairLabel ?? 'low-correlation hedges'}.`
                  : assessment.regime === 'LIÊN THÔNG TRUNG BÌNH'
                  ? `Moderate cross-asset contagion (${assessment.systemicRiskScore}/100). Avoid stacking same-direction trades inside correlated clusters anchored on ${assessment.contagionHubAsset?.baseAsset ?? 'BTC'}.`
                  : `Healthy cross-asset decoupling (${assessment.systemicRiskScore}/100, ${assessment.diversificationEfficiencyPct.toFixed(1)}% diversification efficiency). Portfolio supports independent setups cleanly.`
                : assessment.mitigationPlaybookVi}
            </p>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 space-y-1.5">
            <div className="font-semibold text-stone-200">
              {t('Kiểm định Trùng lặp Vị thế Đang mở', 'Open Position Overlap Audit')} ({positions.length + paperOrders.filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1').length})
            </div>
            {assessment.portfolioOverlapAlerts.length > 0 ? (
              <div className="space-y-1 text-[11px] text-rose-300">
                {assessment.portfolioOverlapAlerts.map((msg, idx) => (
                  <div key={idx}>• {td(msg)}</div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-emerald-300/90 leading-relaxed">
                {t(
                  'Không phát hiện cặp vị thế mở nào có độ đồng pha cực đại (r ≥ 0.70) trùng chiều gây rủi ro quét Stop Loss dây chuyền.',
                  'No open position pairs exceed the high co-movement threshold (r ≥ 0.70) in the same direction.'
                )}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Recharts Correlation Matrix Heatmap + Co-Movement BarChart */}
      <CorrelationMatrixRechartsPanel
        scannerRows={scannerRows}
        onOpenCoin={onOpenCoin}
        onSummaryChange={setLiveSummary}
      />
    </div>
  );
};
