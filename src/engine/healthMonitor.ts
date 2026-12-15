import { DataSourceHealth } from './types';

export type LatencyTier = 'EXCELLENT' | 'GOOD' | 'ELEVATED' | 'OFFLINE';
export type OverallMonitorStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL';

export interface HealthMonitorSummary {
  wsSource: DataSourceHealth | null;
  wsStatus: DataSourceHealth['status'];
  wsLatencyMs: number;
  wsLatencyTier: LatencyTier;
  wsRecordsCount: number;
  thirdPartySources: DataSourceHealth[];
  onlineCount: number;
  degradedCount: number;
  offlineCount: number;
  totalThirdParty: number;
  avgThirdPartyLatencyMs: number;
  healthScorePct: number;
  overallStatus: OverallMonitorStatus;
}

export function classifyLatencyTier(
  status: DataSourceHealth['status'],
  latencyMs: number
): LatencyTier {
  if (status === 'OFFLINE') return 'OFFLINE';
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) {
    return status === 'ONLINE' ? 'GOOD' : 'ELEVATED';
  }
  if (latencyMs <= 250) return 'EXCELLENT';
  if (latencyMs <= 800) return 'GOOD';
  return 'ELEVATED';
}

export function computeHealthMonitorSummary(
  sources: DataSourceHealth[],
  sseConnected = true
): HealthMonitorSummary {
  const wsSource =
    sources.find((s) => s.id === 'binance_ws' && s.status === 'ONLINE') ??
    sources.find((s) => s.id === 'bybit_ws' && s.status === 'ONLINE') ??
    sources.find((s) => s.id === 'okx_ws' && s.status === 'ONLINE') ??
    sources.find((s) => s.id === 'binance_ws' || s.id === 'bybit_ws' || s.id === 'okx_ws') ??
    null;
  const wsStatus: DataSourceHealth['status'] = wsSource?.status ?? (sseConnected ? 'DEGRADED' : 'OFFLINE');
  const wsLatencyMs = wsSource && Number.isFinite(wsSource.latencyMs) ? Math.max(0, Math.round(wsSource.latencyMs)) : 0;
  const wsLatencyTier = classifyLatencyTier(wsStatus, wsLatencyMs);
  const wsRecordsCount = wsSource?.recordsCount ?? 0;

  const thirdPartySources = sources.filter(
    (s) => s.id !== 'binance_ws' && s.id !== 'bybit_ws' && s.id !== 'okx_ws'
  );
  let onlineCount = 0;
  let degradedCount = 0;
  let offlineCount = 0;
  let latencySum = 0;
  let latencySamples = 0;

  for (const s of thirdPartySources) {
    if (s.status === 'ONLINE') onlineCount++;
    else if (s.status === 'DEGRADED') degradedCount++;
    else offlineCount++;

    if (s.status !== 'OFFLINE' && Number.isFinite(s.latencyMs) && s.latencyMs > 0) {
      latencySum += s.latencyMs;
      latencySamples++;
    }
  }

  const totalThirdParty = thirdPartySources.length;
  const avgThirdPartyLatencyMs = latencySamples > 0 ? Math.round(latencySum / latencySamples) : 0;

  const totalUnits = totalThirdParty + (wsSource ? 1 : 0);
  const healthyWeighted =
    onlineCount +
    degradedCount * 0.5 +
    (wsSource ? (wsStatus === 'ONLINE' ? 1 : wsStatus === 'DEGRADED' ? 0.5 : 0) : 0);

  const healthScorePct =
    totalUnits > 0 ? Math.round((healthyWeighted / totalUnits) * 100) : sseConnected ? 100 : 0;

  let overallStatus: OverallMonitorStatus = 'HEALTHY';
  if (totalUnits > 0 && healthScorePct < 50) {
    overallStatus = 'CRITICAL';
  } else if (wsStatus !== 'ONLINE' || offlineCount > 0 || degradedCount > 0 || !sseConnected) {
    overallStatus = healthScorePct >= 75 ? 'HEALTHY' : 'DEGRADED';
    if (wsStatus === 'OFFLINE' || offlineCount >= 2) {
      overallStatus = 'DEGRADED';
    }
  }

  return {
    wsSource,
    wsStatus,
    wsLatencyMs,
    wsLatencyTier,
    wsRecordsCount,
    thirdPartySources,
    onlineCount,
    degradedCount,
    offlineCount,
    totalThirdParty,
    avgThirdPartyLatencyMs,
    healthScorePct,
    overallStatus,
  };
}

export type VietnameseOperationalState =
  | 'Đang kết nối'
  | 'Đang tải dữ liệu'
  | 'Dữ liệu mới'
  | 'Dữ liệu đã cũ'
  | 'Mất kết nối'
  | 'Đang đồng bộ'
  | 'Không thể giao dịch'
  | 'Giao dịch đang chờ xác nhận';

export interface VietnameseOperationalStateInfo {
  labelVi: VietnameseOperationalState;
  labelEn: string;
  tone: 'emerald' | 'amber' | 'rose' | 'sky';
}

export function resolveVietnameseOperationalState(params: {
  syncMode?: string;
  sseConnected?: boolean;
  isStaleData?: boolean;
  isLoadingData?: boolean;
  isSyncingQueue?: boolean;
  offlineQueueCount?: number;
  killSwitchEnabled?: boolean;
  pendingOrderConfirmation?: boolean;
  hasAnyTickerData?: boolean;
}): VietnameseOperationalStateInfo {
  if (params.killSwitchEnabled) {
    return {
      labelVi: 'Không thể giao dịch',
      labelEn: 'Trading Halted',
      tone: 'rose',
    };
  }
  if (params.pendingOrderConfirmation) {
    return {
      labelVi: 'Giao dịch đang chờ xác nhận',
      labelEn: 'Awaiting Order Confirmation',
      tone: 'sky',
    };
  }
  if (params.syncMode === 'OFFLINE') {
    return {
      labelVi: 'Mất kết nối',
      labelEn: 'Disconnected',
      tone: 'rose',
    };
  }
  if (params.isSyncingQueue || (params.offlineQueueCount ?? 0) > 0) {
    return {
      labelVi: 'Đang đồng bộ',
      labelEn: 'Syncing',
      tone: 'sky',
    };
  }
  if (params.isLoadingData) {
    return {
      labelVi: 'Đang tải dữ liệu',
      labelEn: 'Loading Data',
      tone: 'amber',
    };
  }
  if (params.isStaleData || params.syncMode === 'CACHE_HYDRATED') {
    return {
      labelVi: 'Dữ liệu đã cũ',
      labelEn: 'Stale Data',
      tone: 'amber',
    };
  }
  if (!params.hasAnyTickerData && !params.sseConnected) {
    return {
      labelVi: 'Đang kết nối',
      labelEn: 'Connecting',
      tone: 'amber',
    };
  }
  return {
    labelVi: 'Dữ liệu mới',
    labelEn: 'Fresh Data',
    tone: 'emerald',
  };
}

