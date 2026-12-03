import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { computePortfolioVarAndHedge } from '../engine/portfolioHedge';
import {
  MacroContextSummary,
  PaperAccountState,
  PaperOrderType,
  PortfolioPosition,
  PortfolioVarHedgeAnalysis,
  ScannerRow,
} from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { formatCompactUsd, formatPrice } from '../utils/format';

interface PortfolioHedgePanelProps {
  positions: PortfolioPosition[];
  paperAccount: PaperAccountState;
  accountEquityUsd: number;
  priceMap: Record<string, number>;
  scannerRows: ScannerRow[];
  macro?: MacroContextSummary | null;
  onPlacePaperOrder: (payload: {
    symbol: string;
    side: 'LONG' | 'SHORT';
    orderType: PaperOrderType;
    leverage: number;
    quantity: number;
    limitPrice?: number;
    stopLoss: number;
    takeProfit1?: number;
    takeProfit2: number;
    trailingStopPct?: number;
    autoBreakeven: boolean;
    signalId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onAddPosition: (
    pos: Omit<PortfolioPosition, 'id' | 'openedAt'>,
    equity?: number
  ) => Promise<void>;
  onOpenCoin?: (symbol: string) => void;
}

export const PortfolioHedgePanel: React.FC<PortfolioHedgePanelProps> = ({
  positions,
  paperAccount,
  accountEquityUsd,
  priceMap,
  scannerRows,
  macro = null,
  onPlacePaperOrder,
  onAddPosition,
  onOpenCoin,
}) => {
  const { locale, t, td } = useLocale();
  const [includePaperOrders, setIncludePaperOrders] = useState<boolean>(true);
  const [selectedRatioPct, setSelectedRatioPct] = useState<number | null>(null);
  const [serverReport, setServerReport] = useState<PortfolioVarHedgeAnalysis | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [executingMode, setExecutingMode] = useState<'PAPER' | 'PORTFOLIO' | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'ok' | 'err';
    message: string;
  } | null>(null);

  const activePaperCount = useMemo(
    () =>
      paperAccount.orders.filter(
        (o) => (o.status === 'OPEN' || o.status === 'PARTIAL_TP1') && o.remainingQuantity > 0
      ).length,
    [paperAccount.orders]
  );

  const loadRiskHedge = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('includePaper', includePaperOrders ? '1' : '0');
      if (selectedRatioPct !== null) {
        qs.set('hedgeRatioPct', String(selectedRatioPct));
      }
      const res = await fetchJsonSafe<PortfolioVarHedgeAnalysis>(
        `/api/portfolio/risk-hedge?${qs.toString()}`,
        undefined,
        'Không thể tính toán VaR/CVaR & phòng hộ Beta'
      );
      setServerReport(res);
    } catch {
      // Keep client real-time computation seamlessly if backend is busy
    } finally {
      setLoading(false);
    }
  }, [includePaperOrders, selectedRatioPct]);

  useEffect(() => {
    void loadRiskHedge();
  }, [loadRiskHedge, positions.length, activePaperCount]);

  // Synchronous real-time fallback / baseline before backend OLS empirical response returns
  const clientPreview = useMemo(() => {
    const combinedEquity =
      positions.length > 0
        ? accountEquityUsd
        : Math.max(accountEquityUsd, paperAccount.balanceUsd);
    return computePortfolioVarAndHedge({
      positions,
      paperOrders: paperAccount.orders,
      priceMap,
      accountEquityUsd: combinedEquity,
      scannerRows,
      macroContext: macro,
      overrideHedgeRatioPct: selectedRatioPct ?? undefined,
      includePaperOrders,
    });
  }, [
    positions,
    paperAccount.orders,
    paperAccount.balanceUsd,
    priceMap,
    accountEquityUsd,
    scannerRows,
    macro,
    selectedRatioPct,
    includePaperOrders,
  ]);

  const analysis = useMemo(() => {
    if (
      serverReport &&
      serverReport.portfolioLegsCount === positions.length &&
      serverReport.paperLegsCount === (includePaperOrders ? activePaperCount : 0) &&
      (selectedRatioPct === null || serverReport.recommendation.hedgeRatioPct === selectedRatioPct)
    ) {
      return serverReport;
    }
    return clientPreview;
  }, [
    serverReport,
    clientPreview,
    positions.length,
    includePaperOrders,
    activePaperCount,
    selectedRatioPct,
  ]);

  const rec = analysis.recommendation;
  const tailTone =
    analysis.tailRiskStatus === 'RỦI RO ĐUÔI CAO'
      ? 'text-rose-400'
      : analysis.tailRiskStatus === 'CẦN PHÒNG HỘ'
      ? 'text-amber-300'
      : 'text-emerald-400';

  const handleExecutePaperHedge = async () => {
    if (!rec.needed || rec.hedgeQuantity <= 0) return;
    setExecutingMode('PAPER');
    setActionBanner(null);
    try {
      const res = await onPlacePaperOrder({
        symbol: rec.hedgeSymbol,
        side: rec.side,
        orderType: 'MARKET',
        leverage: rec.leverage,
        quantity: rec.hedgeQuantity,
        stopLoss: rec.stopLoss,
        takeProfit1: rec.takeProfit1,
        takeProfit2: rec.takeProfit2,
        autoBreakeven: true,
      });
      if (!res.ok) {
        setActionBanner({
          type: 'err',
          message:
            res.error ||
            t('Không thể mở lệnh phòng hộ trên Mô phỏng.', 'Unable to place paper hedge order.'),
        });
      } else {
        setActionBanner({
          type: 'ok',
          message: t(
            `Đã thực thi lệnh phòng hộ ${rec.side} ${rec.hedgeQuantity} BTC (${rec.hedgeRatioPct}% Beta) vào Paper Trading.`,
            `Executed ${rec.side} ${rec.hedgeQuantity} BTC (${rec.hedgeRatioPct}% Beta) hedge in Paper Trading.`
          ),
        });
        setTimeout(() => void loadRiskHedge(), 250);
      }
    } finally {
      setExecutingMode(null);
    }
  };

  const handleExecutePortfolioHedge = async () => {
    if (!rec.needed || rec.hedgeQuantity <= 0 || rec.entryPrice <= 0) return;
    setExecutingMode('PORTFOLIO');
    setActionBanner(null);
    try {
      await onAddPosition({
        symbol: rec.hedgeSymbol,
        side: rec.side,
        entryPrice: rec.entryPrice,
        quantity: rec.hedgeQuantity,
        leverage: rec.leverage,
        stopLoss: rec.stopLoss,
        takeProfit: rec.takeProfit2,
      });
      setActionBanner({
        type: 'ok',
        message: t(
          `Đã ghi nhận vị thế phòng hộ ${rec.side} ${rec.hedgeQuantity} BTC vào Danh mục theo dõi.`,
          `Recorded ${rec.side} ${rec.hedgeQuantity} BTC hedge into Tracked Portfolio.`
        ),
      });
      setTimeout(() => void loadRiskHedge(), 250);
    } catch (err) {
      setActionBanner({
        type: 'err',
        message:
          err instanceof Error
            ? err.message
            : t('Lỗi ghi nhận vị thế phòng hộ.', 'Failed to add portfolio hedge position.'),
      });
    } finally {
      setExecutingMode(null);
    }
  };

  return (
    <section
      data-testid="portfolio-var-hedge-panel"
      aria-label={t(
        'Quản trị VaR/CVaR & Phòng hộ Beta-Neutral 1-Click',
        'Portfolio VaR/CVaR & 1-Click Beta-Neutral Hedge Synthesizer'
      )}
      className="lg:col-span-12 rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {analysis.tailRiskStatus === 'RỦI RO ĐUÔI CAO' ? (
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            )}
            <h3 className="text-sm sm:text-base font-bold text-stone-100">
              {t(
                'Đo lường Rủi ro Đuôi (VaR / CVaR) & Phòng hộ Beta-Neutral 1-Click',
                'Institutional Tail Risk (VaR / CVaR) & 1-Click Beta-Neutral Hedge'
              )}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {t(
              `Hợp nhất ${analysis.portfolioLegsCount} vị thế Danh mục · ${analysis.paperLegsCount} lệnh Mô phỏng · OLS Beta 96 nến 1H (${
                analysis.varMethod === 'HISTORICAL_EMPIRICAL' ? 'Empirical Historical VaR' : 'Parametric Covariance'
              })`,
              `Unified ${analysis.portfolioLegsCount} Portfolio legs · ${analysis.paperLegsCount} Paper legs · 96x1H OLS Beta (${
                analysis.varMethod === 'HISTORICAL_EMPIRICAL' ? 'Empirical Historical VaR' : 'Parametric Covariance'
              })`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="hedge-toggle-paper-legs"
            aria-pressed={includePaperOrders}
            onClick={() => setIncludePaperOrders((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap min-h-[34px] transition-colors ${
              includePaperOrders
                ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
            }`}
          >
            {t('Gồm lệnh Mô phỏng', 'Include Paper Legs')}
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-0.5 text-[11px] font-mono">
            {[
              { label: t('Tự động', 'Auto'), val: null },
              { label: '50%', val: 50 },
              { label: '75%', val: 75 },
              { label: '100%', val: 100 },
            ].map((opt) => {
              const active = selectedRatioPct === opt.val;
              return (
                <button
                  key={opt.label}
                  type="button"
                  data-testid={`hedge-ratio-${opt.val ?? 'auto'}`}
                  onClick={() => setSelectedRatioPct(opt.val)}
                  className={`rounded px-2 py-1 min-h-[28px] transition-colors ${
                    active ? 'bg-amber-500/20 text-amber-200 font-semibold' : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void loadRiskHedge()}
            disabled={loading}
            aria-label={t('Cập nhật mô hình VaR & Beta', 'Refresh VaR & Beta Model')}
            className="inline-flex items-center justify-center rounded-lg border border-stone-800 bg-[#0A0908] p-2 text-stone-300 hover:border-amber-500/45 hover:text-amber-200 disabled:opacity-50 min-h-[34px] min-w-[34px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 4 Core VaR/Beta KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="text-[11px] font-sans text-stone-400">
            {t('VaR 95% (Rủi ro 1 Ngày)', 'Daily VaR 95% (1D)')}
          </div>
          <div className="mt-1 text-base font-bold text-amber-300">
            -${analysis.dailyVar95Usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400">
            {analysis.dailyVar95Pct}% {t('vốn', 'equity')} · {analysis.sampleBarsCount > 0 ? `${analysis.sampleBarsCount} bars` : 'Parametric'}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="text-[11px] font-sans text-stone-400">
            {t('CVaR 95% (Sốc Đuôi TB)', 'CVaR 95% (Expected Shortfall)')}
          </div>
          <div className="mt-1 text-base font-bold text-rose-400">
            -${analysis.dailyCvar95Usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400">
            VaR 99%: -${analysis.dailyVar99Usd.toLocaleString('en-US', { maximumFractionDigits: 0 })} ({analysis.dailyVar99Pct}%)
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="text-[11px] font-sans text-stone-400">
            {t('BTC-Beta Ròng (Exposure)', 'Net BTC-Beta Exposure')}
          </div>
          <div
            data-testid="hedge-net-btc-beta"
            className={`mt-1 text-base font-bold ${
              analysis.btcBetaNetExposureUsd > 100
                ? 'text-emerald-400'
                : analysis.btcBetaNetExposureUsd < -100
                ? 'text-rose-400'
                : 'text-stone-100'
            }`}
          >
            {analysis.btcBetaNetExposureUsd >= 0 ? '+' : '-'}$
            {Math.abs(analysis.btcBetaNetExposureUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400">
            {analysis.btcBetaLeverageRatio}x {t('vốn', 'equity')} · Gross {formatCompactUsd(analysis.grossNotionalUsd)}
          </div>
        </div>

        <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3">
          <div className="text-[11px] font-sans text-stone-400">
            {t('Xếp hạng Rủi ro Đuôi', 'Tail Risk Regime')}
          </div>
          <div className={`mt-1 text-base font-bold font-sans ${tailTone}`}>
            {td(analysis.tailRiskStatus)}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400">
            {t('Biến động năm hóa:', 'Ann. Vol:')} {analysis.portfolioAnnualizedVolPct}%
          </div>
        </div>
      </div>

      {/* Main Split: Breakdown & Stress Tests (Left) + 1-Click Hedge Synthesizer (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-3">
          {/* Stress Scenarios */}
          <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-200 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Kiểm định Sức chịu đựng Sốc BTC (Stress Test)', 'BTC Shock Stress Test (Before vs After Hedge)')}</span>
              </span>
              <span className="font-mono text-[11px] text-stone-400">
                {t(`Hedge ${rec.hedgeRatioPct}% Beta`, `${rec.hedgeRatioPct}% Beta Hedged`)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-xs">
              {analysis.stressScenarios.map((sc) => (
                <div key={sc.id} className="rounded-lg border border-stone-800 bg-[#12100E] p-2.5 space-y-1">
                  <div className="font-sans text-[11px] font-medium text-stone-300">
                    {locale === 'en' ? sc.labelEn : sc.labelVi}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-sans text-stone-500">{t('Hiện tại', 'Current')}</span>
                    <span
                      className={`font-bold ${
                        sc.estimatedPortfolioPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {sc.estimatedPortfolioPnlUsd >= 0 ? '+' : '-'}$
                      {Math.abs(sc.estimatedPortfolioPnlUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-sans text-stone-500">{t('Sau Hedge', 'Hedged')}</span>
                    <span className="text-amber-300 font-semibold">
                      {sc.postHedgePnlUsd >= 0 ? '+' : '-'}$
                      {Math.abs(sc.postHedgePnlUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Asset OLS Beta Table */}
          <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-200">
                {t('Phân rã Beta quy đổi BTC theo từng Vị thế', 'Per-Position BTC-Beta Exposure Breakdown')}
              </span>
              <span className="font-mono text-[11px] text-stone-400">
                {analysis.assetBreakdown.length} {t('chân vị thế', 'legs')}
              </span>
            </div>

            {analysis.assetBreakdown.length === 0 ? (
              <div className="py-5 text-center text-xs text-stone-400">
                {t(
                  'Chưa có vị thế Danh mục hoặc lệnh Mô phỏng đang mở để tính VaR & Beta.',
                  'No open Portfolio or Paper Trading legs to compute empirical VaR & Beta.'
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-stone-800 text-stone-400 font-sans">
                      <th className="py-1.5 pr-2 font-medium">{t('Tài sản', 'Asset')}</th>
                      <th className="py-1.5 px-2 font-medium">{t('Chiều · Nguồn', 'Side · Source')}</th>
                      <th className="py-1.5 px-2 font-medium text-right">Notional</th>
                      <th className="py-1.5 px-2 font-medium text-right">OLS β</th>
                      <th className="py-1.5 pl-2 font-medium text-right">BTC-Eq ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/60">
                    {analysis.assetBreakdown.slice(0, 8).map((row, idx) => (
                      <tr key={`${row.symbol}-${row.source}-${idx}`}>
                        <td className="py-1.5 pr-2">
                          {onOpenCoin ? (
                            <button
                              type="button"
                              onClick={() => onOpenCoin(row.symbol)}
                              className="font-semibold text-amber-300 hover:underline"
                            >
                              {row.symbol}
                            </button>
                          ) : (
                            <span className="font-semibold text-stone-100">{row.symbol}</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 font-sans">
                          <span className={row.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                            {row.side}
                          </span>
                          <span className="text-stone-500"> · {row.source === 'PAPER' ? 'Paper' : 'Port'}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-stone-200">
                          {formatCompactUsd(row.notionalUsd)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-amber-200">
                          {row.btcBeta.toFixed(2)}
                          <span className="text-[9px] text-stone-500 ml-0.5">
                            {row.betaSource === 'OLS_KLINE' ? '' : '*'}
                          </span>
                        </td>
                        <td
                          className={`py-1.5 pl-2 text-right font-semibold ${
                            row.btcEquivalentUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {row.btcEquivalentUsd >= 0 ? '+' : '-'}$
                          {Math.abs(row.btcEquivalentUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* 1-Click Beta-Neutral Hedge Synthesizer */}
        <div className="lg:col-span-5 rounded-xl border border-amber-500/30 bg-[#0A0908] p-4 flex flex-col justify-between space-y-3.5">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Zap className="w-4 h-4 shrink-0" />
                <span>{t('Lệnh Phòng hộ Beta-Neutral Đề xuất', '1-Click Beta-Neutral Hedge Blueprint')}</span>
              </div>
              {rec.needed && (
                <span
                  className={`font-mono text-xs font-bold ${
                    rec.side === 'SHORT' ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {rec.side} {rec.hedgeSymbol} ({rec.leverage}x)
                </span>
              )}
            </div>

            <p className="text-xs text-stone-300 leading-relaxed">
              {locale === 'en' ? rec.macroRationaleEn : rec.macroRationaleVi}
            </p>

            {rec.needed ? (
              <>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-stone-800 bg-[#12100E] p-3 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] font-sans text-stone-400">{t('Khối lượng Hedge', 'Hedge Size')}</div>
                    <div className="font-bold text-stone-100">
                      {rec.hedgeQuantity} BTC
                    </div>
                    <div className="text-[10px] text-stone-400">{formatCompactUsd(rec.hedgeNotionalUsd)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-stone-400">{t('Ký quỹ yêu cầu (3x)', 'Margin Req (3x)')}</div>
                    <div className="font-bold text-amber-300">
                      ${rec.requiredMarginUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </div>
                    <div className="text-[10px] text-stone-400">Entry {formatPrice(rec.entryPrice)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-stone-400">Stop Loss (3.5%)</div>
                    <div className="text-rose-300">{formatPrice(rec.stopLoss)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-stone-400">TP1 / TP2</div>
                    <div className="text-emerald-300">
                      {formatPrice(rec.takeProfit1)} / {formatPrice(rec.takeProfit2)}
                    </div>
                  </div>
                </div>

                {/* Before vs After Hedge Simulation */}
                <div className="rounded-lg border border-stone-800 bg-[#12100E] px-3 py-2 text-[11px] font-mono tabular-nums space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-stone-400">{t('Net BTC Beta sau Hedge:', 'Projected Net BTC Beta:')}</span>
                    <span className="text-stone-100 font-semibold">
                      ${Math.round(analysis.btcBetaNetExposureUsd).toLocaleString('en-US')} → $
                      {Math.round(rec.projectedNetBetaAfterUsd).toLocaleString('en-US')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-stone-400">{t('VaR 95% dự kiến:', 'Projected Daily VaR 95%:')}</span>
                    <span className="text-emerald-400 font-semibold">
                      -${Math.round(analysis.dailyVar95Usd).toLocaleString('en-US')} → -$
                      {Math.round(rec.projectedVar95AfterUsd).toLocaleString('en-US')} (-{rec.projectedVarReductionPct}%)
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/15 p-3 text-xs text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  {t(
                    'Danh mục đã gần mức trung lập Beta (|Net Beta| < $100) — chưa cần mở lệnh phòng hộ bổ sung.',
                    'Portfolio is effectively Beta-Neutral (|Net Beta| < $100) — no additional hedge leg required.'
                  )}
                </span>
              </div>
            )}
          </div>

          {actionBanner && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs ${
                actionBanner.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-950/20 text-rose-200'
              }`}
            >
              {actionBanner.message}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              data-testid="execute-paper-hedge-btn"
              disabled={!rec.needed || executingMode !== null}
              onClick={handleExecutePaperHedge}
              className="nexus-pressable nexus-cta-gold inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-45 min-h-[40px]"
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>
                {executingMode === 'PAPER'
                  ? t('Đang đặt lệnh...', 'Placing hedge...')
                  : t('Hedge Mô phỏng (1-Click)', '1-Click Paper Hedge')}
              </span>
            </button>

            <button
              type="button"
              data-testid="execute-portfolio-hedge-btn"
              disabled={!rec.needed || executingMode !== null}
              onClick={handleExecutePortfolioHedge}
              className="nexus-pressable inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-400/20 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-45 min-h-[40px]"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {executingMode === 'PORTFOLIO'
                  ? t('Đang ghi nhận...', 'Recording...')
                  : t('Lưu Hedge Danh mục', 'Add Portfolio Hedge')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
