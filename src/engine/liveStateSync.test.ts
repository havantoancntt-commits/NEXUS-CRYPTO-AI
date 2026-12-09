import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeAgentVoteCounts,
  reconcileAgentReportsWithSignal,
} from './agentReconciliation';
import {
  applyLivePriceToLongTermRegression,
  buildLongTermRegressionForecast,
} from './longTermRegression';
import {
  computeScannerAdvancingPct,
  computeSignalPerformanceStats,
  reconcileMonotonicPriceMap,
  reconcileScannerRowsWithLiveState,
  reconcileTickerWithLiveStream,
  selectMatchingDebate,
  TickSyncMeta,
} from './liveStateSync';
import {
  applyLivePriceToTrendPrediction,
  buildMarketTrendPrediction,
} from './marketTrendPrediction';
import {
  applyLivePriceToPriceForecast,
  buildQuantPriceForecastBaseline,
} from './priceForecast';
import { analyzeLiquidityAndSMC, analyzeQuantMetrics, analyzeTechnicals } from './quant';
import { buildDeterministicSignal } from './signals';
import {
  AgentReport,
  DataQualityReport,
  DebateSession,
  MarketTicker,
  OHLCV,
  ScannerRow,
  Timeframe,
  TradingSignal,
} from './types';

function makeCandles(count: number, startPrice: number, stepPct: number, stepMs = 3_600_000): OHLCV[] {
  const out: OHLCV[] = [];
  let price = startPrice;
  const startTime = 1_760_000_000_000;
  for (let i = 0; i < count; i++) {
    const wave = (i % 4 === 0 ? 1 : -0.35) * 0.002;
    const open = price;
    const close = Math.max(0.001, open * (1 + stepPct + wave));
    const high = Math.max(open, close) * 1.005;
    const low = Math.min(open, close) * 0.995;
    out.push({
      time: startTime + i * stepMs,
      open,
      high,
      low,
      close,
      volume: 1_500_000 + (i % 5) * 200_000,
    });
    price = close;
  }
  return out;
}

function makeTicker(symbol: string, price: number, changePct = 1.5): MarketTicker {
  const baseAsset = symbol.replace('USDT', '');
  return {
    symbol,
    baseAsset,
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price,
    priceChange24hPct: changePct,
    high24h: price * 1.03,
    low24h: price * 0.97,
    volume24hQuote: 500_000_000,
    volume24hBase: 500_000_000 / Math.max(price, 1),
  };
}

function makeQuality(): DataQualityReport {
  return {
    source: 'Binance Spot',
    fetchedAt: 1_760_500_000_000,
    latencyMs: 65,
    freshnessSec: 2,
    isStale: false,
    hasMissingValues: false,
    hasOutliers: false,
    completenessPct: 100,
    status: 'LIVE',
    candleConfirmationStatus: 'CLOSED_CANDLE',
    isIntegrityVerified: true,
    warnings: [],
  };
}

function makeScannerRow(symbol: string, price: number, changePct: number, isJunk = false): ScannerRow {
  return {
    ticker: makeTicker(symbol, price, changePct),
    trend1h: changePct >= 0 ? 'TĂNG' : 'GIẢM',
    rsi14: 56,
    volatilityPct: 2.8,
    breakoutScore: 72,
    momentumScore: 68,
    liquidityScore: 85,
    preliminaryBias: changePct > 1 ? 'LONG' : 'WAIT',
    confidenceEstimate: 68,
    riskFlag: 'THẤP',
    coinQuality: isJunk
      ? {
          score: 22,
          verdict: 'COIN RÁC',
          isJunk: true,
          flags: ['THANH KHOẢN MỎNG'],
          reasonsVi: ['Low liquidity junk pair'],
          turnoverRatioPct: null,
          metrics: {
            consensusSources: 1,
            crossExchangeSpreadBps: 80,
            spreadPct: 0.9,
            range24hPct: 12,
            volume24hQuote: 50_000,
            hasDerivatives: false,
          },
        }
      : {
          score: 92,
          verdict: 'ĐẠT CHUẨN',
          isJunk: false,
          flags: [],
          reasonsVi: [],
          turnoverRatioPct: 5,
          metrics: {
            consensusSources: 3,
            crossExchangeSpreadBps: 4,
            spreadPct: 0.02,
            range24hPct: 3.5,
            volume24hQuote: 500_000_000,
            hasDerivatives: true,
          },
        },
  };
}

test('Monotonic live tick reconciliation prevents cached hydration & older snapshots from overwriting newer stream prices', () => {
  const now = 1_760_500_100_000;
  const metaMap: Record<string, TickSyncMeta> = {
    BTCUSDT: { price: 96_500, updatedAt: now - 5_000, source: 'STREAM' },
  };

  // Cached IDB hydration or older REST snapshot arrives after stream update -> must NOT overwrite 96_500
  const afterCached = reconcileMonotonicPriceMap({
    incomingPriceMap: { BTCUSDT: 94_200, ETHUSDT: 3_410 },
    currentPriceMap: { BTCUSDT: 96_500 },
    metaMap,
    snapshotFetchedAtMs: now - 35_000,
    isCachedHydration: true,
    nowMs: now,
  });
  assert.equal(afterCached.BTCUSDT, 96_500);
  assert.equal(afterCached.ETHUSDT, 3_410);

  const tickerKept = reconcileTickerWithLiveStream({
    incomingTicker: makeTicker('BTCUSDT', 94_200, 0.8),
    currentTicker: makeTicker('BTCUSDT', 96_500, 2.4),
    liveTick: { price: 96_500, priceChange24hPct: 2.4, updatedAt: now - 5_000 },
    meta: metaMap.BTCUSDT,
    snapshotFetchedAtMs: now - 35_000,
    isCachedHydration: false,
    nowMs: now,
  });
  assert.equal(tickerKept?.price, 96_500);
  assert.equal(tickerKept?.priceChange24hPct, 2.4);

  // When stream goes stale (> 90s old), fresh REST snapshot updates price cleanly
  const staleNow = now + 120_000;
  const afterStale = reconcileMonotonicPriceMap({
    incomingPriceMap: { BTCUSDT: 97_100 },
    currentPriceMap: afterCached,
    metaMap,
    snapshotFetchedAtMs: staleNow - 1_000,
    isCachedHydration: false,
    nowMs: staleNow,
  });
  assert.equal(afterStale.BTCUSDT, 97_100);

  const scannerSync = reconcileScannerRowsWithLiveState({
    incomingRows: [makeScannerRow('BTCUSDT', 94_000, -0.5), makeScannerRow('SOLUSDT', 210, 3.1)],
    currentRows: [makeScannerRow('BTCUSDT', 96_500, 2.4)],
    liveTicksMap: { BTCUSDT: { price: 96_500, priceChange24hPct: 2.4, updatedAt: now - 5_000 } },
    metaMap: { BTCUSDT: { price: 96_500, updatedAt: now - 5_000, source: 'STREAM' } },
    snapshotFetchedAtMs: now - 35_000,
    nowMs: now,
  });
  assert.equal(scannerSync[0].ticker.price, 96_500);
  assert.equal(scannerSync[1].ticker.price, 210);
});

test('computeScannerAdvancingPct excludes junk & stablecoin pairs consistently', () => {
  const rows: ScannerRow[] = [
    makeScannerRow('BTCUSDT', 95_000, 2.5, false),
    makeScannerRow('ETHUSDT', 3_400, 1.2, false),
    makeScannerRow('SOLUSDT', 195, -1.5, false),
    makeScannerRow('USDCUSDT', 1.0, -0.02, false), // stablecoin pair
    makeScannerRow('JUNKUSDT', 0.5, -8.0, true), // flagged junk
  ];
  // Clean rows: BTC (+), ETH (+), SOL (-) -> 2 / 3 = 67%
  assert.equal(computeScannerAdvancingPct(rows, 50), 67);
});

test('selectMatchingDebate matches exact symbol & timeframe within freshness and price drift gates', () => {
  const now = 1_760_500_000_000;
  const baseCandles = makeCandles(80, 90_000, 0.002);
  const tech = analyzeTechnicals(baseCandles, '1h');
  const quant = analyzeQuantMetrics(baseCandles, '1h');
  const liq = analyzeLiquidityAndSMC(baseCandles);
  const sig = buildDeterministicSignal({
    ticker: makeTicker('BTCUSDT', 95_000),
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: makeQuality(),
    fearGreedValue: 62,
  });

  const makeDebate = (overrides: Partial<DebateSession>): DebateSession => ({
    sessionId: 'DEB-1',
    symbol: 'BTCUSDT',
    timeframe: '1h',
    mode: 'deep_analysis',
    startedAt: now - 10_000,
    completedAt: now - 5_000,
    aiEngine: 'LOCAL_QUANT_FALLBACK',
    aiStatusMessage: 'OK',
    agentReports: [],
    rounds: [],
    unresolvedRisks: [],
    finalSignal: { ...sig, referencePrice: 95_000 },
    ...overrides,
  });

  const valid = makeDebate({ sessionId: 'VALID-1H' });
  const wrongTf = makeDebate({ sessionId: 'WRONG-4H', timeframe: '4h' });
  const stale = makeDebate({ sessionId: 'STALE-1H', completedAt: now - 5 * 3_600_000 });
  const drifted = makeDebate({
    sessionId: 'DRIFT-1H',
    finalSignal: { ...sig, referencePrice: 88_000 },
  });

  const picked = selectMatchingDebate({
    debates: [wrongTf, stale, drifted, valid],
    symbol: 'BTCUSDT',
    timeframe: '1h',
    currentPrice: 95_200,
    nowMs: now,
  });
  assert.equal(picked?.sessionId, 'VALID-1H');

  const none = selectMatchingDebate({
    debates: [wrongTf, stale, drifted],
    symbol: 'BTCUSDT',
    timeframe: '1h',
    currentPrice: 95_200,
    nowMs: now,
  });
  assert.equal(none, null);
});

test('AI directional conflict overrides actionable AI mainThesis when falling back to WAIT', () => {
  const bearCandles = makeCandles(90, 95_000, -0.004);
  const primaryTech = analyzeTechnicals(bearCandles, '1h');
  const higherTech = analyzeTechnicals(makeCandles(90, 98_000, -0.005, 14_400_000), '4h');
  const quant = analyzeQuantMetrics(bearCandles, '1h');
  const liquidity = analyzeLiquidityAndSMC(bearCandles);

  const signal = buildDeterministicSignal({
    ticker: makeTicker('BTCUSDT', primaryTech.currentPrice, -4.2),
    timeframe: '1h',
    primaryTech,
    higherTech,
    quant,
    liquidity,
    dataQuality: makeQuality(),
    fearGreedValue: 38,
    aiDirectionOverride: 'LONG',
    aiMainThesis: 'AI đề xuất LONG mạnh mục tiêu $110,000 ngay lập tức.',
  });

  assert.equal(signal.direction, 'WAIT');
  assert.ok(!signal.mainThesis.includes('AI đề xuất LONG mạnh mục tiêu $110,000'));
  assert.ok(signal.mainThesis.includes('XUNG ĐỘT') || signal.mainThesis.includes('CHỜ XÁC NHẬN') || signal.mainThesis.includes('đứng ngoài'));
});

test('Post-RiskGate normalizeAgentVoteCounts & reconcileAgentReportsWithSignal stay consistent across 15 agents', () => {
  const candles = makeCandles(90, 90_000, 0.001);
  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);

  const rawSignal = buildDeterministicSignal({
    ticker: makeTicker('BTCUSDT', tech.currentPrice),
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: makeQuality(),
    fearGreedValue: 50,
  });

  const vetoedSignal: TradingSignal = {
    ...rawSignal,
    direction: 'NO TRADE',
    riskGateVerdict: 'KHÔNG GIAO DỊCH',
    riskGateNotes: 'Net R:R < 1.50 không đạt chuẩn Risk Gate.',
  };

  const agentIds: AgentReport['agentId'][] = [
    'AGENT_01_MARKET_INTEL',
    'AGENT_02_TECHNICAL',
    'AGENT_03_QUANT',
    'AGENT_04_SMART_MONEY',
    'AGENT_05_DERIVATIVES',
    'AGENT_06_ONCHAIN',
    'AGENT_07_NEWS_GEO',
    'AGENT_08_SENTIMENT',
    'AGENT_09_PATTERN',
    'AGENT_10_MACRO',
    'AGENT_11_RISK_GATE',
    'AGENT_12_CONTRARIAN',
    'AGENT_13_AUDITOR',
    'AGENT_14_EXECUTION',
    'AGENT_15_SYNTHESIS',
  ];

  const baseReports: AgentReport[] = agentIds.map((id, idx) => ({
    agentId: id,
    agentCode: `AG-${String(idx + 1).padStart(2, '0')}`,
    agentName: id,
    stance: 'LONG',
    confidence: 70,
    thesis: 'Initial thesis',
    evidence: [],
    counterEvidence: [],
    invalidationCondition: 'SL',
    dataAvailable: true,
  }));

  const reconciled = reconcileAgentReportsWithSignal(baseReports, vetoedSignal);
  const riskGate = reconciled.find((r) => r.agentId === 'AGENT_11_RISK_GATE');
  const synthesis = reconciled.find((r) => r.agentId === 'AGENT_15_SYNTHESIS');
  assert.equal(riskGate?.stance, 'VETO');
  assert.equal(synthesis?.stance, 'VETO');

  const votes = normalizeAgentVoteCounts({
    finalDirection: vetoedSignal.direction,
    riskGateVerdict: vetoedSignal.riskGateVerdict,
    aiAgreeingAgents: 13,
    aiOpposingAgents: 2,
    reports: reconciled,
  });
  assert.ok(votes.opposingAgents >= 9);
  assert.equal(votes.agreeingAgents + votes.opposingAgents, 15);
});

test('MarketTrendPrediction enforces bias sign coherence, ordered bands, and live narrative sync', () => {
  const bullByTf: Partial<Record<Timeframe, OHLCV[]>> = {
    '15m': makeCandles(90, 80_000, 0.0018, 900_000),
    '1h': makeCandles(110, 76_000, 0.0028, 3_600_000),
    '4h': makeCandles(90, 70_000, 0.0038, 14_400_000),
    '1d': makeCandles(90, 62_000, 0.0042, 86_400_000),
  };
  const spot = bullByTf['1h']![bullByTf['1h']!.length - 1].close;
  const pred = buildMarketTrendPrediction({
    symbol: 'BTCUSDT',
    horizon: '24H',
    candlesByTf: bullByTf,
    livePrice: spot,
    advancingPct: 76,
  });

  if (pred.predictedBias === 'BULLISH') {
    assert.ok(pred.expectedDeltaPct >= 0);
  }
  for (const pt of pred.forecastSeries) {
    assert.ok((pt.lowerSigma2 ?? pt.price) <= (pt.lowerSigma1 ?? pt.price));
    assert.ok((pt.lowerSigma1 ?? pt.price) <= pt.price);
    assert.ok(pt.price <= (pt.upperSigma1 ?? pt.price));
    assert.ok((pt.upperSigma1 ?? pt.price) <= (pt.upperSigma2 ?? pt.price));
    assert.ok((pt.bearPrice ?? pt.price) <= pt.price);
    assert.ok(pt.price <= (pt.bullPrice ?? pt.price));
  }

  const nextSpot = Number((spot * 1.015).toFixed(2));
  const livePred = applyLivePriceToTrendPrediction(pred, nextSpot);
  assert.equal(livePred.currentPrice, nextSpot);
  assert.ok(livePred.catalystsVi[2]?.includes(`$${livePred.targetBasePrice}`));
  assert.ok(livePred.risksVi[0]?.includes(`${livePred.invalidationDistancePct >= 0 ? '+' : ''}${livePred.invalidationDistancePct}%`));
});

test('applyLivePriceToPriceForecast & applyLivePriceToLongTermRegression keep spot, targets, Z-score, and milestones synchronized', () => {
  const hourly = makeCandles(100, 3_200, 0.0022, 3_600_000);
  const tech = analyzeTechnicals(hourly, '1h');
  const quant = analyzeQuantMetrics(hourly, '1h');
  const liq = analyzeLiquidityAndSMC(hourly);
  const basePf = buildQuantPriceForecastBaseline({
    symbol: 'ETHUSDT',
    timeframe: '1h',
    candles: hourly,
    tech,
    quant,
    liquidity: liq,
  });

  const newLive = Number((basePf.currentPrice * 1.02).toFixed(2));
  const syncedPf = applyLivePriceToPriceForecast(basePf, newLive);
  assert.equal(syncedPf.currentPrice, newLive);
  assert.equal(syncedPf.historicalSeries[syncedPf.historicalSeries.length - 1].price, newLive);
  assert.equal(syncedPf.forecastSeries[0].price, newLive);
  for (const pt of syncedPf.forecastSeries) {
    assert.ok((pt.lowerBand ?? pt.price) <= pt.price);
    assert.ok(pt.price <= (pt.upperBand ?? pt.price));
  }

  const daily = makeCandles(180, 2_000, 0.003, 86_400_000);
  const baseLt = buildLongTermRegressionForecast({
    symbol: 'ETHUSDT',
    mode: 'MONTHLY',
    candles: daily,
    intervalUsed: '1d',
    source: 'Binance Spot',
  });
  const liveLtPrice = Number((baseLt.currentPrice * 1.05).toFixed(2));
  const syncedLt = applyLivePriceToLongTermRegression(baseLt, liveLtPrice);
  assert.equal(syncedLt.currentPrice, liveLtPrice);
  const lastHist = [...syncedLt.series].reverse().find((p) => p.kind === 'HISTORICAL');
  assert.equal(lastHist?.actualPrice, liveLtPrice);
  assert.notEqual(syncedLt.linearStats.residualZScore, baseLt.linearStats.residualZScore);
  assert.equal(
    syncedLt.milestones[0].linearChangePct,
    Number((((syncedLt.milestones[0].linearTarget - liveLtPrice) / liveLtPrice) * 100).toFixed(1))
  );
});

test('computeSignalPerformanceStats aggregates win rates and sample warnings deterministically', () => {
  const candles = makeCandles(80, 90_000, 0.002);
  const base = buildDeterministicSignal({
    ticker: makeTicker('BTCUSDT', 95_000),
    timeframe: '1h',
    primaryTech: analyzeTechnicals(candles, '1h'),
    quant: analyzeQuantMetrics(candles, '1h'),
    liquidity: analyzeLiquidityAndSMC(candles),
    dataQuality: makeQuality(),
    fearGreedValue: 55,
  });

  const signals: TradingSignal[] = [
    { ...base, signalId: 'S1', direction: 'LONG', status: 'TP1 đạt', confidenceScore: 78 },
    { ...base, signalId: 'S2', direction: 'LONG', status: 'SL đạt', confidenceScore: 62 },
    { ...base, signalId: 'S3', direction: 'SHORT', status: 'TP2 đạt', confidenceScore: 80 },
    { ...base, signalId: 'S4', direction: 'WAIT', status: 'Chờ xác nhận', confidenceScore: 40 },
  ];

  const stats = computeSignalPerformanceStats(signals);
  assert.equal(stats.totalSignals, 4);
  assert.equal(stats.directionalSignals, 3);
  assert.equal(stats.closedSampleSize, 3);
  assert.equal(stats.overallWinRatePct, 66.7);
  assert.equal(stats.longWinRatePct, 50);
  assert.equal(stats.shortWinRatePct, 100);
  assert.equal(stats.avgConfidence, 65);
  assert.ok(stats.sampleWarning?.includes('3 lệnh'));
});
