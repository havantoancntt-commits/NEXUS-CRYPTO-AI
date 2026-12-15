# REMAINING LIMITATIONS — NEXUS-CRYPTO-AI

In strict compliance with evidence-driven engineering honesty, the following capabilities remain unverified, unavailable from public feeds, or intentionally disabled in the current release:

1. **Primary ETF Creation/Redemption Net Flows (`UNAVAILABLE`)**:
   - Public Yahoo Finance chart feeds for `IBIT`, `FBTC`, and `ETHA` report **secondary-market** share prices, share volumes, and dollar volumes (`SUM(price * shareVolume)`). Primary issuer share creations/redemptions and primary Net Inflow/Outflow (`etfCreationRedemptionFlow`, `etfNetInflowOutflow`) remain explicitly marked **`UNAVAILABLE`** (`verified: false`, `null` amounts) unless a licensed issuer / Farside / SoSoValue feed is integrated.
2. **Live Cloudflare Deployment & Managed Bindings (`BLOCKED / NOT VERIFIED`)**:
   - `wrangler.toml` and `cloud/workers/*` compile cleanly (`tsc --noEmit`), build cleanly (`vite build`), and pass full stateful simulation (`cloud/workers/edgeZeroVps.test.ts`). Actual deployment via `wrangler deploy` against live Cloudflare KV (`NEXUS_CACHE_KV`) and Queues (`nexus-events-queue`) requires external Cloudflare credentials and was not executed from this local container.
3. **Live Neon / Supabase External PostgreSQL Execution (`BLOCKED / NOT VERIFIED`)**:
   - Migrations `001`–`007` (`db/migrationsManifest.ts`, `db/schema.sql`) and atomic PL/pgSQL RPCs (`nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`) are verified via mock/contract suites (`server/security.test.ts`, `cloud/workers/edgeZeroVps.test.ts`), while live remote `psql` execution against an external cloud DB was not performed here.
4. **Live Exchange Real-Money Execution (`INTENTIONALLY DISABLED`)**:
   - `LIVE_TRADING_ENABLED=false` and `ENABLE_LIVE_EXCHANGE_EXECUTION=false` default fail-closed; signed real-money exchange execution is unimplemented and returns `HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED`.
5. **Live Production Gemini Quota Calls (`NOT VERIFIED`)**:
   - Real external Google Gemini calls depend on provisioning a funded `GEMINI_API_KEY`; automated tests verify fail-closed Decision Gate & `LOCAL_QUANT_FALLBACK` behavior when unprovisioned or circuit-broken.
6. **Physical Android Hardware PWA Installation (`NOT VERIFIED`)**:
   - Verified in headless Chromium at desktop (`1440x900`) and mobile (`390x844`) viewports with Workbox precache output; physical Android Chrome APK/PWA install & OS background throttling tests require real device hardware.
