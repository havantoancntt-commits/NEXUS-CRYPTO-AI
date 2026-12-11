import React, { useState } from 'react';
import { AlertTriangle, FlaskConical, Play } from 'lucide-react';
import { BacktestConfig, BacktestResult, BacktestStrategyType, Timeframe } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { formatDurationVi, formatPrice } from '../utils/format';
import { fetchJsonSafe } from '../utils/api';
import { CoinSearchPicker } from './CoinSearchPicker';
import { EquityCurveChart } from './EquityCurveChart';

export const BacktestView: React.FC = () => {
  const { locale, t, td, fmtShortDateTime } = useLocale();
  const [config, setConfig] = useState<BacktestConfig>({
    symbol: 'BTCUSDT',
    strategy: 'Trend Following',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    spreadBps: 2,
    leverage: 1,
    fundingRatePer8hPct: 0.01,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.8,
    takeProfitRR: 2.2,
    allowShort: true,
  });

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const json = await fetchJsonSafe<{ result: BacktestResult }>(
        '/api/backtest',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config),
        },
        t('Lỗi chạy Backtest', 'Backtest execution error')
      );
      setResult(json.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi kết nối máy chủ', 'Server connection error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-bold text-stone-100">{t('Động cơ Kiểm thử Lịch sử (Zero Look-Ahead Backtest)', 'Historical Backtest Engine (Zero Look-Ahead)')}</h3>
        <p className="text-xs text-stone-400">
          {t(
            'Chạy mô phỏng từng nến trên dữ liệu lịch sử thực tế từ sàn (500 nến gần nhất), tính đủ phí giao dịch, trượt giá và funding.',
            'Bar-by-bar simulation on real exchange historical candles (latest 500 bars), accounting for fees, slippage, and funding.'
          )}
        </p>
      </div>

      <form onSubmit={handleRun} className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
          <CoinSearchPicker
            id="bt-symbol"
            testId="backtest-symbol-picker"
            label={t('Tài sản', 'Asset')}
            value={config.symbol}
            onChange={(nextSym) => setConfig({ ...config, symbol: nextSym })}
          />

          <div>
            <label htmlFor="bt-strategy" className="block text-stone-400 mb-1">{t('Chiến lược', 'Strategy')}</label>
            <select
              id="bt-strategy"
              value={config.strategy}
              onChange={(e) => setConfig({ ...config, strategy: e.target.value as BacktestStrategyType })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
            >
              <option value="Trend Following">Trend Following</option>
              <option value="Breakout">Breakout</option>
              <option value="Mean Reversion">Mean Reversion</option>
              <option value="Momentum">Momentum</option>
              <option value="Multi-Timeframe Confluence">Multi-Timeframe Confluence</option>
            </select>
          </div>

          <div>
            <label htmlFor="bt-tf" className="block text-stone-400 mb-1">{t('Khung thời gian', 'Timeframe')}</label>
            <select
              id="bt-tf"
              value={config.timeframe}
              onChange={(e) => setConfig({ ...config, timeframe: e.target.value as Timeframe })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
            >
              <option value="15m">15M</option>
              <option value="1h">1H</option>
              <option value="4h">4H</option>
              <option value="1d">1D</option>
            </select>
          </div>

          <div>
            <label htmlFor="bt-cap" className="block text-stone-400 mb-1">{t('Vốn ban đầu ($)', 'Initial Capital ($)')}</label>
            <input
              id="bt-cap"
              type="number"
              min={100}
              value={config.initialCapital}
              onChange={(e) => setConfig({ ...config, initialCapital: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-risk" className="block text-stone-400 mb-1">{t('Rủi ro/Lệnh (%)', 'Risk/Trade (%)')}</label>
            <input
              id="bt-risk"
              type="number"
              step="0.25"
              min={0.25}
              max={10}
              value={config.riskPerTradePct}
              onChange={(e) => setConfig({ ...config, riskPerTradePct: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-fee" className="block text-stone-400 mb-1">{t('Phí sàn (%)', 'Fee (%)')}</label>
            <input
              id="bt-fee"
              type="number"
              step="0.01"
              min={0}
              value={config.feePct}
              onChange={(e) => setConfig({ ...config, feePct: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-slip" className="block text-stone-400 mb-1">{t('Trượt giá (bps)', 'Slippage (bps)')}</label>
            <input
              id="bt-slip"
              type="number"
              min={0}
              value={config.slippageBps}
              onChange={(e) => setConfig({ ...config, slippageBps: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-spread" className="block text-stone-400 mb-1">{t('Spread (bps)', 'Spread (bps)')}</label>
            <input
              id="bt-spread"
              type="number"
              min={0}
              max={200}
              value={config.spreadBps ?? 2}
              onChange={(e) => setConfig({ ...config, spreadBps: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-leverage" className="block text-stone-400 mb-1">{t('Đòn bẩy (x)', 'Leverage (x)')}</label>
            <input
              id="bt-leverage"
              type="number"
              min={1}
              max={25}
              value={config.leverage ?? 1}
              onChange={(e) => setConfig({ ...config, leverage: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="bt-rr" className="block text-stone-400 mb-1">{t('Tỷ lệ R:R mục tiêu', 'Target R:R Ratio')}</label>
            <input
              id="bt-rr"
              type="number"
              step="0.1"
              min={1}
              value={config.takeProfitRR}
              onChange={(e) => setConfig({ ...config, takeProfitRR: Number(e.target.value) })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[42px]"
            />
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2 text-xs text-stone-300 cursor-pointer min-h-[42px]">
              <input
                type="checkbox"
                checked={config.allowShort}
                onChange={(e) => setConfig({ ...config, allowShort: e.target.checked })}
                className="rounded border-stone-600 bg-[#0A0908]"
              />
              <span>{t('Cho phép lệnh SHORT', 'Allow SHORT')}</span>
            </label>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{loading ? t('Đang chạy...', 'Running...') : t('Chạy Backtest', 'Run Backtest')}</span>
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-4 text-xs text-rose-200">{error}</div>
      )}

      {result && (
        <div className="space-y-4">
          {result.auditWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 text-xs text-amber-200 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <span>{t('Cảnh báo Kiểm toán Chiến lược (Strategy Auditor)', 'Strategy Auditor Warnings')}</span>
              </div>
              {result.auditWarnings.map((w, i) => (
                <div key={i}>• {td(w)}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">{t('Lợi nhuận ròng', 'Net Return')}</div>
              <div
                className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                  result.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {result.totalReturnPct >= 0 ? '+' : ''}
                {result.totalReturnPct}% (${result.netReturnUsd})
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">{t('Win Rate · Số lệnh', 'Win Rate · Trades')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {result.winRatePct}% · {result.totalTrades} {t('lệnh', 'trades')}
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">{t('Profit Factor · Expectancy', 'Profit Factor · Expectancy')}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-300">
                {result.profitFactor} · {result.expectancyR}R
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">Max Drawdown · Sharpe</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-300">
                -{result.maxDrawdownPct}% · {result.sharpeRatio}
              </div>
            </div>
          </div>

          <EquityCurveChart data={result.equityCurve} initialCapital={result.config.initialCapital} />

          {(result.walkForward || result.monteCarlo) && (
            <div
              data-testid="backtest-monte-carlo"
              className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs"
            >
              {result.walkForward && (
                <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-stone-800/80 pb-2">
                    <span className="text-sm font-semibold text-stone-100">
                      {t('Kiểm định Chronological Out-of-Sample (60% IS / 40% OOS · Tham số tĩnh)', 'Chronological Out-of-Sample Split (60% IS / 40% OOS · Static Params)')}
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        result.walkForward.robustnessVerdict === 'BỀN VỮNG'
                          ? 'text-emerald-400'
                          : result.walkForward.robustnessVerdict === 'SUY GIẢM NHẸ'
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {td(result.walkForward.robustnessVerdict)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">
                        In-Sample (60% · {result.walkForward.inSampleTrades} {t('lệnh', 'trades')})
                      </div>
                      <div className="mt-1 text-sm font-bold text-stone-100">
                        WR {result.walkForward.inSampleWinRatePct}% · {result.walkForward.inSampleExpectancyR}R
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">
                        Out-of-Sample (40% · {result.walkForward.outOfSampleTrades} {t('lệnh', 'trades')})
                      </div>
                      <div className="mt-1 text-sm font-bold text-amber-300">
                        WR {result.walkForward.outOfSampleWinRatePct}% · {result.walkForward.outOfSampleExpectancyR}R
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-stone-400 font-mono tabular-nums">
                    {t('Chênh lệch Win Rate OOS:', 'OOS Win Rate Delta:')} {result.walkForward.degradationPct > 0 ? `-${result.walkForward.degradationPct}%` : `+${Math.abs(result.walkForward.degradationPct)}%`}
                  </div>
                  {result.walkForward.methodologyNote && (
                    <div className="text-[11px] text-stone-400 leading-relaxed">
                      {result.walkForward.methodologyNote}
                    </div>
                  )}
                </div>
              )}

              {result.monteCarlo && (
                <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-stone-800/80 pb-2">
                    <span className="text-sm font-semibold text-stone-100">
                      {t(`Mô phỏng Rủi ro Monte Carlo (${result.monteCarlo.simulations} lần)`, `Monte Carlo Risk Simulation (${result.monteCarlo.simulations} runs)`)}
                    </span>
                    <span className="font-mono font-semibold text-amber-300">
                      {t('Xác suất có lãi:', 'Profit Prob:')} {result.monteCarlo.profitProbabilityPct}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">{t('Xấu nhất (P5)', 'Worst (P5)')}</div>
                      <div className={`mt-1 text-sm font-bold ${result.monteCarlo.p05ReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {result.monteCarlo.p05ReturnPct >= 0 ? '+' : ''}{result.monteCarlo.p05ReturnPct}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">{t('Trung vị (P50)', 'Median (P50)')}</div>
                      <div className={`mt-1 text-sm font-bold ${result.monteCarlo.medianReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {result.monteCarlo.medianReturnPct >= 0 ? '+' : ''}{result.monteCarlo.medianReturnPct}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">{t('Lạc quan (P95)', 'Bullish (P95)')}</div>
                      <div className="mt-1 text-sm font-bold text-emerald-400">
                        +{result.monteCarlo.p95ReturnPct}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">Max DD (P95)</div>
                      <div className="mt-1 text-sm font-bold text-rose-300">
                        -{result.monteCarlo.p95MaxDrawdownPct}%
                      </div>
                    </div>
                  </div>
                  {result.monteCarlo.convergenceDeltaPct !== undefined && (
                    <div className="text-[11px] text-stone-400 font-mono tabular-nums">
                      {t('Độ hội tụ P50 (1000 vs 2000 lần):', 'P50 Convergence (1000 vs 2000 runs):')} ±{result.monteCarlo.convergenceDeltaPct}%
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {(result.riskOfRuinPct !== undefined || result.avgHoldingHours !== undefined) && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">{t('Xác suất Cháy / Suy giảm 50% (RoR)', 'Risk of Ruin (50% DD)')}</div>
                <div className={`mt-1 text-base font-bold ${(result.riskOfRuinPct ?? 0) > 15 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {result.riskOfRuinPct ?? 0}%
                </div>
              </div>
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">{t('Thời gian giữ lệnh TB', 'Avg Holding Duration')}</div>
                <div className="mt-1 text-base font-bold text-stone-100">
                  {result.avgHoldingHours ?? 0} {t('giờ', 'hrs')}
                </div>
              </div>
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">Sortino · Calmar</div>
                <div className="mt-1 text-base font-bold text-amber-300">
                  {result.sortinoRatio} · {result.calmarRatio ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">{t('Thua liên tiếp tối đa', 'Max Consecutive Losses')}</div>
                <div className="mt-1 text-base font-bold text-rose-300">{result.maxConsecutiveLosses}</div>
              </div>
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">
                  {t(`Funding ròng (${result.fundingIntervalsCharged ?? 0} kỳ 8h UTC)`, `Net Funding (${result.fundingIntervalsCharged ?? 0} × 8h UTC)`)}
                </div>
                <div className={`mt-1 text-base font-bold ${(result.fundingPaidUsd ?? 0) <= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {(result.fundingPaidUsd ?? 0) >= 0 ? `$${result.fundingPaidUsd ?? 0}` : `-$${Math.abs(result.fundingPaidUsd ?? 0)}`}
                </div>
              </div>
              <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3">
                <div className="text-stone-400 font-sans">{t('Va chạm nến · Thanh lý', 'Same-Bar · Liquidations')}</div>
                <div className="mt-1 text-base font-bold text-stone-200">
                  {result.sameBarCollisionCount ?? 0} · <span className={(result.liquidationsCount ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'}>{result.liquidationsCount ?? 0}</span>
                </div>
              </div>
            </div>
          )}

          {result.assumptions && (
            <div
              data-testid="backtest-assumptions"
              className="rounded-xl border border-stone-800 bg-[#12100E] p-4 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                <span className="font-semibold text-stone-100">
                  {t('Minh bạch Giả định Mô phỏng & Chi phí Khớp lệnh', 'Simulation Execution & Cost Assumptions')}
                </span>
                <span className="font-mono text-[11px] text-emerald-400">
                  {result.assumptions.executionFillRule} · {result.assumptions.sameBarCollisionRule}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-[11px]">
                <div>
                  <span className="text-stone-400 font-sans block">{t('Phí / Trượt giá / Spread', 'Fee / Slippage / Spread')}</span>
                  <span className="text-stone-200">
                    {result.assumptions.feePctPerSide}% · {result.assumptions.slippageBps}bps · {result.assumptions.spreadBps}bps
                  </span>
                </div>
                <div>
                  <span className="text-stone-400 font-sans block">{t('Mô hình Funding 8h UTC', '8h UTC Funding Model')}</span>
                  <span className="text-amber-300">
                    {result.assumptions.fundingMode === 'SIMULATED_CONSTANT_8H'
                      ? `SIMULATED (${result.assumptions.fundingRatePer8hPct}% / 8h)`
                      : 'DISABLED'}
                  </span>
                </div>
                <div>
                  <span className="text-stone-400 font-sans block">{t('Biên duy trì thanh lý (MMR)', 'Maintenance Margin Rate')}</span>
                  <span className="text-stone-200">{result.assumptions.maintenanceMarginRatePct}%</span>
                </div>
                <div>
                  <span className="text-stone-400 font-sans block">{t('Chống Look-ahead', 'Look-ahead Protection')}</span>
                  <span className="text-emerald-400">CAUSAL (bars ≤ i · VERIFIED)</span>
                </div>
              </div>
            </div>
          )}

          {(result.regimePerformance?.length || result.sampleSufficiency) && (
            <div
              data-testid="backtest-regime-performance"
              className="rounded-xl border border-stone-800 bg-[#12100E] p-4 text-xs space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
                <span className="font-semibold text-stone-100">
                  {t('Phân rã Hiệu suất theo Chế độ Thị trường (Regime Breakdown)', 'Performance by Market Regime')}
                </span>
                {result.sampleSufficiency && (
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      result.sampleSufficiency === 'SUFFICIENT' ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {result.sampleSufficiency === 'SUFFICIENT'
                      ? t(`SUFFICIENT SAMPLE (${result.totalTrades} ≥ 30)`, `SUFFICIENT SAMPLE (${result.totalTrades} ≥ 30)`)
                      : t(`INSUFFICIENT SAMPLE (${result.totalTrades} < 30)`, `INSUFFICIENT SAMPLE (${result.totalTrades} < 30)`)}
                  </span>
                )}
              </div>
              {result.regimePerformance && result.regimePerformance.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums">
                  {result.regimePerformance.map((rp) => {
                    const regimeLabel =
                      rp.regime === 'TRENDING_BULL'
                        ? t('Xu hướng Tăng', 'Trending Bull')
                        : rp.regime === 'TRENDING_BEAR'
                        ? t('Xu hướng Giảm', 'Trending Bear')
                        : rp.regime === 'HIGH_VOLATILITY'
                        ? t('Biến động Mạnh', 'High Volatility')
                        : t('Đi ngang (Sideways)', 'Sideways Range');
                    return (
                      <div key={rp.regime} className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5 space-y-1">
                        <div className="font-sans text-[11px] text-stone-400">{regimeLabel}</div>
                        <div className="text-sm font-bold text-stone-100">
                          {rp.trades} {t('lệnh', 'trades')} · {rp.winRatePct}% WR
                        </div>
                        <div className={`text-[11px] ${rp.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {rp.expectancyR >= 0 ? '+' : ''}
                          {rp.expectancyR}R ({rp.totalPnlUsd >= 0 ? '+' : '-'}${Math.abs(rp.totalPnlUsd)})
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(result.parameterSensitivity?.length || result.strategyComparison?.length) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              {result.parameterSensitivity && result.parameterSensitivity.length > 0 && (
                <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
                  <div className="font-semibold text-stone-100 border-b border-stone-800/80 pb-2">
                    {t('Ma trận Độ nhạy Tham số (SL ATR × Target R:R)', 'Parameter Sensitivity Matrix (SL ATR × Target R:R)')}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="border-b border-stone-800 text-stone-400">
                        <tr>
                          <th className="py-1.5 px-2">SL ATR</th>
                          <th className="py-1.5 px-2">R:R</th>
                          <th className="py-1.5 px-2 text-right">{t('Lãi (%)', 'Return')}</th>
                          <th className="py-1.5 px-2 text-right">PF</th>
                          <th className="py-1.5 px-2 text-right">Max DD</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {result.parameterSensitivity.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-2 text-stone-300">{row.stopLossAtrMult}x</td>
                            <td className="py-1.5 px-2 text-amber-300">{row.takeProfitRR}R</td>
                            <td className={`py-1.5 px-2 text-right font-semibold ${row.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {row.totalReturnPct >= 0 ? '+' : ''}{row.totalReturnPct}%
                            </td>
                            <td className="py-1.5 px-2 text-right text-stone-200">{row.profitFactor}</td>
                            <td className="py-1.5 px-2 text-right text-rose-300">-{row.maxDrawdownPct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {result.strategyComparison && result.strategyComparison.length > 0 && (
                <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
                  <div className="font-semibold text-stone-100 border-b border-stone-800/80 pb-2">
                    {t('Đối chiếu Đa chiến lược (Cùng dữ liệu nến)', 'Cross-Strategy Benchmark (Same Candle Stream)')}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="border-b border-stone-800 text-stone-400">
                        <tr>
                          <th className="py-1.5 px-2 font-sans">{t('Chiến lược', 'Strategy')}</th>
                          <th className="py-1.5 px-2 text-right">WR</th>
                          <th className="py-1.5 px-2 text-right">{t('Lãi (%)', 'Return')}</th>
                          <th className="py-1.5 px-2 text-right">PF</th>
                          <th className="py-1.5 px-2 text-right">Sharpe</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {result.strategyComparison.map((row) => (
                          <tr
                            key={row.strategy}
                            className={row.strategy === result.config.strategy ? 'bg-amber-500/10' : ''}
                          >
                            <td className="py-1.5 px-2 font-sans text-stone-200 font-medium">{row.strategy}</td>
                            <td className="py-1.5 px-2 text-right text-stone-300">{row.winRatePct}%</td>
                            <td className={`py-1.5 px-2 text-right font-semibold ${row.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {row.totalReturnPct >= 0 ? '+' : ''}{row.totalReturnPct}%
                            </td>
                            <td className="py-1.5 px-2 text-right text-amber-300">{row.profitFactor}</td>
                            <td className="py-1.5 px-2 text-right text-stone-300">{row.sharpeRatio}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
              <div className="space-y-0.5">
                <span className="font-semibold text-stone-200 block">{t('Nhật ký Giao dịch Backtest (Gần nhất)', 'Backtest Trade Log (Latest)')}</span>
                <span className="font-mono tabular-nums text-[11px] text-amber-300 block">
                  {t('Giai đoạn:', 'Period:')} {fmtShortDateTime(result.startTime)} → {fmtShortDateTime(result.endTime)} · {formatDurationVi(Math.max(0, result.endTime - result.startTime), locale)} ({result.candleCount} {t('nến', 'candles')})
                </span>
              </div>
              <span className="font-mono tabular-nums">
                Long WR: {result.longWinRatePct}% ({result.longTrades}) · Short WR: {result.shortWinRatePct}% ({result.shortTrades}) · {t('Phí đã trừ:', 'Total Fees:')} ${result.totalFeesPaidUsd}
              </span>
            </div>
            {result.trades.length === 0 ? (
              <p className="text-xs text-stone-400 py-3">{t('Không có lệnh nào thỏa điều kiện chiến lược trong giai đoạn dữ liệu này.', 'No trades matched strategy rules in this historical window.')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="border-b border-stone-800 text-stone-400">
                    <tr>
                      <th className="py-2 px-2">{t('Chiều', 'Side')}</th>
                      <th className="py-2 px-2">{t('Vào lệnh', 'Entry Time')}</th>
                      <th className="py-2 px-2">{t('Thoát lệnh', 'Exit Time')}</th>
                      <th className="py-2 px-2">{t('Giữ lệnh', 'Duration')}</th>
                      <th className="py-2 px-2">{t('Giá vào', 'Entry Price')}</th>
                      <th className="py-2 px-2">{t('Giá thoát', 'Exit Price')}</th>
                      <th className="py-2 px-2">{t('Lý do', 'Exit Reason')}</th>
                      <th className="py-2 px-2 text-right">PnL ($)</th>
                      <th className="py-2 px-2 text-right">R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/60">
                    {result.trades.slice(-15).reverse().map((tr, i) => (
                      <tr key={i}>
                        <td className={`py-2 px-2 font-semibold ${tr.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {tr.side}
                        </td>
                        <td className="py-2 px-2 text-stone-300 whitespace-nowrap">{fmtShortDateTime(tr.entryTime)}</td>
                        <td className="py-2 px-2 text-stone-400 whitespace-nowrap">{fmtShortDateTime(tr.exitTime)}</td>
                        <td className="py-2 px-2 text-amber-300 whitespace-nowrap">
                          {formatDurationVi(Math.max(0, tr.exitTime - tr.entryTime), locale)}
                        </td>
                        <td className="py-2 px-2 text-stone-200">{formatPrice(tr.entryPrice)}</td>
                        <td className="py-2 px-2 text-stone-200">{formatPrice(tr.exitPrice)}</td>
                        <td className="py-2 px-2 text-stone-400">{td(tr.exitReason)}</td>
                        <td className={`py-2 px-2 text-right ${tr.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd}
                        </td>
                        <td className="py-2 px-2 text-right text-stone-200">{tr.rMultiple}R</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {!result && !loading && (
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-8 text-center space-y-2">
          <FlaskConical className="w-8 h-8 text-stone-500 mx-auto" />
          <div className="text-sm font-semibold text-stone-200">{t('Chưa chạy kiểm thử Backtest', 'No Backtest Run Yet')}</div>
          <p className="text-xs text-stone-400 max-w-md mx-auto">
            {t(
              'Hệ thống tuyệt đối không tạo số liệu hiệu suất giả. Hãy chọn thông số thực tế và nhấn “Chạy Backtest” để kiểm định trên nến lịch sử thật.',
              'Zero fabricated performance numbers. Configure your parameters and click “Run Backtest” to evaluate against live exchange history.'
            )}
          </p>
        </div>
      )}
    </div>
  );
};
