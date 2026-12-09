-- Migration 002: Per-User Risk Settings & Distributed Rate-Limit / Recovery Metadata
-- Enables isolated per-user trading risk guardrails, UTC daily PnL tracking, and serverless rate-limit parity

CREATE TABLE IF NOT EXISTS nexus_user_risk_settings (
  user_id TEXT PRIMARY KEY REFERENCES nexus_users(id) ON DELETE CASCADE,
  max_risk_per_trade_pct NUMERIC(5, 2) NOT NULL DEFAULT 2.00 CHECK (max_risk_per_trade_pct BETWEEN 0.10 AND 10.00),
  max_daily_loss_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00 CHECK (max_daily_loss_pct BETWEEN 0.50 AND 50.00),
  max_portfolio_drawdown_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00 CHECK (max_portfolio_drawdown_pct BETWEEN 1.00 AND 80.00),
  max_total_exposure_ratio NUMERIC(6, 2) NOT NULL DEFAULT 3.00 CHECK (max_total_exposure_ratio BETWEEN 0.50 AND 20.00),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nexus_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  timestamps JSONB NOT NULL DEFAULT '[]'::jsonb,
  locked_until BIGINT NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_nexus_rate_limits_updated ON nexus_rate_limits(updated_at);
