export function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price === 0) return '$0.00';
  if (price >= 1000) return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (price >= 1) return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  return `$${price.toPrecision(4)}`;
}

export function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '$0';
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

export function formatPct(val: number, showPlus = true): string {
  if (!Number.isFinite(val)) return '0.00%';
  const prefix = showPlus && val > 0 ? '+' : '';
  return `${prefix}${val.toFixed(2)}%`;
}

export function formatTimeVi(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export {
  type DateLocale,
  type DateRangePreset,
  type DateGroup,
  filterByDateRange,
  formatDateOnlyLocale,
  formatDateOnlyVi,
  formatDurationVi,
  formatFullDateTimeLocale,
  formatFullDateTimeVi,
  formatRelativeTimeLocale,
  formatRelativeTimeVi,
  formatShortDateTimeLocale,
  formatShortDateTimeVi,
  formatTimeOnlyVi,
  getDateGroupLabelVi,
  getTradingSessionLocale,
  getTradingSessionVi,
  groupByDateVi,
  toDateInputValue,
} from './dateTime';
