-- NEXUS CRYPTO AI 2.0 — Normalized Domain Reference Schema
-- NOTE: For the active runtime `nexus_*` tables applied by Node and Cloudflare Edge (`nexus_users`, `nexus_sessions`,
-- `nexus_user_workspaces`, `nexus_user_risk_settings`, `nexus_signals`, `nexus_debates`, `nexus_audit_logs`,
-- `nexus_rate_limits`, `nexus_global_state`), run `/db/migrations/001_initial_core.sql` through `007_atomic_claim_admin_login_lock_and_checksums.sql`
-- (canonical source of truth: `/db/migrationsManifest.ts`).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'TRADER')) DEFAULT 'TRADER',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_active_admin ON users ((1)) WHERE role = 'ADMIN' AND is_active = TRUE;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_locale TEXT NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en', 'vi')),
  max_risk_per_trade_pct NUMERIC(5, 2) NOT NULL DEFAULT 1.50,
  max_daily_loss_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
  max_portfolio_drawdown_pct NUMERIC(5, 2) NOT NULL DEFAULT 15.00,
  max_total_exposure_ratio NUMERIC(6, 2) NOT NULL DEFAULT 3.00,
  default_leverage INTEGER NOT NULL DEFAULT 3 CHECK (default_leverage BETWEEN 1 AND 50),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exchange_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exchange_name TEXT NOT NULL CHECK (exchange_name IN ('BINANCE', 'BYBIT', 'OKX')),
  environment TEXT NOT NULL CHECK (environment IN ('PAPER', 'TESTNET', 'LIVE')) DEFAULT 'TESTNET',
  label TEXT NOT NULL,
  api_key_fingerprint TEXT NOT NULL,
  is_live_permitted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exchange_accounts_user ON exchange_accounts(user_id);

CREATE TABLE IF NOT EXISTS portfolios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  account_equity_usd NUMERIC(18, 2) NOT NULL DEFAULT 100000.00,
  paper_balance_usd NUMERIC(18, 2) NOT NULL DEFAULT 10000.00,
  paper_initial_balance_usd NUMERIC(18, 2) NOT NULL DEFAULT 10000.00,
  paper_realized_pnl_usd NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
  paper_total_fees_usd NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  quantity NUMERIC(24, 8) NOT NULL CHECK (quantity > 0),
  entry_price NUMERIC(24, 8) NOT NULL CHECK (entry_price > 0),
  stop_loss NUMERIC(24, 8),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_positions_user_symbol ON positions(user_id, symbol);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT,
  execution_stage TEXT NOT NULL CHECK (execution_stage IN ('PAPER_SIMULATION', 'EXCHANGE_TESTNET_DRY_RUN', 'LIVE_EXECUTION')),
  exchange_name TEXT NOT NULL DEFAULT 'BINANCE',
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('LONG', 'SHORT')),
  order_type TEXT NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT')) DEFAULT 'MARKET',
  entry_price NUMERIC(24, 8) NOT NULL CHECK (entry_price > 0),
  stop_loss NUMERIC(24, 8) NOT NULL CHECK (stop_loss > 0),
  take_profit NUMERIC(24, 8) NOT NULL CHECK (take_profit > 0),
  margin_usd NUMERIC(18, 2) NOT NULL CHECK (margin_usd > 0),
  leverage INTEGER NOT NULL CHECK (leverage BETWEEN 1 AND 50),
  liquidation_price NUMERIC(24, 8) NOT NULL CHECK (liquidation_price > 0),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'OPEN', 'CLOSED', 'CANCELLED', 'REJECTED')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_user_status ON orders(user_id, status);

CREATE TABLE IF NOT EXISTS trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('LONG', 'SHORT')),
  entry_price NUMERIC(24, 8) NOT NULL,
  exit_price NUMERIC(24, 8) NOT NULL,
  quantity NUMERIC(24, 8) NOT NULL,
  realized_pnl_usd NUMERIC(18, 4) NOT NULL,
  fee_usd NUMERIC(18, 4) NOT NULL DEFAULT 0,
  close_reason TEXT NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trades_user_executed ON trades(user_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('LONG', 'SHORT', 'NEUTRAL')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'WIN', 'LOSS', 'EXPIRED', 'CANCELLED')),
  confidence NUMERIC(5, 2) NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  entry_price NUMERIC(24, 8) NOT NULL,
  stop_loss NUMERIC(24, 8) NOT NULL,
  take_profit_1 NUMERIC(24, 8) NOT NULL,
  take_profit_2 NUMERIC(24, 8) NOT NULL,
  risk_reward NUMERIC(6, 2) NOT NULL,
  data_quality_status TEXT NOT NULL DEFAULT 'FRESH',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_signals_symbol_status ON signals(symbol, status, created_at DESC);

CREATE TABLE IF NOT EXISTS signal_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id UUID NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  trigger_price NUMERIC(24, 8),
  reason TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_signal_history_signal ON signal_history(signal_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS agent_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  consensus_bias TEXT NOT NULL CHECK (consensus_bias IN ('BULLISH', 'BEARISH', 'NEUTRAL')),
  consensus_confidence NUMERIC(5, 2) NOT NULL,
  final_verdict JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_symbol ON agent_sessions(symbol, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  agent_role TEXT NOT NULL,
  stage_order INTEGER NOT NULL,
  stance TEXT NOT NULL CHECK (stance IN ('BULLISH', 'BEARISH', 'NEUTRAL')),
  confidence NUMERIC(5, 2) NOT NULL,
  execution_ms INTEGER NOT NULL DEFAULT 0,
  data_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  structured_output JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, stage_order);

CREATE TABLE IF NOT EXISTS market_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol TEXT NOT NULL,
  primary_exchange TEXT NOT NULL,
  spot_price NUMERIC(24, 8) NOT NULL,
  futures_price NUMERIC(24, 8),
  funding_rate NUMERIC(12, 8),
  open_interest_usd NUMERIC(24, 2),
  data_quality_score INTEGER NOT NULL CHECK (data_quality_score BETWEEN 0 AND 100),
  freshness_status TEXT NOT NULL CHECK (freshness_status IN ('FRESH', 'STALE', 'ERROR')),
  snapshot_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_market_snapshots_symbol ON market_snapshots(symbol, captured_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alerts_user_ack ON alerts(user_id, is_acknowledged, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ALLOWED', 'DENIED', 'ERROR')),
  ip_address TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_time ON audit_logs(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS backtest_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  strategy_name TEXT NOT NULL,
  config_payload JSONB NOT NULL,
  summary_metrics JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_backtest_results_user ON backtest_results(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checksum TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS user_workspaces (
  user_id TEXT PRIMARY KEY,
  workspace_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_global_state (
  state_key TEXT PRIMARY KEY,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

