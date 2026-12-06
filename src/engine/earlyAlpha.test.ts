import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEarlyAlphaSnapshot, computePerpSpotBasisBps } from './earlyAlpha';
import { MarketTicker, ScannerRow } from './types';

function makeTicker(overrides: Partial<MarketTicker> & { symbol: string }): MarketTicker {
  const { symbol, ...rest } = overrides;
  const baseAsset = symbol.replace('USDT', '');
  return {
    symbol,
    baseAsset,
    quoteAsset: 'USDT',
    exchange: 'Binance + Bybit + OKX',
    marketType: 'SPOT',
    price: 100,
    priceChange24hPct: 0,
    high24h: 105,
    low24h: 95,
    volume24hQuote: 120_000_000,
    volume24hBase: 1_200_000,
    consensusSources: 3,
    crossExchangeSpreadBps: 1.5,
    venuePrices: { Binance: 100, Bybit: 100.01, OKX: 99.995 },
    ...rest,
  };
}

test('computePerpSpotBasisBps returns accurate signed bps or null for invalid inputs', () => {
  assert.equal(computePerpSpotBasisBps(undefined, 100), null);
  assert.equal(computePerpSpotBasisBps(100, 0), null);
  assert.equal(computePerpSpotBasisBps(99.9, 100), -10);
  assert.equal(computePerpSpotBasisBps(100.15, 100), 15);
});

test('computeEarlyAlphaSnapshot identifies SHORT_SQUEEZE_COIL, STEALTH_SPOT_ACCUMULATION, and CROWDED_CONTANGO strictly with pre-close gate', () => {
  const btc = makeTicker({
    symbol: 'BTCUSDT',
    price: 95_000,
    priceChange24hPct: 0.4,
    high24h: 96_000,
    low24h: 94_000,
    volume24hQuote: 2_800_000_000,
  });

  const squeezeCoin = makeTicker({
    symbol: 'SOLUSDT',
    price: 182,
    priceChange24hPct: 3.1,
    high24h: 185,
    low24h: 173,
    markPrice: 179.75,
    indexPrice: 180, // -13.89 bps
    fundingRate: -0.00025,
    volume24hQuote: 450_000_000,
  });

  const stealthCoin = makeTicker({
    symbol: 'LINKUSDT',
    price: 21.8,
    priceChange24hPct: 4.5,
    high24h: 22.0,
    low24h: 20.1, // ~89.5% range
    markPrice: 21.802,
    indexPrice: 21.8, // +0.92 bps
    fundingRate: 0.00008,
    volume24hQuote: 210_000_000,
  });

  const crowdedCoin = makeTicker({
    symbol: 'DOGEUSDT',
    price: 0.34,
    priceChange24hPct: 1.2,
    high24h: 0.348,
    low24h: 0.312, // ~77.8% range
    markPrice: 0.3406,
    indexPrice: 0.34, // +17.65 bps
    fundingRate: 0.00055,
    volume24hQuote: 390_000_000,
  });

  const snap = computeEarlyAlphaSnapshot({
    tickers: [btc, squeezeCoin, stealthCoin, crowdedCoin],
    liveTicks: {
      SOLUSDT: { price: 182, velocity1mPct: 0.14, leadVenue: 'OKX' },
      LINKUSDT: { price: 21.8, velocity1mPct: 0.06, leadVenue: 'Bybit' },
    },
    streamHealth: [
      { id: 'binance_ws', name: 'Binance WS', role: 'Spot', status: 'ONLINE', latencyMs: 42, lastUpdatedAt: Date.now() },
      { id: 'bybit_ws', name: 'Bybit WS', role: 'Spot', status: 'ONLINE', latencyMs: 58, lastUpdatedAt: Date.now() },
      { id: 'okx_ws', name: 'OKX WS', role: 'Spot', status: 'ONLINE', latencyMs: 65, lastUpdatedAt: Date.now() },
    ],
    now: 1_760_000_000_000,
  });

  assert.deepEqual(snap.activeLiveVenues, ['Binance', 'Bybit', 'OKX']);
  assert.equal(snap.medianLatencyMs, 58);

  const sol = snap.opportunities.find((o) => o.symbol === 'SOLUSDT');
  assert.ok(sol);
  assert.equal(sol.impulseType, 'SHORT_SQUEEZE_COIL');
  assert.equal(sol.bias, 'LONG');
  assert.equal(sol.leadVenue, 'OKX');
  assert.equal(sol.isPreCloseNonActionable, true);

  const link = snap.opportunities.find((o) => o.symbol === 'LINKUSDT');
  assert.ok(link);
  assert.equal(link.impulseType, 'STEALTH_SPOT_ACCUMULATION');
  assert.equal(link.bias, 'LONG');
  assert.equal(link.isPreCloseNonActionable, true);

  const doge = snap.opportunities.find((o) => o.symbol === 'DOGEUSDT');
  assert.ok(doge);
  assert.equal(doge.impulseType, 'CROWDED_CONTANGO');
  assert.equal(doge.bias, 'SHORT');
  assert.equal(doge.isPreCloseNonActionable, true);

  for (const opp of snap.opportunities) {
    assert.equal(opp.isPreCloseNonActionable, true);
  }
});

test('computeEarlyAlphaSnapshot guards cross-exchange anomalies >150 bps and excludes junk pairs', () => {
  const anomalous = makeTicker({
    symbol: 'AVAXUSDT',
    price: 38,
    priceChange24hPct: 6.5,
    crossExchangeSpreadBps: 215,
    consensusSources: 2,
    volume24hQuote: 90_000_000,
  });

  const junkTicker = makeTicker({
    symbol: 'JUNKUSDT',
    price: 0.5,
    priceChange24hPct: 24,
    volume24hQuote: 25_000_000,
  });

  const junkRow: ScannerRow = {
    ticker: junkTicker,
    trend1h: 'TĂNG',
    rsi14: 75,
    volatilityPct: 25,
    breakoutScore: 80,
    momentumScore: 85,
    liquidityScore: 30,
    preliminaryBias: 'LONG',
    confidenceEstimate: 60,
    riskFlag: 'CAO',
    coinQuality: {
      score: 18,
      verdict: 'COIN RÁC',
      isJunk: true,
      flags: ['NGHI VẤN WASH TRADING'],
      reasonsVi: ['Wash trading suspected'],
      turnoverRatioPct: 350,
      metrics: {
        consensusSources: 1,
        crossExchangeSpreadBps: 20,
        spreadPct: 0.8,
        range24hPct: 25,
        volume24hQuote: 25_000_000,
        hasDerivatives: false,
      },
    },
  };

  const snap = computeEarlyAlphaSnapshot({
    tickers: [anomalous, junkTicker],
    scannerRows: [junkRow],
  });

  assert.equal(snap.opportunities.some((o) => o.symbol === 'JUNKUSDT'), false);
  const avax = snap.opportunities.find((o) => o.symbol === 'AVAXUSDT');
  assert.ok(avax);
  assert.equal(avax.isAnomalyGuarded, true);
  assert.equal(avax.impulseType, 'CROSS_VENUE_DIVERGENCE');
  assert.equal(avax.bias, 'NEUTRAL');
  assert.equal(avax.isPreCloseNonActionable, true);
});
