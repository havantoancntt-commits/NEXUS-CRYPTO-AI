import React, { useEffect, useState } from 'react';
import {
  Activity,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';
import { fetchJsonSafe } from '../utils/api';

export interface AuthUserProfile {
  id: string;
  email: string;
  displayName: string;
  role: 'ADMIN' | 'TRADER';
  createdAt: string;
}

export interface AuthBootstrapInfo {
  authenticated: boolean;
  user: AuthUserProfile | null;
  adminClaimed: boolean;
  envPasscodeConfigured: boolean;
  authTransport?: 'bearer' | 'cookie' | null;
  activeSessionsCount?: number;
  storage?: {
    adapterMode: string;
    isDurableProductionDb: boolean;
    warning?: string | null;
  };
}

interface SessionInfoItem {
  sessionIdSuffix: string;
  isCurrent: boolean;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  ipPrefix: string;
  userAgentSummary: string;
}

interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  role: 'ADMIN' | 'TRADER';
  isActive: boolean;
  createdAt: string;
  activeSessions: number;
}

interface SecurityAuditRow {
  id: string;
  timestamp: string;
  actorEmail: string | null;
  action: string;
  outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
  ipAddress: string;
  details?: string;
}

interface AuthSecurityModalProps {
  open: boolean;
  onClose: () => void;
  authInfo: AuthBootstrapInfo | null;
  onAuthenticated: (payload: { user: AuthUserProfile; token: string; adminClaimed: boolean }) => void;
  onPasswordRotated?: (payload: { user: AuthUserProfile; token: string }) => void;
  onLoggedOut: () => void;
}

export const AuthSecurityModal: React.FC<AuthSecurityModalProps> = ({
  open,
  onClose,
  authInfo,
  onAuthenticated,
  onPasswordRotated,
  onLoggedOut,
}) => {
  const { t } = useLocale();
  const adminUnclaimed = authInfo ? !authInfo.adminClaimed : true;
  const [mode, setMode] = useState<'claim' | 'login' | 'register'>(
    adminUnclaimed ? 'claim' : 'login'
  );
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Authenticated security vault state
  const [vaultTab, setVaultTab] = useState<'sessions' | 'password' | 'admin'>('sessions');
  const [sessions, setSessions] = useState<SessionInfoItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPasswords, setShowNewPasswords] = useState(false);
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [recentAudits, setRecentAudits] = useState<SecurityAuditRow[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  const currentUser = authInfo?.user ?? null;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    if (authInfo && !authInfo.adminClaimed) {
      setMode('claim');
    } else if (mode === 'claim' && authInfo?.adminClaimed) {
      setMode('login');
    }
  }, [open, authInfo?.adminClaimed]);

  useEffect(() => {
    if (!open || !currentUser) return;
    let cancelled = false;
    setLoadingSessions(true);
    void fetchJsonSafe<{ sessions: SessionInfoItem[] }>('/api/auth/sessions')
      .then((res) => {
        if (!cancelled && Array.isArray(res.sessions)) {
          setSessions(res.sessions);
        }
      })
      .catch(() => {
        // Keep silent if transient
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });

    if (currentUser.role === 'ADMIN') {
      setLoadingAdmin(true);
      void Promise.all([
        fetchJsonSafe<{ users: AdminUserRow[] }>('/api/security/users'),
        fetchJsonSafe<{ logs: SecurityAuditRow[] }>('/api/security/audit-logs?limit=12'),
      ])
        .then(([uRes, aRes]) => {
          if (cancelled) return;
          if (Array.isArray(uRes?.users)) setAdminUsers(uRes.users);
          if (Array.isArray(aRes?.logs)) setRecentAudits(aRes.logs);
        })
        .catch(() => {
          // Ignore silent admin preload error
        })
        .finally(() => {
          if (!cancelled) setLoadingAdmin(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [open, currentUser?.id, currentUser?.role]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const endpoint =
        mode === 'claim'
          ? '/api/auth/claim-admin'
          : mode === 'register'
          ? '/api/auth/register'
          : '/api/auth/login';

      const body =
        mode === 'claim'
          ? { email, displayName, password, passcode: passcode || undefined }
          : mode === 'register'
          ? { email, displayName, password }
          : { email, password };

      const res = await fetchJsonSafe<{
        user: AuthUserProfile;
        token: string;
        adminClaimed?: boolean;
      }>(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        t('Xác thực thất bại', 'Authentication failed')
      );

      onAuthenticated({
        user: res.user,
        token: res.token,
        adminClaimed: res.adminClaimed ?? true,
      });
      setPassword('');
      setPasscode('');
      setShowPassword(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi xác thực', 'Authentication error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setSubmitting(true);
    try {
      await fetchJsonSafe('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local memory session regardless
    } finally {
      setSubmitting(false);
      setSessions([]);
      onLoggedOut();
      onClose();
    }
  };

  const handleRevokeOtherSessions = async () => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetchJsonSafe<{ revokedCount: number; sessions: SessionInfoItem[] }>(
        '/api/auth/sessions/revoke-others',
        { method: 'POST' },
        t('Không thể thu hồi phiên khác', 'Failed to revoke other sessions')
      );
      setSessions(res.sessions || []);
      setNotice(
        t(
          `Đã thu hồi ${res.revokedCount} phiên trên thiết bị khác.`,
          `Revoked ${res.revokedCount} other active sessions.`
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi thu hồi phiên', 'Session revoke error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword !== confirmNewPassword) {
      setError(t('Mật khẩu mới xác nhận không khớp.', 'New passwords do not match.'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetchJsonSafe<{
        user: AuthUserProfile;
        token: string;
        revokedOthers: number;
        sessions: SessionInfoItem[];
      }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword, newPassword }),
        },
        t('Đổi mật khẩu thất bại', 'Password rotation failed')
      );
      onPasswordRotated?.({ user: res.user, token: res.token });
      setSessions(res.sessions || []);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice(
        t(
          'Đã đổi mật khẩu & xoay vòng khóa phiên mới (tất cả phiên cũ đã bị thu hồi).',
          'Password updated & active session rotated (all prior sessions revoked).'
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi đổi mật khẩu', 'Password rotation error'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleUserStatus = async (targetUser: AdminUserRow) => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetchJsonSafe<{ users: AdminUserRow[] }>(
        `/api/security/users/${encodeURIComponent(targetUser.id)}/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: !targetUser.isActive }),
        },
        t('Không thể cập nhật trạng thái tài khoản', 'Failed to update account status')
      );
      if (Array.isArray(res.users)) {
        setAdminUsers(res.users);
      }
      setNotice(
        t(
          `Đã ${targetUser.isActive ? 'tạm khóa' : 'kích hoạt lại'} tài khoản ${targetUser.email}.`,
          `${targetUser.isActive ? 'Suspended' : 'Reactivated'} account ${targetUser.email}.`
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Lỗi phân quyền', 'RBAC update error'));
    } finally {
      setSubmitting(false);
    }
  };

  const fmtTime = (ts: number | string) => {
    try {
      return new Date(ts).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      });
    } catch {
      return '—';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Bảo mật & Xác thực Tài khoản', 'Account Security & Authentication')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 shadow-2xl space-y-4 my-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-800 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-stone-100 truncate">
                NEXUS Security Vault · Zero-Trust Auth
              </h2>
              <p className="text-[11px] text-stone-400 truncate">
                {t(
                  'Mã hóa scrypt · Khóa chống dò mật khẩu · Cookie HttpOnly Partitioned & Anti-CSRF',
                  'scrypt hashing · Brute-force lockout · Partitioned HttpOnly + Anti-CSRF'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Đóng', 'Close')}
            className="rounded-lg p-2 text-stone-400 hover:bg-stone-800 hover:text-stone-100 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {currentUser ? (
          <div className="space-y-4 text-xs">
            {/* Authenticated Profile Banner */}
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-semibold text-stone-100 truncate">
                    {currentUser.displayName}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-bold text-amber-300 shrink-0">
                  {currentUser.role}
                </span>
              </div>
              <div className="font-mono text-stone-300 text-xs">{currentUser.email}</div>
              <div className="text-[11px] text-stone-400">
                {t(
                  'Tài khoản cô lập theo ID · Token không lưu LocalStorage.',
                  'Strictly account-isolated workspace · Zero LocalStorage token exposure.'
                )}
              </div>
            </div>

            {/* Authenticated Sub-Tabs */}
            <div
              className={`grid gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 text-[11px] ${
                currentUser.role === 'ADMIN' ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              <button
                type="button"
                data-testid="auth-vault-tab-sessions"
                onClick={() => {
                  setVaultTab('sessions');
                  setError(null);
                  setNotice(null);
                }}
                className={`rounded-md py-2 px-2 font-semibold transition-colors min-h-[38px] ${
                  vaultTab === 'sessions'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t(`Phiên (${sessions.length})`, `Sessions (${sessions.length})`)}
              </button>
              <button
                type="button"
                data-testid="auth-vault-tab-password"
                onClick={() => {
                  setVaultTab('password');
                  setError(null);
                  setNotice(null);
                }}
                className={`rounded-md py-2 px-2 font-semibold transition-colors min-h-[38px] ${
                  vaultTab === 'password'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Đổi mật khẩu', 'Password')}
              </button>
              {currentUser.role === 'ADMIN' && (
                <button
                  type="button"
                  data-testid="auth-vault-tab-admin"
                  onClick={() => {
                    setVaultTab('admin');
                    setError(null);
                    setNotice(null);
                  }}
                  className={`rounded-md py-2 px-2 font-semibold transition-colors min-h-[38px] ${
                    vaultTab === 'admin'
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {t('Quản trị RBAC', 'Admin RBAC')}
                </button>
              )}
            </div>

            {notice && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 p-2.5 text-[11px] text-emerald-200">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/25 p-2.5 text-[11px] text-rose-200">
                {error}
              </div>
            )}

            {vaultTab === 'sessions' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-stone-300 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-amber-400" />
                    {t('Phiên đăng nhập đang hoạt động', 'Active Authenticated Sessions')}
                  </span>
                  {sessions.length > 1 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleRevokeOtherSessions}
                      data-testid="auth-revoke-others-btn"
                      className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2"
                    >
                      {t('Thu hồi phiên khác', 'Revoke Others')}
                    </button>
                  )}
                </div>

                <div className="max-h-44 overflow-y-auto space-y-2 pr-0.5">
                  {loadingSessions ? (
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 text-center text-[11px] text-stone-400">
                      {t('Đang kiểm tra phiên...', 'Loading active sessions...')}
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 text-center text-[11px] text-stone-400">
                      {t('Không có dữ liệu phiên.', 'No active sessions listed.')}
                    </div>
                  ) : (
                    sessions.map((s) => (
                      <div
                        key={s.sessionIdSuffix}
                        className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-stone-100 font-medium truncate">
                              {s.userAgentSummary}
                            </span>
                            {s.isCurrent && (
                              <span className="font-mono text-[10px] font-bold text-emerald-400">
                                CURRENT
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-stone-500">
                            #{s.sessionIdSuffix} · IP {s.ipPrefix} · {fmtTime(s.lastActiveAt)}
                          </div>
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-stone-400 shrink-0">
                          TTL {fmtTime(s.expiresAt)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                {authInfo?.storage?.warning && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-[11px] text-amber-200/90">
                    {authInfo.storage.warning}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={submitting}
                  data-testid="auth-logout-btn"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/40 min-h-[44px]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t('Đăng xuất & Thu hồi Phiên', 'Sign Out & Revoke Session')}</span>
                </button>
              </div>
            )}

            {vaultTab === 'password' && (
              <form onSubmit={handleChangePassword} className="space-y-3">
                <div>
                  <label htmlFor="auth-cur-pw" className="block text-stone-400 mb-1">
                    {t('Mật khẩu hiện tại', 'Current Password')}
                  </label>
                  <input
                    id="auth-cur-pw"
                    type={showNewPasswords ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
                  />
                </div>
                <div>
                  <label htmlFor="auth-new-pw" className="block text-stone-400 mb-1">
                    {t(
                      'Mật khẩu mới (≥ 8 ký tự, gồm chữ + số/ký tự đặc biệt)',
                      'New Password (≥ 8 chars, letters + digit/symbol)'
                    )}
                  </label>
                  <input
                    id="auth-new-pw"
                    type={showNewPasswords ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
                  />
                </div>
                <div>
                  <label htmlFor="auth-confirm-pw" className="block text-stone-400 mb-1">
                    {t('Xác nhận mật khẩu mới', 'Confirm New Password')}
                  </label>
                  <input
                    id="auth-confirm-pw"
                    type={showNewPasswords ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[42px]"
                  />
                </div>
                <label className="flex items-center gap-2 text-[11px] text-stone-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showNewPasswords}
                    onChange={(e) => setShowNewPasswords(e.target.checked)}
                    className="rounded border-stone-700 bg-[#0A0908]"
                  />
                  <span>{t('Hiển thị mật khẩu', 'Show passwords')}</span>
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="auth-change-pw-submit"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2.5 text-xs font-semibold disabled:opacity-50 min-h-[44px]"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? t('Đang xoay vòng khóa...', 'Rotating credentials...')
                      : t('Cập nhật Mật khẩu & Xoay vòng Phiên', 'Update Password & Rotate Session')}
                  </span>
                </button>
              </form>
            )}

            {vaultTab === 'admin' && currentUser.role === 'ADMIN' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[11px] text-stone-300 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-amber-400" />
                    {t('Danh sách Tài khoản Hệ thống', 'Registered Accounts')}
                  </span>
                  <span className="font-mono tabular-nums text-stone-400">
                    {adminUsers.length} users
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
                  {loadingAdmin ? (
                    <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 text-center text-[11px] text-stone-400">
                      {t('Đang tải danh sách...', 'Loading users...')}
                    </div>
                  ) : (
                    adminUsers.map((u) => (
                      <div
                        key={u.id}
                        className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-stone-100 truncate">{u.email}</span>
                            <span className="font-mono text-[10px] font-bold text-amber-300">
                              {u.role}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-stone-500">
                            {u.isActive ? 'ACTIVE' : 'SUSPENDED'} · {u.activeSessions} sessions
                          </div>
                        </div>
                        {u.id !== currentUser.id && u.role !== 'ADMIN' && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleToggleUserStatus(u)}
                            className={`rounded-md border px-2 py-1 text-[10px] font-semibold min-h-[30px] shrink-0 ${
                              u.isActive
                                ? 'border-rose-500/40 text-rose-300 hover:bg-rose-950/40'
                                : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/40'
                            }`}
                          >
                            {u.isActive ? t('Khóa', 'Suspend') : t('Mở lại', 'Activate')}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="pt-1">
                  <div className="text-[11px] font-semibold text-stone-300 flex items-center gap-1.5 mb-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    {t('Nhật ký Bảo mật Gần đây', 'Recent Security Audit Log')}
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1 pr-0.5">
                    {recentAudits.slice(0, 6).map((log) => (
                      <div
                        key={log.id}
                        className="rounded border border-stone-800/80 bg-[#0A0908] px-2.5 py-1.5 text-[10px] font-mono flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 truncate text-stone-300">
                          <span
                            className={
                              log.outcome === 'ALLOWED' ? 'text-emerald-400' : 'text-rose-400'
                            }
                          >
                            [{log.outcome}]
                          </span>{' '}
                          {log.action} · {log.actorEmail || 'anon'}
                        </div>
                        <span className="text-stone-500 shrink-0">{fmtTime(log.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div
              className={`grid gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 text-[11px] ${
                !authInfo?.adminClaimed ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              {!authInfo?.adminClaimed && (
                <button
                  type="button"
                  data-testid="auth-tab-claim"
                  onClick={() => {
                    setMode('claim');
                    setError(null);
                  }}
                  className={`rounded-md py-2 font-semibold transition-colors min-h-[40px] ${
                    mode === 'claim'
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {t('Thiết lập Admin', 'Claim Admin')}
                </button>
              )}
              <button
                type="button"
                data-testid="auth-tab-login"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`rounded-md py-2 font-semibold transition-colors min-h-[40px] ${
                  mode === 'login'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Đăng nhập', 'Sign In')}
              </button>
              <button
                type="button"
                data-testid="auth-tab-register"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-md py-2 font-semibold transition-colors min-h-[40px] ${
                  mode === 'register'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Đăng ký Trader', 'Register')}
              </button>
            </div>

            {mode === 'claim' && !authInfo?.adminClaimed && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-3 text-[11px] text-amber-200 leading-relaxed">
                {t(
                  'Khởi tạo tài khoản Quản trị viên đầu tiên (First-run Claim). Sau khi xác nhận, quyền tạo Admin công khai sẽ tự động khóa vĩnh viễn.',
                  'First-run Administrator provisioning. Once claimed, public admin creation permanently locks.'
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label htmlFor="auth-email" className="block text-stone-400 mb-1">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@domain.com"
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[44px]"
                />
              </div>

              {(mode === 'claim' || mode === 'register') && (
                <div>
                  <label htmlFor="auth-name" className="block text-stone-400 mb-1">
                    {t('Tên hiển thị', 'Display Name')}
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={mode === 'claim' ? 'Principal Admin' : 'Quant Trader'}
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[44px]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-password" className="block text-stone-400 mb-1">
                  {mode === 'login'
                    ? t('Mật khẩu', 'Password')
                    : t(
                        'Mật khẩu (≥ 8 ký tự, gồm chữ + số/ký tự)',
                        'Password (≥ 8 chars, letters + number/symbol)'
                      )}
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={mode === 'login' ? 1 : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 pr-10 text-stone-100 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? t('Ẩn mật khẩu', 'Hide password')
                        : t('Hiện mật khẩu', 'Show password')
                    }
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 text-stone-400 hover:text-stone-200 rounded-md"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mode === 'claim' && authInfo?.envPasscodeConfigured && (
                <div>
                  <label htmlFor="auth-passcode" className="block text-stone-400 mb-1">
                    {t('Mã xác nhận ADMIN_PASSCODE trên máy chủ', 'Server ADMIN_PASSCODE')}
                  </label>
                  <input
                    id="auth-passcode"
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[44px]"
                  />
                </div>
              )}

              {error && (
                <div
                  data-testid="auth-error-banner"
                  className="rounded-lg border border-rose-500/40 bg-rose-950/25 p-2.5 text-[11px] text-rose-200"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="auth-submit-btn"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2.5 text-xs font-semibold disabled:opacity-50 min-h-[44px]"
              >
                {mode === 'claim' ? (
                  <KeyRound className="w-3.5 h-3.5" />
                ) : mode === 'register' ? (
                  <UserPlus className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span>
                  {submitting
                    ? t('Đang xử lý...', 'Processing...')
                    : mode === 'claim'
                    ? t('Khởi tạo & Đăng nhập Admin', 'Claim Admin & Sign In')
                    : mode === 'register'
                    ? t('Tạo tài khoản Trader', 'Create Trader Account')
                    : t('Đăng nhập', 'Sign In')}
                </span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
