import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Lock,
  Power,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';
import { AuthUserProfile } from './AuthSecurityModal';

interface KillSwitchState {
  enabled: boolean;
  reason: string;
  updatedBy: string | null;
  updatedAt: string | null;
  maxDailyLossPct: number;
  maxPortfolioDrawdownPct: number;
  maxTotalExposureRatio: number;
}

interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorEmail: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
  details?: string;
}

interface ExecutionPreviewOutput {
  approved: boolean;
  effectiveStage: string;
  exchangeEndpoint: string;
  notionalUsd: number;
  riskUsd: number;
  riskPctOfEquity: number;
  rewardToRisk: number;
  projectedExposureRatio: number;
  payloadDigest: string;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  rejectionReason?: string;
  simulatedOrderReceipt: {
    clientOrderId: string;
    exchange: string;
    symbol: string;
    quantity: number;
    mode: string;
  } | null;
}

interface GovernanceExecutionPanelProps {
  currentUser: AuthUserProfile | null;
  priceMap: Record<string, number>;
  onOpenAuthModal: () => void;
}

export const GovernanceExecutionPanel: React.FC<GovernanceExecutionPanelProps> = ({
  currentUser,
  priceMap,
  onOpenAuthModal,
}) => {
  const { t } = useLocale();
  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);
  const [storageStatus, setStorageStatus] = useState<{
    adapterMode: string;
    isDurableProductionDb: boolean;
    schemaFile: string;
    dbError?: string | null;
    warning?: string | null;
  } | null>(null);
  const [execStatus, setExecStatus] = useState<{
    stages: Array<{ stage: string; status: string; description: string }>;
    liveExecutionEnabled: boolean;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [ksReason, setKsReason] = useState('Manual institutional risk pause');
  const [togglingKs, setTogglingKs] = useState(false);

  // Stage 2 Pre-Trade Testnet Dry-Run form
  const [simExchange, setSimExchange] = useState<'BINANCE' | 'BYBIT' | 'OKX'>('BINANCE');
  const [simSymbol, setSimSymbol] = useState('BTCUSDT');
  const [simSide, setSimSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [simStage, setSimStage] = useState<'EXCHANGE_TESTNET_DRY_RUN' | 'LIVE_EXECUTION_LOCKED'>(
    'EXCHANGE_TESTNET_DRY_RUN'
  );
  const [simMargin, setSimMargin] = useState(500);
  const [simLeverage, setSimLeverage] = useState(3);
  const [simResult, setSimResult] = useState<ExecutionPreviewOutput | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  const loadGovernance = useCallback(async () => {
    try {
      const [ksRes, stRes, exRes] = await Promise.all([
        fetchJsonSafe<{ killSwitch: KillSwitchState }>('/api/risk/kill-switch'),
        fetchJsonSafe<{
          adapterMode: string;
          isDurableProductionDb: boolean;
          schemaFile: string;
          dbError?: string | null;
          warning?: string | null;
        }>('/api/storage/status'),
        fetchJsonSafe<{
          stages: Array<{ stage: string; status: string; description: string }>;
          liveExecutionEnabled: boolean;
        }>('/api/execution/status'),
      ]);
      setKillSwitch(ksRes.killSwitch);
      setStorageStatus(stRes);
      setExecStatus(exRes);

      if (currentUser) {
        const logsRes = await fetchJsonSafe<{ logs: AuditLogEntry[] }>(
          '/api/security/audit-logs?limit=25'
        );
        setAuditLogs(logsRes.logs || []);
      } else {
        setAuditLogs([]);
      }
    } catch {
      // keep existing view on transient poll error
    }
  }, [currentUser]);

  useEffect(() => {
    void loadGovernance();
  }, [loadGovernance]);

  const handleToggleKillSwitch = async () => {
    if (!currentUser) {
      onOpenAuthModal();
      return;
    }
    setTogglingKs(true);
    setPanelError(null);
    try {
      const nextEnabled = !(killSwitch?.enabled ?? false);
      const res = await fetchJsonSafe<{ killSwitch: KillSwitchState }>(
        '/api/risk/kill-switch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: nextEnabled, reason: ksReason }),
        },
        t('Không thể cập nhật Kill Switch', 'Failed to toggle Kill Switch')
      );
      setKillSwitch(res.killSwitch);
      await loadGovernance();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Kill Switch error');
    } finally {
      setTogglingKs(false);
    }
  };

  const handlePreviewExecution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onOpenAuthModal();
      return;
    }
    setSimLoading(true);
    setPanelError(null);
    try {
      const refPrice = priceMap[simSymbol] || 60000;
      const stopLoss = simSide === 'LONG' ? refPrice * 0.985 : refPrice * 1.015;
      const takeProfit = simSide === 'LONG' ? refPrice * 1.035 : refPrice * 0.965;
      const res = await fetchJsonSafe<ExecutionPreviewOutput>(
        '/api/execution/preview',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `sim-${Date.now()}`,
          },
          body: JSON.stringify({
            exchange: simExchange,
            symbol: simSymbol,
            side: simSide,
            orderType: 'MARKET',
            entryPrice: refPrice,
            stopLoss: Number(stopLoss.toFixed(4)),
            takeProfit: Number(takeProfit.toFixed(4)),
            marginUsd: simMargin,
            leverage: simLeverage,
            requestedStage: simStage,
          }),
        },
        t('Không thể chạy kiểm tra trước lệnh', 'Pre-trade verification failed')
      );
      setSimResult(res);
      await loadGovernance();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Execution simulation error');
    } finally {
      setSimLoading(false);
    }
  };

  return (
    <div data-testid="governance-execution-panel" className="space-y-4 text-xs">
      {panelError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/25 p-3 text-rose-200">
          {panelError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Global Emergency Kill Switch & Risk Caps */}
        <div className="lg:col-span-6 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <Power className={`w-4 h-4 ${killSwitch?.enabled ? 'text-rose-400' : 'text-emerald-400'}`} />
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Công tắc Ngắt Khẩn cấp Toàn cục (Kill Switch)', 'Global Emergency Kill Switch')}
              </h3>
            </div>
            <span
              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                killSwitch?.enabled
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {killSwitch?.enabled ? 'HALTED' : 'ARMED / NORMAL'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
              <div className="text-[10px] text-stone-400 font-sans">{t('Lỗ ngày tối đa', 'Max Daily Loss')}</div>
              <div className="mt-0.5 font-bold text-stone-100">{killSwitch?.maxDailyLossPct ?? 5}%</div>
            </div>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
              <div className="text-[10px] text-stone-400 font-sans">{t('Sụt giảm tối đa', 'Max Drawdown')}</div>
              <div className="mt-0.5 font-bold text-stone-100">{killSwitch?.maxPortfolioDrawdownPct ?? 15}%</div>
            </div>
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5">
              <div className="text-[10px] text-stone-400 font-sans">{t('Trần Exposure', 'Max Exposure')}</div>
              <div className="mt-0.5 font-bold text-amber-300">{killSwitch?.maxTotalExposureRatio ?? 3}x</div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={ksReason}
              onChange={(e) => setKsReason(e.target.value)}
              placeholder={t('Lý do ngắt/mở giao dịch...', 'Kill switch reason...')}
              className="flex-1 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[38px]"
            />
            <button
              type="button"
              onClick={handleToggleKillSwitch}
              disabled={togglingKs || (currentUser !== null && currentUser.role !== 'ADMIN')}
              data-testid="kill-switch-toggle-btn"
              className={`rounded-lg px-3.5 py-2 font-semibold whitespace-nowrap min-h-[38px] disabled:opacity-50 ${
                killSwitch?.enabled
                  ? 'border border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
                  : 'border border-rose-500/40 bg-rose-500/20 text-rose-200'
              }`}
            >
              {!currentUser
                ? t('Đăng nhập Admin để điều khiển', 'Sign In Admin to Control')
                : currentUser.role !== 'ADMIN'
                ? t('Chỉ dành cho ADMIN', 'ADMIN Role Required')
                : killSwitch?.enabled
                ? t('Mở khóa Hệ thống', 'Resume Trading')
                : t('Kích hoạt Ngắt Khẩn cấp', 'Engage Kill Switch')}
            </button>
          </div>
        </div>

        {/* Storage Core Adapter Honesty & Architecture */}
        <div className="lg:col-span-6 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-stone-100">
                {t('Kiến trúc Lưu trữ & Cô lập Dữ liệu', 'Database Core & Tenant Isolation')}
              </h3>
            </div>
            <span
              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                storageStatus?.isDurableProductionDb
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
              }`}
            >
              {storageStatus?.adapterMode || 'FILESYSTEM_EPHEMERAL'}
            </span>
          </div>

          <p className="text-stone-300 leading-relaxed">
            {storageStatus?.warning ||
              t(
                'Đã cấu hình kết nối PostgreSQL/Supabase bền vững với phân tách hoàn toàn theo tài khoản.',
                'Configured for durable PostgreSQL/Supabase persistence with strict user-level isolation.'
              )}
          </p>
          {storageStatus?.dbError && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-950/20 px-2.5 py-2 font-mono text-[11px] text-rose-200">
              DB Error: {storageStatus.dbError}
            </div>
          )}

          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5 font-mono text-[11px] text-stone-400 flex items-center justify-between">
            <span>SQL Migration Blueprint</span>
            <span className="text-amber-300">{storageStatus?.schemaFile || 'db/schema.sql'} (19 tables)</span>
          </div>
        </div>
      </div>

      {/* Staged Exchange Execution Boundary & Pre-Trade Dry-Run */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2.5">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-stone-100">
              {t('Kiến trúc Thực thi Giao dịch 3 Tầng (Fail-Closed)', '3-Stage Guarded Exchange Execution Architecture')}
            </h3>
          </div>
          <span className="font-mono text-[11px] text-stone-400">
            Live Funds: {execStatus?.liveExecutionEnabled ? 'ENABLED' : 'LOCKED (FAIL-CLOSED)'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(execStatus?.stages || []).map((st) => (
            <div key={st.stage} className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-stone-200 text-[11px]">{st.stage}</span>
                <span
                  className={`font-mono text-[10px] font-bold ${
                    st.status === 'ACTIVE' || st.status === 'READY'
                      ? 'text-emerald-400'
                      : st.status === 'LOCKED'
                      ? 'text-amber-300'
                      : 'text-rose-400'
                  }`}
                >
                  {st.status}
                </span>
              </div>
              <p className="text-[11px] text-stone-400 leading-relaxed">{st.description}</p>
            </div>
          ))}
        </div>

        <form onSubmit={handlePreviewExecution} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 pt-1">
          <select
            aria-label="Exchange"
            value={simExchange}
            onChange={(e) => setSimExchange(e.target.value as 'BINANCE' | 'BYBIT' | 'OKX')}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 text-stone-100 min-h-[38px]"
          >
            <option value="BINANCE">Binance Futures</option>
            <option value="BYBIT">Bybit V5</option>
            <option value="OKX">OKX V5</option>
          </select>
          <select
            aria-label="Symbol"
            value={simSymbol}
            onChange={(e) => setSimSymbol(e.target.value)}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 text-stone-100 min-h-[38px]"
          >
            {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="Side"
            value={simSide}
            onChange={(e) => setSimSide(e.target.value as 'LONG' | 'SHORT')}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 text-stone-100 min-h-[38px]"
          >
            <option value="LONG">LONG</option>
            <option value="SHORT">SHORT</option>
          </select>
          <input
            aria-label="Margin USD"
            type="number"
            min={10}
            value={simMargin}
            onChange={(e) => setSimMargin(Number(e.target.value))}
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[38px]"
          />
          <select
            aria-label="Stage"
            value={simStage}
            onChange={(e) =>
              setSimStage(e.target.value as 'EXCHANGE_TESTNET_DRY_RUN' | 'LIVE_EXECUTION_LOCKED')
            }
            className="rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 text-stone-100 min-h-[38px]"
          >
            <option value="EXCHANGE_TESTNET_DRY_RUN">Stage 2: Testnet Dry-Run</option>
            <option value="LIVE_EXECUTION_LOCKED">Stage 3: Live Guard Check</option>
          </select>
          <button
            type="submit"
            disabled={simLoading}
            data-testid="execution-preview-btn"
            className="rounded-lg nexus-cta-gold px-3 py-2 font-semibold min-h-[38px]"
          >
            {simLoading ? t('Đang kiểm tra...', 'Checking...') : t('Kiểm tra Pre-Trade', 'Run Pre-Trade Gate')}
          </button>
        </form>

        {simResult && (
          <div className="rounded-xl border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {simResult.approved ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                )}
                <span className={simResult.approved ? 'text-emerald-300' : 'text-rose-300'}>
                  {simResult.approved ? 'PRE-TRADE APPROVED' : 'BLOCKED BY RISK / SECURITY GATE'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-stone-400">
                Digest: {simResult.payloadDigest} · Notional ${simResult.notionalUsd}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {simResult.checks.map((chk) => (
                <div
                  key={chk.name}
                  className="rounded-lg border border-stone-800/80 bg-[#12100E] px-2.5 py-2 flex items-start justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-stone-200">{chk.name}</div>
                    <div className="text-[11px] text-stone-400">{chk.detail}</div>
                  </div>
                  <span className={`font-mono font-bold ${chk.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {chk.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Audit Log Viewer */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-stone-800/80 pb-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-stone-100">
              {t('Nhật ký Kiểm toán Bảo mật (Audit Logs)', 'Security & Execution Audit Logs')}
            </h3>
          </div>
          {!currentUser && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300"
            >
              {t('Đăng nhập để xem Nhật ký', 'Sign In to Inspect Logs')}
            </button>
          )}
        </div>

        {auditLogs.length === 0 ? (
          <div className="py-4 text-center text-stone-400 flex items-center justify-center gap-2">
            <Activity className="w-4 h-4 text-stone-500" />
            <span>
              {currentUser
                ? t('Chưa có sự kiện kiểm toán nào được ghi nhận.', 'No audit log events recorded yet.')
                : t('Yêu cầu xác thực phiên để xem nhật ký kiểm toán riêng tư.', 'Session authentication required to view audit logs.')}
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="border-b border-stone-800 text-stone-400">
                <tr>
                  <th className="py-2 px-2">Time</th>
                  <th className="py-2 px-2">Actor</th>
                  <th className="py-2 px-2">Action</th>
                  <th className="py-2 px-2">Outcome</th>
                  <th className="py-2 px-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/60">
                {auditLogs.slice(0, 15).map((log) => (
                  <tr key={log.id}>
                    <td className="py-1.5 px-2 text-stone-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-1.5 px-2 text-stone-200">{log.actorEmail || log.actorRole}</td>
                    <td className="py-1.5 px-2 text-amber-300">{log.action}</td>
                    <td
                      className={`py-1.5 px-2 font-bold ${
                        log.outcome === 'ALLOWED' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {log.outcome}
                    </td>
                    <td className="py-1.5 px-2 text-stone-400 font-sans">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
