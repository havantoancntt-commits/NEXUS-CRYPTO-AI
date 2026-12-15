import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type UserRole = 'ADMIN' | 'TRADER';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export interface StoredUserRecord extends AuthUser {
  passwordHash: string;
  isActive: boolean;
}

export interface SessionTokenPayload {
  sid: string;
  uid: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionId?: string;
  authTransport?: 'bearer' | 'cookie';
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: UserRole | 'ANONYMOUS';
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
  ipAddress: string;
  details?: string;
}

export interface KillSwitchState {
  enabled: boolean;
  reason: string;
  updatedBy: string | null;
  updatedAt: string | null;
  maxDailyLossPct: number;
  maxPortfolioDrawdownPct: number;
  maxTotalExposureRatio: number;
}

// Ephemeral fallback key generated per server boot ONLY for non-production development/tests
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface SecurityConfigAudit {
  isProduction: boolean;
  sessionSecretConfigured: boolean;
  sessionSecretStrong: boolean;
  ephemeralFallbackActive: boolean;
  adminCredentialsConfigured: boolean;
  warnings: string[];
  criticalFailure: string | null;
}

export function validateSecurityConfiguration(env: NodeJS.ProcessEnv = process.env): SecurityConfigAudit {
  const isProduction = env.NODE_ENV?.trim().toLowerCase() === 'production';
  const configured = env.SESSION_SECRET?.trim() || '';
  const sessionSecretConfigured = configured.length > 0;
  const sessionSecretStrong = configured.length >= 32;
  const ephemeralFallbackActive = configured.length < 16;
  const adminCredentialsConfigured = Boolean(env.ADMIN_EMAIL?.trim() && env.ADMIN_PASSWORD?.trim());
  const warnings: string[] = [];
  let criticalFailure: string | null = null;

  if (ephemeralFallbackActive) {
    if (isProduction) {
      criticalFailure =
        'SESSION_SECRET must be configured with at least 32 characters in production (NODE_ENV=production). Refusing insecure ephemeral fallback.';
    } else {
      warnings.push(
        'SESSION_SECRET is not set (>=32 chars recommended). Using per-boot ephemeral key for development only.'
      );
    }
  } else if (!sessionSecretStrong) {
    warnings.push('SESSION_SECRET should be at least 32 characters for institutional HMAC entropy.');
  }

  return {
    isProduction,
    sessionSecretConfigured,
    sessionSecretStrong,
    ephemeralFallbackActive,
    adminCredentialsConfigured,
    warnings,
    criticalFailure,
  };
}

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error(
      'CRITICAL SECURITY ERROR: SESSION_SECRET env var (>= 16 chars, recommended >= 32) is required in production.'
    );
  }
  return EPHEMERAL_SESSION_SECRET;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(plainPassword, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
    .toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');

  // Format 1: Edge WebCrypto PBKDF2-SHA256 (`pbkdf2_sha256:<iterations>:<saltHex>:<hashHex>`)
  if (parts.length === 4 && parts[0] === 'pbkdf2_sha256') {
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 500_000) return false;
    if (!saltHex || !expectedHex) return false;
    try {
      const saltBytes = Buffer.from(saltHex, 'hex');
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (saltBytes.length === 0 || expectedBuf.length === 0) return false;
      const derivedBuf = crypto.pbkdf2Sync(plainPassword, saltBytes, iterations, expectedBuf.length, 'sha256');
      if (derivedBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, expectedBuf);
    } catch {
      return false;
    }
  }

  // Format 2: Node scrypt (`<saltHex>:<scryptHex>`)
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedBuf = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

// Per-boot dummy hash used when an email is unknown so login response latency stays uniform
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));

export function verifyPasswordTimingSafeDummy(plainPassword: string): void {
  try {
    verifyPassword(typeof plainPassword === 'string' ? plainPassword : '', DUMMY_PASSWORD_HASH);
  } catch {
    // Ignore
  }
}

export function validateStrongPassword(password: unknown): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password must be a valid string.' };
  }
  if (password.length < 8 || password.length > 128) {
    return { valid: false, error: 'Password must be between 8 and 128 characters.' };
  }
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigitOrSymbol = /[0-9!@#$%^&*()_+\-=\[\]{};':"\\|,.<>/?~`]/.test(password);
  if (!hasLetter || !hasDigitOrSymbol) {
    return {
      valid: false,
      error: 'Password must include both letters and at least one number or symbol.',
    };
  }
  return { valid: true };
}

export function constantTimeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signSessionToken(user: AuthUser, sessionId: string): { token: string; expiresAt: number } {
  const iat = Date.now();
  const exp = iat + TOKEN_TTL_MS;
  const payload: SessionTokenPayload = {
    sid: sessionId,
    uid: user.id,
    role: user.role,
    iat,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${signature}`,
    expiresAt: exp,
  };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.sid !== 'string') return null;
    if (!Number.isFinite(decoded.exp) || Date.now() > decoded.exp) return null;
    if (decoded.role !== 'ADMIN' && decoded.role !== 'TRADER') return null;
    return decoded;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/.exec(header.trim());
  return match ? match[1] : null;
}

export const SESSION_COOKIE_NAME = 'nexus_sid';

export function extractSessionCookieToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) return null;
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
    if (/^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(val)) {
      return val;
    }
    return null;
  }
  return null;
}

function appendSetCookieHeader(res: Response, cookieStr: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

export function setSessionCookie(res: Response, token: string, ttlMs = TOKEN_TTL_MS): void {
  const maxAgeSec = Math.max(60, Math.floor(ttlMs / 1000));
  // Partitioned + SameSite=None + Secure works across both AI Studio preview iframe and standalone PWA/HTTPS
  const cookieStr = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
  appendSetCookieHeader(res, cookieStr);
}

export function clearSessionCookie(res: Response): void {
  const cookieStr = `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`;
  appendSetCookieHeader(res, cookieStr);
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1';
}

function isLocalHostAllowedForRequest(req: Request): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  if (process.env.CORS_ALLOW_LOCALHOST?.trim().toLowerCase() === 'true') return true;
  const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (reqHost.startsWith('localhost:') || reqHost === 'localhost' || reqHost.startsWith('127.0.0.1:') || reqHost === '127.0.0.1') {
    return true;
  }
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl) {
    try {
      if (isLocalHostname(new URL(configuredAppUrl).hostname)) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }
  return false;
}

export function getAllowedRequestHosts(req: Request): Set<string> {
  const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();
  const configuredAppUrl = process.env.APP_URL?.trim();
  const allowedHosts = new Set<string>();
  if (isLocalHostAllowedForRequest(req)) {
    allowedHosts.add('localhost:3000');
    allowedHosts.add('127.0.0.1:3000');
  }
  if (reqHost) allowedHosts.add(reqHost);
  if (configuredAppUrl) {
    try {
      allowedHosts.add(new URL(configuredAppUrl).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extraOrigins = process.env.ALLOWED_ORIGINS?.trim();
  if (extraOrigins) {
    for (const entry of extraOrigins.split(',')) {
      const cleaned = entry.trim().toLowerCase();
      if (!cleaned) continue;
      try {
        allowedHosts.add(new URL(cleaned).host.toLowerCase());
      } catch {
        allowedHosts.add(cleaned);
      }
    }
  }
  return allowedHosts;
}

export function verifyCookieMutationCsrf(req: Request): { ok: boolean; reason?: string } {
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader !== 'string' || customHeader.trim() !== 'XMLHttpRequest') {
    return { ok: false, reason: 'Missing X-Requested-With anti-CSRF header' };
  }
  const allowedHosts = getAllowedRequestHosts(req);
  const allowLocalDev = isLocalHostAllowedForRequest(req);
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    try {
      const originUrl = new URL(origin);
      const isLocal = isLocalHostname(originUrl.hostname);
      if (!allowedHosts.has(originUrl.host.toLowerCase()) && !(isLocal && allowLocalDev)) {
        return { ok: false, reason: 'Origin mismatch against server host' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Malformed Origin header' };
    }
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim()) {
    try {
      const refUrl = new URL(referer);
      const isLocal = isLocalHostname(refUrl.hostname);
      if (!allowedHosts.has(refUrl.host.toLowerCase()) && !(isLocal && allowLocalDev)) {
        return { ok: false, reason: 'Referer host mismatch against server host' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Malformed Referer header' };
    }
  }
  return { ok: true };
}

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unknown';
  return String(raw).replace(/[^a-fA-F0-9:.,]/g, '').slice(0, 64) || 'unknown';
}

export function summarizeUserAgent(uaHeader: unknown): string {
  if (typeof uaHeader !== 'string' || !uaHeader.trim()) return 'API Client';
  const ua = uaHeader.trim();
  if (/Edg\//i.test(ua)) return 'Edge Browser';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) {
    return /Mobile|Android/i.test(ua) ? 'Chrome Mobile / PWA' : 'Chrome Desktop';
  }
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    return /iPhone|iPad|Mobile/i.test(ua) ? 'Safari iOS / PWA' : 'Safari macOS';
  }
  if (/Firefox\//i.test(ua)) return 'Firefox';
  return sanitizeText(ua, 40) || 'Browser';
}

export function maskIpAddress(ip: string): string {
  const cleaned = String(ip || 'unknown').trim();
  if (cleaned.includes('.')) {
    const parts = cleaned.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (cleaned.includes(':')) {
    const segs = cleaned.split(':').filter(Boolean);
    if (segs.length >= 2) return `${segs[0]}:${segs[1]}::*`;
  }
  return cleaned.slice(0, 12) || 'unknown';
}

export function sanitizeSymbol(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,15}$/.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeText(input: unknown, maxLen = 240): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const normalized = input.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 120) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(normalized)) return null;
  return normalized;
}

export function stripPrototypeKeys(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPrototypeKeys(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.startsWith('$')) {
      continue;
    }
    clean[key] = stripPrototypeKeys(val, depth + 1);
  }
  return clean;
}

export function sanitizeRequestBodyMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = stripPrototypeKeys(req.body);
  }
  next();
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  // Deliberately omit X-Frame-Options: DENY so the AI Studio preview iframe remains functional.
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: wss:",
      "worker-src 'self' blob:",
      "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com",
    ].join('; '),
  );
  next();
}

export function corsAllowlistMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }

  let originUrl: URL | null = null;
  try {
    originUrl = new URL(origin);
  } catch {
    res.status(403).json({ error: 'Invalid Origin header' });
    return;
  }

  const allowedHosts = getAllowedRequestHosts(req);
  const allowLocalDev = isLocalHostAllowedForRequest(req);
  const isLocalDev = isLocalHostname(originUrl.hostname);
  const isSameHost = allowedHosts.has(originUrl.host.toLowerCase());

  if (isSameHost || (isLocalDev && allowLocalDev)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  if (req.method === 'OPTIONS' || req.path.startsWith('/api/')) {
    res.status(403).json({ error: 'Cross-origin request blocked by CORS allowlist' });
    return;
  }
  next();
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number; remaining: number } {
    const windowStart = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((ts) => ts > windowStart);

    if (timestamps.length >= this.maxRequests) {
      this.hits.set(key, timestamps);
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);

    if (this.hits.size > 2000) {
      for (const [k, list] of this.hits.entries()) {
        if (list.length === 0 || list[list.length - 1] <= windowStart) {
          this.hits.delete(k);
        }
      }
    }

    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
    };
  }

  middleware(prefix: string) {
    return (req: Request, res: Response, next: NextFunction): void => {
      const authReq = req as AuthenticatedRequest;
      const actor = authReq.user?.id ? `u:${authReq.user.id}` : `ip:${getClientIp(req)}`;
      const result = this.check(`${prefix}:${actor}`);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: `Rate limit exceeded. Retry in ${result.retryAfterSec}s.`,
          retryAfterSec: result.retryAfterSec,
        });
        return;
      }
      next();
    };
  }
}

export class IdempotencyCache {
  private entries = new Map<string, { expiresAt: number; status: number; body: unknown }>();
  private readonly ttlMs: number;

  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  get(scopeKey: string, idempotencyKey: string): { status: number; body: unknown } | null {
    const composite = `${scopeKey}:${idempotencyKey}`;
    const hit = this.entries.get(composite);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.entries.delete(composite);
      return null;
    }
    return { status: hit.status, body: hit.body };
  }

  set(scopeKey: string, idempotencyKey: string, status: number, body: unknown): void {
    const now = Date.now();
    this.entries.set(`${scopeKey}:${idempotencyKey}`, {
      expiresAt: now + this.ttlMs,
      status,
      body,
    });
    if (this.entries.size > 1000) {
      for (const [k, v] of this.entries.entries()) {
        if (now > v.expiresAt) this.entries.delete(k);
      }
    }
  }
}

export class LoginAttemptGuard {
  private entries = new Map<
    string,
    { failures: number; firstFailureAt: number; lockedUntil: number }
  >();
  private readonly windowMs: number;

  constructor(windowMs = 15 * 60_000) {
    this.windowMs = windowMs;
  }

  checkLockout(keys: string[], now = Date.now()): { locked: boolean; retryAfterSec: number } {
    let maxLockedUntil = 0;
    for (const key of keys) {
      const rec = this.entries.get(key);
      if (!rec) continue;
      if (rec.lockedUntil > now) {
        maxLockedUntil = Math.max(maxLockedUntil, rec.lockedUntil);
      } else if (now - rec.firstFailureAt > this.windowMs && rec.lockedUntil <= now) {
        this.entries.delete(key);
      }
    }
    if (maxLockedUntil > now) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((maxLockedUntil - now) / 1000)),
      };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordFailure(keys: string[], now = Date.now()): { locked: boolean; retryAfterSec: number; failures: number } {
    let worstFailures = 0;
    let worstLockedUntil = 0;
    for (const key of keys) {
      const prev = this.entries.get(key);
      const isFreshWindow = !prev || (now - prev.firstFailureAt > this.windowMs && prev.lockedUntil <= now);
      const failures = isFreshWindow ? 1 : prev.failures + 1;
      const firstFailureAt = isFreshWindow ? now : prev.firstFailureAt;

      let lockDurationMs = 0;
      if (failures >= 15) lockDurationMs = 60 * 60_000;
      else if (failures >= 10) lockDurationMs = 30 * 60_000;
      else if (failures >= 5) lockDurationMs = 5 * 60_000;

      const lockedUntil = lockDurationMs > 0 ? Math.max(prev?.lockedUntil ?? 0, now + lockDurationMs) : 0;
      this.entries.set(key, { failures, firstFailureAt, lockedUntil });
      worstFailures = Math.max(worstFailures, failures);
      worstLockedUntil = Math.max(worstLockedUntil, lockedUntil);
    }

    if (this.entries.size > 5000) {
      for (const [k, v] of this.entries.entries()) {
        if (now - v.firstFailureAt > this.windowMs && v.lockedUntil <= now) {
          this.entries.delete(k);
        }
      }
    }

    return {
      locked: worstLockedUntil > now,
      retryAfterSec: worstLockedUntil > now ? Math.max(1, Math.ceil((worstLockedUntil - now) / 1000)) : 0,
      failures: worstFailures,
    };
  }

  clear(keys: string[]): void {
    for (const key of keys) {
      this.entries.delete(key);
    }
  }
}

export function getAdminEnvPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() ?? '';
}

export function getAdminEnvCredentials(): { email: string | null; password: string | null } {
  const email = sanitizeEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD?.trim() || null;
  return { email, password };
}
