import React, { useEffect, useMemo, useState } from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { ArrowRight, Compass, Cpu, Crosshair, ShieldCheck } from 'lucide-react';
import {
  computeNexusAlphaCommand,
  NexusCommandPillar,
} from '../engine/alphaConfluence';
import {
  DataQualityReport,
  GlobalMarketOverview,
  MacroContextSummary,
  MarketRegimeResult,
  MarketSentimentAnalysis,
  OnChainFlowSummary,
  ScannerRow,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatPct, formatPrice } from '../utils/format';

interface NexusCommandBriefingPanelProps {
  global: GlobalMarketOverview | null;
  regime: MarketRegimeResult | null;
  dataQuality: DataQualityReport | null;
  advancingPct: number;
  scannerRows: ScannerRow[];
  macro?: MacroContextSummary | null;
  onOpenCoin: (symbol: string) => void;
  onQuickDebate: (symbol: string) => void;
}

interface RadarTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: NexusCommandPillar }>;
}

const AlphaRadarTooltip: React.FC<RadarTooltipProps> = ({ active, payload }) => {
  const { t, td } = useLocale();
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-stone-700 bg-[#0A0908]/95 px-3 py-2 text-xs shadow-xl max-w-[230px]">
      <div className="font-semibold text-stone-100">{td(p.fullNameVi)}</div>
      <div className="mt-1 font-mono tabular-nums text-amber-300 font-bold">
        {t('Điểm:', 'Score:')} {p.score}/100 ({t('Trọng số', 'Weight')} {p.weightPct}%)
      </div>
      <div className="mt-0.5 text-stone-300">{td(p.signalVi)}</div>
    </div>
  );
};

export const NexusCommandBriefingPanel: React.FC<NexusCommandBriefingPanelProps> = ({
  global,
  regime,
  dataQuality,
  advancingPct,
  scannerRows,
  macro = null,
  onOpenCoin,
  onQuickDebate,
}) => {
  const { t, td } = useLocale();
  const [onChain, setOnChain] = useState<OnChainFlowSummary | null>(null);
  const [sentiment, setSentiment] = useState<MarketSentimentAnalysis | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      fetchJsonSafe<OnChainFlowSummary>('/api/market/onchain-flow'),
      fetchJsonSafe<MarketSentimentAnalysis>('/api/market/sentiment'),
    ]).then(([ocRes, sentRes]) => {
      if (cancelled) return;
      if (ocRes.status === 'fulfilled' && ocRes.value) {
        setOnChain(ocRes.value);
      }
      if (sentRes.status === 'fulfilled' && sentRes.value) {
        setSentiment(sentRes.value);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const command = useMemo(
    () =>
      computeNexusAlphaCommand({
        global,
        regime,
        dataQuality,
        advancingPct,
        scannerRows,
        onChain,
        sentiment,
        macro,
      }),
    [global, regime, dataQuality, advancingPct, scannerRows, onChain, sentiment, macro]
  );

  const postureTone =
    command.posture.includes('RISK-ON')
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : command.posture.includes('SELECTIVE')
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
      : command.posture.includes('RISK-OFF')
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
      : 'border-amber-500/40 bg-amber-500/10 text-amber-300';

  return (
    <section
      data-testid="nexus-alpha-command-panel"
      aria-label={t('Trung tâm Chỉ huy Hội tụ Alpha NEXUS', 'NEXUS Alpha Confluence Command Center')}
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base sm:text-lg font-bold text-stone-100">
              {t('NEXUS Alpha Command Briefing · Hội tụ 6 Trụ cột Độc quyền', 'NEXUS Alpha Command Briefing · 6-Pillar Confluence')}
            </h3>
          </div>
          <p className="mt-1 text-xs text-stone-400">
            {t(
              'Tổng hợp đồng thời Cấu trúc Giá, Thuật toán Quant (Hurst/Kalman), On-chain, Tâm lý AI, Biến động & Chất lượng Thực thi đa sàn',
              'Unified synthesis of Price Structure, Quant Models (Hurst/Kalman), On-chain Flow, AI Sentiment, Volatility & Multi-Exchange Execution'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-1.5 text-xs font-mono tabular-nums">
            <span className="text-stone-400">Conviction Index: </span>
            <span className="text-sm font-bold text-amber-300">{command.convictionIndex}/100</span>
          </div>
          <span className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${postureTone}`}>
            {td(command.posture)}
          </span>
        </div>
      </div>

      {/* Main Grid: Radar + Playbook + 6 Pillars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* 6-Axis Recharts RadarChart */}
        <div className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-200">
              {t('Dấu chân Hội tụ 6 Trụ cột Alpha', '6-Pillar Alpha Confluence Footprint')}
            </span>
            <span className="text-[11px] font-mono text-amber-300">{td(command.directionalEdgeVi)}</span>
          </div>

          <div className="h-[245px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={command.pillars} outerRadius="72%">
                <PolarGrid stroke="#26211B" />
                <PolarAngleAxis
                  dataKey="axisLabel"
                  tick={{ fill: '#CBD5E1', fontSize: 11 }}
                />
                <PolarRadiusAxis
                  angle={30}
                  domain={[0, 100]}
                  tick={{ fill: '#64748B', fontSize: 9 }}
                  axisLine={false}
                />
                <Tooltip content={<AlphaRadarTooltip />} />
                <Radar
                  name="NEXUS Alpha"
                  dataKey="score"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  fill="#F59E0B"
                  fillOpacity={0.28}
                  isAnimationActive={false}
                />
              </RadarChart>
            </ResponsiveContainer>
          </div>

          <p className="text-[11px] text-stone-400 leading-relaxed">{td(command.executiveBriefingVi)}</p>
        </div>

        {/* Right Side: Playbook & 6 Pillar Matrix */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {/* Playbook Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex sm:block items-center justify-between">
              <div className="text-[11px] text-stone-400">{t('Giải ngân Khả dụng', 'Deployable Capital')}</div>
              <div className="sm:mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
                {command.capitalDeploymentPct}% NAV
              </div>
            </div>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex sm:block items-center justify-between">
              <div className="text-[11px] text-stone-400">{t('Trần Đòn bẩy', 'Leverage Cap')}</div>
              <div className="sm:mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-stone-100">
                {command.suggestedLeverageCap}
              </div>
            </div>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex sm:block items-center justify-between">
              <div className="text-[11px] text-stone-400">{t('Rủi ro Tối đa / Lệnh', 'Max Risk / Trade')}</div>
              <div className="sm:mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-300">
                {command.suggestedRiskPerTradePct}% NAV
              </div>
            </div>
          </div>

          {/* 6 Pillars Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {command.pillars.map((p) => {
              const badgeColor =
                p.status === 'TỐI ƯU'
                  ? 'text-emerald-400'
                  : p.status === 'PHÒNG THỦ'
                  ? 'text-rose-400'
                  : 'text-amber-300';
              return (
                <div
                  key={p.key}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 flex flex-col justify-between"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-stone-200 truncate">{p.axisLabel}</span>
                    <span className={`font-mono font-bold tabular-nums ${badgeColor}`}>
                      {p.score}/100
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-stone-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        p.status === 'TỐI ƯU'
                          ? 'bg-emerald-500'
                          : p.status === 'PHÒNG THỦ'
                          ? 'bg-rose-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${p.score}%` }}
                    />
                  </div>
                  <div className="mt-1.5 text-[11px] text-stone-400 truncate">{td(p.signalVi)}</div>
                </div>
              );
            })}
          </div>

          {/* Action Checklist */}
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('Giao thức Hành động Thực chiến', 'Tactical Execution Protocol')}</span>
            </div>
            <ul className="space-y-1 text-xs text-stone-300">
              {command.actionChecklistVi.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="font-mono text-amber-400 shrink-0">0{idx + 1}.</span>
                  <span>{td(item)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Top 3 Asymmetric Alpha Setups */}
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-amber-400" />
            <h4 className="text-sm font-semibold text-stone-100">
              {t(
                'Top 3 Thiết lập Alpha Bất đối xứng (Lợi nhuận kỳ vọng / Rủi ro vượt trội)',
                'Top 3 Asymmetric Alpha Setups (Superior Expected Return / Risk)'
              )}
            </h4>
          </div>
          <span className="text-[11px] font-mono text-stone-400">
            {t('Xếp hạng theo Clarity · Hurst · Kalman Z · Thanh khoản', 'Ranked by Clarity · Hurst · Kalman Z · Liquidity')}
          </span>
        </div>

        {command.topAsymmetricSetups.length === 0 ? (
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-4 text-xs text-stone-400">
            {t('Đang quét danh sách cặp giao dịch để xếp hạng cơ hội bất đối xứng...', 'Scanning market pairs to rank asymmetric alpha opportunities...')}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {command.topAsymmetricSetups.map((setup, idx) => {
              const biasColor =
                setup.bias === 'LONG'
                  ? 'text-emerald-400'
                  : setup.bias === 'SHORT'
                  ? 'text-rose-400'
                  : 'text-amber-300';
              return (
                <div
                  key={setup.symbol}
                  className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono text-amber-400 font-bold">#{idx + 1}</span>
                        <span className="text-sm font-bold text-stone-100 truncate">
                          {setup.baseAsset}/USDT
                        </span>
                        <span className={`text-xs font-mono font-bold ${biasColor}`}>
                          {setup.bias}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-bold text-amber-300 shrink-0">
                        Alpha {setup.asymmetryScore}/100
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                      <span className="text-base font-bold text-stone-50">
                        {formatPrice(setup.price)}
                      </span>
                      <span
                        className={`text-xs ${
                          setup.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatPct(setup.priceChange24hPct)}
                      </span>
                    </div>

                    <p className="mt-2 text-[11px] text-stone-400 leading-relaxed">
                      {setup.rationaleVi}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-1 border-t border-stone-800/80">
                    <button
                      type="button"
                      onClick={() => onOpenCoin(setup.symbol)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700 bg-[#12100E] px-2.5 py-2 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 min-h-[44px] sm:min-h-[36px]"
                    >
                      <span>{t('Soi L2 & Chart', 'Inspect L2 & Chart')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onQuickDebate(setup.symbol)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg nexus-cta-gold px-2.5 py-2 text-xs font-semibold min-h-[44px] sm:min-h-[36px]"
                      aria-label={t(`Tranh luận 15 AI cho ${setup.baseAsset}`, `Run 15 AI debate for ${setup.baseAsset}`)}
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      <span>15 AI</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
