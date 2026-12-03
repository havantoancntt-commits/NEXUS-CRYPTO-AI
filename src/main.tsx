import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { bindSWUpdater, notifySWNeedRefresh, notifySWOfflineReady } from './hooks/usePWAInstall';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LocaleProvider } from './i18n/LocaleContext';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        notifySWNeedRefresh();
      },
      onOfflineReady() {
        notifySWOfflineReady();
      },
    });
    bindSWUpdater(updateSW);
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
