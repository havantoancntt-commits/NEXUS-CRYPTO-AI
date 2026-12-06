import 'dotenv/config';
import crypto from 'node:crypto';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { runBacktest } from './src/engine/backtest';
import { applyLiveTickToCandles } from './src/engine/candlestick';
import { computeCvdAndLiquidationMap } from './src/engine/cvdLiquidation';
import { computePaperAccountSummary } from './src/engine/paperTrading';
import { analyzePortfolioRisk } from './src/engine/portfolio';
import { analyzeLiquidityAndSMC } from './src/engine/quant';
import { computeCalibrationMetrics } from './src/engine/signalAnalytics';
import { selectNewSignalsToPublish } from './src/engine/signalRadar';
import { AnalysisMode, BacktestConfig, PortfolioPosition, Timeframe } from './src/engine/types';
import { runCalibratedDecisionGateForSymbol, runMultiAgentAnalysis } from './server/agentsOrchestrator';
import { computeTopCoinsCorrelationMatrix } from './server/correlationService';
import {
  evaluateExecutionPreview,
  ExecutionStage,
  getExecutionReadinessStatus,
} from './server/exchangeExecutionService';
import { formatGeminiErrorVi } from './server/geminiHelper';
import {
  getAllLiveTicks,
  getStreamHealth,
  startLiveMarketStream,
  subscribeMarketTicks,
} from './server/liveStream';
import { fetchMacroContext } from './server/macroService';
import {
  buildCoinDeepDive,
  buildCvdLiquidationForSymbol,
  buildEarlyAlphaOverview,
  buildScannerAndOverview,
  fetchAllTickers,
  fetchCryptoNews,
  fetchKlines,
  fetchOrderBookAndDerivatives,
  fetchPerpKlines,
  fetchTop50HeatmapCoins,
  getAllSourcesHealth,
  searchMarketCoinDirectory,
  warmMarketCaches,
} from './server/marketService';
import { evaluateSymbolMicrostructure } from './server/microstructureService';
import { generateAiNewsDigest } from './server/newsDigestService';
import { fetchLiveOnChainFlow } from './server/onChainFlowService';
import { buildPortfolioRiskAndHedgeReport } from './server/portfolioHedgeService';
import { generateShortTermPriceForecast } from './server/priceForecastService';
import { generateLongTermRegressionForecast } from './server/longTermForecastService';
import {
  AuthenticatedRequest,
  IdempotencyCache,
  LoginAttemptGuard,
  SlidingWindowRateLimiter,
  UserRole,
  clearSessionCookie,
  corsAllowlistMiddleware,
  extractBearerToken,
  extractSessionCookieToken,
  getClientIp,
  sanitizeEmail,
  sanitizeRequestBodyMiddleware,
  sanitizeSymbol,
  sanitizeText,
  securityHeadersMiddleware,
  setSessionCookie,
  verifyCookieMutationCsrf,
} from './server/securityCore';
import { generateAiMarketSentiment } from './server/sentimentService';
import { buildLiveSignalRadar } from './server/signalRadarService';
import {
  acknowledgeAlerts,
  addPortfolioPosition,
  appendAuditLog,
  cancelSignalById,
  changeAccountPassword,
  claimAdminAccount,
  clearReadAlerts,
  closeOrCancelPaperOrderRecord,
  createPriceAlertRuleRecord,
  deleteAlertById,
  deletePriceAlertRuleRecord,
  evaluatePriceAlertRulesWithLivePrices,
  getAlerts,
  getAuditLogsForUser,
  getAuthBootstrapStatus,
  getBacktestResultHistory,
  getDebateSessions,
  getKillSwitchState,
  getPaperAccountState,
  getPortfolioState,
  getPriceAlertRules,
  getSignals,
  getStorageAdapterStatus,
  initStorageAdapter,
  listUserActiveSessions,
  listUsersForAdmin,
  loginAccount,
  modifyPaperOrderProtection,
  placePaperOrderRecord,
  pushAlertWithCooldown,
  registerTraderAccount,
  removePortfolioPosition,
  resetPaperAccountRecord,
  resolveAuthenticatedSession,
  revokeOtherUserSessions,
  revokeSession,
  saveBacktestResultSummary,
  saveBatchSignals,
  saveSignalRecord,
  setKillSwitchState,
  setUserActiveStatusForAdmin,
  updateAccountEquity,
  updatePaperOrdersWithLivePrices,
  updatePriceAlertRuleRecord,
  updateSignalsWithLivePrices,
  verifyStorageAdapterHealth,
} from './server/storage';
import {
  computeTopCoinsVolatility24h,
  generateVolatilityForecast24h,
} from './server/volatilityService';

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

function normalizeTimeframe(raw: unknown, fallback: Timeframe = '1h'): Timeframe {
  const tf = String(raw || fallback) as Timeframe;
  return ALLOWED_TIMEFRAMES.includes(tf) ? tf : fallback;
}

function getValidatedSymbolParam(raw: unknown): string | null {
  const cleaned = sanitizeSymbol(raw);
  if (!cleaned) return null;
  return cleaned;
}

async function startServer() {
  await initStorageAdapter();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(corsAllowlistMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use(sanitizeRequestBodyMiddleware);
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const serverReadCoalescer = new Map<string, Promise<unknown>>();
  async function coalescePublicRead<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = serverReadCoalescer.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = fn().finally(() => {
      if (serverReadCoalescer.get(key) === promise) {
        serverReadCoalescer.delete(key);
      }
    });
    serverReadCoalescer.set(key, promise);
    return promise;
  }

  function sendJsonWithETag(
    req: Request,
    res: Response,
    payload: unknown,
    cacheControl = 'no-cache, must-revalidate',
    varyAuth = false
  ): void {
    const serialized = JSON.stringify(payload);
    // Strip volatile per-second wall-clock fields ONLY for ETag comparison so unchanged snapshots return 304
    const stableForHash = serialized
      .replace(/"freshnessSec":\d+/g, '"freshnessSec":0')
      .replace(/"timestamp":\d+/g, '"timestamp":0');
    const hash = crypto.createHash('sha1').update(stableForHash).digest('hex').slice(0, 20);
    const etag = `W/"${hash}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', cacheControl);
    if (varyAuth) {
      res.append('Vary', 'Authorization, Cookie');
    }
    const ifNoneMatch = req.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string') {
      const tags = ifNoneMatch.split(',').map((t) => t.trim());
      if (tags.includes(etag) || tags.includes(`"${hash}"`) || tags.includes('*')) {
        res.status(304).end();
        return;
      }
    }
    res.type('application/json; charset=utf-8').send(serialized);
  }

  const authLimiter = new SlidingWindowRateLimiter(12, 60_000);
  const passwordLimiter = new SlidingWindowRateLimiter(5, 60_000);
  const aiLimiter = new SlidingWindowRateLimiter(12, 60_000);
  const mutationLimiter = new SlidingWindowRateLimiter(60, 60_000);
  const loginGuard = new LoginAttemptGuard(15 * 60_000);
  const idempotencyCache = new IdempotencyCache(5 * 60_000);

  // Attach authenticated user from Bearer token (preferred) or signed HttpOnly session cookie
  app.use((req: Request, res: Response, next: NextFunction) => {
    const authReq = req as AuthenticatedRequest;
    const bearer = extractBearerToken(req);
    const cookieToken = bearer ? null : extractSessionCookieToken(req);
    const candidateToken = bearer || cookieToken;
    if (candidateToken) {
      const resolved = resolveAuthenticatedSession(candidateToken);
      if (resolved) {
        authReq.user = resolved.user;
        authReq.sessionId = resolved.sessionId;
        authReq.authTransport = bearer ? 'bearer' : 'cookie';
      } else if (cookieToken && req.path.startsWith('/api/')) {
        clearSessionCookie(res);
      }
    }

    // Strict anti-CSRF validation for cookie-authenticated state-changing requests
    if (
      authReq.authTransport === 'cookie' &&
      req.path.startsWith('/api/') &&
      (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')
    ) {
      const csrf = verifyCookieMutationCsrf(req);
      if (!csrf.ok) {
        appendAuditLog({
          actorUserId: authReq.user?.id ?? null,
          actorEmail: authReq.user?.email ?? null,
          actorRole: authReq.user?.role ?? 'ANONYMOUS',
          action: req.path,
          resourceType: 'CSRF_GUARD',
          outcome: 'DENIED',
          ipAddress: getClientIp(req),
          details: csrf.reason,
        });
        res.status(403).json({ error: csrf.reason || 'CSRF validation failed.' });
        return;
      }
    }
    next();
  });

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      res.status(401).json({
        error: 'Authentication required. Please sign in or claim your first-run admin account.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    next();
  }

  function requireRole(role: UserRole) {
    return (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.user) {
        res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
        return;
      }
      if (authReq.user.role !== role) {
        appendAuditLog({
          actorUserId: authReq.user.id,
          actorEmail: authReq.user.email,
          actorRole: authReq.user.role,
          action: req.path,
          resourceType: 'RBAC',
          outcome: 'DENIED',
          ipAddress: getClientIp(req),
          details: `Required role ${role}`,
        });
        res.status(403).json({ error: `Forbidden: ${role} role required.` });
        return;
      }
      next();
    };
  }

  function requireKillSwitchOff(req: Request, res: Response, next: NextFunction) {
    const ks = getKillSwitchState();
    if (ks.enabled) {
      const authReq = req as AuthenticatedRequest;
      appendAuditLog({
        actorUserId: authReq.user?.id ?? null,
        actorEmail: authReq.user?.email ?? null,
        actorRole: authReq.user?.role ?? 'ANONYMOUS',
        action: req.path,
        resourceType: 'KILL_SWITCH',
        outcome: 'DENIED',
        ipAddress: getClientIp(req),
        details: ks.reason || 'Global kill switch active',
      });
      res.status(423).json({
        error: `Global Emergency Kill Switch is active: ${ks.reason || 'Trading & risk mutations halted.'}`,
        code: 'KILL_SWITCH_ACTIVE',
        killSwitch: ks,
      });
      return;
    }
    next();
  }

  function computeSignalStats(signals: ReturnType<typeof getDebateSessions>[number]['finalSignal'][]) {
    const directional = signals.filter((s) => s.direction === 'LONG' || s.direction === 'SHORT');
    const closedWins = directional.filter((s) => s.status.startsWith('TP'));
    const closedLosses = directional.filter((s) => s.status === 'SL đạt');
    const closedTotal = closedWins.length + closedLosses.length;

    const longSignals = directional.filter((s) => s.direction === 'LONG');
    const shortSignals = directional.filter((s) => s.direction === 'SHORT');
    const longWins = longSignals.filter((s) => s.status.startsWith('TP')).length;
    const longClosed = longSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;
    const shortWins = shortSignals.filter((s) => s.status.startsWith('TP')).length;
    const shortClosed = shortSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;

    const calibrationMetrics = computeCalibrationMetrics(signals);

    return {
      totalSignals: signals.length,
      directionalSignals: directional.length,
      closedSampleSize: closedTotal,
      overallWinRatePct: closedTotal > 0 ? Number(((closedWins.length / closedTotal) * 100).toFixed(1)) : null,
      longWinRatePct: longClosed > 0 ? Number(((longWins / longClosed) * 100).toFixed(1)) : null,
      shortWinRatePct: shortClosed > 0 ? Number(((shortWins / shortClosed) * 100).toFixed(1)) : null,
      avgConfidence:
        signals.length > 0
          ? Math.round(signals.reduce((a, b) => a + b.confidenceScore, 0) / signals.length)
          : 0,
      sampleWarning:
        closedTotal < 30
          ? `Cỡ mẫu đã đóng hiện là ${closedTotal} lệnh (< 30 lệnh) — chưa đủ ý nghĩa thống kê để kết luận hiệu suất.`
          : null,
      calibrationMetrics,
    };
  }

  // ==================== AUTHENTICATION & SECURITY CORE ROUTES ====================

  app.get('/api/auth/status', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({
      authenticated: Boolean(authReq.user),
      user: authReq.user ?? null,
      authTransport: authReq.authTransport ?? null,
      activeSessionsCount: authReq.user
        ? listUserActiveSessions(authReq.user.id, authReq.sessionId).length
        : 0,
      ...getAuthBootstrapStatus(),
      killSwitch: getKillSwitchState(),
      execution: getExecutionReadinessStatus(getKillSwitchState()),
    });
  });

  app.post('/api/auth/claim-admin', authLimiter.middleware('auth'), (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.email !== 'string' || typeof body.password !== 'string') {
      res.status(400).json({ error: 'Email and password are required strings.' });
      return;
    }
    const result = claimAdminAccount({
      email: body.email,
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      password: body.password,
      passcode: typeof body.passcode === 'string' ? body.passcode : undefined,
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
    if (result.error || !result.user || !result.token) {
      appendAuditLog({
        actorUserId: null,
        actorEmail: body.email.slice(0, 80),
        actorRole: 'ANONYMOUS',
        action: 'AUTH_CLAIM_ADMIN',
        resourceType: 'AUTH',
        outcome: 'DENIED',
        ipAddress: getClientIp(req),
        details: result.error,
      });
      res.status(result.statusCode || 400).json({ error: result.error || 'Admin claim failed' });
      return;
    }
    appendAuditLog({
      actorUserId: result.user.id,
      actorEmail: result.user.email,
      actorRole: result.user.role,
      action: 'AUTH_CLAIM_ADMIN',
      resourceType: 'AUTH',
      resourceId: result.user.id,
      outcome: 'ALLOWED',
      ipAddress: getClientIp(req),
      details: 'First-run administrator account provisioned',
    });
    setSessionCookie(res, result.token);
    res.json({
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
      ...getAuthBootstrapStatus(),
    });
  });

  app.post('/api/auth/register', authLimiter.middleware('auth'), (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.email !== 'string' || typeof body.password !== 'string') {
      res.status(400).json({ error: 'Email and password are required strings.' });
      return;
    }
    const result = registerTraderAccount({
      email: body.email,
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      password: body.password,
      requestedRole: typeof body.role === 'string' ? body.role : undefined,
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
    if (result.error || !result.user || !result.token) {
      res.status(result.statusCode || 400).json({ error: result.error || 'Registration failed' });
      return;
    }
    appendAuditLog({
      actorUserId: result.user.id,
      actorEmail: result.user.email,
      actorRole: result.user.role,
      action: 'AUTH_REGISTER',
      resourceType: 'AUTH',
      resourceId: result.user.id,
      outcome: 'ALLOWED',
      ipAddress: getClientIp(req),
      details: 'Registered least-privilege TRADER account',
    });
    setSessionCookie(res, result.token);
    res.status(201).json({
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
      ...getAuthBootstrapStatus(),
    });
  });

  app.post('/api/auth/login', authLimiter.middleware('auth'), (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawEmail = typeof body.email === 'string' ? body.email : '';
    const rawPassword = typeof body.password === 'string' ? body.password : '';
    const normalizedEmail = sanitizeEmail(rawEmail);
    const clientIp = getClientIp(req);
    const guardKeys = normalizedEmail
      ? [`email:${normalizedEmail}`, `ip_email:${clientIp}:${normalizedEmail}`]
      : [`ip_invalid:${clientIp}`];

    const lockCheck = loginGuard.checkLockout(guardKeys);
    if (lockCheck.locked) {
      res.setHeader('Retry-After', String(lockCheck.retryAfterSec));
      appendAuditLog({
        actorUserId: null,
        actorEmail: normalizedEmail || rawEmail.slice(0, 80) || null,
        actorRole: 'ANONYMOUS',
        action: 'AUTH_LOCKOUT',
        resourceType: 'AUTH',
        outcome: 'DENIED',
        ipAddress: clientIp,
        details: `Account/IP locked for ${lockCheck.retryAfterSec}s after repeated failures`,
      });
      res.status(429).json({
        error: `Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau ${lockCheck.retryAfterSec} giây.`,
        code: 'AUTH_LOCKED',
        retryAfterSec: lockCheck.retryAfterSec,
      });
      return;
    }

    const result = loginAccount({
      email: rawEmail,
      password: rawPassword,
      ipAddress: clientIp,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
    if (result.error || !result.user || !result.token) {
      const failState = loginGuard.recordFailure(guardKeys);
      appendAuditLog({
        actorUserId: null,
        actorEmail: normalizedEmail || rawEmail.slice(0, 80) || null,
        actorRole: 'ANONYMOUS',
        action: failState.locked ? 'AUTH_LOCKOUT' : 'AUTH_LOGIN',
        resourceType: 'AUTH',
        outcome: 'DENIED',
        ipAddress: clientIp,
        details: failState.locked
          ? `Locked for ${failState.retryAfterSec}s (${failState.failures} failures)`
          : result.error,
      });
      if (failState.locked) {
        res.setHeader('Retry-After', String(failState.retryAfterSec));
        res.status(429).json({
          error: `Tài khoản tạm khóa bảo mật trong ${failState.retryAfterSec} giây do nhập sai quá số lần quy định.`,
          code: 'AUTH_LOCKED',
          retryAfterSec: failState.retryAfterSec,
        });
        return;
      }
      res.status(result.statusCode || 401).json({ error: result.error || 'Invalid email or password.' });
      return;
    }

    loginGuard.clear(guardKeys);
    appendAuditLog({
      actorUserId: result.user.id,
      actorEmail: result.user.email,
      actorRole: result.user.role,
      action: 'AUTH_LOGIN',
      resourceType: 'AUTH',
      resourceId: result.user.id,
      outcome: 'ALLOWED',
      ipAddress: clientIp,
    });
    setSessionCookie(res, result.token);
    res.json({
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
      ...getAuthBootstrapStatus(),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.sessionId) {
      revokeSession(authReq.sessionId);
    }
    clearSessionCookie(res);
    if (authReq.user) {
      appendAuditLog({
        actorUserId: authReq.user.id,
        actorEmail: authReq.user.email,
        actorRole: authReq.user.role,
        action: 'AUTH_LOGOUT',
        resourceType: 'AUTH',
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
      });
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({
      user: authReq.user,
      authTransport: authReq.authTransport ?? 'bearer',
      sessions: listUserActiveSessions(authReq.user!.id, authReq.sessionId),
      storage: getStorageAdapterStatus(),
      killSwitch: getKillSwitchState(),
      execution: getExecutionReadinessStatus(getKillSwitchState()),
    });
  });

  app.get('/api/auth/sessions', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({
      sessions: listUserActiveSessions(authReq.user!.id, authReq.sessionId),
    });
  });

  app.post(
    '/api/auth/sessions/revoke-others',
    requireAuth,
    mutationLimiter.middleware('sessions'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const revokedCount = revokeOtherUserSessions(authReq.user!.id, authReq.sessionId);
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'AUTH_SESSIONS_REVOKED',
        resourceType: 'AUTH',
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
        details: `Revoked ${revokedCount} other active sessions`,
      });
      res.json({
        revokedCount,
        sessions: listUserActiveSessions(authReq.user!.id, authReq.sessionId),
      });
    }
  );

  app.post(
    '/api/auth/change-password',
    requireAuth,
    passwordLimiter.middleware('password'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string') {
        res.status(400).json({ error: 'Current password and new password are required.' });
        return;
      }
      const clientIp = getClientIp(req);
      const guardKeys = [`pw:${authReq.user!.email}`, `ip_pw:${clientIp}:${authReq.user!.email}`];
      const lockCheck = loginGuard.checkLockout(guardKeys);
      if (lockCheck.locked) {
        res.setHeader('Retry-After', String(lockCheck.retryAfterSec));
        res.status(429).json({
          error: `Quá nhiều lần xác minh mật khẩu sai. Thử lại sau ${lockCheck.retryAfterSec} giây.`,
          retryAfterSec: lockCheck.retryAfterSec,
        });
        return;
      }

      const result = changeAccountPassword({
        userId: authReq.user!.id,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
        ipAddress: clientIp,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      });

      if (result.error || !result.user || !result.token) {
        if (result.statusCode === 401) {
          loginGuard.recordFailure(guardKeys);
        }
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'AUTH_PASSWORD_CHANGED',
          resourceType: 'AUTH',
          outcome: 'DENIED',
          ipAddress: clientIp,
          details: result.error,
        });
        res.status(result.statusCode || 400).json({ error: result.error || 'Password update failed' });
        return;
      }

      loginGuard.clear(guardKeys);
      appendAuditLog({
        actorUserId: result.user.id,
        actorEmail: result.user.email,
        actorRole: result.user.role,
        action: 'AUTH_PASSWORD_CHANGED',
        resourceType: 'AUTH',
        outcome: 'ALLOWED',
        ipAddress: clientIp,
        details: `Rotated credentials & revoked ${result.revokedOthers ?? 0} prior sessions`,
      });
      setSessionCookie(res, result.token);
      res.json({
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
        revokedOthers: result.revokedOthers ?? 0,
        sessions: listUserActiveSessions(result.user.id),
      });
    }
  );

  app.get('/api/storage/status', async (_req, res) => {
    const status = await verifyStorageAdapterHealth();
    res.json(status);
  });

  app.get('/api/risk/kill-switch', (_req, res) => {
    res.json({ killSwitch: getKillSwitchState() });
  });

  app.post(
    '/api/risk/kill-switch',
    requireAuth,
    requireRole('ADMIN'),
    mutationLimiter.middleware('killswitch'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const body = req.body as Record<string, unknown>;
      const updated = setKillSwitchState(
        {
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          maxDailyLossPct:
            body.maxDailyLossPct !== undefined ? Number(body.maxDailyLossPct) : undefined,
          maxPortfolioDrawdownPct:
            body.maxPortfolioDrawdownPct !== undefined
              ? Number(body.maxPortfolioDrawdownPct)
              : undefined,
          maxTotalExposureRatio:
            body.maxTotalExposureRatio !== undefined
              ? Number(body.maxTotalExposureRatio)
              : undefined,
        },
        authReq.user!
      );
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: updated.enabled ? 'KILL_SWITCH_ENGAGED' : 'KILL_SWITCH_RELEASED',
        resourceType: 'RISK_CONTROL',
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
        details: updated.reason || 'Risk threshold configuration updated',
      });
      res.json({ killSwitch: updated, execution: getExecutionReadinessStatus(updated) });
    }
  );

  app.get('/api/security/audit-logs', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const limit = Number(req.query.limit || 50);
    res.json({
      logs: getAuditLogsForUser(authReq.user!, limit),
      scope: authReq.user!.role === 'ADMIN' ? 'ALL_USERS' : 'SELF_ONLY',
    });
  });

  app.get('/api/security/users', requireAuth, requireRole('ADMIN'), (_req, res) => {
    res.json({ users: listUsersForAdmin() });
  });

  app.post(
    '/api/security/users/:id/status',
    requireAuth,
    requireRole('ADMIN'),
    mutationLimiter.middleware('admin_users'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const targetUserId = sanitizeText(req.params.id, 80);
      const isActive = Boolean((req.body as Record<string, unknown>)?.isActive);
      const result = setUserActiveStatusForAdmin(targetUserId, isActive, authReq.user!.id);
      if (result.error || !result.user) {
        res.status(result.statusCode || 400).json({ error: result.error || 'User update failed' });
        return;
      }
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'ADMIN_USER_STATUS_UPDATE',
        resourceType: 'USER',
        resourceId: targetUserId,
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
        details: `Set ${result.user.email} isActive=${String(isActive)}`,
      });
      res.json({ user: result.user, users: listUsersForAdmin() });
    }
  );

  app.get('/api/execution/status', (_req, res) => {
    const ks = getKillSwitchState();
    res.json(getExecutionReadinessStatus(ks));
  });

  app.post(
    '/api/execution/preview',
    requireAuth,
    mutationLimiter.middleware('exec'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const userId = authReq.user!.id;
        const idempKey = req.headers['idempotency-key'];
        if (typeof idempKey === 'string' && idempKey.trim()) {
          const cached = idempotencyCache.get(`${userId}:exec`, idempKey.trim());
          if (cached) {
            res.status(cached.status).json(cached.body);
            return;
          }
        }

        const body = req.body as Record<string, unknown>;
        const symbol = getValidatedSymbolParam(body.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid symbol format.' });
          return;
        }
        const exchange =
          body.exchange === 'BYBIT' || body.exchange === 'OKX' ? body.exchange : 'BINANCE';
        const side = body.side === 'SHORT' ? 'SHORT' : 'LONG';
        const orderType = body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
        const requestedStage: ExecutionStage =
          body.requestedStage === 'EXCHANGE_TESTNET_DRY_RUN' ||
          body.requestedStage === 'LIVE_EXECUTION_LOCKED'
            ? body.requestedStage
            : 'PAPER_SIMULATION';

        const entryPrice = Number(body.entryPrice);
        const stopLoss = Number(body.stopLoss);
        const takeProfit = Number(body.takeProfit);
        const marginUsd = Number(body.marginUsd);
        const leverage = Math.min(50, Math.max(1, Math.round(Number(body.leverage) || 1)));

        if (
          !Number.isFinite(entryPrice) ||
          entryPrice <= 0 ||
          !Number.isFinite(stopLoss) ||
          stopLoss <= 0 ||
          !Number.isFinite(takeProfit) ||
          takeProfit <= 0 ||
          !Number.isFinite(marginUsd) ||
          marginUsd <= 0
        ) {
          res.status(400).json({ error: 'Invalid numeric parameters for execution preview.' });
          return;
        }

        const paper = getPaperAccountState(userId);
        const summary = computePaperAccountSummary(paper);
        const openExposure = paper.orders
          .filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL_TP1')
          .reduce((acc, o) => acc + o.remainingQuantity * (o.markPrice || o.entryPrice), 0);
        const equity = Math.max(100, summary.totalEquityUsd || paper.initialBalanceUsd || 10000);
        const dailyLossPct = summary.realizedPnlUsd < 0 ? (Math.abs(summary.realizedPnlUsd) / equity) * 100 : 0;

        const result = evaluateExecutionPreview(
          {
            userId,
            exchange,
            symbol,
            side,
            orderType,
            entryPrice,
            stopLoss,
            takeProfit,
            marginUsd,
            leverage,
            accountEquityUsd: equity,
            currentOpenExposureUsd: openExposure,
            dailyRealizedLossPct: dailyLossPct,
            requestedStage,
          },
          getKillSwitchState()
        );

        appendAuditLog({
          actorUserId: userId,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: `EXECUTION_PREVIEW_${requestedStage}`,
          resourceType: 'EXECUTION',
          resourceId: result.payloadDigest,
          outcome: result.approved ? 'ALLOWED' : 'DENIED',
          ipAddress: getClientIp(req),
          details: `${exchange} ${symbol} ${side} ${leverage}x (${result.approved ? 'APPROVED' : result.rejectionReason})`,
        });

        if (typeof idempKey === 'string' && idempKey.trim()) {
          idempotencyCache.set(`${userId}:exec`, idempKey.trim(), 200, result);
        }
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Execution preview verification failed.',
        });
      }
    }
  );

  // ==================== PUBLIC MARKET INTELLIGENCE & BOOTSTRAP ====================

  app.get('/api/health', async (req, res) => {
    const storage = await verifyStorageAdapterHealth();
    sendJsonWithETag(req, res, {
      status: 'ok',
      timestamp: Date.now(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      sourcesHealth: getAllSourcesHealth(),
      storage,
      killSwitch: getKillSwitchState(),
    });
  });

  app.get('/api/bootstrap', async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;
      const [overview, news, macro] = await coalescePublicRead('bootstrap:market', () =>
        Promise.all([
          buildScannerAndOverview(),
          fetchCryptoNews(),
          fetchMacroContext().catch(() => null),
        ])
      );
      const priceMap: Record<string, number> = {};
      for (const row of overview.scannerRows) {
        priceMap[row.ticker.symbol] = row.ticker.price;
      }
      if (overview.btcTicker) priceMap.BTCUSDT = overview.btcTicker.price;
      if (overview.ethTicker) priceMap.ETHUSDT = overview.ethTicker.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }

      const { signals } = updateSignalsWithLivePrices(priceMap);
      updatePaperOrdersWithLivePrices(priceMap);
      evaluatePriceAlertRulesWithLivePrices(priceMap);
      const stats = computeSignalStats(signals);

      // Strictly isolate private workspace data: only return user's portfolio/paper/rules when authenticated
      const portfolioState = userId
        ? getPortfolioState(userId)
        : { positions: [] as PortfolioPosition[], accountEquityUsd: 10000 };
      const paperAccount = userId
        ? getPaperAccountState(userId)
        : { balanceUsd: 10000, initialBalanceUsd: 10000, orders: [] };
      const priceAlertRules = userId ? getPriceAlertRules(userId) : [];
      const alerts = getAlerts(userId);
      const riskSummary = analyzePortfolioRisk(
        portfolioState.positions,
        priceMap,
        portfolioState.accountEquityUsd
      );

      sendJsonWithETag(
        req,
        res,
        {
          overview,
          signals,
          stats,
          debates: getDebateSessions(),
          news,
          macro,
          portfolio: {
            positions: portfolioState.positions,
            accountEquityUsd: portfolioState.accountEquityUsd,
            priceMap,
            riskSummary,
          },
          paperTrading: {
            account: paperAccount,
            summary: computePaperAccountSummary(paperAccount),
          },
          priceAlertRules,
          alerts,
          sourcesHealth: getAllSourcesHealth(),
          authStatus: {
            authenticated: Boolean(authReq.user),
            user: authReq.user ?? null,
            authTransport: authReq.authTransport ?? null,
            activeSessionsCount: authReq.user
              ? listUserActiveSessions(authReq.user.id, authReq.sessionId).length
              : 0,
            ...getAuthBootstrapStatus(),
            killSwitch: getKillSwitchState(),
          },
        },
        'private, no-cache, must-revalidate',
        true
      );
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu tổng hợp' });
    }
  });

  app.get('/api/stream/market', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Push instant initial snapshot so mobile/desktop PWA clients render live state without delay
    const initialTicks: Record<
      string,
      {
        price: number;
        priceChange24hPct: number;
        volumeQuote: number;
        crossExchangeSpreadBps?: number;
        consensusSources?: number;
        leadVenue?: 'Binance' | 'Bybit' | 'OKX' | null;
        velocity1mPct?: number | null;
        venuePrices?: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>>;
      }
    > = {};
    const sortedTicks = Array.from(getAllLiveTicks().values())
      .filter((t) => Number.isFinite(t.price) && t.price > 0)
      .sort((a, b) => (b.volumeQuote || 0) - (a.volumeQuote || 0))
      .slice(0, 60);
    for (const t of sortedTicks) {
      initialTicks[t.symbol] = {
        price: t.price,
        priceChange24hPct: t.priceChange24hPct,
        volumeQuote: t.volumeQuote,
        crossExchangeSpreadBps: t.crossExchangeSpreadBps,
        consensusSources: t.consensusSources,
        leadVenue: t.leadVenue,
        velocity1mPct: t.velocity1mPct,
        venuePrices: t.venuePrices,
      };
    }
    const currentSignals = getSignals();
    if (!res.writableEnded) {
      res.write(
        `data: ${JSON.stringify({
          ts: Date.now(),
          initial: true,
          streamHealth: getStreamHealth(),
          ticks: initialTicks,
          signals: currentSignals,
          stats: computeSignalStats(currentSignals),
          privateStateDirty: false,
        })}\n\n`
      );
    }

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 20_000);

    const unsubscribe = subscribeMarketTicks((ticks, streamHealth) => {
      if (res.writableEnded) return;
      const priceMap: Record<string, number> = {};
      for (const [sym, t] of Object.entries(ticks)) {
        priceMap[sym] = t.price;
      }
      const sigEval = updateSignalsWithLivePrices(priceMap);
      const paperEval = updatePaperOrdersWithLivePrices(priceMap);
      const priceAlertEval = evaluatePriceAlertRulesWithLivePrices(priceMap);

      const compactTicks: Record<
        string,
        {
          price: number;
          priceChange24hPct: number;
          volumeQuote: number;
          crossExchangeSpreadBps?: number;
          consensusSources?: number;
          leadVenue?: 'Binance' | 'Bybit' | 'OKX' | null;
          velocity1mPct?: number | null;
          venuePrices?: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>>;
        }
      > = {};
      for (const [sym, t] of Object.entries(ticks)) {
        compactTicks[sym] = {
          price: t.price,
          priceChange24hPct: t.priceChange24hPct,
          volumeQuote: t.volumeQuote,
          crossExchangeSpreadBps: t.crossExchangeSpreadBps,
          consensusSources: t.consensusSources,
          leadVenue: t.leadVenue,
          velocity1mPct: t.velocity1mPct,
          venuePrices: t.venuePrices,
        };
      }
      // Only stream public market ticks, streamHealth, and public signals to unauthenticated SSE subscribers
      const eventPayload = {
        ts: Date.now(),
        streamHealth,
        ticks: compactTicks,
        signals: sigEval.changed ? sigEval.signals : undefined,
        stats: sigEval.changed ? computeSignalStats(sigEval.signals) : undefined,
        privateStateDirty: paperEval.changed || priceAlertEval.changed,
      };
      res.write(`data: ${JSON.stringify(eventPayload)}\n\n`);
    });

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.get('/api/market/overview', async (req, res) => {
    try {
      const overview = await buildScannerAndOverview();
      if (overview.dataQuality.status === 'ERROR') {
        pushAlertWithCooldown({
          id: `ALT-DATA-${Date.now()}`,
          type: 'DATA_ERROR',
          priority: 'KHẨN CẤP',
          symbol: 'SYSTEM',
          title: 'Lỗi nguồn dữ liệu sàn giao dịch',
          message: overview.dataQuality.warnings.join('; ') || 'Mất kết nối API thị trường.',
          timestamp: Date.now(),
          acknowledged: false,
        });
      }
      if (overview.btcTicker && Math.abs(overview.btcTicker.priceChange24hPct) >= 5.5) {
        const isUp = overview.btcTicker.priceChange24hPct > 0;
        pushAlertWithCooldown({
          id: `ALT-BTC-MOVE-${Date.now()}`,
          type: isUp ? 'BTC_BREAKOUT' : 'BTC_BREAKDOWN',
          priority: 'CAO',
          symbol: 'BTCUSDT',
          title: isUp ? 'BTC bứt phá biên độ mạnh 24h' : 'BTC giảm sâu biên độ 24h',
          message: `BTC biến động ${overview.btcTicker.priceChange24hPct.toFixed(2)}% trong 24h tại vùng giá $${overview.btcTicker.price.toLocaleString('en-US')}.`,
          timestamp: Date.now(),
          acknowledged: false,
        });
      }
      sendJsonWithETag(req, res, overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu thị trường' });
    }
  });

  app.get('/api/market/scanner', async (req, res) => {
    try {
      const overview = await buildScannerAndOverview();
      sendJsonWithETag(req, res, {
        rows: overview.scannerRows,
        tickersCount: overview.tickersCount,
        regime: overview.regime,
        dataQuality: overview.dataQuality,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi quét thị trường' });
    }
  });

  app.get('/api/market/coins', async (req, res) => {
    try {
      const q = sanitizeText(String(req.query.q || ''), 40);
      const rawLimit = Number(req.query.limit || 220);
      const limit = Number.isFinite(rawLimit) ? Math.min(300, Math.max(10, Math.round(rawLimit))) : 220;
      const includeJunk = req.query.includeJunk === '1';
      const cacheKey = `market:coins:${q.toLowerCase()}:${limit}:${includeJunk ? 1 : 0}`;
      const directory = await coalescePublicRead(cacheKey, () =>
        searchMarketCoinDirectory({ query: q, limit, includeJunk })
      );
      sendJsonWithETag(req, res, directory);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải danh mục coin toàn thị trường',
      });
    }
  });

  app.get('/api/market/early-alpha', async (req, res) => {
    try {
      const rawLimit = Number(req.query.limit || 12);
      const limit = Number.isFinite(rawLimit) ? Math.min(24, Math.max(3, Math.round(rawLimit))) : 12;
      const snapshot = await coalescePublicRead(`market:early-alpha:${limit}`, () =>
        buildEarlyAlphaOverview(limit)
      );
      sendJsonWithETag(req, res, snapshot);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải radar phát hiện sớm đa sàn',
      });
    }
  });

  app.get('/api/market/heatmap', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const heatmap = forceRefresh
        ? await fetchTop50HeatmapCoins(true)
        : await coalescePublicRead('market:heatmap', () => fetchTop50HeatmapCoins(false));
      sendJsonWithETag(req, res, heatmap);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu bản đồ nhiệt Top 50',
      });
    }
  });

  app.get('/api/market/coin/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol);
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const timeframe = normalizeTimeframe(req.query.timeframe, '1h');
      const data = await coalescePublicRead(`market:coin:${symbol}:${timeframe}`, () =>
        buildCoinDeepDive(symbol, timeframe)
      );
      sendJsonWithETag(req, res, data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải phân tích coin' });
    }
  });

  app.get('/api/market/klines/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol);
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const timeframe = normalizeTimeframe(req.query.timeframe, '15m');
      const rawLimit = Number(req.query.limit || 84);
      const limit = Number.isFinite(rawLimit) ? Math.min(240, Math.max(20, Math.round(rawLimit))) : 84;

      const { candles, quality } = await fetchKlines(symbol, timeframe, limit);
      const liveTick = getAllLiveTicks().get(symbol);
      const liveCandles = applyLiveTickToCandles(candles, liveTick?.price, timeframe, Date.now(), 260);

      sendJsonWithETag(req, res, {
        symbol,
        timeframe,
        candles: liveCandles,
        quality,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu nến thị trường',
      });
    }
  });

  app.get('/api/market/volatility-forecast/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol || 'BTCUSDT');
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const forceRefresh = req.query.refresh === '1';
      const forecast = await generateVolatilityForecast24h(symbol, forceRefresh);
      res.json(forecast);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tạo dự báo biến động 24h',
      });
    }
  });

  app.get('/api/market/volatility-analysis-24h', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const rawLimit = Number(req.query.limit || 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(30, Math.max(3, Math.round(rawLimit))) : 10;
      const summary = forceRefresh
        ? await computeTopCoinsVolatility24h(limit, true)
        : await coalescePublicRead(`market:vol24h:${limit}`, () => computeTopCoinsVolatility24h(limit, false));
      sendJsonWithETag(req, res, summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi phân tích độ lệch chuẩn giá 24h',
      });
    }
  });

  app.get('/api/market/correlation-matrix', async (req, res) => {
    try {
      const windowParam = req.query.window;
      const window = windowParam === '24h' || windowParam === '30d' ? windowParam : '7d';
      const rawLimit = Number(req.query.limit || 8);
      const limit = Number.isFinite(rawLimit) ? Math.min(15, Math.max(3, Math.round(rawLimit))) : 8;
      const forceRefresh = req.query.refresh === '1';
      const matrix = forceRefresh
        ? await computeTopCoinsCorrelationMatrix(window, limit, true)
        : await coalescePublicRead(`market:corr:${window}:${limit}`, () =>
            computeTopCoinsCorrelationMatrix(window, limit, false)
          );
      sendJsonWithETag(req, res, matrix);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tính ma trận tương quan giá',
      });
    }
  });

  app.get('/api/market/onchain-flow', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const summary = forceRefresh
        ? await fetchLiveOnChainFlow(true)
        : await coalescePublicRead('market:onchain', () => fetchLiveOnChainFlow(false));
      sendJsonWithETag(req, res, summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu dòng tiền On-chain',
      });
    }
  });

  app.get('/api/market/macro', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const summary = forceRefresh
        ? await fetchMacroContext(true)
        : await coalescePublicRead('market:macro', () => fetchMacroContext(false));
      sendJsonWithETag(req, res, summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu Vĩ mô & Dòng vốn ETF',
      });
    }
  });

  app.get('/api/market/cvd-liquidation/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol || 'BTCUSDT');
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const timeframe = normalizeTimeframe(req.query.timeframe, '1h');
      const summary = await buildCvdLiquidationForSymbol(symbol, timeframe);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi phân tích phân kỳ CVD & Cụm thanh lý',
      });
    }
  });

  app.get('/api/market/microstructure/:symbol', async (req, res) => {
    try {
      const cleaned = getValidatedSymbolParam(req.params.symbol || 'BTCUSDT');
      if (!cleaned) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const safeSym = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
      const timeframe = normalizeTimeframe(req.query.timeframe, '1h');

      const [{ tickers }, klinesRes, perpRes] = await Promise.all([
        fetchAllTickers(),
        fetchKlines(safeSym, timeframe, 96),
        fetchPerpKlines(safeSym, timeframe, 64).catch(() => ({ candles: [], source: 'Không có Perp' })),
      ]);

      const ticker = tickers.find((t) => t.symbol === safeSym);
      const liveTick = getAllLiveTicks().get(safeSym);
      const currentPrice =
        liveTick?.price || ticker?.price || klinesRes.candles[klinesRes.candles.length - 1]?.close || 0;

      const deriv = await fetchOrderBookAndDerivatives(safeSym, currentPrice, 4_000);
      const syncedCandles =
        currentPrice > 0 && klinesRes.candles.length > 0
          ? applyLiveTickToCandles(klinesRes.candles, currentPrice, timeframe)
          : klinesRes.candles;

      const liquidity = analyzeLiquidityAndSMC(syncedCandles);
      const cvdLiquidation = computeCvdAndLiquidationMap({
        spotCandles: syncedCandles,
        perpCandles: perpRes.candles,
        liquidity,
        currentPrice,
        openInterestUsd: deriv.openInterestUsd ?? ticker?.openInterestUsd,
        longShortRatio: deriv.longShortRatio ?? ticker?.longShortRatio,
        fundingRate: ticker?.fundingRate,
        spotSource: klinesRes.quality.source,
        perpSource: perpRes.source,
      });

      const evaluated = evaluateSymbolMicrostructure({
        symbol: safeSym,
        orderBook: deriv.orderBook,
        currentPrice,
        candles: syncedCandles,
        liquidity,
        cvdLiquidation,
      });

      res.json({
        symbol: safeSym,
        timeframe,
        currentPrice,
        orderBook: deriv.orderBook,
        microstructure: evaluated.microstructure,
        wallPersistence: evaluated.wallPersistence,
        liquiditySweep: evaluated.liquiditySweep,
        timestamp: Date.now(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi kiểm định vi cấu trúc sổ lệnh L2 & Liquidity Sweep',
      });
    }
  });

  app.get('/api/market/price-forecast/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol || 'BTCUSDT');
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const timeframe = normalizeTimeframe(req.query.timeframe, '1h');
      const horizonSteps = Number(req.query.horizon) === 24 ? 24 : 12;
      const forceRefresh = req.query.refresh === '1';
      const forecast = await generateShortTermPriceForecast({
        symbol,
        timeframe,
        horizonSteps,
        forceRefresh,
      });
      res.json(forecast);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tạo dự báo giá ngắn hạn AI',
      });
    }
  });

  app.get('/api/market/long-term-forecast/:symbol', async (req, res) => {
    try {
      const symbol = getValidatedSymbolParam(req.params.symbol || 'BTCUSDT');
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const modeParam = String(req.query.mode || 'MONTHLY').toUpperCase();
      const mode = modeParam === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const forceRefresh = req.query.refresh === '1';
      const forecast = forceRefresh
        ? await generateLongTermRegressionForecast({ symbol, mode, forceRefresh: true })
        : await coalescePublicRead(`market:ltf:${symbol}:${mode}`, () =>
            generateLongTermRegressionForecast({ symbol, mode, forceRefresh: false })
          );
      sendJsonWithETag(req, res, forecast);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tính hồi quy tuyến tính dài hạn',
      });
    }
  });

  app.get('/api/market/sentiment', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const sentiment = await generateAiMarketSentiment(forceRefresh);
      sendJsonWithETag(req, res, sentiment);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tổng hợp phân tích tâm lý thị trường',
      });
    }
  });

  app.get('/api/news', async (req, res) => {
    try {
      const items = await fetchCryptoNews();
      sendJsonWithETag(req, res, { items, fetchedAt: items[0]?.publishedAt || 0 });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải tin tức' });
    }
  });

  app.get('/api/news/digest', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const result = await generateAiNewsDigest(forceRefresh);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tổng hợp bản tin AI Digest',
      });
    }
  });

  // ==================== PROTECTED AI, SIGNALS & BACKTEST MUTATIONS ====================

  app.post(
    '/api/agents/analyze',
    requireAuth,
    aiLimiter.middleware('ai'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const symbol = getValidatedSymbolParam(req.body?.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid asset symbol format.' });
          return;
        }
        const timeframe = normalizeTimeframe(req.body?.timeframe, '1h');
        const rawMode = String(req.body?.mode || 'full_debate');
        const mode: AnalysisMode =
          rawMode === 'quick_scan' ||
          rawMode === 'deep_analysis' ||
          rawMode === 'full_debate' ||
          rawMode === 'market_wide'
            ? rawMode
            : 'full_debate';

        const session = await runMultiAgentAnalysis({ symbol, timeframe, mode });
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'MULTI_AGENT_ANALYZE',
          resourceType: 'AGENT_SESSION',
          resourceId: session.sessionId,
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `${symbol} ${timeframe} (${mode})`,
        });
        res.json(session);
      } catch (err) {
        res.status(500).json({ error: formatGeminiErrorVi(err) || 'Lỗi điều phối Multi-Agent' });
      }
    }
  );

  app.post(
    '/api/agents/analyze/stream',
    requireAuth,
    aiLimiter.middleware('ai'),
    async (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const symbol = getValidatedSymbolParam(req.body?.symbol || 'BTCUSDT');
      if (!symbol) {
        res.status(400).json({ error: 'Invalid asset symbol format.' });
        return;
      }
      const timeframe = normalizeTimeframe(req.body?.timeframe, '1h');
      const rawMode = String(req.body?.mode || 'full_debate');
      const mode: AnalysisMode =
        rawMode === 'quick_scan' ||
        rawMode === 'deep_analysis' ||
        rawMode === 'full_debate' ||
        rawMode === 'market_wide'
          ? rawMode
          : 'full_debate';

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          closed = true;
        }
      });

      const writeEvent = (payload: unknown) => {
        if (closed || res.writableEnded) return;
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      const heartbeat = setInterval(() => {
        if (closed || res.writableEnded) return;
        res.write(': keepalive\n\n');
      }, 6000);

      try {
        const session = await runMultiAgentAnalysis({
          symbol,
          timeframe,
          mode,
          onProgress: (ev) => writeEvent(ev),
        });
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'MULTI_AGENT_ANALYZE_STREAM',
          resourceType: 'AGENT_SESSION',
          resourceId: session.sessionId,
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `${symbol} ${timeframe} (${mode})`,
        });
      } catch (err) {
        writeEvent({
          phase: 'error',
          stepNumber: 4,
          totalSteps: 4,
          labelVi: formatGeminiErrorVi(err) || 'Lỗi điều phối Multi-Agent',
          labelEn: 'Multi-Agent orchestration error',
          error: formatGeminiErrorVi(err) || 'Lỗi điều phối Multi-Agent',
        });
      } finally {
        clearInterval(heartbeat);
        if (!closed && !res.writableEnded) {
          res.end();
        }
      }
    }
  );

  app.post(
    '/api/ai/decision-gate',
    requireAuth,
    aiLimiter.middleware('ai'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const symbol = getValidatedSymbolParam(req.body?.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid asset symbol format.' });
          return;
        }
        const timeframe = normalizeTimeframe(req.body?.timeframe, '1h');
        const report = await runCalibratedDecisionGateForSymbol(symbol, timeframe);
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'GEMINI_DECISION_GATE',
          resourceType: 'AI_DECISION',
          resourceId: symbol,
          outcome: report.decisionGate.available ? 'ALLOWED' : 'DENIED',
          ipAddress: getClientIp(req),
          details: `${symbol} ${timeframe} -> available=${report.decisionGate.available}`,
        });
        res.json(report);
      } catch (err) {
        res.status(500).json({ error: formatGeminiErrorVi(err) || 'Lỗi đánh giá Decisions API' });
      }
    }
  );

  app.get('/api/debates', (_req, res) => {
    res.json({ debates: getDebateSessions() });
  });

  app.get('/api/signals', async (req, res) => {
    try {
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }

      const { signals } = updateSignalsWithLivePrices(priceMap);
      const stats = computeSignalStats(signals);
      sendJsonWithETag(req, res, { signals, stats });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải lịch sử tín hiệu' });
    }
  });

  app.get('/api/signals/live-radar', async (req, res) => {
    try {
      const tfParam = normalizeTimeframe(req.query.timeframe, '1h');
      const forceRefresh = req.query.refresh === '1';
      const radar = forceRefresh
        ? await buildLiveSignalRadar(tfParam, true)
        : await coalescePublicRead(`signals:radar:${tfParam}`, () => buildLiveSignalRadar(tfParam, false));
      sendJsonWithETag(req, res, radar);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi quét Radar tín hiệu trực tiếp',
      });
    }
  });

  app.post(
    '/api/signals/scan',
    requireAuth,
    requireKillSwitchOff,
    mutationLimiter.middleware('signals'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const tfParam = normalizeTimeframe(req.body?.timeframe, '1h');
        const maxPublish = Math.min(5, Math.max(1, Number(req.body?.maxPublish) || 3));
        const radar = await buildLiveSignalRadar(tfParam, true);

        // Mandatory Market Data Freshness & Integrity Gate before signal issuance
        if (
          radar.dataQuality?.status === 'ERROR' ||
          radar.dataQuality?.status === 'STALE' ||
          radar.dataQuality?.isIntegrityVerified === false
        ) {
          appendAuditLog({
            actorUserId: authReq.user!.id,
            actorEmail: authReq.user!.email,
            actorRole: authReq.user!.role,
            action: 'SIGNAL_SCAN_PUBLISH',
            resourceType: 'SIGNAL',
            outcome: 'DENIED',
            ipAddress: getClientIp(req),
            details: `Rejected because market data status is ${radar.dataQuality.status}`,
          });
          res.status(422).json({
            error: `Market data quality is ${radar.dataQuality.status} — refusing to issue new signals until feed recovers.`,
            dataQuality: radar.dataQuality,
          });
          return;
        }

        const existing = getSignals();
        const chosen = selectNewSignalsToPublish(radar.candidates, existing, {
          maxPublish,
        });
        const { added, signals } = saveBatchSignals(chosen);
        for (const sig of added) {
          if (sig.candleConfirmationStatus === 'CLOSED_CANDLE' && (sig.qualityTier === 'S3' || sig.qualityTier === 'S4')) {
            pushAlertWithCooldown(
              {
                id: `ALT-SIG-${sig.signalId}`,
                type: 'SIGNAL_CONFIRMATION',
                priority: sig.qualityTier === 'S4' ? 'KHẨN CẤP' : 'CAO',
                symbol: sig.symbol,
                title: `Tín hiệu Radar mới: ${sig.symbol} ${sig.direction} (${sig.qualityTier})`,
                message: `Khung ${sig.timeframe.toUpperCase()} · Entry ${sig.entryZone.min}–${sig.entryZone.max} · R:R 1:${sig.riskReward} · Conf ${sig.confidenceScore}/100`,
                timestamp: Date.now(),
                acknowledged: false,
                suggestedSide: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
              },
              60_000
            );
          }
        }
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'SIGNAL_SCAN_PUBLISH',
          resourceType: 'SIGNAL',
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `Published ${added.length} signals (${tfParam})`,
        });
        const stats = computeSignalStats(signals);
        res.json({ added, signals, stats, radar, alerts: getAlerts(authReq.user!.id) });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Lỗi quét và phát hành tín hiệu mới',
        });
      }
    }
  );

  app.post(
    '/api/signals/lock',
    requireAuth,
    requireKillSwitchOff,
    mutationLimiter.middleware('signals'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const symbol = getValidatedSymbolParam(req.body?.symbol);
        const tfParam = normalizeTimeframe(req.body?.timeframe, '1h');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid or missing asset symbol.' });
          return;
        }
        const deep = await buildCoinDeepDive(symbol, tfParam);
        if (
          deep.dataQuality?.status === 'ERROR' ||
          deep.dataQuality?.status === 'STALE' ||
          deep.dataQuality?.isIntegrityVerified === false
        ) {
          res.status(422).json({
            error: `Market data quality for ${symbol} is ${deep.dataQuality.status} — signal publication refused.`,
            dataQuality: deep.dataQuality,
          });
          return;
        }

        const verifiedSig = deep.preliminarySignal;
        if (
          verifiedSig.candleConfirmationStatus !== 'CLOSED_CANDLE' ||
          (verifiedSig.direction !== 'LONG' && verifiedSig.direction !== 'SHORT')
        ) {
          res.status(422).json({
            error:
              verifiedSig.candleConfirmationStatus !== 'CLOSED_CANDLE'
                ? `Nến ${symbol} (${tfParam}) đang ở trạng thái PREVIEW_ONLY — không thể khóa hoặc phát hành tín hiệu giao dịch.`
                : `Tín hiệu ${symbol} (${tfParam}) đang ở trạng thái ${verifiedSig.direction} — không đủ điều kiện phát hành.`,
            signal: verifiedSig,
          });
          return;
        }

        const existing = getSignals();
        const recentDup = existing.find(
          (ex) =>
            ex.symbol === verifiedSig.symbol &&
            ex.timeframe === verifiedSig.timeframe &&
            ex.direction === verifiedSig.direction &&
            Date.now() - ex.detectedAt < 900_000
        );
        if (recentDup) {
          const stats = computeSignalStats(existing);
          res.json({ signal: recentDup, alreadyExists: true, signals: existing, stats });
          return;
        }
        saveSignalRecord(verifiedSig);
        appendAuditLog({
          actorUserId: authReq.user!.id,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'SIGNAL_LOCK',
          resourceType: 'SIGNAL',
          resourceId: verifiedSig.signalId,
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `${verifiedSig.symbol} ${verifiedSig.direction} (${verifiedSig.timeframe})`,
        });
        const signals = getSignals();
        const stats = computeSignalStats(signals);
        res.json({ signal: verifiedSig, alreadyExists: false, signals, stats });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Lỗi khóa tín hiệu vào sổ cái',
        });
      }
    }
  );

  app.post(
    '/api/signals/:id/cancel',
    requireAuth,
    mutationLimiter.middleware('signals'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const signalId = sanitizeText(req.params.id, 80);
      const result = cancelSignalById(signalId);
      if (!result.signal) {
        res.status(404).json({ error: 'Không tìm thấy tín hiệu' });
        return;
      }
      if (result.conflict) {
        res.status(409).json({ error: result.error || 'Tín hiệu đã đóng — không thể chỉnh sửa.' });
        return;
      }
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'SIGNAL_CANCEL',
        resourceType: 'SIGNAL',
        resourceId: signalId,
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
      });
      res.json({ signal: result.signal });
    }
  );

  app.post(
    '/api/backtest',
    requireAuth,
    mutationLimiter.middleware('backtest'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const cfg = req.body as Partial<BacktestConfig>;
        const symbol = getValidatedSymbolParam(cfg.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid asset symbol format.' });
          return;
        }
        const checkOptNumber = (val: unknown, min: number, max: number, label: string): string | null => {
          if (val === undefined) return null;
          if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
            return `Tham số ${label} không hợp lệ (yêu cầu số hữu hạn trong khoảng ${min}..${max}).`;
          }
          return null;
        };
        const validationErr =
          checkOptNumber(cfg.initialCapital, 100, 10_000_000, 'initialCapital') ||
          checkOptNumber(cfg.feePct, 0, 2, 'feePct') ||
          checkOptNumber(cfg.slippageBps, 0, 200, 'slippageBps') ||
          checkOptNumber(cfg.spreadBps, 0, 150, 'spreadBps') ||
          checkOptNumber(cfg.leverage, 1, 25, 'leverage') ||
          checkOptNumber(cfg.fundingRatePer8hPct, -1, 1, 'fundingRatePer8hPct') ||
          checkOptNumber(cfg.riskPerTradePct, 0.2, 10, 'riskPerTradePct') ||
          checkOptNumber(cfg.stopLossAtrMult, 0.5, 6, 'stopLossAtrMult') ||
          checkOptNumber(cfg.takeProfitRR, 1.0, 10, 'takeProfitRR');
        if (validationErr) {
          res.status(400).json({ error: validationErr });
          return;
        }

        const timeframe = normalizeTimeframe(cfg.timeframe, '1h');
        const { candles, quality } = await fetchKlines(symbol, timeframe, 500);
        if (candles.length < 40 || quality.status === 'ERROR') {
          res.status(400).json({
            error: 'Không đủ dữ liệu nến lịch sử thực tế từ sàn để chạy Backtest.',
            warnings: quality.warnings,
          });
          return;
        }

        const config: BacktestConfig = {
          symbol,
          strategy: cfg.strategy || 'Trend Following',
          timeframe,
          initialCapital: cfg.initialCapital ?? 10000,
          feePct: cfg.feePct ?? 0.05,
          slippageBps: cfg.slippageBps ?? 5,
          spreadBps: cfg.spreadBps ?? 2,
          leverage: cfg.leverage ?? 1,
          fundingRatePer8hPct: cfg.fundingRatePer8hPct ?? 0.01,
          riskPerTradePct: cfg.riskPerTradePct ?? 1.5,
          stopLossAtrMult: cfg.stopLossAtrMult ?? 1.8,
          takeProfitRR: cfg.takeProfitRR ?? 2.2,
          allowShort: cfg.allowShort !== false,
        };

        const result = runBacktest(candles, config);
        const history = saveBacktestResultSummary(authReq.user!.id, result);
        res.json({ result, dataQuality: quality, history });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi chạy Backtest';
        const isValidation = msg.includes('Invalid backtest') || msg.includes('không hợp lệ');
        res.status(isValidation ? 400 : 500).json({ error: msg });
      }
    }
  );

  app.get('/api/backtest/history', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({ history: getBacktestResultHistory(authReq.user!.id) });
  });

  // ==================== USER-ISOLATED PORTFOLIO & RISK ====================

  app.get('/api/portfolio', requireAuth, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user!.id;
      const { positions, accountEquityUsd } = getPortfolioState(userId);
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }
      const riskSummary = analyzePortfolioRisk(positions, priceMap, accountEquityUsd);
      res.json({ positions, accountEquityUsd, priceMap, riskSummary });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải danh mục' });
    }
  });

  app.get('/api/portfolio/risk-hedge', requireAuth, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const rawRatio = req.query.hedgeRatioPct !== undefined ? Number(req.query.hedgeRatioPct) : undefined;
      const hedgeRatioPct =
        rawRatio !== undefined && Number.isFinite(rawRatio) ? rawRatio : undefined;
      const includePaperOrders =
        req.query.includePaper !== '0' && req.query.includePaper !== 'false';
      const report = await buildPortfolioRiskAndHedgeReport({
        userId: authReq.user!.id,
        hedgeRatioPct,
        includePaperOrders,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tính VaR/CVaR & phòng hộ Beta danh mục',
      });
    }
  });

  app.post(
    '/api/portfolio',
    requireAuth,
    requireKillSwitchOff,
    mutationLimiter.middleware('portfolio'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user!.id;
      const body = req.body as Partial<PortfolioPosition> & { accountEquityUsd?: number; onlyEquity?: boolean };

      if (body.onlyEquity) {
        const eq = Number(body.accountEquityUsd);
        if (!Number.isFinite(eq) || eq <= 0 || eq > 1_000_000_000) {
          res.status(400).json({ error: 'Vốn tài khoản (accountEquityUsd) phải lớn hơn 0.' });
          return;
        }
        const updated = updateAccountEquity(eq, userId);
        appendAuditLog({
          actorUserId: userId,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'PORTFOLIO_EQUITY_UPDATE',
          resourceType: 'PORTFOLIO',
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `Equity updated to $${eq}`,
        });
        res.json(updated);
        return;
      }

      const idempKey = req.headers['idempotency-key'];
      if (typeof idempKey === 'string' && idempKey.trim()) {
        const cached = idempotencyCache.get(`${userId}:portfolio`, idempKey.trim());
        if (cached) {
          res.status(cached.status).json(cached.body);
          return;
        }
      }

      const symbol = getValidatedSymbolParam(body.symbol);
      const side: 'LONG' | 'SHORT' = body.side === 'SHORT' ? 'SHORT' : 'LONG';
      const entryPrice = Number(body.entryPrice);
      const quantity = Number(body.quantity);
      const stopLoss = Number(body.stopLoss);
      const rawLeverage = body.leverage !== undefined ? Number(body.leverage) : 1;

      if (
        !symbol ||
        !Number.isFinite(entryPrice) ||
        entryPrice <= 0 ||
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        !Number.isFinite(stopLoss) ||
        stopLoss <= 0
      ) {
        res.status(400).json({
          error: 'Thông tin vị thế bắt buộc không hợp lệ (Mã, Giá vào > 0, Khối lượng > 0, Stop Loss > 0).',
        });
        return;
      }

      if (!Number.isFinite(rawLeverage) || rawLeverage < 1 || rawLeverage > 50) {
        res.status(400).json({ error: 'Đòn bẩy danh mục phải nằm trong khoảng 1x – 50x.' });
        return;
      }

      const takeProfit =
        body.takeProfit !== undefined
          ? Number(body.takeProfit)
          : side === 'SHORT'
          ? entryPrice * 0.95
          : entryPrice * 1.05;

      if (!Number.isFinite(takeProfit) || takeProfit <= 0) {
        res.status(400).json({ error: 'Take Profit phải lớn hơn 0.' });
        return;
      }

      if (side === 'LONG') {
        if (stopLoss >= entryPrice || takeProfit <= entryPrice) {
          res.status(400).json({
            error: 'Vị thế LONG yêu cầu Stop Loss < Giá vào < Take Profit.',
          });
          return;
        }
      } else {
        if (stopLoss <= entryPrice || takeProfit >= entryPrice) {
          res.status(400).json({
            error: 'Vị thế SHORT yêu cầu Take Profit < Giá vào < Stop Loss.',
          });
          return;
        }
      }

      const safeEquity =
        body.accountEquityUsd !== undefined &&
        Number.isFinite(Number(body.accountEquityUsd)) &&
        Number(body.accountEquityUsd) > 0
          ? Number(body.accountEquityUsd)
          : undefined;

      const pos: PortfolioPosition = {
        id: `POS-${Date.now().toString(36).toUpperCase()}`,
        symbol,
        side,
        entryPrice,
        quantity,
        leverage: Math.round(rawLeverage),
        stopLoss,
        takeProfit,
        openedAt:
          Number.isFinite(Number(body.openedAt)) && Number(body.openedAt) > 0
            ? Number(body.openedAt)
            : Date.now(),
      };
      const updated = addPortfolioPosition(pos, safeEquity, userId);
      appendAuditLog({
        actorUserId: userId,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'PORTFOLIO_ADD_POSITION',
        resourceType: 'PORTFOLIO',
        resourceId: pos.id,
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
        details: `${pos.symbol} ${pos.side} qty=${pos.quantity}`,
      });
      if (typeof idempKey === 'string' && idempKey.trim()) {
        idempotencyCache.set(`${userId}:portfolio`, idempKey.trim(), 200, updated);
      }
      res.json(updated);
    }
  );

  app.delete(
    '/api/portfolio/:id',
    requireAuth,
    mutationLimiter.middleware('portfolio'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const posId = sanitizeText(req.params.id, 80);
      const updated = removePortfolioPosition(posId, authReq.user!.id);
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'PORTFOLIO_REMOVE_POSITION',
        resourceType: 'PORTFOLIO',
        resourceId: posId,
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
      });
      res.json(updated);
    }
  );

  // ==================== USER-ISOLATED ALERTS & PRICE RULES ====================

  app.get('/api/alerts', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user?.id;
    res.json({
      alerts: getAlerts(userId),
      rules: userId ? getPriceAlertRules(userId) : [],
    });
  });

  app.post(
    '/api/alerts/ack',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const alertId = req.body?.id ? sanitizeText(req.body.id, 80) : undefined;
      const alerts = acknowledgeAlerts(alertId, authReq.user!.id);
      res.json({ alerts });
    }
  );

  app.post(
    '/api/alerts/clear-read',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const alerts = clearReadAlerts(authReq.user!.id);
      res.json({ alerts });
    }
  );

  app.delete(
    '/api/alerts/:id',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const alerts = deleteAlertById(sanitizeText(req.params.id, 80), authReq.user!.id);
      res.json({ alerts });
    }
  );

  app.get('/api/price-alerts', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user!.id;
    res.json({ rules: getPriceAlertRules(userId), alerts: getAlerts(userId) });
  });

  app.post(
    '/api/price-alerts',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const userId = authReq.user!.id;
        const body = req.body as Record<string, unknown>;
        const symbol = getValidatedSymbolParam(body.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid asset symbol format.' });
          return;
        }
        let liveMarketPrice = getAllLiveTicks().get(symbol)?.price || 0;
        if (!liveMarketPrice) {
          const { tickers } = await fetchAllTickers();
          liveMarketPrice = tickers.find((t) => t.symbol === symbol)?.price || 0;
        }
        if (!liveMarketPrice || liveMarketPrice <= 0) {
          res.status(400).json({ error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.` });
          return;
        }

        const condition =
          body.condition === 'ABOVE' || body.condition === 'BELOW' || body.condition === 'CROSS_ENTRY_ZONE'
            ? body.condition
            : 'ABOVE';

        const result = createPriceAlertRuleRecord(
          {
            symbol,
            condition,
            targetPrice: body.targetPrice !== undefined ? Number(body.targetPrice) : undefined,
            zoneMin: body.zoneMin !== undefined ? Number(body.zoneMin) : undefined,
            zoneMax: body.zoneMax !== undefined ? Number(body.zoneMax) : undefined,
            note: typeof body.note === 'string' ? sanitizeText(body.note, 180) : undefined,
            suggestedSide:
              body.suggestedSide === 'LONG' || body.suggestedSide === 'SHORT'
                ? body.suggestedSide
                : undefined,
            repeatMode: body.repeatMode === 'RECURRING' ? 'RECURRING' : 'ONCE',
            pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : true,
          },
          liveMarketPrice,
          userId
        );

        if (result.error) {
          res.status(400).json({ error: result.error });
          return;
        }

        res.json({
          rule: result.rule,
          rules: result.rules,
          alerts: result.alerts,
          newlyTriggeredAlerts: result.newlyTriggeredAlerts,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tạo ngưỡng cảnh báo giá' });
      }
    }
  );

  app.patch(
    '/api/price-alerts/:id',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const body = req.body as Record<string, unknown>;
      const result = updatePriceAlertRuleRecord(
        sanitizeText(req.params.id, 80),
        {
          status: body.status === 'ACTIVE' || body.status === 'PAUSED' ? body.status : undefined,
          pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : undefined,
          note: typeof body.note === 'string' ? sanitizeText(body.note, 180) : undefined,
          repeatMode: body.repeatMode === 'ONCE' || body.repeatMode === 'RECURRING' ? body.repeatMode : undefined,
          targetPrice: body.targetPrice !== undefined ? Number(body.targetPrice) : undefined,
          zoneMin: body.zoneMin !== undefined ? Number(body.zoneMin) : undefined,
          zoneMax: body.zoneMax !== undefined ? Number(body.zoneMax) : undefined,
        },
        authReq.user!.id
      );
      if (result.error) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({ rule: result.rule, rules: result.rules });
    }
  );

  app.delete(
    '/api/price-alerts/:id',
    requireAuth,
    mutationLimiter.middleware('alerts'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const rules = deletePriceAlertRuleRecord(sanitizeText(req.params.id, 80), authReq.user!.id);
      res.json({ rules });
    }
  );

  // ==================== USER-ISOLATED PAPER TRADING ====================

  app.get('/api/paper-trading', requireAuth, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user!.id;
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        priceMap[sym] = tick.price;
      }
      updatePaperOrdersWithLivePrices(priceMap);
      const paperAccount = getPaperAccountState(userId);
      res.json({
        account: paperAccount,
        summary: computePaperAccountSummary(paperAccount),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải tài khoản mô phỏng' });
    }
  });

  app.post(
    '/api/paper-trading/order',
    requireAuth,
    requireKillSwitchOff,
    mutationLimiter.middleware('paper'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const userId = authReq.user!.id;
        const idempKey = req.headers['idempotency-key'];
        if (typeof idempKey === 'string' && idempKey.trim()) {
          const cached = idempotencyCache.get(`${userId}:paper`, idempKey.trim());
          if (cached) {
            res.status(cached.status).json(cached.body);
            return;
          }
        }

        const body = req.body as Record<string, unknown>;
        const symbol = getValidatedSymbolParam(body.symbol || 'BTCUSDT');
        if (!symbol) {
          res.status(400).json({ error: 'Invalid asset symbol format.' });
          return;
        }
        const liveTick = getAllLiveTicks().get(symbol);
        const { tickers } = await fetchAllTickers();
        const ticker = tickers.find((t) => t.symbol === symbol);
        const liveMarketPrice = liveTick?.price || ticker?.price || 0;

        if (!liveMarketPrice || liveMarketPrice <= 0) {
          res.status(400).json({ error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.` });
          return;
        }

        const deriv = await fetchOrderBookAndDerivatives(symbol, liveMarketPrice);
        const result = placePaperOrderRecord(
          {
            symbol,
            side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
            orderType: body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
            leverage: Number(body.leverage) || 1,
            quantity: Number(body.quantity),
            liveMarketPrice,
            bestBid: deriv.orderBook?.bestBid,
            bestAsk: deriv.orderBook?.bestAsk,
            limitPrice: body.limitPrice ? Number(body.limitPrice) : undefined,
            stopLoss: Number(body.stopLoss),
            takeProfit1: body.takeProfit1 ? Number(body.takeProfit1) : undefined,
            takeProfit2: Number(body.takeProfit2),
            trailingStopPct: body.trailingStopPct ? Number(body.trailingStopPct) : undefined,
            autoBreakeven: Boolean(body.autoBreakeven),
            signalId: body.signalId ? sanitizeText(body.signalId, 80) : undefined,
          },
          userId
        );

        if (result.error) {
          res.status(400).json({ error: result.error });
          return;
        }

        appendAuditLog({
          actorUserId: userId,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'PAPER_ORDER_PLACE',
          resourceType: 'PAPER_ORDER',
          resourceId: result.order?.orderId,
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
          details: `${symbol} ${result.order?.side} ${result.order?.leverage}x`,
        });

        const payload = {
          order: result.order,
          account: result.paperAccount,
          summary: computePaperAccountSummary(result.paperAccount),
        };
        if (typeof idempKey === 'string' && idempKey.trim()) {
          idempotencyCache.set(`${userId}:paper`, idempKey.trim(), 200, payload);
        }
        res.json(payload);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đặt lệnh mô phỏng' });
      }
    }
  );

  app.patch(
    '/api/paper-trading/order/:id',
    requireAuth,
    mutationLimiter.middleware('paper'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const body = req.body as Record<string, unknown>;
      const result = modifyPaperOrderProtection(
        sanitizeText(req.params.id, 80),
        {
          stopLoss: body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
          takeProfit1: body.takeProfit1 !== undefined ? Number(body.takeProfit1) : undefined,
          takeProfit2: body.takeProfit2 !== undefined ? Number(body.takeProfit2) : undefined,
          trailingStopPct: body.trailingStopPct !== undefined ? Number(body.trailingStopPct) : undefined,
          autoBreakeven: typeof body.autoBreakeven === 'boolean' ? body.autoBreakeven : undefined,
        },
        authReq.user!.id
      );
      if (result.error) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({
        order: result.order,
        account: result.paperAccount,
        summary: computePaperAccountSummary(result.paperAccount),
      });
    }
  );

  app.post(
    '/api/paper-trading/order/:id/close',
    requireAuth,
    mutationLimiter.middleware('paper'),
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const userId = authReq.user!.id;
        const orderId = sanitizeText(req.params.id, 80);
        const account = getPaperAccountState(userId);
        const target = account.orders.find((o) => o.orderId === orderId);
        if (!target) {
          res.status(404).json({ error: 'Không tìm thấy lệnh mô phỏng.' });
          return;
        }
        let livePrice = getAllLiveTicks().get(target.symbol)?.price;
        if (!livePrice) {
          const { tickers } = await fetchAllTickers();
          livePrice = tickers.find((t) => t.symbol === target.symbol)?.price;
        }
        const result = closeOrCancelPaperOrderRecord(orderId, livePrice, userId);
        if (result.error) {
          res.status(400).json({ error: result.error });
          return;
        }
        appendAuditLog({
          actorUserId: userId,
          actorEmail: authReq.user!.email,
          actorRole: authReq.user!.role,
          action: 'PAPER_ORDER_CLOSE',
          resourceType: 'PAPER_ORDER',
          resourceId: orderId,
          outcome: 'ALLOWED',
          ipAddress: getClientIp(req),
        });
        res.json({
          order: result.order,
          account: result.paperAccount,
          summary: computePaperAccountSummary(result.paperAccount),
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đóng lệnh mô phỏng' });
      }
    }
  );

  app.post(
    '/api/paper-trading/reset',
    requireAuth,
    mutationLimiter.middleware('paper'),
    (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const rawBalance = req.body?.initialBalanceUsd;
      let initialBalanceUsd = 10000;
      if (rawBalance !== undefined) {
        const parsed = Number(rawBalance);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Số dư khởi tạo tài khoản mô phỏng phải lớn hơn 0.' });
          return;
        }
        initialBalanceUsd = parsed;
      }
      const account = resetPaperAccountRecord(initialBalanceUsd, authReq.user!.id);
      appendAuditLog({
        actorUserId: authReq.user!.id,
        actorEmail: authReq.user!.email,
        actorRole: authReq.user!.role,
        action: 'PAPER_ACCOUNT_RESET',
        resourceType: 'PAPER_ACCOUNT',
        outcome: 'ALLOWED',
        ipAddress: getClientIp(req),
        details: `Reset balance to $${account.initialBalanceUsd}`,
      });
      res.json({
        account,
        summary: computePaperAccountSummary(account),
      });
    }
  );

  app.use('/api', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({
      error: `API endpoint không tồn tại: ${req.originalUrl}`,
      code: 'API_NOT_FOUND',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startLiveMarketStream();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS CRYPTO INTELLIGENCE AI server listening on http://0.0.0.0:${PORT}`);
    void warmMarketCaches();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
