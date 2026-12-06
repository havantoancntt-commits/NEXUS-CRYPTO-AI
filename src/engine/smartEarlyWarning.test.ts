import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTickSample,
  buildRealtimeStreamSeries,
  computeRobustTickTelemetry,
  computeSmartEarlyWarnings,
  evaluateSmartEarlyWarningAlerts,
  SmartEarlyWarningAlertState,
  SmartTickSample,
} from './smartEarlyWarning';
import { MarketTicker, OHLCV } from './types';

function makeTicker(overrides: Partial<MarketTicker> & { symbol: string }): MarketTicker {
  const { symbol, ...rest } = overrides;
  return {
    symbol,
    baseAsset: symbol.replace('USDT', ''),
    quoteAsset: 'USDT',
    exchange: 'Binance + Bybit + OKX',
    marketType: 'SPOT',
    price: 100,
    priceChange24hPct: 0.5,
    high24h: 105,
    low24h: 95,
    volume24hQuote: 250_000_000,
    volume24hBase: 2_500_000,
    consensusSources: 3,
    crossExchangeSpreadBps: 1.8,
    venuePrices: { Binance: 100, Bybit: 100.01, OKX: 99.99 },
    ...rest,
  };
}

test('computeRobustTickTelemetry detects high positive Z-score surge and CUSUM persistence without distorting baseline volatility', () => {
  const baseTime = 1_760_000_000_000;
  const samples: SmartTickSample[] = [
    { ts: baseTime + 0, price: 100.0 },
    { ts: baseTime + 1500, price: 100.01 },
    { ts: baseTime + 3000, price: 99.99 },
    { ts: baseTime + 4500, price: 100.02 },
    { ts: baseTime + 6000, price: 100.0 },
    { ts: baseTime + 7500, price: 100.01 },
    { ts: baseTime + 9000, price: 100.03 },
    { ts: baseTime + 10500, price: 100.45 },
    { ts: baseTime + 12000, price: 101.05 },
  ];

  const metrics = computeRobustTickTelemetry(samples);
  assert.equal(metrics.sampleCount, 9);
  assert.ok(metrics.velocityZScore >= 3.0, `Expected Z >= 3.0, got ${metrics.velocityZScore}`);
  assert.ok(metrics.accelerationPct > 0.5);
  assert.ok(metrics.cusumMomentum > 1.5);
  assert.ok(metrics.bandUpper2Sigma > metrics.bandMean);
  assert.ok(metrics.bandLower2Sigma < metrics.bandMean);
});

test('appendTickSample deduplicates rapid bursts and enforces ring buffer capacity', () => {
  let buf: SmartTickSample[] = [];
  buf = appendTickSample(buf, { ts: 1000, price: 50 }, 4);
  buf = appendTickSample(buf, { ts: 1300, price: 50.5 }, 4); // replaces within 900ms
  assert.equal(buf.length, 1);
  assert.equal(buf[0].price, 50.5);

  buf = appendTickSample(buf, { ts: 2500, price: 51 }, 4);
  buf = appendTickSample(buf, { ts: 4000, price: 52 }, 4);
  buf = appendTickSample(buf, { ts: 5500, price: 53 }, 4);
  buf = appendTickSample(buf, { ts: 7000, price: 54 }, 4);
  assert.equal(buf.length, 4);
  assert.equal(buf[0].price, 51);
  assert.equal(buf[3].price, 54);
});

test('buildRealtimeStreamSeries merges klines + live ticks and emits Z-score and anomaly markers', () => {
  const klines: OHLCV[] = [
    { time: 1_760_000_000, open: 100, high: 100.1, low: 99.9, close: 100.0, volume: 100 },
    { time: 1_760_000_060, open: 100, high: 100.1, low: 99.9, close: 100.02, volume: 100 },
    { time: 1_760_000_120, open: 100, high: 100.1, low: 99.9, close: 100.01, volume: 100 },
    { time: 1_760_000_180, open: 100, high: 100.1, low: 99.9, close: 100.03, volume: 100 },
    { time: 1_760_000_240, open: 100, high: 100.1, low: 99.9, close: 100.02, volume: 100 },
  ];
  const liveSamples: SmartTickSample[] = [
    {
      ts: 1_760_000_300_000,
      price: 100.04,
      crossExchangeSpreadBps: 2,
      venuePrices: { Binance: 100.04, Bybit: 100.05, OKX: 100.03 },
    },
    {
      ts: 1_760_000_302_000,
      price: 101.6,
      crossExchangeSpreadBps: 3.5,
      venuePrices: { Binance: 101.62, Bybit: 101.6, OKX: 101.58 },
    },
    {
      ts: 1_760_000_304_000,
      price: 101.65,
      crossExchangeSpreadBps: 195,
    },
  ];

  const series = buildRealtimeStreamSeries(liveSamples, klines);
  assert.equal(series.length, 8);
  assert.equal(series[0].source, 'KLINE');
  assert.equal(series[6].source, 'LIVE_TICK');
  assert.ok(series[6].marker && series[6].marker.bias === 'LONG' && !series[6].marker.isAnomaly);
  assert.ok(series[7].marker && series[7].marker.isAnomaly);
});

test('computeSmartEarlyWarnings and evaluateSmartEarlyWarningAlerts respect anomaly guard and cooldown hysteresis', () => {
  const btc = makeTicker({ symbol: 'BTCUSDT', price: 95_000, priceChange24hPct: 0.3 });
  const sol = makeTicker({
    symbol: 'SOLUSDT',
    price: 185,
    priceChange24hPct: 4.8,
    high24h: 186,
    low24h: 170,
    markPrice: 184.7,
    indexPrice: 185,
    fundingRate: -0.0003,
    volume24hQuote: 520_000_000,
  });
  const glitched = makeTicker({
    symbol: 'AVAXUSDT',
    price: 39,
    priceChange24hPct: 5.5,
    crossExchangeSpreadBps: 220,
    consensusSources: 2,
    volume24hQuote: 180_000_000,
  });

  const t0 = 1_760_000_000_000;
  const tickBuffers: Record<string, SmartTickSample[]> = {
    SOLUSDT: [
      { ts: t0, price: 181.0 },
      { ts: t0 + 1500, price: 181.02 },
      { ts: t0 + 3000, price: 180.99 },
      { ts: t0 + 4500, price: 181.01 },
      { ts: t0 + 6000, price: 181.03 },
      { ts: t0 + 7500, price: 183.1 },
      { ts: t0 + 9000, price: 185.0 },
    ],
  };

  const snapshot = computeSmartEarlyWarnings({
    tickers: [btc, sol, glitched],
    tickBuffers,
    liveTicks: {
      SOLUSDT: { price: 185, velocity1mPct: 0.35, leadVenue: 'Binance', consensusSources: 3 },
    },
    now: t0 + 9000,
  });

  const solWarn = snapshot.warnings.find((w) => w.symbol === 'SOLUSDT');
  assert.ok(solWarn);
  assert.equal(solWarn.bias, 'LONG');
  assert.equal(solWarn.isPreCloseNonActionable, true);
  assert.ok(solWarn.compositeScore >= 72);

  const avaxWarn = snapshot.warnings.find((w) => w.symbol === 'AVAXUSDT');
  assert.ok(avaxWarn);
  assert.equal(avaxWarn.isAnomalyGuarded, true);
  assert.equal(avaxWarn.category, 'LIQUIDITY_ANOMALY');

  const initState: SmartEarlyWarningAlertState = {
    lastTriggeredAtByKey: {},
    lastSymbolTriggeredAt: {},
    lastScoreByKey: {},
  };

  // Default INLINE_ONLY mode: records corroborated alerts quietly inline, produces ZERO floating popup bubbles
  const inlineRun = evaluateSmartEarlyWarningAlerts(
    snapshot.warnings,
    initState,
    { minScore: 72, deliveryMode: 'INLINE_ONLY', anomalyGuardEnabled: true },
    t0 + 9000
  );
  assert.equal(inlineRun.inlineAlerts.length, 2);
  assert.equal(inlineRun.popupAlerts.length, 0, 'Default INLINE_ONLY mode must emit zero floating popups');
  assert.equal(inlineRun.inlineAlerts[0].type, 'EARLY_WARNING');
  assert.equal(inlineRun.inlineAlerts[1].type, 'LIQUIDITY_ANOMALY');

  // Re-evaluating 5 seconds later must suppress duplicate spam due to 10m/4m cooldown hysteresis
  const secondRun = evaluateSmartEarlyWarningAlerts(
    snapshot.warnings,
    inlineRun.nextState,
    { minScore: 72, deliveryMode: 'INLINE_ONLY', anomalyGuardEnabled: true },
    t0 + 14_000
  );
  assert.equal(secondRun.inlineAlerts.length, 0);
  assert.equal(secondRun.popupAlerts.length, 0);

  // Escalation gate: if score jumps >= +8 pts after >= 2 minutes, allows re-log quietly without waiting full 10m
  const escalatedWarnings = snapshot.warnings.map((w) =>
    w.symbol === 'SOLUSDT'
      ? { ...w, compositeScore: Math.max(92, w.compositeScore + 9), velocityZScore: 3.4 }
      : w
  );
  const escalatedRun = evaluateSmartEarlyWarningAlerts(
    escalatedWarnings,
    inlineRun.nextState,
    { minScore: 72, deliveryMode: 'CRITICAL_POPUP', anomalyGuardEnabled: true },
    t0 + 9000 + 250_000 // > 4 minutes later
  );
  assert.equal(escalatedRun.inlineAlerts.length, 1);
  assert.equal(escalatedRun.popupAlerts.length, 1, 'CRITICAL_POPUP emits popup only for >=88 score + >=2.2σ + >=2 venues');
  assert.equal(escalatedRun.popupAlerts[0].symbol, 'SOLUSDT');

  // MUTED mode suppresses all emissions
  const mutedRun = evaluateSmartEarlyWarningAlerts(
    snapshot.warnings,
    initState,
    { minScore: 72, deliveryMode: 'MUTED', anomalyGuardEnabled: true },
    t0 + 9000
  );
  assert.equal(mutedRun.inlineAlerts.length, 0);
  assert.equal(mutedRun.popupAlerts.length, 0);

  // Single-venue static coin cannot trigger noisy alerts or popups even in CRITICAL_POPUP mode
  const singleVenueStatic = makeTicker({
    symbol: 'GRAMUSDT',
    price: 0.04,
    priceChange24hPct: 6.2,
    high24h: 0.041,
    low24h: 0.035,
    consensusSources: 1,
    crossExchangeSpreadBps: 0,
    venuePrices: { Bybit: 0.04 },
    volume24hQuote: 12_000_000,
  });
  const staticSnap = computeSmartEarlyWarnings({ tickers: [btc, singleVenueStatic], now: t0 + 9000 });
  const staticEval = evaluateSmartEarlyWarningAlerts(
    staticSnap.warnings,
    initState,
    { minScore: 58, deliveryMode: 'CRITICAL_POPUP', anomalyGuardEnabled: true },
    t0 + 9000
  );
  assert.equal(staticEval.inlineAlerts.length, 0);
  assert.equal(staticEval.popupAlerts.length, 0);
});

test('computeRobustTickTelemetry suppresses cold-start (<6 ticks) and sub-3bps microstructure jitter', () => {
  const baseTime = 1_760_000_000_000;
  const coldStart = computeRobustTickTelemetry([
    { ts: baseTime, price: 100.0 },
    { ts: baseTime + 1500, price: 100.25 },
  ]);
  assert.equal(coldStart.velocityZScore, 0);

  const jitter = computeRobustTickTelemetry([
    { ts: baseTime, price: 100.0 },
    { ts: baseTime + 1500, price: 100.01 },
    { ts: baseTime + 3000, price: 100.0 },
    { ts: baseTime + 4500, price: 100.01 },
    { ts: baseTime + 6000, price: 100.0 },
    { ts: baseTime + 7500, price: 100.025 }, // +2.5 bps normal spread bounce
  ]);
  assert.ok(Math.abs(jitter.velocityZScore) < 1.8, `Expected jitter Z < 1.8, got ${jitter.velocityZScore}`);
});
