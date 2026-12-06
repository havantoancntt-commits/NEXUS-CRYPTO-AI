import { computePerpSpotBasisBps, EarlyAlphaLiveTickOverlay } from './earlyAlpha';
import {
  AlertEvent,
  DataSourceHealth,
  MarketTicker,
  OHLCV,
  ScannerRow,
  VenueName,
} from './types';

export interface SmartTickSample {
  ts: number;
  price: number;
  velocity1mPct?: number | null;
  crossExchangeSpreadBps?: number;
  consensusSources?: number;
  leadVenue?: VenueName | null;
  venuePrices?: Partial<Record<VenueName, number>>;
}

export type SmartEarlyWarningCategory =
  | 'VELOCITY_ZSCORE_SURGE'
  | 'SHORT_SQUEEZE_COIL'
  | 'STEALTH_SPOT_ACCUMULATION'
  | 'PRE_BREAKOUT_EXPANSION'
  | 'CROWDED_CONTANGO'
  | 'DISTRIBUTION_FLUSH'
  | 'LIQUIDITY_ANOMALY';

export type SmartEarlyWarningSeverity = 'KHẨN CẤP' | 'CAO' | 'TRUNG BÌNH' | 'THEO DÕI';

export interface SmartEarlyWarningItem {
  symbol: string;
  baseAsset: string;
  price: number;
  priceChange24hPct: number;
  volume24hQuote: number;
  category: SmartEarlyWarningCategory;
  severity: SmartEarlyWarningSeverity;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  compositeScore: number; // 0..100
  velocityZScore: number;
  accelerationPct: number;
  cusumMomentum: number;
  velocity1mPct: number | null;
  basisBps: number | null;
  fundingRatePct: number | null;
  idiosyncraticAlphaPct: number;
  rangeCompressionPct: number;
  consensusSources: number;
  crossExchangeSpreadBps: number;
  leadVenue: VenueName | null;
  isAnomalyGuarded: boolean;
  isPreCloseNonActionable: true;
  triggeredAt: number;
  rationaleVi: string;
  rationaleEn: string;
}

export interface SmartEarlyWarningSnapshot {
  generatedAt: number;
  btcChange24hPct: number;
  activeLiveVenues: VenueName[];
  avgCrossSpreadBps: number;
  medianLatencyMs: number;
  criticalCount: number;
  highCount: number;
  guardedCount: number;
  warnings: SmartEarlyWarningItem[];
}

export interface SmartEarlyWarningAlertState {
  lastTriggeredAtByKey: Record<string, number>;
  lastSymbolTriggeredAt: Record<string, number>;
  lastScoreByKey?: Record<string, number>;
}

export type SmartEarlyWarningDeliveryMode = 'INLINE_ONLY' | 'CRITICAL_POPUP' | 'MUTED';

export interface SmartEarlyWarningPreferences {
  minScore: number;
  deliveryMode: SmartEarlyWarningDeliveryMode;
  anomalyGuardEnabled: boolean;
}

export interface TickTelemetryMetrics {
  sampleCount: number;
  velocityZScore: number;
  accelerationPct: number;
  cusumMomentum: number;
  latestReturnPct: number;
  ewmaVolPct: number;
  bandMean: number;
  bandUpper2Sigma: number;
  bandLower2Sigma: number;
}

export interface RealtimeStreamChartPoint {
  ts: number;
  price: number;
  mean: number;
  upper2Sigma: number;
  lower2Sigma: number;
  returnPct: number;
  zScore: number;
  spreadBps: number;
  binancePrice?: number;
  bybitPrice?: number;
  okxPrice?: number;
  source: 'KLINE' | 'LIVE_TICK';
  marker?: {
    bias: 'LONG' | 'SHORT' | 'NEUTRAL';
    score: number;
    label: string;
    isAnomaly: boolean;
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function roundTo(val: number, decimals = 2): number {
  if (!Number.isFinite(val)) return 0;
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Computes robust outlier-resistant return Z-score (MAD + EWMA volatility blend),
 * acceleration impulse, and bounded CUSUM drift from real-time price samples.
 */
export function computeRobustTickTelemetry(samples: SmartTickSample[]): TickTelemetryMetrics {
  const clean = samples.filter((s) => Number.isFinite(s.price) && s.price > 0 && Number.isFinite(s.ts));
  if (clean.length === 0) {
    return {
      sampleCount: 0,
      velocityZScore: 0,
      accelerationPct: 0,
      cusumMomentum: 0,
      latestReturnPct: 0,
      ewmaVolPct: 0,
      bandMean: 0,
      bandUpper2Sigma: 0,
      bandLower2Sigma: 0,
    };
  }

  const lastPrice = clean[clean.length - 1].price;
  if (clean.length === 1) {
    return {
      sampleCount: 1,
      velocityZScore: 0,
      accelerationPct: 0,
      cusumMomentum: 0,
      latestReturnPct: 0,
      ewmaVolPct: 0,
      bandMean: lastPrice,
      bandUpper2Sigma: lastPrice,
      bandLower2Sigma: lastPrice,
    };
  }

  const returnsPct: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1].price;
    const cur = clean[i].price;
    returnsPct.push(Math.log(cur / prev) * 100);
  }

  const latestReturnPct = returnsPct[returnsPct.length - 1] ?? 0;
  // Require at least 6 samples before scoring statistical Z-score impulses to avoid cold-start false positives
  if (clean.length < 6) {
    const windowPrices = clean.map((s) => s.price);
    const bandMean = windowPrices.reduce((a, b) => a + b, 0) / windowPrices.length;
    const bandPad = bandMean * 0.001;
    return {
      sampleCount: clean.length,
      velocityZScore: 0,
      accelerationPct: 0,
      cusumMomentum: 0,
      latestReturnPct: roundTo(latestReturnPct, 3),
      ewmaVolPct: 0.04,
      bandMean,
      bandUpper2Sigma: bandMean + bandPad,
      bandLower2Sigma: Math.max(0, bandMean - bandPad),
    };
  }

  // Use baseline history excluding the very latest return when computing robust scale
  // so a sudden regime impulse does not inflate its own denominator.
  const baseline = returnsPct.length > 5 ? returnsPct.slice(0, -1) : returnsPct;
  const med = median(baseline);
  const absDevs = baseline.map((r) => Math.abs(r - med));
  const mad = median(absDevs);
  // Floor at 0.035% (3.5 bps) so normal 1-2 bps cross-venue tick jitter never explodes Z-score to +6 sigma
  const madSigma = Math.max(0.035, 1.4826 * mad);

  let ewmaVar = madSigma * madSigma;
  const alpha = 0.2;
  for (const r of baseline) {
    const diff = r - med;
    ewmaVar = (1 - alpha) * ewmaVar + alpha * diff * diff;
  }
  const ewmaSigma = Math.max(0.035, Math.sqrt(ewmaVar));
  const robustSigma = 0.65 * madSigma + 0.35 * ewmaSigma;

  // Compare recent impulse (last 2 steps weighted) against robust single-step baseline
  const recentWindow = returnsPct.slice(-Math.min(2, returnsPct.length));
  const recentMove = recentWindow.reduce((a, b) => a + b, 0);
  const effectiveSigma = robustSigma * Math.sqrt(recentWindow.length);
  const rawZ = (recentMove - med * recentWindow.length) / effectiveSigma;
  // Require meaningful absolute move (>= 0.08% = 8 bps) before amplifying Z-score beyond ±1.8σ
  const dampedZ = Math.abs(recentMove) < 0.08 ? clamp(rawZ, -1.75, 1.75) : rawZ;
  const velocityZScore = clamp(dampedZ, -6, 6);

  // Acceleration: last 3 ticks vs previous 3 ticks
  const tailLen = Math.min(3, Math.floor(returnsPct.length / 2));
  let accelerationPct = 0;
  if (tailLen >= 1) {
    const recentSum = returnsPct.slice(-tailLen).reduce((a, b) => a + b, 0);
    const priorSum = returnsPct.slice(-tailLen * 2, -tailLen).reduce((a, b) => a + b, 0);
    accelerationPct = recentSum - priorSum;
  }

  // Bidirectional CUSUM on standardized returns (last up to 16 steps)
  let posCusum = 0;
  let negCusum = 0;
  const slack = 0.35;
  for (const r of returnsPct.slice(-16)) {
    const z = (r - med) / robustSigma;
    posCusum = Math.max(0, posCusum + z - slack);
    negCusum = Math.max(0, negCusum - z - slack);
  }
  const cusumMomentum = clamp(posCusum - negCusum, -5, 5);

  // Price Bollinger / Z-score envelope over rolling buffer
  const windowPrices = clean.slice(-24).map((s) => s.price);
  const bandMean = windowPrices.reduce((a, b) => a + b, 0) / windowPrices.length;
  const variance =
    windowPrices.reduce((acc, p) => acc + (p - bandMean) * (p - bandMean), 0) /
    Math.max(1, windowPrices.length);
  const priceStd = Math.max(bandMean * 0.0004, Math.sqrt(variance));

  return {
    sampleCount: clean.length,
    velocityZScore: roundTo(velocityZScore, 2),
    accelerationPct: roundTo(accelerationPct, 3),
    cusumMomentum: roundTo(cusumMomentum, 2),
    latestReturnPct: roundTo(latestReturnPct, 3),
    ewmaVolPct: roundTo(robustSigma, 3),
    bandMean,
    bandUpper2Sigma: bandMean + 2 * priceStd,
    bandLower2Sigma: Math.max(0, bandMean - 2 * priceStd),
  };
}

/**
 * Appends a live tick into a rolling per-symbol buffer while deduplicating sub-900ms bursts
 * and preserving maxCapacity points for fast real-time D3 rendering.
 */
export function appendTickSample(
  existing: SmartTickSample[] | undefined,
  sample: SmartTickSample,
  maxCapacity = 72
): SmartTickSample[] {
  if (!Number.isFinite(sample.price) || sample.price <= 0 || !Number.isFinite(sample.ts)) {
    return existing ?? [];
  }
  const next = existing ? [...existing] : [];
  const last = next[next.length - 1];
  if (last && sample.ts - last.ts < 900) {
    next[next.length - 1] = {
      ...last,
      ...sample,
      venuePrices: sample.venuePrices ?? last.venuePrices,
    };
  } else {
    next.push(sample);
  }
  if (next.length > maxCapacity) {
    return next.slice(next.length - maxCapacity);
  }
  return next;
}

/**
 * Merges real historical 1m klines with live WebSocket/SSE ticks so the real-time D3
 * chart renders an accurate, zero-fabrication continuous trajectory from the first frame.
 */
export function buildRealtimeStreamSeries(
  liveSamples: SmartTickSample[],
  klineBars: OHLCV[] = [],
  anomalySpreadThresholdBps = 150
): RealtimeStreamChartPoint[] {
  const combined: Array<{
    ts: number;
    price: number;
    spreadBps: number;
    venuePrices?: Partial<Record<VenueName, number>>;
    source: 'KLINE' | 'LIVE_TICK';
  }> = [];

  const firstLiveTs = liveSamples.length > 0 ? liveSamples[0].ts : Infinity;

  for (const bar of klineBars) {
    if (!Number.isFinite(bar.close) || bar.close <= 0) continue;
    const barTs = bar.time < 1e12 ? bar.time * 1000 : bar.time;
    if (barTs >= firstLiveTs - 500) continue;
    combined.push({
      ts: barTs,
      price: bar.close,
      spreadBps: 0,
      source: 'KLINE',
    });
  }

  for (const s of liveSamples) {
    if (!Number.isFinite(s.price) || s.price <= 0) continue;
    combined.push({
      ts: s.ts,
      price: s.price,
      spreadBps: s.crossExchangeSpreadBps ?? 0,
      venuePrices: s.venuePrices,
      source: 'LIVE_TICK',
    });
  }

  combined.sort((a, b) => a.ts - b.ts);
  const sliced = combined.slice(-72);
  if (sliced.length === 0) return [];

  // Precompute rolling returns for robust per-point Z-score tracking
  const returnsPct: number[] = [0];
  for (let i = 1; i < sliced.length; i++) {
    const prev = sliced[i - 1].price;
    returnsPct.push(prev > 0 ? Math.log(sliced[i].price / prev) * 100 : 0);
  }

  const out: RealtimeStreamChartPoint[] = [];
  for (let i = 0; i < sliced.length; i++) {
    const pt = sliced[i];
    const winStart = Math.max(0, i - 17);
    const winPrices = sliced.slice(winStart, i + 1).map((x) => x.price);
    const mean = winPrices.reduce((a, b) => a + b, 0) / winPrices.length;
    const variance =
      winPrices.reduce((acc, p) => acc + (p - mean) * (p - mean), 0) /
      Math.max(1, winPrices.length);
    const std = Math.max(mean * 0.00035, Math.sqrt(variance));

    const retSlice = returnsPct.slice(Math.max(1, i - 20), Math.max(1, i));
    const med = retSlice.length >= 3 ? median(retSlice) : 0;
    const mad = retSlice.length >= 3 ? median(retSlice.map((r) => Math.abs(r - med))) : 0;
    const sigma = Math.max(0.035, 1.4826 * mad);
    const rawZ = i === 0 ? 0 : (returnsPct[i] - med) / sigma;
    const zScore =
      i === 0
        ? 0
        : clamp(Math.abs(returnsPct[i]) < 0.06 ? clamp(rawZ, -1.75, 1.75) : rawZ, -5, 5);

    const isAnomaly = pt.spreadBps > anomalySpreadThresholdBps;
    let marker: RealtimeStreamChartPoint['marker'] | undefined;
    if (isAnomaly) {
      marker = {
        bias: 'NEUTRAL',
        score: 78,
        label: `Anomaly ${pt.spreadBps.toFixed(0)}bps`,
        isAnomaly: true,
      };
    } else if (i >= 4 && Math.abs(zScore) >= 2.2) {
      const score = Math.round(clamp(62 + Math.abs(zScore) * 7.5, 65, 95));
      marker = {
        bias: zScore > 0 ? 'LONG' : 'SHORT',
        score,
        label: `${zScore > 0 ? '+' : ''}${zScore.toFixed(1)}σ`,
        isAnomaly: false,
      };
    }

    out.push({
      ts: pt.ts,
      price: pt.price,
      mean,
      upper2Sigma: mean + 2 * std,
      lower2Sigma: Math.max(0, mean - 2 * std),
      returnPct: roundTo(returnsPct[i], 3),
      zScore: roundTo(zScore, 2),
      spreadBps: roundTo(pt.spreadBps, 2),
      binancePrice: pt.venuePrices?.Binance,
      bybitPrice: pt.venuePrices?.Bybit,
      okxPrice: pt.venuePrices?.OKX,
      source: pt.source,
      marker,
    });
  }

  return out;
}

export interface ComputeSmartEarlyWarningsInput {
  tickers: MarketTicker[];
  scannerRows?: ScannerRow[];
  liveTicks?: Record<string, EarlyAlphaLiveTickOverlay>;
  tickBuffers?: Record<string, SmartTickSample[]>;
  streamHealth?: DataSourceHealth[];
  minScore?: number;
  now?: number;
  limit?: number;
}

export function classifyWarningSeverity(score: number, isAnomalyGuarded: boolean): SmartEarlyWarningSeverity {
  if (isAnomalyGuarded) return 'CAO';
  if (score >= 84) return 'KHẨN CẤP';
  if (score >= 72) return 'CAO';
  if (score >= 58) return 'TRUNG BÌNH';
  return 'THEO DÕI';
}

export function computeSmartEarlyWarnings(
  input: ComputeSmartEarlyWarningsInput
): SmartEarlyWarningSnapshot {
  const now = input.now ?? Date.now();
  const limit = clamp(input.limit ?? 18, 4, 32);
  const minScore = input.minScore ?? 45;

  const scannerBySymbol = new Map<string, ScannerRow>();
  for (const row of input.scannerRows ?? []) {
    scannerBySymbol.set(row.ticker.symbol, row);
  }

  const btcTicker =
    input.tickers.find((t) => t.symbol === 'BTCUSDT') ??
    scannerBySymbol.get('BTCUSDT')?.ticker ??
    null;
  const btcChange24hPct =
    btcTicker && Number.isFinite(btcTicker.priceChange24hPct)
      ? btcTicker.priceChange24hPct
      : 0;

  const liveVenuesSet = new Set<VenueName>();
  for (const h of input.streamHealth ?? []) {
    if (h.status !== 'ONLINE') continue;
    if (h.id.includes('binance')) liveVenuesSet.add('Binance');
    if (h.id.includes('bybit')) liveVenuesSet.add('Bybit');
    if (h.id.includes('okx')) liveVenuesSet.add('OKX');
  }

  const warnings: SmartEarlyWarningItem[] = [];
  const spreadSamples: number[] = [];

  for (const ticker of input.tickers) {
    if (!ticker || !Number.isFinite(ticker.price) || ticker.price <= 0) continue;
    if (ticker.volume24hQuote < 5_000_000) continue;

    const row = scannerBySymbol.get(ticker.symbol);
    if (row?.coinQuality?.isJunk) continue;

    const liveOverlay = input.liveTicks?.[ticker.symbol];
    const price =
      liveOverlay && Number.isFinite(liveOverlay.price) && liveOverlay.price > 0
        ? liveOverlay.price
        : ticker.price;

    const venuePrices = liveOverlay?.venuePrices ?? ticker.venuePrices;
    if (venuePrices?.Binance) liveVenuesSet.add('Binance');
    if (venuePrices?.Bybit) liveVenuesSet.add('Bybit');
    if (venuePrices?.OKX) liveVenuesSet.add('OKX');

    const consensusSources =
      liveOverlay?.consensusSources ??
      ticker.consensusSources ??
      (venuePrices ? Object.keys(venuePrices).length : 1);

    const crossExchangeSpreadBps = roundTo(
      liveOverlay?.crossExchangeSpreadBps ?? ticker.crossExchangeSpreadBps ?? 0,
      2
    );
    if (consensusSources >= 2 && Number.isFinite(crossExchangeSpreadBps)) {
      spreadSamples.push(crossExchangeSpreadBps);
    }

    const isAnomalyGuarded = crossExchangeSpreadBps > 150;

    const samples = input.tickBuffers?.[ticker.symbol] ?? [];
    const telemetry = computeRobustTickTelemetry(samples);

    const high24h = Math.max(ticker.high24h || price, price);
    const low24h = ticker.low24h > 0 ? Math.min(ticker.low24h, price) : price;
    const rangeCompressionPct =
      high24h > low24h
        ? roundTo(((price - low24h) / (high24h - low24h)) * 100, 1)
        : 50;

    const estimatedBeta =
      ticker.symbol === 'BTCUSDT'
        ? 1
        : clamp(0.85 + Math.abs(ticker.priceChange24hPct - btcChange24hPct) * 0.04, 0.85, 1.45);
    const idiosyncraticAlphaPct =
      ticker.symbol === 'BTCUSDT'
        ? 0
        : roundTo(ticker.priceChange24hPct - estimatedBeta * btcChange24hPct, 2);

    const basisBps = computePerpSpotBasisBps(ticker.markPrice, ticker.indexPrice);
    const fundingRatePct =
      typeof ticker.fundingRate === 'number' && Number.isFinite(ticker.fundingRate)
        ? roundTo(ticker.fundingRate * 100, 4)
        : null;
    const velocity1mPct =
      typeof liveOverlay?.velocity1mPct === 'number' &&
      Number.isFinite(liveOverlay.velocity1mPct)
        ? roundTo(liveOverlay.velocity1mPct, 3)
        : null;
    const leadVenue = liveOverlay?.leadVenue ?? null;

    const absZ = Math.abs(telemetry.velocityZScore);
    const zBonus = absZ >= 1.8 ? Math.min(20, (absZ - 1.2) * 7.5) : 0;
    const cusumBonus = Math.abs(telemetry.cusumMomentum) >= 1.5 ? Math.min(8, Math.abs(telemetry.cusumMomentum) * 2) : 0;
    const consensusBonus = consensusSources >= 3 ? 6 : consensusSources === 2 ? 3 : -6;

    let category: SmartEarlyWarningCategory = 'PRE_BREAKOUT_EXPANSION';
    let bias: SmartEarlyWarningItem['bias'] = 'NEUTRAL';
    let compositeScore = 0;
    let rationaleVi = '';
    let rationaleEn = '';

    if (isAnomalyGuarded) {
      category = 'LIQUIDITY_ANOMALY';
      bias = 'NEUTRAL';
      compositeScore = Math.round(clamp(70 + Math.min(18, (crossExchangeSpreadBps - 150) / 25), 70, 88));
      rationaleVi = `Lệch giá liên sàn ${crossExchangeSpreadBps.toFixed(1)} bps (>150 bps) — kích hoạt Anomaly Guard khóa cảnh báo giao dịch giả.`;
      rationaleEn = `Cross-venue divergence ${crossExchangeSpreadBps.toFixed(1)} bps (>150 bps) — Anomaly Guard engaged to prevent false alerts.`;
    } else if (
      basisBps !== null &&
      basisBps <= -5 &&
      (ticker.fundingRate ?? 0) <= -0.0001 &&
      (idiosyncraticAlphaPct >= 0.4 || rangeCompressionPct >= 62 || telemetry.velocityZScore >= 1.6)
    ) {
      category = 'SHORT_SQUEEZE_COIL';
      bias = 'LONG';
      compositeScore = Math.round(
        clamp(
          62 +
            Math.min(16, Math.abs(basisBps) * 0.85) +
            Math.min(10, Math.max(0, idiosyncraticAlphaPct) * 2) +
            zBonus * 0.65 +
            cusumBonus * 0.5 +
            consensusBonus,
          45,
          96
        )
      );
      rationaleVi = `Nén Short Squeeze: Basis ${basisBps.toFixed(1)} bps · Funding ${fundingRatePct ?? '-'}% · α ${idiosyncraticAlphaPct >= 0 ? '+' : ''}${idiosyncraticAlphaPct}%${absZ >= 1.8 ? ` · Z ${telemetry.velocityZScore}σ` : ''}.`;
      rationaleEn = `Short Squeeze Coil: Basis ${basisBps.toFixed(1)} bps · Funding ${fundingRatePct ?? '-'}% · α ${idiosyncraticAlphaPct >= 0 ? '+' : ''}${idiosyncraticAlphaPct}%${absZ >= 1.8 ? ` · Z ${telemetry.velocityZScore}σ` : ''}.`;
    } else if (
      absZ >= 2.15 &&
      (velocity1mPct === null || Math.sign(velocity1mPct || telemetry.velocityZScore) === Math.sign(telemetry.velocityZScore))
    ) {
      category = 'VELOCITY_ZSCORE_SURGE';
      bias = telemetry.velocityZScore >= 0 ? 'LONG' : 'SHORT';
      compositeScore = Math.round(
        clamp(
          58 +
            zBonus +
            cusumBonus +
            Math.min(10, Math.abs(idiosyncraticAlphaPct) * 1.6) +
            consensusBonus,
          50,
          96
        )
      );
      rationaleVi = `Xung lực Z-Score ${telemetry.velocityZScore > 0 ? '+' : ''}${telemetry.velocityZScore}σ (${leadVenue ?? 'Multi-Venue'} dẫn nhịp)${velocity1mPct !== null ? ` · 1m ${velocity1mPct > 0 ? '+' : ''}${velocity1mPct}%` : ''}.`;
      rationaleEn = `Real-time Z-Score Surge ${telemetry.velocityZScore > 0 ? '+' : ''}${telemetry.velocityZScore}σ (${leadVenue ?? 'Multi-Venue'} leading)${velocity1mPct !== null ? ` · 1m ${velocity1mPct > 0 ? '+' : ''}${velocity1mPct}%` : ''}.`;
    } else if (
      rangeCompressionPct >= 78 &&
      idiosyncraticAlphaPct >= 1.2 &&
      (ticker.fundingRate ?? 0) <= 0.00025 &&
      (basisBps === null || basisBps <= 8)
    ) {
      category =
        (velocity1mPct !== null && velocity1mPct >= 0.12) || (row?.breakoutScore ?? 0) >= 75
          ? 'PRE_BREAKOUT_EXPANSION'
          : 'STEALTH_SPOT_ACCUMULATION';
      bias = 'LONG';
      compositeScore = Math.round(
        clamp(
          58 +
            (rangeCompressionPct - 70) * 0.45 +
            Math.min(14, idiosyncraticAlphaPct * 2.2) +
            zBonus * 0.5 +
            consensusBonus,
          48,
          95
        )
      );
      rationaleVi =
        category === 'PRE_BREAKOUT_EXPANSION'
          ? `Áp sát đỉnh 24h (${rangeCompressionPct}%), α +${idiosyncraticAlphaPct}% vs BTC${leadVenue ? ` · ${leadVenue} dẫn nhịp` : ''}.`
          : `Tích lũy Spot ngầm (Funding thấp, nén ${rangeCompressionPct}%), vượt BTC +${idiosyncraticAlphaPct}%.`;
      rationaleEn =
        category === 'PRE_BREAKOUT_EXPANSION'
          ? `Pressing 24h high (${rangeCompressionPct}%), +${idiosyncraticAlphaPct}% α vs BTC${leadVenue ? ` · ${leadVenue} leading` : ''}.`
          : `Stealth Spot accumulation (low funding, ${rangeCompressionPct}% range), +${idiosyncraticAlphaPct}% vs BTC.`;
    } else if (
      basisBps !== null &&
      basisBps >= 10 &&
      (ticker.fundingRate ?? 0) >= 0.00035 &&
      rangeCompressionPct >= 70
    ) {
      category = 'CROWDED_CONTANGO';
      bias = 'SHORT';
      compositeScore = Math.round(
        clamp(
          58 +
            Math.min(18, basisBps * 0.75) +
            Math.min(12, (ticker.fundingRate ?? 0) * 10_000 * 1.2) +
            consensusBonus,
          46,
          93
        )
      );
      rationaleVi = `Phái sinh nóng (Basis +${basisBps.toFixed(1)} bps · Funding +${fundingRatePct}%) — cảnh báo Long quá tải dễ rũ ngược.`;
      rationaleEn = `Crowded contango (Basis +${basisBps.toFixed(1)} bps · Funding +${fundingRatePct}%) — elevated long-liquidation risk.`;
    } else if (rangeCompressionPct <= 22 && idiosyncraticAlphaPct <= -1.4) {
      category = 'DISTRIBUTION_FLUSH';
      bias = 'SHORT';
      compositeScore = Math.round(
        clamp(
          55 +
            (25 - rangeCompressionPct) * 0.5 +
            Math.min(15, Math.abs(idiosyncraticAlphaPct) * 2.1) +
            zBonus * 0.45 +
            consensusBonus,
          46,
          92
        )
      );
      rationaleVi = `Phân phối về đáy 24h (${rangeCompressionPct}%), yếu hơn BTC ${idiosyncraticAlphaPct}%.`;
      rationaleEn = `Compressing near 24h low (${rangeCompressionPct}%), underperforming BTC ${idiosyncraticAlphaPct}%.`;
    } else if (
      Math.abs(idiosyncraticAlphaPct) >= 1.8 ||
      (velocity1mPct !== null && Math.abs(velocity1mPct) >= 0.12)
    ) {
      const positive = idiosyncraticAlphaPct >= 0;
      category = positive ? 'PRE_BREAKOUT_EXPANSION' : 'DISTRIBUTION_FLUSH';
      bias = positive ? 'LONG' : 'SHORT';
      compositeScore = Math.round(
        clamp(
          52 +
            Math.min(18, Math.abs(idiosyncraticAlphaPct) * 2.6) +
            (velocity1mPct !== null ? Math.min(10, Math.abs(velocity1mPct) * 20) : 0) +
            zBonus * 0.4 +
            consensusBonus,
          44,
          90
        )
      );
      rationaleVi = positive
        ? `Động lượng tách pha BTC (+${idiosyncraticAlphaPct}%), vùng biên độ ${rangeCompressionPct}%.`
        : `Áp lực tách pha yếu hơn BTC (${idiosyncraticAlphaPct}%), vùng biên độ ${rangeCompressionPct}%.`;
      rationaleEn = positive
        ? `Positive decoupling (+${idiosyncraticAlphaPct}% vs BTC), ${rangeCompressionPct}% range.`
        : `Negative decoupling (${idiosyncraticAlphaPct}% vs BTC), ${rangeCompressionPct}% range.`;
    } else {
      continue;
    }

    if (consensusSources < 2 && !isAnomalyGuarded) {
      compositeScore = Math.min(compositeScore, 74);
    }

    if (compositeScore < minScore && !isAnomalyGuarded) {
      continue;
    }

    warnings.push({
      symbol: ticker.symbol,
      baseAsset: ticker.baseAsset,
      price,
      priceChange24hPct: roundTo(ticker.priceChange24hPct, 2),
      volume24hQuote: ticker.volume24hQuote,
      category,
      severity: classifyWarningSeverity(compositeScore, isAnomalyGuarded),
      bias,
      compositeScore,
      velocityZScore: telemetry.velocityZScore,
      accelerationPct: telemetry.accelerationPct,
      cusumMomentum: telemetry.cusumMomentum,
      velocity1mPct,
      basisBps,
      fundingRatePct,
      idiosyncraticAlphaPct,
      rangeCompressionPct,
      consensusSources,
      crossExchangeSpreadBps,
      leadVenue,
      isAnomalyGuarded,
      isPreCloseNonActionable: true,
      triggeredAt: liveOverlay?.updatedAt ?? now,
      rationaleVi,
      rationaleEn,
    });
  }

  warnings.sort((a, b) => {
    if (a.isAnomalyGuarded !== b.isAnomalyGuarded) {
      return a.isAnomalyGuarded ? 1 : -1;
    }
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    return b.volume24hQuote - a.volume24hQuote;
  });

  const sliced = warnings.slice(0, limit);
  const latencies = (input.streamHealth ?? [])
    .filter((h) => h.status === 'ONLINE' && h.latencyMs > 0)
    .map((h) => h.latencyMs)
    .sort((a, b) => a - b);
  const medianLatencyMs = latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : 0;
  const avgCrossSpreadBps =
    spreadSamples.length > 0
      ? roundTo(spreadSamples.reduce((a, b) => a + b, 0) / spreadSamples.length, 2)
      : 0;

  return {
    generatedAt: now,
    btcChange24hPct: roundTo(btcChange24hPct, 2),
    activeLiveVenues: Array.from(liveVenuesSet.values()),
    avgCrossSpreadBps,
    medianLatencyMs,
    criticalCount: sliced.filter((w) => !w.isAnomalyGuarded && w.severity === 'KHẨN CẤP').length,
    highCount: sliced.filter((w) => !w.isAnomalyGuarded && w.severity === 'CAO').length,
    guardedCount: sliced.filter((w) => w.isAnomalyGuarded).length,
    warnings: sliced,
  };
}

const KEY_COOLDOWN_MS = 600_000; // 10 minutes per symbol+category
const ESCALATION_MIN_WAIT_MS = 120_000; // Wait at least 2 minutes even on major escalation
const ESCALATION_SCORE_DELTA = 8; // Require >= +8 score jump to re-emit early
const SYMBOL_COOLDOWN_MS = 240_000; // 4 minutes per symbol across any category
const CRITICAL_POPUP_MIN_SCORE = 88;
const CRITICAL_POPUP_MIN_ZSCORE = 2.2;
const CRITICAL_POPUP_MIN_CUSUM = 1.8;

/**
 * Checks whether a warning carries genuine multi-venue & real-time impulse corroboration
 * (prevents single-venue static 24h range coins from cluttering alert logs).
 */
export function isCorroboratedWarningForAlert(w: SmartEarlyWarningItem): boolean {
  if (w.isAnomalyGuarded) {
    return w.consensusSources >= 2 && w.crossExchangeSpreadBps > 150;
  }
  const majorPair = w.symbol === 'BTCUSDT' || w.symbol === 'ETHUSDT';
  if (w.consensusSources < 2 && !(majorPair && Math.abs(w.velocityZScore) >= 2.2)) {
    return false;
  }
  const hasRealTimeImpulse =
    Math.abs(w.velocityZScore) >= 1.85 ||
    Math.abs(w.cusumMomentum) >= 1.4 ||
    (w.velocity1mPct !== null && Math.abs(w.velocity1mPct) >= 0.14);
  const hasStructuralEdge =
    w.category === 'SHORT_SQUEEZE_COIL' ||
    w.category === 'CROWDED_CONTANGO' ||
    w.compositeScore >= 80;
  return hasRealTimeImpulse || hasStructuralEdge;
}

/**
 * Determines whether a high-conviction warning qualifies for an explicit floating popup
 * when the user opts into CRITICAL_POPUP mode (never in INLINE_ONLY or MUTED mode).
 */
export function qualifiesForCriticalPopup(
  w: SmartEarlyWarningItem,
  prefs: SmartEarlyWarningPreferences
): boolean {
  if (prefs.deliveryMode !== 'CRITICAL_POPUP') return false;
  if (w.isAnomalyGuarded) return false;
  if (w.consensusSources < 2) return false;
  if (w.compositeScore < Math.max(CRITICAL_POPUP_MIN_SCORE, prefs.minScore)) return false;
  return (
    Math.abs(w.velocityZScore) >= CRITICAL_POPUP_MIN_ZSCORE ||
    Math.abs(w.cusumMomentum) >= CRITICAL_POPUP_MIN_CUSUM
  );
}

/**
 * Hysteresis, corroboration & escalation gate splitting quiet in-panel alerts (`inlineAlerts`)
 * from optional floating popup alerts (`popupAlerts`) so normal usage has zero popup spam.
 */
export function evaluateSmartEarlyWarningAlerts(
  warnings: SmartEarlyWarningItem[],
  state: SmartEarlyWarningAlertState,
  prefs: SmartEarlyWarningPreferences,
  now = Date.now(),
  maxPerBatch = 2
): {
  inlineAlerts: AlertEvent[];
  popupAlerts: AlertEvent[];
  newAlerts: AlertEvent[];
  nextState: SmartEarlyWarningAlertState;
} {
  if (prefs.deliveryMode === 'MUTED' || warnings.length === 0) {
    return { inlineAlerts: [], popupAlerts: [], newAlerts: [], nextState: state };
  }

  const nextByKey = { ...state.lastTriggeredAtByKey };
  const nextBySymbol = { ...state.lastSymbolTriggeredAt };
  const nextScoreByKey = { ...(state.lastScoreByKey ?? {}) };
  const inlineAlerts: AlertEvent[] = [];
  const popupAlerts: AlertEvent[] = [];

  for (const w of warnings) {
    if (inlineAlerts.length >= maxPerBatch) break;

    if (w.isAnomalyGuarded) {
      if (!prefs.anomalyGuardEnabled) continue;
    } else if (w.compositeScore < prefs.minScore) {
      continue;
    }

    if (!isCorroboratedWarningForAlert(w)) {
      continue;
    }

    const key = `${w.symbol}:${w.category}`;
    const lastKeyAt = nextByKey[key] ?? 0;
    const lastSymAt = nextBySymbol[w.symbol] ?? 0;
    const prevScore = nextScoreByKey[key] ?? 0;

    const elapsedKey = now - lastKeyAt;
    const elapsedSym = now - lastSymAt;
    const isMajorEscalation =
      elapsedKey >= ESCALATION_MIN_WAIT_MS &&
      w.compositeScore >= prevScore + ESCALATION_SCORE_DELTA;

    if (!isMajorEscalation && (elapsedKey < KEY_COOLDOWN_MS || elapsedSym < SYMBOL_COOLDOWN_MS)) {
      continue;
    }

    nextByKey[key] = now;
    nextBySymbol[w.symbol] = now;
    nextScoreByKey[key] = w.compositeScore;

    const directionTag = w.isAnomalyGuarded ? 'ANOMALY GUARD' : `PRE-CLOSE ${w.bias}`;
    const zText =
      Math.abs(w.velocityZScore) >= 1.5
        ? ` · Z=${w.velocityZScore > 0 ? '+' : ''}${w.velocityZScore}σ`
        : '';
    const priority: AlertEvent['priority'] =
      w.isAnomalyGuarded
        ? 'CAO'
        : w.compositeScore >= 84
        ? 'KHẨN CẤP'
        : w.compositeScore >= 72
        ? 'CAO'
        : 'TRUNG BÌNH';

    const event: AlertEvent = {
      id: `ALT-EW-${w.symbol}-${w.category}-${now}`,
      type: w.isAnomalyGuarded ? 'LIQUIDITY_ANOMALY' : 'EARLY_WARNING',
      priority,
      symbol: w.symbol,
      title: `[Cảnh báo sớm · ${directionTag}] ${w.baseAsset}/USDT (${w.compositeScore}/100${zText})`,
      message: `${w.rationaleVi} Giá trực tiếp $${w.price.toLocaleString('en-US')} · Đồng thuận ${w.consensusSources} sàn (${w.crossExchangeSpreadBps.toFixed(1)} bps).`,
      timestamp: now,
      acknowledged: false,
      suggestedSide: w.bias === 'NEUTRAL' ? undefined : w.bias,
    };

    inlineAlerts.push(event);
    if (popupAlerts.length < 1 && qualifiesForCriticalPopup(w, prefs)) {
      popupAlerts.push(event);
    }
  }

  return {
    inlineAlerts,
    popupAlerts,
    newAlerts: inlineAlerts,
    nextState: {
      lastTriggeredAtByKey: nextByKey,
      lastSymbolTriggeredAt: nextBySymbol,
      lastScoreByKey: nextScoreByKey,
    },
  };
}
