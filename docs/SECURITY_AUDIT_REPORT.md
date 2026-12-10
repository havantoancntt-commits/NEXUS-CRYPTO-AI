# Security Audit Report — NEXUS-CRYPTO-AI

## 1. Authentication & Session Lifecycle

- **Password Storage**: Uses per-record random 16-byte salts with Node `crypto.scryptSync` (`N=16384, r=8, p=1, keylen=64`) and `crypto.timingSafeEqual` verification, including constant-time dummy verification for unknown accounts (`server/securityCore.ts`).
- **Password Policy & Brute-Force Protection**: `validateStrongPassword` enforces length and multi-class complexity; `LoginAttemptGuard` enforces 5-failure exponential/5-minute account+IP lockouts (`nexus_rate_limits` persistence schema ready).
- **Session Tokens & Cookies**:
  - Signed with HMAC-SHA256 using `SESSION_SECRET` and issued via both memory-held `Authorization: Bearer` tokens and `HttpOnly; Secure; SameSite=None; Partitioned` cookies (`nexus_sid`) for iframe and standalone PWA compatibility.
  - Edge gateway (`cloud/workers/apiGateway.ts`) verifies `Bearer` and `nexus_sid` tokens identically via WebCrypto `crypto.subtle` without returning email addresses or secrets.
  - Password rotation revokes all active sessions; `PostgresStorageAdapter.saveFullSnapshot` prunes revoked or removed sessions (`NOT (session_id = ANY($2::text[]))`) so logged-out tokens cannot resurrect across restarts.
- **Fail-Closed Secret Enforcement**: `validateSecurityConfiguration()` blocks server boot in `NODE_ENV=production` if `SESSION_SECRET` is missing or `< 16` characters (`>= 32` chars required/recommended).

## 2. Authorization, CSRF & Multi-Tenant Isolation

- **Role Hierarchy**: First-run `POST /api/auth/claim-admin` permanently locks once any active `ADMIN` account exists (`403`). Public registration (`POST /api/auth/register`) downgrades any requested role to `TRADER`. Admin routes (`Kill Switch`, user suspension, full audit log listing) enforce `requireRole('ADMIN')`.
- **CSRF Defense**: Cookie-authenticated mutations require `X-Requested-With: XMLHttpRequest` plus strict `Origin`/`Host`/`Referer` validation (`verifyCookieMutationCsrf`), enforced in `server.ts` and unit-tested in `server/security.test.ts`.
- **Tenant Data Isolation**:
  - Portfolios, paper trading accounts, risk settings (`GET/POST /api/risk/settings`), price alert rules, and alert acknowledgment/dismissal state (`acknowledgedGlobalAlertIds`, `dismissedGlobalAlertIds`) are strictly scoped per `userId`.
  - SSE stream notifications (`privateStateDirty`) are computed per authenticated user rather than broadcast globally.

## 3. Input Validation, Headers & Secret Hygiene

- **Sanitization**: `sanitizeSymbol`, `sanitizeEmail`, `sanitizeText` (strips control chars and HTML brackets), `stripPrototypeKeys` (removes `__proto__`, `constructor`, `prototype`, and `$`-prefixed keys recursively), and `400 INVALID_JSON` malformed payload guards.
- **HTTP Security Headers**: Emits `Content-Security-Policy` without `'unsafe-eval'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and strict CORS allowlist validation.
- **Secrets Scan**: Static workspace verification confirms zero hardcoded API keys, private keys, or live credentials in `src/`, `server/`, `cloud/`, or `.env.example`. All Gemini API calls (`GEMINI_API_KEY`) execute strictly server-side behind `server/geminiHelper.ts`.

## 4. Database TLS, Durability & Execution Safeguards

- **PostgreSQL TLS**: `buildPgSslConfigFromEnv` defaults remote SSL URLs to `rejectUnauthorized: true`, supports custom Root CA pinning (`DATABASE_SSL_CA` / `DATABASE_SSL_CA_FILE`), and logs explicit warnings if `DATABASE_SSL_REJECT_UNAUTHORIZED=false` is opted in.
- **Production Durability Guard**: `evaluatePersistenceWriteGuard` blocks state-mutating requests with `503 PERSISTENCE_UNAVAILABLE` in `NODE_ENV=production` when PostgreSQL connectivity is absent (unless `ALLOW_EPHEMERAL_PRODUCTION_STORAGE=true`).
- **Execution Fail-Closed Gate**: `LIVE_TRADING_ENABLED=false`, `ENABLE_LIVE_EXCHANGE_EXECUTION=false`, `liveConnectorImplemented=false`, and Edge Class E `501 LIVE_EXECUTION_NOT_IMPLEMENTED` ensure signed real-money exchange orders cannot fire.

## 5. Dependency Audit Status

- Verified via `bun audit --audit-level=moderate`: **0 vulnerabilities across 664 packages**.
- Blocking security audit step enforced in `.github/workflows/ci.yml` (`bun audit --audit-level=moderate`, no `|| true` bypass).
