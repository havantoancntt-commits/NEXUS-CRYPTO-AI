export type SafeOfflineMutationKind =
  | 'PRICE_ALERT_TOGGLE'
  | 'PRICE_ALERT_DELETE'
  | 'ALERT_ACK'
  | 'RISK_SETTINGS_SAVE';

export type UnsafeTradeOperationKind =
  | 'LIVE_EXECUTION'
  | 'PAPER_ORDER'
  | 'SIGNAL_LOCK'
  | 'SIGNAL_SCAN';

export type OfflineMutationKind = SafeOfflineMutationKind | UnsafeTradeOperationKind;

export interface QueuedOfflineMutation {
  id: string;
  kind: SafeOfflineMutationKind;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body?: Record<string, unknown>;
  dedupeKey?: string;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

export interface EnqueueOfflineResult {
  queued: boolean;
  reason: 'QUEUED' | 'REFUSED_UNSAFE_OFFLINE';
  item?: QueuedOfflineMutation;
  queueLength: number;
}

export interface ReplayOfflineResult {
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
}

const STORAGE_KEY = 'nexus_offline_mutation_queue_v1';
const MAX_QUEUE_ITEMS = 50;

const SAFE_KINDS = new Set<string>([
  'PRICE_ALERT_TOGGLE',
  'PRICE_ALERT_DELETE',
  'ALERT_ACK',
  'RISK_SETTINGS_SAVE',
]);

let memoryFallbackQueue: QueuedOfflineMutation[] = [];

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access restriction
  }
  return null;
}

export function isSafeOfflineOperation(kind: OfflineMutationKind): kind is SafeOfflineMutationKind {
  return SAFE_KINDS.has(kind);
}

export function readOfflineQueue(): QueuedOfflineMutation[] {
  const storage = getStorage();
  if (!storage) return [...memoryFallbackQueue];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is QueuedOfflineMutation =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.endpoint === 'string' &&
        SAFE_KINDS.has(item.kind)
    );
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: QueuedOfflineMutation[]): void {
  const bounded = items.slice(-MAX_QUEUE_ITEMS);
  memoryFallbackQueue = [...bounded];
  const storage = getStorage();
  if (!storage) return;
  try {
    if (bounded.length === 0) {
      storage.removeItem(STORAGE_KEY);
    } else {
      storage.setItem(STORAGE_KEY, JSON.stringify(bounded));
    }
  } catch {
    // Ignore quota failure; memoryFallbackQueue retains copy
  }
}

export function clearOfflineQueue(): void {
  writeOfflineQueue([]);
}

export function enqueueOfflineMutation(input: {
  kind: OfflineMutationKind;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body?: Record<string, unknown>;
  dedupeKey?: string;
  nowMs?: number;
}): EnqueueOfflineResult {
  const current = readOfflineQueue();
  if (!isSafeOfflineOperation(input.kind)) {
    return {
      queued: false,
      reason: 'REFUSED_UNSAFE_OFFLINE',
      queueLength: current.length,
    };
  }

  const now = typeof input.nowMs === 'number' ? input.nowMs : Date.now();
  const item: QueuedOfflineMutation = {
    id: `OQ-${now}-${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    endpoint: input.endpoint,
    method: input.method,
    body: input.body,
    dedupeKey: input.dedupeKey,
    createdAt: now,
    attempts: 0,
  };

  const filtered = input.dedupeKey
    ? current.filter((x) => x.dedupeKey !== input.dedupeKey)
    : current;
  const next = [...filtered, item].slice(-MAX_QUEUE_ITEMS);
  writeOfflineQueue(next);
  return {
    queued: true,
    reason: 'QUEUED',
    item,
    queueLength: next.length,
  };
}

export async function replayOfflineQueue(
  executor: (item: QueuedOfflineMutation) => Promise<void>
): Promise<ReplayOfflineResult> {
  const pending = readOfflineQueue();
  if (pending.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, remaining: 0 };
  }

  const remaining: QueuedOfflineMutation[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const item of pending) {
    try {
      await executor(item);
      succeeded += 1;
    } catch (err) {
      failed += 1;
      const nextAttempts = item.attempts + 1;
      if (nextAttempts < 5) {
        remaining.push({
          ...item,
          attempts: nextAttempts,
          lastError: err instanceof Error ? err.message : 'Replay failed',
        });
      }
    }
  }

  writeOfflineQueue(remaining);
  return {
    processed: pending.length,
    succeeded,
    failed,
    remaining: remaining.length,
  };
}
