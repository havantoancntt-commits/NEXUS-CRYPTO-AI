export type DateRangePreset = 'ALL' | 'TODAY' | '7D' | '30D' | 'CUSTOM';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateOnlyVi(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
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

export function formatFullDateTimeVi(ts: number, includeSeconds = true): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  return `${formatDateOnlyVi(ts)} · ${formatTimeOnlyVi(ts, includeSeconds)}`;
}

export function formatShortDateTimeVi(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  return `${formatDateOnlyVi(ts)} ${formatTimeOnlyVi(ts, false)}`;
}

export function formatRelativeTimeVi(ts: number, now = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 45) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} ngày trước`;
  const diffMonth = Math.floor(diffDay / 30);
  return `${diffMonth} tháng trước`;
}

export function formatDurationVi(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '0 giây';
  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 60) return `${totalSec} giây`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    const remSec = totalSec % 60;
    return remSec > 0 && totalMin < 5 ? `${totalMin}p ${remSec}s` : `${totalMin} phút`;
  }
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) {
    return remMin > 0 ? `${totalHours}g ${remMin}p` : `${totalHours} giờ`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} ngày ${remHours}g` : `${days} ngày`;
}

export function getTradingSessionVi(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return 'Phiên Liên tục';
  const utcHour = new Date(ts).getUTCHours();
  if (utcHour >= 0 && utcHour < 7) return 'Phiên Á (Tokyo/SG)';
  if (utcHour >= 7 && utcHour < 13) return 'Phiên Âu (London)';
  if (utcHour >= 13 && utcHour < 17) return 'Giao thoa Âu – Mỹ';
  if (utcHour >= 17 && utcHour < 22) return 'Phiên Mỹ (NY)';
  return 'Cuối phiên Mỹ';
}

const WEEKDAYS_VI = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

export function getLocalDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function getDateGroupLabelVi(ts: number, now = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return 'Không rõ ngày';
  const targetKey = getLocalDayKey(ts);
  const todayKey = getLocalDayKey(now);
  const yesterdayTs = now - 86_400_000;
  const yesterdayKey = getLocalDayKey(yesterdayTs);
  const dateStr = formatDateOnlyVi(ts);
  if (targetKey === todayKey) return `Hôm nay · ${dateStr}`;
  if (targetKey === yesterdayKey) return `Hôm qua · ${dateStr}`;
  const weekday = WEEKDAYS_VI[new Date(ts).getDay()];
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
  now = Date.now()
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
        label: getDateGroupLabelVi(ts, now),
        items: [item],
      });
    }
  }

  return Array.from(groups.values());
}
