# REMAINING LIMITATIONS — NEXUS-CRYPTO-AI

In strict compliance with evidence-driven engineering honesty, the following capabilities remain unverified or intentionally disabled in this sandbox / current release:

1. **Live Cloudflare Deployment & Managed Bindings (`NOT VERIFIED`)**:
   - `wrangler.toml` and `cloud/workers/*` have been compiled (`tsc --noEmit`), bundled (`vite build`), and tested against an in-memory stateful Neon HTTP SQL + Exchange simulator (`cloud/workers/edgeZeroVps.test.ts`). Actual deployment via `wrangler deploy` against Cloudflare's network, live KV (`NEXUS_CACHE_KV`), and live Queues (`nexus-events-queue`) requires external Cloudflare credentials and was **not** executed here.
2. **Live Neon / External PostgreSQL Connection (`NOT VERIFIED`)**:
   - Running `db/migrations/001..004.sql` against a live hosted Neon/Supabase instance and verifying remote TLS certificate chains over the internet was **not** executed in this sandbox.
3. **Live Exchange Real-Money Execution (`INTENTIONALLY DISABLED`)**:
   - `LIVE_TRADING_ENABLED=false` and `/api/execution/live*` permanently return `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`. No signed real-money exchange execution connector is enabled.
4. **Live Gemini API Responses (`NOT VERIFIED`)**:
   - Real external network calls to Google Gemini endpoints (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-decision-1`) depend on provisioning a funded `GEMINI_API_KEY`; sandbox suites validated fallback behavior (`LOCAL_QUANT_FALLBACK` & Decision Gate fail-closed).
5. **Lockfile Audit in Sandbox (`ENOLOCK`)**:
   - `npm audit --omit=dev` reported `ENOLOCK` because no `package-lock.json` is committed in the repository directory; CI should commit/verify a lockfile (`package-lock.json` or `bun.lock`) so dependency audits gate builds cleanly.
6. **Physical Android Hardware PWA Installation (`NOT VERIFIED`)**:
   - Verified in headless Chromium at `390x844` mobile viewport and Workbox build (`67` entries); installing onto a physical Android Chrome browser over HTTPS and testing OS-level network sleep/wake cycles was not performed.
