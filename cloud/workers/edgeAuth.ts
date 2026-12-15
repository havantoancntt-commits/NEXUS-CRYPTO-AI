/**
 * Serverless Zero-VPS Authentication & Session Lifecycle for Cloudflare Workers
 * - WebCrypto PBKDF2-SHA256 hashing + Node scrypt verification compatibility
 * - WebCrypto HMAC-SHA256 signed tokens + DB-backed session revocation checks (`nexus_sessions`)
 * - Persistent distributed brute-force lockouts & rate limits (`nexus_rate_limits`)
 * - Anti-CSRF enforcement for cookie-authenticated mutations
 */

import { scryptSync, timingSafeEqual } from 'node:crypto';
import type { AuthUser, AuditLogEntry, KillSwitchState, StoredUserRecord, UserRole } from '../../server/securityCore';
import type { EdgeDbEnv } from './edgeDbClient';
import {
  checkEdgeLoginLockout,
  claimEdgeAdminUser,
  clearEdgeLoginFailures,
  consumeEdgeRateLimit,
  createEdgeSession,
  createEdgeUser,
  findActiveEdgeSessionWithUser,
  findEdgeUserByEmail,
  insertEdgeAuditLog,
  isEdgeDbConfigured,
  listEdgeUserActiveSessions,
  pingEdgeDatabase,
  readEdgeAuthBootstrapSummary,
  readEdgeKillSwitch,
  recordEdgeLoginFailure,
  refreshEdgeSessionRecord,
  revokeEdgeSession,
  revokeOtherEdgeSessions,
  updateEdgeUserPassword,
} from './edgeDbClient';

export const EDGE_SESSION_COOKIE_NAME = 'nexus_sid';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 120_000;

export interface EdgeAuthEnv extends EdgeDbEnv {
  SESSION_SECRET?: string;
  APP_URL?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_CLAIM_PASSCODE?: string;
  NEXUS_MAINTENANCE_MODE?: string;
}

export interface EdgeAuthContext {
  authenticated: boolean;
  user: AuthUser | null;
  sessionId: string | null;
  transport: 'bearer' | 'cookie' | null;
  dbUnavailable?: boolean;
  csrfError?: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input: string): Uint8Array {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function hashPasswordEdge(plainPassword: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(plainPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256:${PBKDF2_ITERATIONS}:${toHex(salt)}:${toHex(new Uint8Array(derived))}`;
}

export async function verifyPasswordEdge(plainPassword: string, storedHash: string): Promise<boolean> {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');

  // WebCrypto PBKDF2-SHA256 format (`pbkdf2_sha256:iters:saltHex:hashHex`)
  if (parts.length === 4 && parts[0] === 'pbkdf2_sha256') {
    const iterations = Number(parts[1]);
    const saltBytes = fromHex(parts[2]);
    const expectedBytes = fromHex(parts[3]);
    if (
      !Number.isInteger(iterations) ||
      iterations < 10_000 ||
      iterations > 500_000 ||
      !saltBytes ||
      !expectedBytes
    ) {
      return false;
    }
    try {
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(plainPassword),
        { name: 'PBKDF2' },
        false,
        ['deriveBits']
      );
      const derived = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer as ArrayBuffer,
          iterations,
          hash: 'SHA-256',
        },
        keyMaterial,
        expectedBytes.length * 8
      );
      return constantTimeEqualBytes(new Uint8Array(derived), expectedBytes);
    } catch {
      return false;
    }
  }

  // Legacy Node scrypt format (`saltHex:scryptHex`) supported via Workers nodejs_compat
  if (parts.length === 2) {
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex) return false;
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const derivedBuf = scryptSync(plainPassword, salt, 64, { N: 16384, r: 8, p: 1 });
      if (derivedBuf.length !== expectedBuf.length) return false;
      return timingSafeEqual(derivedBuf, expectedBuf);
    } catch {
      return false;
    }
  }

  return false;
}

const DUMMY_EDGE_HASH =
  'pbkdf2_sha256:120000:0123456789abcdef0123456789abcdef:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export async function signEdgeSessionToken(
  user: Pick<AuthUser, 'id' | 'role'>,
  sessionId: string,
  secret: string,
  ttlMs = TOKEN_TTL_MS
): Promise<{ token: string; expiresAt: number }> {
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET (>= 16 chars) is required for Edge token signing.');
  }
  const iat = Date.now();
  const exp = iat + ttlMs;
  const payload = {
    sid: sessionId,
    uid: user.id,
    role: user.role,
    iat,
    exp,
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  const signature = base64UrlEncode(new Uint8Array(sigBuf));
  return { token: `${encoded}.${signature}`, expiresAt: exp };
}

export async function verifyEdgeSessionToken(
  token: string,
  secret: string
): Promise<{ uid: string; sid: string; role: UserRole; exp: number } | null> {
  if (!token || !secret || secret.length < 16) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlDecode(sig);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(encoded)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(base64UrlDecode(encoded));
    const parsed = JSON.parse(payloadJson) as {
      uid?: string;
      sid?: string;
      role?: string;
      exp?: number;
    };
    if (
      !parsed.uid ||
      !parsed.sid ||
      (parsed.role !== 'ADMIN' && parsed.role !== 'TRADER') ||
      !parsed.exp ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      sid: parsed.sid,
      role: parsed.role,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractEdgeSessionToken(request: Request): {
  token: string | null;
  transport: 'bearer' | 'cookie' | null;
} {
  const authHeader = request.headers.get('Authorization') || '';
  const bearerMatch = /^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/.exec(authHeader.trim());
  if (bearerMatch) {
    return { token: bearerMatch[1], transport: 'bearer' };
  }
  const cookieHeader = request.headers.get('Cookie') || '';
  if (!cookieHeader.trim()) return { token: null, transport: null };
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== EDGE_SESSION_COOKIE_NAME) continue;
    try {
      const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
      if (/^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(val)) {
        return { token: val, transport: 'cookie' };
      }
    } catch {
      return { token: null, transport: null };
    }
  }
  return { token: null, transport: null };
}

export function verifyEdgeCookieCsrf(request: Request, env: EdgeAuthEnv): { ok: boolean; error?: string } {
  const requestedWith = (request.headers.get('X-Requested-With') || '').trim();
  if (requestedWith !== 'XMLHttpRequest') {
    return {
      ok: false,
      error: 'Missing CSRF protection header (X-Requested-With: XMLHttpRequest).',
    };
  }
  const reqHost = (() => {
    try {
      return new URL(request.url).host.toLowerCase();
    } catch {
      return '';
    }
  })();
  const appHost = (() => {
    try {
      return env.APP_URL ? new URL(env.APP_URL).host.toLowerCase() : '';
    } catch {
      return '';
    }
  })();

  const extraHosts = new Set(
    (env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .map((s) => {
        try {
          return new URL(s).host.toLowerCase();
        } catch {
          return s;
        }
      })
  );

  const originHeader = request.headers.get('Origin') || request.headers.get('Referer');
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (originHost !== reqHost && originHost !== appHost && !extraHosts.has(originHost)) {
        return { ok: false, error: 'Cross-site request origin mismatch rejected.' };
      }
    } catch {
      return { ok: false, error: 'Malformed request Origin header rejected.' };
    }
  }
  return { ok: true };
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return constantTimeEqualBytes(enc.encode(a), enc.encode(b));
}

export function buildEdgeSessionCookieHeader(request: Request, token: string): string {
  let secure = false;
  try {
    const parsed = new URL(request.url);
    secure = parsed.protocol === 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1';
  } catch {
    secure = true;
  }
  const parts = [
    `${EDGE_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`,
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function buildEdgeClearCookieHeader(request: Request): string {
  let secure = false;
  try {
    const parsed = new URL(request.url);
    secure = parsed.protocol === 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1';
  } catch {
    secure = true;
  }
  const parts = [
    `${EDGE_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function sanitizeEmailEdge(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized) || normalized.length > 160) return null;
  return normalized;
}

export function sanitizeTextEdge(raw: unknown, maxLen = 160): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function validateStrongPasswordEdge(password: unknown): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password must be a valid string.' };
  }
  if (password.length < 8 || password.length > 128) {
    return { valid: false, error: 'Password must be between 8 and 128 characters.' };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9!@#$%^&*()_+\-=\[\]{};':"\\|,.<>/?~`]/.test(password)) {
    return {
      valid: false,
      error: 'Password must include both letters and at least one number or symbol.',
    };
  }
  return { valid: true };
}

export function getEdgeClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  return 'edge-unknown';
}

export function maskEdgeIp(ip: string): string {
  if (!ip) return 'unknown';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.*`;
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    return parts.slice(0, 3).join(':') + '::*';
  }
  return ip.slice(0, 16);
}

export function summarizeEdgeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Browser';
  const clean = sanitizeTextEdge(ua, 180);
  if (/Android/i.test(clean)) return 'Android Browser';
  if (/iPhone|iPad|iOS/i.test(clean)) return 'iOS Safari';
  if (/Edg\//i.test(clean)) return 'Edge Desktop';
  if (/Firefox\//i.test(clean)) return 'Firefox';
  if (/Chrome\//i.test(clean)) return 'Chrome Desktop';
  if (/Safari\//i.test(clean)) return 'Safari';
  return clean.slice(0, 48) || 'Browser';
}

export function toPublicAuthUser(u: StoredUserRecord): AuthUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt,
  };
}

/**
 * Authoritative Edge authentication resolver:
 * 1. Validates HMAC signature and token expiration.
 * 2. Enforces anti-CSRF for cookie-based mutations.
 * 3. Queries `nexus_sessions` joined with `nexus_users` in DB to immediately block revoked tokens
 *    and deactivated accounts even before JWT `exp`.
 */
export async function authenticateEdgeRequest(
  request: Request,
  env: EdgeAuthEnv
): Promise<EdgeAuthContext> {
  const { token, transport } = extractEdgeSessionToken(request);
  if (!token || !env.SESSION_SECRET || env.SESSION_SECRET.trim().length < 16) {
    return { authenticated: false, user: null, sessionId: null, transport: null };
  }

  const decoded = await verifyEdgeSessionToken(token, env.SESSION_SECRET.trim());
  if (!decoded) {
    return { authenticated: false, user: null, sessionId: null, transport: null };
  }

  const isUnsafeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase());
  if (transport === 'cookie' && isUnsafeMethod) {
    const csrf = verifyEdgeCookieCsrf(request, env);
    if (!csrf.ok) {
      return {
        authenticated: false,
        user: null,
        sessionId: null,
        transport,
        csrfError: csrf.error,
      };
    }
  }

  if (isEdgeDbConfigured(env)) {
    const dbCheck = await findActiveEdgeSessionWithUser(env, decoded.sid);
    if (dbCheck.status === 'DB_ERROR') {
      return {
        authenticated: false,
        user: null,
        sessionId: null,
        transport,
        dbUnavailable: true,
      };
    }
    if (dbCheck.status !== 'ACTIVE' || dbCheck.user.id !== decoded.uid) {
      return {
        authenticated: false,
        user: null,
        sessionId: null,
        transport: null,
      };
    }
    return {
      authenticated: true,
      user: toPublicAuthUser(dbCheck.user),
      sessionId: decoded.sid,
      transport,
    };
  }

  // Stateless read fallback only when DB is unconfigured
  return {
    authenticated: true,
    user: {
      id: decoded.uid,
      email: '',
      displayName: decoded.role === 'ADMIN' ? 'Administrator' : 'Trader',
      role: decoded.role,
      createdAt: new Date().toISOString(),
    },
    sessionId: decoded.sid,
    transport,
  };
}

export function buildAuditRecord(input: {
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: UserRole | 'ANONYMOUS';
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
  ipAddress: string;
  details?: string;
}): AuditLogEntry {
  return {
    id: `AUD-${crypto.randomUUID().slice(0, 10).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    actorUserId: input.actorUserId,
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    outcome: input.outcome,
    ipAddress: input.ipAddress,
    details: input.details,
  };
}

export async function handleEdgeAuthRoutes(
  request: Request,
  path: string,
  env: EdgeAuthEnv,
  jsonRes: (data: unknown, status?: number, extra?: Record<string, string>) => Response,
  corsHeaders: Record<string, string>
): Promise<Response | null> {
  const maintenanceMode = env.NEXUS_MAINTENANCE_MODE?.trim().toLowerCase() === 'true';
  const clientIp = getEdgeClientIp(request);

  if (path === '/api/auth/verify' && request.method === 'GET') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.dbUnavailable) {
      return jsonRes(
        { authenticated: false, valid: false, error: 'Database session verification unavailable.' },
        503,
        corsHeaders
      );
    }
    if (!auth.authenticated || !auth.user) {
      return jsonRes(
        { authenticated: false, valid: false, userId: null, role: null, error: 'Unauthenticated or revoked session.' },
        401,
        corsHeaders
      );
    }
    return jsonRes(
      {
        authenticated: true,
        valid: true,
        userId: auth.user.id,
        role: auth.user.role,
        authTransport: auth.transport,
        transport: auth.transport,
        user: { id: auth.user.id, role: auth.user.role },
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/auth/status' && request.method === 'GET') {
    const auth = await authenticateEdgeRequest(request, env);
    const [bootstrapSummary, killSwitch] = await Promise.all([
      readEdgeAuthBootstrapSummary(env),
      readEdgeKillSwitch(env, maintenanceMode),
    ]);
    const sessions =
      auth.authenticated && auth.user && isEdgeDbConfigured(env)
        ? await listEdgeUserActiveSessions(env, auth.user.id, auth.sessionId || undefined)
        : [];

    return jsonRes(
      {
        authenticated: auth.authenticated,
        user: auth.user
          ? { id: auth.user.id, role: auth.user.role, displayName: auth.user.displayName }
          : null,
        authTransport: auth.authenticated ? auth.transport : null,
        activeSessionsCount: auth.authenticated ? Math.max(1, sessions.length) : 0,
        ...bootstrapSummary,
        killSwitch,
        execution: buildEdgeExecutionStatusSummary(killSwitch),
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  // Protected auth endpoints
  if (path === '/api/auth/me' && request.method === 'GET') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.dbUnavailable) {
      return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
    }
    if (!auth.authenticated || !auth.user) {
      return jsonRes({ error: 'Authentication required. Please sign in.' }, 401, corsHeaders);
    }
    const [sessions, db, killSwitch] = await Promise.all([
      listEdgeUserActiveSessions(env, auth.user.id, auth.sessionId || undefined),
      pingEdgeDatabase(env),
      readEdgeKillSwitch(env, maintenanceMode),
    ]);
    return jsonRes(
      {
        user: auth.user,
        authTransport: auth.transport ?? 'bearer',
        sessions,
        storage: {
          adapterMode: db.connected ? 'SERVERLESS_PG_HTTP' : db.configured ? 'DEGRADED' : 'STATELESS_EDGE',
          dbConfigured: db.configured,
          dbConnected: db.connected,
          provider: db.provider,
          dbError: db.error,
        },
        killSwitch,
        execution: buildEdgeExecutionStatusSummary(killSwitch),
        runtime: 'CLOUDFLARE_EDGE_WORKER',
      },
      200,
      corsHeaders
    );
  }

  if (path === '/api/auth/sessions' && request.method === 'GET') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.dbUnavailable) {
      return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
    }
    if (!auth.authenticated || !auth.user) {
      return jsonRes({ error: 'Authentication required. Please sign in.' }, 401, corsHeaders);
    }
    const sessions = await listEdgeUserActiveSessions(env, auth.user.id, auth.sessionId || undefined);
    return jsonRes({ sessions }, 200, corsHeaders);
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.csrfError) {
      return jsonRes({ error: auth.csrfError, code: 'CSRF_REJECTED' }, 403, corsHeaders);
    }
    if (auth.sessionId && isEdgeDbConfigured(env)) {
      await revokeEdgeSession(env, auth.sessionId);
      if (auth.user) {
        await insertEdgeAuditLog(
          env,
          buildAuditRecord({
            actorUserId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            action: 'AUTH_LOGOUT',
            resourceType: 'AUTH',
            outcome: 'ALLOWED',
            ipAddress: clientIp,
          })
        );
      }
    }
    return jsonRes(
      { ok: true },
      200,
      {
        ...corsHeaders,
        'Set-Cookie': buildEdgeClearCookieHeader(request),
      }
    );
  }

  if (path === '/api/auth/refresh' && request.method === 'POST') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.csrfError) return jsonRes({ error: auth.csrfError, code: 'CSRF_REJECTED' }, 403, corsHeaders);
    if (auth.dbUnavailable) {
      return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
    }
    if (!auth.authenticated || !auth.user || !auth.sessionId) {
      return jsonRes({ error: 'Authentication required.' }, 401, corsHeaders);
    }
    if (!isEdgeDbConfigured(env) || !env.SESSION_SECRET || env.SESSION_SECRET.trim().length < 16) {
      return jsonRes({ error: 'Persistent database & SESSION_SECRET required.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
    }

    const signed = await signEdgeSessionToken(auth.user, auth.sessionId, env.SESSION_SECRET.trim());
    const upd = await refreshEdgeSessionRecord(
      env,
      auth.sessionId,
      signed.expiresAt,
      maskEdgeIp(clientIp),
      summarizeEdgeUserAgent(request.headers.get('User-Agent'))
    );
    if (!upd.ok) {
      return jsonRes({ error: upd.error || 'Session refresh failed.' }, 503, corsHeaders);
    }

    return jsonRes(
      { user: auth.user, token: signed.token, expiresAt: signed.expiresAt },
      200,
      {
        ...corsHeaders,
        'Set-Cookie': buildEdgeSessionCookieHeader(request, signed.token),
      }
    );
  }

  if (path === '/api/auth/sessions/revoke-others' && request.method === 'POST') {
    const auth = await authenticateEdgeRequest(request, env);
    if (auth.csrfError) return jsonRes({ error: auth.csrfError, code: 'CSRF_REJECTED' }, 403, corsHeaders);
    if (!auth.authenticated || !auth.user) {
      return jsonRes({ error: 'Authentication required.' }, 401, corsHeaders);
    }
    if (!isEdgeDbConfigured(env)) {
      return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
    }
    const rev = await revokeOtherEdgeSessions(env, auth.user.id, auth.sessionId || undefined);
    await insertEdgeAuditLog(
      env,
      buildAuditRecord({
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        action: 'AUTH_SESSIONS_REVOKED',
        resourceType: 'AUTH',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `Revoked ${rev.revokedCount} other active sessions on Edge`,
      })
    );
    const sessions = await listEdgeUserActiveSessions(env, auth.user.id, auth.sessionId || undefined);
    return jsonRes({ revokedCount: rev.revokedCount, sessions }, 200, corsHeaders);
  }

  // Public auth mutations: require DB + SESSION_SECRET (fail-closed)
  if (
    request.method === 'POST' &&
    (path === '/api/auth/claim-admin' ||
      path === '/api/auth/register' ||
      path === '/api/auth/login' ||
      path === '/api/auth/change-password')
  ) {
    if (!isEdgeDbConfigured(env) || !env.SESSION_SECRET || env.SESSION_SECRET.trim().length < 16) {
      return jsonRes(
        {
          error:
            'Persistent Postgres HTTP endpoint (NEON_HTTP_SQL_ENDPOINT or SUPABASE_URL) and SESSION_SECRET (>=16 chars) are required for Zero-VPS authentication.',
          code: 'PERSISTENCE_UNAVAILABLE',
        },
        503,
        corsHeaders
      );
    }

    const rl = await consumeEdgeRateLimit(env, `rl:auth:${clientIp}`, 25, 15 * 60_000);
    if (rl.dbError) {
      return jsonRes(
        { error: 'Rate limit persistence unavailable.', code: 'PERSISTENCE_UNAVAILABLE' },
        503,
        corsHeaders
      );
    }
    if (!rl.allowed) {
      return jsonRes(
        { error: 'Too many authentication requests.', code: 'RATE_LIMITED', retryAfterSec: rl.retryAfterSec },
        429,
        { ...corsHeaders, 'Retry-After': String(rl.retryAfterSec) }
      );
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonRes({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    if (path === '/api/auth/claim-admin') {
      const requiredPasscode = env.ADMIN_CLAIM_PASSCODE?.trim() || '';
      if (!requiredPasscode) {
        return jsonRes(
          {
            error: 'ADMIN_CLAIM_PASSCODE secret must be configured before claiming administrator access.',
            code: 'ADMIN_PASSCODE_REQUIRED',
          },
          403,
          corsHeaders
        );
      }

      const providedPasscode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
      if (!providedPasscode || !constantTimeEqualStrings(providedPasscode, requiredPasscode)) {
        await insertEdgeAuditLog(
          env,
          buildAuditRecord({
            actorUserId: null,
            actorEmail: null,
            actorRole: 'ANONYMOUS',
            action: 'AUTH_CLAIM_ADMIN_DENIED',
            resourceType: 'AUTH',
            outcome: 'DENIED',
            ipAddress: clientIp,
            details: 'Invalid or empty administrator setup passcode rejected',
          })
        );
        return jsonRes({ error: 'Invalid administrator setup passcode.' }, 403, corsHeaders);
      }

      const bootstrap = await readEdgeAuthBootstrapSummary(env);
      if (!bootstrap.dbAvailable) {
        return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (!bootstrap.adminClaimAvailable) {
        return jsonRes(
          { error: 'Administrator bootstrap is unavailable or already completed.' },
          409,
          corsHeaders
        );
      }

      const email = sanitizeEmailEdge(body.email);
      const pwCheck = validateStrongPasswordEdge(body.password);
      if (!email || !pwCheck.valid || typeof body.password !== 'string') {
        return jsonRes({ error: !email ? 'Invalid email format.' : pwCheck.error }, 400, corsHeaders);
      }

      const existing = await findEdgeUserByEmail(env, email);
      if (!existing.ok) {
        return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (existing.user) {
        return jsonRes(
          { error: 'Administrator bootstrap cannot be completed for the supplied credentials.' },
          409,
          corsHeaders
        );
      }

      const nowIso = new Date().toISOString();
      const userRecord: StoredUserRecord = {
        id: `usr-${crypto.randomUUID().slice(0, 10)}`,
        email,
        displayName: sanitizeTextEdge(body.displayName || email.split('@')[0], 48) || 'Administrator',
        passwordHash: await hashPasswordEdge(body.password),
        role: 'ADMIN',
        isActive: true,
        createdAt: nowIso,
      };
      const created = await claimEdgeAdminUser(env, userRecord);
      if (!created.ok) {
        return jsonRes(
          {
            error: created.conflict
              ? 'Administrator bootstrap is unavailable or already completed.'
              : created.error || 'Could not provision admin account.',
          },
          created.conflict ? 409 : 503,
          corsHeaders
        );
      }

      const sessionId = `ses-${crypto.randomUUID()}`;
      const pubUser = toPublicAuthUser(userRecord);
      const signed = await signEdgeSessionToken(pubUser, sessionId, env.SESSION_SECRET.trim());
      await createEdgeSession(env, {
        sessionId,
        userId: userRecord.id,
        createdAt: Date.now(),
        expiresAt: signed.expiresAt,
        revoked: false,
        lastActiveAt: Date.now(),
        ipPrefix: maskEdgeIp(clientIp),
        userAgentSummary: summarizeEdgeUserAgent(request.headers.get('User-Agent')),
      });
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: userRecord.id,
          actorEmail: userRecord.email,
          actorRole: 'ADMIN',
          action: 'AUTH_CLAIM_ADMIN',
          resourceType: 'AUTH',
          resourceId: userRecord.id,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: 'First-run administrator provisioned on Edge',
        })
      );
      const nextSummary = await readEdgeAuthBootstrapSummary(env);
      return jsonRes(
        { user: pubUser, token: signed.token, expiresAt: signed.expiresAt, ...nextSummary },
        200,
        { ...corsHeaders, 'Set-Cookie': buildEdgeSessionCookieHeader(request, signed.token) }
      );
    }

    if (path === '/api/auth/register') {
      if (typeof body.role === 'string' && body.role.trim().toUpperCase() === 'ADMIN') {
        return jsonRes({ error: 'Public registration cannot grant ADMIN role.' }, 403, corsHeaders);
      }
      const email = sanitizeEmailEdge(body.email);
      const pwCheck = validateStrongPasswordEdge(body.password);
      if (!email || !pwCheck.valid || typeof body.password !== 'string') {
        return jsonRes({ error: !email ? 'Invalid email format.' : pwCheck.error }, 400, corsHeaders);
      }

      const existing = await findEdgeUserByEmail(env, email);
      if (!existing.ok) {
        return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (existing.user) {
        return jsonRes({ error: 'An account with this email already exists.' }, 409, corsHeaders);
      }

      const userRecord: StoredUserRecord = {
        id: `usr-${crypto.randomUUID().slice(0, 10)}`,
        email,
        displayName: sanitizeTextEdge(body.displayName || email.split('@')[0], 48) || 'Trader',
        passwordHash: await hashPasswordEdge(body.password),
        role: 'TRADER',
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      const created = await createEdgeUser(env, userRecord);
      if (!created.ok) {
        return jsonRes({ error: created.error || 'Registration failed.' }, created.conflict ? 409 : 503, corsHeaders);
      }

      const sessionId = `ses-${crypto.randomUUID()}`;
      const pubUser = toPublicAuthUser(userRecord);
      const signed = await signEdgeSessionToken(pubUser, sessionId, env.SESSION_SECRET.trim());
      await createEdgeSession(env, {
        sessionId,
        userId: userRecord.id,
        createdAt: Date.now(),
        expiresAt: signed.expiresAt,
        revoked: false,
        lastActiveAt: Date.now(),
        ipPrefix: maskEdgeIp(clientIp),
        userAgentSummary: summarizeEdgeUserAgent(request.headers.get('User-Agent')),
      });
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: userRecord.id,
          actorEmail: userRecord.email,
          actorRole: 'TRADER',
          action: 'AUTH_REGISTER',
          resourceType: 'AUTH',
          resourceId: userRecord.id,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: 'Registered least-privilege TRADER account on Edge',
        })
      );
      const nextSummary = await readEdgeAuthBootstrapSummary(env);
      return jsonRes(
        { user: pubUser, token: signed.token, expiresAt: signed.expiresAt, ...nextSummary },
        201,
        { ...corsHeaders, 'Set-Cookie': buildEdgeSessionCookieHeader(request, signed.token) }
      );
    }

    if (path === '/api/auth/login') {
      const rawEmail = typeof body.email === 'string' ? body.email : '';
      const rawPassword = typeof body.password === 'string' ? body.password : '';
      const normalizedEmail = sanitizeEmailEdge(rawEmail);
      const guardKeys = normalizedEmail
        ? [`email:${normalizedEmail}`, `ip_email:${clientIp}:${normalizedEmail}`]
        : [`ip_invalid:${clientIp}`];

      const lockCheck = await checkEdgeLoginLockout(env, guardKeys);
      if (lockCheck.dbError) {
        return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (lockCheck.locked) {
        await insertEdgeAuditLog(
          env,
          buildAuditRecord({
            actorUserId: null,
            actorEmail: normalizedEmail || rawEmail.slice(0, 80) || null,
            actorRole: 'ANONYMOUS',
            action: 'AUTH_LOCKOUT',
            resourceType: 'AUTH',
            outcome: 'DENIED',
            ipAddress: clientIp,
            details: `Account/IP locked for ${lockCheck.retryAfterSec}s after repeated failures`,
          })
        );
        return jsonRes(
          {
            error: `Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau ${lockCheck.retryAfterSec} giây.`,
            code: 'AUTH_LOCKED',
            retryAfterSec: lockCheck.retryAfterSec,
          },
          429,
          { ...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec) }
        );
      }

      if (!normalizedEmail || !rawPassword) {
        await verifyPasswordEdge(rawPassword || 'invalid', DUMMY_EDGE_HASH);
        const failState = await recordEdgeLoginFailure(env, guardKeys);
        if (failState.dbError) {
          return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
        }
        return jsonRes({ error: 'Invalid email or password.' }, 401, corsHeaders);
      }

      const found = await findEdgeUserByEmail(env, normalizedEmail);
      if (!found.ok) {
        return jsonRes({ error: 'Database unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (!found.user) {
        await verifyPasswordEdge(rawPassword, DUMMY_EDGE_HASH);
        const failState = await recordEdgeLoginFailure(env, guardKeys);
        if (failState.dbError) {
          return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
        }
        if (failState.locked) {
          return jsonRes(
            {
              error: `Tài khoản tạm khóa bảo mật trong ${failState.retryAfterSec} giây do nhập sai quá số lần quy định.`,
              code: 'AUTH_LOCKED',
              retryAfterSec: failState.retryAfterSec,
            },
            429,
            { ...corsHeaders, 'Retry-After': String(failState.retryAfterSec) }
          );
        }
        return jsonRes({ error: 'Invalid email or password.' }, 401, corsHeaders);
      }

      if (!found.user.isActive) {
        return jsonRes({ error: 'Account is deactivated.' }, 403, corsHeaders);
      }

      const validPw = await verifyPasswordEdge(rawPassword, found.user.passwordHash);
      if (!validPw) {
        const failState = await recordEdgeLoginFailure(env, guardKeys);
        if (failState.dbError) {
          return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
        }
        await insertEdgeAuditLog(
          env,
          buildAuditRecord({
            actorUserId: found.user.id,
            actorEmail: found.user.email,
            actorRole: found.user.role,
            action: failState.locked ? 'AUTH_LOCKOUT' : 'AUTH_LOGIN',
            resourceType: 'AUTH',
            outcome: 'DENIED',
            ipAddress: clientIp,
            details: failState.locked ? `Locked for ${failState.retryAfterSec}s` : 'Invalid password',
          })
        );
        if (failState.locked) {
          return jsonRes(
            {
              error: `Tài khoản tạm khóa bảo mật trong ${failState.retryAfterSec} giây do nhập sai quá số lần quy định.`,
              code: 'AUTH_LOCKED',
              retryAfterSec: failState.retryAfterSec,
            },
            429,
            { ...corsHeaders, 'Retry-After': String(failState.retryAfterSec) }
          );
        }
        return jsonRes({ error: 'Invalid email or password.' }, 401, corsHeaders);
      }

      await clearEdgeLoginFailures(env, guardKeys);
      const sessionId = `ses-${crypto.randomUUID()}`;
      const pubUser = toPublicAuthUser(found.user);
      const signed = await signEdgeSessionToken(pubUser, sessionId, env.SESSION_SECRET.trim());
      await createEdgeSession(env, {
        sessionId,
        userId: found.user.id,
        createdAt: Date.now(),
        expiresAt: signed.expiresAt,
        revoked: false,
        lastActiveAt: Date.now(),
        ipPrefix: maskEdgeIp(clientIp),
        userAgentSummary: summarizeEdgeUserAgent(request.headers.get('User-Agent')),
      });
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: found.user.id,
          actorEmail: found.user.email,
          actorRole: found.user.role,
          action: 'AUTH_LOGIN',
          resourceType: 'AUTH',
          resourceId: found.user.id,
          outcome: 'ALLOWED',
          ipAddress: clientIp,
        })
      );
      const nextSummary = await readEdgeAuthBootstrapSummary(env);
      return jsonRes(
        { user: pubUser, token: signed.token, expiresAt: signed.expiresAt, ...nextSummary },
        200,
        { ...corsHeaders, 'Set-Cookie': buildEdgeSessionCookieHeader(request, signed.token) }
      );
    }

    if (path === '/api/auth/change-password') {
      const auth = await authenticateEdgeRequest(request, env);
      if (auth.csrfError) return jsonRes({ error: auth.csrfError, code: 'CSRF_REJECTED' }, 403, corsHeaders);
      if (!auth.authenticated || !auth.user) {
        return jsonRes({ error: 'Authentication required.' }, 401, corsHeaders);
      }
      if (typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string') {
        return jsonRes({ error: 'Current password and new password are required.' }, 400, corsHeaders);
      }
      const guardKeys = [`pw:${auth.user.email}`, `ip_pw:${clientIp}:${auth.user.email}`];
      const lockCheck = await checkEdgeLoginLockout(env, guardKeys);
      if (lockCheck.dbError) {
        return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
      }
      if (lockCheck.locked) {
        return jsonRes(
          { error: `Quá nhiều lần xác minh mật khẩu sai. Thử lại sau ${lockCheck.retryAfterSec} giây.`, retryAfterSec: lockCheck.retryAfterSec },
          429,
          { ...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec) }
        );
      }

      const found = await findEdgeUserByEmail(env, auth.user.email);
      if (!found.ok || !found.user || !found.user.isActive) {
        return jsonRes({ error: 'Account not found or inactive.' }, 404, corsHeaders);
      }
      const matchesCurrent = await verifyPasswordEdge(body.currentPassword, found.user.passwordHash);
      if (!matchesCurrent) {
        const failState = await recordEdgeLoginFailure(env, guardKeys);
        if (failState.dbError) {
          return jsonRes({ error: 'Security lockout service unavailable.', code: 'PERSISTENCE_UNAVAILABLE' }, 503, corsHeaders);
        }
        return jsonRes({ error: 'Current password is incorrect.' }, 401, corsHeaders);
      }
      const pwCheck = validateStrongPasswordEdge(body.newPassword);
      if (!pwCheck.valid) {
        return jsonRes({ error: pwCheck.error }, 400, corsHeaders);
      }
      if (body.currentPassword === body.newPassword) {
        return jsonRes({ error: 'New password must differ from the current password.' }, 400, corsHeaders);
      }

      await clearEdgeLoginFailures(env, guardKeys);
      const nextHash = await hashPasswordEdge(body.newPassword);
      const updated = await updateEdgeUserPassword(env, auth.user.id, nextHash);
      if (!updated.ok) {
        return jsonRes({ error: updated.error || 'Password update failed.' }, 503, corsHeaders);
      }

      const rev = await revokeOtherEdgeSessions(env, auth.user.id);
      const newSessionId = `ses-${crypto.randomUUID()}`;
      const signed = await signEdgeSessionToken(auth.user, newSessionId, env.SESSION_SECRET.trim());
      await createEdgeSession(env, {
        sessionId: newSessionId,
        userId: auth.user.id,
        createdAt: Date.now(),
        expiresAt: signed.expiresAt,
        revoked: false,
        lastActiveAt: Date.now(),
        ipPrefix: maskEdgeIp(clientIp),
        userAgentSummary: summarizeEdgeUserAgent(request.headers.get('User-Agent')),
      });
      await insertEdgeAuditLog(
        env,
        buildAuditRecord({
          actorUserId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          action: 'AUTH_PASSWORD_CHANGED',
          resourceType: 'AUTH',
          outcome: 'ALLOWED',
          ipAddress: clientIp,
          details: `Rotated credentials & revoked ${rev.revokedCount} prior sessions on Edge`,
        })
      );
      const sessions = await listEdgeUserActiveSessions(env, auth.user.id, newSessionId);
      return jsonRes(
        {
          user: auth.user,
          token: signed.token,
          expiresAt: signed.expiresAt,
          revokedOthers: rev.revokedCount,
          sessions,
        },
        200,
        { ...corsHeaders, 'Set-Cookie': buildEdgeSessionCookieHeader(request, signed.token) }
      );
    }
  }

  return null;
}

export function buildEdgeExecutionStatusSummary(killSwitch: KillSwitchState) {
  return {
    stages: [
      {
        stage: 'PAPER_SIMULATION',
        status: killSwitch.enabled ? 'HALTED_BY_KILL_SWITCH' : 'ACTIVE',
        description: 'Zero-capital internal matching engine with fee, funding & liquidation protection.',
      },
      {
        stage: 'EXCHANGE_TESTNET_DRY_RUN',
        status: killSwitch.enabled ? 'HALTED_BY_KILL_SWITCH' : 'READY',
        description: 'Pre-trade risk gates, notional sizing, and exchange testnet payload verification without live funds.',
      },
      {
        stage: 'LIVE_EXECUTION_LOCKED',
        status: 'LOCKED',
        description:
          'LIVE EXECUTION NOT IMPLEMENTED — Fail-closed: signed live exchange connector is not implemented. Use Paper Simulation or Testnet Dry-Run.',
      },
    ],
    stateMachineSequence: [
      'CREATED',
      'VALIDATED',
      'AUTHORIZED',
      'SUBMITTED',
      'ACKNOWLEDGED',
      'PARTIALLY_FILLED',
      'FILLED',
      'CANCELED',
      'REJECTED',
      'FAILED',
    ],
    fillConfirmationPolicy: 'STRICT_EXCHANGE_POLL_REQUIRED',
    killSwitchActive: killSwitch.enabled,
    liveTradingEnabled: false,
    liveExecutionEnabled: false,
    liveReadinessState: 'LOCKED',
    liveConnectorImplemented: false,
    liveStatusNotice: 'LIVE EXECUTION NOT IMPLEMENTED',
    supportedExchanges: ['BINANCE', 'BYBIT', 'OKX'],
  };
}
