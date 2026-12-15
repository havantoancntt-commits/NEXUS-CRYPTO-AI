# Production Operations Runbook

## 1. Health & Readiness Endpoints

- **Liveness**: `GET /api/health/live` — Lightweight process check (`200`), remains open during maintenance mode.
- **Readiness**: `GET /api/health/ready` — Verifies PostgreSQL HTTP ping, `SESSION_SECRET` strength (`>= 16` chars when DB configured), and non-secret capability flags (`diagnostics`). Returns `503 DEGRADED` if DB is unreachable or `SESSION_SECRET` is weak/missing.
- **Market Consensus & Quality**: `GET /api/market/overview` — Monitor `dataQuality.status` (`FRESH`, `STALE`, `ERROR`) and active exchanges (`Binance`, `Bybit`, `OKX`).

## 2. Emergency Procedures

### Activate Global Trading Kill Switch (No Redeploy Required)
1. Sign in as `ADMIN` and open **Security & Operations** or call:
   ```bash
   curl -X POST https://<your-domain>/api/risk/kill-switch \
     -H "Authorization: Bearer <ADMIN_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"enabled": true, "reason": "Emergency market halt"}'
   ```
2. Effect: Immediately blocks all paper/execution mutations with `HTTP 423 Locked` while preserving read-only market telemetry.

### Enable Maintenance Mode (Full Non-Health API Pause)
1. Update Cloudflare Worker secret/var `NEXUS_MAINTENANCE_MODE = "true"` (`npx wrangler deploy` or dashboard toggle).
2. All routes except `/api/health/live` return `HTTP 503` (`operationalState: "MAINTENANCE"`).

### Force Global Session Revocation
- **Single user other devices**: `POST /api/auth/sessions/revoke-others`.
- **Suspend compromised account**: `POST /api/security/users/:id/status` with `{"isActive": false}` (`ADMIN` only); active tokens fail immediately on the next DB check in `findActiveEdgeSessionWithUser`.
- **Rotate global signing secret**: Update `SESSION_SECRET` via `npx wrangler secret put SESSION_SECRET` (invalidates all active cookies/Bearer tokens across all isolates instantly).

## 3. Incident Triage Matrix

| Symptom | Check | Immediate Action |
|---|---|---|
| `503 PERSISTENCE_UNAVAILABLE` on `/api/auth/*` or trading routes | `GET /api/health/ready` `storage.dbError` & `diagnostics.sessionSecretValid` | Verify Neon/Supabase endpoint health, confirm migrations `001`–`007` (including `nexus_consume_rate_limit`, `nexus_record_login_failure`, `nexus_claim_admin_bootstrap`, and checksum verification), check `SESSION_SECRET`. |
| `429 RATE_LIMITED` spike | Inspect `nexus_rate_limits` & `Retry-After` headers; `nexus_audit_logs` `AUTH_CLAIM_ADMIN_DENIED` | Verify normal client IP forwarding (`CF-Connecting-IP`); legitimate users recover automatically after window expiry. |
| `STALE` / `CACHE_HYDRATED` market banner | Check `sourcesHealth` in `/api/bootstrap` or `/api/market/overview` | Upstream exchange outage detected; Risk Gate & Paper Trading automatically refuse trades until fresh consensus resumes. |
| Queue Dead-Letter events | Inspect `edge_dead_letter_queue` in `nexus_global_state` | Review failed payload reason and `attempts` count after fixing downstream DB/network outage. |
| Gemini AI unavailable | `decisionGate.available === false` or `aiEngine === 'LOCAL_QUANT_FALLBACK'` | Confirm `GEMINI_API_KEY` secret; deterministic 15-Agent quantitative scoring continues without outage. |
