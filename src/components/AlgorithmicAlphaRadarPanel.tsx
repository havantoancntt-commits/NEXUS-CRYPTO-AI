import React, { useMemo, useState } from 'react';
import { Activity, Cpu } from 'lucide-react';
import { ScannerRow } from '../engine/types';
import { formatPct, formatPrice } from '../utils/format';

interface AlgorithmicAlphaRadarPanelProps {
  scannerRows: ScannerRow[];
  onOpenCoin: (symbol: string) => void;
  onQuickDebate: (symbol: string) => void;
}

type AlgoFilter = 'ALL' | 'TREND' | 'MEAN_REV';

export const AlgorithmicAlphaRadarPanel: React.FC<AlgorithmicAlphaRadarPanelProps> = ({
  scannerRows,
  onOpenCoin,
  onQuickDebate,
}) => {
  const [filter, setFilter] = useState<AlgoFilter>('ALL');

  const computedRows = useMemo(() => {
    const withAlgo = scannerRows.filter(
      (r) =>
        !r.coinQuality?.isJunk &&
        typeof r.hurstExponent === 'number' &&
        typeof r.signalClarityScore === 'number'
    );

    const filtered = withAlgo.filter((r) => {
      if (filter === 'TREND') return r.hurstRegime === 'TRENDING_PERSISTENT';
      if (filter === 'MEAN_REV') {
        return r.hurstRegime === 'MEAN_REVERTING' || Math.abs(r.kalmanZScore ?? 0) >= 1.5;
      }
      return true;
    });

    return [...filtered]
      .sort((a, b) => (b.signalClarityScore ?? 0) - (a.signalClarityScore ?? 0))
      .slice(0, 6);
  }, [scannerRows, filter]);

  if (scannerRows.length === 0) return null;

  return (
    <section
      data-testid="algo-alpha-panel"
      aria-label="Radar Thuật toán Định lượng Đa tài sản"
      className="rounded-xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-amber-400" />
            <h3 className="text-base font-semibold text-stone-100">
              Radar Thuật toán Định lượng (Hurst · Kalman · Kelly)
            </h3>
          </div>
          <p className="text-xs text-stone-400 mt-0.5">
            Phân loại cấu trúc chuỗi thời gian theo thời gian thực để chọn chiến lược phù hợp và kiểm soát nhiễu
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1">
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              filter === 'ALL' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Tất cả
          </button>
          <button
            type="button"
            onClick={() => setFilter('TREND')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              filter === 'TREND' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Xu hướng bền (H&gt;0.55)
          </button>
          <button
            type="button"
            onClick={() => setFilter('MEAN_REV')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              filter === 'MEAN_REV' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Đảo chiều Kalman
          </button>
        </div>
      </div>

      {computedRows.length === 0 ? (
        <div className="py-5 text-center text-xs text-stone-400">
          Chưa có tài sản nào khớp bộ lọc thuật toán hiện tại. Chuyển về &ldquo;Tất cả&rdquo; để xem toàn bộ bảng xếp hạng.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="border-b border-stone-800 text-stone-400">
              <tr>
                <th className="py-2 px-2 font-sans font-medium">Tài sản</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Giá</th>
                <th className="py-2 px-2 text-right font-sans font-medium">24h</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Hurst (R/S)</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Độ rõ</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Kalman Z</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Half-Kelly</th>
                <th className="py-2 px-2 font-sans font-medium">Chế độ thuật toán</th>
                <th className="py-2 px-2 text-right font-sans font-medium">Tác vụ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/70">
              {computedRows.map((row) => {
                const hurst = row.hurstExponent ?? 0.5;
                const clarity = row.signalClarityScore ?? 50;
                const kZ = row.kalmanZScore ?? 0;
                const kelly = row.halfKellyPct ?? 1.0;
                const regimeVi =
                  row.hurstRegime === 'TRENDING_PERSISTENT'
                    ? 'Trend Following'
                    : row.hurstRegime === 'MEAN_REVERTING'
                    ? 'Mean Reversion'
                    : 'Nhiễu / Giảm size';

                return (
                  <tr
                    key={row.ticker.symbol}
                    className="hover:bg-stone-800/35 transition-colors"
                  >
                    <td className="py-2.5 px-2 font-sans">
                      <button
                        type="button"
                        onClick={() => onOpenCoin(row.ticker.symbol)}
                        className="font-semibold text-stone-100 hover:text-amber-300 text-left"
                      >
                        {row.ticker.baseAsset}/USDT
                      </button>
                    </td>
                    <td className="py-2.5 px-2 text-right text-stone-200">
                      {formatPrice(row.ticker.price)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right ${
                        row.ticker.priceChange24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPct(row.ticker.priceChange24hPct)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold ${
                        hurst > 0.55
                          ? 'text-emerald-400'
                          : hurst < 0.45
                          ? 'text-amber-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {hurst.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-amber-300">{clarity}/100</td>
                    <td
                      className={`py-2.5 px-2 text-right ${
                        Math.abs(kZ) >= 2
                          ? 'text-amber-300 font-semibold'
                          : 'text-stone-300'
                      }`}
                    >
                      {kZ >= 0 ? `+${kZ.toFixed(2)}` : kZ.toFixed(2)}σ
                    </td>
                    <td className="py-2.5 px-2 text-right text-emerald-300">{kelly.toFixed(2)}%</td>
                    <td className="py-2.5 px-2 font-sans text-stone-300 whitespace-nowrap">
                      {regimeVi}
                    </td>
                    <td className="py-2.5 px-2 text-right font-sans whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onQuickDebate(row.ticker.symbol)}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-400/20"
                      >
                        <Activity className="w-3 h-3" />
                        <span>Phân tích AI</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
