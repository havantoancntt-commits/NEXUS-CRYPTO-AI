import { ScannerRow } from './types';

export type ScannerVolatilityTier = 'THẤP' | 'TRUNG BÌNH' | 'CAO' | 'CỰC ĐOAN';

export interface ScannerRowVolatilityProfile {
  /** 24h price standard deviation (% relative to 24h mean / spot price) */
  stdDev24hPct: number;
  /** 14-period 1H ATR as % of price (exact from klines or Parkinson-derived estimate) */
  atr1hPct: number;
  /** 24h high-low range % */
  range24hPct: number;
  /** Risk classification label based on normalized 24h price dispersion */
  tier: ScannerVolatilityTier;
  tierLabelVi: string;
  isExactKline: boolean;
}

function clampFinite(val: number, fallback = 0): number {
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

export function classifyScannerVolatilityTier(stdDev24hPct: number): {
  tier: ScannerVolatilityTier;
  tierLabelVi: string;
} {
  if (!Number.isFinite(stdDev24hPct) || stdDev24hPct < 1.0) {
    return { tier: 'THẤP', tierLabelVi: 'Thấp' };
  }
  if (stdDev24hPct < 2.0) {
    return { tier: 'TRUNG BÌNH', tierLabelVi: 'Vừa' };
  }
  if (stdDev24hPct < 3.5) {
    return { tier: 'CAO', tierLabelVi: 'Cao' };
  }
  return { tier: 'CỰC ĐOAN', tierLabelVi: 'Cực đoan' };
}

/**
 * Resolves unified 24h volatility risk metrics (24h price σ% and 1H ATR%) for any Scanner row.
 * Prefers exact trailing 24h candle calculations when available, and falls back deterministically
 * to Parkinson / range dispersion when only 24h high-low ticker bounds are present.
 */
export function resolveScannerRowVolatility(row: ScannerRow): ScannerRowVolatilityProfile {
  const high = row.ticker.high24h;
  const low = row.ticker.low24h;
  const price = row.ticker.price;

  const computedRange =
    low > 0 && high >= low
      ? ((high - low) / low) * 100
      : clampFinite(row.volatilityPct, 0);
  const range24hPct = Number(clampFinite(row.volatilityPct > 0 ? row.volatilityPct : computedRange).toFixed(2));

  const hasExactStd =
    typeof row.priceStdDev24hPct === 'number' &&
    Number.isFinite(row.priceStdDev24hPct) &&
    row.priceStdDev24hPct > 0;
  const hasExactAtr =
    typeof row.atr1hPct === 'number' &&
    Number.isFinite(row.atr1hPct) &&
    row.atr1hPct > 0;

  // Parkinson-calibrated range -> 24h price std dev approximation when hourly klines aren't fetched
  const estStdFromRange =
    high > 0 && low > 0 && high >= low && price > 0
      ? Number(Math.max(0.05, range24hPct / 3.464).toFixed(2))
      : Number((range24hPct / 3.464).toFixed(2));

  // Empirical 1H ATR% approximation from 24h range (True Range per hour ~ Range_24h / sqrt(24) * 1.15)
  const estAtr1hFromRange = Number(Math.max(0.05, (range24hPct / Math.sqrt(24)) * 1.12).toFixed(2));

  const stdDev24hPct = hasExactStd ? Number(row.priceStdDev24hPct!.toFixed(2)) : estStdFromRange;
  const atr1hPct = hasExactAtr ? Number(row.atr1hPct!.toFixed(2)) : estAtr1hFromRange;
  const isExactKline = row.volatilitySource === 'KLINE_EXACT' || (hasExactStd && hasExactAtr);

  const { tier, tierLabelVi } = classifyScannerVolatilityTier(stdDev24hPct);

  return {
    stdDev24hPct,
    atr1hPct,
    range24hPct,
    tier,
    tierLabelVi,
    isExactKline,
  };
}

export function compareScannerVolatilityDesc(a: ScannerRow, b: ScannerRow): number {
  const va = resolveScannerRowVolatility(a);
  const vb = resolveScannerRowVolatility(b);
  if (vb.stdDev24hPct !== va.stdDev24hPct) {
    return vb.stdDev24hPct - va.stdDev24hPct;
  }
  return vb.atr1hPct - va.atr1hPct;
}
