export type ParsedApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; isHtml: boolean; error: string };

let accessTokenGetter: (() => string | null) | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAccessTokenGetter(getter: () => string | null) {
  accessTokenGetter = getter;
}

export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

export function isHtmlPayload(rawText: string, contentType?: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = rawText.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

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

  // Unwrap nested JSON error payloads such as:
  // {"error":{"code":503,"message":"This model is currently experiencing high demand...","status":"UNAVAILABLE"}}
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
      // Keep original text for keyword checks
    }
  }

  const lower = `${extractedMsg} ${extractedStatus}`.toLowerCase();
  const effectiveCode = extractedCode ?? status;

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
    lower.includes('etimedout')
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

  // Never surface raw JSON blobs directly to the user
  if (extractedMsg.trim().startsWith('{') || extractedMsg.trim().startsWith('[')) {
    return `${fallbackErrorVi} (HTTP ${effectiveCode})`;
  }

  return extractedMsg;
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
      error: 'Máy chủ đang khởi động lại hoặc phiên xem trước đang đồng bộ. Vui lòng thử lại sau giây lát.',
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

export async function fetchJsonSafe<T>(
  url: string,
  init?: RequestInit,
  fallbackErrorVi = 'Không thể kết nối hoặc đọc dữ liệu từ máy chủ'
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers = new Headers(init?.headers || {});
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    const token = accessTokenGetter?.();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await fetch(url, {
      cache: 'no-store',
      ...init,
      headers,
    });

    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      unauthorizedHandler?.();
    }

    const rawText = await res.text();
    const contentType = res.headers.get('content-type');
    const parsed = parseJsonResponsePayload<T>(rawText, res.status, contentType, fallbackErrorVi);

    if (parsed.ok) {
      return parsed.data;
    }

    const transientGateway = res.status === 502 || res.status === 503 || res.status === 504;
    if (attempt < maxAttempts && (parsed.isHtml || transientGateway)) {
      await new Promise((r) => setTimeout(r, 750));
      continue;
    }

    throw new Error(parsed.error);
  }

  throw new Error(fallbackErrorVi);
}
