# CLOUDFLARE DEPLOYMENT GUIDE (Zero-VPS Production Setup)

## 1. Prerequisites

1. A Cloudflare account with **Workers** (and optional **KV** + **Queues**) enabled.
2. A Serverless PostgreSQL database supporting HTTP SQL:
   - **Recommended**: [Neon](https://neon.tech) (`NEON_HTTP_SQL_ENDPOINT` + `DATABASE_URL`).
   - **Alternative**: Supabase (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
3. Node.js 22+ and Wrangler CLI (`npx wrangler`).

---

## 2. Database Schema Provisioning

Apply migrations strictly in numerical order from `db/migrations/`:

```bash
psql "$DATABASE_URL" -f db/migrations/001_initial_core.sql
psql "$DATABASE_URL" -f db/migrations/002_session_metadata.sql
psql "$DATABASE_URL" -f db/migrations/003_risk_settings_and_rate_limits.sql
psql "$DATABASE_URL" -f db/migrations/004_covering_indexes.sql
```

To verify all tables exist cleanly:

```sql
SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
```

Expected tables: `nexus_audit_logs`, `nexus_debates`, `nexus_global_state`, `nexus_rate_limits`, `nexus_schema_migrations`, `nexus_sessions`, `nexus_signals`, `nexus_user_risk_settings`, `nexus_user_workspaces`, `nexus_users`.

---

## 3. Cloudflare KV & Queue Bindings

Create optional KV & Queue resources and paste their IDs into `wrangler.toml`:

```bash
npx wrangler kv namespace create NEXUS_CACHE_KV
npx wrangler queues create nexus-events-queue
```

Uncomment the `[[kv_namespaces]]`, `[[queues.producers]]`, and `[[queues.consumers]]` blocks in `wrangler.toml`.

---

## 4. Production Secrets

Set all mandatory secrets encrypted inside Cloudflare (never place secrets in `wrangler.toml` `[vars]` or git):

```bash
npx wrangler secret put SESSION_SECRET          # >= 32 random bytes
npx wrangler secret put NEON_HTTP_SQL_ENDPOINT  # e.g. https://<project>.neon.tech/sql
npx wrangler secret put DATABASE_URL            # postgres://...
npx wrangler secret put GEMINI_API_KEY          # Gemini API key for agents & decision gate
npx wrangler secret put ADMIN_CLAIM_PASSCODE    # Single-use admin setup passcode
```

Confirm safety defaults in `wrangler.toml`:
- `LIVE_TRADING_ENABLED = "false"`
- `ENABLE_LIVE_EXCHANGE_EXECUTION = "false"`
- `NEXUS_MAINTENANCE_MODE = "false"`
- `APP_URL = "https://<your-worker-domain>"`

---

## 5. Build & Deploy

```bash
npm run lint
npm test
npm run build
npx wrangler deploy
```

---

## 6. Post-Deploy Verification Checklist

> **Sandbox Notice**: Live Cloudflare deployment has **NOT** been executed inside this isolated sandbox. Run the commands below against your live domain after `wrangler deploy`:

```bash
# 1. Confirm Edge Worker & Neon SQL health
curl -fsS https://<your-worker-domain>/api/health/ready

# 2. Confirm fail-closed live trading lock
curl -i -X POST https://<your-worker-domain>/api/execution/live
# Expected: HTTP 501 LIVE_EXECUTION_NOT_IMPLEMENTED

# 3. Bootstrap first ADMIN account via UI or POST /api/auth/claim-admin
```
