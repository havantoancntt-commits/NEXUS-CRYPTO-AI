# Rollback Guide (Worker, Frontend & Database)

## 1. Cloudflare Worker & Assets Rollback (Zero-Downtime)

Cloudflare Workers keeps immutable versioned deployments. To revert immediately to the previous healthy Worker + `./dist` PWA bundle:

```bash
# 1. List recent Worker deployments
npx wrangler deployments list

# 2. Roll back traffic to a specific prior version ID
npx wrangler rollback <VERSION_ID>

# 3. Verify readiness after rollback
curl -fsS https://<your-domain>/api/health/ready
```

Alternatively, redeploy a known-good Git commit:

```bash
git checkout <GOOD_COMMIT_SHA>
npm ci && npm run build && npx wrangler deploy
```

## 2. Database Migration Rollback

> **Warning**: Rolling back schema tables (`001` down script) destroys user accounts, sessions, paper trading ledgers, and audit logs. Take a Neon branch snapshot or Supabase `pg_dump` before any destructive rollback.

### Selective Rollback of Recent Migrations (`006` / `005`)

To revert only the latest hardening objects (`nexus_consume_rate_limit` RPC and single-admin partial unique index) while keeping all user data intact:

```sql
DROP FUNCTION IF EXISTS nexus_consume_rate_limit(TEXT, BIGINT, BIGINT, INTEGER);
DROP INDEX IF EXISTS idx_nexus_users_single_active_admin;
DELETE FROM schema_migrations WHERE version IN (
  '006_atomic_rate_limit_and_bootstrap_lock',
  '005_single_active_admin_and_atomic_guards'
);
```

### Full Disaster Schema Reset

Refer strictly to `/db/migrations/down/rollback_all.sql` (ordered cleanly from `006` down to `001`):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/down/rollback_all.sql
```

## 3. Client PWA Cache Invalidation

Workbox (`vite-plugin-pwa`) uses `cleanupOutdatedCaches: true` and excludes all `/api/*` routes via `NetworkOnly`. After rolling back a broken frontend release, redeploying a valid build automatically replaces precached chunks on users' next navigation without stale API state.
