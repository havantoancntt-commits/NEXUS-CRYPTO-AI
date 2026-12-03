import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, LogOut, ShieldCheck, UserPlus, X } from 'lucide-react';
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
  storage?: {
    adapterMode: string;
    isDurableProductionDb: boolean;
    warning?: string | null;
  };
}

interface AuthSecurityModalProps {
  open: boolean;
  onClose: () => void;
  authInfo: AuthBootstrapInfo | null;
  onAuthenticated: (payload: { user: AuthUserProfile; token: string; adminClaimed: boolean }) => void;
  onLoggedOut: () => void;
}

export const AuthSecurityModal: React.FC<AuthSecurityModalProps> = ({
  open,
  onClose,
  authInfo,
  onAuthenticated,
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
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      if (authInfo && !authInfo.adminClaimed) {
        setMode('claim');
      } else if (mode === 'claim' && authInfo?.adminClaimed) {
        setMode('login');
      }
    }
  }, [open, authInfo?.adminClaimed]);

  if (!open) return null;

  const currentUser = authInfo?.user ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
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
      onLoggedOut();
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Bảo mật & Xác thực Tài khoản', 'Account Security & Authentication')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-stone-800 bg-[#12100E] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-stone-800 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-bold text-stone-100">
                {t('NEXUS Security Core', 'NEXUS Security Core')}
              </h2>
              <p className="text-[11px] text-stone-400">
                {t('Phiên Bearer lưu trong bộ nhớ RAM (không lưu LocalStorage)', 'In-memory Bearer session (never stored in LocalStorage)')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Đóng', 'Close')}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {currentUser ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-stone-100">{currentUser.displayName}</span>
                <span className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  {currentUser.role}
                </span>
              </div>
              <div className="font-mono text-stone-300">{currentUser.email}</div>
              <div className="text-[11px] text-stone-400">
                {t(
                  'Dữ liệu danh mục, lệnh mô phỏng và cảnh báo giá được cô lập riêng theo ID tài khoản của bạn.',
                  'Portfolio positions, paper trades, and price alert rules are strictly isolated to your account ID.'
                )}
              </div>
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
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/40"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('Đăng xuất & Thu hồi Phiên', 'Sign Out & Revoke Session')}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 text-[11px]">
              {!authInfo?.adminClaimed && (
                <button
                  type="button"
                  data-testid="auth-tab-claim"
                  onClick={() => {
                    setMode('claim');
                    setError(null);
                  }}
                  className={`rounded-md py-1.5 font-semibold transition-colors ${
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
                className={`rounded-md py-1.5 font-semibold transition-colors ${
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
                className={`rounded-md py-1.5 font-semibold transition-colors ${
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
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="desk@nexus-crypto.io"
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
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
                    placeholder={mode === 'claim' ? 'Chief Risk Officer' : 'Quant Trader'}
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-password" className="block text-stone-400 mb-1">
                  {t('Mật khẩu (tối thiểu 8 ký tự)', 'Password (min 8 characters)')}
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
                />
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
                    className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/25 p-2.5 text-[11px] text-rose-200">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="auth-submit-btn"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg nexus-cta-gold px-4 py-2.5 text-xs font-semibold disabled:opacity-50 min-h-[42px]"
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
