import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { bindSWUpdater, notifySWNeedRefresh, notifySWOfflineReady } from './hooks/usePWAInstall';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LocaleProvider } from './i18n/LocaleContext';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);
    let lastUpdateCheckAt = 0;
    let swRegistration: ServiceWorkerRegistration | undefined;
    let reloadTriggered = false;

    const triggerSafeControllerReload = () => {
      if (reloadTriggered || !hadControllerAtBoot) return;
      try {
        const prevReloadAt = Number(sessionStorage.getItem('nexus_sw_reloaded_at') || '0');
        if (Number.isFinite(prevReloadAt) && Date.now() - prevReloadAt < 12_000) {
          return;
        }
        sessionStorage.setItem('nexus_sw_reloaded_at', String(Date.now()));
      } catch {
        // Ignore sessionStorage restrictions in private mode
      }
      reloadTriggered = true;
      window.location.reload();
    };

    const checkSWUpdate = (force = false) => {
      if (!navigator.onLine || !swRegistration) return;
      const now = Date.now();
      if (!force && now - lastUpdateCheckAt < 15_000) return;
      lastUpdateCheckAt = now;
      void swRegistration.update().catch(() => undefined);
    };

    // Purge any obsolete legacy custom caches (preserve Workbox precache & font caches)
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter(
                (k) =>
                  !k.startsWith('workbox-') &&
                  !k.startsWith('google-fonts-cache') &&
                  !k.startsWith('gstatic-fonts-cache')
              )
              .map((k) => caches.delete(k))
          )
        )
        .catch(() => undefined);
    }

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      triggerSafeControllerReload();
    });

    const updateSW = registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, reg) {
        swRegistration = reg;
        if (reg) {
          // Immediately check whether a fresher build exists when opening an installed PWA
          checkSWUpdate(true);
          setInterval(() => {
            if (navigator.onLine && document.visibilityState === 'visible') {
              checkSWUpdate(false);
            }
          }, 5 * 60_000);
        }
      },
      onNeedRefresh() {
        notifySWNeedRefresh();
        // Because VitePWA uses autoUpdate + skipWaiting, activate immediately so stale PWA builds don't linger
        void updateSW(true).catch(() => undefined);
      },
      onOfflineReady() {
        notifySWOfflineReady();
      },
    });
    bindSWUpdater(updateSW);

    window.addEventListener('online', () => {
      checkSWUpdate(true);
    });
    window.addEventListener('pageshow', () => {
      checkSWUpdate(false);
    });
    window.addEventListener('focus', () => {
      checkSWUpdate(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkSWUpdate(false);
      }
    });
  } catch {
    // Ignore SW registration error in restricted preview contexts
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <LocaleProvider>
      <App />
    </LocaleProvider>
  </ErrorBoundary>
);
