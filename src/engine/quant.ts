import { analyzeAdvancedQuant } from './advancedQuant';
import { TIMEFRAME_MS } from './candlestick';
import { LiquidityMetrics, OHLCV, QuantMetrics, TechnicalMetrics, Timeframe } from './types';

function sanitizePeriod(period: number, fallback: number): number {
  if (!Number.isFinite(period) || period < 1) return fallback;
  return Math.max(1, Math.floor(period));
}

export function calcSMA(values: number[], period: number): number[] {
  const safePeriod = Number.isFinite(period) && period >= 1 ? Math.floor(period) : 0;
  const result: number[] = new Array(values.length).fill(NaN);
  if (safePeriod <= 0 || values.length < safePeriod) return result;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const val = values[i];
    if (!Number.isFinite(val)) return new Array(values.length).fill(NaN);
    sum += val;
    if (i >= safePeriod) sum -= values[i - safePeriod];
    if (i >= safePeriod - 1) result[i] = sum / safePeriod;
  }
  return result;
}

export function calcEMA(values: number[], period: number): number[] {
  const safePeriod = Number.isFinite(period) && period >= 1 ? Math.floor(period) : 0;
  const result: number[] = new Array(values.length).fill(NaN);
  if (safePeriod <= 0 || values.length < safePeriod) return result;
  const k = 2 / (safePeriod + 1);
  let sum = 0;
  for (let i = 0; i < safePeriod; i++) {
    if (!Number.isFinite(values[i])) return new Array(values.length).fill(NaN);
    sum += values[i];
  }
  let prev = sum / safePeriod;
  result[safePeriod - 1] = prev;
  for (let i = safePeriod; i < values.length; i++) {
    if (!Number.isFinite(values[i])) return result;
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function calcRSI(closes: number[], period = 14): number[] {
  const safePeriod = sanitizePeriod(period, 14);
  const result: number[] = new Array(closes.length).fill(NaN);
  if (!Number.isFinite(period) || period < 1 || closes.length <= safePeriod) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= safePeriod; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / safePeriod;
  let avgLoss = lossSum / safePeriod;
  result[safePeriod] =
    avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = safePeriod + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (safePeriod - 1) + gain) / safePeriod;
    avgLoss = (avgLoss * (safePeriod - 1) + loss) / safePeriod;
    result[i] =
      avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

export function calcMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  const f = sanitizePeriod(fast, 12);
  const s = Math.max(f + 1, sanitizePeriod(slow, 26));
  const sig = sanitizePeriod(signal, 9);
  const emaFast = calcEMA(closes, f);
  const emaSlow = calcEMA(closes, s);
  const macdLine = closes.map((_, i) =>
    Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i]) ? emaFast[i] - emaSlow[i] : NaN
  );

  const validStart = macdLine.findIndex((v) => Number.isFinite(v));
  const signalLine: number[] = new Array(closes.length).fill(NaN);
  if (validStart !== -1 && closes.length - validStart >= sig) {
    const macdValid = macdLine.slice(validStart);
    const sigValid = calcEMA(macdValid, sig);
    for (let i = 0; i < sigValid.length; i++) {
      signalLine[validStart + i] = sigValid[i];
    }
  }
  const histogram = closes.map((_, i) =>
    Number.isFinite(macdLine[i]) && Number.isFinite(signalLine[i]) ? macdLine[i] - signalLine[i] : NaN
  );
  return { macdLine, signalLine, histogram };
}

export function calcATR(candles: OHLCV[], period = 14): number[] {
  const safePeriod = Number.isFinite(period) && period >= 1 ? Math.floor(period) : 0;
  const result: number[] = new Array(candles.length).fill(NaN);
  if (safePeriod <= 0 || candles.length <= safePeriod) return result;
  const tr: number[] = new Array(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const hl = candles[i].high - candles[i].low;
    const hc = Math.abs(candles[i].high - candles[i - 1].close);
    const lc = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(hl, hc, lc);
  }
  let atrSum = 0;
  for (let i = 1; i <= safePeriod; i++) atrSum += tr[i];
  let atr = atrSum / safePeriod;
  result[safePeriod] = atr;
  for (let i = safePeriod + 1; i < candles.length; i++) {
    atr = (atr * (safePeriod - 1) + tr[i]) / safePeriod;
    result[i] = atr;
  }
  return result;
}

export function calcADX(candles: OHLCV[], period = 14): number[] {
  const safePeriod = Number.isFinite(period) && period >= 1 ? Math.floor(period) : 0;
  const result: number[] = new Array(candles.length).fill(NaN);
  if (safePeriod <= 0 || candles.length <= safePeriod * 2) return result;

  const plusDM: number[] = new Array(candles.length).fill(0);
  const minusDM: number[] = new Array(candles.length).fill(0);
  const tr: number[] = new Array(candles.length).fill(0);

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }

  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 1; i <= safePeriod; i++) {
    trSmooth += tr[i];
    plusSmooth += plusDM[i];
    minusSmooth += minusDM[i];
  }

  const dx: number[] = new Array(candles.length).fill(NaN);
  for (let i = safePeriod; i < candles.length; i++) {
    if (i > safePeriod) {
      trSmooth = trSmooth - trSmooth / safePeriod + tr[i];
      plusSmooth = plusSmooth - plusSmooth / safePeriod + plusDM[i];
      minusSmooth = minusSmooth - minusSmooth / safePeriod + minusDM[i];
    }
    const pdi = trSmooth === 0 ? 0 : (100 * plusSmooth) / trSmooth;
    const mdi = trSmooth === 0 ? 0 : (100 * minusSmooth) / trSmooth;
    const denom = pdi + mdi;
    dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom;
  }

  let adxSum = 0;
  for (let i = safePeriod; i < safePeriod * 2; i++) {
    adxSum += Number.isFinite(dx[i]) ? dx[i] : 0;
  }
  let adx = adxSum / safePeriod;
  result[safePeriod * 2 - 1] = adx;
  for (let i = safePeriod * 2; i < candles.length; i++) {
    const curDx = Number.isFinite(dx[i]) ? dx[i] : adx;
    adx = (adx * (safePeriod - 1) + curDx) / safePeriod;
    result[i] = adx;
  }
  return result;
}

export function calcBollingerBands(closes: number[], period = 20, mult = 2) {
  const safePeriod = Number.isFinite(period) && period >= 2 ? Math.floor(period) : 20;
  const safeMult = Number.isFinite(mult) && mult > 0 ? mult : 2;
  const middle = calcSMA(closes, safePeriod);
  const upper: number[] = new Array(closes.length).fill(NaN);
  const lower: number[] = new Array(closes.length).fill(NaN);
  for (let i = safePeriod - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (!Number.isFinite(mean)) continue;
    let variance = 0;
    for (let j = i - safePeriod + 1; j <= i; j++) {
      variance += Math.pow(closes[j] - mean, 2);
    }
    const std = Math.sqrt(variance / safePeriod);
    upper[i] = mean + safeMult * std;
    lower[i] = mean - safeMult * std;
  }
  return { upper, middle, lower };
}

function sumTypicalVwap(slice: OHLCV[], fallbackClose: number): number {
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    vol += c.volume;
  }
  return vol > 0 ? pv / vol : fallbackClose;
}

export function calcRollingVWAP(candles: OHLCV[], timeframe: Timeframe = '15m'): number {
  if (candles.length === 0) return 0;
  const intervalMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS['15m'];
  const bars24h = Math.max(14, Math.min(candles.length, Math.round(86_400_000 / intervalMs)));
  const recent = candles.slice(-bars24h);
  return sumTypicalVwap(recent, candles[candles.length - 1].close);
}

export function calcSessionVWAP(candles: OHLCV[], timeframe: Timeframe = '15m'): number {
  if (candles.length === 0) return 0;
  const last = candles[candles.length - 1];
  if (timeframe === '1d' || timeframe === '1w') {
    return calcRollingVWAP(candles, timeframe);
  }
  const utcDayStart = Math.floor(last.time / 86_400_000) * 86_400_000;
  const sessionBars = candles.filter((c) => c.time >= utcDayStart);
  if (sessionBars.length >= 2) {
    const sessionVol = sessionBars.reduce((acc, c) => acc + c.volume, 0);
    if (sessionVol > 0) {
      return sumTypicalVwap(sessionBars, last.close);
    }
  }
  return calcRollingVWAP(candles, timeframe);
}

export function calcAnchoredVWAP(candles: OHLCV[], lookback = 50): number {
  if (candles.length === 0) return 0;
  const startOffset = Math.max(0, candles.length - lookback);
  let minIdx = startOffset;
  let maxIdx = startOffset;
  for (let i = startOffset; i < candles.length; i++) {
    if (candles[i].low < candles[minIdx].low) minIdx = i;
    if (candles[i].high > candles[maxIdx].high) maxIdx = i;
  }
  const anchorIdx = candles[candles.length - 1].close >= (candles[minIdx].low + candles[maxIdx].high) / 2 ? minIdx : maxIdx;
  return sumTypicalVwap(candles.slice(anchorIdx), candles[candles.length - 1].close);
}

export function calcVWAP(candles: OHLCV[], timeframe: Timeframe = '15m'): number {
  return calcSessionVWAP(candles, timeframe);
}

export function calcStochastic(
  candles: OHLCV[],
  kPeriod = 14,
  dPeriod = 3
): { k: number; d: number } {
  const safeK = sanitizePeriod(kPeriod, 14);
  const safeD = sanitizePeriod(dPeriod, 3);
  if (candles.length < safeK) return { k: 50, d: 50 };
  const kSeries: number[] = [];
  for (let i = safeK - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - safeK + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const span = hi - lo;
    const kVal = span > 0 ? ((candles[i].close - lo) / span) * 100 : 50;
    kSeries.push(Math.max(0, Math.min(100, kVal)));
  }
  const latestK = kSeries[kSeries.length - 1] ?? 50;
  const dWin = kSeries.slice(-safeD);
  const latestD = dWin.length > 0 ? dWin.reduce((a, b) => a + b, 0) / dWin.length : latestK;
  return {
    k: Number(latestK.toFixed(1)),
    d: Number(latestD.toFixed(1)),
  };
}

export function calcCCI(candles: OHLCV[], period = 20): number {
  const safePeriod = sanitizePeriod(period, 20);
  if (candles.length < safePeriod) return 0;
  const win = candles.slice(-safePeriod);
  const tps = win.map((c) => (c.high + c.low + c.close) / 3);
  const smaTp = tps.reduce((a, b) => a + b, 0) / safePeriod;
  const meanDev = tps.reduce((a, b) => a + Math.abs(b - smaTp), 0) / safePeriod;
  if (meanDev <= 1e-12) return 0;
  const latestTp = tps[tps.length - 1];
  return Number(((latestTp - smaTp) / (0.015 * meanDev)).toFixed(1));
}

export function calcMFI(candles: OHLCV[], period = 14): number {
  const safePeriod = sanitizePeriod(period, 14);
  if (candles.length <= safePeriod) return 50;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = candles.length - safePeriod; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const rawFlow = tp * Math.max(0, candles[i].volume);
    if (tp > prevTp) posFlow += rawFlow;
    else if (tp < prevTp) negFlow += rawFlow;
  }
  if (posFlow === 0 && negFlow === 0) return 50;
  if (negFlow === 0) return 100;
  const ratio = posFlow / negFlow;
  return Number((100 - 100 / (1 + ratio)).toFixed(1));
}

export function calcOBVTrend(candles: OHLCV[]): 'UP' | 'DOWN' | 'FLAT' {
  if (candles.length < 12) return 'FLAT';
  const obv: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const prev = obv[i - 1];
    const vol = Number.isFinite(candles[i].volume) ? Math.max(0, candles[i].volume) : 0;
    if (candles[i].close > candles[i - 1].close) obv.push(prev + vol);
    else if (candles[i].close < candles[i - 1].close) obv.push(prev - vol);
    else obv.push(prev);
  }
  const latest = obv[obv.length - 1];
  const sma10 = obv.slice(-10).reduce((a, b) => a + b, 0) / 10;
  const scale = Math.max(
    1e-9,
    Math.abs(sma10),
    candles.slice(-10).reduce((a, c) => a + Math.max(0, c.volume), 0) * 0.05
  );
  const diffRatio = (latest - sma10) / scale;
  if (diffRatio > 0.05) return 'UP';
  if (diffRatio < -0.05) return 'DOWN';
  return 'FLAT';
}

export function calcVolumeProfile(
  candles: OHLCV[],
  bins = 24
): {
  poc: number;
  vah: number;
  val: number;
  ready: boolean;
  status: 'READY' | 'NOT_READY';
  isApproximation: boolean;
  approximationNote: string;
} {
  const approximationNote =
    'OHLCV typical-price binned approximation (not institutional L3 tick volume-at-price).';
  const safeBins = Number.isFinite(bins) ? Math.floor(bins) : 0;
  if (safeBins < 4 || safeBins > 200) {
    return {
      poc: 0,
      vah: 0,
      val: 0,
      ready: false,
      status: 'NOT_READY',
      isApproximation: true,
      approximationNote: `${approximationNote} Invalid bins=${bins} (must be between 4 and 200).`,
    };
  }

  const win = candles.slice(-Math.min(candles.length, 100));
  if (win.length < 10) {
    return {
      poc: 0,
      vah: 0,
      val: 0,
      ready: false,
      status: 'NOT_READY',
      isApproximation: true,
      approximationNote,
    };
  }

  let minLo = Infinity;
  let maxHi = -Infinity;
  let totalPositiveVol = 0;
  for (const c of win) {
    if (!Number.isFinite(c.low) || !Number.isFinite(c.high) || !Number.isFinite(c.close)) continue;
    if (c.low < minLo) minLo = c.low;
    if (c.high > maxHi) maxHi = c.high;
    if (Number.isFinite(c.volume) && c.volume > 0) {
      totalPositiveVol += c.volume;
    }
  }

  if (totalPositiveVol <= 0 || !Number.isFinite(minLo) || !Number.isFinite(maxHi)) {
    return {
      poc: 0,
      vah: 0,
      val: 0,
      ready: false,
      status: 'NOT_READY',
      isApproximation: true,
      approximationNote: `${approximationNote} Zero reported volume in candle window.`,
    };
  }

  if (maxHi <= minLo) {
    const close = win[win.length - 1].close;
    return {
      poc: close,
      vah: close,
      val: close,
      ready: true,
      status: 'READY',
      isApproximation: true,
      approximationNote,
    };
  }

  const step = (maxHi - minLo) / safeBins;
  const volumes = new Array<number>(safeBins).fill(0);
  let totalVol = 0;

  for (const c of win) {
    if (!Number.isFinite(c.volume) || c.volume <= 0) continue; // Never fabricate synthetic volume=1
    const tp = (c.high + c.low + c.close) / 3;
    const idx = Math.max(0, Math.min(safeBins - 1, Math.floor((tp - minLo) / step)));
    volumes[idx] += c.volume;
    totalVol += c.volume;
  }

  if (totalVol <= 0) {
    return {
      poc: 0,
      vah: 0,
      val: 0,
      ready: false,
      status: 'NOT_READY',
      isApproximation: true,
      approximationNote,
    };
  }

  let pocIdx = 0;
  for (let i = 1; i < safeBins; i++) {
    if (volumes[i] > volumes[pocIdx]) pocIdx = i;
  }

  let covered = volumes[pocIdx];
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  const target = totalVol * 0.7;
  while (covered < target && (loIdx > 0 || hiIdx < safeBins - 1)) {
    const leftVol = loIdx > 0 ? volumes[loIdx - 1] : -1;
    const rightVol = hiIdx < safeBins - 1 ? volumes[hiIdx + 1] : -1;
    if (rightVol >= leftVol && hiIdx < safeBins - 1) {
      hiIdx++;
      covered += volumes[hiIdx];
    } else if (loIdx > 0) {
      loIdx--;
      covered += volumes[loIdx];
    } else {
      break;
    }
  }

  const poc = Number((minLo + (pocIdx + 0.5) * step).toFixed(6));
  const vah = Number((minLo + (hiIdx + 1) * step).toFixed(6));
  const val = Number((minLo + loIdx * step).toFixed(6));

  return {
    poc,
    vah: Math.max(poc, vah),
    val: Math.min(poc, val),
    ready: true,
    status: 'READY',
    isApproximation: true,
    approximationNote,
  };
}

function wilsonCi95(wins: number, trials: number): [number, number] {
  if (trials <= 0) return [0, 100];
  const z = 1.96;
  const p = wins / trials;
  const denom = 1 + (z * z) / trials;
  const center = (p + (z * z) / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * trials)) / trials)) / denom;
  return [
    Number(Math.max(0, (center - half) * 100).toFixed(1)),
    Number(Math.min(100, (center + half) * 100).toFixed(1)),
  ];
}

function findSwings(candles: OHLCV[], left = 3, right = 3) {
  const highs: Array<{ index: number; price: number }> = [];
  const lows: Array<{ index: number; price: number }> = [];
  for (let i = left; i < candles.length - right; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) isHigh = false;
      if (candles[j].low <= candles[i].low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: candles[i].high });
    if (isLow) lows.push({ index: i, price: candles[i].low });
  }
  return { highs, lows };
}

function detectCandlestickPattern(candles: OHLCV[]): string {
  if (candles.length < 3) return 'Không rõ';
  const curr = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const body = Math.abs(curr.close - curr.open);
  const range = Math.max(curr.high - curr.low, 1e-9);
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;

  const prevBull = prev.close > prev.open;
  const currBull = curr.close > curr.open;

  if (!prevBull && currBull && curr.open <= prev.close && curr.close >= prev.open && body > Math.abs(prev.close - prev.open)) {
    return 'Nhấn chìm tăng (Bullish Engulfing)';
  }
  if (prevBull && !currBull && curr.open >= prev.close && curr.close <= prev.open && body > Math.abs(prev.close - prev.open)) {
    return 'Nhấn chìm giảm (Bearish Engulfing)';
  }
  if (lowerWick > body * 2.2 && upperWick < body * 0.8) {
    return 'Pin Bar rút chân dưới (Bullish Rejection)';
  }
  if (upperWick > body * 2.2 && lowerWick < body * 0.8) {
    return 'Pin Bar rút râu trên (Bearish Rejection)';
  }
  if (body / range < 0.12) {
    return 'Doji lưỡng lự';
  }
  if (curr.high < prev.high && curr.low > prev.low) {
    return 'Inside Bar (Tích lũy nén)';
  }
  return currBull ? 'Nến thân tăng tiêu chuẩn' : 'Nến thân giảm tiêu chuẩn';
}

export function analyzeTechnicals(candles: OHLCV[], timeframe: Timeframe): TechnicalMetrics {
  const n = candles.length;
  const last = candles[n - 1] ?? { close: 0, high: 0, low: 0, open: 0, volume: 0, time: Date.now() };
  const closes = candles.map((c) => c.close);

  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const ema50Arr = calcEMA(closes, 50);
  const ema200Ready = n >= 200;
  const ema200Arr = ema200Ready ? calcEMA(closes, 200) : [];
  const sma20Arr = calcSMA(closes, 20);
  const rsiArr = calcRSI(closes, 14);
  const macd = calcMACD(closes);
  const atrArr = calcATR(candles, 14);
  const adxArr = calcADX(candles, 14);
  const bb = calcBollingerBands(closes, 20, 2);

  const pick = (arr: number[], fallback: number) => {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (Number.isFinite(arr[i])) return arr[i];
    }
    return fallback;
  };

  const currentPrice = last.close;
  const ema9 = pick(ema9Arr, currentPrice);
  const ema21 = pick(ema21Arr, currentPrice);
  const ema50 = pick(ema50Arr, currentPrice);
  const ema200 = ema200Ready ? pick(ema200Arr, currentPrice) : 0;
  const sma20 = pick(sma20Arr, currentPrice);
  const rsi14 = pick(rsiArr, 50);
  const macdLine = pick(macd.macdLine, 0);
  const macdSignal = pick(macd.signalLine, 0);
  const macdHistogram = pick(macd.histogram, 0);
  const atr14 = pick(atrArr, currentPrice * 0.02);
  const atrPct = currentPrice > 0 ? (atr14 / currentPrice) * 100 : 0;
  const adx14Ready = n > 28;
  const adx14 = pick(adxArr, 20);
  const bbUpper = pick(bb.upper, currentPrice * 1.02);
  const bbMiddle = pick(bb.middle, currentPrice);
  const bbLower = pick(bb.lower, currentPrice * 0.98);
  const bbWidthPct = bbMiddle > 0 ? ((bbUpper - bbLower) / bbMiddle) * 100 : 0;

  const sessionVwap = calcSessionVWAP(candles, timeframe);
  const rollingVwap = calcRollingVWAP(candles, timeframe);
  const anchoredVwap = calcAnchoredVWAP(candles);
  const vwap = sessionVwap;

  const stochastic = calcStochastic(candles, 14, 3);
  const cci20 = calcCCI(candles, 20);
  const mfi14 = calcMFI(candles, 14);
  const obvTrend = calcOBVTrend(candles);
  const volumeProfile = calcVolumeProfile(candles, 24);
  const roc12 =
    n > 12 && closes[n - 13] > 0
      ? Number((((currentPrice - closes[n - 13]) / closes[n - 13]) * 100).toFixed(2))
      : 0;
  const momentum10 =
    n > 10 && closes[n - 11] > 0
      ? Number((((currentPrice / closes[n - 11]) - 1) * 100).toFixed(2))
      : 0;

  const { highs, lows } = findSwings(candles, 3, 3);
  let structure: TechnicalMetrics['structure'] = 'ĐI NGANG (RANGE)';
  let bosDetected: TechnicalMetrics['bosDetected'] = 'KHÔNG';
  let chochDetected: TechnicalMetrics['chochDetected'] = 'KHÔNG';

  if (highs.length >= 2 && lows.length >= 2) {
    const h1 = highs[highs.length - 2].price;
    const h2 = highs[highs.length - 1].price;
    const l1 = lows[lows.length - 2].price;
    const l2 = lows[lows.length - 1].price;

    if (h2 > h1 && l2 > l1) {
      structure = 'TĂNG (HH/HL)';
      if (currentPrice > h2) bosDetected = 'TĂNG';
      if (currentPrice < l2) chochDetected = 'GIẢM';
    } else if (h2 < h1 && l2 < l1) {
      structure = 'GIẢM (LH/LL)';
      if (currentPrice < l2) bosDetected = 'GIẢM';
      if (currentPrice > h2) chochDetected = 'TĂNG';
    } else {
      if (currentPrice > h2) bosDetected = 'TĂNG';
      else if (currentPrice < l2) bosDetected = 'GIẢM';
    }
  }

  const supportLevels = lows
    .slice(-4)
    .map((l) => l.price)
    .filter((p) => p <= currentPrice * 1.01)
    .sort((a, b) => b - a)
    .slice(0, 3);

  const resistanceLevels = highs
    .slice(-4)
    .map((h) => h.price)
    .filter((p) => p >= currentPrice * 0.99)
    .sort((a, b) => a - b)
    .slice(0, 3);

  // Orthogonal trendScore buckets (max magnitude 100 when ema200Ready)
  let trendScore = 0;
  // 1. EMA Alignment (max ±28)
  trendScore += currentPrice > ema21 ? 10 : -10;
  trendScore += ema9 > ema21 ? 9 : -9;
  trendScore += ema21 > ema50 ? 9 : -9;
  // 2. Macro 200-EMA only when genuinely warmed up (max ±14)
  if (ema200Ready && ema200 > 0) {
    trendScore += currentPrice > ema200 ? 14 : -14;
  }
  // 3. Momentum / MACD (max ±18)
  trendScore += macdHistogram > 0 ? 10 : -10;
  trendScore += macdLine > 0 ? 8 : -8;
  // 4. Bounded Oscillator + Volume Flow (max ±16)
  if (rsi14 > 54 && rsi14 < 74) trendScore += 10;
  else if (rsi14 < 46 && rsi14 > 26) trendScore -= 10;
  if (mfi14 > 55 && obvTrend === 'UP') trendScore += 6;
  else if (mfi14 < 45 && obvTrend === 'DOWN') trendScore -= 6;
  // 5. Market Structure (max ±16)
  if (structure === 'TĂNG (HH/HL)') trendScore += 16;
  else if (structure === 'GIẢM (LH/LL)') trendScore -= 16;
  // 6. Session VWAP Anchor (max ±8)
  if (sessionVwap > 0) {
    trendScore += currentPrice > sessionVwap ? 8 : -8;
  }

  trendScore = Math.max(-100, Math.min(100, trendScore));

  // Ichimoku Cloud with proper 26-bar forward shift (evaluated at t - 26 for bar t)
  const sliceMidAt = (endIdx: number, len: number) => {
    const safeEnd = Math.max(0, Math.min(n - 1, endIdx));
    const startIdx = Math.max(0, safeEnd - len + 1);
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = startIdx; i <= safeEnd; i++) {
      if (candles[i].high > hi) hi = candles[i].high;
      if (candles[i].low < lo) lo = candles[i].low;
    }
    return Number.isFinite(hi) && Number.isFinite(lo) ? (hi + lo) / 2 : currentPrice;
  };
  const tenkan = sliceMidAt(n - 1, 9);
  const kijun = sliceMidAt(n - 1, 26);
  const cloudReady = n >= 78;
  const cloudRefIdx = Math.max(0, n - 1 - 26);
  const senkouA =
    n >= 52
      ? (sliceMidAt(cloudRefIdx, 9) + sliceMidAt(cloudRefIdx, 26)) / 2
      : (tenkan + kijun) / 2;
  const senkouB = n >= 52 ? sliceMidAt(cloudRefIdx, 52) : sliceMidAt(n - 1, 52);
  const cloudTop = Math.max(senkouA, senkouB);
  const cloudBottom = Math.min(senkouA, senkouB);
  const cloudBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    currentPrice > cloudTop ? 'BULLISH' : currentPrice < cloudBottom ? 'BEARISH' : 'NEUTRAL';
  const chikouRefClose = candles[Math.max(0, n - 1 - 26)]?.close ?? currentPrice;
  const chikouBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    currentPrice > chikouRefClose * 1.003
      ? 'BULLISH'
      : currentPrice < chikouRefClose * 0.997
      ? 'BEARISH'
      : 'NEUTRAL';

  // Fibonacci retracement from 50-bar swing range
  const fibWin = candles.slice(-Math.min(candles.length, 50));
  const swingHigh = Math.max(...fibWin.map((c) => c.high));
  const swingLow = Math.min(...fibWin.map((c) => c.low));
  const fibSpan = Math.max(1e-9, swingHigh - swingLow);
  const isUptrend = currentPrice >= (swingHigh + swingLow) / 2;
  const fib382 = isUptrend ? swingHigh - fibSpan * 0.382 : swingLow + fibSpan * 0.382;
  const fib500 = swingLow + fibSpan * 0.5;
  const fib618 = isUptrend ? swingHigh - fibSpan * 0.618 : swingLow + fibSpan * 0.618;
  const fib786 = isUptrend ? swingHigh - fibSpan * 0.786 : swingLow + fibSpan * 0.786;

  const indicatorReadiness = {
    ema9: n >= 9,
    ema21: n >= 21,
    ema50: n >= 50,
    ema200: ema200Ready,
    rsi14: n > 14,
    macd: n >= 34,
    atr14: n > 14,
    adx14: adx14Ready,
    bollingerBands: n >= 20,
    stochastic: n >= 14,
    cci20: n >= 20,
    mfi14: n > 14 && candles.some((c) => c.volume > 0),
    obvTrend: n >= 12 && candles.some((c) => c.volume > 0),
    volumeProfile: volumeProfile.ready,
    ichimokuCloud: cloudReady,
  };
  const notReadyIndicators = Object.entries(indicatorReadiness)
    .filter(([, ready]) => !ready)
    .map(([name]) => name);

  return {
    timeframe,
    currentPrice,
    ema9,
    ema21,
    ema50,
    ema200,
    ema200Ready,
    sma20,
    rsi14,
    macdLine,
    macdSignal,
    macdHistogram,
    atr14,
    atrPct,
    adx14,
    bbUpper,
    bbMiddle,
    bbLower,
    bbWidthPct,
    vwap,
    sessionVwap,
    rollingVwap,
    anchoredVwap,
    stochastic,
    cci20,
    roc12,
    momentum10,
    obvTrend,
    mfi14,
    volumeProfile,
    indicatorReadiness,
    notReadyIndicators,
    structure,
    bosDetected,
    chochDetected,
    supportLevels,
    resistanceLevels,
    candlestickPattern: detectCandlestickPattern(candles),
    trendScore,
    ichimoku: {
      tenkan: Number(tenkan.toFixed(6)),
      kijun: Number(kijun.toFixed(6)),
      senkouA: Number(senkouA.toFixed(6)),
      senkouB: Number(senkouB.toFixed(6)),
      cloudBias,
      chikouBias,
      cloudReady,
    },
    fibonacci: {
      swingHigh: Number(swingHigh.toFixed(6)),
      swingLow: Number(swingLow.toFixed(6)),
      fib382: Number(fib382.toFixed(6)),
      fib500: Number(fib500.toFixed(6)),
      fib618: Number(fib618.toFixed(6)),
      fib786: Number(fib786.toFixed(6)),
    },
  };
}

export function analyzeLiquidityAndSMC(candles: OHLCV[]): LiquidityMetrics {
  const { highs, lows } = findSwings(candles, 3, 3);
  const current = candles[candles.length - 1];
  const prev = candles[candles.length - 2] ?? current;

  const buySidePools = highs.slice(-3).map((h) => h.price);
  const sellSidePools = lows.slice(-3).map((l) => l.price);

  const equalHighs: number[] = [];
  for (let i = 1; i < highs.length; i++) {
    if (Math.abs(highs[i].price - highs[i - 1].price) / highs[i].price < 0.0035) {
      equalHighs.push((highs[i].price + highs[i - 1].price) / 2);
    }
  }
  const equalLows: number[] = [];
  for (let i = 1; i < lows.length; i++) {
    if (Math.abs(lows[i].price - lows[i - 1].price) / lows[i].price < 0.0035) {
      equalLows.push((lows[i].price + lows[i - 1].price) / 2);
    }
  }

  const fairValueGaps: LiquidityMetrics['fairValueGaps'] = [];
  for (let i = Math.max(2, candles.length - 30); i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c2 = candles[i];
    if (c2.low > c0.high) {
      fairValueGaps.push({ type: 'BULLISH_FVG', bottom: c0.high, top: c2.low });
    } else if (c2.high < c0.low) {
      fairValueGaps.push({ type: 'BEARISH_FVG', bottom: c2.high, top: c0.low });
    }
  }

  let liquiditySweep: LiquidityMetrics['liquiditySweep'] = 'KHÔNG';
  const lastSwingLow = lows[lows.length - 1]?.price;
  const lastSwingHigh = highs[highs.length - 1]?.price;
  if (lastSwingLow && current.low < lastSwingLow && current.close > lastSwingLow) {
    liquiditySweep = 'SWEEP_LOW_BULLISH';
  } else if (lastSwingHigh && current.high > lastSwingHigh && current.close < lastSwingHigh) {
    liquiditySweep = 'SWEEP_HIGH_BEARISH';
  }

  let trapRisk: LiquidityMetrics['trapRisk'] = 'THẤP';
  if (lastSwingHigh && prev.close > lastSwingHigh && current.close < lastSwingHigh) {
    trapRisk = 'BULL_TRAP';
  } else if (lastSwingLow && prev.close < lastSwingLow && current.close > lastSwingLow) {
    trapRisk = 'BEAR_TRAP';
  }

  let nearestOrderBlock: LiquidityMetrics['nearestOrderBlock'] = null;
  for (let i = candles.length - 4; i >= Math.max(1, candles.length - 40); i--) {
    const c = candles[i];
    const next = candles[i + 1];
    const next2 = candles[i + 2];
    if (c.close < c.open && next.close > next.open && next2.close > c.high) {
      nearestOrderBlock = { type: 'DEMAND', high: c.high, low: c.low };
      break;
    }
    if (c.close > c.open && next.close < next.open && next2.close < c.low) {
      nearestOrderBlock = { type: 'SUPPLY', high: c.high, low: c.low };
      break;
    }
  }

  return {
    buySidePools,
    sellSidePools,
    equalHighs: equalHighs.slice(-2),
    equalLows: equalLows.slice(-2),
    fairValueGaps: fairValueGaps.slice(-4),
    nearestOrderBlock,
    liquiditySweep,
    trapRisk,
  };
}

export function analyzeQuantMetrics(
  candles: OHLCV[],
  timeframe: Timeframe,
  btcCandles?: OHLCV[]
): QuantMetrics {
  const closes = candles.map((c) => c.close).filter((v) => v > 0);
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    returns.push(Math.log(closes[i] / closes[i - 1]));
  }
  const n = returns.length;
  if (n < 15) {
    return {
      sampleSize: n,
      annualizedVolatilityPct: 0,
      sharpeEstimate: 0,
      sortinoEstimate: 0,
      maxDrawdownWindowPct: 0,
      momentumZScore: 0,
      meanReversionZScore: 0,
      historicalBullContinuationProb: 50,
      historicalBearContinuationProb: 50,
      continuationSampleCount: 0,
      continuationStatus: 'INSUFFICIENT_SAMPLE',
      bullContinuationCi95: [0, 100],
      bearContinuationCi95: [0, 100],
      roundTripCostR: 0,
      expectedValueR: null,
      expectedValueStatus: 'UNVERIFIED_REQUIRES_STRATEGY_OUTCOMES',
      trendContinuationFreqPct: 50,
      forecastProbabilityPct: null,
      calibratedProbabilityPct: null,
      calibrationStatus: 'NOT_CALIBRATED',
      volatilityRegime: 'BÌNH THƯỜNG',
      isCalibrated: false,
    };
  }

  const periodsPerYearMap: Record<Timeframe, number> = {
    '1m': 525600,
    '5m': 105120,
    '15m': 35040,
    '30m': 17520,
    '1h': 8760,
    '4h': 2190,
    '1d': 365,
    '1w': 52,
  };
  const annFactor = periodsPerYearMap[timeframe] || 8760;

  const mean = returns.reduce((a, b) => a + b, 0) / n;
  const varianceRaw = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, n - 1);
  const variance = Number.isFinite(varianceRaw) && varianceRaw > 1e-18 ? varianceRaw : 0;
  const std = Math.sqrt(variance);
  const downside = returns.filter((r) => r < 0);
  const downVarRaw = downside.length > 0 ? downside.reduce((a, b) => a + b * b, 0) / downside.length : variance;
  const downVar = Number.isFinite(downVarRaw) && downVarRaw > 1e-18 ? downVarRaw : 0;
  const downStd = Math.sqrt(downVar);

  const annVolRaw = std * Math.sqrt(annFactor) * 100;
  const annualizedVolatilityPct = Number.isFinite(annVolRaw) ? annVolRaw : 0;
  const sharpeRaw = std > 1e-12 ? (mean / std) * Math.sqrt(annFactor) : 0;
  const sharpeEstimate = Number.isFinite(sharpeRaw) ? sharpeRaw : 0;
  const sortinoRaw = downStd > 1e-12 ? (mean / downStd) * Math.sqrt(annFactor) : 0;
  const sortinoEstimate = Number.isFinite(sortinoRaw) ? sortinoRaw : 0;

  let peak = closes[0];
  let maxDD = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = peak > 0 ? ((peak - c) / peak) * 100 : 0;
    if (Number.isFinite(dd) && dd > maxDD) maxDD = dd;
  }

  const lastReturn = returns[n - 1];
  const momentumWindow = returns.slice(-6).reduce((a, b) => a + b, 0);
  const momZRaw = std > 1e-12 ? momentumWindow / (std * Math.sqrt(6)) : 0;
  const momentumZScore = Number.isFinite(momZRaw) ? momZRaw : 0;

  const sma20 = calcSMA(closes, 20);
  const lastSma20 = sma20[sma20.length - 1] || closes[closes.length - 1];
  const devArr = lastSma20 > 0 ? closes.slice(-20).map((c) => (c - lastSma20) / lastSma20) : [0];
  const devStd = Math.sqrt(devArr.reduce((a, b) => a + b * b, 0) / Math.max(1, devArr.length));
  const lastDev = lastSma20 > 0 ? (closes[closes.length - 1] - lastSma20) / lastSma20 : 0;
  const meanRevZRaw = devStd > 1e-12 ? lastDev / devStd : 0;
  const meanReversionZScore = Number.isFinite(meanRevZRaw) ? meanRevZRaw : 0;

  // Non-overlapping 4-bar continuation rate (eliminates autocorrelated step=1 overlap bias)
  let upSignals = 0;
  let upWins = 0;
  let downSignals = 0;
  let downWins = 0;
  for (let i = 5; i < closes.length - 5; i += 4) {
    const pastMom = closes[i] - closes[i - 4];
    const futRet = closes[i + 4] - closes[i];
    if (pastMom > 0) {
      upSignals++;
      if (futRet > 0) upWins++;
    } else if (pastMom < 0) {
      downSignals++;
      if (futRet < 0) downWins++;
    }
  }
  const historicalBullContinuationProb = upSignals >= 5 ? Math.round((upWins / upSignals) * 100) : 50;
  const historicalBearContinuationProb = downSignals >= 5 ? Math.round((downWins / downSignals) * 100) : 50;
  const continuationSampleCount = Math.max(upSignals, downSignals);
  const continuationStatus: QuantMetrics['continuationStatus'] =
    upSignals >= 20 || downSignals >= 20 ? 'READY' : 'INSUFFICIENT_SAMPLE';
  const bullContinuationCi95 = wilsonCi95(upWins, upSignals);
  const bearContinuationCi95 = wilsonCi95(downWins, downSignals);

  const bb = calcBollingerBands(closes, 20, 2);
  const widths: number[] = [];
  for (let i = 19; i < closes.length; i++) {
    if (Number.isFinite(bb.upper[i]) && Number.isFinite(bb.lower[i]) && bb.middle[i] > 0) {
      widths.push((bb.upper[i] - bb.lower[i]) / bb.middle[i]);
    }
  }
  const curWidth = widths[widths.length - 1] ?? 0.04;
  const avgWidth = widths.length > 0 ? widths.reduce((a, b) => a + b, 0) / widths.length : 0.04;

  let volatilityRegime: QuantMetrics['volatilityRegime'] = 'BÌNH THƯỜNG';
  if (curWidth < avgWidth * 0.72) volatilityRegime = 'NÉN BIẾN ĐỘNG';
  else if (curWidth > avgWidth * 1.45 || Math.abs(lastReturn) > std * 2.2) volatilityRegime = 'BÙNG NỔ BIẾN ĐỘNG';

  const atrSeries = calcATR(candles, 14);
  let lastAtr = closes[closes.length - 1] * 0.015;
  for (let i = atrSeries.length - 1; i >= 0; i--) {
    if (Number.isFinite(atrSeries[i]) && atrSeries[i] > 0) {
      lastAtr = atrSeries[i];
      break;
    }
  }
  const atrPct = closes[closes.length - 1] > 0 ? (lastAtr / closes[closes.length - 1]) * 100 : 1.5;
  const roundTripCostPct = 0.18; // 0.10% fee + 0.05% slippage + 0.03% spread
  const roundTripCostR = Number((roundTripCostPct / Math.max(0.4, atrPct * 1.6)).toFixed(2));

  const trendContinuationFreqPct = Math.max(
    historicalBullContinuationProb,
    historicalBearContinuationProb
  );
  // Expected Value must NEVER be synthesized from hypothetical +2R/-1R assumptions;
  // until real closed strategy outcomes are matched net of costs, expectedValueR stays null.
  const expectedValueR: number | null = null;
  const vwap = calcSessionVWAP(candles, timeframe);
  const advanced = analyzeAdvancedQuant({
    candles,
    timeframe,
    vwap,
    bestContinuationProbPct: trendContinuationFreqPct,
    btcCandles,
  });

  return {
    sampleSize: n,
    annualizedVolatilityPct: Number(annualizedVolatilityPct.toFixed(1)),
    sharpeEstimate: Number(sharpeEstimate.toFixed(2)),
    sortinoEstimate: Number(sortinoEstimate.toFixed(2)),
    maxDrawdownWindowPct: Number(maxDD.toFixed(2)),
    momentumZScore: Number(momentumZScore.toFixed(2)),
    meanReversionZScore: Number(meanReversionZScore.toFixed(2)),
    historicalBullContinuationProb,
    historicalBearContinuationProb,
    continuationSampleCount,
    continuationStatus,
    bullContinuationCi95,
    bearContinuationCi95,
    roundTripCostR,
    expectedValueR,
    expectedValueStatus: 'UNVERIFIED_REQUIRES_STRATEGY_OUTCOMES',
    trendContinuationFreqPct,
    forecastProbabilityPct: null,
    calibratedProbabilityPct: null,
    calibrationStatus: 'NOT_CALIBRATED',
    volatilityRegime,
    isCalibrated: false,
    advanced,
  };
}
