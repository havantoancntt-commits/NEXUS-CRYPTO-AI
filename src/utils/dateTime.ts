export type DateRangePreset = 'ALL' | 'TODAY' | '7D' | '30D' | 'CUSTOM';
export type DateLocale = 'vi' | 'en';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateOnlyLocale(ts: number, locale: DateLocale = 'vi'): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  if (locale === 'en') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[d.getMonth()]} ${pad2(d.getDate())}, ${d.getFullYear()}`;
  }
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatDateOnlyVi(ts: number): string {
  return formatDateOnlyLocale(ts, 'vi');
}

export function formatTimeOnlyVi(ts: number, includeSeconds = true): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  if (!includeSeconds) return `${hh}:${mm}`;
  const ss = pad2(d.getSeconds());
  return `${hh}:${mm}:${ss}`;
}

export function formatFullDateTimeLocale(
  ts: number,
  locale: DateLocale = 'vi',
  includeSeconds = true
): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  return `${formatDateOnlyLocale(ts, locale)} · ${formatTimeOnlyVi(ts, includeSeconds)}`;
}

export function formatFullDateTimeVi(ts: number, includeSeconds = true): string {
  return formatFullDateTimeLocale(ts, 'vi', includeSeconds);
}

export function formatShortDateTimeLocale(ts: number, locale: DateLocale = 'vi'): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  return `${formatDateOnlyLocale(ts, locale)} ${formatTimeOnlyVi(ts, false)}`;
}

export function formatShortDateTimeVi(ts: number): string {
  return formatShortDateTimeLocale(ts, 'vi');
}

export function formatRelativeTimeLocale(
  ts: number,
  locale: DateLocale = 'vi',
  now = Date.now()
): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 45) return locale === 'en' ? 'Just now' : 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === 'en' ? `${diffMin}m ago` : `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === 'en' ? `${diffHr}h ago` : `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return locale === 'en' ? `${diffDay}d ago` : `${diffDay} ngày trước`;
  const diffMonth = Math.floor(diffDay / 30);
  return locale === 'en' ? `${diffMonth}mo ago` : `${diffMonth} tháng trước`;
}

export function formatRelativeTimeVi(ts: number, now = Date.now()): string {
  return formatRelativeTimeLocale(ts, 'vi', now);
}

export function formatDurationVi(durationMs: number, locale: DateLocale = 'vi'): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return locale === 'en' ? '0s' : '0 giây';
  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 60) return locale === 'en' ? `${totalSec}s` : `${totalSec} giây`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    const remSec = totalSec % 60;
    if (locale === 'en') {
      return remSec > 0 && totalMin < 5 ? `${totalMin}m ${remSec}s` : `${totalMin}m`;
    }
    return remSec > 0 && totalMin < 5 ? `${totalMin}p ${remSec}s` : `${totalMin} phút`;
  }
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) {
    if (locale === 'en') return remMin > 0 ? `${totalHours}h ${remMin}m` : `${totalHours}h`;
    return remMin > 0 ? `${totalHours}g ${remMin}p` : `${totalHours} giờ`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (locale === 'en') return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  return remHours > 0 ? `${days} ngày ${remHours}g` : `${days} ngày`;
}

export function getTradingSessionLocale(ts: number, locale: DateLocale = 'vi'): string {
  if (!Number.isFinite(ts) || ts <= 0) {
    return locale === 'en' ? 'Continuous Session' : 'Phiên Liên tục';
  }
  const utcHour = new Date(ts).getUTCHours();
  if (utcHour >= 0 && utcHour < 7) return locale === 'en' ? 'Asia Session (Tokyo/SG)' : 'Phiên Á (Tokyo/SG)';
  if (utcHour >= 7 && utcHour < 13) return locale === 'en' ? 'Europe Session (London)' : 'Phiên Âu (London)';
  if (utcHour >= 13 && utcHour < 17) return locale === 'en' ? 'EU–US Overlap' : 'Giao thoa Âu – Mỹ';
  if (utcHour >= 17 && utcHour < 22) return locale === 'en' ? 'US Session (NY)' : 'Phiên Mỹ (NY)';
  return locale === 'en' ? 'Late US Session' : 'Cuối phiên Mỹ';
}

export function getTradingSessionVi(ts: number): string {
  return getTradingSessionLocale(ts, 'vi');
}

const WEEKDAYS_VI = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function getLocalDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getDateGroupLabelVi(ts: number, now = Date.now(), locale: DateLocale = 'vi'): string {
  if (!Number.isFinite(ts) || ts <= 0) return locale === 'en' ? 'Unknown date' : 'Không rõ ngày';
  const targetKey = getLocalDayKey(ts);
  const todayKey = getLocalDayKey(now);
  const yesterdayTs = now - 86_400_000;
  const yesterdayKey = getLocalDayKey(yesterdayTs);
  const dateStr = formatDateOnlyLocale(ts, locale);
  if (targetKey === todayKey) return locale === 'en' ? `Today · ${dateStr}` : `Hôm nay · ${dateStr}`;
  if (targetKey === yesterdayKey) return locale === 'en' ? `Yesterday · ${dateStr}` : `Hôm qua · ${dateStr}`;
  const weekday = (locale === 'en' ? WEEKDAYS_EN : WEEKDAYS_VI)[new Date(ts).getDay()];
  return `${weekday} · ${dateStr}`;
}

export function toDateInputValue(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return getLocalDayKey(ts);
}

export function parseDateInputBounds(dateStr: string, endOfDay = false): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  const ts = dt.getTime();
  return Number.isFinite(ts) ? ts : null;
}

export function filterByDateRange<T>(
  items: T[],
  getTs: (item: T) => number,
  preset: DateRangePreset,
  customFrom = '',
  customTo = '',
  now = Date.now()
): T[] {
  if (preset === 'ALL') return items;

  let minTs = -Infinity;
  let maxTs = Infinity;

  if (preset === 'TODAY') {
    const d = new Date(now);
    minTs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    maxTs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  } else if (preset === '7D') {
    minTs = now - 7 * 86_400_000;
  } else if (preset === '30D') {
    minTs = now - 30 * 86_400_000;
  } else if (preset === 'CUSTOM') {
    const fromBound = parseDateInputBounds(customFrom, false);
    const toBound = parseDateInputBounds(customTo, true);
    if (fromBound !== null) minTs = fromBound;
    if (toBound !== null) maxTs = toBound;
  }

  return items.filter((item) => {
    const ts = getTs(item);
    return Number.isFinite(ts) && ts >= minTs && ts <= maxTs;
  });
}

export interface DateGroup<T> {
  dayKey: string;
  label: string;
  items: T[];
}

export function groupByDateVi<T>(
  items: T[],
  getTs: (item: T) => number,
  now = Date.now(),
  locale: DateLocale = 'vi'
): DateGroup<T>[] {
  const groups = new Map<string, DateGroup<T>>();
  const sorted = [...items].sort((a, b) => getTs(b) - getTs(a));

  for (const item of sorted) {
    const ts = getTs(item);
    const dayKey = getLocalDayKey(ts);
    const existing = groups.get(dayKey);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(dayKey, {
        dayKey,
        label: getDateGroupLabelVi(ts, now, locale),
        items: [item],
      });
    }
  }

  return Array.from(groups.values());
}
