export type SyncTransportMode =
  | 'BACKEND_SSE'
  | 'BACKEND_REST'
  | 'DIRECT_EDGE_WS'
  | 'DIRECT_EDGE_REST'
  | 'CACHE_HYDRATED'
  | 'OFFLINE';

export interface SyncTelemetrySnapshot {
  mode: SyncTransportMode;
  backendReachable: boolean;
  sseConnected: boolean;
  directWsConnected: boolean;
  lastSyncedAt: number;
  cacheAgeMs: number | null;
  pendingRequests: number;
  circuitOpenUntil: number;
  lastEndpoint: string | null;
}

export interface AdaptivePollInput {
  baseIntervalMs: number;
  isVisible: boolean;
  isOnline: boolean;
  streamConnected: boolean;
  saveData?: boolean;
  effectiveType?: string | null;
}

export function isHtmlPayload(rawText: string, contentType?: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = rawText.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body') ||
    trimmed.startsWith('<?xml') && trimmed.includes('<html')
  );
}

const PROXY_NOT_FOUND_SIGNATURES = [
  'the page could not be found',
  'page could not be found',
  'page not found',
  'cannot get /api/',
  'cannot post /api/',
  'route not found',
  'endpoint not found',
  'application not found',
  'deployment not found',
  'upstream connect error',
  'no healthy upstream',
  '502 bad gateway',
  '504 gateway',
];

/**
 * Distinguishes transport/proxy/static-host missing-endpoint failures (such as Next/Cloud/CDN
 * returning HTTP 404 "The page could not be found" or HTML index fallback for `/api/*`)
 * from legitimate application/auth/risk domain responses (`401`, `403`, `422`, `423`, `429`).
 */
export function isProxyOrEndpointUnavailable(
  rawText: string,
  status: number,
  contentType?: string | null
): boolean {
  if (status === 502 || status === 503 || status === 504 || status === 0) {
    return true;
  }
  if (isHtmlPayload(rawText, contentType)) {
    return true;
  }
  const lower = rawText.trim().toLowerCase();
  if (status === 404) {
    // Any non-JSON 404 or explicit proxy "page could not be found" signature indicates missing backend proxy
    const ct = (contentType || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return true;
    }
    return PROXY_NOT_FOUND_SIGNATURES.some((sig) => lower.includes(sig)) || !lower.startsWith('{');
  }
  if ((status === 403 || status === 405) && !(contentType || '').toLowerCase().includes('application/json')) {
    if (
      lower.includes('<error>') ||
      lower.includes('accessdenied') ||
      lower.includes('method not allowed') ||
      PROXY_NOT_FOUND_SIGNATURES.some((sig) => lower.includes(sig))
    ) {
      return true;
    }
  }
  return PROXY_NOT_FOUND_SIGNATURES.some((sig) => lower.includes(sig));
}

export function isReadOnlyMarketEndpoint(url: string, method = 'GET'): boolean {
  if (method.toUpperCase() !== 'GET') return false;
  const path = url.split('?')[0];
  return (
    path === '/api/bootstrap' ||
    path === '/api/health' ||
    path === '/api/news' ||
    path === '/api/news/digest' ||
    path === '/api/signals/live-radar' ||
    path.startsWith('/api/market/')
  );
}

/**
 * Maps internal/network/proxy errors into clean Vietnamese operational copy.
 * Never exposes raw English CDN/proxy strings like "The page could not be found".
 */
export function humanizeApiErrorMessage(
  rawMessage: string,
  status = 500,
  fallbackErrorVi = 'Lỗi phản hồi dữ liệu từ máy chủ'
): string {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return `${fallbackErrorVi} (HTTP ${status})`;
  }

  let extractedMsg = trimmed;
  let extractedCode: number | undefined;
  let extractedStatus = '';

  if (trimmed.startsWith('{')) {
    try {
      const nested = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string } | string;
        code?: number;
        message?: string;
        status?: string;
      };
      if (nested && typeof nested === 'object') {
        if (nested.error && typeof nested.error === 'object') {
          extractedCode = typeof nested.error.code === 'number' ? nested.error.code : undefined;
          extractedStatus = typeof nested.error.status === 'string' ? nested.error.status : '';
          extractedMsg = typeof nested.error.message === 'string' ? nested.error.message : trimmed;
        } else if (typeof nested.error === 'string') {
          return humanizeApiErrorMessage(nested.error, status, fallbackErrorVi);
        } else {
          extractedCode = typeof nested.code === 'number' ? nested.code : undefined;
          extractedStatus = typeof nested.status === 'string' ? nested.status : '';
          extractedMsg = typeof nested.message === 'string' ? nested.message : trimmed;
        }
      }
    } catch {
      // Keep raw string for pattern checks
    }
  }

  const lower = `${extractedMsg} ${extractedStatus}`.toLowerCase();
  const effectiveCode = extractedCode ?? status;

  if (
    effectiveCode === 404 ||
    PROXY_NOT_FOUND_SIGNATURES.some((sig) => lower.includes(sig))
  ) {
    return 'Cổng API máy chủ đang đồng bộ hoặc chưa sẵn sàng (404) — hệ thống tự động chuyển sang đồng bộ đa nguồn trực tiếp.';
  }

  if (
    effectiveCode === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('service unavailable')
  ) {
    return 'Dịch vụ AI hoặc máy chủ dữ liệu đang quá tải tạm thời (503). Vui lòng thử lại sau giây lát.';
  }

  if (
    effectiveCode === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('quota')
  ) {
    return 'Hệ thống đang chạm giới hạn tần suất yêu cầu (429). Vui lòng đợi ít giây rồi thử lại.';
  }

  if (
    effectiveCode === 504 ||
    effectiveCode === 408 ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('aborterror')
  ) {
    return 'Kết nối tới máy chủ hoặc sàn dữ liệu quá thời gian chờ (Timeout). Vui lòng thử lại.';
  }

  if (effectiveCode === 502 || lower.includes('bad gateway')) {
    return 'Cổng kết nối dữ liệu đang khởi động lại (502). Vui lòng thử lại sau giây lát.';
  }

  if (effectiveCode === 401) {
    if (
      lower.includes('password') ||
      lower.includes('authentication required') ||
      lower.includes('admin') ||
      lower.includes('session')
    ) {
      return extractedMsg;
    }
    return 'Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại (401).';
  }

  if (
    effectiveCode === 403 ||
    lower.includes('unauthenticated') ||
    lower.includes('permission_denied')
  ) {
    if (lower.includes('forbidden') || lower.includes('role required')) {
      return extractedMsg;
    }
    return 'Phiên xác thực dịch vụ chưa đủ quyền truy cập (403).';
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return 'Mất kết nối tạm thời tới cổng API — đang kích hoạt đồng bộ đa nguồn và bộ nhớ đệm.';
  }

  if (extractedMsg.trim().startsWith('{') || extractedMsg.trim().startsWith('[')) {
    return `${fallbackErrorVi} (HTTP ${effectiveCode})`;
  }

  return extractedMsg;
}

/**
 * Coalesces concurrent asynchronous calls sharing the same key into a single in-flight promise.
 */
export class SingleFlightCoalescer {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  get activeCount(): number {
    return this.inFlight.size;
  }

  has(key: string): boolean {
    return this.inFlight.has(key);
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
    const promise = fn().finally(() => {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    });
    this.inFlight.set(key, promise);
    return promise;
  }
}

export class BackendCircuitBreaker {
  private consecutiveTransportFailures = 0;
  private openUntilMs = 0;

  constructor(
    private readonly failureThreshold = 2,
    private readonly cooldownMs = 25_000
  ) {}

  isOpen(now = Date.now()): boolean {
    return now < this.openUntilMs;
  }

  getOpenUntil(now = Date.now()): number {
    return now < this.openUntilMs ? this.openUntilMs : 0;
  }

  recordSuccess(): void {
    this.consecutiveTransportFailures = 0;
    this.openUntilMs = 0;
  }

  recordTransportFailure(now = Date.now(), immediateOpen = false): boolean {
    this.consecutiveTransportFailures += 1;
    if (immediateOpen || this.consecutiveTransportFailures >= this.failureThreshold) {
      this.openUntilMs = now + this.cooldownMs;
      return true;
    }
    return false;
  }

  reset(): void {
    this.consecutiveTransportFailures = 0;
    this.openUntilMs = 0;
  }
}

/**
 * Computes optimal polling delay based on page visibility, online state,
 * live push stream state, and Save-Data / slow cellular hints.
 * Returns `null` when polling should pause cleanly.
 */
export function computeAdaptivePollMs(input: AdaptivePollInput): number | null {
  if (!input.isOnline || !input.isVisible) {
    return null;
  }

  let interval = Math.max(5_000, input.baseIntervalMs);

  // When SSE or direct WebSocket ticks are flowing, stretch heavy REST snapshots to cut bandwidth
  if (input.streamConnected) {
    interval = Math.round(interval * 1.8);
  } else {
    interval = Math.round(interval * 0.65);
  }

  if (input.saveData || input.effectiveType === 'slow-2g' || input.effectiveType === '2g') {
    interval = Math.round(interval * 2.2);
  } else if (input.effectiveType === '3g') {
    interval = Math.round(interval * 1.35);
  }

  return Math.max(8_000, Math.min(180_000, interval));
}

export function computeJitteredBackoffMs(attempt: number, baseMs = 1500, maxMs = 30_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(1.65, Math.max(0, attempt)));
  const deterministicJitter = ((attempt % 5) * 0.06 - 0.12) * exp;
  return Math.max(1000, Math.round(exp + deterministicJitter));
}

export function getCacheKeyForUrl(url: string): string {
  return url
    .replace(/\?refresh=[01]&/, '?')
    .replace(/[&?]refresh=[01](?=&|$)/g, '')
    .replace(/\?$/, '');
}

export interface DirectTickUpdate {
  symbol: string;
  price: number;
  priceChange24hPct: number;
  volumeQuote: number;
}

export type DirectWsVenueKind = 'binance' | 'bybit' | 'okx';

/**
 * Pure multi-exchange WebSocket frame parser covering Binance `!miniTicker@arr`,
 * Bybit Spot `tickers.*`, and OKX Spot `tickers` channels. Ignores keepalive `pong`/ack frames cleanly.
 */
export function parseDirectExchangeWsFrame(
  kind: DirectWsVenueKind,
  rawText: string
): { ticks: Record<string, DirectTickUpdate>; pairCount: number } {
  const ticks: Record<string, DirectTickUpdate> = {};
  const trimmed = rawText.trim();
  if (!trimmed || trimmed === 'pong') {
    return { ticks, pairCount: 0 };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ticks, pairCount: 0 };
  }

  if (kind === 'binance' && Array.isArray(parsed)) {
    let count = 0;
    for (const item of parsed as Array<{ s?: string; c?: string; o?: string; q?: string }>) {
      if (!item.s || !item.s.endsWith('USDT')) continue;
      const price = Number(item.c);
      const open = Number(item.o);
      const volumeQuote = Number(item.q);
      if (!Number.isFinite(price) || price <= 0) continue;
      count++;
      const priceChange24hPct =
        open > 0 ? Number((((price - open) / open) * 100).toFixed(2)) : 0;
      ticks[item.s] = {
        symbol: item.s,
        price,
        priceChange24hPct,
        volumeQuote: Number.isFinite(volumeQuote) ? volumeQuote : 0,
      };
    }
    return { ticks, pairCount: count };
  }

  if (
    kind === 'bybit' &&
    parsed &&
    typeof parsed === 'object' &&
    'data' in parsed &&
    'topic' in parsed
  ) {
    const msg = parsed as {
      data?: {
        symbol?: string;
        lastPrice?: string;
        price24hPcnt?: string;
        turnover24h?: string;
      };
    };
    const d = msg.data;
    if (d?.symbol && d.lastPrice) {
      const price = Number(d.lastPrice);
      if (Number.isFinite(price) && price > 0) {
        const pct = Number(d.price24hPcnt || 0) * 100;
        const vol = Number(d.turnover24h || 0);
        ticks[d.symbol] = {
          symbol: d.symbol,
          price,
          priceChange24hPct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
          volumeQuote: Number.isFinite(vol) ? vol : 0,
        };
        return { ticks, pairCount: 1 };
      }
    }
  }

  if (
    kind === 'okx' &&
    parsed &&
    typeof parsed === 'object' &&
    'data' in parsed &&
    Array.isArray((parsed as { data?: unknown }).data)
  ) {
    const msg = parsed as {
      data: Array<{
        instId?: string;
        last?: string;
        open24h?: string;
        volCcy24h?: string;
      }>;
    };
    let count = 0;
    for (const d of msg.data) {
      if (!d.instId || !d.instId.endsWith('-USDT') || !d.last) continue;
      const symbol = d.instId.replace('-', '');
      const price = Number(d.last);
      const open = Number(d.open24h || 0);
      const vol = Number(d.volCcy24h || 0);
      if (!Number.isFinite(price) || price <= 0) continue;
      count++;
      const pct = open > 0 ? ((price - open) / open) * 100 : 0;
      ticks[symbol] = {
        symbol,
        price,
        priceChange24hPct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
        volumeQuote: Number.isFinite(vol) ? vol : 0,
      };
    }
    return { ticks, pairCount: count };
  }

  return { ticks, pairCount: 0 };
}

