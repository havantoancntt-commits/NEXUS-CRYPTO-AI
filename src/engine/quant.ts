import { analyzeAdvancedQuant } from './advancedQuant';
import { LiquidityMetrics, OHLCV, QuantMetrics, TechnicalMetrics, Timeframe } from './types';

export function calcSMA(values: number[], period: number): number[] {
  const result: number[] = new Array(values.length).fill(NaN);
  if (period <= 0 || values.length < period) return result;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) result[i] = sum / period;
  }
  return result;
}

export function calcEMA(values: number[], period: number): number[] {
  const result: number[] = new Array(values.length).fill(NaN);
  if (period <= 0 || values.length < period) return result;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function calcRSI(closes: number[], period = 14): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  if (closes.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] =
    avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] =
      avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

export function calcMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  const emaFast = calcEMA(closes, fast);
  const emaSlow = calcEMA(closes, slow);
  const macdLine = closes.map((_, i) =>
    Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i]) ? emaFast[i] - emaSlow[i] : NaN
  );

  const validStart = macdLine.findIndex((v) => Number.isFinite(v));
  const signalLine: number[] = new Array(closes.length).fill(NaN);
  if (validStart !== -1 && closes.length - validStart >= signal) {
    const macdValid = macdLine.slice(validStart);
    const sigValid = calcEMA(macdValid, signal);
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
  const result: number[] = new Array(candles.length).fill(NaN);
  if (candles.length <= period) return result;
  const tr: number[] = new Array(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const hl = candles[i].high - candles[i].low;
    const hc = Math.abs(candles[i].high - candles[i - 1].close);
    const lc = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(hl, hc, lc);
  }
  let atrSum = 0;
  for (let i = 1; i <= period; i++) atrSum += tr[i];
  let atr = atrSum / period;
  result[period] = atr;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    result[i] = atr;
  }
  return result;
}

export function calcADX(candles: OHLCV[], period = 14): number[] {
  const result: number[] = new Array(candles.length).fill(NaN);
  if (candles.length <= period * 2) return result;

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
  for (let i = 1; i <= period; i++) {
    trSmooth += tr[i];
    plusSmooth += plusDM[i];
    minusSmooth += minusDM[i];
  }

  const dx: number[] = new Array(candles.length).fill(NaN);
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      trSmooth = trSmooth - trSmooth / period + tr[i];
      plusSmooth = plusSmooth - plusSmooth / period + plusDM[i];
      minusSmooth = minusSmooth - minusSmooth / period + minusDM[i];
    }
    const pdi = trSmooth === 0 ? 0 : (100 * plusSmooth) / trSmooth;
    const mdi = trSmooth === 0 ? 0 : (100 * minusSmooth) / trSmooth;
    const denom = pdi + mdi;
    dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom;
  }

  let adxSum = 0;
  for (let i = period; i < period * 2; i++) {
    adxSum += Number.isFinite(dx[i]) ? dx[i] : 0;
  }
  let adx = adxSum / period;
  result[period * 2 - 1] = adx;
  for (let i = period * 2; i < candles.length; i++) {
    const curDx = Number.isFinite(dx[i]) ? dx[i] : adx;
    adx = (adx * (period - 1) + curDx) / period;
    result[i] = adx;
  }
  return result;
}

export function calcBollingerBands(closes: number[], period = 20, mult = 2) {
  const middle = calcSMA(closes, period);
  const upper: number[] = new Array(closes.length).fill(NaN);
  const lower: number[] = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      variance += Math.pow(closes[j] - mean, 2);
    }
    const std = Math.sqrt(variance / period);
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
  }
  return { upper, middle, lower };
}

export function calcVWAP(candles: OHLCV[]): number {
  const recent = candles.slice(-48);
  let pv = 0;
  let vol = 0;
  for (const c of recent) {
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    vol += c.volume;
  }
  return vol > 0 ? pv / vol : candles[candles.length - 1]?.close ?? 0;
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
  const ema200Period = n >= 25 ? Math.min(200, Math.max(20, Math.floor(n * 0.85))) : Math.max(5, Math.floor(n * 0.75));
  const ema200Arr = calcEMA(closes, ema200Period);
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
  const ema200 = pick(ema200Arr, currentPrice);
  const sma20 = pick(sma20Arr, currentPrice);
  const rsi14 = pick(rsiArr, 50);
  const macdLine = pick(macd.macdLine, 0);
  const macdSignal = pick(macd.signalLine, 0);
  const macdHistogram = pick(macd.histogram, 0);
  const atr14 = pick(atrArr, currentPrice * 0.02);
  const atrPct = currentPrice > 0 ? (atr14 / currentPrice) * 100 : 0;
  const adx14 = pick(adxArr, 20);
  const bbUpper = pick(bb.upper, currentPrice * 1.02);
  const bbMiddle = pick(bb.middle, currentPrice);
  const bbLower = pick(bb.lower, currentPrice * 0.98);
  const bbWidthPct = bbMiddle > 0 ? ((bbUpper - bbLower) / bbMiddle) * 100 : 0;
  const vwap = calcVWAP(candles);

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

  let trendScore = 0;
  if (currentPrice > ema21) trendScore += 18;
  else trendScore -= 18;
  if (ema9 > ema21) trendScore += 15;
  else trendScore -= 15;
  if (ema21 > ema50) trendScore += 15;
  else trendScore -= 15;
  if (currentPrice > ema200) trendScore += 14;
  else trendScore -= 14;
  if (macdHistogram > 0) trendScore += 12;
  else trendScore -= 12;
  if (rsi14 > 54 && rsi14 < 74) trendScore += 12;
  else if (rsi14 < 46 && rsi14 > 26) trendScore -= 12;
  if (structure === 'TĂNG (HH/HL)') trendScore += 14;
  else if (structure === 'GIẢM (LH/LL)') trendScore -= 14;

  trendScore = Math.max(-100, Math.min(100, trendScore));

  // Ichimoku Cloud summary (9 / 26 / 52)
  const sliceMid = (len: number) => {
    const win = candles.slice(-Math.min(candles.length, len));
    const hi = Math.max(...win.map((c) => c.high));
    const lo = Math.min(...win.map((c) => c.low));
    return (hi + lo) / 2;
  };
  const tenkan = sliceMid(9);
  const kijun = sliceMid(26);
  const senkouA = (tenkan + kijun) / 2;
  const senkouB = sliceMid(52);
  const cloudTop = Math.max(senkouA, senkouB);
  const cloudBottom = Math.min(senkouA, senkouB);
  const cloudBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    currentPrice > cloudTop ? 'BULLISH' : currentPrice < cloudBottom ? 'BEARISH' : 'NEUTRAL';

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

  return {
    timeframe,
    currentPrice,
    ema9,
    ema21,
    ema50,
    ema200,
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
      expectedValueR: 0,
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
  const variance = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (n - 1);
  const std = Math.sqrt(variance);
  const downside = returns.filter((r) => r < 0);
  const downVar = downside.length > 0 ? downside.reduce((a, b) => a + b * b, 0) / downside.length : variance;
  const downStd = Math.sqrt(downVar);

  const annualizedVolatilityPct = std * Math.sqrt(annFactor) * 100;
  const sharpeEstimate = std > 0 ? (mean / std) * Math.sqrt(annFactor) : 0;
  const sortinoEstimate = downStd > 0 ? (mean / downStd) * Math.sqrt(annFactor) : 0;

  let peak = closes[0];
  let maxDD = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = ((peak - c) / peak) * 100;
    if (dd > maxDD) maxDD = dd;
  }

  const lastReturn = returns[n - 1];
  const momentumWindow = returns.slice(-6).reduce((a, b) => a + b, 0);
  const momentumZScore = std > 0 ? momentumWindow / (std * Math.sqrt(6)) : 0;

  const sma20 = calcSMA(closes, 20);
  const lastSma20 = sma20[sma20.length - 1] || closes[closes.length - 1];
  const devArr = closes.slice(-20).map((c) => (c - lastSma20) / lastSma20);
  const devStd = Math.sqrt(devArr.reduce((a, b) => a + b * b, 0) / Math.max(1, devArr.length));
  const lastDev = (closes[closes.length - 1] - lastSma20) / lastSma20;
  const meanReversionZScore = devStd > 0 ? lastDev / devStd : 0;

  // Empirical forward 4-bar continuation rate in sample window (no look-ahead assertion, pure historical stats)
  let upSignals = 0;
  let upWins = 0;
  let downSignals = 0;
  let downWins = 0;
  for (let i = 5; i < closes.length - 5; i++) {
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
  const historicalBullContinuationProb = upSignals > 5 ? Math.round((upWins / upSignals) * 100) : 50;
  const historicalBearContinuationProb = downSignals > 5 ? Math.round((downWins / downSignals) * 100) : 50;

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

  const bestSideProb = Math.max(historicalBullContinuationProb, historicalBearContinuationProb) / 100;
  const expectedValueR = Number((bestSideProb * 2.0 - (1 - bestSideProb) * 1.0).toFixed(2));
  const vwap = calcVWAP(candles);
  const advanced = analyzeAdvancedQuant({
    candles,
    timeframe,
    vwap,
    bestContinuationProbPct: Math.max(historicalBullContinuationProb, historicalBearContinuationProb),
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
    expectedValueR,
    volatilityRegime,
    isCalibrated: n >= 120,
    advanced,
  };
}
