import { useCallback, useEffect, useState } from 'react';
import { getSyncTelemetry, subscribeSyncTelemetry } from '../utils/api';
import { SyncTelemetrySnapshot } from '../utils/syncCore';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PWAPlatform =
  | 'ios-safari'
  | 'android'
  | 'macos-safari'
  | 'desktop-chromium'
  | 'firefox'
  | 'other';

let swUpdateCallback: ((reloadPage?: boolean) => Promise<void>) | null = null;
let pendingNeedRefresh = false;
let pendingOfflineReady = false;

export function bindSWUpdater(fn: (reloadPage?: boolean) => Promise<void>) {
  swUpdateCallback = fn;
}

export function notifySWNeedRefresh() {
  pendingNeedRefresh = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexus-pwa-need-refresh'));
  }
}

export function notifySWOfflineReady() {
  pendingOfflineReady = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexus-pwa-offline-ready'));
  }
}

export function detectPWAPlatform(): PWAPlatform {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const isIPadDesktopMode = /macintosh/.test(ua) && maxTouchPoints > 1;
  if (/iphone|ipad|ipod/.test(ua) || isIPadDesktopMode) {
    return 'ios-safari';
  }
  if (/android/.test(ua)) {
    return 'android';
  }
  if (/firefox|fxios/.test(ua)) {
    return 'firefox';
  }
  if (/macintosh/.test(ua) && /safari/.test(ua) && !/chrome|chromium|edg/.test(ua)) {
    return 'macos-safari';
  }
  if (/chrome|chromium|edg|opera|opr|brave/.test(ua)) {
    return 'desktop-chromium';
  }
  return 'other';
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [platform, setPlatform] = useState<PWAPlatform>('other');
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(pendingNeedRefresh);
  const [offlineReady, setOfflineReady] = useState<boolean>(pendingOfflineReady);
  const [swSupported, setSwSupported] = useState<boolean>(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);
    setPlatform(detectPWAPlatform());
    setSwSupported('serviceWorker' in navigator);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    const onNeedRefresh = () => setUpdateAvailable(true);
    const onOfflineReady = () => setOfflineReady(true);

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    window.addEventListener('nexus-pwa-need-refresh', onNeedRefresh);
    window.addEventListener('nexus-pwa-offline-ready', onOfflineReady);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
      window.removeEventListener('nexus-pwa-need-refresh', onNeedRefresh);
      window.removeEventListener('nexus-pwa-offline-ready', onOfflineReady);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const applyUpdate = useCallback(async () => {
    if (swUpdateCallback) {
      await swUpdateCallback(true);
      return;
    }
    window.location.reload();
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS: platform === 'ios-safari',
    platform,
    swSupported,
    updateAvailable,
    offlineReady,
    install,
    applyUpdate,
    dismissUpdate,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  return isOnline;
}

export function usePageVisibility(): boolean {
  const [visible, setVisible] = useState(
    typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  return visible;
}

export function useNetworkHint(): { saveData: boolean; effectiveType: string | null } {
  const readHint = () => {
    if (typeof navigator === 'undefined') return { saveData: false, effectiveType: null };
    const conn = (navigator as unknown as {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    return {
      saveData: Boolean(conn?.saveData),
      effectiveType: conn?.effectiveType ?? null,
    };
  };

  const [hint, setHint] = useState(readHint);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const conn = (navigator as unknown as {
      connection?: EventTarget & { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (!conn || typeof conn.addEventListener !== 'function') return;
    const onChange = () => setHint(readHint());
    conn.addEventListener('change', onChange);
    return () => conn.removeEventListener('change', onChange);
  }, []);

  return hint;
}

export function useSyncTelemetry(): SyncTelemetrySnapshot {
  const [snap, setSnap] = useState<SyncTelemetrySnapshot>(() => getSyncTelemetry());

  useEffect(() => subscribeSyncTelemetry(setSnap), []);

  return snap;
}

