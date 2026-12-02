import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Globe,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { computeHealthMonitorSummary } from '../engine/healthMonitor';
import { DataSourceHealth } from '../engine/types';
import { formatRelativeTimeVi } from '../utils/format';

interface HealthMonitorBarProps {
  sourcesHealth: DataSourceHealth[];
  sseConnected: boolean;
  isChecking?: boolean;
  onCheckHealth: () => Promise<void> | void;
  onOpenDataWorkspace?: () => void;
}

function getStatusDotClass(status: DataSourceHealth['status']): string {
  if (status === 'ONLINE') return 'bg-emerald-400';
  if (status === 'DEGRADED') return 'bg-amber-400';
  return 'bg-rose-500';
}

function getStatusTextClass(status: DataSourceHealth['status']): string {
  if (status === 'ONLINE') return 'text-emerald-400';
  if (status === 'DEGRADED') return 'text-amber-300';
  return 'text-rose-400';
}

function getLatencyTextClass(tier: ReturnType<typeof computeHealthMonitorSummary>['wsLatencyTier']): string {
  if (tier === 'EXCELLENT') return 'text-emerald-400';
  if (tier === 'GOOD') return 'text-amber-300';
  if (tier === 'ELEVATED') return 'text-orange-300';
  return 'text-rose-400';
}

export const HealthMonitorBar: React.FC<HealthMonitorBarProps> = ({
  sourcesHealth,
  sseConnected,
  isChecking = false,
  onCheckHealth,
  onOpenDataWorkspace,
}) => {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(
    () => computeHealthMonitorSummary(sourcesHealth, sseConnected),
    [sourcesHealth, sseConnected]
  );

  // Highlight up to 5 top third-party sources right in the compact desktop bar
  const compactThirdParty = useMemo(() => {
    const priorityOrder = [
      'binance_spot',
      'bybit_spot',
      'okx_spot',
      'coingecko_global',
      'coinpaprika_global',
      'alternative_fng',
      'btc_onchain',
      'multi_rss_news',
    ];
    const sorted = [...summary.thirdPartySources].sort((a, b) => {
      const ia = priorityOrder.indexOf(a.id);
      const ib = priorityOrder.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return sorted.slice(0, 5);
  }, [summary.thirdPartySources]);

  const statusBadgeTone =
    summary.overallStatus === 'HEALTHY'
      ? 'text-emerald-400'
      : summary.overallStatus === 'DEGRADED'
      ? 'text-amber-300'
      : 'text-rose-400';

  const statusDotTone =
    summary.overallStatus === 'HEALTHY'
      ? 'bg-emerald-400'
      : summary.overallStatus === 'DEGRADED'
      ? 'bg-amber-400'
      : 'bg-rose-500';

  return (
    <section
      aria-label="Health Monitor kết nối và nguồn dữ liệu"
      data-testid="health-monitor-bar"
      className="border-b border-stone-800/80 bg-[#0D0B09]/95"
    >
      <div className="mx-auto max-w-7xl px-4 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px]">
          {/* Left: Monitor Title + WebSocket Latency + SSE Stream */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="inline-flex items-center gap-1.5 font-semibold text-stone-200">
              <span className={`h-2 w-2 rounded-full ${statusDotTone}`} />
              <Activity className={`w-3.5 h-3.5 ${statusBadgeTone}`} />
              <span>Health Monitor</span>
            </div>

            <span className="text-stone-700" aria-hidden="true">|</span>

            {/* WebSocket Connection & Latency */}
            <div
              data-testid="health-ws-status"
              className="inline-flex items-center gap-1.5 font-mono tabular-nums"
            >
              {summary.wsStatus === 'OFFLINE' ? (
                <WifiOff className="w-3.5 h-3.5 text-rose-400" />
              ) : (
                <Wifi className={`w-3.5 h-3.5 ${getStatusTextClass(summary.wsStatus)}`} />
              )}
              <span className="text-stone-400">WS:</span>
              <span className={`font-semibold ${getStatusTextClass(summary.wsStatus)}`}>
                {summary.wsStatus}
              </span>
              <span className={`font-semibold ${getLatencyTextClass(summary.wsLatencyTier)}`}>
                {summary.wsLatencyMs > 0 ? `${summary.wsLatencyMs}ms` : '—'}
              </span>
              {summary.wsRecordsCount > 0 && (
                <span className="hidden sm:inline text-stone-500">
                  ({summary.wsRecordsCount} cặp)
                </span>
              )}
            </div>

            <span className="hidden sm:inline text-stone-700" aria-hidden="true">|</span>

            {/* SSE Push Stream */}
            <div className="hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-stone-400">
              <span>SSE:</span>
              <span className={sseConnected ? 'text-amber-300 font-semibold' : 'text-orange-300 font-semibold'}>
                {sseConnected ? 'LIVE' : 'RETRY'}
              </span>
            </div>
          </div>

          {/* Right: Third-party API Status Strip + Expand + Ping */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {/* Compact Desktop Third-party Source Dots */}
            {compactThirdParty.length > 0 && (
              <div className="hidden xl:flex items-center gap-2.5 font-mono tabular-nums">
                {compactThirdParty.map((src) => {
                  const shortName = src.name
                    .replace(' Spot & Linear', '')
                    .replace(' Spot', '')
                    .replace(' Global', '')
                    .replace(' (CT/CD/Decrypt)', '')
                    .replace('Mempool.space & Blockchain.info', 'On-chain');
                  return (
                    <div
                      key={src.id}
                      title={`${src.name}: ${src.status}${src.latencyMs > 0 ? ` (${src.latencyMs}ms)` : ''}`}
                      className="inline-flex items-center gap-1 text-stone-300"
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${getStatusDotClass(src.status)}`} />
                      <span className="text-stone-400">{shortName}</span>
                      <span className={getStatusTextClass(src.status)}>
                        {src.status === 'OFFLINE'
                          ? 'ERR'
                          : src.latencyMs > 0
                          ? `${src.latencyMs}ms`
                          : 'OK'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Summary Count */}
            <div
              data-testid="health-sources-summary"
              className="inline-flex items-center gap-1.5 font-mono tabular-nums text-stone-300"
            >
              <Globe className="w-3.5 h-3.5 text-amber-400" />
              <span>
                Nguồn 3P:{' '}
                <strong className={summary.offlineCount === 0 ? 'text-emerald-400' : 'text-amber-300'}>
                  {summary.onlineCount}/{summary.totalThirdParty}
                </strong>
              </span>
              {summary.avgThirdPartyLatencyMs > 0 && (
                <span className="text-stone-500">· TB {summary.avgThirdPartyLatencyMs}ms</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="health-monitor-ping-btn"
                onClick={() => void onCheckHealth()}
                disabled={isChecking}
                aria-label="Kiểm tra kết nối nguồn dữ liệu"
                className="inline-flex items-center gap-1 rounded border border-stone-700/90 bg-[#12100E] px-2 py-0.5 text-[11px] font-medium text-stone-300 hover:border-amber-500/45 hover:text-amber-200 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">Kiểm tra</span>
              </button>

              <button
                type="button"
                data-testid="health-monitor-expand-btn"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded border border-stone-700/90 bg-[#12100E] px-2 py-0.5 text-[11px] font-medium text-stone-200 hover:border-amber-500/45 hover:text-amber-200"
              >
                <span>{expanded ? 'Thu gọn' : 'Chi tiết'}</span>
                {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>
          </div>
        </div>

        {/* Expandable Third-Party & WebSocket Latency Matrix */}
        {expanded && (
          <div
            data-testid="health-monitor-details"
            className="mt-2 pt-2.5 pb-1.5 border-t border-stone-800/80 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="text-stone-300">
                Điểm ổn định hạ tầng dữ liệu:{' '}
                <span className={`font-mono font-bold ${statusBadgeTone}`}>
                  {summary.healthScorePct}%
                </span>{' '}
                · WebSocket: <span className="font-mono text-stone-200">{summary.wsLatencyMs}ms</span> · Trung bình API bên thứ 3:{' '}
                <span className="font-mono text-stone-200">
                  {summary.avgThirdPartyLatencyMs > 0 ? `${summary.avgThirdPartyLatencyMs}ms` : '—'}
                </span>
              </div>
              {onOpenDataWorkspace && (
                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false);
                    onOpenDataWorkspace();
                  }}
                  className="text-amber-400 hover:text-amber-300 font-medium"
                >
                  Mở trung tâm Dữ liệu &amp; On-chain →
                </button>
              )}
            </div>

            {sourcesHealth.length === 0 ? (
              <div className="rounded-lg border border-stone-800 bg-[#12100E] px-3 py-2 text-xs text-stone-400">
                Đang thu thập thông số phản hồi từ các nguồn dữ liệu...
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                {sourcesHealth.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-lg border border-stone-800 bg-[#12100E] px-3 py-2 flex items-start justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full shrink-0 ${getStatusDotClass(s.status)}`} />
                        <span className="font-semibold text-stone-100 truncate">{s.name}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-stone-400 truncate">
                        {s.detail || s.role}
                      </div>
                      {s.lastUpdatedAt > 0 && (
                        <div className="mt-0.5 text-[10px] font-mono text-stone-500">
                          Cập nhật: {formatRelativeTimeVi(s.lastUpdatedAt)}
                          {s.recordsCount ? ` · ${s.recordsCount} bản ghi` : ''}
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className={`font-bold ${getStatusTextClass(s.status)}`}>{s.status}</div>
                      <div className="text-stone-300">
                        {s.latencyMs > 0 ? `${Math.round(s.latencyMs)}ms` : '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
