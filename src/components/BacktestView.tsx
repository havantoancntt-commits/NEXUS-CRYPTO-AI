import React, { useState } from 'react';
import { AlertTriangle, FlaskConical, Play } from 'lucide-react';
import { BacktestConfig, BacktestResult, BacktestStrategyType, Timeframe } from '../engine/types';
import { formatDurationVi, formatPrice, formatShortDateTimeVi } from '../utils/format';
import { fetchJsonSafe } from '../utils/api';
import { EquityCurveChart } from './EquityCurveChart';

export const BacktestView: React.FC = () => {
  const [config, setConfig] = useState<BacktestConfig>({
    symbol: 'BTCUSDT',
    strategy: 'Trend Following',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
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
        'Lỗi chạy Backtest'
      );
      setResult(json.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-bold text-stone-100">Động cơ Kiểm thử Lịch sử (Zero Look-Ahead Backtest)</h3>
        <p className="text-xs text-stone-400">
          Chạy mô phỏng từng nến trên dữ liệu lịch sử thực tế từ sàn (500 nến gần nhất), tính đủ phí giao dịch, trượt giá và funding.
        </p>
      </div>

      <form onSubmit={handleRun} className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label htmlFor="bt-symbol" className="block text-stone-400 mb-1">Tài sản</label>
            <select
              id="bt-symbol"
              value={config.symbol}
              onChange={(e) => setConfig({ ...config, symbol: e.target.value })}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
            >
              {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="bt-strategy" className="block text-stone-400 mb-1">Chiến lược</label>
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
            <label htmlFor="bt-tf" className="block text-stone-400 mb-1">Khung thời gian</label>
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
            <label htmlFor="bt-cap" className="block text-stone-400 mb-1">Vốn ban đầu ($)</label>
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
            <label htmlFor="bt-risk" className="block text-stone-400 mb-1">Rủi ro/Lệnh (%)</label>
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
            <label htmlFor="bt-fee" className="block text-stone-400 mb-1">Phí sàn (%)</label>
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
            <label htmlFor="bt-slip" className="block text-stone-400 mb-1">Trượt giá (bps)</label>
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
            <label htmlFor="bt-rr" className="block text-stone-400 mb-1">Tỷ lệ R:R mục tiêu</label>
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
              <span>Cho phép lệnh SHORT</span>
            </label>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{loading ? 'Đang chạy...' : 'Chạy Backtest'}</span>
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
                <span>Cảnh báo Kiểm toán Chiến lược (Strategy Auditor)</span>
              </div>
              {result.auditWarnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">Lợi nhuận ròng</div>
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
              <div className="text-stone-400">Win Rate · Số lệnh</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-stone-100">
                {result.winRatePct}% · {result.totalTrades} lệnh
              </div>
            </div>
            <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
              <div className="text-stone-400">Profit Factor · Expectancy</div>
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
                      Kiểm định Walk-Forward (In-Sample vs Out-of-Sample)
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
                      {result.walkForward.robustnessVerdict}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">
                        In-Sample (60% · {result.walkForward.inSampleTrades} lệnh)
                      </div>
                      <div className="mt-1 text-sm font-bold text-stone-100">
                        WR {result.walkForward.inSampleWinRatePct}% · {result.walkForward.inSampleExpectancyR}R
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">
                        Out-of-Sample (40% · {result.walkForward.outOfSampleTrades} lệnh)
                      </div>
                      <div className="mt-1 text-sm font-bold text-amber-300">
                        WR {result.walkForward.outOfSampleWinRatePct}% · {result.walkForward.outOfSampleExpectancyR}R
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-stone-400 font-mono tabular-nums">
                    Chênh lệch Win Rate OOS: {result.walkForward.degradationPct > 0 ? `-${result.walkForward.degradationPct}%` : `+${Math.abs(result.walkForward.degradationPct)}%`}
                  </div>
                </div>
              )}

              {result.monteCarlo && (
                <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-stone-800/80 pb-2">
                    <span className="text-sm font-semibold text-stone-100">
                      Mô phỏng Rủi ro Monte Carlo ({result.monteCarlo.simulations} lần)
                    </span>
                    <span className="font-mono font-semibold text-amber-300">
                      Xác suất có lãi: {result.monteCarlo.profitProbabilityPct}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">Xấu nhất (P5)</div>
                      <div className={`mt-1 text-sm font-bold ${result.monteCarlo.p05ReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {result.monteCarlo.p05ReturnPct >= 0 ? '+' : ''}{result.monteCarlo.p05ReturnPct}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">Trung vị (P50)</div>
                      <div className={`mt-1 text-sm font-bold ${result.monteCarlo.medianReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {result.monteCarlo.medianReturnPct >= 0 ? '+' : ''}{result.monteCarlo.medianReturnPct}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
                      <div className="text-stone-400 text-[11px] font-sans">Lạc quan (P95)</div>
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
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
              <div className="space-y-0.5">
                <span className="font-semibold text-stone-200 block">Nhật ký Giao dịch Backtest (Gần nhất)</span>
                <span className="font-mono tabular-nums text-[11px] text-amber-300 block">
                  Giai đoạn: {formatShortDateTimeVi(result.startTime)} → {formatShortDateTimeVi(result.endTime)} · {formatDurationVi(Math.max(0, result.endTime - result.startTime))} ({result.candleCount} nến)
                </span>
              </div>
              <span className="font-mono tabular-nums">
                Long WR: {result.longWinRatePct}% ({result.longTrades}) · Short WR: {result.shortWinRatePct}% ({result.shortTrades}) · Phí đã trừ: ${result.totalFeesPaidUsd}
              </span>
            </div>
            {result.trades.length === 0 ? (
              <p className="text-xs text-stone-400 py-3">Không có lệnh nào thỏa điều kiện chiến lược trong giai đoạn dữ liệu này.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="border-b border-stone-800 text-stone-400">
                    <tr>
                      <th className="py-2 px-2">Chiều</th>
                      <th className="py-2 px-2">Vào lệnh</th>
                      <th className="py-2 px-2">Thoát lệnh</th>
                      <th className="py-2 px-2">Giữ lệnh</th>
                      <th className="py-2 px-2">Giá vào</th>
                      <th className="py-2 px-2">Giá thoát</th>
                      <th className="py-2 px-2">Lý do</th>
                      <th className="py-2 px-2 text-right">PnL ($)</th>
                      <th className="py-2 px-2 text-right">R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/60">
                    {result.trades.slice(-15).reverse().map((t, i) => (
                      <tr key={i}>
                        <td className={`py-2 px-2 font-semibold ${t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.side}
                        </td>
                        <td className="py-2 px-2 text-stone-300 whitespace-nowrap">{formatShortDateTimeVi(t.entryTime)}</td>
                        <td className="py-2 px-2 text-stone-400 whitespace-nowrap">{formatShortDateTimeVi(t.exitTime)}</td>
                        <td className="py-2 px-2 text-amber-300 whitespace-nowrap">
                          {formatDurationVi(Math.max(0, t.exitTime - t.entryTime))}
                        </td>
                        <td className="py-2 px-2 text-stone-200">{formatPrice(t.entryPrice)}</td>
                        <td className="py-2 px-2 text-stone-200">{formatPrice(t.exitPrice)}</td>
                        <td className="py-2 px-2 text-stone-400">{t.exitReason}</td>
                        <td className={`py-2 px-2 text-right ${t.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd}
                        </td>
                        <td className="py-2 px-2 text-right text-stone-200">{t.rMultiple}R</td>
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
          <div className="text-sm font-semibold text-stone-200">Chưa chạy kiểm thử Backtest</div>
          <p className="text-xs text-stone-400 max-w-md mx-auto">
            Hệ thống tuyệt đối không tạo số liệu hiệu suất giả. Hãy chọn thông số thực tế và nhấn &ldquo;Chạy Backtest&rdquo; để kiểm định trên nến lịch sử thật.
          </p>
        </div>
      )}
    </div>
  );
};
