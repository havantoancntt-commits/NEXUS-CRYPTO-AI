export type GeminiTrackedModelId =
  | 'gemini-4-hydrogen'
  | 'gemini-3.5-flash-lite'
  | 'gemini-decision-1';

export type GeminiModelCapabilityStatus =
  | 'AVAILABLE'
  | 'UNAVAILABLE'
  | 'UNSUPPORTED'
  | 'RATE_LIMITED'
  | 'CONFIGURATION_ERROR'
  | 'UNPROBED';

export interface GeminiModelRegistryEntry {
  model: string;
  role: 'REASONING_AND_SYNTHESIS' | 'FAST_LIGHTWEIGHT_FALLBACK' | 'CALIBRATED_DECISION_GATE';
  status: GeminiModelCapabilityStatus;
  lastCheckedAt: number | null;
  lastSuccessAt: number | null;
  lastLatencyMs: number | null;
  consecutiveFailures: number;
  lastErrorReason: string | null;
}

export interface GeminiModelRegistrySnapshot {
  configured: boolean;
  updatedAt: number;
  anyAvailable: boolean;
  degradedCount: number;
  models: Record<string, GeminiModelRegistryEntry>;
}

const TRACKED_MODELS: ReadonlyArray<{
  model: GeminiTrackedModelId;
  role: GeminiModelRegistryEntry['role'];
}> = [
  { model: 'gemini-4-hydrogen', role: 'REASONING_AND_SYNTHESIS' },
  { model: 'gemini-3.5-flash-lite', role: 'FAST_LIGHTWEIGHT_FALLBACK' },
  { model: 'gemini-decision-1', role: 'CALIBRATED_DECISION_GATE' },
];

export function extractGeminiErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function classifyGeminiFailureStatus(err: unknown): Exclude<
  GeminiModelCapabilityStatus,
  'AVAILABLE' | 'UNPROBED'
> {
  const raw = extractGeminiErrorText(err).toLowerCase();

  if (
    raw.includes('api_key') ||
    raw.includes('api key') ||
    raw.includes('unauthenticated') ||
    raw.includes('permission_denied') ||
    raw.includes('invalid authentication') ||
    /\b401\b/.test(raw) ||
    /\b403\b/.test(raw)
  ) {
    return 'CONFIGURATION_ERROR';
  }

  if (
    raw.includes('not_found') ||
    raw.includes('not found') ||
    raw.includes('not supported') ||
    raw.includes('unsupported') ||
    raw.includes('unknown model') ||
    /\b404\b/.test(raw)
  ) {
    return 'UNSUPPORTED';
  }

  if (
    raw.includes('429') ||
    raw.includes('resource_exhausted') ||
    raw.includes('rate limit') ||
    raw.includes('quota')
  ) {
    return 'RATE_LIMITED';
  }

  return 'UNAVAILABLE';
}

export function createGeminiModelRegistry(configured = false, now = Date.now()): GeminiModelRegistrySnapshot {
  const models: Record<string, GeminiModelRegistryEntry> = {};
  for (const item of TRACKED_MODELS) {
    models[item.model] = {
      model: item.model,
      role: item.role,
      status: configured ? 'UNPROBED' : 'CONFIGURATION_ERROR',
      lastCheckedAt: null,
      lastSuccessAt: null,
      lastLatencyMs: null,
      consecutiveFailures: 0,
      lastErrorReason: configured ? null : 'GEMINI_API_KEY chưa được cấu hình hoặc không hợp lệ.',
    };
  }
  return {
    configured,
    updatedAt: now,
    anyAvailable: false,
    degradedCount: configured ? 0 : TRACKED_MODELS.length,
    models,
  };
}

export function syncGeminiRegistryConfiguration(
  registry: GeminiModelRegistrySnapshot,
  configured: boolean,
  now = Date.now()
): GeminiModelRegistrySnapshot {
  const nextModels: Record<string, GeminiModelRegistryEntry> = {};
  for (const [key, entry] of Object.entries(registry.models)) {
    if (!configured) {
      nextModels[key] = {
        ...entry,
        status: 'CONFIGURATION_ERROR',
        lastErrorReason: 'GEMINI_API_KEY chưa được cấu hình hoặc không hợp lệ.',
      };
    } else if (entry.status === 'CONFIGURATION_ERROR' && entry.lastSuccessAt === null && entry.consecutiveFailures === 0) {
      nextModels[key] = {
        ...entry,
        status: 'UNPROBED',
        lastErrorReason: null,
      };
    } else {
      nextModels[key] = { ...entry };
    }
  }
  const entries = Object.values(nextModels);
  return {
    configured,
    updatedAt: now,
    anyAvailable: entries.some((m) => m.status === 'AVAILABLE'),
    degradedCount: entries.filter(
      (m) => m.status !== 'AVAILABLE' && m.status !== 'UNPROBED'
    ).length,
    models: nextModels,
  };
}

export function recordGeminiModelOutcome(
  registry: GeminiModelRegistrySnapshot,
  outcome: {
    model: string;
    ok: boolean;
    latencyMs?: number;
    error?: unknown;
    now?: number;
  }
): GeminiModelRegistrySnapshot {
  const now = outcome.now ?? Date.now();
  const prevEntry: GeminiModelRegistryEntry = registry.models[outcome.model] ?? {
    model: outcome.model,
    role: outcome.model.includes('decision')
      ? 'CALIBRATED_DECISION_GATE'
      : outcome.model.includes('flash')
        ? 'FAST_LIGHTWEIGHT_FALLBACK'
        : 'REASONING_AND_SYNTHESIS',
    status: 'UNPROBED',
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastLatencyMs: null,
    consecutiveFailures: 0,
    lastErrorReason: null,
  };

  let nextEntry: GeminiModelRegistryEntry;
  if (outcome.ok) {
    nextEntry = {
      ...prevEntry,
      status: 'AVAILABLE',
      lastCheckedAt: now,
      lastSuccessAt: now,
      lastLatencyMs:
        typeof outcome.latencyMs === 'number' && Number.isFinite(outcome.latencyMs)
          ? Math.max(0, Math.round(outcome.latencyMs))
          : prevEntry.lastLatencyMs,
      consecutiveFailures: 0,
      lastErrorReason: null,
    };
  } else {
    const classified = classifyGeminiFailureStatus(outcome.error);
    const errText = extractGeminiErrorText(outcome.error).trim().slice(0, 180) || classified;
    nextEntry = {
      ...prevEntry,
      status: classified,
      lastCheckedAt: now,
      lastLatencyMs:
        typeof outcome.latencyMs === 'number' && Number.isFinite(outcome.latencyMs)
          ? Math.max(0, Math.round(outcome.latencyMs))
          : prevEntry.lastLatencyMs,
      consecutiveFailures: prevEntry.consecutiveFailures + 1,
      lastErrorReason: errText,
    };
  }

  const nextModels = {
    ...registry.models,
    [outcome.model]: nextEntry,
  };
  const entries = Object.values(nextModels);

  return {
    configured: nextEntry.status === 'CONFIGURATION_ERROR' ? registry.configured : true,
    updatedAt: now,
    anyAvailable: entries.some((m) => m.status === 'AVAILABLE'),
    degradedCount: entries.filter(
      (m) => m.status !== 'AVAILABLE' && m.status !== 'UNPROBED'
    ).length,
    models: nextModels,
  };
}

let sharedRuntimeRegistry: GeminiModelRegistrySnapshot = createGeminiModelRegistry(false);

export function updateSharedGeminiRegistryConfig(configured: boolean): GeminiModelRegistrySnapshot {
  sharedRuntimeRegistry = syncGeminiRegistryConfiguration(sharedRuntimeRegistry, configured);
  return getSharedGeminiRegistrySnapshot();
}

export function recordSharedGeminiModelOutcome(outcome: {
  model: string;
  ok: boolean;
  latencyMs?: number;
  error?: unknown;
  now?: number;
}): GeminiModelRegistrySnapshot {
  sharedRuntimeRegistry = recordGeminiModelOutcome(sharedRuntimeRegistry, outcome);
  return getSharedGeminiRegistrySnapshot();
}

export function getSharedGeminiRegistrySnapshot(): GeminiModelRegistrySnapshot {
  const clonedModels: Record<string, GeminiModelRegistryEntry> = {};
  for (const [k, v] of Object.entries(sharedRuntimeRegistry.models)) {
    clonedModels[k] = { ...v };
  }
  return {
    ...sharedRuntimeRegistry,
    models: clonedModels,
  };
}
