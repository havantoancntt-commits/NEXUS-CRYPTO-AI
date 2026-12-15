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
import { computeHealthMonitorSummary, resolveVietnameseOperationalState } from '../engine/healthMonitor';
import { DataSourceHealth } from '../engine/types';
import { useLocale } from '../i18n/LocaleContext';
import { SyncTransportMode } from '../utils/syncCore';

interface HealthMonitorBarProps {
  sourcesHealth: DataSourceHealth[];
  sseConnected: boolean;
  syncMode?: SyncTransportMode;
  lastSyncedAt?: number;
  offlineQueueCount?: number;
  isStaleData?: boolean;
  isChecking?: boolean;
  isLoadingData?: boolean;
  killSwitchEnabled?: boolean;
  pendingOrderConfirmation?: boolean;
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
  syncMode,
  lastSyncedAt,
  offlineQueueCount = 0,
  isStaleData = false,
  isChecking = false,
  isLoadingData = false,
  killSwitchEnabled = false,
  pendingOrderConfirmation = false,
  onCheckHealth,
  onOpenDataWorkspace,
}) => {
  const { t, td, fmtRelTime } = useLocale();
  const [expanded, setExpanded] = useState(false);

  const effectiveSources = useMemo(
    () =>
      syncMode === 'OFFLINE'
        ? sourcesHealth.map((s) => ({ ...s, status: 'OFFLINE' as const, latencyMs: 0 }))
        : sourcesHealth,
    [sourcesHealth, syncMode]
  );

  const summary = useMemo(
    () =>
      computeHealthMonitorSummary(
        effectiveSources,
        syncMode !== 'OFFLINE' && (sseConnected || syncMode === 'DIRECT_EDGE_WS')
      ),
    [effectiveSources, sseConnected, syncMode]
  );

  const syncBadgeLabel = useMemo(() => {
    if (syncMode === 'DIRECT_EDGE_WS') return t('EDGE WS', 'EDGE WS');
    if (syncMode === 'DIRECT_EDGE_REST') return t('EDGE SWR', 'EDGE SWR');
    if (syncMode === 'CACHE_HYDRATED') return t('CACHE SWR (STALE)', 'CACHE SWR (STALE)');
    if (syncMode === 'OFFLINE') return 'OFFLINE · STALE';
    return sseConnected ? 'LIVE' : 'RETRY';
  }, [syncMode, sseConnected, t]);

  const syncBadgeTone =
    syncMode === 'DIRECT_EDGE_WS' || syncMode === 'DIRECT_EDGE_REST'
      ? 'text-emerald-300'
      : syncMode === 'CACHE_HYDRATED' || syncMode === 'OFFLINE'
      ? 'text-amber-300'
      : sseConnected
      ? 'text-amber-300'
      : 'text-orange-300';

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

  const vnState = useMemo(
    () =>
      resolveVietnameseOperationalState({
        syncMode,
        sseConnected,
        isStaleData,
        isLoadingData: isLoadingData || isChecking,
        offlineQueueCount,
        killSwitchEnabled,
        pendingOrderConfirmation,
        hasAnyTickerData: effectiveSources.length > 0 || summary.wsRecordsCount > 0,
      }),
    [
      syncMode,
      sseConnected,
      isStaleData,
      isLoadingData,
      isChecking,
      offlineQueueCount,
      killSwitchEnabled,
      pendingOrderConfirmation,
      effectiveSources.length,
      summary.wsRecordsCount,
    ]
  );

  const vnBadgeTone =
    vnState.tone === 'emerald'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
      : vnState.tone === 'sky'
      ? 'border-sky-500/35 bg-sky-500/10 text-sky-300'
      : vnState.tone === 'rose'
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
      : 'border-amber-500/35 bg-amber-500/10 text-amber-200';

  return (
    <section
      aria-label={t('Health Monitor kết nối và nguồn dữ liệu', 'Connection & Data Source Health Monitor')}
      data-testid="health-monitor-bar"
      className="border-b border-stone-800/80 bg-[#0D0B09]/95"
    >
      <div className="mx-auto max-w-7xl px-4 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px]">
          {/* Left: Monitor Title + Vietnamese Operational State + WebSocket Latency + SSE Stream */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="inline-flex items-center gap-1.5 font-semibold text-stone-200">
              <span className={`h-2 w-2 rounded-full ${statusDotTone}`} />
              <Activity className={`w-3.5 h-3.5 ${statusBadgeTone}`} />
              <span>{t('Giám sát kết nối', 'Health Monitor')}</span>
              <span
                data-testid="health-vietnamese-state"
                className={`ml-1 rounded border px-1.5 py-0.2 text-[10px] font-semibold ${vnBadgeTone}`}
              >
                {t(vnState.labelVi, vnState.labelEn)}
              </span>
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
                  ({summary.wsRecordsCount} {t('cặp', 'pairs')})
                </span>
              )}
            </div>

            <span className="hidden sm:inline text-stone-700" aria-hidden="true">|</span>

            {/* SSE / Edge Sync Push Stream */}
            <div
              data-testid="health-sync-mode"
              className="inline-flex items-center gap-1 font-mono tabular-nums text-stone-400"
            >
              <span>
                {syncMode?.startsWith('DIRECT_EDGE') || syncMode === 'OFFLINE' || syncMode === 'CACHE_HYDRATED'
                  ? 'SYNC:'
                  : 'SSE:'}
              </span>
              <span className={`${syncBadgeTone} font-semibold`}>{syncBadgeLabel}</span>
              {(isStaleData || syncMode === 'OFFLINE' || syncMode === 'CACHE_HYDRATED') && (
                <span
                  data-testid="health-stale-badge"
                  className="ml-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-bold text-amber-200"
                >
                  STALE
                </span>
              )}
              {offlineQueueCount > 0 && (
                <span
                  data-testid="health-offline-queue-badge"
                  className="ml-1 rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-sky-200"
                >
                  {t(`Hàng đợi: ${offlineQueueCount}`, `Queued: ${offlineQueueCount}`)}
                </span>
              )}
              {lastSyncedAt && lastSyncedAt > 0 ? (
                <span className="hidden sm:inline text-stone-500">· {fmtRelTime(lastSyncedAt)}</span>
              ) : null}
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
                {t('Nguồn 3P:', '3P Feeds:')}{' '}
                <strong className={summary.offlineCount === 0 ? 'text-emerald-400' : 'text-amber-300'}>
                  {summary.onlineCount}/{summary.totalThirdParty}
                </strong>
              </span>
              {summary.avgThirdPartyLatencyMs > 0 && (
                <span className="text-stone-500">· {t('TB', 'Avg')} {summary.avgThirdPartyLatencyMs}ms</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="health-monitor-ping-btn"
                onClick={() => void onCheckHealth()}
                disabled={isChecking}
                aria-label={t('Kiểm tra kết nối nguồn dữ liệu', 'Ping data sources')}
                className="inline-flex items-center gap-1 rounded border border-stone-700/90 bg-[#12100E] px-2 py-0.5 text-[11px] font-medium text-stone-300 hover:border-amber-500/45 hover:text-amber-200 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">{t('Kiểm tra', 'Ping')}</span>
              </button>

              <button
                type="button"
                data-testid="health-monitor-expand-btn"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded border border-stone-700/90 bg-[#12100E] px-2 py-0.5 text-[11px] font-medium text-stone-200 hover:border-amber-500/45 hover:text-amber-200"
              >
                <span>{expanded ? t('Thu gọn', 'Collapse') : t('Chi tiết', 'Details')}</span>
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
                {t('Điểm ổn định hạ tầng dữ liệu:', 'Data Infrastructure Stability:')}{' '}
                <span className={`font-mono font-bold ${statusBadgeTone}`}>
                  {summary.healthScorePct}%
                </span>{' '}
                · WebSocket: <span className="font-mono text-stone-200">{summary.wsLatencyMs}ms</span> ·{' '}
                {t('Trung bình API bên thứ 3:', '3P API Avg Latency:')}{' '}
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
                  {t('Mở trung tâm Dữ liệu & On-chain →', 'Open Data & On-chain Hub →')}
                </button>
              )}
            </div>

            {effectiveSources.length === 0 ? (
              <div className="rounded-lg border border-stone-800 bg-[#12100E] px-3 py-2 text-xs text-stone-400">
                {t('Đang thu thập thông số phản hồi từ các nguồn dữ liệu...', 'Collecting latency telemetry from data feeds...')}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                {effectiveSources.map((s) => (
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
                        {td(s.detail || s.role)}
                      </div>
                      {s.lastUpdatedAt > 0 && (
                        <div className="mt-0.5 text-[10px] font-mono text-stone-500">
                          {t('Cập nhật:', 'Updated:')} {fmtRelTime(s.lastUpdatedAt)}
                          {s.recordsCount ? ` · ${s.recordsCount} ${t('bản ghi', 'records')}` : ''}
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
