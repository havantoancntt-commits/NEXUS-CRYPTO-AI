import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpotOverlaySeries,
  clampAxisBadgeY,
  computeDomainWithLivePrice,
  computeFairValueSpread,
  formatCandleCountdown,
  resolveEffectiveLivePrice,
  shouldHideAxisTickNearPrice,
} from './chartLiveOverlay';

describe('chartLiveOverlay pure helpers', () => {
  it('prioritizes explicit livePrice, then priceMap, then ticker, then fallback', () => {
    const resExplicit = resolveEffectiveLivePrice({
      symbol: 'BTCUSDT',
      livePrice: 45250,
      priceMap: { BTCUSDT: 45100 },
      fallbackPrice: 44000,
    });
    assert.deepEqual(resExplicit, { price: 45250, isLiveStream: true });

    const resMap = resolveEffectiveLivePrice({
      symbol: 'ETHUSDT',
      priceMap: { ETHUSDT: 2450.5 },
      fallbackPrice: 2400,
    });
    assert.deepEqual(resMap, { price: 2450.5, isLiveStream: true });

    const resFallback = resolveEffectiveLivePrice({
      symbol: 'SOLUSDT',
      priceMap: {},
      fallbackPrice: 120.25,
    });
    assert.deepEqual(resFallback, { price: 120.25, isLiveStream: false });
  });

  it('computes Fair Value spread accurately for discount, premium, and fair equilibrium', () => {
    const discount = computeFairValueSpread(45252.9, 62140);
    assert.equal(discount.relation, 'DISCOUNT');
    assert.ok(discount.diffPct < -25);

    const premium = computeFairValueSpread(71000, 62000);
    assert.equal(premium.relation, 'PREMIUM');
    assert.ok(premium.diffPct > 14);

    const fair = computeFairValueSpread(50050, 50000);
    assert.equal(fair.relation, 'FAIR');
  });

  it('formats candle countdown reliably for short and multi-hour timeframes', () => {
    const start15m = 1_700_000_000_000;
    assert.equal(formatCandleCountdown(start15m, '15m', start15m + 5 * 60_000 + 23_000), '09:37');

    const start4h = 1_700_000_000_000;
    assert.equal(formatCandleCountdown(start4h, '4h', start4h + 3_600_000 + 125_000), '02:57:55');

    // When bucket has already rolled past lastCandleTimeMs, aligns to next live bucket
    const rolled = formatCandleCountdown(start15m, '15m', start15m + 16 * 60_000);
    assert.match(rolled, /^\d{2}:\d{2}$/);
  });

  it('clamps floating right-axis live price badge within SVG chart bounds', () => {
    assert.equal(clampAxisBadgeY(2, 220, 18), 9);
    assert.equal(clampAxisBadgeY(218, 220, 18), 211);
    assert.equal(clampAxisBadgeY(110, 220, 18), 110);
  });

  it('detects axis ticks colliding with live price badge', () => {
    assert.equal(shouldHideAxisTickNearPrice(100, 108, 16), true);
    assert.equal(shouldHideAxisTickNearPrice(100, 130, 16), false);
    assert.equal(shouldHideAxisTickNearPrice(100, null, 16), false);
  });

  it('expands Y-axis domain cleanly to include live tick price', () => {
    const [lo, hi] = computeDomainWithLivePrice(50000, 75000, 45250, 0.08);
    assert.ok(lo < 45250);
    assert.ok(hi > 75000);
  });

  it('syncs final spot overlay node to live price without mutating input array', () => {
    const input = [
      { timestamp: 1000, hourOffset: -2, volatilityPct: 70, kind: 'HISTORICAL' as const, price: 45100 },
      { timestamp: 2000, hourOffset: -1, volatilityPct: 75, kind: 'HISTORICAL' as const, price: 45180 },
      { timestamp: 3000, hourOffset: 0, volatilityPct: 80, kind: 'HISTORICAL' as const, price: 45200 },
    ];
    const overlay = buildSpotOverlaySeries(input, 45310);
    assert.equal(overlay.length, 3);
    assert.equal(overlay[2].price, 45310);
    assert.equal(input[2].price, 45200);
  });
});
