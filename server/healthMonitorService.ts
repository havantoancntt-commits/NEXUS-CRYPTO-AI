export type SystemOperationalState =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'OFFLINE'
  | 'RECOVERING'
  | 'MAINTENANCE';

export interface SystemHealthInputs {
  maintenanceMode?: boolean;
  storage: {
    dbConfigured: boolean;
    dbConnected: boolean;
    dbError: string | null;
    flushMetrics?: {
      dirty?: boolean;
      consecutiveFailures?: number;
      lastFlushSuccessAt?: number | null;
    };
  };
  sourcesHealth: Array<{
    source: string;
    online: boolean;
    degradedReason?: string;
    lastSuccessAt?: number | null;
  }>;
  streamConnected?: boolean;
  aiCircuitOpen?: boolean;
  nowMs?: number;
}

export interface SystemHealthEvaluation {
  state: SystemOperationalState;
  status: 'ok' | 'degraded' | 'offline' | 'recovering' | 'maintenance';
  ready: boolean;
  live: boolean;
  httpStatus: number;
  reasons: string[];
  timestamp: number;
}

export function evaluateSystemHealthState(input: SystemHealthInputs): SystemHealthEvaluation {
  const now = input.nowMs ?? Date.now();
  const reasons: string[] = [];

  if (input.maintenanceMode) {
    return {
      state: 'MAINTENANCE',
      status: 'maintenance',
      ready: false,
      live: true,
      httpStatus: 503,
      reasons: ['System is in scheduled maintenance mode.'],
      timestamp: now,
    };
  }

  const totalSources = input.sourcesHealth.length;
  const onlineSources = input.sourcesHealth.filter((s) => s.online).length;
  const dbDown = Boolean(input.storage.dbConfigured && !input.storage.dbConnected);
  const flushFailures = input.storage.flushMetrics?.consecutiveFailures ?? 0;
  const flushDirty = Boolean(input.storage.flushMetrics?.dirty);

  if (totalSources > 0 && onlineSources === 0) {
    reasons.push('All upstream crypto market data sources are offline.');
  }
  if (dbDown) {
    reasons.push(input.storage.dbError || 'Configured PostgreSQL database is disconnected.');
  }
  if (flushFailures > 0) {
    reasons.push(`PostgreSQL snapshot flush degraded (${flushFailures} consecutive failure(s)).`);
  }
  if (input.aiCircuitOpen) {
    reasons.push('Gemini AI circuit breaker open; deterministic quantitative baseline active.');
  }
  if (input.streamConnected === false) {
    reasons.push('Live exchange WebSocket stream disconnected; REST polling fallback active.');
  }

  if (totalSources > 0 && onlineSources === 0 && dbDown) {
    return {
      state: 'OFFLINE',
      status: 'offline',
      ready: false,
      live: true,
      httpStatus: 503,
      reasons,
      timestamp: now,
    };
  }

  if (
    input.storage.dbConfigured &&
    input.storage.dbConnected &&
    flushDirty &&
    flushFailures === 0
  ) {
    return {
      state: 'RECOVERING',
      status: 'recovering',
      ready: true,
      live: true,
      httpStatus: 200,
      reasons: reasons.length > 0 ? reasons : ['Synchronizing dirty local state to PostgreSQL.'],
      timestamp: now,
    };
  }

  if (dbDown || flushFailures > 0 || (totalSources > 0 && onlineSources === 0) || input.aiCircuitOpen) {
    return {
      state: 'DEGRADED',
      status: 'degraded',
      ready: !dbDown,
      live: true,
      httpStatus: dbDown ? 503 : 200,
      reasons,
      timestamp: now,
    };
  }

  if (reasons.length > 0) {
    return {
      state: 'DEGRADED',
      status: 'degraded',
      ready: true,
      live: true,
      httpStatus: 200,
      reasons,
      timestamp: now,
    };
  }

  return {
    state: 'HEALTHY',
    status: 'ok',
    ready: true,
    live: true,
    httpStatus: 200,
    reasons: [],
    timestamp: now,
  };
}
