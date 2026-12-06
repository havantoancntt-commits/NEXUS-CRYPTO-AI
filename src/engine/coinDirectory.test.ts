import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCoinDirectoryFromSources,
  POPULAR_COIN_METADATA,
  searchCoinDirectory,
} from './coinDirectory';
import { ScannerRow } from './types';

function makeRow(symbol: string, price: number, volUsd: number, opts?: { rank?: number; isJunk?: boolean }): ScannerRow {
  const baseAsset = symbol.replace('USDT', '');
  return {
    ticker: {
      symbol,
      baseAsset,
      quoteAsset: 'USDT',
      exchange: 'Binance + Bybit',
      marketType: 'SPOT',
      receiveTimestamp: Date.now(),
      sourceTimestamp: Date.now(),
      price,
      priceChange24hPct: 2.4,
      high24h: price * 1.03,
      low24h: price * 0.97,
      volume24hQuote: volUsd,
      volume24hBase: volUsd / Math.max(1e-8, price),
    },
    trend1h: 'TĂNG',
    rsi14: 58,
    volatilityPct: 4.5,
    breakoutScore: 72,
    momentumScore: 68,
    liquidityScore: 85,
    preliminaryBias: 'LONG',
    confidenceEstimate: 64,
    riskFlag: opts?.isJunk ? 'CAO' : 'THẤP',
    marketCapRank: opts?.rank,
    coinQuality: opts?.isJunk
      ? {
          score: 25,
          verdict: 'COIN RÁC',
          isJunk: true,
          flags: ['VỐN HÓA SIÊU NHỎ'],
          reasonsVi: ['Thanh khoản yếu'],
          turnoverRatioPct: null,
          metrics: {
            consensusSources: 1,
            crossExchangeSpreadBps: 0,
            spreadPct: 0.5,
            range24hPct: 2,
            volume24hQuote: volUsd,
            hasDerivatives: false,
          },
        }
      : undefined,
  };
}

test('POPULAR_COIN_METADATA covers major L1, L2, DeFi, AI, Meme, and RWA assets', () => {
  const bases = new Set(POPULAR_COIN_METADATA.map((c) => c.baseAsset));
  for (const required of [
    'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'TON', 'SUI', 'DOGE',
    'PEPE', 'SHIB', 'WIF', 'LINK', 'AAVE', 'UNI', 'ONDO', 'TAO', 'RENDER', 'FET',
    'ARB', 'OP', 'POL', 'TRX', 'NEAR', 'APT', 'KAS', 'HYPE', 'VIRTUAL', 'PAXG',
  ]) {
    assert.ok(bases.has(required), `Missing popular coin ${required}`);
  }
  assert.ok(POPULAR_COIN_METADATA.length >= 90);
});

test('searchCoinDirectory handles exact ticker, pair formats, full names, and legacy aliases', () => {
  const dir = buildCoinDirectoryFromSources({
    scannerRows: [
      makeRow('BTCUSDT', 96000, 3_500_000_000, { rank: 1 }),
      makeRow('ETHUSDT', 3400, 1_800_000_000, { rank: 2 }),
      makeRow('SOLUSDT', 195, 950_000_000, { rank: 5 }),
      makeRow('POLUSDT', 0.48, 120_000_000, { rank: 35 }),
      makeRow('RENDERUSDT', 7.2, 85_000_000, { rank: 42 }),
      makeRow('RESOLVUSDT', 0.4, 25_000_000, { rank: 180 }),
    ],
  });

  // Pair normalization
  assert.equal(searchCoinDirectory(dir, 'btc/usdt')[0].symbol, 'BTCUSDT');
  assert.equal(searchCoinDirectory(dir, 'sol-usdt')[0].symbol, 'SOLUSDT');

  // Prefix ranks SOL ahead of RESOLV
  assert.equal(searchCoinDirectory(dir, 'sol')[0].symbol, 'SOLUSDT');

  // Name match
  assert.equal(searchCoinDirectory(dir, 'Ethereum')[0].symbol, 'ETHUSDT');

  // Legacy aliases MATIC -> POL, RNDR -> RENDER
  assert.equal(searchCoinDirectory(dir, 'MATIC')[0].symbol, 'POLUSDT');
  assert.equal(searchCoinDirectory(dir, 'rndr')[0].symbol, 'RENDERUSDT');
});

test('searchCoinDirectory tolerates common spelling typos and Vietnamese/sector queries', () => {
  const dir = buildCoinDirectoryFromSources({
    scannerRows: [
      makeRow('BTCUSDT', 96000, 3_500_000_000, { rank: 1 }),
      makeRow('LINKUSDT', 19.5, 220_000_000, { rank: 14 }),
      makeRow('TAOUSDT', 480, 140_000_000, { rank: 28 }),
      makeRow('PEPEUSDT', 0.000018, 600_000_000, { rank: 24 }),
      makeRow('PAXGUSDT', 2650, 45_000_000, { rank: 68 }),
    ],
  });

  // Typo matches
  assert.equal(searchCoinDirectory(dir, 'bitocin')[0].symbol, 'BTCUSDT');
  assert.equal(searchCoinDirectory(dir, 'chianlink')[0].symbol, 'LINKUSDT');

  // Sector & Vietnamese semantic search
  const aiMatches = searchCoinDirectory(dir, 'AI');
  assert.ok(aiMatches.some((c) => c.symbol === 'TAOUSDT'));

  const memeMatches = searchCoinDirectory(dir, 'meme');
  assert.ok(memeMatches.some((c) => c.symbol === 'PEPEUSDT'));

  const goldMatches = searchCoinDirectory(dir, 'vàng');
  assert.equal(goldMatches[0].symbol, 'PAXGUSDT');
});

test('buildCoinDirectoryFromSources keeps unlisted popular coins honest without fake prices', () => {
  const dir = buildCoinDirectoryFromSources({
    scannerRows: [makeRow('BTCUSDT', 95000, 2_000_000_000, { rank: 1 })],
    includeUnlistedPopular: true,
  });

  const sui = dir.find((c) => c.symbol === 'SUIUSDT');
  assert.ok(sui);
  assert.equal(sui.hasLiveFeed, false);
  assert.equal(sui.price, undefined);
});
