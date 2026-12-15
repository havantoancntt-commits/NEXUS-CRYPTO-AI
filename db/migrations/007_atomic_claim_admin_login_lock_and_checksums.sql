-- Single Source of Truth synced with db/migrationsManifest.ts (007_atomic_claim_admin_login_lock_and_checksums)
ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT;

CREATE OR REPLACE FUNCTION nexus_record_login_failure(
  p_bucket_key TEXT,
  p_now BIGINT,
  p_window_ms BIGINT,
  p_max_attempts INTEGER,
  p_lockout_ms BIGINT
)
RETURNS TABLE (locked_until BIGINT, failures INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
  v_cutoff BIGINT := p_now - p_window_ms;
  v_recent JSONB;
  v_prev_locked BIGINT;
  v_failures INTEGER;
  v_next_locked BIGINT;
BEGIN
  INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
  VALUES (p_bucket_key, '[]'::jsonb, 0, 0, NOW())
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(elem::bigint)
        FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(rl.timestamps) = 'array' THEN rl.timestamps ELSE '[]'::jsonb END
        ) AS elem
        WHERE elem::bigint > v_cutoff
      ),
      '[]'::jsonb
    ) || jsonb_build_array(p_now),
    COALESCE(rl.locked_until, 0)
  INTO v_recent, v_prev_locked
  FROM nexus_rate_limits rl
  WHERE rl.bucket_key = p_bucket_key
  FOR UPDATE;

  v_failures := jsonb_array_length(v_recent);
  v_next_locked := CASE
    WHEN v_failures >= p_max_attempts THEN GREATEST(v_prev_locked, p_now + p_lockout_ms)
    ELSE v_prev_locked
  END;

  UPDATE nexus_rate_limits
  SET timestamps = v_recent,
      locked_until = v_next_locked,
      failures = v_failures,
      updated_at = NOW()
  WHERE bucket_key = p_bucket_key;

  RETURN QUERY SELECT v_next_locked, v_failures;
END;
$$;

CREATE OR REPLACE FUNCTION nexus_claim_admin_bootstrap(
  p_user_id TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_password_hash TEXT,
  p_created_at TIMESTAMPTZ,
  p_now BIGINT
)
RETURNS TABLE (claimed BOOLEAN, conflict BOOLEAN, admin_already_exists BOOLEAN, reason TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_locked BOOLEAN := FALSE;
  v_has_admin BOOLEAN := FALSE;
  v_email_exists BOOLEAN := FALSE;
  v_clean_email TEXT := LOWER(TRIM(p_email));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('nexus_admin_bootstrap_lock'));

  INSERT INTO nexus_global_state (state_key, payload, updated_at)
  VALUES ('admin_bootstrap_lock', '{"locked":false}'::jsonb, NOW())
  ON CONFLICT (state_key) DO NOTHING;

  SELECT COALESCE((payload->>'locked')::boolean, FALSE)
  INTO v_locked
  FROM nexus_global_state
  WHERE state_key = 'admin_bootstrap_lock'
  FOR UPDATE;

  SELECT EXISTS (
    SELECT 1 FROM nexus_users WHERE role = 'ADMIN' AND is_active = TRUE
  ) INTO v_has_admin;

  IF v_locked OR v_has_admin THEN
    RETURN QUERY SELECT FALSE, TRUE, TRUE, 'Administrator bootstrap is unavailable or already completed.';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM nexus_users WHERE LOWER(email) = v_clean_email
  ) INTO v_email_exists;

  IF v_email_exists THEN
    RETURN QUERY SELECT FALSE, TRUE, FALSE, 'Administrator bootstrap cannot be completed for the supplied credentials.';
    RETURN;
  END IF;

  INSERT INTO nexus_users (id, email, display_name, password_hash, role, is_active, created_at, updated_at)
  VALUES (p_user_id, v_clean_email, p_display_name, p_password_hash, 'ADMIN', TRUE, p_created_at, NOW());

  UPDATE nexus_global_state
  SET payload = jsonb_build_object(
        'locked', TRUE,
        'claimedAt', p_now,
        'adminUserId', p_user_id
      ),
      updated_at = NOW()
  WHERE state_key = 'admin_bootstrap_lock';

  RETURN QUERY SELECT TRUE, FALSE, FALSE, 'OK';
EXCEPTION
  WHEN unique_violation THEN
    SELECT EXISTS (
      SELECT 1 FROM nexus_users WHERE role = 'ADMIN' AND is_active = TRUE
    ) INTO v_has_admin;
    RETURN QUERY SELECT
      FALSE,
      TRUE,
      v_has_admin,
      CASE WHEN v_has_admin
        THEN 'Administrator bootstrap is unavailable or already completed.'
        ELSE 'Administrator bootstrap cannot be completed for the supplied credentials.'
      END;
END;
$$;
