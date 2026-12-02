import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  formatDateOnlyLocale,
  formatFullDateTimeLocale,
  formatRelativeTimeLocale,
  formatShortDateTimeLocale,
  getTradingSessionLocale,
} from '../utils/dateTime';
import { AppLocale, DEFAULT_LOCALE, DOCUMENT_META, translateDomainLabel, tx } from './translations';

const LOCALE_STORAGE_KEY = 'nexus_locale';

function resolveInitialLocale(): AppLocale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramLang = params.get('lang')?.toLowerCase();
    if (paramLang === 'en' || paramLang === 'vi') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, paramLang);
      return paramLang;
    }
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'en' || stored === 'vi') return stored;
    const browserLang = (window.navigator.language || '').toLowerCase();
    if (browserLang.startsWith('vi')) return 'vi';
    if (browserLang.startsWith('en')) return DEFAULT_LOCALE;
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return DEFAULT_LOCALE;
}

interface LocaleContextValue {
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (vi: string, en: string) => string;
  td: (domainText: string | undefined | null) => string;
  fmtFullDateTime: (ts: number, includeSeconds?: boolean) => string;
  fmtShortDateTime: (ts: number) => string;
  fmtDateOnly: (ts: number) => string;
  fmtRelTime: (ts: number, now?: number) => string;
  fmtSession: (ts: number) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export const LocaleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<AppLocale>(resolveInitialLocale);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'vi' ? 'en' : 'vi');
  }, [locale, setLocale]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale;
    const meta = DOCUMENT_META[locale];
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) {
      descEl.setAttribute('content', meta.description);
    }
  }, [locale]);

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: (vi: string, en: string) => tx(locale, vi, en),
      td: (domainText: string | undefined | null) => translateDomainLabel(domainText, locale),
      fmtFullDateTime: (ts: number, includeSeconds = true) =>
        formatFullDateTimeLocale(ts, locale, includeSeconds),
      fmtShortDateTime: (ts: number) => formatShortDateTimeLocale(ts, locale),
      fmtDateOnly: (ts: number) => formatDateOnlyLocale(ts, locale),
      fmtRelTime: (ts: number, now?: number) => formatRelativeTimeLocale(ts, locale, now),
      fmtSession: (ts: number) => getTradingSessionLocale(ts, locale),
    }),
    [locale, setLocale, toggleLocale]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
};

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    return {
      locale: DEFAULT_LOCALE,
      setLocale: () => undefined,
      toggleLocale: () => undefined,
      t: (vi: string) => vi,
      td: (domainText: string | undefined | null) => domainText ?? '',
      fmtFullDateTime: (ts: number, includeSeconds = true) =>
        formatFullDateTimeLocale(ts, DEFAULT_LOCALE, includeSeconds),
      fmtShortDateTime: (ts: number) => formatShortDateTimeLocale(ts, DEFAULT_LOCALE),
      fmtDateOnly: (ts: number) => formatDateOnlyLocale(ts, DEFAULT_LOCALE),
      fmtRelTime: (ts: number, now?: number) => formatRelativeTimeLocale(ts, DEFAULT_LOCALE, now),
      fmtSession: (ts: number) => getTradingSessionLocale(ts, DEFAULT_LOCALE),
    };
  }
  return ctx;
}
