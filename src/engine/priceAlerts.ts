import { AlertEvent, PriceAlertCondition, PriceAlertRule } from './types';

export interface CreatePriceAlertInput {
  symbol: string;
  condition: PriceAlertCondition;
  targetPrice?: number;
  zoneMin?: number;
  zoneMax?: number;
  note?: string;
  suggestedSide?: 'LONG' | 'SHORT';
  repeatMode?: 'ONCE' | 'RECURRING';
  pushEnabled?: boolean;
}

const RECURRING_COOLDOWN_MS = 300_000; // 5 minutes between repeated triggers on recurring rules

export function createPriceAlertRule(
  input: CreatePriceAlertInput,
  liveMarketPrice: number,
  existingRules: PriceAlertRule[] = [],
  now = Date.now()
): { rule?: PriceAlertRule; error?: string } {
  const symbol = String(input.symbol || '').toUpperCase().trim();
  if (!symbol || !symbol.endsWith('USDT')) {
    return { error: 'Mã cặp tiền điện tử không hợp lệ (ví dụ: BTCUSDT, ETHUSDT).' };
  }
  if (!Number.isFinite(liveMarketPrice) || liveMarketPrice <= 0) {
    return { error: `Chưa có giá thị trường trực tiếp cho ${symbol}.` };
  }

  const condition: PriceAlertCondition = input.condition;
  let targetPrice = Number(input.targetPrice || 0);
  let zoneMin: number | undefined;
  let zoneMax: number | undefined;

  if (condition === 'CROSS_ENTRY_ZONE') {
    const rawMin = Number(input.zoneMin);
    const rawMax = Number(input.zoneMax);
    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || rawMin <= 0 || rawMax <= 0) {
      return { error: 'Vùng giá Entry Zone phải lớn hơn 0.' };
    }
    zoneMin = Math.min(rawMin, rawMax);
    zoneMax = Math.max(rawMin, rawMax);
    if (zoneMin === zoneMax) {
      return { error: 'Giá tối thiểu và tối đa của Entry Zone phải khác nhau.' };
    }
    targetPrice = Number(((zoneMin + zoneMax) / 2).toFixed(6));
  } else {
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
      return { error: 'Ngưỡng giá mục tiêu phải lớn hơn 0.' };
    }
  }

  const duplicate = existingRules.some(
    (r) =>
      r.status === 'ACTIVE' &&
      r.symbol === symbol &&
      r.condition === condition &&
      Math.abs(r.targetPrice - targetPrice) / targetPrice < 0.0005 &&
      (condition !== 'CROSS_ENTRY_ZONE' ||
        (r.zoneMin === zoneMin && r.zoneMax === zoneMax))
  );
  if (duplicate) {
    return { error: `Đã tồn tại ngưỡng giá tương tự đang hoạt động cho ${symbol}.` };
  }

  const rule: PriceAlertRule = {
    id: `PR-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    symbol,
    condition,
    targetPrice: Number(targetPrice.toFixed(6)),
    zoneMin: zoneMin !== undefined ? Number(zoneMin.toFixed(6)) : undefined,
    zoneMax: zoneMax !== undefined ? Number(zoneMax.toFixed(6)) : undefined,
    note: input.note?.trim() || undefined,
    suggestedSide: input.suggestedSide,
    repeatMode: input.repeatMode === 'RECURRING' ? 'RECURRING' : 'ONCE',
    pushEnabled: input.pushEnabled !== false,
    status: 'ACTIVE',
    createdPrice: Number(liveMarketPrice.toFixed(6)),
    lastCheckedPrice: Number(liveMarketPrice.toFixed(6)),
    triggerCount: 0,
    createdAt: now,
  };

  return { rule };
}

export function evaluatePriceAlertRules(
  rules: PriceAlertRule[],
  priceMap: Record<string, number>,
  now = Date.now()
): {
  rules: PriceAlertRule[];
  triggeredAlerts: AlertEvent[];
  changed: boolean;
} {
  const triggeredAlerts: AlertEvent[] = [];
  let changed = false;

  const nextRules = rules.map((rule): PriceAlertRule => {
    const livePrice = priceMap[rule.symbol];
    if (!livePrice || !Number.isFinite(livePrice) || livePrice <= 0) {
      return rule;
    }

    if (rule.status !== 'ACTIVE') {
      return { ...rule, lastCheckedPrice: livePrice };
    }

    const inCooldown =
      rule.repeatMode === 'RECURRING' &&
      rule.triggeredAt !== undefined &&
      now - rule.triggeredAt < RECURRING_COOLDOWN_MS;

    if (inCooldown) {
      return { ...rule, lastCheckedPrice: livePrice };
    }

    let matched = false;
    if (rule.condition === 'ABOVE') {
      matched = livePrice >= rule.targetPrice;
    } else if (rule.condition === 'BELOW') {
      matched = livePrice <= rule.targetPrice;
    } else if (
      rule.condition === 'CROSS_ENTRY_ZONE' &&
      rule.zoneMin !== undefined &&
      rule.zoneMax !== undefined
    ) {
      matched = livePrice >= rule.zoneMin && livePrice <= rule.zoneMax;
    }

    if (!matched) {
      return { ...rule, lastCheckedPrice: livePrice };
    }

    changed = true;
    const nextStatus = rule.repeatMode === 'ONCE' ? 'TRIGGERED' : 'ACTIVE';
    const nextRule: PriceAlertRule = {
      ...rule,
      status: nextStatus,
      lastCheckedPrice: livePrice,
      triggeredAt: now,
      triggeredPrice: livePrice,
      triggerCount: (rule.triggerCount || 0) + 1,
    };

    const sideText = rule.suggestedSide ? ` · Gợi ý ${rule.suggestedSide}` : '';
    const noteText = rule.note ? ` — ${rule.note}` : '';
    const conditionText =
      rule.condition === 'ABOVE'
        ? `vượt ngưỡng $${rule.targetPrice.toLocaleString('en-US')}`
        : rule.condition === 'BELOW'
        ? `giảm chạm ngưỡng $${rule.targetPrice.toLocaleString('en-US')}`
        : `tiến vào vùng Entry ($${rule.zoneMin?.toLocaleString('en-US')} – $${rule.zoneMax?.toLocaleString('en-US')})`;

    triggeredAlerts.push({
      id: `ALT-PRICE-${rule.id}-${now}`,
      type: rule.condition === 'CROSS_ENTRY_ZONE' ? 'ENTRY_ZONE_HIT' : 'PRICE_THRESHOLD',
      priority: rule.condition === 'CROSS_ENTRY_ZONE' ? 'KHẨN CẤP' : 'CAO',
      symbol: rule.symbol,
      title: `${rule.symbol}: Giá ${conditionText}${sideText}`,
      message: `Giá trực tiếp đạt $${livePrice.toLocaleString('en-US')}${noteText}.`,
      timestamp: now,
      acknowledged: false,
      ruleId: rule.id,
      targetPrice: rule.targetPrice,
      suggestedSide: rule.suggestedSide,
    });

    return nextRule;
  });

  return {
    rules: nextRules,
    triggeredAlerts,
    changed,
  };
}

export function computeDistanceToThresholdPct(rule: PriceAlertRule, livePrice: number): number {
  if (!livePrice || livePrice <= 0) return 0;
  if (
    rule.condition === 'CROSS_ENTRY_ZONE' &&
    rule.zoneMin !== undefined &&
    rule.zoneMax !== undefined
  ) {
    if (livePrice >= rule.zoneMin && livePrice <= rule.zoneMax) return 0;
    const nearest = livePrice < rule.zoneMin ? rule.zoneMin : rule.zoneMax;
    return Number((((nearest - livePrice) / livePrice) * 100).toFixed(2));
  }
  return Number((((rule.targetPrice - livePrice) / livePrice) * 100).toFixed(2));
}

export type AlertCategoryFilter = 'ALL' | 'UNREAD' | 'EARLY' | 'PRICE' | 'SIGNALS';
export type AlertPriorityTier = 'CAO' | 'TRUNG BÌNH' | 'THẤP';
export type AlertPriorityFilter = 'ALL' | AlertPriorityTier;

export function normalizeAlertPriorityTier(priority: AlertEvent['priority']): AlertPriorityTier {
  if (priority === 'KHẨN CẤP' || priority === 'CAO') return 'CAO';
  if (priority === 'TRUNG BÌNH') return 'TRUNG BÌNH';
  return 'THẤP';
}

export function matchesAlertCategory(alert: AlertEvent, category: AlertCategoryFilter): boolean {
  if (category === 'UNREAD') return !alert.acknowledged;
  if (category === 'EARLY') {
    return (
      alert.type === 'EARLY_WARNING' ||
      alert.type === 'LIQUIDITY_ANOMALY' ||
      alert.type === 'FUNDING_EXTREME' ||
      alert.type === 'LIQUIDITY_SWEEP'
    );
  }
  if (category === 'PRICE') return alert.type === 'PRICE_THRESHOLD' || alert.type === 'ENTRY_ZONE_HIT';
  if (category === 'SIGNALS') {
    return alert.type === 'TP_HIT' || alert.type === 'SL_HIT' || alert.type === 'SIGNAL_CONFIRMATION';
  }
  return true;
}

export function filterAlerts(
  alerts: AlertEvent[],
  category: AlertCategoryFilter = 'ALL',
  priorityFilter: AlertPriorityFilter = 'ALL'
): AlertEvent[] {
  return alerts.filter((a) => {
    if (!matchesAlertCategory(a, category)) return false;
    if (priorityFilter !== 'ALL' && normalizeAlertPriorityTier(a.priority) !== priorityFilter) {
      return false;
    }
    return true;
  });
}

export function countAlertsByPriority(
  alerts: AlertEvent[],
  category: AlertCategoryFilter = 'ALL'
): Record<AlertPriorityFilter, number> {
  const counts: Record<AlertPriorityFilter, number> = {
    ALL: 0,
    CAO: 0,
    'TRUNG BÌNH': 0,
    THẤP: 0,
  };
  for (const a of alerts) {
    if (!matchesAlertCategory(a, category)) continue;
    counts.ALL += 1;
    counts[normalizeAlertPriorityTier(a.priority)] += 1;
  }
  return counts;
}
