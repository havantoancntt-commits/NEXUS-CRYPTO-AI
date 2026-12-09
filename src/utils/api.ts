import { tryDirectMarketFallback } from './directMarketFallback';
import {
  BackendCircuitBreaker,
  humanizeApiErrorMessage,
  isHtmlPayload,
  isProxyOrEndpointUnavailable,
  isReadOnlyMarketEndpoint,
  SingleFlightCoalescer,
  SyncTelemetrySnapshot,
  SyncTransportMode,
} from './syncCore';
import {
  broadcastSnapshotUpdated,
  clearStoredEtag,
  readSyncSnapshot,
  StoredSyncSnapshot,
  writeSyncSnapshot,
} from './syncStore';

export { humanizeApiErrorMessage, isHtmlPayload };

export type ParsedApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; isHtml: boolean; isProxyMissing?: boolean; error: string };

let accessTokenGetter: (() => string | null) | null = null;
let unauthorizedHandler: (() => void) | null = null;
let authSessionEpoch = 0;

export function setAccessTokenGetter(getter: () => string | null) {
  accessTokenGetter = getter;
}

export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

export function bumpAuthSessionEpoch() {
  authSessionEpoch += 1;
}

const getCoalescer = new SingleFlightCoalescer();
const backendBreaker = new BackendCircuitBreaker(2, 25_000);

const telemetryListeners = new Set<(snap: SyncTelemetrySnapshot) => void>();
let syncTelemetry: SyncTelemetrySnapshot = {
  mode: 'BACKEND_REST',
  backendReachable: true,
  sseConnected: false,
  directWsConnected: false,
  lastSyncedAt: 0,
  cacheAgeMs: null,
  pendingRequests: 0,
  circuitOpenUntil: 0,
  lastEndpoint: null,
};

function emitTelemetry(patch: Partial<SyncTelemetrySnapshot>) {
  const next: SyncTelemetrySnapshot = {
    ...syncTelemetry,
    ...patch,
    pendingRequests: getCoalescer.activeCount,
    circuitOpenUntil: backendBreaker.getOpenUntil(),
  };

  if (next.sseConnected) {
    next.mode = 'BACKEND_SSE';
  } else if (next.directWsConnected) {
    next.mode = 'DIRECT_EDGE_WS';
  } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    next.mode = 'OFFLINE';
  } else if (patch.mode) {
    next.mode = patch.mode;
  } else if (next.backendReachable) {
    next.mode = 'BACKEND_REST';
  } else {
    next.mode = 'DIRECT_EDGE_REST';
  }

  syncTelemetry = next;
  for (const cb of telemetryListeners) {
    try {
      cb(next);
    } catch {
      // Ignore closed subscriber
    }
  }
}

export function getSyncTelemetry(): SyncTelemetrySnapshot {
  return syncTelemetry;
}

export function subscribeSyncTelemetry(cb: (snap: SyncTelemetrySnapshot) => void): () => void {
  telemetryListeners.add(cb);
  cb(syncTelemetry);
  return () => {
    telemetryListeners.delete(cb);
  };
}

export function updateRealtimeStreamTelemetry(patch: {
  sseConnected?: boolean;
  directWsConnected?: boolean;
  backendReachable?: boolean;
  mode?: SyncTransportMode;
  lastSyncedAt?: number;
}) {
  emitTelemetry(patch);
}

export function isBackendCircuitOpen(): boolean {
  return backendBreaker.isOpen();
}

export function noteBackendProxyUnavailable(immediateOpen = true): void {
  backendBreaker.recordTransportFailure(Date.now(), immediateOpen);
  emitTelemetry({ backendReachable: false });
}

export function resetBackendCircuitBreaker() {
  backendBreaker.reset();
  emitTelemetry({ circuitOpenUntil: 0 });
}

export function parseJsonResponsePayload<T>(
  rawText: string,
  status: number,
  contentType: string | null,
  fallbackErrorVi = 'Lỗi phản hồi dữ liệu từ máy chủ'
): ParsedApiResponse<T> {
  if (isHtmlPayload(rawText, contentType)) {
    return {
      ok: false,
      isHtml: true,
      isProxyMissing: true,
      error: 'Máy chủ đang khởi động lại hoặc phiên xem trước đang đồng bộ. Vui lòng thử lại sau giây lát.',
    };
  }

  if (isProxyOrEndpointUnavailable(rawText, status, contentType)) {
    return {
      ok: false,
      isHtml: false,
      isProxyMissing: true,
      error: humanizeApiErrorMessage(rawText, status, fallbackErrorVi),
    };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    if (status >= 200 && status < 300) {
      return { ok: true, data: {} as T };
    }
    return { ok: false, isHtml: false, error: `${fallbackErrorVi} (HTTP ${status})` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      isHtml: false,
      error:
        status >= 400
          ? humanizeApiErrorMessage(trimmed, status, fallbackErrorVi)
          : fallbackErrorVi,
    };
  }

  if (status < 200 || status >= 300) {
    const rawErr =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : JSON.stringify(parsed)
        : `${fallbackErrorVi} (HTTP ${status})`;
    return {
      ok: false,
      isHtml: false,
      error: humanizeApiErrorMessage(rawErr, status, fallbackErrorVi),
    };
  }

  return { ok: true, data: parsed as T };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  if (init.signal) {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function executeReadOnlyMarketFallback<T>(
  url: string,
  allowStaleCache = true
): Promise<{ data: T; mode: SyncTransportMode; cacheAgeMs: number | null } | null> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  if (online) {
    try {
      const edgeData = await tryDirectMarketFallback<T>(url);
      if (edgeData !== null) {
        await writeSyncSnapshot(url, edgeData, { sourceMode: 'DIRECT_EDGE_REST' });
        broadcastSnapshotUpdated(url, edgeData, 'DIRECT_EDGE_REST');
        return { data: edgeData, mode: 'DIRECT_EDGE_REST', cacheAgeMs: 0 };
      }
    } catch {
      // Fall through to IndexedDB offline snapshot
    }
  }

  if (allowStaleCache) {
    const cached = await readSyncSnapshot<T>(url, 24 * 3_600_000);
    if (cached) {
      return {
        data: cached.data,
        mode: online ? 'CACHE_HYDRATED' : 'OFFLINE',
        cacheAgeMs: Math.max(0, Date.now() - cached.savedAt),
      };
    }
  }

  return null;
}

async function performFetchJson<T>(
  url: string,
  init?: RequestInit,
  fallbackErrorVi = 'Không thể kết nối hoặc đọc dữ liệu từ máy chủ'
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isMarketGet = isReadOnlyMarketEndpoint(url, method);
  const forceRefresh = url.includes('refresh=1');
  const maxAttempts = method === 'GET' ? 2 : 1;
  const timeoutMs = method === 'GET' ? 9500 : 25_000;

  // When offline on read-only market queries, immediately hydrate from IndexedDB snapshot (up to 7 days)
  if (isMarketGet && typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineSnap = await readSyncSnapshot<T>(url, 7 * 24 * 3_600_000);
    if (offlineSnap) {
      emitTelemetry({
        mode: 'OFFLINE',
        backendReachable: false,
        lastSyncedAt: offlineSnap.savedAt,
        cacheAgeMs: Date.now() - offlineSnap.savedAt,
        lastEndpoint: url,
      });
      return offlineSnap.data;
    }
  }

  // Fast-path: if backend circuit breaker is temporarily open (e.g. proxy returned 404 "The page could not be found"),
  // route read-only market endpoints straight to Direct Edge / IndexedDB unless caller explicitly asked to refresh.
  if (isMarketGet && !forceRefresh && backendBreaker.isOpen()) {
    const recovered = await executeReadOnlyMarketFallback<T>(url, true);
    if (recovered) {
      emitTelemetry({
        mode: recovered.mode,
        backendReachable: false,
        lastSyncedAt: Date.now(),
        cacheAgeMs: recovered.cacheAgeMs,
        lastEndpoint: url,
      });
      return recovered.data;
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers = new Headers(init?.headers || {});
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
    const token = accessTokenGetter?.();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    let cachedBeforeRequest: StoredSyncSnapshot<T> | null = null;
    if (isMarketGet && !forceRefresh && url.split('?')[0] !== '/api/bootstrap' && !headers.has('If-None-Match')) {
      const preCached = await readSyncSnapshot<T>(url, 24 * 3_600_000);
      if (preCached && preCached.data !== undefined && preCached.etag) {
        cachedBeforeRequest = preCached;
        headers.set('If-None-Match', preCached.etag);
      } else if (!preCached) {
        clearStoredEtag(url);
      }
    }

    let res: Response;
    try {
      res = await fetchWithTimeout(
        url,
        {
          cache: 'no-store',
          credentials: 'include',
          ...init,
          headers,
        },
        timeoutMs
      );
    } catch (netErr) {
      if (isMarketGet) {
        backendBreaker.recordTransportFailure(Date.now(), false);
        const recovered = await executeReadOnlyMarketFallback<T>(url, true);
        if (recovered) {
          emitTelemetry({
            mode: recovered.mode,
            backendReachable: false,
            lastSyncedAt: Date.now(),
            cacheAgeMs: recovered.cacheAgeMs,
            lastEndpoint: url,
          });
          return recovered.data;
        }
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      throw new Error(
        humanizeApiErrorMessage(
          netErr instanceof Error ? netErr.message : 'Failed to fetch',
          0,
          fallbackErrorVi
        )
      );
    }

    if (res.status === 304) {
      const cached =
        cachedBeforeRequest ??
        (isMarketGet ? await readSyncSnapshot<T>(url, 24 * 3_600_000) : null);
      if (cached && cached.data !== undefined) {
        backendBreaker.recordSuccess();
        await writeSyncSnapshot(url, cached.data, {
          etag: res.headers.get('etag') || cached.etag,
          sourceMode: 'BACKEND_REST',
        });
        emitTelemetry({
          mode: 'BACKEND_REST',
          backendReachable: true,
          lastSyncedAt: Date.now(),
          cacheAgeMs: 0,
          lastEndpoint: url,
        });
        return cached.data;
      }

      // Server/proxy/SW returned 304 without usable local payload: purge ETag and force fresh 200 fetch
      clearStoredEtag(url);
      try {
        const freshHeaders = new Headers(headers);
        freshHeaders.delete('If-None-Match');
        freshHeaders.delete('If-Modified-Since');
        freshHeaders.set('Cache-Control', 'no-cache, no-store');
        freshHeaders.set('Pragma', 'no-cache');
        const bustSep = url.includes('?') ? '&' : '?';
        const freshUrl = `${url}${bustSep}_cb=${Date.now()}`;
        res = await fetchWithTimeout(
          freshUrl,
          {
            cache: 'no-store',
            credentials: 'include',
            ...init,
            headers: freshHeaders,
          },
          timeoutMs
        );
      } catch {
        if (isMarketGet) {
          const recovered = await executeReadOnlyMarketFallback<T>(url, true);
          if (recovered) {
            emitTelemetry({
              mode: recovered.mode,
              backendReachable: false,
              lastSyncedAt: Date.now(),
              cacheAgeMs: recovered.cacheAgeMs,
              lastEndpoint: url,
            });
            return recovered.data;
          }
        }
      }

      if (res.status === 304) {
        if (isMarketGet) {
          const recovered = await executeReadOnlyMarketFallback<T>(url, true);
          if (recovered) {
            emitTelemetry({
              mode: recovered.mode,
              backendReachable: false,
              lastSyncedAt: Date.now(),
              cacheAgeMs: recovered.cacheAgeMs,
              lastEndpoint: url,
            });
            return recovered.data;
          }
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw new Error(`${fallbackErrorVi} (Dữ liệu bộ nhớ đệm không khớp — vui lòng thử tải lại)`);
      }
    }

    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      unauthorizedHandler?.();
    }

    const rawText = await res.text();
    const contentType = res.headers.get('content-type');
    const parsed = parseJsonResponsePayload<T>(rawText, res.status, contentType, fallbackErrorVi);

    if (parsed.ok) {
      backendBreaker.recordSuccess();
      if (isMarketGet) {
        const etag = res.headers.get('etag');
        await writeSyncSnapshot(url, parsed.data, {
          etag,
          sourceMode: 'BACKEND_REST',
        });
        broadcastSnapshotUpdated(url, parsed.data, 'BACKEND_REST');
        emitTelemetry({
          mode: 'BACKEND_REST',
          backendReachable: true,
          lastSyncedAt: Date.now(),
          cacheAgeMs: 0,
          lastEndpoint: url,
        });
      }
      return parsed.data;
    }

    const proxyMissingOrGatewayDown = Boolean(
      parsed.isProxyMissing || parsed.isHtml || res.status === 502 || res.status === 503 || res.status === 504
    );

    if (proxyMissingOrGatewayDown && isMarketGet) {
      // Open circuit faster on explicit 404 proxy-not-found so mobile UX recovers instantaneously
      backendBreaker.recordTransportFailure(Date.now(), res.status === 404 || parsed.isHtml);
      const recovered = await executeReadOnlyMarketFallback<T>(url, true);
      if (recovered) {
        emitTelemetry({
          mode: recovered.mode,
          backendReachable: false,
          lastSyncedAt: Date.now(),
          cacheAgeMs: recovered.cacheAgeMs,
          lastEndpoint: url,
        });
        return recovered.data;
      }
    }

    if (attempt < maxAttempts && proxyMissingOrGatewayDown) {
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }

    throw new Error(parsed.error);
  }

  throw new Error(fallbackErrorVi);
}

export async function fetchJsonSafe<T>(
  url: string,
  init?: RequestInit,
  fallbackErrorVi = 'Không thể kết nối hoặc đọc dữ liệu từ máy chủ'
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    return performFetchJson<T>(url, init, fallbackErrorVi);
  }
  const hasAuthHeader = Boolean(init?.headers && new Headers(init.headers).has('Authorization'));
  const tokenKey = accessTokenGetter?.() ? `auth:${authSessionEpoch}` : `pub:${authSessionEpoch}`;
  const flightKey = `GET:${tokenKey}:${hasAuthHeader ? 'custom' : 'std'}:${url}`;
  emitTelemetry({ pendingRequests: getCoalescer.activeCount + 1 });
  try {
    return await getCoalescer.run(flightKey, () => performFetchJson<T>(url, init, fallbackErrorVi));
  } finally {
    emitTelemetry({ pendingRequests: getCoalescer.activeCount });
  }
}

export async function postSseStream<TEvent>(
  url: string,
  body: unknown,
  onEvent: (event: TEvent) => void
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  });
  const token = accessTokenGetter?.();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(body),
    });
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Network error',
    };
  }

  if (res.status === 401) {
    unauthorizedHandler?.();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
    const rawText = await res.text().catch(() => '');
    const parsed = parseJsonResponsePayload<{ error?: string }>(
      rawText,
      res.status,
      contentType,
      'Streaming failed'
    );
    return {
      ok: false,
      status: res.status,
      message: parsed.ok ? parsed.data?.error || 'Streaming unavailable' : parsed.error,
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          const dataLines = buffer
            .replace(/\r\n/g, '\n')
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim());
          if (dataLines.length > 0) {
            try {
              onEvent(JSON.parse(dataLines.join('\n')) as TEvent);
            } catch {
              // Skip malformed trailing frame
            }
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx >= 0) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        const dataLines = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length > 0) {
          try {
            const evt = JSON.parse(dataLines.join('\n')) as TEvent;
            onEvent(evt);
          } catch {
            // Skip malformed SSE event frame
          }
        }
        sepIdx = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock();
  }

  return { ok: true };
}

