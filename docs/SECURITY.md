# Security Architecture & Controls

## 1. Authentication, Session Signing & Fail-Closed Production Boot

- **Password Hashing**: Salted `crypto.scrypt` with timing-safe verification (`crypto.timingSafeEqual`) and dummy constant-time hash checks for missing users (`server/securityCore.ts`).
- **Session Tokens**: HMAC-SHA256 signed tokens (`sid`, `uid`, `role`, `iat`, `exp`) tracked in server-side `sessionsById` and persisted to `nexus_sessions` with metadata (`last_active_at`, `ip_prefix`, `user_agent_summary`).
- **Fail-Closed Secret Enforcement**: `validateSecurityConfiguration()` blocks production startup (`NODE_ENV=production`) unless `SESSION_SECRET` is configured (`>= 32` chars; minimum `16`).
- **Token Lifecycle**: Emits HttpOnly cookies (`HttpOnly; Secure; SameSite=None; Partitioned` for iframe + standalone PWA compatibility) paired with anti-CSRF validation (`X-Requested-With: XMLHttpRequest` + strict `Origin`/`Host`/`Referer` allowlist), memory-only Bearer headers (`src/utils/api.ts`), active session refresh (`POST /api/auth/refresh`), password rotation revoking all active sessions, and automatic Postgres pruning of logged-out/revoked sessions.

## 2. Authorization & Multi-Tenant Isolation

- First-run Admin Claim (`POST /api/auth/claim-admin`) locks permanently once any Admin account exists.
- Public registration (`POST /api/auth/register`) downgrades any supplied `requestedRole` strictly to `TRADER`.
- All private portfolio, paper trading, alert acknowledgment, global alert dismissal, risk settings (`GET/POST /api/risk/settings`), and pre-trade execution routes scope state strictly to `req.user.id` inside `withUserExecutionLock(userId, ...)`.
- Admin-only operations (`Kill Switch`, user suspension, full audit log listing) enforce `requireRole('ADMIN')`.

## 3. Execution & Market Integrity Safeguards

- **Live Execution Fail-Closed Gate**: `LIVE_TRADING_ENABLED` defaults to `false` across `.env.example`, `cloud/wrangler.toml.example`, and `server/exchangeExecutionService.ts`. Signed live exchange connectors are intentionally not implemented (`liveConnectorImplemented: false`), and every status payload surfaces explicit `LIVE EXECUTION NOT IMPLEMENTED` / `liveReadinessState` (`LOCKED | CONFIGURED | PREFLIGHT_READY`) diagnostics without synthetic armed states.
- **Data Quality Gate**: Pre-trade preview and paper order placement (`POST /api/paper-trading/order`) reject `STALE`, `ERROR`, and integrity-unverified feeds (`HTTP 422`).
- **Transport & Durability**: Remote PostgreSQL connections enforce strict TLS (`rejectUnauthorized: true`) with optional custom CA pinning (`DATABASE_SSL_CA` / `DATABASE_SSL_CA_FILE`), and production mutations fail closed (`503 PERSISTENCE_UNAVAILABLE`) when managed DB connectivity is absent unless `ALLOW_EPHEMERAL_PRODUCTION_STORAGE=true`.

## 4. Input Validation, Rate Limiting & Headers

- Symbol validation (`sanitizeSymbol`), email validation, control-character/HTML stripping (`sanitizeText`), and deep recursive removal of `__proto__`, `constructor`, `prototype`, and `$`-prefixed keys (`stripPrototypeKeys`).
- Sliding-window rate limiters for auth, API reads/mutations, and heavy AI routes.
- Security response headers omit `'unsafe-eval'` from `Content-Security-Policy` and enforce `X-Content-Type-Options: nosniff` and strict `Referrer-Policy`.

## 5. Dependency Audit Summary

- Verified via `bun audit --audit-level=moderate`: **0 vulnerabilities** across 664 installed packages (including build/PWA transitive dependencies enforced via `overrides` in `package.json`).
- CI workflow (`/.github/workflows/ci.yml`) runs blocking `bun audit --audit-level=moderate` on every push and pull request.
