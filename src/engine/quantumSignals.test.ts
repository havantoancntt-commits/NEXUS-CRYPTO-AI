import test from 'node:test';
import assert from 'node:assert/strict';
import { computeQuantumConformalAnalysis } from './quantumSignals';
import { OHLCV } from './types';
import { evaluateCalibratedDecisionGate } from '../../server/decisionGateService';

function buildSyntheticCandles(count: number, startPrice = 50000, cyclePeriod = 0): OHLCV[] {
  const baseTime = 1_760_000_000_000;
  const candles: OHLCV[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const wave = cyclePeriod > 0 ? Math.sin((2 * Math.PI * i) / cyclePeriod) * 0.012 : 0;
    const drift = 0.0004;
    const noise = (((i * 7919) % 101) - 50) * 0.00012;
    price = Math.max(100, price * Math.exp(drift + wave + noise));
    candles.push({
      time: baseTime + i * 3_600_000,
      open: price * 0.998,
      high: price * 1.006,
      low: price * 0.994,
      close: price,
      volume: 1500 + (i % 7) * 120,
    });
  }
  return candles;
}

test('computeQuantumConformalAnalysis refuses to fabricate forecast under 40 candles', () => {
  const res = computeQuantumConformalAnalysis({
    candles: buildSyntheticCandles(25),
    symbol: 'BTCUSDT',
    timeframe: '1h',
    horizonBars: 12,
    simulations: 1000,
  });

  assert.equal(res.ready, false);
  assert.equal(res.horizonPoints.length, 0);
  assert.ok(res.reasonVi && res.reasonVi.includes('40'));
});

test('computeQuantumConformalAnalysis maintains strict quantile and conformal envelope ordering', () => {
  const candles = buildSyntheticCandles(180, 62000);
  const resA = computeQuantumConformalAnalysis({
    candles,
    symbol: 'BTCUSDT',
    timeframe: '1h',
    horizonBars: 12,
    simulations: 2000,
    seed: 12345,
  });
  const resB = computeQuantumConformalAnalysis({
    candles,
    symbol: 'BTCUSDT',
    timeframe: '1h',
    horizonBars: 12,
    simulations: 2000,
    seed: 12345,
  });

  assert.equal(resA.ready, true);
  assert.equal(resA.horizonPoints.length, 12);
  assert.equal(resA.terminalMedianPrice, resB.terminalMedianPrice);
  assert.ok(resA.empiricalCoverage80Pct >= 0 && resA.empiricalCoverage80Pct <= 100);
  assert.ok(resA.empiricalCoverage95Pct >= 0 && resA.empiricalCoverage95Pct <= 100);
  assert.ok(resA.conformalQ95Mult > resA.conformalQ80Mult);

  for (const pt of resA.horizonPoints) {
    assert.ok(pt.p10 <= pt.p25 && pt.p25 <= pt.p50 && pt.p50 <= pt.p75 && pt.p75 <= pt.p90);
    assert.ok(pt.conformalLow95 <= pt.conformalLow80 && pt.conformalLow80 <= pt.p50);
    assert.ok(pt.p50 <= pt.conformalHigh80 && pt.conformalHigh80 <= pt.conformalHigh95);
  }
});

test('Spectral cycle detector identifies periodic market wave structure', () => {
  const cyclicalCandles = buildSyntheticCandles(160, 3200, 12);
  const res = computeQuantumConformalAnalysis({
    candles: cyclicalCandles,
    symbol: 'ETHUSDT',
    timeframe: '1h',
    horizonBars: 8,
    simulations: 1000,
    seed: 99,
  });

  assert.equal(res.ready, true);
  assert.ok(res.dominantCycleBars !== null);
  assert.ok(Math.abs((res.dominantCycleBars ?? 0) - 12) <= 2);
  assert.ok(res.normalizedEntropy >= 0 && res.normalizedEntropy <= 1);
});

test('evaluateCalibratedDecisionGate never fabricates probabilities when GEMINI_API_KEY is unset', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const gate = await evaluateCalibratedDecisionGate({ symbol: 'BTCUSDT', price: 95000 });
    assert.equal(gate.available, false);
    assert.equal(gate.model, null);
    assert.equal(gate.tradeViabilityProbPct, null);
    assert.equal(gate.macroRegime, null);
    assert.equal(gate.trapRiskScoreNormalizedPct, null);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});
