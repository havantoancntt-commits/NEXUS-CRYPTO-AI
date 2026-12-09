# Security Architecture & Controls

## 1. Authentication, Session Signing & Fail-Closed Production Boot

- **Password Hashing**: Salted `crypto.scrypt` with timing-safe verification (`crypto.timingSafeEqual`) and dummy constant-time hash checks for missing users (`server/securityCore.ts`).
- **Session Tokens**: HMAC-SHA256 signed tokens (`sid`, `uid`, `role`, `iat`, `exp`) tracked in server-side `sessionsById` and persisted to `nexus_sessions` with metadata (`last_active_at`, `ip_prefix`, `user_agent_summary`).
- **Fail-Closed Secret Enforcement**: `validateSecurityConfiguration()` blocks production startup (`NODE_ENV=production`) unless `SESSION_SECRET` is configured (`>= 32` chars; minimum `16`).
- **Token Lifecycle**: Supports HttpOnly cookies (`SameSite=Lax`, CSRF header check via `X-Requested-With` + Origin/Host verification), memory-only Bearer headers (`src/utils/api.ts`), active session refresh (`POST /api/auth/refresh`), password rotation revoking all active sessions, and automatic Postgres pruning of logged-out/revoked sessions.

## 2. Authorization & Multi-Tenant Isolation

- First-run Admin Claim (`POST /api/auth/claim-admin`) locks permanently once any Admin account exists.
- Public registration (`POST /api/auth/register`) downgrades any supplied `requestedRole` strictly to `TRADER`.
- All private portfolio, paper trading, alert acknowledgment, global alert dismissal, risk settings (`GET/POST /api/risk/settings`), and pre-trade execution routes scope state strictly to `req.user.id`.
- Admin-only operations (`Kill Switch`, user suspension, full audit log listing) enforce `requireRole('ADMIN')`.

## 3. Input Validation, Rate Limiting & Headers

- Symbol validation (`sanitizeSymbol`), email validation, control-character/HTML stripping (`sanitizeText`), and deep recursive removal of `__proto__`, `constructor`, `prototype`, and `$`-prefixed Mongo-style keys (`stripPrototypeKeys`).
- Sliding-window rate limiters for auth, API reads/mutations, and heavy AI routes.
- Security response headers omit `'unsafe-eval'` from `Content-Security-Policy` and set `X-Content-Type-Options: nosniff` and strict `Referrer-Policy`.

## 4. Dependency Audit Summary

- Verified via `bun audit`: `0` runtime production dependency vulnerabilities (`react`, `express`, `pg`, `@google/genai`, `d3`, `recharts`).
- Transitive dev-only advisory under `vite-plugin-pwa > workbox-build > glob > cross-spawn` affects build tooling only and does not execute in browser or API runtime.
