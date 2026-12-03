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

// Ephemeral fallback key generated per server boot if SESSION_SECRET env var is unset
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedBuf = crypto.scryptSync(plainPassword, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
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

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unknown';
  return String(raw).replace(/[^a-fA-F0-9:.,]/g, '').slice(0, 64) || 'unknown';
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
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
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

  const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  const configuredAppUrl = process.env.APP_URL?.trim();
  const allowedHosts = new Set<string>(['localhost:3000', '127.0.0.1:3000']);
  if (reqHost) allowedHosts.add(reqHost);
  if (configuredAppUrl) {
    try {
      allowedHosts.add(new URL(configuredAppUrl).host);
    } catch {
      // ignore invalid APP_URL
    }
  }

  const isLocalDev = originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';
  const isSameHost = allowedHosts.has(originUrl.host);

  if (isSameHost || isLocalDev) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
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

export function getAdminEnvPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() ?? '';
}
