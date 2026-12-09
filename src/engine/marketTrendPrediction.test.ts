import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateProbabilities3Way,
  applyLivePriceToTrendPrediction,
  buildMarketTrendPrediction,
  evaluateTrendPredictionWalkForward,
} from './marketTrendPrediction';
import { OHLCV, Timeframe } from './types';

function makeTrendingCandles(params: {
  count: number;
  startPrice: number;
  stepPct: number;
  stepMs: number;
  wobblePct?: number;
}): OHLCV[] {
  const { count, startPrice, stepPct, stepMs, wobblePct = 0.002 } = params;
  const startTime = 1_760_000_000_000;
  const candles: OHLCV[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const wave = i % 3 === 0 ? wobblePct : -wobblePct * 0.4;
    const ret = stepPct + wave;
    const open = price;
    const close = Math.max(0.01, open * (1 + ret));
    const high = Math.max(open, close) * 1.004;
    const low = Math.min(open, close) * 0.996;
    candles.push({
      time: startTime + i * stepMs,
      open,
      high,
      low,
      close,
      volume: 1_500_000 + (i % 7) * 180_000,
    });
    price = close;
  }
  return candles;
}

test('allocateProbabilities3Way guarantees exact integer sum = 100', () => {
  const cases: Array<[number, number, number]> = [
    [0.333, 0.333, 0.334],
    [0.618, 0.211, 0.171],
    [0.01, 0.01, 0.98],
    [0, 0, 0],
  ];
  for (const [b, r, s] of cases) {
    const out = allocateProbabilities3Way(b, r, s);
    assert.equal(out.bullProbPct + out.rangeProbPct + out.bearProbPct, 100);
    assert.ok(out.bullProbPct >= 0 && out.rangeProbPct >= 0 && out.bearProbPct >= 0);
  }
});

test('evaluateTrendPredictionWalkForward reports INSUFFICIENT_SAMPLE honestly on short history', () => {
  const shortCandles = makeTrendingCandles({
    count: 30,
    startPrice: 100,
    stepPct: 0.003,
    stepMs: 3_600_000,
  });
  const res = evaluateTrendPredictionWalkForward(shortCandles, '1h', 4);
  assert.equal(res.status, 'INSUFFICIENT_SAMPLE');
  assert.equal(res.sampleCount, 0);
});

test('evaluateTrendPredictionWalkForward computes bounded accuracy and Brier on 120 closed bars', () => {
  const longCandles = makeTrendingCandles({
    count: 120,
    startPrice: 60_000,
    stepPct: 0.0025,
    stepMs: 3_600_000,
    wobblePct: 0.0015,
  });
  const res = evaluateTrendPredictionWalkForward(longCandles, '1h', 4);
  assert.equal(res.status, 'CALIBRATED');
  assert.ok(res.sampleCount >= 12);
  assert.ok(res.hitRatePct !== null && res.hitRatePct >= 0 && res.hitRatePct <= 100);
  assert.ok(res.brierScore !== null && res.brierScore >= 0 && res.brierScore <= 1);
});

test('buildMarketTrendPrediction orders conformal envelopes and aligns Bull vs Bear trends', () => {
  const bullByTf: Partial<Record<Timeframe, OHLCV[]>> = {
    '15m': makeTrendingCandles({ count: 100, startPrice: 80_000, stepPct: 0.0015, stepMs: 900_000 }),
    '1h': makeTrendingCandles({ count: 120, startPrice: 78_000, stepPct: 0.0028, stepMs: 3_600_000 }),
    '4h': makeTrendingCandles({ count: 90, startPrice: 72_000, stepPct: 0.004, stepMs: 14_400_000 }),
    '1d': makeTrendingCandles({ count: 90, startPrice: 65_000, stepPct: 0.005, stepMs: 86_400_000 }),
  };

  const bullLast = bullByTf['1h']![bullByTf['1h']!.length - 1].close;
  const bullRes = buildMarketTrendPrediction({
    symbol: 'BTCUSDT',
    horizon: '24H',
    candlesByTf: bullByTf,
    livePrice: bullLast,
    advancingPct: 78,
  });

  assert.equal(bullRes.bullProbPct + bullRes.rangeProbPct + bullRes.bearProbPct, 100);
  assert.ok(bullRes.bullProbPct > bullRes.bearProbPct);
  assert.ok(bullRes.compositeScore > 0);
  assert.equal(bullRes.factors.reduce((s, f) => s + f.weightPct, 0), 100);
  assert.equal(
    bullRes.historicalSeries[bullRes.historicalSeries.length - 1].price,
    bullRes.forecastSeries[0].price
  );

  for (const pt of bullRes.forecastSeries) {
    assert.ok((pt.lowerSigma2 ?? 0) <= (pt.lowerSigma1 ?? pt.price));
    assert.ok((pt.lowerSigma1 ?? 0) <= pt.price);
    assert.ok(pt.price <= (pt.upperSigma1 ?? pt.price));
    assert.ok((pt.upperSigma1 ?? pt.price) <= (pt.upperSigma2 ?? pt.price));
    assert.ok((pt.bearPrice ?? pt.price) <= pt.price);
    assert.ok(pt.price <= (pt.bullPrice ?? pt.price));
  }

  const bearByTf: Partial<Record<Timeframe, OHLCV[]>> = {
    '15m': makeTrendingCandles({ count: 100, startPrice: 95_000, stepPct: -0.0018, stepMs: 900_000 }),
    '1h': makeTrendingCandles({ count: 120, startPrice: 98_000, stepPct: -0.003, stepMs: 3_600_000 }),
    '4h': makeTrendingCandles({ count: 90, startPrice: 105_000, stepPct: -0.004, stepMs: 14_400_000 }),
    '1d': makeTrendingCandles({ count: 90, startPrice: 112_000, stepPct: -0.0045, stepMs: 86_400_000 }),
  };

  const bearLast = bearByTf['1h']![bearByTf['1h']!.length - 1].close;
  const bearRes = buildMarketTrendPrediction({
    symbol: 'BTCUSDT',
    horizon: '24H',
    candlesByTf: bearByTf,
    livePrice: bearLast,
    advancingPct: 22,
  });

  assert.ok(bearRes.bearProbPct > bearRes.bullProbPct);
  assert.ok(bearRes.compositeScore < 0);
});

test('applyLivePriceToTrendPrediction syncs anchor node and deltas cleanly on WS tick', () => {
  const byTf: Partial<Record<Timeframe, OHLCV[]>> = {
    '1h': makeTrendingCandles({ count: 100, startPrice: 3_000, stepPct: 0.002, stepMs: 3_600_000 }),
  };
  const base = buildMarketTrendPrediction({
    symbol: 'ETHUSDT',
    horizon: '24H',
    candlesByTf: byTf,
    livePrice: 3_500,
  });

  const updated = applyLivePriceToTrendPrediction(base, 3_625);
  assert.equal(updated.currentPrice, 3_625);
  assert.equal(updated.historicalSeries[updated.historicalSeries.length - 1].price, 3_625);
  assert.equal(updated.forecastSeries[0].price, 3_625);
  assert.notEqual(updated.expectedDeltaPct, base.expectedDeltaPct);

  // Cross-asset outlier (e.g. BTC price arriving during ETH transition) must not corrupt ETH curve
  const mismatched = applyLivePriceToTrendPrediction(base, 48_000);
  assert.equal(mismatched.currentPrice, base.currentPrice);
});
