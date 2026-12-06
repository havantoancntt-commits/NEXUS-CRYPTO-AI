import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Download,
  Laptop,
  RefreshCw,
  Share,
  Smartphone,
  TabletSmartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { PWAPlatform, useOnlineStatus, usePWAInstall, useSyncTelemetry } from '../hooks/usePWAInstall';
import { useLocale } from '../i18n/LocaleContext';

type GuideTab = 'ios' | 'android' | 'desktop';

function defaultTabForPlatform(platform: PWAPlatform): GuideTab {
  if (platform === 'ios-safari') return 'ios';
  if (platform === 'android') return 'android';
  return 'desktop';
}

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const {
    isInstallable,
    isInstalled,
    platform,
    swSupported,
    offlineReady,
    updateAvailable,
    install,
    applyUpdate,
  } = usePWAInstall();
  const { t } = useLocale();
  const [modalOpen, setModalOpen] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>(() => defaultTabForPlatform(platform));

  useEffect(() => {
    setGuideTab(defaultTabForPlatform(platform));
  }, [platform]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen]);

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setModalOpen(true);
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        data-testid="pwa-install-btn"
        onClick={() => void handlePrimaryClick()}
        aria-label={t('Cài đặt ứng dụng PWA đa thiết bị', 'Install cross-device PWA app')}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
          isInstallable
            ? 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
            : 'border-stone-700 bg-[#12100E] text-stone-200 hover:border-amber-500/45 hover:text-amber-200'
        }`}
      >
        <Download className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="sm:hidden">PWA</span>
        <span className="hidden sm:inline">
          {compact ? t('Cài PWA', 'Install PWA') : t('Cài ứng dụng đa thiết bị', 'Install Cross-Device App')}
        </span>
      </button>

      {modalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-modal-title"
            data-testid="pwa-install-modal"
            className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="my-auto w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-stone-800 bg-[#12100E] p-4 sm:p-5 text-stone-100 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="pwa-modal-title" className="text-base font-bold text-stone-50">
                  {t('Cài đặt NEXUS AI (PWA Quốc tế)', 'Install NEXUS AI (Universal PWA)')}
                </h3>
                <p className="mt-0.5 text-xs text-stone-400">
                  {t(
                    'Chạy mượt như ứng dụng gốc trên iOS, iPadOS, Android, macOS và Windows với bộ nhớ đệm ngoại tuyến.',
                    'Runs like a native terminal on iOS, iPadOS, Android, macOS, and Windows with offline caching.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t('Đóng', 'Close')}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Platform Tabs */}
            <div
              role="tablist"
              aria-label={t('Chọn nền tảng thiết bị', 'Choose device platform')}
              className="grid grid-cols-3 gap-1.5 rounded-xl border border-stone-800 bg-[#0A0908] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={guideTab === 'ios'}
                onClick={() => setGuideTab('ios')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
                  guideTab === 'ios'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span>iOS / iPadOS</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={guideTab === 'android'}
                onClick={() => setGuideTab('android')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
                  guideTab === 'android'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <TabletSmartphone className="w-3.5 h-3.5 shrink-0" />
                <span>Android</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={guideTab === 'desktop'}
                onClick={() => setGuideTab('desktop')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
                  guideTab === 'desktop'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <Laptop className="w-3.5 h-3.5 shrink-0" />
                <span>Desktop / Mac</span>
              </button>
            </div>

            {/* Guide Content */}
            <div className="rounded-xl border border-stone-800/90 bg-[#0A0908] p-4 text-xs text-stone-300 space-y-2.5 leading-relaxed">
              {guideTab === 'ios' && (
                <>
                  <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <Share className="w-3.5 h-3.5" />
                    <span>{t('Hướng dẫn Safari trên iPhone / iPad', 'Safari Instructions for iPhone / iPad')}</span>
                  </div>
                  <ol className="list-decimal pl-4 space-y-1.5">
                    <li>
                      {t(
                        'Mở trang bằng trình duyệt Safari (bắt buộc trên iOS/iPadOS để hỗ trợ cài PWA toàn màn hình).',
                        'Open this terminal in Safari (required on iOS/iPadOS for standalone home-screen installation).'
                      )}
                    </li>
                    <li>
                      {t(
                        'Chạm biểu tượng Chia sẻ (Share) ở thanh dưới (iPhone) hoặc góc trên phải (iPad).',
                        'Tap the Share icon on the bottom toolbar (iPhone) or top-right toolbar (iPad).'
                      )}
                    </li>
                    <li>
                      {t(
                        'Cuộn xuống chọn "Thêm vào MH chính" (Add to Home Screen) → nhấn "Thêm".',
                        'Scroll down and select "Add to Home Screen" → tap "Add".'
                      )}
                    </li>
                  </ol>
                </>
              )}

              {guideTab === 'android' && (
                <>
                  <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5" />
                    <span>{t('Hướng dẫn Chrome / Edge / Samsung Internet trên Android', 'Chrome / Edge / Samsung Internet on Android')}</span>
                  </div>
                  <ol className="list-decimal pl-4 space-y-1.5">
                    <li>
                      {t(
                        'Nhấn nút "Cài đặt ngay" bên dưới nếu trình duyệt hỗ trợ hộp thoại gốc.',
                        'Tap "Install Now" below if your browser exposes the native install prompt.'
                      )}
                    </li>
                    <li>
                      {t(
                        'Hoặc mở menu ⋮ ở góc trên phải Chrome → chọn "Cài đặt ứng dụng" / "Thêm vào màn hình chính".',
                        'Or open Chrome menu (⋮) in the top-right corner → tap "Install app" / "Add to Home screen".'
                      )}
                    </li>
                    <li>
                      {t(
                        'Ứng dụng hỗ trợ lối tắt nhanh vào Scanner, Signals và 15 AI Agents bằng cách nhấn giữ icon.',
                        'Long-press the app icon for quick shortcuts to Scanner, Signals, and 15 AI Agents.'
                      )}
                    </li>
                  </ol>
                </>
              )}

              {guideTab === 'desktop' && (
                <>
                  <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <Laptop className="w-3.5 h-3.5" />
                    <span>{t('Windows, macOS & Linux (Chrome, Edge, Brave, Safari)', 'Windows, macOS & Linux (Chrome, Edge, Brave, Safari)')}</span>
                  </div>
                  <ol className="list-decimal pl-4 space-y-1.5">
                    <li>
                      {t(
                        'Trên Chrome / Edge / Brave: Nhấn biểu tượng Cài đặt (⊕) ở bên phải thanh địa chỉ URL → chọn "Cài đặt".',
                        'On Chrome / Edge / Brave: Click the Install icon (⊕) on the right side of the URL bar → click "Install".'
                      )}
                    </li>
                    <li>
                      {t(
                        'Trên macOS Safari 17+: Chọn menu File → "Add to Dock..." (Thêm vào Dock) để mở dạng ứng dụng độc lập.',
                        'On macOS Safari 17+: Open File menu → "Add to Dock..." to run as a standalone macOS Web App.'
                      )}
                    </li>
                    <li>
                      {t(
                        'Hỗ trợ Window Controls Overlay và tự động điều chỉnh màn hình dọc/ngang linh hoạt.',
                        'Supports Window Controls Overlay and responsive portrait/landscape desktop layouts.'
                      )}
                    </li>
                  </ol>
                </>
              )}
            </div>

            {/* Readiness Telemetry Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <div className="flex items-center gap-2 rounded-lg border border-stone-800/80 bg-[#0A0908] px-3 py-2">
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    swSupported ? 'text-emerald-400' : 'text-stone-500'
                  }`}
                />
                <span className="text-stone-300">
                  {swSupported
                    ? t('Service Worker đã kích hoạt', 'Service Worker Active')
                    : t('Trình duyệt hạn chế SW', 'SW Restricted by Context')}
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-stone-800/80 bg-[#0A0908] px-3 py-2">
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    offlineReady ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <span className="text-stone-300">
                  {offlineReady
                    ? t('Bộ nhớ đệm Offline sẵn sàng', 'Offline Cache Ready')
                    : t('Đang đồng bộ tài nguyên PWA', 'Syncing PWA Assets')}
                </span>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {updateAvailable && (
                <button
                  type="button"
                  onClick={() => void applyUpdate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('Cập nhật bản mới', 'Update Now')}</span>
                </button>
              )}
              {isInstallable && (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-4 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('Cài đặt ngay', 'Install Now')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-stone-700 bg-[#0A0908] px-4 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
              >
                {t('Đóng', 'Close')}
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}
    </>
  );
};

export const PWAUpdateBanner: React.FC = () => {
  const { updateAvailable, applyUpdate, dismissUpdate } = usePWAInstall();
  const { t } = useLocale();
  if (!updateAvailable) return null;

  return (
    <div
      role="status"
      data-testid="pwa-update-banner"
      className="fixed bottom-20 lg:bottom-4 right-4 z-50 flex items-center gap-2.5 rounded-xl border border-emerald-500/45 bg-[#12100E]/95 px-3.5 py-2.5 text-xs text-stone-100 shadow-2xl backdrop-blur-md"
    >
      <RefreshCw className="w-4 h-4 text-emerald-400 shrink-0" />
      <span>{t('Đã có phiên bản PWA mới', 'New PWA update available')}</span>
      <button
        type="button"
        onClick={() => void applyUpdate()}
        className="rounded-md bg-emerald-500/20 border border-emerald-500/45 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/30 whitespace-nowrap"
      >
        {t('Cập nhật', 'Reload')}
      </button>
      <button
        type="button"
        onClick={dismissUpdate}
        aria-label={t('Bỏ qua', 'Dismiss')}
        className="p-1 text-stone-400 hover:text-white"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const sync = useSyncTelemetry();
  const { t, fmtRelTime } = useLocale();
  if (isOnline) return null;

  return (
    <div
      role="status"
      data-testid="pwa-offline-indicator"
      className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/90 px-3 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-sm"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
      <span>
        {sync.lastSyncedAt > 0
          ? t(
              `Ngoại tuyến — Đang dùng ảnh chụp IndexedDB (${fmtRelTime(sync.lastSyncedAt)})`,
              `Offline — Serving IndexedDB snapshot (${fmtRelTime(sync.lastSyncedAt)})`
            )
          : t('Mất kết nối mạng — Đang dùng dữ liệu bộ nhớ đệm', 'Offline — Serving cached PWA assets')}
      </span>
    </div>
  );
};
