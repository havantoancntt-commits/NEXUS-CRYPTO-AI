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
