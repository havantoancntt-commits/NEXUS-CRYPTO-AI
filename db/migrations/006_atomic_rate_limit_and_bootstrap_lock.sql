CREATE OR REPLACE FUNCTION nexus_consume_rate_limit(
  p_bucket_key TEXT,
  p_now BIGINT,
  p_window_ms BIGINT,
  p_max_requests INTEGER
)
RETURNS TABLE (allowed BOOLEAN, timestamps JSONB)
LANGUAGE plpgsql
AS $$
DECLARE
  v_cutoff BIGINT := p_now - p_window_ms;
  v_recent JSONB;
  v_allowed BOOLEAN;
  v_next JSONB;
BEGIN
  INSERT INTO nexus_rate_limits (bucket_key, timestamps, locked_until, failures, updated_at)
  VALUES (p_bucket_key, '[]'::jsonb, 0, 0, NOW())
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT COALESCE(
    (
      SELECT jsonb_agg(elem::bigint)
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(rl.timestamps) = 'array' THEN rl.timestamps ELSE '[]'::jsonb END
      ) AS elem
      WHERE elem::bigint > v_cutoff
    ),
    '[]'::jsonb
  )
  INTO v_recent
  FROM nexus_rate_limits rl
  WHERE rl.bucket_key = p_bucket_key
  FOR UPDATE;

  v_allowed := jsonb_array_length(v_recent) < p_max_requests;
  v_next := CASE WHEN v_allowed THEN (v_recent || jsonb_build_array(p_now)) ELSE v_recent END;

  UPDATE nexus_rate_limits
  SET timestamps = v_next,
      updated_at = NOW()
  WHERE bucket_key = p_bucket_key;

  RETURN QUERY SELECT v_allowed, v_next;
END;
$$;
