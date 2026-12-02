export type PriceTargetRole = 'SUPPORT' | 'RESISTANCE' | 'TARGET';
export type PriceTargetDrawMode = 'AUTO' | PriceTargetRole;

export interface PriceTargetLine {
  id: string;
  symbol: string;
  price: number;
  role: PriceTargetRole;
  label: string;
  source: 'USER' | 'AUTO_SR';
  createdAt: number;
  updatedAt: number;
}

const STORAGE_PREFIX = 'nexus_price_targets_v1_';

export function roundTargetPrice(price: number, referencePrice?: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const ref = referencePrice && referencePrice > 0 ? referencePrice : price;
  if (ref >= 10_000) return Number(price.toFixed(1));
  if (ref >= 100) return Number(price.toFixed(2));
  if (ref >= 1) return Number(price.toFixed(3));
  if (ref >= 0.01) return Number(price.toFixed(5));
  return Number(price.toPrecision(4));
}

export function resolvePriceTargetRole(
  price: number,
  currentPrice: number,
  mode: PriceTargetDrawMode = 'AUTO'
): PriceTargetRole {
  if (mode !== 'AUTO') return mode;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return 'TARGET';
  return price < currentPrice ? 'SUPPORT' : 'RESISTANCE';
}

export function computePriceTargetDistancePct(
  targetPrice: number,
  currentPrice: number
): number {
  if (
    !Number.isFinite(targetPrice) ||
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0 ||
    targetPrice <= 0
  ) {
    return 0;
  }
  return Number((((targetPrice - currentPrice) / currentPrice) * 100).toFixed(2));
}

export function getPriceTargetRoleLabelVi(role: PriceTargetRole): string {
  switch (role) {
    case 'SUPPORT':
      return 'Hỗ trợ';
    case 'RESISTANCE':
      return 'Kháng cự';
    case 'TARGET':
    default:
      return 'Mục tiêu';
  }
}

export function getPriceTargetRoleLabel(
  role: PriceTargetRole,
  locale: 'vi' | 'en' = 'vi'
): string {
  if (locale === 'en') {
    switch (role) {
      case 'SUPPORT':
        return 'Support';
      case 'RESISTANCE':
        return 'Resistance';
      case 'TARGET':
      default:
        return 'Target';
    }
  }
  return getPriceTargetRoleLabelVi(role);
}

export function cyclePriceTargetRole(role: PriceTargetRole): PriceTargetRole {
  if (role === 'SUPPORT') return 'RESISTANCE';
  if (role === 'RESISTANCE') return 'TARGET';
  return 'SUPPORT';
}

export function defaultPriceTargetLabel(role: PriceTargetRole, index = 1): string {
  switch (role) {
    case 'SUPPORT':
      return `Hỗ trợ S${index}`;
    case 'RESISTANCE':
      return `Kháng cự R${index}`;
    case 'TARGET':
    default:
      return `Target #${index}`;
  }
}

export function svgYToPrice(
  svgY: number,
  padTop: number,
  plotH: number,
  minPrice: number,
  maxPrice: number,
  referencePrice?: number
): number {
  const safeH = Math.max(1e-9, plotH);
  const clampedY = Math.max(padTop, Math.min(padTop + safeH, svgY));
  const ratio = 1 - (clampedY - padTop) / safeH;
  const raw = minPrice + ratio * Math.max(1e-9, maxPrice - minPrice);
  return roundTargetPrice(raw, referencePrice ?? (minPrice + maxPrice) / 2);
}

export function createPriceTarget(params: {
  symbol: string;
  price: number;
  currentPrice: number;
  mode?: PriceTargetDrawMode;
  label?: string;
  source?: 'USER' | 'AUTO_SR';
  existingTargets?: PriceTargetLine[];
  nowMs?: number;
}): PriceTargetLine | null {
  const cleanPrice = roundTargetPrice(params.price, params.currentPrice);
  if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) return null;

  const now = params.nowMs ?? Date.now();
  const role = resolvePriceTargetRole(
    cleanPrice,
    params.currentPrice,
    params.mode ?? 'AUTO'
  );
  const sameRoleCount =
    (params.existingTargets ?? []).filter((t) => t.role === role).length + 1;
  const label = params.label?.trim() || defaultPriceTargetLabel(role, sameRoleCount);

  return {
    id: `pt_${now}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: params.symbol.toUpperCase(),
    price: cleanPrice,
    role,
    label,
    source: params.source ?? 'USER',
    createdAt: now,
    updatedAt: now,
  };
}

export function updatePriceTargetPrice(
  target: PriceTargetLine,
  newPrice: number,
  currentPrice: number,
  autoReclassify = false,
  nowMs = Date.now()
): PriceTargetLine {
  const cleanPrice = roundTargetPrice(newPrice, currentPrice || target.price);
  if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) return target;

  return {
    ...target,
    price: cleanPrice,
    role: autoReclassify
      ? resolvePriceTargetRole(cleanPrice, currentPrice, 'AUTO')
      : target.role,
    updatedAt: nowMs,
  };
}

export function sortPriceTargetsDesc(targets: PriceTargetLine[]): PriceTargetLine[] {
  return [...targets].sort((a, b) => b.price - a.price);
}

export function buildTargetsFromTechnicalLevels(params: {
  symbol: string;
  currentPrice: number;
  supportLevels?: number[];
  resistanceLevels?: number[];
  existingTargets?: PriceTargetLine[];
  nowMs?: number;
}): PriceTargetLine[] {
  const now = params.nowMs ?? Date.now();
  const existing = params.existingTargets ?? [];
  const next: PriceTargetLine[] = [...existing];
  const ref = params.currentPrice > 0 ? params.currentPrice : 1;

  const isDuplicatePrice = (price: number) =>
    next.some((t) => Math.abs(t.price - price) / Math.max(1e-9, ref) < 0.0025);

  const cleanSupports = (params.supportLevels ?? [])
    .filter((p) => Number.isFinite(p) && p > 0 && (params.currentPrice <= 0 || p <= params.currentPrice * 1.002))
    .sort((a, b) => b - a)
    .slice(0, 2);

  cleanSupports.forEach((lvl, idx) => {
    const rounded = roundTargetPrice(lvl, ref);
    if (rounded > 0 && !isDuplicatePrice(rounded)) {
      next.push({
        id: `pt_sr_s_${idx + 1}_${now}`,
        symbol: params.symbol.toUpperCase(),
        price: rounded,
        role: 'SUPPORT',
        label: `Hỗ trợ KT S${idx + 1}`,
        source: 'AUTO_SR',
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  const cleanResistances = (params.resistanceLevels ?? [])
    .filter((p) => Number.isFinite(p) && p > 0 && (params.currentPrice <= 0 || p >= params.currentPrice * 0.998))
    .sort((a, b) => a - b)
    .slice(0, 2);

  cleanResistances.forEach((lvl, idx) => {
    const rounded = roundTargetPrice(lvl, ref);
    if (rounded > 0 && !isDuplicatePrice(rounded)) {
      next.push({
        id: `pt_sr_r_${idx + 1}_${now}`,
        symbol: params.symbol.toUpperCase(),
        price: rounded,
        role: 'RESISTANCE',
        label: `Kháng cự KT R${idx + 1}`,
        source: 'AUTO_SR',
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  return sortPriceTargetsDesc(next);
}

export function mergeTargetsIntoPriceDomain(
  minPrice: number,
  maxPrice: number,
  targets: PriceTargetLine[]
): { min: number; max: number } {
  let min = minPrice;
  let max = maxPrice;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { min: minPrice, max: maxPrice };
  }

  for (const t of targets) {
    if (!Number.isFinite(t.price) || t.price <= 0) continue;
    // Expand domain to include drawn levels within a realistic +/-45% visual band
    if (t.price >= minPrice * 0.55 && t.price <= maxPrice * 1.45) {
      if (t.price < min) min = t.price;
      if (t.price > max) max = t.price;
    }
  }
  return { min, max };
}

export function loadStoredPriceTargets(symbol: string): PriceTargetLine[] {
  if (typeof window === 'undefined' || !symbol) return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${symbol.toUpperCase()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortPriceTargetsDesc(
      parsed.filter(
        (item): item is PriceTargetLine =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.price === 'number' &&
          Number.isFinite(item.price) &&
          item.price > 0 &&
          (item.role === 'SUPPORT' || item.role === 'RESISTANCE' || item.role === 'TARGET')
      )
    );
  } catch {
    return [];
  }
}

export function saveStoredPriceTargets(symbol: string, targets: PriceTargetLine[]): void {
  if (typeof window === 'undefined' || !symbol) return;
  try {
    const key = `${STORAGE_PREFIX}${symbol.toUpperCase()}`;
    if (targets.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(sortPriceTargetsDesc(targets)));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}
