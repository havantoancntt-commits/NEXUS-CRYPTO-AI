import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLiquidityAndSMC,
  analyzeQuantMetrics,
  analyzeTechnicals,
  calcEMA,
  calcRSI,
  calcSessionVWAP,
  calcVolumeProfile,
} from './quant';
import {
  classifyGeminiFailureStatus,
  createGeminiModelRegistry,
  recordGeminiModelOutcome,
} from './geminiRegistry';
import { synthesizeAdversarialDebateRounds } from './debateEngine';
import { buildDeterministicSignal } from './signals';
import {
  assertMarketSeparation,
  classifyDataStatus,
  getFreshnessPolicy,
  splitClosedAndLiveCandle,
  validateOHLCVSeries,
} from './dataIntegrity';
import { detectMarketRegime } from './regime';
import {
  applyLiveTickToCandles,
  computeAnchoredLinearTrend,
  computeBollingerBands,
  computeCandlestickDomain,
  computeRSI14Series,
  computeRulerMeasurement,
  computeSmartAxisTicks,
  computeVisibleSwingExtremes,
  detectRecentCandlestickPattern,
  detectUnmitigatedFVGs,
  formatChartAxisPrice,
  resolveChartVisibleCount,
} from './candlestick';
import { translateDomainLabel } from '../i18n/translations';
import {
  computeMacroContextSummary,
  normalizeMacroAssetQuote,
  normalizeUs10yYieldPct,
} from './macroIntelligence';
import { computeCvdAndLiquidationMap } from './cvdLiquidation';
import {
  computeD3TreemapLayout,
  filterAndSummarizeHeatmapCoins,
  getHeatmapTileColor,
  normalizeTop50HeatmapCoins,
  RawMarketCapCoin,
} from './heatmap';
import {
  buildFocusAgentEntries,
  summarizeAgentReportsForFocus,
} from './workspaceFocus';
import {
  classifyLatencyTier,
  computeHealthMonitorSummary,
  resolveVietnameseOperationalState,
} from './healthMonitor';
import {
  calcBtcBetaCorrelationAlpha,
  calcGarmanKlassAndTailRisk,
  calcHalfKellyAllocationPct,
  calcHurstExponent,
  calcKalmanFairValue,
  calcShannonEntropyAndEfficiency,
} from './advancedQuant';
import { runBacktest, validateBacktestInputs } from './backtest';
import {
  computeCalibrationMetrics,
  computeChronologicalOosCalibration,
  computePerformanceChartsData,
  computeSignalLedgerSummary,
  computeSignalPriceLadder,
  computeSignalTelemetrySummary,
  filterAndSortSignals,
  formatSignalsToCsv,
} from './signalAnalytics';
import {
  buildLiveRadarSummary,
  recomputeLiveRadarCandidateTick,
  scoreAndRankRadarCandidate,
  selectNewSignalsToPublish,
} from './signalRadar';
import {
  analyzePortfolioRisk,
  calculatePositionSizing,
  computePortfolioAllocation,
  computePortfolioRiskRadarAxes,
} from './portfolio';
import {
  closeOrCancelPaperOrderPure,
  computePaperAccountSummary,
  createPaperOrder,
  evaluatePaperAccountWithPrices,
} from './paperTrading';
import { deduplicateNews, fuseExchangePrices, isStablecoinPair, parseRssItems } from './dataFusion';
import {
  computeDistanceToThresholdPct,
  countAlertsByPriority,
  createPriceAlertRule,
  evaluatePriceAlertRules,
  filterAlerts,
  normalizeAlertPriorityTier,
} from './priceAlerts';
import {
  buildQuantVolatilityForecast,
  computeHourlyRealizedVolatilitySeries,
  mergeAiVolatilityAdjustments,
} from './volatilityForecast';
import {
  buildQuantPriceForecastBaseline,
  classifyPriceForecastBias,
  mergeAiAgentPriceForecast,
  roundPricePrecision,
} from './priceForecast';
import {
  analyzeOrderBookMicrostructure,
  estimateClipSlippageBps,
} from './orderbookDepth';
import { computeNexusAlphaCommand } from './alphaConfluence';
import {
  buildLongTermRegressionForecast,
  computeHistoricalVolatilityStats,
  computeOrdinaryLeastSquares,
  evaluatePriceInConfidenceInterval,
  getConfidenceIntervalBandForPoint,
  getConfidenceIntervalForMilestone,
} from './longTermRegression';
import {
  buildQuantMarketSentimentBaseline,
  classifySentimentTier,
  computeNewsPolarityStats,
  mergeAiMarketSentiment,
} from './marketSentiment';
import {
  buildFallbackVolatilityFromScanner,
  classifyVolatility24hRegime,
  computeCoinPriceStdDev24h,
  sortCoinVolatilityStats,
  summarizeMarketVolatility24h,
} from './volatilityAnalysis24h';
import {
  buildAnchorCorrelationRanking,
  buildCorrelationMatrix,
  classifyCorrelationRegime,
  computePearsonCorrelationFromCandles,
} from './correlationMatrix';
import {
  buildFallbackOnChainSummary,
  buildOnChainFlowSummary,
  classifyOnChainFlowRegime,
  classifyWhaleTxPattern,
} from './onChainFlow';
import { humanizeApiErrorMessage, parseJsonResponsePayload } from '../utils/api';
import { formatGeminiErrorVi, isTransientGeminiError } from '../../server/geminiHelper';
import {
  filterByDateRange,
  formatDurationVi,
  formatFullDateTimeVi,
  getDateGroupLabelVi,
  getTradingSessionVi,
  groupByDateVi,
} from '../utils/dateTime';
import {
  analyzeScannerLiquidityScatter,
  computeLogAxisTicks,
  computeScatterAxesDomains,
  filterLiquidityScatterPoints,
  projectScatterPointsForScale,
} from './liquidityScatter';
import {
  classifyScannerVolatilityTier,
  compareScannerVolatilityDesc,
  resolveScannerRowVolatility,
} from './scannerVolatility';
import { assessSystemicRisk } from './systemicRisk';
import {
  analyzeNewsHeadlinesSentiment,
  classifyHeadlineSentiment,
  scoreHeadlineText,
} from './newsSentiment';
import {
  buildDeterministicNewsDigest,
  formatDigestAsClipboardText,
  mergeAiNewsDigest,
  selectTopImportantNews,
} from './newsDigest';
import {
  buildTargetsFromTechnicalLevels,
  computePriceTargetDistancePct,
  createPriceTarget,
  cyclePriceTargetRole,
  mergeTargetsIntoPriceDomain,
  resolvePriceTargetRole,
  svgYToPrice,
  updatePriceTargetPrice,
} from './priceTargets';
import {
  normalizeAgentVoteCounts,
  reconcileAgentReportsWithSignal,
} from './agentReconciliation';
import {
  evaluateSignalsWithPrices,
  UNFILLED_SIGNAL_EXPIRY_MS,
  validatePaperOrderModificationPure,
} from './signalLifecycle';
import {
  analyzeCandleHygiene,
  evaluateCoinQuality,
  filterScannerRowsByQualityMode,
  isLeveragedOrDecayToken,
  isTickerEligibleForInstitutionalScan,
  partitionScannerRowsByQuality,
} from './junkFilter';
import { computePortfolioVarAndHedge } from './portfolioHedge';
import {
  analyzeOrderBookWallPersistence,
  detectInstitutionalLiquiditySweep,
  TimedOrderBookSnapshot,
} from './microstructure';
import {
  AgentReport,
  CorrelationMatrixSummary,
  DataQualityReport,
  MarketTicker,
  NewsItem,
  OHLCV,
  OrderBookSnapshot,
  PaperOrder,
  PortfolioPosition,
  ScannerRow,
  TradingSignal,
} from './types';

function makeTrendingCandles(count: number, startPrice = 50000, step = 120): OHLCV[] {
  const out: OHLCV[] = [];
  let price = startPrice;
  const baseTime = 1700000000000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 180;
    const open = price;
    const close = price + step + wave;
    const high = Math.max(open, close) + 140;
    const low = Math.min(open, close) - 110;
    out.push({
      time: baseTime + i * 3600_000,
      open,
      high,
      low,
      close,
      volume: 1200 + (i % 7) * 180,
    });
    price = close;
  }
  return out;
}

const healthyQuality: DataQualityReport = {
  source: 'Binance Spot',
  fetchedAt: Date.now(),
  latencyMs: 85,
  freshnessSec: 2,
  isStale: false,
  hasMissingValues: false,
  hasOutliers: false,
  completenessPct: 100,
  status: 'LIVE',
  candleConfirmationStatus: 'CLOSED_CANDLE',
  warnings: [],
};

test('EMA and RSI calculate finite values on valid series', () => {
  const candles = makeTrendingCandles(80);
  const closes = candles.map((c) => c.close);
  const ema21 = calcEMA(closes, 21);
  const rsi14 = calcRSI(closes, 14);
  assert.ok(Number.isFinite(ema21[79]));
  assert.ok(rsi14[79] > 50 && rsi14[79] <= 100);
});

test('Technical, Liquidity, and Quant engines execute cleanly', () => {
  const candles = makeTrendingCandles(100);
  const tech = analyzeTechnicals(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const quant = analyzeQuantMetrics(candles, '1h');
  assert.ok(tech.trendScore > 0);
  assert.equal(quant.sampleSize, 99);
  assert.ok(Array.isArray(liq.buySidePools));
});

test('Signal Engine enforces Fail-Safe when data is stale', () => {
  const candles = makeTrendingCandles(80);
  const tech = analyzeTechnicals(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const quant = analyzeQuantMetrics(candles, '1h');
  const ticker: MarketTicker = {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price: tech.currentPrice,
    priceChange24hPct: 2.5,
    high24h: tech.currentPrice * 1.03,
    low24h: tech.currentPrice * 0.98,
    volume24hQuote: 1_500_000_000,
    volume24hBase: 25000,
  };
  const staleSignal = buildDeterministicSignal({
    ticker,
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: { ...healthyQuality, isStale: true, status: 'STALE' },
    fearGreedValue: 55,
  });
  assert.equal(staleSignal.direction, 'DATA INSUFFICIENT');
  assert.equal(staleSignal.qualityTier, 'S0');
  assert.equal(staleSignal.riskGateVerdict, 'TẠM DỪNG PHÂN TÍCH');
});

test('Signal Engine never auto-assigns S4 without verified sample size >= 30', () => {
  const candles = makeTrendingCandles(100);
  const tech = analyzeTechnicals(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const quant = analyzeQuantMetrics(candles, '1h');
  const ticker: MarketTicker = {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price: tech.currentPrice,
    priceChange24hPct: 3.1,
    high24h: tech.currentPrice * 1.04,
    low24h: tech.currentPrice * 0.98,
    volume24hQuote: 2_000_000_000,
    volume24hBase: 32000,
  };
  const uncalibrated = buildDeterministicSignal({
    ticker,
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: healthyQuality,
    fearGreedValue: 58,
    verifiedBacktestSample: 0,
  });
  assert.notEqual(uncalibrated.qualityTier, 'S4');
  assert.ok(uncalibrated.calibrationNotice.includes('CHƯA ĐƯỢC KIỂM ĐỊNH'));
});

test('Backtest Engine runs zero-look-ahead simulation and accounts for fees', () => {
  const candles = makeTrendingCandles(160, 40000, 95);
  const result = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Trend Following',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    fundingRatePer8hPct: 0.01,
    riskPerTradePct: 1,
    stopLossAtrMult: 1.5,
    takeProfitRR: 2.0,
    allowShort: true,
  });
  assert.equal(result.candleCount, 160);
  assert.ok(result.finalCapital > 0);
  assert.ok(result.equityCurve.length > 50);
  assert.ok(result.totalFeesPaidUsd >= 0);
});

test('Portfolio position sizing detects liquidation before SL danger', () => {
  const res = calculatePositionSizing({
    accountEquityUsd: 10000,
    riskPerTradePct: 2,
    entryPrice: 60000,
    stopLossPrice: 54000, // 10% SL
    takeProfitPrice: 72000,
    leverage: 20, // 4.5% liq distance < 10% SL!
    side: 'LONG',
  });
  assert.equal(res.riskAmountUsd, 200);
  assert.ok(res.warnings.some((w) => w.includes('Giá thanh lý')));
});

test('Multi-source price fusion rejects single-exchange outlier spike', () => {
  const fused = fuseExchangePrices([
    { venue: 'Binance', price: 60200 },
    { venue: 'Bybit', price: 60215 },
    { venue: 'OKX', price: 65900 }, // flash outlier (>9% away)
  ]);
  assert.equal(fused.hasOutlier, true);
  assert.deepEqual(fused.rejectedVenues, ['OKX']);
  assert.deepEqual(fused.acceptedVenues, ['Binance', 'Bybit']);
  assert.ok(Math.abs(fused.consensusPrice - 60207.5) < 1e-6);
  assert.ok(fused.spreadBps < 5);
});

test('Stablecoin detector filters known and pegged USD assets', () => {
  assert.equal(isStablecoinPair('RLUSDUSDT', 1.0005, 1.001, 0.999), true);
  assert.equal(isStablecoinPair('NEWUSDUSDT', 1.0002, 1.002, 0.999), true);
  assert.equal(isStablecoinPair('BTCUSDT', 60200, 61000, 59500), false);
});

test('RSS parser strips CDATA cleanly and deduplicates overlapping headlines', () => {
  const xml = `
    <rss><channel>
      <item>
        <title><![CDATA[Bitcoin ETF inflows hit $500M as BTC rallies]]></title>
        <link><![CDATA[https://cointelegraph.com/news/btc-etf-inflows]]></link>
        <pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate>
      </item>
    </channel></rss>
  `;
  const items = parseRssItems(xml, 'CoinTelegraph RSS');
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://cointelegraph.com/news/btc-etf-inflows');
  assert.equal(items[0].impact, 'TÍCH CỰC');

  const deduped = deduplicateNews([
    items[0],
    {
      ...items[0],
      id: 'NEWS-DUP',
      source: 'CoinDesk RSS',
      url: 'https://coindesk.com/btc-etf-inflows',
      title: 'Bitcoin ETF inflows hit $500M as BTC rallies today',
    },
  ]);
  assert.equal(deduped.length, 1);
});

test('Portfolio allocation groups positions by symbol and prices via live priceMap', () => {
  const slices = computePortfolioAllocation(
    [
      {
        id: '1',
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: 55000,
        quantity: 0.1,
        leverage: 2,
        stopLoss: 52000,
        takeProfit: 65000,
        openedAt: 1,
      },
      {
        id: '2',
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: 58000,
        quantity: 0.05,
        leverage: 2,
        stopLoss: 55000,
        takeProfit: 65000,
        openedAt: 2,
      },
      {
        id: '3',
        symbol: 'ETHUSDT',
        side: 'SHORT',
        entryPrice: 2000,
        quantity: 1,
        leverage: 3,
        stopLoss: 2200,
        takeProfit: 1600,
        openedAt: 3,
      },
    ],
    { BTCUSDT: 60000, ETHUSDT: 1000 }
  );

  assert.equal(slices.length, 2);
  assert.equal(slices[0].symbol, 'BTCUSDT');
  assert.equal(slices[0].notionalUsd, 9000);
  assert.equal(slices[0].sharePct, 90);
  assert.equal(slices[1].symbol, 'ETHUSDT');
  assert.equal(slices[1].notionalUsd, 1000);
  assert.equal(slices[1].sharePct, 10);
});

test('Paper Trading executes Market order, Auto-BE, Partial TP1, and Final TP2', () => {
  const created = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 5,
      quantity: 0.1,
      liveMarketPrice: 60000,
      stopLoss: 59000,
      takeProfit1: 61500,
      takeProfit2: 63000,
      autoBreakeven: true,
      trailingStopPct: 1,
    },
    10000,
    1000
  );
  assert.ok(created.order);
  assert.equal(created.order.status, 'OPEN');

  let account = {
    balanceUsd: Number((10000 - created.marginReservedUsd - created.feePaidUsd).toFixed(2)),
    initialBalanceUsd: 10000,
    orders: [created.order],
  };

  // Price reaches +1R (61050) -> Auto-BE moves SL up above entry
  const step1 = evaluatePaperAccountWithPrices(account, { BTCUSDT: 61050 }, 2000);
  account = step1.account;
  assert.equal(account.orders[0].breakevenMoved, true);
  assert.ok(account.orders[0].stopLoss > account.orders[0].entryPrice);
  assert.ok(account.orders[0].unrealizedPnlUsd > 90);

  // Price hits TP1 (61600) -> closes 50% quantity & status becomes PARTIAL_TP1
  const step2 = evaluatePaperAccountWithPrices(account, { BTCUSDT: 61600 }, 3000);
  account = step2.account;
  assert.equal(account.orders[0].status, 'PARTIAL_TP1');
  assert.equal(account.orders[0].tp1Filled, true);
  assert.equal(account.orders[0].remainingQuantity, 0.05);

  // Price hits TP2 (63100) -> closes remaining 50% & releases all margin with profit
  const step3 = evaluatePaperAccountWithPrices(account, { BTCUSDT: 63100 }, 4000);
  account = step3.account;
  assert.equal(account.orders[0].status, 'CLOSED_TP');
  assert.equal(account.orders[0].remainingQuantity, 0);
  const summary = computePaperAccountSummary(account);
  assert.ok(summary.totalEquityUsd > 10200);
  assert.equal(summary.winRatePct, 100);
});

test('Paper Trading Limit order reserves margin and refunds cleanly on cancel', () => {
  const created = createPaperOrder(
    {
      symbol: 'ETHUSDT',
      side: 'LONG',
      orderType: 'LIMIT',
      leverage: 2,
      quantity: 2,
      liveMarketPrice: 1700,
      limitPrice: 1600,
      stopLoss: 1500,
      takeProfit2: 1900,
    },
    10000,
    1000
  );
  assert.ok(created.order);
  assert.equal(created.order.status, 'PENDING');
  assert.equal(created.marginReservedUsd, 1600);

  const account = {
    balanceUsd: 10000 - created.marginReservedUsd,
    initialBalanceUsd: 10000,
    orders: [created.order],
  };
  const summaryBefore = computePaperAccountSummary(account);
  assert.equal(summaryBefore.totalEquityUsd, 10000);

  const cancelled = closeOrCancelPaperOrderPure(account, created.order.orderId, 1700, 2000);
  assert.equal(cancelled.order?.status, 'CANCELLED');
  assert.equal(cancelled.account.balanceUsd, 10000);
});

test('Price Alerts evaluate ABOVE and BELOW thresholds with ONCE and RECURRING cooldowns', () => {
  const rAbove = createPriceAlertRule(
    {
      symbol: 'BTCUSDT',
      condition: 'ABOVE',
      targetPrice: 65000,
      suggestedSide: 'LONG',
      repeatMode: 'ONCE',
      note: 'Breakout kháng cự H4',
    },
    62000,
    [],
    1000
  );
  const rBelow = createPriceAlertRule(
    {
      symbol: 'ETHUSDT',
      condition: 'BELOW',
      targetPrice: 1800,
      repeatMode: 'RECURRING',
    },
    1900,
    [],
    1000
  );
  assert.ok(rAbove.rule && rBelow.rule);

  const step1 = evaluatePriceAlertRules([rAbove.rule, rBelow.rule], { BTCUSDT: 63500, ETHUSDT: 1850 }, 2000);
  assert.equal(step1.changed, false);
  assert.equal(step1.triggeredAlerts.length, 0);

  const step2 = evaluatePriceAlertRules(step1.rules, { BTCUSDT: 65200, ETHUSDT: 1790 }, 3000);
  assert.equal(step2.changed, true);
  assert.equal(step2.triggeredAlerts.length, 2);
  assert.equal(step2.rules[0].status, 'TRIGGERED');
  assert.equal(step2.rules[1].status, 'ACTIVE');
  assert.equal(step2.rules[1].triggerCount, 1);

  const step3 = evaluatePriceAlertRules(step2.rules, { BTCUSDT: 65500, ETHUSDT: 1780 }, 60_000);
  assert.equal(step3.triggeredAlerts.length, 0);

  const step4 = evaluatePriceAlertRules(step3.rules, { BTCUSDT: 65500, ETHUSDT: 1775 }, 310_000);
  assert.equal(step4.triggeredAlerts.length, 1);
  assert.equal(step4.rules[1].triggerCount, 2);
});

test('Price Alerts detect CROSS_ENTRY_ZONE and compute distance percentage accurately', () => {
  const created = createPriceAlertRule(
    {
      symbol: 'SOLUSDT',
      condition: 'CROSS_ENTRY_ZONE',
      zoneMin: 140,
      zoneMax: 145,
      suggestedSide: 'LONG',
    },
    150,
    [],
    1000
  );
  assert.ok(created.rule);
  assert.equal(computeDistanceToThresholdPct(created.rule, 150), -3.33);
  assert.equal(computeDistanceToThresholdPct(created.rule, 142), 0);

  const evalHit = evaluatePriceAlertRules([created.rule], { SOLUSDT: 143.5 }, 5000);
  assert.equal(evalHit.changed, true);
  assert.equal(evalHit.triggeredAlerts.length, 1);
  assert.equal(evalHit.triggeredAlerts[0].type, 'ENTRY_ZONE_HIT');
  assert.equal(evalHit.triggeredAlerts[0].priority, 'KHẨN CẤP');
});

test('Volatility Forecast computes 24h realized series and continuous EWMA 24h prediction', () => {
  const candles = makeTrendingCandles(96, 60000, 85);
  const realized = computeHourlyRealizedVolatilitySeries(candles, 6);
  assert.ok(realized.length > 50);
  assert.ok(realized.every((r) => Number.isFinite(r.volatilityPct) && r.volatilityPct >= 5));

  const forecast = buildQuantVolatilityForecast('BTCUSDT', candles, 'Binance Spot');
  assert.equal(forecast.historicalSeries.length, 25);
  assert.equal(forecast.forecastSeries.length, 25);
  assert.equal(forecast.historicalSeries[0].hourOffset, -24);
  assert.equal(forecast.historicalSeries[24].hourOffset, 0);
  assert.equal(forecast.forecastSeries[0].hourOffset, 0);
  assert.equal(forecast.forecastSeries[24].hourOffset, 24);
  // Seamless anchor continuity at 0h
  assert.equal(forecast.forecastSeries[0].volatilityPct, forecast.currentVolPct);
  assert.equal(forecast.historicalSeries[24].volatilityPct, forecast.currentVolPct);

  for (const pt of forecast.forecastSeries) {
    assert.ok((pt.lowerBandPct ?? 0) <= pt.volatilityPct);
    assert.ok(pt.volatilityPct <= (pt.upperBandPct ?? 999));
  }
});

test('Volatility Forecast blends Gemini AI hourly curve smoothly from 0h anchor', () => {
  const candles = makeTrendingCandles(80, 3000, 12);
  const baseline = buildQuantVolatilityForecast('ETHUSDT', candles, 'Binance Spot');
  const aiCurve = Array.from({ length: 24 }, (_, idx) => 58 + Math.sin(idx / 3) * 8);
  const merged = mergeAiVolatilityAdjustments(baseline, {
    hourlyForecastVolPct: aiCurve,
    regimeLabel: 'BIẾN ĐỘNG CAO',
    rationaleVi: 'Biến động dự kiến mở rộng trong phiên Mỹ do tập trung thanh khoản.',
    drivers: ['Funding rate dương cao', 'Khối lượng mở tăng 6%', 'Sắp ra tin vĩ mô'],
  });

  assert.equal(merged.sourceMode, 'GEMINI_AI_HYBRID');
  assert.equal(merged.modelName, 'gemini-4-hydrogen');
  assert.equal(merged.regimeLabel, 'BIẾN ĐỘNG CAO');
  assert.equal(merged.forecastSeries[0].volatilityPct, baseline.currentVolPct);
  assert.equal(merged.forecastSeries.length, 25);
  assert.ok(merged.peak24hVolPct >= merged.min24hVolPct);
});

test('Safe API parser catches HTML <!doctype responses without raw SyntaxError', () => {
  const htmlRes = parseJsonResponsePayload(
    '<!doctype html><html><body>Loading...</body></html>',
    200,
    'text/html; charset=utf-8',
    'Lỗi kết nối'
  );
  assert.equal(htmlRes.ok, false);
  if (!htmlRes.ok) {
    assert.equal(htmlRes.isHtml, true);
    assert.ok(!htmlRes.error.includes('Unexpected token'));
  }

  const errJsonRes = parseJsonResponsePayload(
    JSON.stringify({ error: 'Thiếu dữ liệu nến' }),
    400,
    'application/json',
    'Lỗi'
  );
  assert.equal(errJsonRes.ok, false);
  if (!errJsonRes.ok) {
    assert.equal(errJsonRes.error, 'Thiếu dữ liệu nến');
  }

  const okJsonRes = parseJsonResponsePayload<{ ok: boolean; count: number }>(
    JSON.stringify({ ok: true, count: 3 }),
    200,
    'application/json'
  );
  assert.equal(okJsonRes.ok, true);
  if (okJsonRes.ok) {
    assert.equal(okJsonRes.data.count, 3);
  }
});

test('DateTime utilities format full dates, durations, sessions, and filter/group chronologically', () => {
  const sampleTs = new Date(2026, 10, 28, 9, 15, 5).getTime(); // 28/11/2026 09:15:05 local
  assert.equal(formatFullDateTimeVi(sampleTs), '28/11/2026 · 09:15:05');
  assert.equal(formatDurationVi(45_000), '45 giây');
  assert.equal(formatDurationVi(150_000), '2p 30s');
  assert.equal(formatDurationVi(2 * 3600_000 + 25 * 60_000), '2g 25p');
  assert.equal(formatDurationVi(26 * 3600_000), '1 ngày 2g');

  const utcAsia = Date.UTC(2026, 10, 28, 3, 0, 0);
  const utcOverlap = Date.UTC(2026, 10, 28, 14, 30, 0);
  assert.ok(getTradingSessionVi(utcAsia).includes('Phiên Á'));
  assert.ok(getTradingSessionVi(utcOverlap).includes('Âu – Mỹ'));

  const now = new Date(2026, 10, 28, 15, 0, 0).getTime();
  const todayItem = { id: 'today', ts: new Date(2026, 10, 28, 10, 0, 0).getTime() };
  const yesterdayItem = { id: 'yesterday', ts: new Date(2026, 10, 27, 18, 0, 0).getTime() };
  const olderItem = { id: 'old', ts: new Date(2026, 10, 10, 12, 0, 0).getTime() };
  const all = [olderItem, todayItem, yesterdayItem];

  assert.equal(getDateGroupLabelVi(todayItem.ts, now), 'Hôm nay · 28/11/2026');
  assert.equal(getDateGroupLabelVi(yesterdayItem.ts, now), 'Hôm qua · 27/11/2026');

  const onlyToday = filterByDateRange(all, (x) => x.ts, 'TODAY', '', '', now);
  assert.deepEqual(onlyToday.map((x) => x.id), ['today']);

  const last7Days = filterByDateRange(all, (x) => x.ts, '7D', '', '', now);
  assert.equal(last7Days.length, 2);

  const customRange = filterByDateRange(all, (x) => x.ts, 'CUSTOM', '2026-11-27', '2026-11-27', now);
  assert.deepEqual(customRange.map((x) => x.id), ['yesterday']);

  const groups = groupByDateVi(all, (x) => x.ts, now);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].items[0].id, 'today');
  assert.equal(groups[1].items[0].id, 'yesterday');
  assert.equal(groups[2].items[0].id, 'old');
});

test('Humanizes raw Gemini 503/429 JSON errors into clean Vietnamese without exposing raw JSON', () => {
  const raw503 =
    '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';
  const clean503 = humanizeApiErrorMessage(raw503, 500, 'Lỗi dự báo');
  assert.ok(!clean503.includes('{'));
  assert.ok(!clean503.includes('UNAVAILABLE'));
  assert.ok(clean503.includes('503'));

  const parsedServer503 = parseJsonResponsePayload(
    JSON.stringify({ error: raw503 }),
    500,
    'application/json',
    'Lỗi dự báo'
  );
  assert.equal(parsedServer503.ok, false);
  if (!parsedServer503.ok) {
    assert.ok(!parsedServer503.error.includes('{'));
    assert.ok(parsedServer503.error.includes('503'));
  }

  const raw429 =
    '{"error":{"code":429,"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}';
  const clean429 = humanizeApiErrorMessage(raw429, 429, 'Lỗi dự báo');
  assert.ok(clean429.includes('429'));
  assert.ok(!clean429.includes('{'));

  assert.equal(isTransientGeminiError(new Error(raw503)), true);
  assert.equal(isTransientGeminiError(new Error(raw429)), true);
  assert.equal(isTransientGeminiError(new Error('Invalid schema syntax')), false);

  const serverReason = formatGeminiErrorVi(new Error(raw503));
  assert.ok(serverReason.includes('503'));
  assert.ok(!serverReason.includes('{'));
});

test('Alert priority filtering separates CAO (including KHẨN CẤP), TRUNG BÌNH, and THẤP (including THÔNG TIN)', () => {
  assert.equal(normalizeAlertPriorityTier('KHẨN CẤP'), 'CAO');
  assert.equal(normalizeAlertPriorityTier('CAO'), 'CAO');
  assert.equal(normalizeAlertPriorityTier('TRUNG BÌNH'), 'TRUNG BÌNH');
  assert.equal(normalizeAlertPriorityTier('THẤP'), 'THẤP');
  assert.equal(normalizeAlertPriorityTier('THÔNG TIN'), 'THẤP');

  const sampleAlerts = [
    {
      id: '1',
      type: 'ENTRY_ZONE_HIT' as const,
      priority: 'KHẨN CẤP' as const,
      symbol: 'BTCUSDT',
      title: 'Entry Zone Hit',
      message: 'BTC hit zone',
      timestamp: 1000,
      acknowledged: false,
    },
    {
      id: '2',
      type: 'SL_HIT' as const,
      priority: 'CAO' as const,
      symbol: 'ETHUSDT',
      title: 'SL Hit',
      message: 'ETH SL hit',
      timestamp: 2000,
      acknowledged: true,
    },
    {
      id: '3',
      type: 'TP_HIT' as const,
      priority: 'TRUNG BÌNH' as const,
      symbol: 'SOLUSDT',
      title: 'TP1 Hit',
      message: 'SOL TP1 hit',
      timestamp: 3000,
      acknowledged: false,
    },
    {
      id: '4',
      type: 'SIGNAL_CONFIRMATION' as const,
      priority: 'THẤP' as const,
      symbol: 'BNBUSDT',
      title: 'Low confidence signal',
      message: 'BNB watch',
      timestamp: 4000,
      acknowledged: false,
    },
    {
      id: '5',
      type: 'HIGH_VOLATILITY' as const,
      priority: 'THÔNG TIN' as const,
      symbol: 'XRPUSDT',
      title: 'Volatility info',
      message: 'XRP info',
      timestamp: 5000,
      acknowledged: true,
    },
  ];

  const countsAll = countAlertsByPriority(sampleAlerts, 'ALL');
  assert.deepEqual(countsAll, { ALL: 5, CAO: 2, 'TRUNG BÌNH': 1, THẤP: 2 });

  const countsUnread = countAlertsByPriority(sampleAlerts, 'UNREAD');
  assert.deepEqual(countsUnread, { ALL: 3, CAO: 1, 'TRUNG BÌNH': 1, THẤP: 1 });

  assert.deepEqual(
    filterAlerts(sampleAlerts, 'ALL', 'CAO').map((a) => a.id),
    ['1', '2']
  );
  assert.deepEqual(
    filterAlerts(sampleAlerts, 'ALL', 'TRUNG BÌNH').map((a) => a.id),
    ['3']
  );
  assert.deepEqual(
    filterAlerts(sampleAlerts, 'ALL', 'THẤP').map((a) => a.id),
    ['4', '5']
  );
  assert.deepEqual(
    filterAlerts(sampleAlerts, 'UNREAD', 'CAO').map((a) => a.id),
    ['1']
  );
});

test('Portfolio Risk Radar maps PortfolioRiskSummary into 6 normalized axes with accurate severity & safety clamping', () => {
  const highRiskSummary = analyzePortfolioRisk(
    [
      {
        id: 'p1',
        symbol: 'SOLUSDT',
        side: 'LONG',
        entryPrice: 100,
        quantity: 350, // $35,000 notional on $10,000 equity -> 3.5x leverage
        leverage: 5,
        stopLoss: 96, // $1,400 SL risk = 14% equity
        takeProfit: 120,
        openedAt: 1000,
      },
      {
        id: 'p2',
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: 60000,
        quantity: 0.1, // $6,000 notional
        leverage: 2,
        stopLoss: 58000,
        takeProfit: 65000,
        openedAt: 2000,
      },
    ],
    { SOLUSDT: 100, BTCUSDT: 60000 },
    10000
  );

  const radar = computePortfolioRiskRadarAxes(highRiskSummary, 10000);
  assert.equal(radar.axes.length, 6);
  assert.equal(radar.severityLabel, 'CAO');
  assert.equal(radar.severityTone, 'rose');

  const byKey = Object.fromEntries(radar.axes.map((a) => [a.key, a]));
  assert.equal(byKey.leverage.score, 82); // 4.1x / 5x * 100 = 82
  assert.ok(byKey.slRisk.score >= 95); // 16% / 15% capped <= 100
  assert.ok(byKey.concentration.score >= 80);
  assert.ok(byKey.altExposure.score >= 80);

  // Zero-equity guard should never emit NaN or Infinity
  const zeroEqRadar = computePortfolioRiskRadarAxes(highRiskSummary, 0);
  assert.equal(zeroEqRadar.slRiskPct, 0);
  assert.equal(zeroEqRadar.marginUsagePct, 0);
  assert.ok(zeroEqRadar.axes.every((ax) => Number.isFinite(ax.score)));
});

test('Candlestick live-tick helper updates active candle and rolls over cleanly into next bucket', () => {
  const baseBucket = 1_700_000_100_000;
  const alignedBucket = Math.floor(baseBucket / (15 * 60_000)) * (15 * 60_000);
  const initial: OHLCV[] = [
    {
      time: alignedBucket - 15 * 60_000,
      open: 59800,
      high: 60100,
      low: 59700,
      close: 60000,
      volume: 100,
    },
    {
      time: alignedBucket,
      open: 60000,
      high: 60200,
      low: 59900,
      close: 60100,
      volume: 55,
    },
  ];

  // Same 15m bucket, new high tick
  const sameBucket = applyLiveTickToCandles(initial, 60450, '15m', alignedBucket + 120_000);
  assert.equal(sameBucket.length, 2);
  assert.equal(sameBucket[1].close, 60450);
  assert.equal(sameBucket[1].high, 60450);
  assert.equal(sameBucket[1].low, 59900);

  // Next 15m bucket rollover
  const nextBucket = applyLiveTickToCandles(sameBucket, 60520, '15m', alignedBucket + 15 * 60_000 + 5_000);
  assert.equal(nextBucket.length, 3);
  assert.equal(nextBucket[2].time, alignedBucket + 15 * 60_000);
  assert.equal(nextBucket[2].open, 60450);
  assert.equal(nextBucket[2].close, 60520);

  const domain = computeCandlestickDomain(nextBucket, 60);
  assert.equal(domain.minPrice, 59700);
  assert.equal(domain.maxPrice, 60520);
  assert.ok(domain.periodChangePct > 1);
});

test('Top-50 Heatmap normalizes stablecoins out, computes D3 treemap volume areas, and encodes 24h colors', () => {
  const raw: RawMarketCapCoin[] = [
    {
      id: 'tether',
      symbol: 'USDT',
      name: 'Tether',
      marketCapRank: 3,
      marketCapUsd: 120_000_000_000,
      price: 1,
      priceChange24hPct: 0.01,
      volume24hUsd: 80_000_000_000,
    },
    {
      id: 'usd-coin',
      symbol: 'USDC',
      name: 'USD Coin',
      marketCapRank: 7,
      marketCapUsd: 40_000_000_000,
      price: 1,
      priceChange24hPct: 0.0,
      volume24hUsd: 9_000_000_000,
    },
  ];

  for (let i = 1; i <= 55; i++) {
    const sym = i === 1 ? 'BTC' : i === 2 ? 'ETH' : `COIN${i}`;
    raw.push({
      id: `coin-${i}`,
      symbol: sym,
      name: `Asset ${sym}`,
      marketCapRank: i + (i >= 3 ? 2 : 0),
      marketCapUsd: (60 - i) * 2_000_000_000,
      price: 100 + i,
      priceChange24hPct: i % 2 === 0 ? 4.5 : -3.2,
      volume24hUsd: (60 - i) * 500_000_000,
    });
  }

  const exchangeTickers: MarketTicker[] = [
    {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance + Bybit',
      price: 61500,
      priceChange24hPct: 6.4,
      high24h: 62000,
      low24h: 58000,
      volume24hQuote: 32_000_000_000,
      volume24hBase: 520_000,
    },
  ];

  const normalized = normalizeTop50HeatmapCoins(raw, exchangeTickers);
  assert.equal(normalized.length, 50);
  assert.equal(normalized.some((c) => c.symbol === 'USDT' || c.symbol === 'USDC'), false);
  assert.equal(normalized[0].symbol, 'BTC');
  assert.equal(normalized[0].price, 61500);
  assert.equal(normalized[0].priceChange24hPct, 6.4);
  assert.equal(normalized[0].isTradeablePair, true);

  const layout = computeD3TreemapLayout(normalized, 1000, 500, 'volume24hUsd');
  assert.equal(layout.length, 50);
  assert.ok(layout.every((n) => n.x0 >= 0 && n.x1 <= 1000 && n.y0 >= 0 && n.y1 <= 500));
  assert.ok(layout.every((n) => n.width >= 0 && n.height >= 0));
  const shareSum = layout.reduce((acc, n) => acc + n.volumeSharePct, 0);
  assert.ok(shareSum > 99 && shareSum < 101);
  // Highest-volume asset occupies largest treemap area
  const btcNode = layout.find((n) => n.coin.symbol === 'BTC');
  const tailNode = layout.find((n) => n.coin.symbol === 'COIN50');
  assert.ok(btcNode && tailNode);
  assert.ok(btcNode.width * btcNode.height > tailNode.width * tailNode.height);

  // Diverging color encoding differs sharply for gains vs losses
  assert.notEqual(getHeatmapTileColor(6.4), getHeatmapTileColor(-6.4));

  const { filtered: allFiltered, summary: allSummary } = filterAndSummarizeHeatmapCoins(normalized, 'ALL', '');
  assert.equal(allFiltered.length, 50);
  assert.equal(allSummary.topGainer?.symbol, 'BTC');
  assert.equal(allSummary.topLoser?.priceChange24hPct, -3.2);

  const { filtered: gainers } = filterAndSummarizeHeatmapCoins(normalized, 'GAINERS', '');
  assert.ok(gainers.length > 0 && gainers.every((c) => c.priceChange24hPct > 0));
});

test('Workspace Focus Mode summarizes AI reports and filters agents by ring and risk/veto', () => {
  const sampleReports = [
    {
      agentId: 'AGENT_02_TECHNICAL' as const,
      agentCode: 'AG-02',
      agentName: 'Technical Agent',
      stance: 'LONG' as const,
      confidence: 78,
      thesis: 'EMA9 crosses above EMA21 with higher lows.',
      evidence: ['BOS Bullish 1H'],
      counterEvidence: ['Approaching daily resistance'],
      invalidationCondition: 'Close below 59,000',
      dataAvailable: true,
    },
    {
      agentId: 'AGENT_11_RISK_GATE' as const,
      agentCode: 'AG-11',
      agentName: 'Risk Gate',
      stance: 'VETO' as const,
      confidence: 88,
      thesis: 'Funding rate elevated near resistance.',
      evidence: ['Funding +0.08%'],
      counterEvidence: [],
      invalidationCondition: 'Funding normalizes < 0.02%',
      dataAvailable: true,
    },
  ];

  const summary = summarizeAgentReportsForFocus(sampleReports);
  assert.equal(summary.totalReports, 2);
  assert.equal(summary.longCount, 1);
  assert.equal(summary.vetoCount, 1);
  assert.equal(summary.avgConfidence, 83);
  assert.equal(summary.dominantStance, 'VETO');

  const allEntries = buildFocusAgentEntries(sampleReports, 'ALL');
  assert.equal(allEntries.length, 15);
  assert.equal(
    allEntries.find((e) => e.definition.id === 'AGENT_02_TECHNICAL')?.report?.stance,
    'LONG'
  );

  const riskEntries = buildFocusAgentEntries(sampleReports, 'RISK_VETO');
  assert.ok(riskEntries.length >= 2);
  assert.ok(riskEntries.some((e) => e.definition.id === 'AGENT_11_RISK_GATE'));
});

test('Health Monitor computes WebSocket latency tier, 3P averages, and overall health status', () => {
  assert.equal(classifyLatencyTier('ONLINE', 120), 'EXCELLENT');
  assert.equal(classifyLatencyTier('ONLINE', 450), 'GOOD');
  assert.equal(classifyLatencyTier('ONLINE', 1100), 'ELEVATED');
  assert.equal(classifyLatencyTier('OFFLINE', 120), 'OFFLINE');

  const healthySummary = computeHealthMonitorSummary(
    [
      {
        id: 'binance_ws',
        name: 'Binance WebSocket Stream',
        role: 'WS',
        status: 'ONLINE',
        latencyMs: 95,
        lastUpdatedAt: Date.now(),
        recordsCount: 150,
      },
      {
        id: 'binance_spot',
        name: 'Binance Spot',
        role: 'Spot',
        status: 'ONLINE',
        latencyMs: 180,
        lastUpdatedAt: Date.now(),
      },
      {
        id: 'coingecko_global',
        name: 'CoinGecko Global',
        role: 'Global',
        status: 'DEGRADED',
        latencyMs: 620,
        lastUpdatedAt: Date.now(),
      },
    ],
    true
  );

  assert.equal(healthySummary.wsStatus, 'ONLINE');
  assert.equal(healthySummary.wsLatencyMs, 95);
  assert.equal(healthySummary.wsLatencyTier, 'EXCELLENT');
  assert.equal(healthySummary.onlineCount, 1);
  assert.equal(healthySummary.degradedCount, 1);
  assert.equal(healthySummary.avgThirdPartyLatencyMs, 400);
  assert.equal(healthySummary.overallStatus, 'HEALTHY');

  const degradedSummary = computeHealthMonitorSummary(
    [
      {
        id: 'binance_ws',
        name: 'Binance WebSocket Stream',
        role: 'WS',
        status: 'OFFLINE',
        latencyMs: 0,
        lastUpdatedAt: Date.now(),
      },
      {
        id: 'binance_spot',
        name: 'Binance Spot',
        role: 'Spot',
        status: 'OFFLINE',
        latencyMs: 0,
        lastUpdatedAt: Date.now(),
      },
    ],
    false
  );
  assert.equal(degradedSummary.overallStatus, 'CRITICAL');
  assert.equal(degradedSummary.healthScorePct, 0);
});

test('AdvancedQuant computes Hurst Exponent, Kalman Fair Value, Shannon Clarity, CVaR, BTC Beta/Alpha, and Half-Kelly accurately', () => {
  // Trending persistent series (drift + small sine perturbation)
  const trendSeries: number[] = [];
  let p = 100;
  for (let i = 0; i < 160; i++) {
    p = p * (1 + 0.0045 + Math.sin(i * 0.25) * 0.0012);
    trendSeries.push(p);
  }

  const hurst = calcHurstExponent(trendSeries);
  assert.ok(hurst.hurstExponent >= 0.15 && hurst.hurstExponent <= 0.9);
  assert.ok(hurst.hurstExponent > 0.55, `Expected trending Hurst > 0.55, got ${hurst.hurstExponent}`);
  assert.equal(hurst.hurstRegime, 'TRENDING_PERSISTENT');

  const kalman = calcKalmanFairValue([...trendSeries, trendSeries[trendSeries.length - 1] * 1.04]);
  assert.ok(kalman.kalmanFairValue > 0);
  assert.ok(kalman.kalmanZScore > 1.2, `Expected positive Kalman Z-score after spike, got ${kalman.kalmanZScore}`);

  const clarity = calcShannonEntropyAndEfficiency(trendSeries);
  assert.ok(clarity.shannonEntropy >= 0 && clarity.shannonEntropy <= 1);
  assert.ok(clarity.kaufmanEfficiency > 0.4);
  assert.ok(clarity.signalClarityScore >= 50);

  const syntheticCandles: OHLCV[] = trendSeries.map((c, idx) => ({
    time: 1_700_000_000_000 + idx * 3_600_000,
    open: c * 0.996,
    high: c * 1.008,
    low: c * 0.992,
    close: c,
    volume: 1500 + idx * 10,
  }));
  const tail = calcGarmanKlassAndTailRisk(syntheticCandles, '1h');
  assert.ok(tail.garmanKlassVolPct > 0);
  assert.ok(tail.cvar95Pct >= tail.var95Pct);

  const btcCandles: OHLCV[] = trendSeries.map((c, idx) => ({
    time: 1_700_000_000_000 + idx * 3_600_000,
    open: c * 500 * 0.998,
    high: c * 500 * 1.005,
    low: c * 500 * 0.995,
    close: c * 500 * (1 + (idx % 2 === 0 ? 0.0005 : -0.0005)),
    volume: 5000,
  }));
  const capm = calcBtcBetaCorrelationAlpha(syntheticCandles, btcCandles);
  assert.ok(capm.btcCorrelation !== null && capm.btcCorrelation > 0.5);
  assert.ok(capm.btcBeta !== null && Number.isFinite(capm.btcBeta));
  assert.ok(capm.idiosyncraticAlphaPct !== null && Number.isFinite(capm.idiosyncraticAlphaPct));

  const kelly = calcHalfKellyAllocationPct({
    winProbPct: 62,
    rewardToRisk: 2.2,
    signalClarityScore: 78,
    cvar95Pct: 1.8,
    hurstRegime: 'TRENDING_PERSISTENT',
  });
  assert.ok(kelly > 0.5 && kelly <= 6.0);

  const fullQuant = analyzeQuantMetrics(syntheticCandles, '1h', btcCandles);
  assert.ok(fullQuant.advanced);
  assert.equal(fullQuant.advanced?.hurstRegime, 'TRENDING_PERSISTENT');
});

test('Backtest Walk-Forward validation and 500-run deterministic Monte Carlo simulation compute cleanly', () => {
  const candles: OHLCV[] = [];
  let price = 50000;
  for (let i = 0; i < 240; i++) {
    const wave = Math.sin(i / 8) * 0.015 + (i % 14 === 0 ? 0.012 : -0.003);
    const open = price;
    const close = Math.max(1000, open * (1 + wave));
    const high = Math.max(open, close) * 1.008;
    const low = Math.min(open, close) * 0.992;
    candles.push({
      time: 1_700_000_000_000 + i * 3_600_000,
      open,
      high,
      low,
      close,
      volume: 1000,
    });
    price = close;
  }

  const bt = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Multi-Timeframe Confluence',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    fundingRatePer8hPct: 0.01,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.5,
    takeProfitRR: 2.0,
    allowShort: true,
  });

  if (bt.totalTrades >= 5) {
    assert.ok(bt.walkForward);
    assert.equal(
      bt.walkForward!.inSampleTrades + bt.walkForward!.outOfSampleTrades,
      bt.totalTrades
    );
  }
  if (bt.totalTrades >= 4) {
    assert.ok(bt.monteCarlo);
    assert.equal(bt.monteCarlo!.simulations, 2000);
    assert.ok(bt.monteCarlo!.p05ReturnPct <= bt.monteCarlo!.medianReturnPct);
    assert.ok(bt.monteCarlo!.medianReturnPct <= bt.monteCarlo!.p95ReturnPct);
  }
});

test('SignalAnalytics summarizes ledger KPIs, filters/sorts multi-criteria, normalizes price ladders, and exports CSV', () => {
  const baseBreakdown = {
    dataQuality: 90,
    multiTimeframe: 78,
    technicalStructure: 82,
    quantitativeEvidence: 76,
    liquidityEvidence: 70,
    derivativesConfirmation: 68,
    sentimentMacro: 65,
    contrarianPenalty: -8,
    riskGateAdjustment: 4,
  };

  const sigLong = {
    signalId: 'SIG-1',
    strategyId: 'STRAT-1',
    strategyName: 'Momentum Confluence',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: 1_700_000_000_000,
    referencePrice: 60000,
    direction: 'LONG' as const,
    timeframe: '1h' as const,
    entryZone: { min: 59500, max: 60500 },
    stopLoss: 58000,
    takeProfit1: 62500,
    takeProfit2: 64500,
    takeProfit3: 67000,
    riskReward: 2.4,
    riskLevel: 'TRUNG BÌNH' as const,
    estimatedProbabilityPct: 64,
    confidenceScore: 81,
    confidenceBreakdown: baseBreakdown,
    qualityTier: 'S3' as const,
    isModelCalibrated: true,
    calibrationNotice: 'Calibrated',
    sampleSize: 120,
    agreeingAgents: 11,
    opposingAgents: 2,
    mainThesis: 'Bullish BOS with positive CVD',
    contrarianThesis: 'Approaching daily supply',
    confirmationConditions: ['Close > 60200'],
    invalidationConditions: ['Close < 58000'],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU' as const,
    riskGateNotes: 'Clean volatility regime',
    status: 'Đang hoạt động' as const,
    dataFreshnessSec: 4,
    dataCompletenessPct: 99,
    mfePct: 3.8,
    maePct: -0.9,
    lastCheckedPrice: 61200,
    lastCheckedAt: 1_700_003_600_000,
  };

  const sigShort = {
    ...sigLong,
    signalId: 'SIG-2',
    strategyName: 'Supply Sweep Short',
    asset: 'SOL',
    symbol: 'SOLUSDT',
    detectedAt: 1_700_007_200_000,
    referencePrice: 150,
    direction: 'SHORT' as const,
    timeframe: '4h' as const,
    entryZone: { min: 149, max: 151 },
    stopLoss: 156,
    takeProfit1: 142,
    takeProfit2: 136,
    takeProfit3: 130,
    riskReward: 3.1,
    confidenceScore: 88,
    qualityTier: 'S4' as const,
    status: 'TP1 đạt' as const,
    mfePct: 5.4,
    maePct: -0.6,
    lastCheckedPrice: 141,
  };

  const sigWait = {
    ...sigLong,
    signalId: 'SIG-3',
    strategyName: 'Range Compression Wait',
    asset: 'ETH',
    symbol: 'ETHUSDT',
    detectedAt: 1_700_001_000_000,
    direction: 'WAIT' as const,
    qualityTier: 'S2' as const,
    isModelCalibrated: false,
    riskReward: 1.5,
    confidenceScore: 54,
    status: 'Chờ xác nhận' as const,
    mfePct: 0.8,
    maePct: -1.4,
    lastCheckedPrice: 60000,
  };

  const all = [sigLong, sigShort, sigWait];
  const summary = computeSignalLedgerSummary(all);
  assert.equal(summary.totalSignals, 3);
  assert.equal(summary.longCount, 1);
  assert.equal(summary.shortCount, 1);
  assert.equal(summary.waitCount, 1);
  assert.equal(summary.calibratedCount, 2);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.tpHitCount, 1);
  assert.equal(summary.bestMfeSignal?.symbol, 'SOLUSDT');

  const filteredShort = filterAndSortSignals(all, {
    direction: 'ALL',
    tier: 'S4',
    status: 'HIT_TP',
    timeframe: '4h',
    search: 'supply',
    sortBy: 'HIGHEST_RR',
  });
  assert.deepEqual(
    filteredShort.map((s) => s.signalId),
    ['SIG-2']
  );

  const sortedByConf = filterAndSortSignals(all, {
    direction: 'ALL',
    tier: 'ALL',
    status: 'ALL',
    timeframe: 'ALL',
    search: '',
    sortBy: 'HIGHEST_CONFIDENCE',
  });
  assert.deepEqual(
    sortedByConf.map((s) => s.signalId),
    ['SIG-2', 'SIG-1', 'SIG-3']
  );

  // Price ladder: for LONG inside entry zone, inEntryZone = true and slPct < entryMidPct < tp3Pct
  const longLadder = computeSignalPriceLadder(sigLong, 60000);
  assert.equal(longLadder.inEntryZone, true);
  assert.ok(longLadder.slPct < longLadder.entryMidPct);
  assert.ok(longLadder.entryMidPct < longLadder.tp1Pct);
  assert.ok(longLadder.tp1Pct < longLadder.tp3Pct);

  // Price ladder: for SHORT at 142 (near TP1), currentPct > entryMidPct along SL->TP3 progress axis
  const shortLadder = computeSignalPriceLadder(sigShort, 142);
  assert.equal(shortLadder.isBullish, false);
  assert.ok(shortLadder.currentPct > shortLadder.entryMaxPct);

  const charts = computePerformanceChartsData(all);
  assert.equal(charts.directionBreakdown.length, 3);
  assert.equal(charts.tierBreakdown.length, 5);
  assert.equal(charts.signalSeries.length, 3);

  const csv = formatSignalsToCsv([sigLong]);
  assert.ok(csv.includes('BTCUSDT'));
  assert.ok(csv.includes('Momentum Confluence'));
});

test('PriceForecast builds Kalman-ATR baseline from historical candles and blends AI Agent deltas smoothly', () => {
  const candles: OHLCV[] = [];
  let p = 60000;
  for (let i = 0; i < 90; i++) {
    const open = p;
    const close = open * (1 + 0.002 + Math.sin(i * 0.3) * 0.004);
    candles.push({
      time: 1_700_000_000_000 + i * 3_600_000,
      open,
      high: Math.max(open, close) * 1.006,
      low: Math.min(open, close) * 0.994,
      close,
      volume: 1200 + i * 15,
    });
    p = close;
  }

  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const liquidity = analyzeLiquidityAndSMC(candles);

  const baseline = buildQuantPriceForecastBaseline({
    symbol: 'BTCUSDT',
    timeframe: '1h',
    candles,
    tech,
    quant,
    liquidity,
    horizonSteps: 12,
    source: 'Binance',
    isStale: false,
  });

  assert.equal(baseline.symbol, 'BTCUSDT');
  assert.equal(baseline.timeframe, '1h');
  assert.equal(baseline.horizonSteps, 12);
  assert.equal(baseline.historicalSeries.length, 36);
  assert.equal(baseline.forecastSeries.length, 13); // 0 + 12 steps
  assert.equal(baseline.forecastSeries[0].price, baseline.currentPrice);
  assert.ok(baseline.keySupport > 0 && baseline.keySupport < baseline.currentPrice * 1.05);
  assert.ok(baseline.keyResistance > baseline.currentPrice * 0.95);
  assert.ok(
    baseline.forecastSeries.slice(1).every((pt) => (pt.lowerBand ?? 0) <= pt.price && pt.price <= (pt.upperBand ?? Infinity))
  );

  // Merge AI Agent projection including an extreme outlier to verify safety clamping
  const merged = mergeAiAgentPriceForecast(
    baseline,
    {
      stepDeltasPct: [0.4, 0.9, 1.4, 1.9, 2.3, 2.8, 3.1, 3.4, 3.6, 3.9, 4.1, 4.4],
      biasLabel: 'TĂNG GIÁ (BULLISH)',
      confidenceScore: 79,
      rationaleVi: 'Cấu trúc tăng bền vững trên EMA21 với dòng tiền CVD dương.',
      catalysts: ['EMA9 > EMA21', 'Hurst > 0.55', 'Volume tăng'],
      risks: ['Kháng cự ngắn hạn'],
    },
    'gemini-4-hydrogen'
  );

  assert.equal(merged.sourceMode, 'GEMINI_AI_AGENT');
  assert.equal(merged.forecastSeries[0].price, baseline.currentPrice);
  assert.equal(merged.confidenceScore, 79);
  assert.equal(merged.biasLabel, 'TĂNG GIÁ (BULLISH)');
  assert.ok(merged.expectedTargetPrice > merged.currentPrice);

  assert.equal(classifyPriceForecastBias(1.2), 'TĂNG GIÁ (BULLISH)');
  assert.equal(classifyPriceForecastBias(-1.2), 'GIẢM GIÁ (BEARISH)');
  assert.equal(classifyPriceForecastBias(0.1), 'TRUNG TÍNH (SIDEWAYS)');
  assert.equal(roundPricePrecision(0.000123456, 0.00012), 0.0001235);
});

test('MarketSentiment synthesizes Fear & Greed Index, breadth, derivatives, and RSS news polarity accurately', () => {
  assert.equal(classifySentimentTier(12), 'SỢ HÃI CỰC ĐỘ');
  assert.equal(classifySentimentTier(38), 'SỢ HÃI');
  assert.equal(classifySentimentTier(50), 'TRUNG TÍNH');
  assert.equal(classifySentimentTier(68), 'THAM LAM');
  assert.equal(classifySentimentTier(84), 'THAM LAM CỰC ĐỘ');

  const sampleNews = [
    {
      id: 'n1',
      title: 'Spot Bitcoin ETF sees strong inflows',
      source: 'CoinDesk',
      url: 'https://example.com/1',
      publishedAt: new Date().toISOString(),
      ageMinutes: 25,
      impact: 'TÍCH CỰC' as const,
      horizon: 'NGẮN HẠN' as const,
      relevance: 'CAO' as const,
      category: 'ETF',
    },
    {
      id: 'n2',
      title: 'Minor exchange maintenance scheduled',
      source: 'Cointelegraph',
      url: 'https://example.com/2',
      publishedAt: new Date().toISOString(),
      ageMinutes: 180,
      impact: 'CHƯA RÕ' as const,
      horizon: 'NGẮN HẠN' as const,
      relevance: 'THẤP' as const,
      category: 'Market',
    },
    {
      id: 'n3',
      title: 'Macro CPI hotter than expected',
      source: 'Decrypt',
      url: 'https://example.com/3',
      publishedAt: new Date().toISOString(),
      ageMinutes: 50,
      impact: 'TIÊU CỰC' as const,
      horizon: 'NGẮN HẠN' as const,
      relevance: 'TRUNG BÌNH' as const,
      category: 'Macro',
    },
  ];

  const polarity = computeNewsPolarityStats(sampleNews);
  assert.equal(polarity.positiveNewsCount, 1);
  assert.equal(polarity.negativeNewsCount, 1);
  assert.equal(polarity.neutralNewsCount, 1);
  assert.ok(polarity.newsSentimentScore > 50); // CAO + recent positive outweighs TRUNG BÌNH negative

  const baseline = buildQuantMarketSentimentBaseline({
    global: {
      totalMarketCapUsd: 2_300_000_000_000,
      totalVolume24hUsd: 80_000_000_000,
      btcDominance: 56,
      ethDominance: 14,
      total3MarketCapUsd: 700_000_000_000,
      marketCapChange24hPct: -1.8,
      fearGreedValue: 22,
      fearGreedLabel: 'Extreme Fear',
      altcoinSeasonScore: 34,
      onChainConnected: true,
      onChainNote: 'Live',
      dataQuality: {
        source: 'CoinGecko',
        fetchedAt: Date.now(),
        latencyMs: 120,
        freshnessSec: 1,
        isStale: false,
        hasMissingValues: false,
        hasOutliers: false,
        completenessPct: 100,
        status: 'LIVE',
        warnings: [],
      },
    },
    btcTicker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: 60000,
      priceChange24hPct: -2.1,
      high24h: 61500,
      low24h: 59200,
      volume24hQuote: 1_200_000_000,
      volume24hBase: 20000,
      fundingRate: 0.0001,
      longShortRatio: 1.05,
    },
    ethTicker: null,
    advancingPct: 32,
    scannerRows: [],
    news: sampleNews,
  });

  assert.equal(baseline.officialFearGreedValue, 22);
  assert.equal(baseline.pillars.length, 5);
  assert.ok(baseline.compositeScore >= 20 && baseline.compositeScore <= 50);
  assert.ok(baseline.newsDrivers.length >= 1);

  const merged = mergeAiMarketSentiment(
    baseline,
    {
      aiCompositeScore: 30,
      summaryVi: 'Tâm lý thị trường ở vùng Sợ hãi dù dòng tiền ETF vẫn duy trì ổn định.',
      newsDrivers: ['Dòng vốn ETF Spot duy trì dương', 'Áp lực vĩ mô CPI ngắn hạn'],
      tacticalGuidanceVi: 'Chờ xác nhận cấu trúc 1H trước khi mở vị thế mới.',
    },
    'gemini-4-hydrogen'
  );
  assert.equal(merged.sourceMode, 'GEMINI_AI_SENTIMENT');
  assert.equal(merged.tierLabel, classifySentimentTier(merged.compositeScore));
  assert.equal(merged.newsDrivers.length, 2);
});

test('VolatilityAnalysis24h computes sample price std dev (USD & %), classifies regimes, sorts, and summarizes', () => {
  const flatTicker: MarketTicker = {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price: 60000,
    priceChange24hPct: 0.1,
    high24h: 60100,
    low24h: 59900,
    volume24hQuote: 2_500_000_000,
    volume24hBase: 41666,
  };

  const flatCandles: OHLCV[] = Array.from({ length: 24 }, (_, idx) => ({
    time: 1_700_000_000_000 + idx * 3_600_000,
    open: 60000,
    high: 60050,
    low: 59950,
    close: 60000,
    volume: 1000,
  }));

  const flatStat = computeCoinPriceStdDev24h(flatCandles, flatTicker);
  assert.equal(flatStat.priceStdDevUsd, 0);
  assert.equal(flatStat.priceStdDevPct, 0);
  assert.equal(flatStat.regime, 'NÉN BIẾN ĐỘNG');

  // Oscillating ±4% hourly closes around 100 -> high normalized std dev (~3.9%+)
  const volTicker: MarketTicker = {
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price: 104,
    priceChange24hPct: 4.0,
    high24h: 106,
    low24h: 95,
    volume24hQuote: 900_000_000,
    volume24hBase: 9_000_000,
  };
  const volCandles: OHLCV[] = Array.from({ length: 24 }, (_, idx) => {
    const close = idx % 2 === 0 ? 104 : 96;
    return {
      time: 1_700_000_000_000 + idx * 3_600_000,
      open: 100,
      high: 105,
      low: 95,
      close,
      volume: 5000,
    };
  });

  const volStat = computeCoinPriceStdDev24h(volCandles, volTicker);
  assert.ok(volStat.priceStdDevUsd > 3.8 && volStat.priceStdDevUsd < 4.3);
  assert.ok(volStat.priceStdDevPct > 3.8 && volStat.priceStdDevPct < 4.3);
  assert.equal(volStat.regime, 'BÙNG NỔ');
  assert.ok(volStat.zScoreFromMean > 0.8);
  assert.equal(classifyVolatility24hRegime(1.2), 'ỔN ĐỊNH');

  const summary = summarizeMarketVolatility24h([flatStat, volStat]);
  assert.equal(summary.mostVolatile?.symbol, 'SOLUSDT');
  assert.equal(summary.mostStable?.symbol, 'BTCUSDT');
  assert.equal(summary.highVolCount, 1);

  const sortedByVol = sortCoinVolatilityStats([volStat, flatStat], 'VOLUME_DESC');
  assert.equal(sortedByVol[0].symbol, 'BTCUSDT');

  const fallback = buildFallbackVolatilityFromScanner([], 10);
  assert.equal(fallback.coins.length, 0);
});

test('CorrelationMatrix computes aligned Pearson log-return correlations, clusters, and anchor rankings accurately', () => {
  const baseTs = 1_700_000_000_000;
  const makeCandlesFromReturns = (start: number, returns: number[]): OHLCV[] => {
    const out: OHLCV[] = [
      {
        time: baseTs,
        open: start,
        high: start * 1.01,
        low: start * 0.99,
        close: start,
        volume: 1000,
      },
    ];
    let p = start;
    for (let i = 0; i < returns.length; i++) {
      const next = p * Math.exp(returns[i]);
      out.push({
        time: baseTs + (i + 1) * 3_600_000,
        open: p,
        high: Math.max(p, next) * 1.005,
        low: Math.min(p, next) * 0.995,
        close: next,
        volume: 1000,
      });
      p = next;
    }
    return out;
  };

  const rBase = [0.02, -0.015, 0.03, -0.01, 0.025, -0.02, 0.018, -0.012, 0.022, -0.014];
  const rSame = rBase.map((r, i) => r * 1.15 + (i % 2 === 0 ? 0.001 : -0.001));
  const rInverse = rBase.map((r) => -r);

  const btcCandles = makeCandlesFromReturns(60000, rBase);
  const ethCandles = makeCandlesFromReturns(3000, rSame);
  const inverseCandles = makeCandlesFromReturns(100, rInverse);

  const posCorr = computePearsonCorrelationFromCandles(btcCandles, ethCandles);
  assert.equal(posCorr.samplePairs, 10);
  assert.ok(posCorr.correlation > 0.95, `Expected r > 0.95, got ${posCorr.correlation}`);

  const negCorr = computePearsonCorrelationFromCandles(btcCandles, inverseCandles);
  assert.equal(negCorr.correlation, -1);
  assert.equal(classifyCorrelationRegime(negCorr.correlation), 'NGHỊCH PHA');

  const tickerBase = (symbol: string, baseAsset: string, price: number): MarketTicker => ({
    symbol,
    baseAsset,
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price,
    priceChange24hPct: 1.5,
    high24h: price * 1.02,
    low24h: price * 0.98,
    volume24hQuote: 1_000_000_000,
    volume24hBase: 10000,
  });

  const matrix = buildCorrelationMatrix(
    [
      { ticker: tickerBase('BTCUSDT', 'BTC', 60000), candles: btcCandles },
      { ticker: tickerBase('ETHUSDT', 'ETH', 3000), candles: ethCandles },
      { ticker: tickerBase('ALTUSDT', 'ALT', 100), candles: inverseCandles },
    ],
    '7d',
    'Test Suite'
  );

  assert.equal(matrix.assets.length, 3);
  assert.equal(matrix.cells.length, 9);
  assert.equal(matrix.strongestPair?.pairLabel, 'BTC – ETH');
  assert.ok((matrix.strongestPair?.correlation ?? 0) > 0.95);
  assert.equal(matrix.weakestPair?.correlation, -1);
  assert.ok(matrix.clusters.some((c) => c.assets.includes('BTC') && c.assets.includes('ETH')));

  const peers = buildAnchorCorrelationRanking(matrix, 'BTCUSDT');
  assert.equal(peers.length, 2);
  assert.equal(peers[0].baseAsset, 'ETH');
  assert.equal(peers[1].baseAsset, 'ALT');
});

test('OnChainFlow classifies whale tx structures, computes exchange buy/sell ratio, and synthesizes regime', () => {
  assert.equal(classifyWhaleTxPattern(6, 1), 'GOM VÍ LẠNH (CONSOLIDATION)');
  assert.equal(classifyWhaleTxPattern(1, 14), 'PHÂN PHỐI / RÚT HÀNG LOẠT');
  assert.equal(classifyWhaleTxPattern(2, 2), 'CHUYỂN KHOẢN CÁ VOI');

  assert.equal(classifyOnChainFlowRegime(1.18, 120_000_000), 'TÍCH LŨY RÒNG');
  assert.equal(classifyOnChainFlowRegime(0.84, -150_000_000), 'ÁP LỰC BÁN / NẠP SÀN');
  assert.equal(classifyOnChainFlowRegime(1.01, 0), 'CÂN BẰNG DÒNG TIỀN');

  const summary = buildOnChainFlowSummary({
    btcPriceUsd: 60000,
    hourlyFlowSeries: [
      { timestamp: 1000, timeLabel: '10:00', buyUsd: 120_000_000, sellUsd: 90_000_000, netFlowUsd: 30_000_000, buySellRatio: 1.33 },
      { timestamp: 2000, timeLabel: '11:00', buyUsd: 110_000_000, sellUsd: 95_000_000, netFlowUsd: 15_000_000, buySellRatio: 1.16 },
    ],
    stablecoins: [
      { symbol: 'USDT', circulatingUsd: 170_000_000_000, change24hUsd: 80_000_000, change7dUsd: 350_000_000 },
    ],
    stablecoinTotalUsd: 240_000_000_000,
    stablecoinNet24hUsd: 80_000_000,
    stablecoinNet7dUsd: 350_000_000,
    whaleTransfers: [
      {
        txid: 'abc123',
        shortHash: 'abc123',
        btcAmount: 108.5,
        usdValue: 6_510_000,
        vinCount: 1,
        voutCount: 20,
        feeSats: 3500,
        blockHeight: 978000,
        timestamp: 2000,
        pattern: 'PHÂN PHỐI / RÚT HÀNG LOẠT',
        explorerUrl: 'https://mempool.space/tx/abc123',
      },
    ],
    networkPulse: {
      latestBlockHeight: 978000,
      latestBlockTxCount: 3200,
      latestBlockPool: 'Foundry USA',
      mempoolTxCount: 45000,
      mempoolVsizeMb: 22.4,
      fastestFeeSat: 4,
      hashrateEh: 720,
      onChainTx24h: 410000,
      estimatedBtcSent24h: 95000,
    },
  });

  assert.equal(summary.flowRegime, 'TÍCH LŨY RÒNG');
  assert.equal(summary.netExchangeFlow24hUsd, 45_000_000);
  assert.equal(summary.exchangeFlowRatio, 1.24);
  assert.equal(summary.whaleTotalBtc, 108.5);
  assert.ok(summary.tradingDecisionVi.includes('108.50 BTC'));
});

test('OrderBookMicrostructure computes Microprice skew, liquidity walls, cumulative curve, and clip slippage bps accurately', () => {
  const empty = analyzeOrderBookMicrostructure(null, 50000);
  assert.equal(empty.available, false);
  assert.equal(empty.slippage100k.buySlippageBps, 0);

  // Heavy bid size at bestBid pushes Microprice above midPrice (positive skew)
  const book = {
    bids: [
      { price: 99990, qty: 4.0, totalQuote: 399960 }, // ~$400K wall at top
      { price: 99950, qty: 2.0, totalQuote: 199900 },
      { price: 99800, qty: 1.5, totalQuote: 149700 },
    ],
    asks: [
      { price: 100010, qty: 0.5, totalQuote: 50005 }, // only $50K on bestAsk
      { price: 100060, qty: 1.0, totalQuote: 100060 },
      { price: 100150, qty: 4.5, totalQuote: 450675 }, // large ask wall further up
    ],
    bestBid: 99990,
    bestAsk: 100010,
    spreadPct: 0.02,
    bidImbalancePct: 55.5,
    source: 'Test Spot L2',
  };

  const analysis = analyzeOrderBookMicrostructure(book, 100000);
  assert.equal(analysis.available, true);
  assert.equal(analysis.midPrice, 100000);
  assert.ok(analysis.microprice > analysis.midPrice, 'Microprice should exceed mid when bid queue dominates');
  assert.ok(analysis.micropriceSkewBps > 0);
  assert.equal(analysis.topBidWalls[0].price, 99990);
  assert.equal(analysis.topAskWalls[0].price, 100150);
  assert.equal(analysis.depthCurve.length, 6);

  // $100K buy consumes all $50,005 at 100010 and $49,995 at 100060 -> buy slippage > sell slippage
  assert.ok(analysis.slippage100k.buySlippageBps > analysis.slippage100k.sellSlippageBps);
  assert.equal(analysis.slippage100k.fullyFilledBuy, true);
  assert.equal(analysis.slippage100k.buyLevelsConsumed, 2);

  const zeroClip = estimateClipSlippageBps(book.asks, 100000, 0, 'BUY');
  assert.equal(zeroClip.slippageBps, 0);
});

test('NexusAlphaCommand synthesizes 6 bounded pillars, assigns posture/playbook, and ranks Top 3 Asymmetric Setups', () => {
  const mkRow = (
    symbol: string,
    baseAsset: string,
    bias: 'LONG' | 'SHORT' | 'WAIT',
    conf: number,
    clarity: number,
    hurst: number
  ) => ({
    ticker: {
      symbol,
      baseAsset,
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: 100,
      priceChange24hPct: bias === 'LONG' ? 4.2 : -1.5,
      high24h: 105,
      low24h: 97,
      volume24hQuote: 500_000_000,
      volume24hBase: 5_000_000,
      crossExchangeSpreadBps: 1.8,
    },
    trend1h: 'TĂNG' as const,
    rsi14: 58,
    volatilityPct: 3.1,
    breakoutScore: 74,
    momentumScore: 72,
    liquidityScore: 86,
    preliminaryBias: bias,
    confidenceEstimate: conf,
    riskFlag: 'THẤP' as const,
    hurstExponent: hurst,
    hurstRegime: 'TRENDING_PERSISTENT' as const,
    signalClarityScore: clarity,
    kalmanZScore: 0.9,
    halfKellyPct: 3.2,
  });

  const rows = [
    mkRow('BTCUSDT', 'BTC', 'LONG', 82, 84, 0.62),
    mkRow('SOLUSDT', 'SOL', 'LONG', 79, 80, 0.59),
    mkRow('ETHUSDT', 'ETH', 'LONG', 74, 72, 0.56),
    mkRow('DOGEUSDT', 'DOGE', 'WAIT', 55, 50, 0.48),
  ];

  const summary = computeNexusAlphaCommand({
    global: null,
    regime: {
      primaryRegime: 'Xu hướng tăng (Bull)',
      volatilityState: 'Biến động trung bình',
      riskAppetite: 'Risk-On',
      recommendedStrategy: 'Trend Following',
      positionSizeMultiplier: 1.2,
      summaryVi: 'Bull regime',
      factors: [],
    },
    dataQuality: {
      source: 'Consensus',
      fetchedAt: Date.now(),
      latencyMs: 120,
      freshnessSec: 5,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 98,
      status: 'LIVE',
      warnings: [],
      crossExchangeSpreadBps: 1.5,
    },
    advancingPct: 72,
    scannerRows: rows,
    onChain: buildOnChainFlowSummary({
      btcPriceUsd: 65000,
      hourlyFlowSeries: [
        { timestamp: 1000, timeLabel: '10:00', buyUsd: 150_000_000, sellUsd: 100_000_000, netFlowUsd: 50_000_000, buySellRatio: 1.5 },
      ],
      stablecoins: [],
      stablecoinTotalUsd: 240_000_000_000,
      stablecoinNet24hUsd: 90_000_000,
      stablecoinNet7dUsd: 300_000_000,
      whaleTransfers: [],
      networkPulse: {
        latestBlockHeight: 978000,
        latestBlockTxCount: 3000,
        latestBlockPool: 'Foundry',
        mempoolTxCount: 25000,
        mempoolVsizeMb: 12,
        fastestFeeSat: 3,
        hashrateEh: 700,
        onChainTx24h: 400000,
        estimatedBtcSent24h: 90000,
      },
    }),
  });

  assert.equal(summary.pillars.length, 6);
  assert.ok(summary.pillars.every((p) => p.score >= 0 && p.score <= 100));
  assert.ok(summary.convictionIndex >= 70, `Expected high conviction, got ${summary.convictionIndex}`);
  assert.equal(summary.posture, 'TẤN CÔNG CÓ KỶ LUẬT (RISK-ON)');
  assert.equal(summary.topAsymmetricSetups.length, 3);
  assert.equal(summary.topAsymmetricSetups[0].symbol, 'BTCUSDT');
  assert.ok(summary.topAsymmetricSetups[0].asymmetryScore >= summary.topAsymmetricSetups[1].asymmetryScore);
});

test('LongTermRegression computes exact OLS & Log-OLS parameters and projects Monthly/Yearly milestones cleanly', () => {
  // Exact linear relationship y = 100 + 2*x -> R^2 = 1.0
  const exactOls = computeOrdinaryLeastSquares([0, 1, 2, 3, 4], [100, 102, 104, 106, 108]);
  assert.equal(Math.round(exactOls.slope * 1000) / 1000, 2);
  assert.equal(Math.round(exactOls.intercept * 1000) / 1000, 100);
  assert.equal(Math.round(exactOls.rSquared * 1000) / 1000, 1);
  assert.equal(exactOls.residualStdDev, 0);

  // Synthetic 180-day upward channel with gentle noise
  const MS_DAY = 86_400_000;
  const startTs = Date.UTC(2026, 0, 1);
  const dailyCandles: OHLCV[] = [];
  for (let d = 0; d < 180; d++) {
    const close = 40000 * Math.exp(0.002 * d) + (d % 2 === 0 ? 400 : -400);
    dailyCandles.push({
      time: startTs + d * MS_DAY,
      open: close * 0.995,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: 15000,
    });
  }

  const monthlyRes = buildLongTermRegressionForecast({
    symbol: 'BTCUSDT',
    mode: 'MONTHLY',
    candles: dailyCandles,
    intervalUsed: '1d',
    source: 'Test Daily Klines',
  });

  assert.equal(monthlyRes.milestones.length, 3);
  assert.equal(monthlyRes.milestones[0].horizonDays, 30);
  assert.equal(monthlyRes.milestones[2].horizonDays, 180);
  assert.ok(monthlyRes.logStats.rSquared > 0.98);
  assert.ok(monthlyRes.logStats.cagrPct > 50);
  assert.ok(monthlyRes.milestones[2].logTarget > monthlyRes.currentPrice);
  assert.ok(monthlyRes.series.some((pt) => pt.kind === 'FORECAST'));

  const yearlyRes = buildLongTermRegressionForecast({
    symbol: 'BTCUSDT',
    mode: 'YEARLY',
    candles: dailyCandles,
    intervalUsed: '1w',
    source: 'Test Weekly Klines',
  });
  assert.equal(yearlyRes.milestones.length, 3);
  assert.equal(yearlyRes.milestones[1].horizonDays, 365);
  assert.equal(yearlyRes.milestones[2].horizonDays, 730);
  assert.ok(yearlyRes.milestones[2].linearTarget > yearlyRes.milestones[0].linearTarget);

  // Short-candle guard
  const emptyRes = buildLongTermRegressionForecast({
    symbol: 'TESTUSDT',
    mode: 'MONTHLY',
    candles: dailyCandles.slice(0, 4),
    intervalUsed: '1d',
    source: 'Test',
  });
  assert.equal(emptyRes.series.length, 0);
  assert.equal(emptyRes.milestones.length, 0);
});

test('LongTermRegression Confidence Interval models historical volatility (68%/95%) and fixed ±5%/±10% bands accurately', () => {
  const MS_DAY = 86_400_000;
  const startTs = Date.UTC(2026, 0, 1);

  const lowVolCandles: OHLCV[] = [];
  const highVolCandles: OHLCV[] = [];
  for (let d = 0; d < 120; d++) {
    const base = 50000 * Math.exp(0.0015 * d);
    const lowClose = base * (1 + (d % 2 === 0 ? 0.004 : -0.004));
    const highClose = base * (1 + (d % 2 === 0 ? 0.045 : -0.045));
    lowVolCandles.push({
      time: startTs + d * MS_DAY,
      open: lowClose,
      high: lowClose * 1.005,
      low: lowClose * 0.995,
      close: lowClose,
      volume: 10000,
    });
    highVolCandles.push({
      time: startTs + d * MS_DAY,
      open: highClose,
      high: highClose * 1.04,
      low: highClose * 0.96,
      close: highClose,
      volume: 10000,
    });
  }

  const lowHv = computeHistoricalVolatilityStats(lowVolCandles, 'MONTHLY');
  const highHv = computeHistoricalVolatilityStats(highVolCandles, 'MONTHLY');
  assert.ok(highHv.dailyVolPct > lowHv.dailyVolPct * 4);
  assert.ok(highHv.annualizedVolPct > lowHv.annualizedVolPct * 4);
  assert.equal(lowHv.hvRegimeVi, 'BIẾN ĐỘNG THẤP');
  assert.equal(highHv.hvRegimeVi, 'BIẾN ĐỘNG RẤT CAO');

  const lowForecast = buildLongTermRegressionForecast({
    symbol: 'BTCUSDT',
    mode: 'MONTHLY',
    candles: lowVolCandles,
    intervalUsed: '1d',
    source: 'Test Low Vol',
  });
  const highForecast = buildLongTermRegressionForecast({
    symbol: 'SOLUSDT',
    mode: 'MONTHLY',
    candles: highVolCandles,
    intervalUsed: '1d',
    source: 'Test High Vol',
  });

  const lastLowHist = lowForecast.series.filter((p) => p.kind === 'HISTORICAL').slice(-1)[0];
  const lastHighHist = highForecast.series.filter((p) => p.kind === 'HISTORICAL').slice(-1)[0];
  const firstForecast = highForecast.series.find((p) => p.kind === 'FORECAST')!;
  const lastForecast = highForecast.series[highForecast.series.length - 1];

  const lowCi68 = getConfidenceIntervalBandForPoint(lastLowHist, 'LINEAR_OLS', 'HV_68');
  const highCi68 = getConfidenceIntervalBandForPoint(lastHighHist, 'LINEAR_OLS', 'HV_68');
  const highCi95 = getConfidenceIntervalBandForPoint(lastHighHist, 'LINEAR_OLS', 'HV_95');
  assert.ok(highCi68.halfWidthPct > lowCi68.halfWidthPct);
  assert.ok(highCi95.halfWidthPct > highCi68.halfWidthPct);

  // Forecast cone widens with horizon under HV modes
  const firstFcCi = getConfidenceIntervalBandForPoint(firstForecast, 'LOG_LINEAR', 'HV_68');
  const lastFcCi = getConfidenceIntervalBandForPoint(lastForecast, 'LOG_LINEAR', 'HV_68');
  assert.ok(lastFcCi.halfWidthPct >= firstFcCi.halfWidthPct);

  // Fixed ±5% and ±10% corridors match exact relative bounds
  const fixed5 = getConfidenceIntervalBandForPoint(lastForecast, 'LINEAR_OLS', 'FIXED_5');
  const fixed10 = getConfidenceIntervalBandForPoint(lastForecast, 'LOG_LINEAR', 'FIXED_10');
  assert.ok(Math.abs(fixed5.halfWidthPct - 5) <= 0.2);
  assert.ok(Math.abs(fixed10.halfWidthPct - 10) <= 0.2);

  // Milestone CI helper returns ordered bounds across modes
  const m0 = highForecast.milestones[0];
  const mFixed5 = getConfidenceIntervalForMilestone(m0, 'LINEAR_OLS', 'FIXED_5');
  const mHv95 = getConfidenceIntervalForMilestone(m0, 'LINEAR_OLS', 'HV_95');
  assert.ok(mFixed5.low < m0.linearTarget && m0.linearTarget < mFixed5.high);
  assert.ok(mHv95.low < mHv95.high);

  // Position classification inside / above / below active CI
  const inside = evaluatePriceInConfidenceInterval(lastLowHist.linearFairValue, lastLowHist, 'LINEAR_OLS', 'FIXED_5');
  const above = evaluatePriceInConfidenceInterval(lastLowHist.linearFairValue * 1.12, lastLowHist, 'LINEAR_OLS', 'FIXED_5');
  const below = evaluatePriceInConfidenceInterval(lastLowHist.linearFairValue * 0.85, lastLowHist, 'LINEAR_OLS', 'FIXED_5');
  assert.equal(inside.position, 'INSIDE');
  assert.equal(above.position, 'ABOVE_UPPER');
  assert.equal(below.position, 'BELOW_LOWER');
});

test('ScannerLiquidityScatter computes log-log OLS expected volume, turnover ratio, and detects early liquidity surges', () => {
  const makeRow = (
    base: string,
    marketCapUsd: number | undefined,
    volume24hQuote: number,
    changePct = 3.2
  ): ScannerRow => ({
    ticker: {
      symbol: `${base}USDT`,
      baseAsset: base,
      quoteAsset: 'USDT',
      exchange: 'Binance + Bybit',
      price: 100,
      priceChange24hPct: changePct,
      high24h: 105,
      low24h: 95,
      volume24hQuote,
      volume24hBase: volume24hQuote / 100,
    },
    trend1h: changePct >= 0 ? 'TĂNG' : 'GIẢM',
    rsi14: 58,
    volatilityPct: 5.5,
    breakoutScore: 72,
    momentumScore: 68,
    liquidityScore: 82,
    preliminaryBias: changePct >= 0 ? 'LONG' : 'SHORT',
    confidenceEstimate: 74,
    riskFlag: 'TRUNG BÌNH',
    marketCapUsd,
    marketCapRank: marketCapUsd ? 10 : undefined,
  });

  // Baseline proportional ~5% turnover across diverse market caps, plus one clear liquidity surge anomaly (SURGE) and one unranked pair missing cap
  const rows: ScannerRow[] = [
    makeRow('BTC', 1_200_000_000_000, 60_000_000_000, 1.8),
    makeRow('ETH', 380_000_000_000, 19_000_000_000, 2.4),
    makeRow('SOL', 80_000_000_000, 4_000_000_000, 3.1),
    makeRow('AVAX', 14_000_000_000, 700_000_000, 1.2),
    makeRow('LINK', 9_000_000_000, 450_000_000, -1.1),
    makeRow('NEAR', 5_000_000_000, 250_000_000, 0.9),
    makeRow('ARB', 2_500_000_000, 125_000_000, -0.5),
    makeRow('TIA', 1_200_000_000, 60_000_000, 2.0),
    makeRow('ANOMALY', 1_500_000_000, 1_100_000_000, 9.4), // ~73.3% Vol/MCap! Huge positive residual above OLS curve
    makeRow('NOCAP', undefined, 50_000_000, 0.5),
  ];

  const analysis = analyzeScannerLiquidityScatter(rows);
  assert.equal(analysis.totalScannerCoins, 10);
  assert.equal(analysis.plottedCount, 9);
  assert.equal(analysis.missingCapCount, 1);
  assert.ok(analysis.regressionRSquared > 0.45);
  assert.ok(analysis.logBaselineSegment && analysis.logSurgeThresholdSegment);
  assert.ok(analysis.surgeCount >= 1);

  const anomaly = analysis.points.find((p) => p.symbol === 'ANOMALYUSDT');
  assert.ok(anomaly);
  assert.equal(anomaly.isSurge, true);
  assert.equal(anomaly.anomalyTier, 'ĐỘT BIẾN THANH KHOẢN');
  assert.ok(anomaly.turnoverRatioPct > 70);
  assert.ok(anomaly.liquiditySurgeRatio > 4);
  assert.ok(anomaly.liquidityZScore >= 1.5);
  assert.equal(analysis.topSurges[0].symbol, 'ANOMALYUSDT');

  // Cohort filtering & scale projection
  const surgeOnly = filterLiquidityScatterPoints(analysis.points, 'SURGE_ONLY');
  assert.ok(surgeOnly.some((p) => p.symbol === 'ANOMALYUSDT'));
  assert.equal(surgeOnly.some((p) => p.symbol === 'BTCUSDT'), false);

  const midSmallCap = filterLiquidityScatterPoints(analysis.points, 'MID_SMALL_CAP');
  assert.ok(midSmallCap.every((p) => p.marketCapUsd < 10_000_000_000));
  assert.equal(midSmallCap.some((p) => p.symbol === 'BTCUSDT'), false);

  const logProjected = projectScatterPointsForScale(analysis.points, 'LOG');
  const linProjected = projectScatterPointsForScale(analysis.points, 'LINEAR');
  assert.ok(Math.abs(logProjected[0].xPlot - Math.log10(1_200_000_000_000)) < 0.01);
  assert.equal(linProjected[0].xPlot, 1_200_000_000_000);

  const logDomains = computeScatterAxesDomains(analysis.points, 'LOG');
  const linDomains = computeScatterAxesDomains(analysis.points, 'LINEAR');
  assert.ok(logDomains.xDomain[0] < logDomains.xDomain[1]);
  assert.equal(linDomains.xDomain[0], 0);
  assert.ok(linDomains.xDomain[1] > 1_200_000_000_000);

  const ticks = computeLogAxisTicks([7.4, 12.1]);
  assert.deepEqual(ticks, [8, 9, 10, 11, 12]);
});

test('ScannerVolatility resolves exact kline ATR/StdDev, falls back cleanly to range estimates, and sorts descending', () => {
  const baseTicker = (symbol: string, high24h: number, low24h: number): MarketTicker => ({
    symbol,
    baseAsset: symbol.replace('USDT', ''),
    quoteAsset: 'USDT',
    exchange: 'Binance + Bybit',
    price: (high24h + low24h) / 2,
    priceChange24hPct: 2.1,
    high24h,
    low24h,
    volume24hQuote: 500_000_000,
    volume24hBase: 5_000_000,
  });

  const exactRow: ScannerRow = {
    ticker: baseTicker('BTCUSDT', 96000, 92000),
    trend1h: 'TĂNG',
    rsi14: 58,
    volatilityPct: 4.35,
    breakoutScore: 70,
    momentumScore: 66,
    liquidityScore: 95,
    preliminaryBias: 'LONG',
    confidenceEstimate: 76,
    riskFlag: 'THẤP',
    atr1hPct: 0.78,
    priceStdDev24hPct: 1.42,
    volatilitySource: 'KLINE_EXACT',
  };

  const exactProfile = resolveScannerRowVolatility(exactRow);
  assert.equal(exactProfile.isExactKline, true);
  assert.equal(exactProfile.stdDev24hPct, 1.42);
  assert.equal(exactProfile.atr1hPct, 0.78);
  assert.equal(exactProfile.tier, 'TRUNG BÌNH');

  const highVolFallbackRow: ScannerRow = {
    ticker: baseTicker('MEMEUSDT', 1.2, 0.9),
    trend1h: 'TĂNG',
    rsi14: 68,
    volatilityPct: 33.33,
    breakoutScore: 81,
    momentumScore: 79,
    liquidityScore: 72,
    preliminaryBias: 'LONG',
    confidenceEstimate: 64,
    riskFlag: 'CAO',
  };

  const fallbackProfile = resolveScannerRowVolatility(highVolFallbackRow);
  assert.equal(fallbackProfile.isExactKline, false);
  assert.ok(fallbackProfile.stdDev24hPct > 8);
  assert.ok(fallbackProfile.atr1hPct > 5);
  assert.equal(fallbackProfile.tier, 'CỰC ĐOAN');

  assert.equal(classifyScannerVolatilityTier(0.6).tier, 'THẤP');
  assert.equal(classifyScannerVolatilityTier(1.5).tier, 'TRUNG BÌNH');
  assert.equal(classifyScannerVolatilityTier(2.6).tier, 'CAO');
  assert.equal(classifyScannerVolatilityTier(4.2).tier, 'CỰC ĐOAN');

  const sorted = [exactRow, highVolFallbackRow].sort(compareScannerVolatilityDesc);
  assert.equal(sorted[0].ticker.symbol, 'MEMEUSDT');
  assert.equal(sorted[1].ticker.symbol, 'BTCUSDT');
});

test('40. assessSystemicRisk quantifies N_eff, contagion hub, hedge pairs, and portfolio overlap', () => {
  const highCorrSummary: CorrelationMatrixSummary = {
    window: '7d',
    assets: [
      { symbol: 'BTCUSDT', baseAsset: 'BTC', price: 95000, priceChange24hPct: 2.1, volume24hQuote: 2e9, avgCorrelation: 0.88 },
      { symbol: 'ETHUSDT', baseAsset: 'ETH', price: 3200, priceChange24hPct: 2.5, volume24hQuote: 1e9, avgCorrelation: 0.84 },
      { symbol: 'SOLUSDT', baseAsset: 'SOL', price: 185, priceChange24hPct: 3.1, volume24hQuote: 6e8, avgCorrelation: 0.78 },
      { symbol: 'PAXGUSDT', baseAsset: 'PAXG', price: 2700, priceChange24hPct: -0.2, volume24hQuote: 8e7, avgCorrelation: -0.18 },
    ],
    cells: [
      { xIndex: 0, yIndex: 0, rowSymbol: 'BTCUSDT', rowAsset: 'BTC', colSymbol: 'BTCUSDT', colAsset: 'BTC', correlation: 1, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: true },
      { xIndex: 1, yIndex: 0, rowSymbol: 'BTCUSDT', rowAsset: 'BTC', colSymbol: 'ETHUSDT', colAsset: 'ETH', correlation: 0.91, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 2, yIndex: 0, rowSymbol: 'BTCUSDT', rowAsset: 'BTC', colSymbol: 'SOLUSDT', colAsset: 'SOL', correlation: 0.84, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 3, yIndex: 0, rowSymbol: 'BTCUSDT', rowAsset: 'BTC', colSymbol: 'PAXGUSDT', colAsset: 'PAXG', correlation: -0.32, samplePairs: 168, regime: 'NGHỊCH PHA', isDiagonal: false },
      { xIndex: 0, yIndex: 1, rowSymbol: 'ETHUSDT', rowAsset: 'ETH', colSymbol: 'BTCUSDT', colAsset: 'BTC', correlation: 0.91, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 1, yIndex: 1, rowSymbol: 'ETHUSDT', rowAsset: 'ETH', colSymbol: 'ETHUSDT', colAsset: 'ETH', correlation: 1, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: true },
      { xIndex: 2, yIndex: 1, rowSymbol: 'ETHUSDT', rowAsset: 'ETH', colSymbol: 'SOLUSDT', colAsset: 'SOL', correlation: 0.86, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 3, yIndex: 1, rowSymbol: 'ETHUSDT', rowAsset: 'ETH', colSymbol: 'PAXGUSDT', colAsset: 'PAXG', correlation: -0.21, samplePairs: 168, regime: 'NGHỊCH PHA', isDiagonal: false },
      { xIndex: 0, yIndex: 2, rowSymbol: 'SOLUSDT', rowAsset: 'SOL', colSymbol: 'BTCUSDT', colAsset: 'BTC', correlation: 0.84, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 1, yIndex: 2, rowSymbol: 'SOLUSDT', rowAsset: 'SOL', colSymbol: 'ETHUSDT', colAsset: 'ETH', correlation: 0.86, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: false },
      { xIndex: 2, yIndex: 2, rowSymbol: 'SOLUSDT', rowAsset: 'SOL', colSymbol: 'SOLUSDT', colAsset: 'SOL', correlation: 1, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: true },
      { xIndex: 3, yIndex: 2, rowSymbol: 'SOLUSDT', rowAsset: 'SOL', colSymbol: 'PAXGUSDT', colAsset: 'PAXG', correlation: 0.05, samplePairs: 168, regime: 'TRUNG TÍNH', isDiagonal: false },
      { xIndex: 0, yIndex: 3, rowSymbol: 'PAXGUSDT', rowAsset: 'PAXG', colSymbol: 'BTCUSDT', colAsset: 'BTC', correlation: -0.32, samplePairs: 168, regime: 'NGHỊCH PHA', isDiagonal: false },
      { xIndex: 1, yIndex: 3, rowSymbol: 'PAXGUSDT', rowAsset: 'PAXG', colSymbol: 'ETHUSDT', colAsset: 'ETH', correlation: -0.21, samplePairs: 168, regime: 'NGHỊCH PHA', isDiagonal: false },
      { xIndex: 2, yIndex: 3, rowSymbol: 'PAXGUSDT', rowAsset: 'PAXG', colSymbol: 'SOLUSDT', colAsset: 'SOL', correlation: 0.05, samplePairs: 168, regime: 'TRUNG TÍNH', isDiagonal: false },
      { xIndex: 3, yIndex: 3, rowSymbol: 'PAXGUSDT', rowAsset: 'PAXG', colSymbol: 'PAXGUSDT', colAsset: 'PAXG', correlation: 1, samplePairs: 168, regime: 'ĐỒNG PHA RẤT MẠNH', isDiagonal: true },
    ],
    strongestPair: { pairLabel: 'BTC / ETH', a: 'BTCUSDT', b: 'ETHUSDT', correlation: 0.91 },
    weakestPair: { pairLabel: 'BTC / PAXG', a: 'BTCUSDT', b: 'PAXGUSDT', correlation: -0.32 },
    avgMarketCorrelation: 0.72,
    strongPairsCount: 4,
    totalOffDiagonalPairs: 6,
    clusters: [],
    generatedAt: Date.now(),
    source: 'Binance + Bybit',
  };

  const positions: PortfolioPosition[] = [
    {
      id: 'pos-1',
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 94000,
      quantity: 0.2,
      leverage: 3,
      stopLoss: 91000,
      takeProfit: 99000,
      openedAt: Date.now() - 3600_000,
    },
  ];
  const paperOrders: PaperOrder[] = [
    {
      orderId: 'ord-1',
      symbol: 'ETHUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      status: 'OPEN',
      leverage: 2,
      initialQuantity: 2,
      remainingQuantity: 2,
      entryPrice: 3150,
      markPrice: 3200,
      stopLoss: 3000,
      originalStopLoss: 3000,
      takeProfit2: 3450,
      autoBreakeven: true,
      breakevenMoved: false,
      tp1Filled: false,
      peakFavorablePrice: 3210,
      marginUsedUsd: 3150,
      feesPaidUsd: 3,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 100,
      unrealizedRoePct: 3.17,
      liquidationPrice: 1600,
      mfePct: 1.9,
      maePct: 0.2,
      rMultiple: 0.33,
      createdAt: Date.now() - 1800_000,
      events: [],
    },
  ];

  const highRisk = assessSystemicRisk(highCorrSummary, [], positions, paperOrders);
  assert.equal(highRisk.regime, 'RỦI RO ĐỒNG LOẠT CAO');
  assert.ok(highRisk.systemicRiskScore >= 68);
  assert.ok(highRisk.effectiveIndependentBets < highRisk.totalAssetsCount);
  assert.equal(highRisk.contagionHubAsset?.baseAsset, 'BTC');
  assert.equal(highRisk.hedgeCandidates[0]?.pairLabel, 'BTC – PAXG');
  assert.ok(highRisk.portfolioOverlapAlerts.some((msg) => msg.includes('BTC') && msg.includes('ETH')));

  const decoupledSummary: CorrelationMatrixSummary = {
    ...highCorrSummary,
    avgMarketCorrelation: 0.14,
    strongPairsCount: 0,
    totalOffDiagonalPairs: 6,
  };
  const healthy = assessSystemicRisk(decoupledSummary);
  assert.equal(healthy.regime, 'PHÂN HÓA LÀNH MẠNH');
  assert.ok(healthy.systemicRiskScore < 42);
  assert.ok(healthy.diversificationEfficiencyPct > 80);
});

test('41. NewsSentiment scores crypto headlines accurately on -1 to +1 scale with negation handling', () => {
  assert.equal(classifyHeadlineSentiment(-0.92), 'Cực kỳ bi quan');
  assert.equal(classifyHeadlineSentiment(-0.45), 'Bi quan');
  assert.equal(classifyHeadlineSentiment(0.05), 'Trung tính');
  assert.equal(classifyHeadlineSentiment(0.38), 'Lạc quan');
  assert.equal(classifyHeadlineSentiment(0.84), 'Cực kỳ lạc quan');

  const bullHeadline = scoreHeadlineText(
    'Bitcoin surges to all-time high after SEC spot ETF approval and massive institutional inflows'
  );
  assert.ok(bullHeadline.score >= 0.6 && bullHeadline.score <= 1);
  assert.equal(bullHeadline.label, 'Cực kỳ lạc quan');
  assert.ok(bullHeadline.matchedTokens.length >= 3);

  const bearHeadline = scoreHeadlineText(
    'Major crypto exchange hack triggers flash crash, bankruptcy fears and massive liquidations'
  );
  assert.ok(bearHeadline.score <= -0.6 && bearHeadline.score >= -1);
  assert.equal(bearHeadline.label, 'Cực kỳ bi quan');

  const neutralHeadline = scoreHeadlineText('Ethereum core developers schedule weekly protocol meeting');
  assert.equal(neutralHeadline.score, 0);
  assert.equal(neutralHeadline.label, 'Trung tính');

  // Negation flips polarity (e.g. "avoids market crash" should not be deeply negative)
  const rawCrash = scoreHeadlineText('Bitcoin suffers market crash');
  const avoidedCrash = scoreHeadlineText('Bitcoin avoids market crash');
  assert.ok(rawCrash.score < -0.4);
  assert.ok(avoidedCrash.score > rawCrash.score);

  // Vietnamese headline scoring
  const viBull = scoreHeadlineText('Bitcoin tăng mạnh và lập đỉnh mới nhờ dòng vốn vào kỷ lục');
  assert.ok(viBull.score >= 0.5 && viBull.score <= 1);
});

test('42. NewsSentiment aggregates RSS feed distribution, weighted index, categories, and empty state cleanly', () => {
  const emptySummary = analyzeNewsHeadlinesSentiment([]);
  assert.equal(emptySummary.totalCount, 0);
  assert.equal(emptySummary.weightedScore, 0);
  assert.equal(emptySummary.overallLabel, 'Trung tính');
  assert.equal(emptySummary.distribution.length, 5);

  const sampleNews: NewsItem[] = [
    {
      id: 'N1',
      title: 'Bitcoin surges +12% to record high on massive spot ETF inflow',
      source: 'CoinTelegraph',
      url: 'https://example.com/1',
      publishedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
      ageMinutes: 20,
      impact: 'TÍCH CỰC',
      horizon: 'NGẮN HẠN',
      relevance: 'CAO',
      category: 'Thị trường',
    },
    {
      id: 'N2',
      title: 'Ethereum upgrade boosts institutional adoption and growth',
      source: 'CoinDesk',
      url: 'https://example.com/2',
      publishedAt: new Date(Date.now() - 55 * 60_000).toISOString(),
      ageMinutes: 55,
      impact: 'TÍCH CỰC',
      horizon: 'DÀI HẠN',
      relevance: 'CAO',
      category: 'Thị trường',
    },
    {
      id: 'N3',
      title: 'Minor DeFi bridge suffers exploit warning amid volatile session',
      source: 'Decrypt',
      url: 'https://example.com/3',
      publishedAt: new Date(Date.now() - 300 * 60_000).toISOString(),
      ageMinutes: 300,
      impact: 'TIÊU CỰC',
      horizon: 'NGẮN HẠN',
      relevance: 'TRUNG BÌNH',
      category: 'Bảo mật',
    },
    {
      id: 'N4',
      title: 'Central bank publishes quarterly digital currency research paper',
      source: 'CoinDesk',
      url: 'https://example.com/4',
      publishedAt: new Date(Date.now() - 180 * 60_000).toISOString(),
      ageMinutes: 180,
      impact: 'CHƯA RÕ',
      horizon: 'DÀI HẠN',
      relevance: 'TRUNG BÌNH',
      category: 'Vĩ mô',
    },
  ];

  const summary = analyzeNewsHeadlinesSentiment(sampleNews);
  assert.equal(summary.totalCount, 4);
  assert.ok(summary.weightedScore >= -1 && summary.weightedScore <= 1);
  assert.ok(summary.weightedScore > summary.meanScore || summary.weightedScore > 0.15);
  assert.equal(summary.bullishCount, 2);
  assert.equal(summary.bearishCount, 1);
  assert.equal(summary.neutralCount, 1);
  assert.equal(summary.bullBearRatio, 2);
  assert.equal(summary.strongestPositive?.id, 'N1');
  assert.equal(summary.strongestNegative?.id, 'N3');

  const distSum = summary.distribution.reduce((acc, b) => acc + b.count, 0);
  assert.equal(distSum, 4);
  assert.ok(summary.categoryBreakdown.some((c) => c.category === 'Bảo mật' && c.avgScore < 0));
  assert.equal(summary.chartSeries.length, 4);
  // Chronological oldest -> newest in chartSeries
  assert.ok(summary.chartSeries[0].ageMinutes >= summary.chartSeries[summary.chartSeries.length - 1].ageMinutes);
});

test('43. NewsDigest selects top 5 important news of the day and builds deterministic bullet digest', () => {
  const empty = buildDeterministicNewsDigest([]);
  assert.equal(empty.bullets.length, 0);
  assert.equal(empty.totalScannedCount, 0);

  const feed: NewsItem[] = [
    {
      id: 'D1',
      title: 'Bitcoin surges to record high after spot ETF approval and institutional inflow',
      source: 'CoinDesk',
      url: 'https://example.com/d1',
      publishedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      ageMinutes: 15,
      impact: 'TÍCH CỰC',
      horizon: 'DÀI HẠN',
      relevance: 'CAO',
      category: 'Thị trường',
    },
    {
      id: 'D2',
      title: 'SEC files lawsuit against offshore exchange amid regulatory crackdown',
      source: 'CoinTelegraph',
      url: 'https://example.com/d2',
      publishedAt: new Date(Date.now() - 35 * 60_000).toISOString(),
      ageMinutes: 35,
      impact: 'TIÊU CỰC',
      horizon: 'DÀI HẠN',
      relevance: 'CAO',
      category: 'Pháp lý',
    },
    {
      id: 'D3',
      title: 'Federal Reserve signals upcoming rate cut as inflation cools',
      source: 'Decrypt',
      url: 'https://example.com/d3',
      publishedAt: new Date(Date.now() - 50 * 60_000).toISOString(),
      ageMinutes: 50,
      impact: 'TÍCH CỰC',
      horizon: 'DÀI HẠN',
      relevance: 'CAO',
      category: 'Vĩ mô',
    },
    {
      id: 'D4',
      title: 'Major DeFi protocol suffers $40M security breach and liquidity exploit',
      source: 'CoinTelegraph',
      url: 'https://example.com/d4',
      publishedAt: new Date(Date.now() - 90 * 60_000).toISOString(),
      ageMinutes: 90,
      impact: 'TIÊU CỰC',
      horizon: 'NGẮN HẠN',
      relevance: 'CAO',
      category: 'Bảo mật',
    },
    {
      id: 'D5',
      title: 'Ethereum core upgrade boosts network throughput and institutional adoption',
      source: 'CoinDesk',
      url: 'https://example.com/d5',
      publishedAt: new Date(Date.now() - 110 * 60_000).toISOString(),
      ageMinutes: 110,
      impact: 'TÍCH CỰC',
      horizon: 'NGẮN HẠN',
      relevance: 'CAO',
      category: 'Thị trường',
    },
    {
      id: 'D6_OLD',
      title: 'Minor regional wallet updates UI layout',
      source: 'Decrypt',
      url: 'https://example.com/d6',
      publishedAt: new Date(Date.now() - 2000 * 60_000).toISOString(),
      ageMinutes: 2000,
      impact: 'CHƯA RÕ',
      horizon: 'NGẮN HẠN',
      relevance: 'THẤP',
      category: 'Thị trường',
    },
  ];

  const top5 = selectTopImportantNews(feed, 5);
  assert.equal(top5.length, 5);
  assert.ok(!top5.some((t) => t.item.id === 'D6_OLD'));

  const digest = buildDeterministicNewsDigest(feed);
  assert.equal(digest.bullets.length, 5);
  assert.deepEqual(
    digest.bullets.map((b) => b.rank),
    [1, 2, 3, 4, 5]
  );
  assert.equal(digest.totalScannedCount, 6);
  assert.ok(digest.overallSentimentScore >= -1 && digest.overallSentimentScore <= 1);
});

test('44. NewsDigest mergeAiNewsDigest grounds AI bullets to real newsIds, pads missing items, and formats clipboard text', () => {
  const feed: NewsItem[] = Array.from({ length: 6 }, (_, idx) => ({
    id: `M${idx + 1}`,
    title:
      idx % 2 === 0
        ? `Bitcoin institutional inflow boosts rally #${idx + 1}`
        : `Exchange regulatory warning weighs on market #${idx + 1}`,
    source: 'CoinDesk',
    url: `https://example.com/m${idx + 1}`,
    publishedAt: new Date(Date.now() - (idx + 1) * 20 * 60_000).toISOString(),
    ageMinutes: (idx + 1) * 20,
    impact: idx % 2 === 0 ? 'TÍCH CỰC' : 'TIÊU CỰC',
    horizon: 'NGẮN HẠN',
    relevance: 'CAO',
    category: idx % 2 === 0 ? 'Thị trường' : 'Pháp lý',
  }));

  const baseline = buildDeterministicNewsDigest(feed);
  const merged = mergeAiNewsDigest(
    baseline,
    feed,
    {
      headlineSummaryVi: 'Dòng vốn ETF dẫn dắt xu hướng trong khi áp lực pháp lý vẫn hiện hữu.',
      dominantTheme: 'ETF & Pháp lý',
      bullets: [
        {
          newsId: 'M1',
          bulletTitleVi: 'Dòng vốn tổ chức đổ mạnh vào ETF Bitcoin trong phiên hôm nay',
          takeawayVi: 'Lực cầu spot củng cố cấu trúc tăng ngắn hạn trên vùng hỗ trợ quan trọng.',
          impactTag: 'TÍCH CỰC',
        },
        {
          newsId: 'HALLUCINATED_ID',
          bulletTitleVi: 'Should be ignored safely',
          takeawayVi: 'Ignored because ID does not exist',
          impactTag: 'TÍCH CỰC',
        },
      ],
    },
    'gemini-4-hydrogen'
  );

  assert.equal(merged.sourceMode, 'GEMINI_AI_DIGEST');
  assert.equal(merged.modelName, 'gemini-4-hydrogen');
  assert.equal(merged.bullets.length, 5);
  assert.equal(merged.bullets[0].newsId, 'M1');
  assert.equal(merged.bullets[0].url, 'https://example.com/m1');
  assert.ok(!merged.bullets.some((b) => b.newsId === 'HALLUCINATED_ID'));

  const clip = formatDigestAsClipboardText(merged);
  assert.ok(clip.includes('NEXUS AI NEWS DIGEST'));
  assert.ok(clip.includes('1. [TÍCH CỰC'));
});

test('45. PriceTargets resolves Support/Resistance/Target roles, SVG coordinate inversion, and distance % accurately', () => {
  assert.equal(resolvePriceTargetRole(58500, 60000, 'AUTO'), 'SUPPORT');
  assert.equal(resolvePriceTargetRole(62500, 60000, 'AUTO'), 'RESISTANCE');
  assert.equal(resolvePriceTargetRole(62500, 60000, 'TARGET'), 'TARGET');
  assert.equal(resolvePriceTargetRole(58000, 60000, 'RESISTANCE'), 'RESISTANCE');

  assert.equal(computePriceTargetDistancePct(63000, 60000), 5);
  assert.equal(computePriceTargetDistancePct(57000, 60000), -5);
  assert.equal(computePriceTargetDistancePct(100, 0), 0);

  // SVG coordinate inversion: top of plot -> maxPrice, bottom of plot -> minPrice, midpoint -> avg
  const padTop = 14;
  const plotH = 268;
  assert.equal(svgYToPrice(padTop, padTop, plotH, 50000, 70000, 60000), 70000);
  assert.equal(svgYToPrice(padTop + plotH, padTop, plotH, 50000, 70000, 60000), 50000);
  assert.equal(svgYToPrice(padTop + plotH / 2, padTop, plotH, 50000, 70000, 60000), 60000);
  // Clamping out-of-bounds Y
  assert.equal(svgYToPrice(-20, padTop, plotH, 50000, 70000, 60000), 70000);
  assert.equal(svgYToPrice(999, padTop, plotH, 50000, 70000, 60000), 50000);

  assert.equal(cyclePriceTargetRole('SUPPORT'), 'RESISTANCE');
  assert.equal(cyclePriceTargetRole('RESISTANCE'), 'TARGET');
  assert.equal(cyclePriceTargetRole('TARGET'), 'SUPPORT');
});

test('46. PriceTargets creates, drags, seeds technical S/R without duplicates, and merges into chart domain', () => {
  const s1 = createPriceTarget({
    symbol: 'btcusdt',
    price: 58200,
    currentPrice: 60000,
    mode: 'AUTO',
    nowMs: 1000,
  });
  assert.ok(s1);
  assert.equal(s1!.symbol, 'BTCUSDT');
  assert.equal(s1!.role, 'SUPPORT');
  assert.equal(s1!.label, 'Hỗ trợ S1');

  const invalid = createPriceTarget({
    symbol: 'BTCUSDT',
    price: -10,
    currentPrice: 60000,
  });
  assert.equal(invalid, null);

  // Dragging target above live price with autoReclassify updates price and flips role
  const dragged = updatePriceTargetPrice(s1!, 62400, 60000, true, 2000);
  assert.equal(dragged.price, 62400);
  assert.equal(dragged.role, 'RESISTANCE');
  assert.equal(dragged.updatedAt, 2000);

  // Seeding from technical S/R skips near-duplicate 62400 resistance (within 0.25%)
  const seeded = buildTargetsFromTechnicalLevels({
    symbol: 'BTCUSDT',
    currentPrice: 60000,
    supportLevels: [58800, 56500, 54000],
    resistanceLevels: [62410, 64800, 68000],
    existingTargets: [dragged],
    nowMs: 3000,
  });
  // Existing (62400) + 2 supports (58800, 56500) + 1 non-duplicate resistance (64800) = 4 sorted desc
  assert.equal(seeded.length, 4);
  assert.deepEqual(
    seeded.map((t) => t.price),
    [64800, 62400, 58800, 56500]
  );

  const mergedDomain = mergeTargetsIntoPriceDomain(59000, 61000, seeded);
  assert.equal(mergedDomain.min, 56500);
  assert.equal(mergedDomain.max, 64800);
});

test('47. Signal Engine Risk Gate reconciles HIGH RISK / WAIT thesis, caps quality tier, and normalizes 15 agent votes', () => {
  const candles = makeTrendingCandles(100, 1000, 18);
  // Amplify candle wicks/ranges so atrPct exceeds 6.5% -> triggers Risk Gate HIGH RISK override
  const volatileCandles: OHLCV[] = candles.map((c) => ({
    ...c,
    high: c.close * 1.07,
    low: c.close * 0.93,
  }));
  const tech = analyzeTechnicals(volatileCandles, '1h');
  const quant = analyzeQuantMetrics(volatileCandles, '1h');
  const liq = analyzeLiquidityAndSMC(volatileCandles);

  const sig = buildDeterministicSignal({
    ticker: {
      symbol: 'HIGHVOLUSDT',
      baseAsset: 'HIGHVOL',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: tech.currentPrice,
      priceChange24hPct: 5.2,
      high24h: tech.currentPrice * 1.08,
      low24h: tech.currentPrice * 0.92,
      volume24hQuote: 500_000_000,
      volume24hBase: 100_000,
    },
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: healthyQuality,
    fearGreedValue: 55,
    verifiedBacktestSample: 40,
    verifiedBacktestWinRate: 62.5,
    aiDirectionOverride: 'LONG',
    aiAgreeingAgents: 18, // out-of-range AI vote count must normalize cleanly to <= 15
    aiOpposingAgents: 6,
  });

  assert.equal(sig.direction, 'HIGH RISK');
  assert.ok(sig.qualityTier === 'S1' || sig.qualityTier === 'S2', `HIGH RISK must cap <= S2, got ${sig.qualityTier}`);
  assert.ok(sig.mainThesis.includes('CẢNH BÁO BIẾN ĐỘNG CAO'));
  assert.equal(sig.agreeingAgents + sig.opposingAgents, 15);

  const votesNoTrade = normalizeAgentVoteCounts({
    finalDirection: 'NO TRADE',
    riskGateVerdict: 'KHÔNG GIAO DỊCH',
    aiAgreeingAgents: 12,
    aiOpposingAgents: 3,
  });
  assert.equal(votesNoTrade.agreeingAgents + votesNoTrade.opposingAgents, 15);
  assert.ok(votesNoTrade.opposingAgents > votesNoTrade.agreeingAgents);
});

test('48. AgentReconciliation syncs Risk Gate, Contrarian, Execution, and Final Synthesis with post-AI signal', () => {
  const baseSignal: TradingSignal = {
    signalId: 'SIG-TEST-SYNC',
    strategyId: 'STR-1',
    strategyName: 'Multi-Timeframe Confluence',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: 1_700_000_000_000,
    referencePrice: 95000,
    direction: 'NO TRADE',
    timeframe: '1h',
    entryZone: { min: 94500, max: 95500 },
    stopLoss: 93000,
    takeProfit1: 96000,
    takeProfit2: 96800,
    takeProfit3: 98000,
    riskReward: 1.2,
    riskLevel: 'RẤT CAO',
    estimatedProbabilityPct: 50,
    confidenceScore: 38,
    confidenceBreakdown: {
      dataQuality: 15,
      multiTimeframe: 8,
      technicalStructure: 10,
      quantitativeEvidence: 10,
      liquidityEvidence: 6,
      derivativesConfirmation: 7,
      sentimentMacro: 7,
      contrarianPenalty: 0,
      riskGateAdjustment: -25,
    },
    qualityTier: 'S1',
    isModelCalibrated: false,
    calibrationNotice: 'CHƯA ĐƯỢC KIỂM ĐỊNH',
    sampleSize: 100,
    agreeingAgents: 4,
    opposingAgents: 11,
    mainThesis: '⛔ RISK GATE PHỦ QUYẾT (KHÔNG GIAO DỊCH): R:R < 1.50.',
    contrarianThesis: 'Đứng ngoài tránh kỳ vọng âm.',
    confirmationConditions: ['R:R >= 1.5'],
    invalidationConditions: ['Tiếp tục nén'],
    riskGateVerdict: 'KHÔNG GIAO DỊCH',
    riskGateNotes: 'Tỷ lệ R:R (1.2) thấp hơn ngưỡng tối thiểu 1.50.',
    status: 'Chờ xác nhận',
    dataFreshnessSec: 2,
    dataCompletenessPct: 100,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: 95000,
    lastCheckedAt: 1_700_000_000_000,
  };

  const staleReports: AgentReport[] = [
    {
      agentId: 'AGENT_11_RISK_GATE',
      agentCode: 'AG-11',
      agentName: 'Risk Gate',
      stance: 'WAIT',
      confidence: 70,
      thesis: 'Old WAIT thesis',
      evidence: [],
      counterEvidence: [],
      invalidationCondition: '',
      dataAvailable: true,
    },
    {
      agentId: 'AGENT_12_CONTRARIAN',
      agentCode: 'AG-12',
      agentName: 'Contrarian',
      stance: 'SHORT',
      confidence: 65,
      thesis: 'Old contrarian',
      evidence: [],
      counterEvidence: [],
      invalidationCondition: '',
      dataAvailable: true,
    },
    {
      agentId: 'AGENT_14_EXECUTION',
      agentCode: 'AG-14',
      agentName: 'Execution',
      stance: 'LONG',
      confidence: 75,
      thesis: 'Ready to execute LONG',
      evidence: [],
      counterEvidence: [],
      invalidationCondition: '',
      dataAvailable: true,
    },
    {
      agentId: 'AGENT_15_SYNTHESIS',
      agentCode: 'AG-15',
      agentName: 'Synthesis',
      stance: 'LONG',
      confidence: 78,
      thesis: 'Old LONG thesis',
      evidence: [],
      counterEvidence: [],
      invalidationCondition: '',
      dataAvailable: true,
    },
  ];

  const synced = reconcileAgentReportsWithSignal(staleReports, baseSignal);
  const byId = Object.fromEntries(synced.map((r) => [r.agentId, r]));
  assert.equal(byId.AGENT_11_RISK_GATE.stance, 'VETO');
  assert.equal(byId.AGENT_12_CONTRARIAN.stance, 'WAIT');
  assert.equal(byId.AGENT_14_EXECUTION.stance, 'WAIT');
  assert.equal(byId.AGENT_15_SYNTHESIS.stance, 'VETO');
  assert.equal(byId.AGENT_15_SYNTHESIS.confidence, 38);
  assert.ok(byId.AGENT_15_SYNTHESIS.thesis.includes('NO TRADE'));
});

test('49. SignalLifecycle blocks phantom TP wins before Entry Zone fill, expires stale setups, and suppresses no-op churn', () => {
  const mkSig = (overrides: Partial<TradingSignal> = {}): TradingSignal => ({
    signalId: 'SIG-LIFE-1',
    strategyId: 'STR-1',
    strategyName: 'Pullback Limit',
    asset: 'ETH',
    symbol: 'ETHUSDT',
    exchange: 'Binance',
    detectedAt: 1_700_000_000_000,
    referencePrice: 3100, // Above entry zone 2980-3020 -> not yet entered!
    direction: 'LONG',
    timeframe: '1h',
    entryZone: { min: 2980, max: 3020 },
    stopLoss: 2900,
    takeProfit1: 3180,
    takeProfit2: 3280,
    takeProfit3: 3400,
    riskReward: 2.8,
    riskLevel: 'TRUNG BÌNH',
    estimatedProbabilityPct: 60,
    confidenceScore: 72,
    confidenceBreakdown: {
      dataQuality: 15,
      multiTimeframe: 15,
      technicalStructure: 16,
      quantitativeEvidence: 10,
      liquidityEvidence: 10,
      derivativesConfirmation: 10,
      sentimentMacro: 8,
      contrarianPenalty: 0,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3',
    isModelCalibrated: false,
    calibrationNotice: 'CHƯA KIỂM ĐỊNH',
    sampleSize: 100,
    agreeingAgents: 10,
    opposingAgents: 5,
    mainThesis: 'Pullback buy',
    contrarianThesis: 'Break below 2900',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU',
    riskGateNotes: 'OK',
    status: 'Mới phát hiện',
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: 3100,
    lastCheckedAt: 1_700_000_000_000,
    ...overrides,
  });

  // 1) Price shoots past TP1 without EVER touching Entry Zone (2980-3020) -> Hết hiệu lực (not TP1 đạt!)
  const missed = evaluateSignalsWithPrices([mkSig()], { ETHUSDT: 3200 }, new Set(), 1_700_000_600_000);
  assert.equal(missed.signals[0].status, 'Hết hiệu lực');
  assert.equal(missed.newlyTriggeredAlerts.length, 0);

  // 2) Price dips into Entry Zone first -> Đang hoạt động, then hits TP1 -> TP1 đạt + Alert
  const filled = evaluateSignalsWithPrices([mkSig()], { ETHUSDT: 3000 }, new Set(), 1_700_000_600_000);
  assert.equal(filled.signals[0].status, 'Đang hoạt động');
  const hitTp = evaluateSignalsWithPrices(filled.signals, { ETHUSDT: 3200 }, new Set(), 1_700_001_200_000);
  assert.equal(hitTp.signals[0].status, 'TP1 đạt');
  assert.equal(hitTp.newlyTriggeredAlerts.length, 1);

  // 3) No-op tiny tick (<0.02% move) does not trigger redundant SSE changed churn
  const tinyTick = evaluateSignalsWithPrices(hitTp.signals, { ETHUSDT: 3200.1 }, new Set(), 1_700_001_202_000);
  assert.equal(tinyTick.changed, false);

  // 4) Unfilled signal older than 72h expires to Hết hiệu lực
  const stale = evaluateSignalsWithPrices(
    [mkSig()],
    { ETHUSDT: 3110 },
    new Set(),
    1_700_000_000_000 + UNFILLED_SIGNAL_EXPIRY_MS + 1000
  );
  assert.equal(stale.signals[0].status, 'Hết hiệu lực');
});

test('50. PaperOrderModification validator enforces TP1/TP2 ordering and blocks SL past liquidation price', () => {
  const sampleOrder: PaperOrder = {
    orderId: 'ORD-VAL-1',
    symbol: 'BTCUSDT',
    side: 'LONG',
    orderType: 'MARKET',
    status: 'OPEN',
    leverage: 10,
    initialQuantity: 0.1,
    remainingQuantity: 0.1,
    entryPrice: 60000,
    markPrice: 60500,
    stopLoss: 58500,
    originalStopLoss: 58500,
    takeProfit1: 62000,
    takeProfit2: 64000,
    autoBreakeven: true,
    breakevenMoved: false,
    tp1Filled: false,
    peakFavorablePrice: 60500,
    marginUsedUsd: 600,
    feesPaidUsd: 3,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 50,
    unrealizedRoePct: 8.33,
    liquidationPrice: 54500,
    mfePct: 0.83,
    maePct: 0,
    rMultiple: 0.33,
    createdAt: 1000,
    events: [],
  };

  // SL below liquidationPrice must fail
  const badLiq = validatePaperOrderModificationPure(sampleOrder, { stopLoss: 54000 });
  assert.equal(badLiq.valid, false);
  assert.ok(badLiq.error?.includes('thanh lý'));

  // TP1 > TP2 must fail
  const badTpOrder = validatePaperOrderModificationPure(sampleOrder, { takeProfit1: 65000, takeProfit2: 64000 });
  assert.equal(badTpOrder.valid, false);
  assert.ok(badTpOrder.error?.includes('Take Profit 1'));

  // Valid update succeeds cleanly
  const validEdit = validatePaperOrderModificationPure(sampleOrder, {
    stopLoss: 59000,
    takeProfit1: 62500,
    takeProfit2: 65000,
    trailingStopPct: 1.5,
  });
  assert.equal(validEdit.valid, true);
  assert.equal(validEdit.stopLoss, 59000);
  assert.equal(validEdit.takeProfit1, 62500);
  assert.equal(validEdit.takeProfit2, 65000);
});

test('51. MacroIntelligence computes Risk-On tailwinds, Risk-Off tightening, and clean zero-fabrication degradation', () => {
  const now = 1_700_000_000_000;
  const riskOn = computeMacroContextSummary({
    dxy: {
      symbol: 'DXY',
      nameVi: 'Chỉ số USD',
      category: 'FX_INDEX',
      price: 101.2,
      change1dPct: -0.65,
      change5dPct: -1.4,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    us10y: {
      symbol: 'US10Y',
      nameVi: 'Lợi suất 10Y',
      category: 'YIELD',
      price: 3.78,
      change1dPct: -2.1,
      change5dPct: -3.2,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    sp500: {
      symbol: 'SP500',
      nameVi: 'S&P 500',
      category: 'EQUITY',
      price: 5950,
      change1dPct: 1.1,
      change5dPct: 2.4,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    etfProxies: [
      {
        symbol: 'IBIT',
        nameVi: 'BlackRock BTC ETF',
        category: 'SPOT_ETF',
        price: 54.2,
        change1dPct: 2.3,
        change5dPct: 5.1,
        volume: 42_000_000,
        dollarVolumeUsd: 2_276_400_000,
        available: true,
        source: 'Yahoo Finance',
        updatedAt: now,
      },
    ],
    treasuryAvgBillRatePct: 4.01,
    stablecoinNet24hUsd: 85_000_000,
    now,
  });

  assert.equal(riskOn.dataAvailable, true);
  assert.ok(riskOn.macroScore >= 70);
  assert.equal(riskOn.macroRegime, 'HỖ TRỢ TĂNG TRƯỞNG (RISK-ON)');
  assert.equal(riskOn.etfFlowVerdictVi, 'RỔ ETF TĂNG GIÁ THỨ CẤP');
  assert.equal(riskOn.etfTotalShareVolume, 42_000_000);
  assert.equal(riskOn.etfCreationRedemptionFlow?.status, 'UNAVAILABLE');
  assert.equal(riskOn.etfCreationRedemptionFlow?.netFlowUsd, null);
  assert.equal(riskOn.etfNetInflowOutflow?.status, 'UNAVAILABLE');
  assert.equal(riskOn.etfNetInflowOutflow?.netInflowUsd, null);
  assert.equal(riskOn.agentStance, 'LONG');

  const riskOff = computeMacroContextSummary({
    dxy: {
      symbol: 'DXY',
      nameVi: 'Chỉ số USD',
      category: 'FX_INDEX',
      price: 107.4,
      change1dPct: 0.95,
      change5dPct: 2.1,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    us10y: {
      symbol: 'US10Y',
      nameVi: 'Lợi suất 10Y',
      category: 'YIELD',
      price: 4.82,
      change1dPct: 2.5,
      change5dPct: 4.2,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    sp500: {
      symbol: 'SP500',
      nameVi: 'S&P 500',
      category: 'EQUITY',
      price: 5500,
      change1dPct: -1.4,
      change5dPct: -2.8,
      volume: null,
      dollarVolumeUsd: null,
      available: true,
      source: 'Yahoo Finance',
      updatedAt: now,
    },
    etfProxies: [
      {
        symbol: 'IBIT',
        nameVi: 'BlackRock BTC ETF',
        category: 'SPOT_ETF',
        price: 48.1,
        change1dPct: -2.1,
        change5dPct: -4.8,
        volume: 38_000_000,
        dollarVolumeUsd: 1_827_800_000,
        available: true,
        source: 'Yahoo Finance',
        updatedAt: now,
      },
    ],
    now,
  });

  assert.ok(riskOff.macroScore <= 35);
  assert.equal(riskOff.macroRegime, 'THẮT CHẶT THANH KHOẢN (RISK-OFF)');
  assert.equal(riskOff.agentStance, 'SHORT');

  const degraded = computeMacroContextSummary({
    dxy: null,
    us10y: null,
    sp500: null,
    etfProxies: [],
    now,
  });
  assert.equal(degraded.dataAvailable, false);
  assert.equal(degraded.macroScore, 50);
  assert.equal(degraded.macroRegime, 'CHƯA ĐỦ DỮ LIỆU VĨ MÔ');
  assert.equal(degraded.agentStance, 'WAIT');
});

test('52. CvdLiquidation detects Spot Accumulation vs Stealth Distribution divergence and computes OI liquidation clusters', () => {
  const baseTime = 1_700_000_000_000;
  const mkPairSeries = (spotBuyRatio: number, perpBuyRatio: number, priceStep: number) => {
    const spot: OHLCV[] = [];
    const perp: OHLCV[] = [];
    let price = 60000;
    for (let i = 0; i < 30; i++) {
      const t = baseTime + i * 3_600_000;
      price = price * (1 + priceStep);
      const quoteVol = 50_000_000;
      spot.push({
        time: t,
        open: price * 0.998,
        high: price * 1.004,
        low: price * 0.995,
        close: price,
        volume: quoteVol / price,
        quoteVolume: quoteVol,
        takerBuyQuoteVolume: quoteVol * spotBuyRatio,
      });
      perp.push({
        time: t,
        open: price * 0.998,
        high: price * 1.004,
        low: price * 0.995,
        close: price,
        volume: (quoteVol * 1.3) / price,
        quoteVolume: quoteVol * 1.3,
        takerBuyQuoteVolume: quoteVol * 1.3 * perpBuyRatio,
      });
    }
    return { spot, perp, lastPrice: price };
  };

  const spotAccum = mkPairSeries(0.58, 0.49, 0.0012);
  const liqStub = analyzeLiquidityAndSMC(spotAccum.spot);
  const resAccum = computeCvdAndLiquidationMap({
    spotCandles: spotAccum.spot,
    perpCandles: spotAccum.perp,
    liquidity: liqStub,
    currentPrice: spotAccum.lastPrice,
    openInterestUsd: 2_400_000_000,
    longShortRatio: 0.85,
    fundingRate: -0.0001,
  });

  assert.equal(resAccum.cvd.available, true);
  assert.equal(resAccum.cvd.regime, 'TÍCH LŨY SPOT DẪN DẮT');
  assert.ok(resAccum.cvd.spotCvdUsd > 0);
  assert.ok(resAccum.cvd.cvdGapUsd > 0);
  assert.equal(resAccum.liquidation.clusters.length, 8);
  assert.ok(resAccum.liquidation.nearestShortCluster !== null);
  assert.ok(resAccum.liquidation.nearestLongCluster !== null);
  assert.ok(resAccum.liquidation.shortLiqTotalUsd > resAccum.liquidation.longLiqTotalUsd);
  assert.equal(resAccum.liquidation.dominantMagnetSide, 'SHORT_LIQ');

  const stealthDist = mkPairSeries(0.45, 0.56, 0.0008);
  const resDist = computeCvdAndLiquidationMap({
    spotCandles: stealthDist.spot,
    perpCandles: stealthDist.perp,
    liquidity: analyzeLiquidityAndSMC(stealthDist.spot),
    currentPrice: stealthDist.lastPrice,
    openInterestUsd: 1_800_000_000,
    longShortRatio: 1.9,
    fundingRate: 0.0005,
  });
  assert.equal(resDist.cvd.regime, 'KÉO PHÁI SINH (SHORT SQUEEZE)');
  assert.equal(resDist.liquidation.dominantMagnetSide, 'LONG_LIQ');
});

test('53. Synchronized Signal Risk Gate and NexusAlphaCommand integrate live Macro & CVD divergence without signal conflicts', () => {
  const candles: OHLCV[] = [];
  let p = 60000;
  for (let i = 0; i < 90; i++) {
    p = p * (1 + (i > 65 ? 0.004 : 0.001));
    candles.push({
      time: 1_700_000_000_000 + i * 3_600_000,
      open: p * 0.996,
      high: p * 1.005,
      low: p * 0.994,
      close: p,
      volume: 1000,
    });
  }
  const primaryTech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const liquidity = analyzeLiquidityAndSMC(candles);

  const signal = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: p,
      priceChange24hPct: 2.5,
      high24h: p * 1.01,
      low24h: p * 0.96,
      volume24hQuote: 500_000_000,
      volume24hBase: 8000,
      fundingRate: 0.0005,
      openInterestUsd: 2_000_000_000,
    },
    timeframe: '1h',
    primaryTech,
    quant,
    liquidity,
    dataQuality: {
      source: 'Binance',
      fetchedAt: Date.now(),
      latencyMs: 50,
      freshnessSec: 1,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      candleConfirmationStatus: 'CLOSED_CANDLE',
      warnings: [],
    },
    fearGreedValue: 62,
    aiDirectionOverride: 'LONG',
    macroContext: {
      dataAvailable: true,
      sourcesAvailableCount: 4,
      macroRegime: 'THẮT CHẶT THANH KHOẢN (RISK-OFF)',
      macroScore: 26,
      dxy: null,
      us10y: null,
      sp500: null,
      treasuryAvgBillRatePct: null,
      etfProxies: [],
      etfTotalDollarVolumeUsd: 0,
      etfWeightedChange1dPct: -1.5,
      etfFlowVerdictVi: 'RỔ ETF GIẢM GIÁ THỨ CẤP',
      liquidityHeadwindVi: 'Thắt chặt thanh khoản',
      agentStance: 'SHORT',
      agentConfidence: 76,
      agentThesisVi: 'DXY tăng mạnh',
      generatedAt: Date.now(),
      source: 'Yahoo Finance',
    },
    cvdLiquidation: {
      cvd: {
        available: true,
        spotSource: 'Binance Spot',
        perpSource: 'Binance Futures',
        spotCvdUsd: -35_000_000,
        perpCvdUsd: 42_000_000,
        cvdGapUsd: -77_000_000,
        spotSlopePct: -4.2,
        perpSlopePct: 3.1,
        priceChangeWindowPct: 1.4,
        regime: 'PHÂN PHỐI SPOT ÂM THẦM',
        convictionDelta: -10,
        verdictVi: 'Spot bán chủ động mạnh',
        series: [],
      },
      liquidation: {
        available: true,
        currentPrice: p,
        openInterestUsd: 2_000_000_000,
        longShortRatio: 1.7,
        fundingRate: 0.0005,
        clusters: [],
        nearestShortCluster: null,
        nearestLongCluster: null,
        dominantMagnetSide: 'LONG_LIQ',
        shortLiqTotalUsd: 500_000_000,
        longLiqTotalUsd: 900_000_000,
        imbalanceRatio: 0.56,
        magnetSummaryVi: 'Long liquidity pool heavy below price',
        source: 'Binance Futures',
      },
      generatedAt: Date.now(),
    },
  });

  // Risk Gate must downgrade LONG signal caught chasing stealth spot distribution + Risk-Off macro
  assert.equal(signal.riskGateVerdict, 'HẠ CẤP TÍN HIỆU');
  assert.ok(signal.qualityTier === 'S1' || signal.qualityTier === 'S2');
  assert.ok(signal.confidenceBreakdown.riskGateAdjustment < 0);

  // NexusAlphaCommand reflects macro in Sentiment/Macro pillar
  const cmd = computeNexusAlphaCommand({
    global: null,
    regime: null,
    dataQuality: null,
    advancingPct: 50,
    scannerRows: [],
    macro: {
      dataAvailable: true,
      sourcesAvailableCount: 4,
      macroRegime: 'THẮT CHẶT THANH KHOẢN (RISK-OFF)',
      macroScore: 28,
      dxy: null,
      us10y: null,
      sp500: null,
      treasuryAvgBillRatePct: null,
      etfProxies: [],
      etfTotalDollarVolumeUsd: 0,
      etfWeightedChange1dPct: -1.2,
      etfFlowVerdictVi: 'RỔ ETF GIẢM GIÁ THỨ CẤP',
      liquidityHeadwindVi: 'Headwind',
      agentStance: 'SHORT',
      agentConfidence: 74,
      agentThesisVi: 'Risk-off',
      generatedAt: Date.now(),
      source: 'Yahoo Finance',
    },
  });
  const sentPillar = cmd.pillars.find((x) => x.key === 'sentiment');
  assert.ok(sentPillar && sentPillar.signalVi.includes('Vĩ mô 28/100'));
});

test('54. SignalRadar ranks actionable setups above WAIT/NO TRADE, deduplicates publishing, and patches live SSE ticks', () => {
  const mkRadarSig = (overrides: Partial<TradingSignal>): TradingSignal => ({
    signalId: 'SIG-RADAR-1',
    strategyId: 'STR-1',
    strategyName: 'Multi-Timeframe Confluence',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: 1_750_000_000_000,
    referencePrice: 60000,
    direction: 'LONG',
    timeframe: '1h',
    entryZone: { min: 59800, max: 60200 },
    stopLoss: 59000,
    takeProfit1: 61200,
    takeProfit2: 62000,
    takeProfit3: 63200,
    riskReward: 2.4,
    riskLevel: 'TRUNG BÌNH',
    estimatedProbabilityPct: 62,
    confidenceScore: 76,
    confidenceBreakdown: {
      dataQuality: 15,
      multiTimeframe: 15,
      technicalStructure: 16,
      quantitativeEvidence: 12,
      liquidityEvidence: 10,
      derivativesConfirmation: 10,
      sentimentMacro: 8,
      contrarianPenalty: 0,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3',
    isModelCalibrated: false,
    calibrationNotice: 'CHƯA ĐƯỢC KIỂM ĐỊNH',
    sampleSize: 120,
    agreeingAgents: 11,
    opposingAgents: 4,
    mainThesis: 'Spot accumulation aligned',
    contrarianThesis: 'Watch overhead liquidity',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU',
    riskGateNotes: 'OK',
    status: 'Mới phát hiện',
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: 60000,
    lastCheckedAt: 1_750_000_000_000,
    candleConfirmationStatus: 'CLOSED_CANDLE',
    ...overrides,
  });

  const longInEntry = scoreAndRankRadarCandidate(mkRadarSig({}));
  const waitSetup = scoreAndRankRadarCandidate(
    mkRadarSig({
      signalId: 'SIG-RADAR-2',
      symbol: 'ETHUSDT',
      asset: 'ETH',
      direction: 'WAIT',
      qualityTier: 'S2',
      confidenceScore: 78,
      riskGateVerdict: 'CẦN XÁC NHẬN THÊM',
    })
  );
  const shortEligible = scoreAndRankRadarCandidate(
    mkRadarSig({
      signalId: 'SIG-RADAR-3',
      symbol: 'SOLUSDT',
      asset: 'SOL',
      direction: 'SHORT',
      referencePrice: 145,
      lastCheckedPrice: 145,
      entryZone: { min: 144, max: 146 },
      stopLoss: 149,
      takeProfit1: 140,
      takeProfit2: 137,
      takeProfit3: 133,
      confidenceScore: 72,
      qualityTier: 'S3',
    })
  );

  const summary = buildLiveRadarSummary('1h', [waitSetup, shortEligible, longInEntry], 420);
  assert.equal(summary.pairsScanned, 3);
  assert.equal(summary.actionableCount, 2);
  assert.equal(summary.waitCount, 1);
  assert.equal(summary.candidates[0].signal.symbol, 'BTCUSDT');
  assert.equal(summary.candidates[2].signal.symbol, 'ETHUSDT');

  // Deduplication prevents re-publishing BTCUSDT 1h LONG if already active in ledger
  const existing = [mkRadarSig({ signalId: 'SIG-OLD-BTC', status: 'Đang hoạt động' })];
  const toPublish = selectNewSignalsToPublish(summary.candidates, existing, {
    maxPublish: 3,
    now: 1_750_000_100_000,
  });
  assert.equal(toPublish.length, 1);
  assert.equal(toPublish[0].symbol, 'SOLUSDT');

  // Live SSE tick update moves candidate out of Entry Zone and updates distance %
  const ticked = recomputeLiveRadarCandidateTick(longInEntry, 61500);
  assert.equal(ticked.inEntryZone, false);
  assert.equal(ticked.distanceToEntryPct, 2.5);
  assert.equal(ticked.signal.lastCheckedPrice, 61500);
});

test('55. SignalLifecycle refreshes WAIT price/time cleanly without phantom TP and computeSignalTelemetrySummary counts live Entry/Profit', () => {
  const mkSig = (overrides: Partial<TradingSignal>): TradingSignal => ({
    signalId: 'SIG-TEL-1',
    strategyId: 'STR-1',
    strategyName: 'Trend',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: 1_750_000_000_000,
    referencePrice: 60000,
    direction: 'LONG',
    timeframe: '1h',
    entryZone: { min: 59800, max: 60200 },
    stopLoss: 59000,
    takeProfit1: 61000,
    takeProfit2: 62000,
    takeProfit3: 63000,
    riskReward: 2.2,
    riskLevel: 'TRUNG BÌNH',
    estimatedProbabilityPct: 58,
    confidenceScore: 74,
    confidenceBreakdown: {
      dataQuality: 15,
      multiTimeframe: 15,
      technicalStructure: 16,
      quantitativeEvidence: 10,
      liquidityEvidence: 10,
      derivativesConfirmation: 10,
      sentimentMacro: 8,
      contrarianPenalty: 0,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3',
    isModelCalibrated: false,
    calibrationNotice: 'CHƯA ĐƯỢC KIỂM ĐỊNH',
    sampleSize: 100,
    agreeingAgents: 10,
    opposingAgents: 5,
    mainThesis: 'Bullish',
    contrarianThesis: 'Risk',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU',
    riskGateNotes: 'OK',
    status: 'Đang hoạt động',
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: 60000,
    lastCheckedAt: 1_750_000_000_000,
    ...overrides,
  });

  const waitSig = mkSig({
    signalId: 'SIG-WAIT-FRESH',
    symbol: 'ETHUSDT',
    asset: 'ETH',
    direction: 'WAIT',
    referencePrice: 3000,
    lastCheckedPrice: 3000,
    entryZone: { min: 2980, max: 3020 },
    status: 'Chờ xác nhận',
  });
  const activeLong = mkSig({});

  const evalRes = evaluateSignalsWithPrices(
    [waitSig, activeLong],
    { ETHUSDT: 3090, BTCUSDT: 60120 },
    new Set(),
    1_750_000_120_000
  );
  assert.equal(evalRes.changed, true);
  assert.equal(evalRes.signals[0].status, 'Chờ xác nhận'); // WAIT never becomes TP1 đạt
  assert.equal(evalRes.signals[0].lastCheckedPrice, 3090);

  const telemetry = computeSignalTelemetrySummary(evalRes.signals, {
    BTCUSDT: 60120,
    ETHUSDT: 3090,
  });
  assert.equal(telemetry.inEntryZoneCount, 1);
  assert.equal(telemetry.inProfitCount, 1);
  assert.equal(telemetry.avgLivePnlPct, 0.2);
});

test('56. Anti-Junk Coin Forensic Screening, Scanner Partitioning & Signal Risk Gate Enforcement', () => {
  // 1. Leveraged/decay token detection + whitelist protection (JUP, SUPER)
  assert.equal(isLeveragedOrDecayToken('BTCUPUSDT'), true);
  assert.equal(isLeveragedOrDecayToken('ETH3SUSDT'), true);
  assert.equal(isLeveragedOrDecayToken('SOLBEARUSDT'), true);
  assert.equal(isLeveragedOrDecayToken('JUPUSDT'), false);
  assert.equal(isLeveragedOrDecayToken('SUPERUSDT'), false);

  const now = 1_750_000_000_000;
  const healthyCandles: OHLCV[] = Array.from({ length: 60 }, (_, idx) => {
    const base = 60000 + idx * 45;
    return {
      time: now - (60 - idx) * 3_600_000,
      open: base,
      high: base + 120,
      low: base - 90,
      close: base + 35,
      volume: 1500 + idx * 12,
    };
  });

  // 2. Clean bluechip BTCUSDT
  const btcQuality = evaluateCoinQuality({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance+Bybit+OKX',
      price: 62700,
      priceChange24hPct: 2.1,
      high24h: 63200,
      low24h: 61500,
      volume24hQuote: 2_800_000_000,
      volume24hBase: 44_657,
      spreadPct: 0.01,
      consensusSources: 3,
      crossExchangeSpreadBps: 4,
      fundingRate: 0.0001,
      openInterestUsd: 3_500_000_000,
    },
    marketCapUsd: 1_240_000_000_000,
    marketCapRank: 1,
    marketCapDirAvailable: true,
    candles: healthyCandles,
    orderBook: {
      bestBid: 62698,
      bestAsk: 62702,
      spreadPct: 0.006,
      bids: [{ price: 62698, qty: 20, totalQuote: 1_253_960 }],
      asks: [{ price: 62702, qty: 20, totalQuote: 1_254_040 }],
      bidImbalancePct: 50,
      source: 'Binance',
    },
    futuresFeedOnline: true,
  });
  assert.equal(btcQuality.verdict, 'ĐẠT CHUẨN');
  assert.equal(btcQuality.isJunk, false);
  assert.ok(btcQuality.score >= 90);
  assert.equal(isTickerEligibleForInstitutionalScan(btcQuality), true);

  // 3. Leveraged token forced COIN RÁC even with high volume
  const levQuality = evaluateCoinQuality({
    ticker: {
      symbol: 'BTCUPUSDT',
      baseAsset: 'BTCUP',
      quoteAsset: 'USDT',
      exchange: 'Binance+Bybit',
      price: 12.4,
      priceChange24hPct: 8.5,
      high24h: 13.0,
      low24h: 11.1,
      volume24hQuote: 45_000_000,
      volume24hBase: 3_629_032,
      spreadPct: 0.04,
      consensusSources: 2,
    },
    marketCapDirAvailable: true,
  });
  assert.equal(levQuality.verdict, 'COIN RÁC');
  assert.equal(levQuality.isJunk, true);
  assert.ok(levQuality.flags.includes('TOKEN ĐÒN BẨY'));
  assert.equal(isTickerEligibleForInstitutionalScan(levQuality), false);

  // 4. Micro-cap wash-trading / single-exchange / wide-spread / dead-candle junk token
  const deadCandles: OHLCV[] = Array.from({ length: 40 }, (_, idx) => ({
    time: now - (40 - idx) * 3_600_000,
    open: 0.015,
    high: idx % 3 === 0 ? 0.015 : 0.0154,
    low: 0.015,
    close: 0.015,
    volume: idx % 3 === 0 ? 0 : 120,
  }));
  const hygiene = analyzeCandleHygiene(deadCandles);
  assert.ok(hygiene.deadCandlePct >= 30);

  const junkQuality = evaluateCoinQuality({
    ticker: {
      symbol: 'SCAMXUSDT',
      baseAsset: 'SCAMX',
      quoteAsset: 'USDT',
      exchange: 'OKX',
      price: 0.015,
      priceChange24hPct: 42.5,
      high24h: 0.022,
      low24h: 0.011,
      volume24hQuote: 26_000_000,
      volume24hBase: 1_733_333_333,
      spreadPct: 0.58,
      consensusSources: 1,
      crossExchangeSpreadBps: 165,
    },
    marketCapUsd: 10_000_000, // Vol/MCap = 260% (>200%) + <$40M microcap
    marketCapDirAvailable: true,
    candles: deadCandles,
    orderBook: {
      bestBid: 0.0149,
      bestAsk: 0.0150,
      spreadPct: 0.67,
      bids: [{ price: 0.0149, qty: 200000, totalQuote: 2980 }],
      asks: [{ price: 0.0150, qty: 200000, totalQuote: 3000 }],
      bidImbalancePct: 49,
      source: 'OKX',
    },
    futuresFeedOnline: true,
  });
  assert.equal(junkQuality.verdict, 'COIN RÁC');
  assert.equal(junkQuality.isJunk, true);
  assert.ok(junkQuality.score < 32);
  assert.ok(junkQuality.flags.includes('ĐƠN SÀN (THIẾU ĐỒNG THUẬN)'));
  assert.ok(junkQuality.flags.includes('VỐN HÓA SIÊU NHỎ'));
  assert.ok(junkQuality.flags.includes('NGHI VẤN WASH TRADING'));
  assert.ok(junkQuality.flags.includes('SPREAD GIÃN RỘNG'));
  assert.ok(junkQuality.flags.includes('NẾN CHẾT / THIẾU GIAO DỊCH'));

  // 5. Partitioning & Filter Modes
  const mkRow = (symbol: string, coinQuality: typeof btcQuality): ScannerRow => ({
    ticker: {
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: 100,
      priceChange24hPct: 2,
      high24h: 103,
      low24h: 98,
      volume24hQuote: 50_000_000,
      volume24hBase: 500_000,
    },
    rsi14: 55,
    trend1h: 'TĂNG',
    volatilityPct: 3.2,
    momentumScore: 65,
    breakoutScore: 70,
    liquidityScore: 80,
    preliminaryBias: 'LONG',
    confidenceEstimate: 72,
    riskFlag: 'THẤP',
    coinQuality,
  });

  const cautionQuality = {
    ...btcQuality,
    score: 66,
    verdict: 'CẢNH BÁO RỦI RO' as const,
    isJunk: false,
    flags: ['THANH KHOẢN MỎNG' as const],
  };

  const rows = [
    mkRow('BTCUSDT', btcQuality),
    mkRow('MIDUSDT', cautionQuality),
    mkRow('SCAMXUSDT', junkQuality),
  ];

  const partitioned = partitionScannerRowsByQuality(rows);
  assert.equal(partitioned.cleanCount, 1);
  assert.equal(partitioned.cautionCount, 1);
  assert.equal(partitioned.junkCount, 1);
  assert.deepEqual(partitioned.quarantinedSymbols, ['SCAMXUSDT']);
  assert.equal(filterScannerRowsByQualityMode(rows, 'HIDE_JUNK').length, 2);
  assert.equal(filterScannerRowsByQualityMode(rows, 'CLEAN_ONLY').length, 1);
  assert.equal(filterScannerRowsByQualityMode(rows, 'JUNK_ONLY').length, 1);
  assert.equal(filterScannerRowsByQualityMode(rows, 'ALL').length, 3);

  // 6. Signal Risk Gate Enforcement on COIN RÁC
  const techBull = analyzeTechnicals(healthyCandles, '1h');
  const quantBull = analyzeQuantMetrics(healthyCandles, '1h');
  const liqBull = analyzeLiquidityAndSMC(healthyCandles);
  const dataQualityOk: DataQualityReport = {
    source: 'Binance+OKX',
    status: 'LIVE',
    latencyMs: 90,
    freshnessSec: 1,
    completenessPct: 100,
    isStale: false,
    hasMissingValues: false,
    hasOutliers: false,
    warnings: [],
    fetchedAt: now,
  };

  const blockedSig = buildDeterministicSignal({
    ticker: {
      symbol: 'SCAMXUSDT',
      baseAsset: 'SCAMX',
      quoteAsset: 'USDT',
      exchange: 'OKX',
      price: techBull.currentPrice,
      priceChange24hPct: 15,
      high24h: techBull.currentPrice * 1.15,
      low24h: techBull.currentPrice * 0.9,
      volume24hQuote: 26_000_000,
      volume24hBase: 400,
    },
    timeframe: '1h',
    primaryTech: { ...techBull, trendScore: 68 },
    higherTech: { ...techBull, trendScore: 52 },
    quant: quantBull,
    liquidity: liqBull,
    dataQuality: dataQualityOk,
    fearGreedValue: 55,
    coinQuality: junkQuality,
  });

  assert.equal(blockedSig.direction, 'NO TRADE');
  assert.equal(blockedSig.riskGateVerdict, 'KHÔNG GIAO DỊCH');
  assert.ok(blockedSig.qualityTier === 'S1' || blockedSig.qualityTier === 'S2');
  assert.ok(blockedSig.confidenceBreakdown.contrarianPenalty <= -18);
  assert.ok(blockedSig.confidenceBreakdown.riskGateAdjustment <= -30);

  const mildJunkCandidate = scoreAndRankRadarCandidate(
    { ...blockedSig, direction: 'LONG', riskGateVerdict: 'HẠ CẤP TÍN HIỆU', confidenceScore: 68, qualityTier: 'S2' }
  );
  assert.equal(selectNewSignalsToPublish([mildJunkCandidate], []).length, 0);
});

test('57. Candlestick Responsive Density, Swing Extremes, Smart Y-Axis Ticks & Axis Formatting', () => {
  assert.equal(resolveChartVisibleCount(360, 'STANDARD'), 44);
  assert.equal(resolveChartVisibleCount(840, 'STANDARD'), 72);
  assert.equal(resolveChartVisibleCount(360, 'COMPACT'), 32);
  assert.equal(resolveChartVisibleCount(840, 'EXPANDED'), 108);

  assert.equal(formatChartAxisPrice(60254.28), '$60,254');
  assert.equal(formatChartAxisPrice(1842.6), '$1,843');
  assert.equal(formatChartAxisPrice(142.34), '$142.3');
  assert.equal(formatChartAxisPrice(3.278), '$3.28');
  assert.equal(formatChartAxisPrice(0.10954), '$0.1095');

  const ticks = computeSmartAxisTicks(57580, 61790, 5);
  assert.ok(ticks.length >= 3 && ticks.length <= 6);
  for (const t of ticks) {
    assert.ok(t > 57580 && t < 61790);
  }

  const now = 1_750_000_000_000;
  const sampleCandles: OHLCV[] = [
    { time: now, open: 59000, high: 59400, low: 58800, close: 59200, volume: 120 },
    { time: now + 3_600_000, open: 59200, high: 61480, low: 59100, close: 61100, volume: 240 },
    { time: now + 7_200_000, open: 61100, high: 61200, low: 57900, close: 58400, volume: 310 },
    { time: now + 10_800_000, open: 58400, high: 60400, low: 58300, close: 60250, volume: 180 },
  ];
  const swing = computeVisibleSwingExtremes(sampleCandles);
  assert.ok(swing !== null);
  assert.equal(swing?.highIndex, 1);
  assert.equal(swing?.highPrice, 61480);
  assert.equal(swing?.lowIndex, 2);
  assert.equal(swing?.lowPrice, 57900);
  assert.equal(swing?.rangePct, 6.18);
});

test('58. Smart Chart Analytics (BB, RSI-14, Anchored OLS, FVG, Patterns, Ruler) & Bilingual Domain Dictionary', () => {
  const baseTime = 1_760_000_000_000;
  const barMs = 3_600_000;
  const candles: OHLCV[] = [];

  for (let i = 0; i < 24; i++) {
    // Jump sharply at i === 18 to create an unmitigated bullish Fair Value Gap above bar 16's high
    const base = i < 18 ? 100 + i * 1.5 : 132 + (i - 18) * 2.5;
    const open = Number((base - 0.3).toFixed(2));
    const close = Number((base + 0.6).toFixed(2));
    const high = Number((base + 1.0).toFixed(2));
    const low = i === 18 ? Number((base - 0.1).toFixed(2)) : Number((base - 0.7).toFixed(2));
    candles.push({
      time: baseTime + i * barMs,
      open,
      high,
      low,
      close,
      volume: 1000 + i * 50,
    });
  }

  // Bar 24 (bearish pullback) + Bar 25 (bullish engulfing)
  candles.push({
    time: baseTime + 24 * barMs,
    open: 149.0,
    high: 149.5,
    low: 146.0,
    close: 146.5,
    volume: 2200,
  });
  candles.push({
    time: baseTime + 25 * barMs,
    open: 146.2,
    high: 153.2,
    low: 146.0,
    close: 152.8,
    volume: 3100,
  });

  const closes = candles.map((c) => c.close);

  // 1. Bollinger Bands (20, 2)
  const bb = computeBollingerBands(closes, 20, 2);
  assert.equal(bb.length, candles.length);
  for (let i = 0; i < 19; i++) {
    assert.equal(bb[i].middle, null);
    assert.equal(bb[i].upper, null);
    assert.equal(bb[i].lower, null);
  }
  const lastBb = bb[bb.length - 1];
  assert.ok(lastBb.lower !== null && lastBb.middle !== null && lastBb.upper !== null);
  assert.ok(lastBb.lower < lastBb.middle && lastBb.middle < lastBb.upper);
  assert.ok((lastBb.bandwidthPct ?? 0) > 0);

  // 2. RSI(14) Wilder series
  const rsi = computeRSI14Series(closes, 14);
  assert.equal(rsi.length, candles.length);
  for (let i = 0; i < 14; i++) {
    assert.equal(rsi[i], null);
  }
  for (let i = 14; i < rsi.length; i++) {
    assert.ok(rsi[i] !== null && rsi[i]! >= 0 && rsi[i]! <= 100);
  }

  // 3. Anchored OLS Linear Regression Channel
  const reg = computeAnchoredLinearTrend(candles);
  assert.ok(reg !== null);
  assert.equal(reg.direction, 'UP');
  assert.ok(reg.endMid > reg.startMid);
  assert.ok(reg.lowerStart < reg.startMid && reg.startMid < reg.upperStart);
  assert.ok(reg.slopePctPerBar > 0);

  // 4. Unmitigated Bullish FVG detection
  const fvgs = detectUnmitigatedFVGs(candles, 4);
  assert.ok(fvgs.length >= 1);
  const bullFvg = fvgs.find((z) => z.side === 'BULLISH');
  assert.ok(bullFvg !== undefined);
  assert.equal(bullFvg.mitigated, false);
  assert.ok(bullFvg.high > bullFvg.low && bullFvg.sizePct >= 0.08);

  // 5. Recent Candlestick Pattern detection
  const pattern = detectRecentCandlestickPattern(candles);
  assert.ok(pattern !== null);
  assert.equal(pattern.code, 'BULL_ENGULF');
  assert.equal(pattern.bias, 'BULLISH');
  assert.equal(pattern.labelEn, 'Bullish Engulfing');

  // 6. 2-Point Ruler Measurement
  const ruler = computeRulerMeasurement(candles, 10, 25);
  assert.ok(ruler !== null);
  assert.equal(ruler.barsCount, 16);
  assert.equal(ruler.durationMs, 15 * barMs);
  assert.ok(ruler.priceDelta > 0 && ruler.pctChange > 0);
  assert.ok(ruler.totalVolume > 0);

  // 7. International Bilingual Domain Translation
  assert.equal(translateDomainLabel('ĐẠT CHUẨN', 'vi'), 'ĐẠT CHUẨN');
  assert.equal(translateDomainLabel('ĐẠT CHUẨN', 'en'), 'VERIFIED');
  assert.equal(translateDomainLabel('BIẾN ĐỘNG CAO', 'en'), 'HIGH VOLATILITY');
  assert.equal(translateDomainLabel('Chất lượng dữ liệu', 'en'), 'Data Quality');
  assert.equal(translateDomainLabel('TÍCH LŨY RÒNG', 'en'), 'NET ACCUMULATION');
  assert.equal(translateDomainLabel('1 Tháng', 'en'), '1 Month');
});

test('59. Backtest round-trip accounting reconciles sum(trades.pnlUsd) with netReturnUsd including entry fees & END_OF_DATA', () => {
  const candles: OHLCV[] = [];
  let p = 50000;
  for (let i = 0; i < 180; i++) {
    const wave = i < 120 ? Math.sin(i / 6) * 0.012 + 0.002 : 0.0015;
    const open = p;
    const close = open * (1 + wave);
    candles.push({
      time: 1_750_000_000_000 + i * 3_600_000,
      open,
      high: Math.max(open, close) * 1.007,
      low: Math.min(open, close) * 0.994,
      close,
      volume: 1500,
    });
    p = close;
  }

  const bt = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Multi-Timeframe Confluence',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.25, // steep fee to verify entry + exit fees deduct properly from every trade
    slippageBps: 5,
    fundingRatePer8hPct: 0.01,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.5,
    takeProfitRR: 1.8,
    allowShort: true,
  });

  assert.ok(bt.totalTrades >= 1);
  const sumTradesUsd = bt.trades.reduce((acc, tr) => acc + tr.pnlUsd, 0);
  // Sum of individual trade net PnLs (each including entryFee, exitFee, funding) matches netReturnUsd within cent rounding
  assert.ok(
    Math.abs(sumTradesUsd - bt.netReturnUsd) <= Math.max(0.25, bt.totalTrades * 0.03),
    `Expected sumTradesUsd (${sumTradesUsd.toFixed(2)}) ≈ netReturnUsd (${bt.netReturnUsd.toFixed(2)})`
  );
  assert.equal(Number((bt.finalCapital - bt.config.initialCapital).toFixed(2)), bt.netReturnUsd);
});

test('60. Paper Trading validates crossing Limit balance & SL/TP bounds, instant slippage MTM, and PARTIAL_TP1 equity reconciliation', () => {
  // 1. Crossing Limit SHORT where actualFillPrice ($62,000) pushes margin + maker fee beyond $1,000 balance must reject cleanly
  const overdrawShortLimit = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'SHORT',
      orderType: 'LIMIT',
      leverage: 10,
      quantity: 0.165, // at $60k limit -> $990 margin; at $62k live cross -> $1023 margin + fee > $1000
      limitPrice: 60000,
      liveMarketPrice: 62000,
      stopLoss: 64000,
      takeProfit2: 56000,
    },
    1000,
    1000
  );
  assert.equal(overdrawShortLimit.order, undefined);
  assert.ok(overdrawShortLimit.error?.includes('không đủ'));

  // 2. Crossing Limit LONG whose live price ($59,200) is already below SL ($59,500) must reject cleanly
  const invertedCrossLong = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'LIMIT',
      leverage: 5,
      quantity: 0.05,
      limitPrice: 60000,
      liveMarketPrice: 59200,
      stopLoss: 59500,
      takeProfit2: 63000,
    },
    10000,
    1000
  );
  assert.equal(invertedCrossLong.order, undefined);
  assert.ok(invertedCrossLong.error?.includes('Stop Loss'));

  // 3. Instant Market order accounts for live slippage MTM at fill time and reconciles PARTIAL_TP1 to the cent
  const created = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 5,
      quantity: 0.1,
      liveMarketPrice: 60000,
      stopLoss: 58500,
      takeProfit1: 61500,
      takeProfit2: 64000,
    },
    10000,
    1000
  );
  assert.ok(created.order);
  assert.ok(created.order.unrealizedPnlUsd < 0); // immediate slippage cost vs liveMarketPrice
  assert.ok(created.order.maePct <= 0);

  // Odd-cent margin partial TP1 verification + equity reconciliation invariant
  let account = {
    balanceUsd: Number((10000 - created.marginReservedUsd - created.feePaidUsd).toFixed(2)),
    initialBalanceUsd: 10000,
    orders: [
      {
        ...created.order,
        marginUsedUsd: 1200.01,
      },
    ],
  };
  account.balanceUsd = Number((10000 - 1200.01 - created.feePaidUsd).toFixed(2));

  const stepTp1 = evaluatePaperAccountWithPrices(account, { BTCUSDT: 61600 }, 2000);
  account = stepTp1.account;
  assert.equal(account.orders[0].status, 'PARTIAL_TP1');
  assert.equal(account.orders[0].marginUsedUsd, 600.01); // 1200.01 - 600.00 freed (IEEE-754 exact conservation)

  const summary = computePaperAccountSummary(account);
  const equityGain = Number((summary.totalEquityUsd - summary.availableBalanceUsd - summary.marginInUseUsd).toFixed(2));
  assert.equal(equityGain, summary.unrealizedPnlUsd);
  assert.ok(
    Math.abs((summary.realizedPnlUsd + summary.unrealizedPnlUsd) - (summary.totalEquityUsd - 10000)) <= 0.05
  );
});

test('61. calcRSI returns neutral 50 on completely flat price series', () => {
  const flatCloses = Array.from({ length: 30 }, () => 100);
  const rsi = calcRSI(flatCloses, 14);
  for (let i = 14; i < rsi.length; i++) {
    assert.equal(rsi[i], 50);
  }
});

test('62. buildDeterministicSignal clamps tight S/R entry zones cleanly and enforces anti-junk veto over AI override', () => {
  const now = 1_760_000_000_000;
  const candles: OHLCV[] = Array.from({ length: 60 }, (_, idx) => {
    const close = 100 + idx * 0.4;
    return {
      time: now - (60 - idx) * 3_600_000,
      open: close - 0.3,
      high: close + 0.8,
      low: close - 0.7,
      close,
      volume: 2000,
    };
  });

  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const price = tech.currentPrice;

  // Tight support just $0.05 below current price (smaller than 0.15 * ATR)
  const tightSrSig = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price,
      priceChange24hPct: 2.0,
      high24h: price * 1.03,
      low24h: price * 0.97,
      volume24hQuote: 500_000_000,
      volume24hBase: 4_000_000,
    },
    timeframe: '1h',
    primaryTech: {
      ...tech,
      trendScore: 65,
      supportLevels: [price - 0.02],
    },
    higherTech: { ...tech, trendScore: 55 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      fetchedAt: now,
      latencyMs: 80,
      freshnessSec: 1,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      candleConfirmationStatus: 'CLOSED_CANDLE',
      warnings: [],
    },
    fearGreedValue: 55,
  });

  assert.ok(tightSrSig.entryZone.min < tightSrSig.entryZone.max);
  assert.ok(price >= tightSrSig.entryZone.min && price <= tightSrSig.entryZone.max);

  // Junk coin Risk Gate veto overrides even explicit AI LONG override
  const junkQuality = evaluateCoinQuality({
    ticker: {
      symbol: 'SCAM3LUSDT',
      baseAsset: 'SCAM3L',
      quoteAsset: 'USDT',
      exchange: 'OKX',
      price: 1.5,
      priceChange24hPct: 22,
      high24h: 1.8,
      low24h: 1.1,
      volume24hQuote: 12_000_000,
      volume24hBase: 8_000_000,
      consensusSources: 1,
    },
    marketCapDirAvailable: true,
  });
  assert.equal(junkQuality.isJunk, true);

  const aiOverrideBlocked = buildDeterministicSignal({
    ticker: {
      symbol: 'SCAM3LUSDT',
      baseAsset: 'SCAM3L',
      quoteAsset: 'USDT',
      exchange: 'OKX',
      price,
      priceChange24hPct: 10,
      high24h: price * 1.1,
      low24h: price * 0.95,
      volume24hQuote: 12_000_000,
      volume24hBase: 100_000,
    },
    timeframe: '1h',
    primaryTech: { ...tech, trendScore: 70 },
    higherTech: { ...tech, trendScore: 60 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'OKX',
      fetchedAt: now,
      latencyMs: 90,
      freshnessSec: 1,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      warnings: [],
    },
    fearGreedValue: 55,
    coinQuality: junkQuality,
    aiDirectionOverride: 'LONG',
  });
  assert.equal(aiOverrideBlocked.direction, 'NO TRADE');
  assert.equal(aiOverrideBlocked.riskGateVerdict, 'KHÔNG GIAO DỊCH');
});

test('63. filterAndSummarizeHeatmapCoins returns zeroed stats when search/filter matches 0 coins', () => {
  const sample: RawMarketCapCoin[] = [
    {
      id: 'bitcoin',
      symbol: 'BTC',
      name: 'Bitcoin',
      marketCapRank: 1,
      marketCapUsd: 1_200_000_000_000,
      price: 60000,
      priceChange24hPct: 2.5,
      volume24hUsd: 25_000_000_000,
    },
  ];
  const coins = normalizeTop50HeatmapCoins(sample, []);
  const res = filterAndSummarizeHeatmapCoins(coins, 'ALL', 'NONEXISTENT_COIN_XYZ');
  assert.equal(res.filtered.length, 0);
  assert.equal(res.summary.totalCount, 0);
  assert.equal(res.summary.advancersCount, 0);
  assert.equal(res.summary.declinersCount, 0);
  assert.equal(res.summary.totalVolume24hUsd, 0);
  assert.equal(res.summary.topGainer, null);
  assert.equal(res.summary.topLoser, null);
});

test('64. computePortfolioVarAndHedge computes OLS BTC-Beta, Empirical VaR/CVaR, and neutralizes Net Beta under 100% 1-Click Hedge', () => {
  const baseTime = 1_760_000_000_000;
  const btcCandles: OHLCV[] = [];
  const ethCandles: OHLCV[] = [];
  let btcPrice = 60000;
  let ethPrice = 3000;

  for (let i = 0; i < 48; i++) {
    const rBtc = Math.sin(i * 0.65) * 0.014 + (i % 7 === 0 ? -0.022 : 0.002);
    const rEth = rBtc * 1.35 + (i % 5 === 0 ? 0.003 : -0.001);
    const nextBtc = btcPrice * Math.exp(rBtc);
    const nextEth = ethPrice * Math.exp(rEth);
    btcCandles.push({
      time: baseTime + i * 3_600_000,
      open: btcPrice,
      high: Math.max(btcPrice, nextBtc) * 1.003,
      low: Math.min(btcPrice, nextBtc) * 0.997,
      close: nextBtc,
      volume: 1000,
    });
    ethCandles.push({
      time: baseTime + i * 3_600_000,
      open: ethPrice,
      high: Math.max(ethPrice, nextEth) * 1.003,
      low: Math.min(ethPrice, nextEth) * 0.997,
      close: nextEth,
      volume: 2000,
    });
    btcPrice = nextBtc;
    ethPrice = nextEth;
  }

  const positions: PortfolioPosition[] = [
    {
      id: 'POS-ETH',
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryPrice: ethPrice * 0.98,
      quantity: 4, // ~ $12,000 notional
      leverage: 3,
      stopLoss: ethPrice * 0.92,
      takeProfit: ethPrice * 1.12,
      openedAt: baseTime,
    },
  ];
  const paperOrders: PaperOrder[] = [
    {
      orderId: 'PPR-BTC',
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      status: 'OPEN',
      leverage: 2,
      initialQuantity: 0.1, // ~ $6,000 notional
      remainingQuantity: 0.1,
      entryPrice: btcPrice,
      markPrice: btcPrice,
      stopLoss: btcPrice * 0.95,
      originalStopLoss: btcPrice * 0.95,
      takeProfit1: btcPrice * 1.04,
      takeProfit2: btcPrice * 1.08,
      autoBreakeven: true,
      breakevenMoved: false,
      tp1Filled: false,
      peakFavorablePrice: btcPrice,
      marginUsedUsd: (btcPrice * 0.1) / 2,
      feesPaidUsd: 3,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      unrealizedRoePct: 0,
      liquidationPrice: btcPrice * 0.55,
      mfePct: 0,
      maePct: 0,
      rMultiple: 0,
      createdAt: baseTime,
      filledAt: baseTime,
      events: [{ time: baseTime, label: 'FILLED', price: btcPrice }],
    },
  ];

  const report = computePortfolioVarAndHedge({
    positions,
    paperOrders,
    priceMap: { BTCUSDT: btcPrice, ETHUSDT: ethPrice },
    accountEquityUsd: 10000,
    candlesBySymbol: { BTCUSDT: btcCandles, ETHUSDT: ethCandles },
    overrideHedgeRatioPct: 100,
    now: baseTime + 48 * 3_600_000,
  });

  assert.equal(report.varMethod, 'HISTORICAL_EMPIRICAL');
  assert.equal(report.portfolioLegsCount, 1);
  assert.equal(report.paperLegsCount, 1);
  assert.ok(report.dailyVar95Usd > 0);
  assert.ok(report.dailyCvar95Usd >= report.dailyVar95Usd);
  assert.ok(report.dailyVar99Usd >= report.dailyVar95Usd);
  assert.ok(report.btcBetaNetExposureUsd > ethPrice * 4);
  assert.equal(report.recommendation.needed, true);
  assert.equal(report.recommendation.side, 'SHORT');
  assert.ok(Math.abs(report.recommendation.projectedNetBetaAfterUsd) <= 1);
  assert.ok(report.recommendation.projectedVar95AfterUsd < report.dailyVar95Usd);
  assert.ok(report.recommendation.projectedVarReductionPct > 20);
  assert.ok(report.recommendation.stopLoss > report.recommendation.entryPrice);
  assert.ok(report.recommendation.takeProfit1 < report.recommendation.entryPrice);
});

test('65. analyzeOrderBookWallPersistence distinguishes vanished SPOOFING_SUSPECT walls from REAL_ABSORPTION', () => {
  const makeBook = (bidWallQuote: number, askWallQuote = 40_000): OrderBookSnapshot => ({
    bids: [
      { price: 60000, qty: 1, totalQuote: 60_000 },
      { price: 59950, qty: 0.5, totalQuote: 29_975 },
      { price: 59800, qty: bidWallQuote / 59800, totalQuote: bidWallQuote },
      { price: 59700, qty: 0.4, totalQuote: 23_880 },
    ],
    asks: [
      { price: 60010, qty: 1, totalQuote: 60_010 },
      { price: 60150, qty: askWallQuote / 60150, totalQuote: askWallQuote },
      { price: 60250, qty: 0.4, totalQuote: 24_100 },
      { price: 60350, qty: 0.4, totalQuote: 24_140 },
    ],
    bestBid: 60000,
    bestAsk: 60010,
    spreadPct: 0.016,
    bidImbalancePct: 60,
    source: 'Binance Spot L2 (Top 50)',
  });

  const t0 = 1_760_000_000_000;
  // Case A: Giant Bid wall at 59800 disappears abruptly while candles never trade down to 59800
  const spoofSnaps: TimedOrderBookSnapshot[] = [
    { timestamp: t0, orderBook: makeBook(500_000) },
    { timestamp: t0 + 6000, orderBook: makeBook(490_000) },
    { timestamp: t0 + 12000, orderBook: makeBook(15_000) },
  ];
  const untouchedCandles: OHLCV[] = [
    { time: t0 - 3_600_000, open: 60050, high: 60200, low: 59980, close: 60040, volume: 100 },
    { time: t0, open: 60040, high: 60180, low: 59990, close: 60030, volume: 120 },
  ];
  const spoofReport = analyzeOrderBookWallPersistence(spoofSnaps, untouchedCandles);
  assert.equal(spoofReport.dominantVerdict, 'NGHI VẤN SPOOFING');
  assert.ok(spoofReport.spoofingEventsCount >= 1);
  assert.equal(
    spoofReport.trackedBidWalls.some((w) => w.classification === 'SPOOFING_SUSPECT'),
    true
  );

  // Case B: Giant Bid wall at 59800 holds firmly across 3 frames while candle tests 59810
  const absorbSnaps: TimedOrderBookSnapshot[] = [
    { timestamp: t0, orderBook: makeBook(450_000) },
    { timestamp: t0 + 6000, orderBook: makeBook(440_000) },
    { timestamp: t0 + 12000, orderBook: makeBook(420_000) },
  ];
  const touchedCandles: OHLCV[] = [
    { time: t0 - 3_600_000, open: 60020, high: 60100, low: 59820, close: 60005, volume: 220 },
    { time: t0, open: 60005, high: 60090, low: 59805, close: 60015, volume: 250 },
  ];
  const absorbReport = analyzeOrderBookWallPersistence(absorbSnaps, touchedCandles);
  assert.equal(absorbReport.dominantVerdict, 'HẤP THỤ THẬT');
  assert.ok(absorbReport.absorptionScore >= 60);
  assert.equal(
    absorbReport.trackedBidWalls.some((w) => w.classification === 'REAL_ABSORPTION'),
    true
  );
});

test('66. detectInstitutionalLiquiditySweep detects Stop-Hunt sweeps with OI clusters + wick recovery and returns NONE when unconfirmed', () => {
  const baseTime = 1_760_000_000_000;
  const candles: OHLCV[] = Array.from({ length: 14 }, (_, i) => ({
    time: baseTime + i * 3_600_000,
    open: 60100,
    high: 60350,
    low: 59950,
    close: 60120,
    volume: 150,
    quoteVolume: 150 * 60120,
    takerBuyQuoteVolume: 150 * 60120 * 0.5,
  }));

  // Inject bullish stop-hunt bar sweeping below sellSidePool (59900) and recovering sharply
  candles.push({
    time: baseTime + 14 * 3_600_000,
    open: 60020,
    high: 60250,
    low: 59620,
    close: 60180,
    volume: 420,
    quoteVolume: 420 * 60180,
    takerBuyQuoteVolume: 420 * 60180 * 0.58,
  });

  const longCluster = {
    id: 'LONG_25X',
    side: 'LONG_LIQ' as const,
    price: 59750,
    bandMin: 59600,
    bandMax: 59850,
    leverageTier: '25x' as const,
    estimatedUsd: 12_000_000,
    distancePct: -0.71,
    intensityScore: 84,
    labelVi: 'Thanh lý Long 25x quanh $59,750',
  };

  const sweep = detectInstitutionalLiquiditySweep({
    candles,
    liquidity: {
      buySidePools: [60600],
      sellSidePools: [59900],
      equalHighs: [],
      equalLows: [59910],
      fairValueGaps: [],
      nearestOrderBlock: { type: 'DEMAND', low: 59850, high: 60000 },
      liquiditySweep: 'SWEEP_LOW_BULLISH',
      trapRisk: 'THẤP',
    },
    liquidationMap: {
      available: true,
      currentPrice: 60180,
      openInterestUsd: 1_500_000_000,
      longShortRatio: 1.15,
      fundingRate: 0.0001,
      nearestShortCluster: null,
      nearestLongCluster: longCluster,
      imbalanceRatio: 0.4,
      dominantMagnetSide: 'LONG_LIQ',
      shortLiqTotalUsd: 5_000_000,
      longLiqTotalUsd: 12_000_000,
      magnetSummaryVi: 'Long liq below',
      source: 'Binance Futures OI',
      clusters: [longCluster],
    },
  });

  assert.equal(sweep.detected, true);
  assert.equal(sweep.direction, 'BULLISH_REVERSAL');
  assert.equal(sweep.cvdConfirmed, true);
  assert.ok(sweep.strengthScore >= 70);
  assert.equal(sweep.oiClusterMatched, 'LONG_LIQ 25x');

  // Insufficient candles -> NONE
  const emptySweep = detectInstitutionalLiquiditySweep({
    candles: candles.slice(0, 4),
    liquidity: {
      buySidePools: [],
      sellSidePools: [],
      equalHighs: [],
      equalLows: [],
      fairValueGaps: [],
      nearestOrderBlock: null,
      liquiditySweep: 'KHÔNG',
      trapRisk: 'THẤP',
    },
  });
  assert.equal(emptySweep.detected, false);
  assert.equal(emptySweep.direction, 'NONE');
});

test('67. buildDeterministicSignal boosts aligned Sweep + Real Absorption and downgrades opposing Sweeps & Spoofing risk', () => {
  const now = 1_760_000_000_000;
  const candles = makeTrendingCandles(60, 50000, 140);
  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const price = tech.currentPrice;

  const baseInput = {
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price,
      priceChange24hPct: 2.8,
      high24h: price * 1.03,
      low24h: price * 0.97,
      volume24hQuote: 900_000_000,
      volume24hBase: 16_000,
    },
    timeframe: '1h' as const,
    primaryTech: { ...tech, trendScore: 68 },
    higherTech: { ...tech, trendScore: 58 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      fetchedAt: now,
      latencyMs: 50,
      freshnessSec: 1,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE' as const,
      candleConfirmationStatus: 'CLOSED_CANDLE' as const,
      warnings: [],
    },
    fearGreedValue: 55,
  };

  const baselineSig = buildDeterministicSignal(baseInput);
  const spoofDowngraded = buildDeterministicSignal({
    ...baseInput,
    microstructure: {
      ...analyzeOrderBookMicrostructure(null, price),
      wallPersistence: {
        available: true,
        snapshotCount: 4,
        observationSpanSec: 18,
        absorptionScore: 22,
        spoofingRiskScore: 76,
        dominantVerdict: 'NGHI VẤN SPOOFING',
        spoofAlertVi: 'Tường Bid giả đã bị rút.',
        trackedBidWalls: [],
        trackedAskWalls: [],
        spoofingEventsCount: 1,
      },
    },
  });

  assert.equal(spoofDowngraded.riskGateVerdict, 'HẠ CẤP TÍN HIỆU');
  assert.ok(spoofDowngraded.confidenceScore < baselineSig.confidenceScore);

  const alignedSweepSig = buildDeterministicSignal({
    ...baseInput,
    sweepSignal: {
      detected: true,
      direction: 'BULLISH_REVERSAL',
      strengthScore: 82,
      sweptLevelPrice: price * 0.99,
      wickExtremePrice: price * 0.985,
      wickRecoveryPct: 68,
      candleTime: candles[candles.length - 1].time,
      barsAgo: 0,
      oiClusterMatched: 'LONG_LIQ 25x',
      cvdConfirmed: true,
      l2AbsorptionConfirmed: true,
      spoofingConflict: false,
      invalidationPrice: price * 0.985,
      verdictVi: 'Quét thanh khoản đáy mạnh.',
    },
  });
  assert.ok(
    alignedSweepSig.confidenceBreakdown.liquidityEvidence >=
      baselineSig.confidenceBreakdown.liquidityEvidence
  );
  assert.equal(alignedSweepSig.liquiditySweepEvent?.direction, 'BULLISH_REVERSAL');
});

test('Backtest Engine preserves zero look-ahead invariance and computes timeframe-aware funding, RoR, sensitivity & strategy matrix', () => {
  const baseCandles = makeTrendingCandles(180, 42000, 110);
  const splitIdx = 120;
  const splitTime = baseCandles[splitIdx].time;

  const mutatedFutureCandles = baseCandles.map((c, idx) =>
    idx >= splitIdx
      ? {
          ...c,
          open: c.open * 0.55,
          high: c.high * 0.58,
          low: c.low * 0.5,
          close: c.close * 0.52,
        }
      : c
  );

  const cfgBase = {
    symbol: 'BTCUSDT',
    strategy: 'Trend Following' as const,
    timeframe: '1h' as const,
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    fundingRatePer8hPct: 0.01,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.8,
    takeProfitRR: 2.2,
    allowShort: true,
  };

  const resOriginal = runBacktest(baseCandles, cfgBase);
  const resMutatedFuture = runBacktest(mutatedFutureCandles, cfgBase);

  const origBeforeSplit = resOriginal.trades.filter((t) => t.exitTime < splitTime);
  const mutBeforeSplit = resMutatedFuture.trades.filter((t) => t.exitTime < splitTime);
  assert.deepEqual(origBeforeSplit, mutBeforeSplit);

  assert.equal(typeof resOriginal.riskOfRuinPct, 'number');
  assert.equal(typeof resOriginal.avgHoldingHours, 'number');
  assert.ok(Array.isArray(resOriginal.parameterSensitivity) && resOriginal.parameterSensitivity.length >= 1);
  assert.ok(Array.isArray(resOriginal.strategyComparison) && resOriginal.strategyComparison.length === 5);

  const res15m = runBacktest(baseCandles, { ...cfgBase, timeframe: '15m' });
  const res4h = runBacktest(baseCandles, { ...cfgBase, timeframe: '4h' });
  assert.ok((res4h.avgHoldingHours ?? 0) >= (res15m.avgHoldingHours ?? 0));
});

test('Paper Trading rejects any leverage > 1 when isolated liquidation triggers before Stop Loss', () => {
  // 10x LONG -> liq is 9% below entry (~54600), whereas SL is 12% below entry (52800)
  const rejected = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 10,
      quantity: 0.05,
      liveMarketPrice: 60000,
      stopLoss: 52800,
      takeProfit2: 68000,
      autoBreakeven: true,
    },
    10000,
    1000
  );
  assert.equal(rejected.order, undefined);
  assert.ok(rejected.error && rejected.error.includes('thanh lý'));

  // Same 10x LONG with safe 3% SL (58200 > liq ~54600) is accepted cleanly
  const accepted = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 10,
      quantity: 0.05,
      liveMarketPrice: 60000,
      stopLoss: 58200,
      takeProfit2: 66000,
      autoBreakeven: true,
    },
    10000,
    1000
  );
  assert.ok(accepted.order);
  assert.equal(accepted.order?.status, 'OPEN');
});

test('Technical analysis outputs finite Ichimoku Cloud and Fibonacci retracement levels', () => {
  const candles = makeTrendingCandles(100, 50000, 95);
  const tech = analyzeTechnicals(candles, '4h');
  assert.ok(tech.ichimoku);
  assert.ok(Number.isFinite(tech.ichimoku!.tenkan));
  assert.ok(Number.isFinite(tech.ichimoku!.kijun));
  assert.ok(Number.isFinite(tech.ichimoku!.senkouA));
  assert.ok(Number.isFinite(tech.ichimoku!.senkouB));
  assert.equal(tech.ichimoku!.cloudBias, 'BULLISH');

  assert.ok(tech.fibonacci);
  assert.ok(tech.fibonacci!.swingHigh > tech.fibonacci!.swingLow);
  assert.ok(tech.fibonacci!.fib382 > tech.fibonacci!.fib500);
  assert.ok(tech.fibonacci!.fib500 > tech.fibonacci!.fib618);
  assert.ok(tech.fibonacci!.fib618 > tech.fibonacci!.fib786);
});

test('Data Integrity Engine validates timeframe freshness, strips invalid/future bars without fabrication, splits closed candles, and checks market separation', () => {
  assert.equal(getFreshnessPolicy('1m').staleSec, 45);
  assert.equal(getFreshnessPolicy('1d').staleSec, 600);
  assert.equal(classifyDataStatus({ freshnessSec: 60, completenessPct: 100, timeframe: '1m' }).statusLevel, 'STALE');
  assert.equal(classifyDataStatus({ freshnessSec: 60, completenessPct: 100, timeframe: '1d' }).statusLevel, 'LIVE');

  const now = 1_700_000_000_000;
  const hour = 3_600_000;
  const rawCandles = Array.from({ length: 30 }, (_, i) => ({
    time: now - (30 - i) * hour,
    open: 50000 + i * 10,
    high: 50050 + i * 10,
    low: 49950 + i * 10,
    close: 50020 + i * 10,
    volume: 100 + i,
  }));
  // Inject corrupt bar, duplicate timestamp, gap, and future timestamp
  const dirty = [
    ...rawCandles.slice(0, 10),
    rawCandles[9], // duplicate
    { time: rawCandles[10].time, open: Number.NaN, high: 50100, low: 50000, close: 50050, volume: 10 }, // invalid
    // omit index 11 to create a 2h gap
    ...rawCandles.slice(12),
    { time: now + 300_000, open: 50300, high: 50400, low: 50250, close: 50350, volume: 120 }, // future
  ];

  const report = validateOHLCVSeries(dirty, '1h', { nowMs: now, expectedBars: 30 });
  assert.equal(report.invalidBarsRemoved, 1);
  assert.equal(report.duplicateTimestampsRemoved, 1);
  assert.equal(report.futureTimestampsRemoved, 1);
  assert.equal(report.gapCount, 1);
  assert.equal(report.missingGapBars, 2);
  // Ensure no synthetic candles were fabricated to fill the gap
  assert.equal(report.validCount, 28);

  // Split live forming candle from confirmed closed candles
  const formTime = now - 10 * 60_000; // active 1h bar ends in 50m
  const seriesWithLive = [
    ...Array.from({ length: 26 }, (_, i) => ({
      time: formTime - (26 - i) * hour,
      open: 50000,
      high: 50100,
      low: 49900,
      close: 50050,
      volume: 100,
    })),
    { time: formTime, open: 50050, high: 50200, low: 50000, close: 50150, volume: 50 },
  ];
  const split = splitClosedAndLiveCandle(seriesWithLive, '1h', now);
  assert.equal(split.isLastCandleClosed, false);
  assert.equal(split.candleConfirmationStatus, 'CLOSED_CANDLE');
  assert.equal(split.analysisCandles.length, 26);
  assert.equal(split.liveCandle?.time, formTime);

  const mixed = assertMarketSeparation([{ marketType: 'SPOT' }, { marketType: 'FUTURES_PERP' }]);
  assert.equal(mixed.pure, false);
  const pureSpot = assertMarketSeparation([{ marketType: 'SPOT' }, { marketType: 'SPOT' }]);
  assert.equal(pureSpot.pure, true);
});

test('Quant Engine enforces true EMA200 readiness, UTC session VWAP, shifted Ichimoku, and non-overlapping Wilson CI continuation', () => {
  const shortCandles = makeTrendingCandles(120, 40000, 80);
  const shortTech = analyzeTechnicals(shortCandles, '1h');
  assert.equal(shortTech.ema200Ready, false);
  assert.equal(shortTech.ema200, 0);
  assert.equal(shortTech.ichimoku?.cloudReady, true);

  const longCandles = makeTrendingCandles(240, 40000, 50);
  const longTech = analyzeTechnicals(longCandles, '1h');
  assert.equal(longTech.ema200Ready, true);
  assert.ok(longTech.ema200 > 40000);
  assert.ok(longTech.sessionVwap && longTech.sessionVwap > 0);
  assert.ok(longTech.volumeProfile && longTech.volumeProfile.poc > 0);

  const dayStart = Math.floor(Date.UTC(2026, 5, 1, 0, 0, 0));
  const sessionCandles = [
    // Previous UTC day outlier high price & huge volume should NOT contaminate today's UTC session VWAP
    { time: dayStart - 3_600_000, open: 10000, high: 10100, low: 9900, close: 10000, volume: 100000 },
    { time: dayStart, open: 50000, high: 50100, low: 49900, close: 50000, volume: 10 },
    { time: dayStart + 3_600_000, open: 50000, high: 50200, low: 49950, close: 50100, volume: 10 },
  ];
  const sVwap = calcSessionVWAP(sessionCandles, '1h');
  assert.ok(sVwap > 49000 && sVwap < 51000);

  const quant = analyzeQuantMetrics(longCandles, '1h');
  assert.equal(quant.continuationStatus, 'READY');
  assert.ok(quant.bullContinuationCi95 && quant.bullContinuationCi95[0] <= quant.bullContinuationCi95[1]);
  assert.ok((quant.roundTripCostR ?? 0) > 0);
});

test('Market Regime Engine detects Uncertain Regime and throttles sizing on BTC-vs-breadth divergence', () => {
  const candles = makeTrendingCandles(120, 60000, 120);
  const tech = { ...analyzeTechnicals(candles, '1h'), trendScore: 45 };
  const quant = analyzeQuantMetrics(candles, '1h');
  const regime = detectMarketRegime({
    btcTech: tech,
    btcQuant: quant,
    global: {
      totalMarketCapUsd: 2e12,
      totalVolume24hUsd: 8e10,
      btcDominance: 54,
      ethDominance: 16,
      total3MarketCapUsd: 6e11,
      marketCapChange24hPct: -1.5,
      fearGreedValue: 50,
      fearGreedLabel: 'Neutral',
      altcoinSeasonScore: 40,
      onChainConnected: true,
      onChainNote: 'ok',
      dataQuality: {
        source: 'Test',
        fetchedAt: Date.now(),
        latencyMs: 20,
        freshnessSec: 1,
        isStale: false,
        hasMissingValues: false,
        hasOutliers: false,
        completenessPct: 100,
        status: 'LIVE',
        warnings: [],
      },
    },
    advancingPct: 20, // sharp divergence against positive BTC trendScore
  });
  assert.equal(regime.primaryRegime, 'Bất định / Xung đột (Uncertain Regime)');
  assert.ok(regime.positionSizeMultiplier <= 0.45);
});

test('Signals Engine preserves Risk Gate supremacy over opposite AI direction, computes Net vs Gross R:R, and withholds calibrated prob under 30 samples', () => {
  const candles = makeTrendingCandles(240, 50000, 90);
  const tech = { ...analyzeTechnicals(candles, '1h'), trendScore: 68 };
  const quant = analyzeQuantMetrics(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const price = tech.currentPrice;

  const sig = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price,
      priceChange24hPct: 2.5,
      high24h: price * 1.03,
      low24h: price * 0.97,
      volume24hQuote: 900_000_000,
      volume24hBase: 18_000,
    },
    timeframe: '1h',
    primaryTech: tech,
    higherTech: { ...tech, trendScore: 55 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      fetchedAt: Date.now(),
      latencyMs: 35,
      freshnessSec: 2,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      candleConfirmationStatus: 'CLOSED_CANDLE',
      warnings: [],
    },
    fearGreedValue: 55,
    verifiedBacktestSample: 12,
    aiDirectionOverride: 'SHORT', // Opposite to strong bullish deterministic setup
  });

  // Opposite AI override cannot force a SHORT trade against bullish deterministic alignment
  assert.equal(sig.direction, 'WAIT');
  assert.equal(sig.calibratedWinProbabilityPct, null);
  assert.equal(sig.candleConfirmationStatus, 'CLOSED_CANDLE');

  const cleanSig = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price,
      priceChange24hPct: 2.5,
      high24h: price * 1.03,
      low24h: price * 0.97,
      volume24hQuote: 900_000_000,
      volume24hBase: 18_000,
    },
    timeframe: '1h',
    primaryTech: tech,
    higherTech: { ...tech, trendScore: 55 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      fetchedAt: Date.now(),
      latencyMs: 35,
      freshnessSec: 2,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      candleConfirmationStatus: 'CLOSED_CANDLE',
      warnings: [],
    },
    fearGreedValue: 55,
    verifiedBacktestSample: 12,
  });
  assert.ok((cleanSig.estimatedCostPct ?? 0) > 0);
  assert.ok((cleanSig.grossRiskReward ?? 0) >= (cleanSig.netRiskReward ?? 0));
});

test('Backtest Engine applies signed funding credit/debit, spread/leverage liquidation, and tracks same-bar collisions', () => {
  const candles = makeTrendingCandles(160, 50000, 120);
  const posFunding = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Trend Following',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    spreadBps: 2,
    leverage: 1,
    fundingRatePer8hPct: 0.05,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.8,
    takeProfitRR: 2.2,
    allowShort: false,
  });
  const negFunding = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Trend Following',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    spreadBps: 2,
    leverage: 1,
    fundingRatePer8hPct: -0.05,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.8,
    takeProfitRR: 2.2,
    allowShort: false,
  });

  if (posFunding.longTrades > 0) {
    assert.ok((posFunding.fundingPaidUsd ?? 0) > 0);
    assert.ok((negFunding.fundingPaidUsd ?? 0) < 0);
    assert.ok(negFunding.finalCapital > posFunding.finalCapital);
  }
  assert.equal(typeof posFunding.calmarRatio, 'number');
  assert.equal(typeof posFunding.sameBarCollisionCount, 'number');
  assert.equal(typeof posFunding.liquidationsCount, 'number');
});

test('SignalAnalytics & SignalLifecycle compute Brier/LogLoss/ECE calibration metrics and realizedNetR', () => {
  const now = Date.now();
  const baseSignal = {
    signalId: 'SIG-CAL-1',
    strategyId: 'STR-1',
    strategyName: 'Trend',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: now - 3_600_000,
    referencePrice: 60000,
    direction: 'LONG' as const,
    timeframe: '1h' as const,
    entryZone: { min: 59900, max: 60100 },
    stopLoss: 59000,
    takeProfit1: 61500,
    takeProfit2: 62500,
    takeProfit3: 64000,
    riskReward: 2.5,
    estimatedCostPct: 0.18,
    riskLevel: 'THẤP' as const,
    estimatedProbabilityPct: 72,
    confidenceScore: 76,
    confidenceBreakdown: {
      dataQuality: 14,
      multiTimeframe: 12,
      technicalStructure: 16,
      quantitativeEvidence: 12,
      liquidityEvidence: 11,
      derivativesConfirmation: 7,
      sentimentMacro: 6,
      contrarianPenalty: -2,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3' as const,
    isModelCalibrated: false,
    calibrationNotice: 'test',
    sampleSize: 120,
    agreeingAgents: 11,
    opposingAgents: 4,
    mainThesis: 'Bullish',
    contrarianThesis: 'Risk',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU' as const,
    riskGateNotes: 'OK',
    status: 'Đang hoạt động' as const,
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: 0,
    maePct: 0,
    lastCheckedPrice: 60000,
    lastCheckedAt: now - 1000,
  };

  const lifecycle = evaluateSignalsWithPrices([baseSignal], { BTCUSDT: 62600 }, new Set(), now);
  assert.equal(lifecycle.signals[0].status, 'TP2 đạt');
  assert.ok(typeof lifecycle.signals[0].realizedNetR === 'number' && lifecycle.signals[0].realizedNetR! > 2);
  assert.ok(typeof lifecycle.signals[0].holdingTimeMs === 'number' && lifecycle.signals[0].holdingTimeMs! > 0);

  const ledger = Array.from({ length: 12 }, (_, idx) => ({
    ...baseSignal,
    signalId: `SIG-CAL-${idx}`,
    detectedAt: now - (12 - idx) * 3_600_000,
    status: (idx % 3 === 0 ? 'SL đạt' : 'TP2 đạt') as 'SL đạt' | 'TP2 đạt',
    realizedNetR: idx % 3 === 0 ? -1.1 : 2.3,
  }));
  const cal = computeCalibrationMetrics(ledger);
  assert.equal(cal.sampleCount, 12);
  assert.equal(cal.calibrationStatus, 'NOT_CALIBRATED');
  assert.equal(cal.isOutOfSampleCalibrated, false);
  assert.equal(cal.calibratedWinProbabilityPct, null);
  assert.ok(cal.brierScore !== null && cal.brierScore >= 0 && cal.brierScore <= 1);
  assert.ok(cal.logLoss !== null && cal.logLoss > 0);
  assert.ok(cal.ecePct !== null && cal.ecePct >= 0);
  assert.ok(cal.profitFactor > 1);
  assert.ok(cal.expectancyR > 0);
  assert.equal(cal.reliabilityBins.length, 5);
});

test('Priority 2: PREVIEW_ONLY and unconfirmed candles never generate or publish actionable LONG/SHORT signals', () => {
  const candles = makeTrendingCandles(110, 50000, 140);
  const tech = analyzeTechnicals(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const quant = analyzeQuantMetrics(candles, '1h');
  const price = candles[candles.length - 1].close;

  const baseTicker: MarketTicker = {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    exchange: 'Binance',
    price,
    priceChange24hPct: 3.1,
    high24h: price * 1.03,
    low24h: price * 0.97,
    volume24hQuote: 900_000_000,
    volume24hBase: 18_000,
  };

  const previewSig = buildDeterministicSignal({
    ticker: baseTicker,
    timeframe: '1h',
    primaryTech: { ...tech, trendScore: 72 },
    higherTech: { ...tech, trendScore: 60 },
    quant,
    liquidity: liq,
    dataQuality: {
      ...healthyQuality,
      candleConfirmationStatus: 'PREVIEW_ONLY',
    },
    fearGreedValue: 55,
    aiDirectionOverride: 'LONG',
  });

  assert.equal(previewSig.candleConfirmationStatus, 'PREVIEW_ONLY');
  assert.equal(previewSig.direction, 'WAIT');
  assert.equal(previewSig.previewDirection, 'LONG');
  assert.equal(previewSig.status, 'Chờ xác nhận');
  assert.ok(previewSig.riskGateNotes.includes('PREVIEW_ONLY'));

  // Omitted candleConfirmationStatus defaults fail-closed to PREVIEW_ONLY
  const omittedStatusSig = buildDeterministicSignal({
    ticker: baseTicker,
    timeframe: '1h',
    primaryTech: { ...tech, trendScore: 72 },
    higherTech: { ...tech, trendScore: 60 },
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      fetchedAt: Date.now(),
      latencyMs: 25,
      freshnessSec: 1,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      completenessPct: 100,
      status: 'LIVE',
      warnings: [],
    },
    fearGreedValue: 55,
  });
  assert.equal(omittedStatusSig.candleConfirmationStatus, 'PREVIEW_ONLY');
  assert.notEqual(omittedStatusSig.direction, 'LONG');
  assert.notEqual(omittedStatusSig.direction, 'SHORT');

  // Signal Radar publication gate blocks PREVIEW_ONLY even if manually tampered as LONG
  const tamperedPreview: TradingSignal = {
    ...previewSig,
    direction: 'LONG',
    qualityTier: 'S3',
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU',
    candleConfirmationStatus: 'PREVIEW_ONLY',
  };
  const rankedPreview = scoreAndRankRadarCandidate(tamperedPreview);
  assert.ok(rankedPreview.setupTagVi.includes('PREVIEW_ONLY'));
  assert.deepEqual(selectNewSignalsToPublish([rankedPreview], []), []);

  // Confirmed closed-candle signal remains publishable
  const closedSig = buildDeterministicSignal({
    ticker: baseTicker,
    timeframe: '1h',
    primaryTech: { ...tech, trendScore: 72 },
    higherTech: { ...tech, trendScore: 60 },
    quant,
    liquidity: liq,
    dataQuality: {
      ...healthyQuality,
      candleConfirmationStatus: 'CLOSED_CANDLE',
    },
    fearGreedValue: 55,
  });
  assert.equal(closedSig.candleConfirmationStatus, 'CLOSED_CANDLE');
  assert.equal(closedSig.direction, 'LONG');
  const rankedClosed = scoreAndRankRadarCandidate(closedSig);
  const publishedClosed = selectNewSignalsToPublish([rankedClosed], []);
  assert.equal(publishedClosed.length, 1);
  assert.equal(publishedClosed[0].signalId, closedSig.signalId);
});

test('Priority 3: Outlier policy distinguishes verified volatility from corrupt glitches, unverified spikes, and cross-exchange anomalies', () => {
  const nowMs = 1_700_200_000_000;
  const makePastCandles = (count: number) => {
    const baseTime = nowMs - (count + 5) * 3_600_000;
    return makeTrendingCandles(count, 50000, 80).map((c, idx) => ({
      ...c,
      time: baseTime + idx * 3_600_000,
    }));
  };

  // 1. Verified high volatility candle with volume confirmation stays intact
  const verifiedVolCandles = makePastCandles(40);
  verifiedVolCandles[30] = {
    ...verifiedVolCandles[30],
    high: verifiedVolCandles[30].close * 1.21,
    close: verifiedVolCandles[30].close * 1.19,
    volume: 4200,
  };
  const verifiedReport = validateOHLCVSeries(verifiedVolCandles, '1h', { nowMs });
  assert.equal(verifiedReport.validCandles.length, 40);
  assert.equal(verifiedReport.corruptBarsRemoved, 0);
  assert.ok(verifiedReport.verifiedHighVolatilityBars >= 1);
  assert.equal(verifiedReport.integrityClassification, 'VERIFIED_VOLATILITY');
  assert.equal(verifiedReport.isIntegrityVerified, true);

  // 2. Corrupt isolated reverting exchange glitch is stripped BEFORE indicators
  const cleanBaseline = makePastCandles(40);
  const cleanEma = calcEMA(cleanBaseline.map((c) => c.close), 21);
  const withGlitch = cleanBaseline.map((c) => ({ ...c }));
  withGlitch[25] = {
    ...withGlitch[25],
    high: withGlitch[24].close * 2.4,
    close: withGlitch[24].close * 1.9, // +90% spike
    volume: 100,
  };
  const glitchReport = validateOHLCVSeries(withGlitch, '1h', { nowMs });
  assert.equal(glitchReport.corruptBarsRemoved, 1);
  assert.equal(glitchReport.validCandles.length, 39);
  assert.equal(glitchReport.integrityClassification, 'CORRUPT_DATA');
  const postCleanEma = calcEMA(glitchReport.validCandles.map((c) => c.close), 21);
  assert.ok(Math.abs(postCleanEma[postCleanEma.length - 1] - cleanEma[cleanEma.length - 1]) / cleanEma[cleanEma.length - 1] < 0.01);

  // 3. Unverified low-volume jump blocks actionable signal generation downstream
  const unverifiedCandles = makePastCandles(40);
  unverifiedCandles[30] = {
    ...unverifiedCandles[30],
    high: unverifiedCandles[29].close * 1.26,
    close: unverifiedCandles[29].close * 1.24,
    volume: 15, // far below 20% of median volume (~1500)
  };
  const unverifiedReport = validateOHLCVSeries(unverifiedCandles, '1h', { nowMs });
  assert.equal(unverifiedReport.hasOutliers, true);
  assert.equal(unverifiedReport.isIntegrityVerified, false);
  assert.equal(unverifiedReport.integrityClassification, 'CORRUPT_DATA');

  // 4. Cross-exchange spread anomaly (>150 bps) marks INVALID and forces DATA INSUFFICIENT
  const spreadReport = validateOHLCVSeries(cleanBaseline, '1h', {
    nowMs,
    crossExchangeSpreadBps: 210,
  });
  assert.equal(spreadReport.integrityClassification, 'CROSS_EXCHANGE_ANOMALY');
  assert.equal(spreadReport.isIntegrityVerified, false);

  const spreadStatus = classifyDataStatus({
    freshnessSec: 2,
    completenessPct: 100,
    timeframe: '1h',
    crossExchangeSpreadBps: 210,
  });
  assert.equal(spreadStatus.statusLevel, 'INVALID');
  assert.equal(spreadStatus.isIntegrityVerified, false);

  const tech = analyzeTechnicals(cleanBaseline, '1h');
  const quant = analyzeQuantMetrics(cleanBaseline, '1h');
  const liq = analyzeLiquidityAndSMC(cleanBaseline);
  const blockedSig = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: cleanBaseline[cleanBaseline.length - 1].close,
      priceChange24hPct: 1.2,
      high24h: cleanBaseline[cleanBaseline.length - 1].close * 1.02,
      low24h: cleanBaseline[cleanBaseline.length - 1].close * 0.98,
      volume24hQuote: 500_000_000,
      volume24hBase: 10_000,
    },
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: {
      ...healthyQuality,
      isIntegrityVerified: false,
      crossExchangeSpreadBps: 210,
      integrityClassification: 'CROSS_EXCHANGE_ANOMALY',
      warnings: spreadReport.warnings,
    },
    fearGreedValue: 50,
  });
  assert.equal(blockedSig.direction, 'DATA INSUFFICIENT');
  assert.equal(blockedSig.calibratedWinProbabilityPct, null);
});

test('Priority 4 & 5: Chronological OOS calibration, metric separation, and null Expected Value without strategy outcomes', () => {
  const candles = makeTrendingCandles(90, 50000, 90);
  const quant = analyzeQuantMetrics(candles, '1h');
  // Priority 5: Never synthesize EV from unsupported +2R/-1R assumptions
  assert.equal(quant.expectedValueR, null);
  assert.equal(quant.expectedValueStatus, 'UNVERIFIED_REQUIRES_STRATEGY_OUTCOMES');
  assert.equal(quant.calibratedProbabilityPct, null);
  assert.equal(quant.calibrationStatus, 'NOT_CALIBRATED');
  assert.equal(quant.isCalibrated, false);
  assert.ok(
    typeof quant.trendContinuationFreqPct === 'number' &&
      quant.trendContinuationFreqPct >= 0 &&
      quant.trendContinuationFreqPct <= 100
  );

  const tech = analyzeTechnicals(candles, '1h');
  const liq = analyzeLiquidityAndSMC(candles);
  const now = Date.now();
  const makeClosedSig = (idx: number, isWin: boolean, tf: '1h' | '4h' = '1h', modelVersion = 'NEXUS-QUANT-2.0'): TradingSignal => ({
    signalId: `SIG-OOS-${idx}`,
    strategyId: 'STR-1',
    strategyName: 'Trend',
    asset: 'BTC',
    symbol: 'BTCUSDT',
    exchange: 'Binance',
    detectedAt: now - (100 - idx) * 3_600_000,
    referencePrice: 50000,
    direction: 'LONG',
    timeframe: tf,
    entryZone: { min: 49900, max: 50100 },
    stopLoss: 49000,
    takeProfit1: 51500,
    takeProfit2: 52500,
    takeProfit3: 54000,
    riskReward: 2.2,
    riskLevel: 'TRUNG BÌNH',
    estimatedProbabilityPct: 62,
    forecastProbabilityPct: 62,
    confidenceScore: 72,
    confidenceBreakdown: {
      dataQuality: 14,
      multiTimeframe: 12,
      technicalStructure: 16,
      quantitativeEvidence: 12,
      liquidityEvidence: 10,
      derivativesConfirmation: 8,
      sentimentMacro: 6,
      contrarianPenalty: 0,
      riskGateAdjustment: 0,
    },
    qualityTier: 'S3',
    isModelCalibrated: false,
    calibrationNotice: 'test',
    sampleSize: 80,
    agreeingAgents: 11,
    opposingAgents: 4,
    mainThesis: 'Test',
    contrarianThesis: 'Risk',
    confirmationConditions: [],
    invalidationConditions: [],
    riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU',
    riskGateNotes: 'OK',
    status: isWin ? 'TP2 đạt' : 'SL đạt',
    dataFreshnessSec: 1,
    dataCompletenessPct: 100,
    mfePct: isWin ? 3.2 : 0.4,
    maePct: isWin ? -0.5 : -2.0,
    lastCheckedPrice: 50000,
    lastCheckedAt: now,
    modelVersion,
    candleConfirmationStatus: 'CLOSED_CANDLE',
  });

  // 10 and 30 historical outcomes must NOT claim calibrated status
  const ledger30 = Array.from({ length: 30 }, (_, i) => makeClosedSig(i, i % 5 !== 0));
  const oos30 = computeChronologicalOosCalibration(ledger30, {
    timeframe: '1h',
    modelVersion: 'NEXUS-QUANT-2.0',
    candidateProbabilityPct: 62,
  });
  assert.equal(oos30.isOutOfSampleCalibrated, false);
  assert.equal(oos30.calibrationStatus, 'NOT_CALIBRATED');
  assert.equal(oos30.calibratedWinProbabilityPct, null);
  assert.ok(oos30.calibrationNotice.includes('NOT CALIBRATED'));

  // 60 well-calibrated chronological outcomes matching timeframe + modelVersion calibrate OOS cleanly
  const ledger60 = Array.from({ length: 60 }, (_, i) => makeClosedSig(i, i % 5 < 3)); // exact 60% win rate near 62% pred
  const oos60 = computeChronologicalOosCalibration(ledger60, {
    timeframe: '1h',
    modelVersion: 'NEXUS-QUANT-2.0',
    candidateProbabilityPct: 62,
  });
  assert.equal(oos60.totalMatchingOutcomes, 60);
  assert.equal(oos60.oosSampleCount, 40);
  assert.equal(oos60.isOutOfSampleCalibrated, true);
  assert.equal(oos60.calibrationStatus, 'CALIBRATED_OOS');
  assert.ok(typeof oos60.calibratedWinProbabilityPct === 'number' && oos60.calibratedWinProbabilityPct >= 45);
  assert.ok(oos60.oosEcePct !== null && oos60.oosEcePct <= 18);

  // Mismatched timeframe or modelVersion returns NOT_CALIBRATED / null
  const wrongTf = computeChronologicalOosCalibration(ledger60, {
    timeframe: '4h',
    modelVersion: 'NEXUS-QUANT-2.0',
    candidateProbabilityPct: 62,
  });
  assert.equal(wrongTf.isOutOfSampleCalibrated, false);
  assert.equal(wrongTf.calibratedWinProbabilityPct, null);

  const wrongModel = computeChronologicalOosCalibration(ledger60, {
    timeframe: '1h',
    modelVersion: 'LEGACY-V1',
    candidateProbabilityPct: 62,
  });
  assert.equal(wrongModel.isOutOfSampleCalibrated, false);
  assert.equal(wrongModel.calibratedWinProbabilityPct, null);

  const calibratedSignal = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: candles[candles.length - 1].close,
      priceChange24hPct: 2.0,
      high24h: candles[candles.length - 1].close * 1.02,
      low24h: candles[candles.length - 1].close * 0.98,
      volume24hQuote: 800_000_000,
      volume24hBase: 16_000,
    },
    timeframe: '1h',
    primaryTech: { ...tech, trendScore: 68 },
    higherTech: { ...tech, trendScore: 55 },
    quant,
    liquidity: liq,
    dataQuality: healthyQuality,
    fearGreedValue: 55,
    oosCalibration: oos60,
  });
  assert.equal(calibratedSignal.isModelCalibrated, true);
  assert.equal(calibratedSignal.calibrationStatus, 'CALIBRATED_OOS');
  assert.equal(calibratedSignal.calibratedWinProbabilityPct, oos60.calibratedWinProbabilityPct);
  assert.equal(calibratedSignal.historicalWinRatePct, oos60.historicalStrategyWinRatePct);
  assert.ok(typeof calibratedSignal.trendContinuationFreqPct === 'number');
  assert.ok(typeof calibratedSignal.forecastProbabilityPct === 'number');
});

test('Priority 6: Backtest validates inputs/timestamps, charges discrete 8h UTC funding only, and enforces 1x spot cap', () => {
  const validCandles = makeTrendingCandles(120, 40000, 100);
  const baseCfg = {
    symbol: 'BTCUSDT',
    strategy: 'Trend Following' as const,
    timeframe: '1h' as const,
    initialCapital: 10000,
    feePct: 0.05,
    slippageBps: 5,
    spreadBps: 2,
    leverage: 1,
    fundingRatePer8hPct: 0.05,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.8,
    takeProfitRR: 2.2,
    allowShort: false,
  };

  assert.throws(() => validateBacktestInputs(validCandles, { ...baseCfg, initialCapital: 0 }));
  assert.throws(() => validateBacktestInputs(validCandles, { ...baseCfg, leverage: 200 }));
  assert.throws(() => runBacktest(validCandles.slice(0, 1), baseCfg));

  const unsortedCandles = validCandles.map((c) => ({ ...c }));
  unsortedCandles[10] = { ...unsortedCandles[10], time: unsortedCandles[9].time };
  assert.throws(() => validateBacktestInputs(unsortedCandles, baseCfg));

  const badOhlc = validCandles.map((c) => ({ ...c }));
  badOhlc[5] = { ...badOhlc[5], high: badOhlc[5].close * 0.9 };
  assert.throws(() => validateBacktestInputs(badOhlc, baseCfg));

  // Discrete 8h UTC window check: 80 bars * 5m = 400m < 480m starting right after 00:00 UTC crosses ZERO 8h UTC funding boundaries
  const anchor8h = Math.floor(1_700_000_000_000 / 28_800_000) * 28_800_000;
  const intraWindow5m = makeTrendingCandles(80, 40000, 80).map((c, idx) => ({
    ...c,
    time: anchor8h + 600_000 + idx * 300_000,
  }));
  const noFundingCrossingRes = runBacktest(intraWindow5m, {
    ...baseCfg,
    timeframe: '5m',
    fundingRatePer8hPct: 0.1,
  });
  assert.equal(noFundingCrossingRes.fundingIntervalsCharged, 0);
  assert.equal(noFundingCrossingRes.fundingPaidUsd, 0);

  // 1h candles spanning multiple 8h UTC boundaries with oscillatory cycles trigger >=5 trades & charge discrete funding
  let wavePrice = 40000;
  const multiDay1h: OHLCV[] = Array.from({ length: 220 }, (_, idx) => {
    const cycleDelta = Math.sin(idx * 0.35) * 700 + 75;
    const open = wavePrice;
    const close = Math.max(10000, open + cycleDelta);
    const high = Math.max(open, close) + 260;
    const low = Math.min(open, close) - 240;
    wavePrice = close;
    return {
      time: anchor8h + idx * 3_600_000,
      open,
      high,
      low,
      close,
      volume: 1500 + (idx % 5) * 200,
    };
  });
  const multiDayRes = runBacktest(multiDay1h, {
    ...baseCfg,
    stopLossAtrMult: 1.0,
    takeProfitRR: 1.5,
  });
  assert.ok(multiDayRes.totalTrades >= 5, `Expected >=5 trades, got ${multiDayRes.totalTrades}`);
  assert.ok((multiDayRes.fundingIntervalsCharged ?? 0) > 0);
  assert.equal(multiDayRes.walkForward?.validationMethod, 'CHRONOLOGICAL_OOS_SPLIT_60_40');

  // 1x spot mode must never implicitly amplify leverage to 2x or trigger liquidation
  const spotCapRes = runBacktest(multiDay1h, {
    ...baseCfg,
    leverage: 1,
    riskPerTradePct: 45,
    stopLossAtrMult: 0.5,
  });
  assert.equal(spotCapRes.liquidationsCount, 0);
});

test('Priority 7: Volume Profile refuses synthetic volume on zero-volume candles and exposes full indicator readiness', () => {
  const zeroVolCandles = makeTrendingCandles(30, 50000, 50).map((c) => ({ ...c, volume: 0 }));
  const zeroVp = calcVolumeProfile(zeroVolCandles, 24);
  assert.equal(zeroVp.ready, false);
  assert.equal(zeroVp.status, 'NOT_READY');
  assert.equal(zeroVp.poc, 0);
  assert.equal(zeroVp.vah, 0);
  assert.equal(zeroVp.val, 0);
  assert.equal(zeroVp.isApproximation, true);

  const validCandles = makeTrendingCandles(90, 50000, 80);
  const badBinsVp = calcVolumeProfile(validCandles, 2);
  assert.equal(badBinsVp.ready, false);
  assert.equal(badBinsVp.status, 'NOT_READY');

  const readyVp = calcVolumeProfile(validCandles, 24);
  assert.equal(readyVp.ready, true);
  assert.equal(readyVp.status, 'READY');
  assert.equal(readyVp.isApproximation, true);
  assert.ok(readyVp.val <= readyVp.poc && readyVp.poc <= readyVp.vah);

  const shortTech = analyzeTechnicals(zeroVolCandles, '1h');
  assert.equal(shortTech.indicatorReadiness?.ema200, false);
  assert.equal(shortTech.indicatorReadiness?.ichimokuCloud, false);
  assert.equal(shortTech.indicatorReadiness?.mfi14, false);
  assert.equal(shortTech.indicatorReadiness?.obvTrend, false);
  assert.equal(shortTech.indicatorReadiness?.volumeProfile, false);
  assert.ok(shortTech.notReadyIndicators?.includes('ema200'));
  assert.ok(shortTech.notReadyIndicators?.includes('ichimokuCloud'));
  assert.ok(shortTech.notReadyIndicators?.includes('volumeProfile'));
});

test('PaperTrading keeps isolated margin and free balance non-negative on full-margin limit fill and extreme gap SL', () => {
  const initialBalance = 1000;
  const created = createPaperOrder(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      orderType: 'LIMIT',
      leverage: 10,
      quantity: 0.1,
      liveMarketPrice: 102000,
      limitPrice: 100000, // reserves exact 1000 margin -> free balance = 0
      stopLoss: 95000,
      takeProfit2: 110000,
    },
    initialBalance
  );
  assert.ok(created.order);
  assert.equal(created.order!.status, 'PENDING');
  assert.equal(created.marginReservedUsd, 1000);
  assert.equal(created.feePaidUsd, 0);

  const pendingState = {
    balanceUsd: Number((initialBalance - created.marginReservedUsd).toFixed(2)),
    initialBalanceUsd: initialBalance,
    orders: [created.order!],
  };

  // Trigger limit fill at 100000: maker fee must NOT push free balanceUsd below 0
  const filledEval = evaluatePaperAccountWithPrices(pendingState, { BTCUSDT: 100000 }, 1_700_000_001_000);
  assert.equal(filledEval.account.orders[0].status, 'OPEN');
  assert.ok(filledEval.account.balanceUsd >= 0, `Expected non-negative balance after limit fill, got ${filledEval.account.balanceUsd}`);
  assert.ok(filledEval.account.orders[0].marginUsedUsd > 0);

  // Trigger extreme gap through stop loss below liquidation edge (1x spot-like or SL exit clamp)
  const lowLevOrder = {
    ...filledEval.account.orders[0],
    leverage: 1,
    liquidationPrice: 0,
    stopLoss: 95000,
    marginUsedUsd: 1000,
  };
  const gapSlEval = evaluatePaperAccountWithPrices(
    { ...filledEval.account, orders: [lowLevOrder] },
    { BTCUSDT: 10000 }, // catastrophic 90% gap on 1x
    1_700_000_002_000
  );
  assert.equal(gapSlEval.account.orders[0].status, 'CLOSED_SL');
  assert.ok(gapSlEval.account.balanceUsd >= 0, `Expected balance >= 0 on isolated SL gap, got ${gapSlEval.account.balanceUsd}`);
  assert.ok(gapSlEval.account.orders[0].realizedPnlUsd >= -1010);
});

test('Backtest Sortino ratio uses MAR=0 downside semi-deviation across all trades without over-penalizing high win rates', () => {
  // Construct synthetic trending candles with shallow pullbacks so Sharpe & Sortino remain finite & consistent
  let price = 30000;
  const candles: OHLCV[] = Array.from({ length: 240 }, (_, i) => {
    const wave = Math.sin(i * 0.42) * 380 + 95;
    const open = price;
    const close = Math.max(5000, open + wave);
    const high = Math.max(open, close) + 180;
    const low = Math.min(open, close) - 160;
    price = close;
    return {
      time: 1_700_000_000_000 + i * 3_600_000,
      open,
      high,
      low,
      close,
      volume: 1400 + (i % 7) * 150,
    };
  });

  const res = runBacktest(candles, {
    symbol: 'BTCUSDT',
    strategy: 'Multi-Timeframe Confluence',
    timeframe: '1h',
    initialCapital: 10000,
    feePct: 0.04,
    slippageBps: 4,
    fundingRatePer8hPct: 0,
    riskPerTradePct: 1.5,
    stopLossAtrMult: 1.4,
    takeProfitRR: 2.0,
    allowShort: false,
  });

  assert.ok(Number.isFinite(res.sharpeRatio));
  assert.ok(Number.isFinite(res.sortinoRatio));
  if (res.totalTrades >= 3 && res.totalReturnPct > 0) {
    assert.ok(
      res.sortinoRatio >= res.sharpeRatio,
      `Expected Sortino (${res.sortinoRatio}) >= Sharpe (${res.sharpeRatio}) on positive-skew trend`
    );
  }
  assert.ok(res.assumptions);
  assert.equal(res.assumptions.sameBarCollisionRule, 'CONSERVATIVE_SL_FIRST');
  assert.equal(res.assumptions.executionFillRule, 'NEXT_BAR_OPEN_WITH_COST');
  assert.equal(res.assumptions.lookAheadProtection, true);
  assert.equal(
    res.sampleSufficiency,
    res.totalTrades >= 30 ? 'SUFFICIENT' : 'INSUFFICIENT_SAMPLE'
  );
  assert.ok(Array.isArray(res.regimePerformance));
  assert.equal(res.regimePerformance!.length, 4);
  const regimeSumTrades = res.regimePerformance!.reduce((acc, r) => acc + r.trades, 0);
  assert.equal(regimeSumTrades, res.totalTrades);
});

test('62. Macro & ETF Integrity normalizes US10Y ^TNX 10x index points, rejects anomalies, tracks bps & staleness, and separates secondary ETF metrics from UNAVAILABLE primary inflows', () => {
  const now = 1_750_000_000_000;

  // 1) ^TNX reported as index tenths (42.5 -> 4.25%) vs direct yield (4.25%) vs anomalies
  const scaled = normalizeUs10yYieldPct(42.5);
  assert.equal(scaled.yieldPct, 4.25);
  assert.equal(scaled.scaled, true);
  assert.equal(scaled.rawUnit, 'INDEX_TENTHS_PCT_POINTS');

  const direct = normalizeUs10yYieldPct(4.25);
  assert.equal(direct.yieldPct, 4.25);
  assert.equal(direct.scaled, false);

  for (const invalid of [0, -1.2, 201, NaN, Infinity]) {
    assert.equal(normalizeUs10yYieldPct(invalid).yieldPct, null);
  }

  // 2) Normalized US10Y quote computes exact 1D bps delta & handles STALE regularMarketTime
  const us10yLive = normalizeMacroAssetQuote({
    symbol: 'US10Y',
    nameVi: 'Lợi suất Trái phiếu Mỹ 10Y',
    category: 'YIELD',
    latestRawPrice: 42.5,
    prev1dRawPrice: 43.5,
    prev5dRawPrice: 41.0,
    regularMarketTimeSec: Math.floor((now - 600_000) / 1000),
    source: 'Yahoo Finance',
    now,
  });
  assert.equal(us10yLive.available, true);
  assert.equal(us10yLive.price, 4.25);
  assert.equal(us10yLive.unit, 'PERCENT_YIELD');
  assert.equal(us10yLive.change1dBps, -10);
  assert.equal(us10yLive.freshnessStatus, 'LIVE');
  assert.equal(us10yLive.verified, true);

  const staleQuote = normalizeMacroAssetQuote({
    symbol: 'US10Y',
    nameVi: 'Lợi suất Trái phiếu Mỹ 10Y',
    category: 'YIELD',
    latestRawPrice: 4.35,
    regularMarketTimeSec: Math.floor((now - 6 * 86_400_000) / 1000),
    source: 'Yahoo Finance',
    now,
  });
  assert.equal(staleQuote.freshnessStatus, 'STALE');
  assert.equal(staleQuote.verified, false);

  const rejectedYield = normalizeMacroAssetQuote({
    symbol: 'US10Y',
    nameVi: 'Lợi suất Trái phiếu Mỹ 10Y',
    category: 'YIELD',
    latestRawPrice: 250,
    source: 'Yahoo Finance',
    now,
  });
  assert.equal(rejectedYield.available, false);
  assert.equal(rejectedYield.price, null);
  assert.equal(rejectedYield.freshnessStatus, 'UNAVAILABLE');

  // 3) Partial ETF basket + 5 separated metrics (Price, ShareVol, DollarVol, Primary Creation/Redemption = UNAVAILABLE, Net Inflow = UNAVAILABLE)
  const ibit = normalizeMacroAssetQuote({
    symbol: 'IBIT',
    nameVi: 'BlackRock iShares Bitcoin Trust',
    category: 'SPOT_ETF',
    latestRawPrice: 50.0,
    prev1dRawPrice: 49.0,
    latestVolume: 10_000_000,
    regularMarketTimeSec: Math.floor((now - 300_000) / 1000),
    source: 'Yahoo Finance',
    now,
  });
  const fbtcOffline = normalizeMacroAssetQuote({
    symbol: 'FBTC',
    nameVi: 'Fidelity Wise Origin Bitcoin',
    category: 'SPOT_ETF',
    latestRawPrice: null,
    source: 'Yahoo Finance (Unavailable)',
    now,
  });
  const etha = normalizeMacroAssetQuote({
    symbol: 'ETHA',
    nameVi: 'BlackRock iShares Ethereum Trust',
    category: 'SPOT_ETF',
    latestRawPrice: 25.0,
    prev1dRawPrice: 25.0,
    latestVolume: 4_000_000,
    regularMarketTimeSec: Math.floor((now - 300_000) / 1000),
    source: 'Yahoo Finance',
    now,
  });

  const macro = computeMacroContextSummary({
    dxy: null,
    us10y: us10yLive,
    sp500: null,
    etfProxies: [ibit, fbtcOffline, etha],
    now,
  });

  assert.equal(macro.dataAvailable, true);
  assert.equal(macro.etfTotalShareVolume, 14_000_000);
  assert.equal(macro.etfTotalDollarVolumeUsd, 600_000_000);
  assert.ok(macro.etfWeightedChange1dPct > 1.5);
  assert.equal(macro.etfFlowVerdictVi, 'RỔ ETF TĂNG GIÁ THỨ CẤP');
  assert.equal(macro.etfCreationRedemptionFlow?.status, 'UNAVAILABLE');
  assert.equal(macro.etfCreationRedemptionFlow?.netSharesDelta, null);
  assert.equal(macro.etfCreationRedemptionFlow?.netFlowUsd, null);
  assert.equal(macro.etfCreationRedemptionFlow?.verified, false);
  assert.equal(macro.etfNetInflowOutflow?.status, 'UNAVAILABLE');
  assert.equal(macro.etfNetInflowOutflow?.netInflowUsd, null);
  assert.equal(macro.etfNetInflowOutflow?.verified, false);
  // Explicit 5-metric separation checks
  assert.equal(macro.etfNetInflows?.status, 'UNAVAILABLE');
  assert.equal(macro.etfNetInflows?.netInflowUsd, null);
  assert.equal(macro.etfNetInflows?.verified, false);
  assert.equal(macro.etfNetOutflows?.status, 'UNAVAILABLE');
  assert.equal(macro.etfNetOutflows?.netOutflowUsd, null);
  assert.equal(macro.etfNetOutflows?.verified, false);
  assert.equal(macro.etfAssetsUnderManagement?.status, 'UNAVAILABLE');
  assert.equal(macro.etfAssetsUnderManagement?.aumUsd, null);
  assert.equal(macro.etfAssetsUnderManagement?.verified, false);
});

test('63. Gemini Model Capability Registry tracks AVAILABLE / UNAVAILABLE / UNSUPPORTED / RATE_LIMITED / CONFIGURATION_ERROR cleanly', () => {
  const initial = createGeminiModelRegistry(false, 1000);
  assert.equal(initial.configured, false);
  assert.equal(initial.models['gemini-4-hydrogen'].status, 'CONFIGURATION_ERROR');
  assert.equal(initial.models['gemini-decision-1'].status, 'CONFIGURATION_ERROR');

  const probed = createGeminiModelRegistry(true, 2000);
  assert.equal(probed.models['gemini-4-hydrogen'].status, 'UNPROBED');

  let reg = recordGeminiModelOutcome(probed, {
    model: 'gemini-4-hydrogen',
    ok: true,
    latencyMs: 320,
    now: 3000,
  });
  assert.equal(reg.anyAvailable, true);
  assert.equal(reg.models['gemini-4-hydrogen'].status, 'AVAILABLE');
  assert.equal(reg.models['gemini-4-hydrogen'].lastLatencyMs, 320);

  reg = recordGeminiModelOutcome(reg, {
    model: 'gemini-decision-1',
    ok: false,
    error: new Error('404 NOT_FOUND: model gemini-decision-1 is unsupported'),
    now: 4000,
  });
  assert.equal(reg.models['gemini-decision-1'].status, 'UNSUPPORTED');
  assert.equal(classifyGeminiFailureStatus(new Error('429 RESOURCE_EXHAUSTED quota')), 'RATE_LIMITED');
  assert.equal(classifyGeminiFailureStatus(new Error('503 Service Unavailable')), 'UNAVAILABLE');
  assert.equal(classifyGeminiFailureStatus(new Error('401 API_KEY invalid')), 'CONFIGURATION_ERROR');
});

test('64. Adversarial 7-Round Debate extracts real pairwise conflicts and tracks Risk Gate position changes', () => {
  const candles: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
  let p = 50000;
  for (let i = 0; i < 60; i++) {
    p += i % 3 === 0 ? 180 : -60;
    candles.push({
      time: 1_700_000_000_000 + i * 3600_000,
      open: p - 50,
      high: p + 120,
      low: p - 120,
      close: p,
      volume: 1200 + i * 25,
    });
  }
  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h', candles);
  const liq = analyzeLiquidityAndSMC(candles);
  const sig = buildDeterministicSignal({
    ticker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      marketType: 'SPOT',
      price: p,
      priceChange24hPct: 1.8,
      high24h: p + 400,
      low24h: p - 400,
      volume24hQuote: 900_000_000,
      volume24hBase: 18_000,
    },
    timeframe: '1h',
    primaryTech: tech,
    quant,
    liquidity: liq,
    dataQuality: {
      source: 'Binance',
      status: 'LIVE',
      fetchedAt: Date.now(),
      latencyMs: 12,
      freshnessSec: 2,
      isStale: false,
      hasMissingValues: false,
      hasOutliers: false,
      timeframe: '1h',
      completenessPct: 100,
      candleConfirmationStatus: 'CLOSED_CANDLE',
      warnings: [],
    },
    fearGreedValue: 55,
  });

  const forcedVetoSignal = {
    ...sig,
    direction: 'NO TRADE' as const,
    riskGateVerdict: 'KHÔNG GIAO DỊCH' as const,
    riskGateNotes: 'Veto do xung đột R:R ròng dưới ngưỡng an toàn.',
  };

  const mockReports = [
    { agentId: 'AGENT_01_MARKET_INTEL' as const, agentCode: 'AG-01', agentName: 'Market Intel', stance: 'LONG' as const, confidence: 70, thesis: 'Dòng tiền ổn định', evidence: [], counterEvidence: [], invalidationCondition: 'Mất mốc hỗ trợ', dataAvailable: true },
    { agentId: 'AGENT_02_TECHNICAL' as const, agentCode: 'AG-02', agentName: 'Technical', stance: 'LONG' as const, confidence: 76, thesis: 'Cấu trúc tăng giá', evidence: [], counterEvidence: [], invalidationCondition: 'Đóng nến dưới EMA50', dataAvailable: true },
    { agentId: 'AGENT_03_QUANT' as const, agentCode: 'AG-03', agentName: 'Quant', stance: 'SHORT' as const, confidence: 68, thesis: 'Xác suất hồi quy giảm ngắn hạn', evidence: [], counterEvidence: [], invalidationCondition: 'Breakout khối lượng lớn', dataAvailable: true },
    { agentId: 'AGENT_04_SMART_MONEY' as const, agentCode: 'AG-04', agentName: 'Smart Money', stance: 'LONG' as const, confidence: 65, thesis: 'Tường mua dày', evidence: [], counterEvidence: [], invalidationCondition: 'Rút tường Bid', dataAvailable: true },
    { agentId: 'AGENT_05_DERIVATIVES' as const, agentCode: 'AG-05', agentName: 'Derivatives', stance: 'SHORT' as const, confidence: 64, thesis: 'CVD Futures phân kỳ âm', evidence: [], counterEvidence: [], invalidationCondition: 'CVD đảo chiều dương', dataAvailable: true },
    { agentId: 'AGENT_06_ONCHAIN' as const, agentCode: 'AG-06', agentName: 'On-chain', stance: 'WAIT' as const, confidence: 50, thesis: 'Thiếu dữ liệu nâng cao', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: false },
    { agentId: 'AGENT_08_SENTIMENT' as const, agentCode: 'AG-08', agentName: 'Sentiment', stance: 'WAIT' as const, confidence: 55, thesis: 'Trung tính', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_10_MACRO' as const, agentCode: 'AG-10', agentName: 'Macro', stance: 'WAIT' as const, confidence: 52, thesis: 'Vĩ mô đi ngang', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_09_PATTERN' as const, agentCode: 'AG-09', agentName: 'Pattern & Regime', stance: 'LONG' as const, confidence: 62, thesis: 'Regime tích lũy tăng', evidence: [], counterEvidence: [], invalidationCondition: 'ADX suy yếu', dataAvailable: true },
    { agentId: 'AGENT_07_NEWS_GEO' as const, agentCode: 'AG-07', agentName: 'News', stance: 'WAIT' as const, confidence: 50, thesis: 'Không có tin sốc', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_12_CONTRARIAN' as const, agentCode: 'AG-12', agentName: 'Contrarian', stance: 'SHORT' as const, confidence: 72, thesis: 'Cảnh báo bull trap vùng kháng cự', evidence: [], counterEvidence: [], invalidationCondition: 'Vượt đỉnh nến H4', dataAvailable: true },
    { agentId: 'AGENT_13_AUDITOR' as const, agentCode: 'AG-13', agentName: 'Auditor', stance: 'WAIT' as const, confidence: 66, thesis: 'Yêu cầu kiểm tra OOS', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_14_EXECUTION' as const, agentCode: 'AG-14', agentName: 'Execution', stance: 'WAIT' as const, confidence: 60, thesis: 'Chờ hồi về vùng thanh khoản', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_11_RISK_GATE' as const, agentCode: 'AG-11', agentName: 'Risk Gate', stance: 'VETO' as const, confidence: 90, thesis: 'Veto bảo toàn vốn', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
    { agentId: 'AGENT_15_SYNTHESIS' as const, agentCode: 'AG-15', agentName: 'Synthesis', stance: 'NO TRADE' as const, confidence: 40, thesis: 'Tuân thủ Risk Gate', evidence: [], counterEvidence: [], invalidationCondition: 'N/A', dataAvailable: true },
  ];

  const rounds = synthesizeAdversarialDebateRounds({
    reports: mockReports,
    finalSignal: forcedVetoSignal,
    primaryTech: tech,
    quant,
    liquidity: liq,
    onChainConnected: false,
  });

  assert.equal(rounds.length, 7);
  assert.ok(rounds[0].conflicts.length > 0, 'Round 1 should surface missing data conflict for AG-06');
  assert.ok(rounds[1].conflicts.length > 0, 'Round 2 should surface LONG vs SHORT / AG-02 vs AG-03 conflict');
  assert.ok(rounds[2].conflicts.length > 0, 'Round 3 should surface AG-04 vs AG-05 conflict');
  assert.ok(rounds[3].conflicts.length > 0, 'Round 4 should surface Contrarian conflict');
  assert.ok(rounds[5].conflicts.length > 0, 'Round 6 should surface Risk Gate VETO conflict');
  assert.equal(rounds[5].entries[0].changedPosition, true);
  assert.ok(typeof rounds[5].entries[0].changeReason === 'string' && rounds[5].entries[0].changeReason.length > 0);
  assert.equal(rounds[6].entries[0].changedPosition, true);
});

test('65. Quant Metrics remain strictly finite (no NaN or Infinity) on flat zero-variance candle series', () => {
  const flatCandles = Array.from({ length: 60 }, (_, idx) => ({
    time: 1_700_000_000_000 + idx * 3600_000,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 1000,
  }));
  const q = analyzeQuantMetrics(flatCandles, '1h', flatCandles);
  assert.equal(Number.isFinite(q.annualizedVolatilityPct), true);
  assert.equal(Number.isFinite(q.sharpeEstimate), true);
  assert.equal(Number.isFinite(q.sortinoEstimate), true);
  assert.equal(Number.isFinite(q.maxDrawdownWindowPct), true);
  assert.equal(Number.isFinite(q.momentumZScore), true);
  assert.equal(Number.isFinite(q.meanReversionZScore), true);
  assert.equal(q.sharpeEstimate, 0);
  assert.equal(q.sortinoEstimate, 0);
});

test('66. Vietnamese operational state resolver deterministically covers all 8 user-facing states', () => {
  assert.equal(resolveVietnameseOperationalState({ killSwitchEnabled: true }).labelVi, 'Không thể giao dịch');
  assert.equal(resolveVietnameseOperationalState({ pendingOrderConfirmation: true }).labelVi, 'Giao dịch đang chờ xác nhận');
  assert.equal(resolveVietnameseOperationalState({ syncMode: 'OFFLINE' }).labelVi, 'Mất kết nối');
  assert.equal(resolveVietnameseOperationalState({ offlineQueueCount: 2 }).labelVi, 'Đang đồng bộ');
  assert.equal(resolveVietnameseOperationalState({ isLoadingData: true }).labelVi, 'Đang tải dữ liệu');
  assert.equal(resolveVietnameseOperationalState({ isStaleData: true }).labelVi, 'Dữ liệu đã cũ');
  assert.equal(resolveVietnameseOperationalState({ sseConnected: false, hasAnyTickerData: false }).labelVi, 'Đang kết nối');
  assert.equal(resolveVietnameseOperationalState({ sseConnected: true, hasAnyTickerData: true }).labelVi, 'Dữ liệu mới');
});

test('67. Anti-Synthetic Data Audit: missing feeds yield honest 0/null/unavailable states instead of fabricated numbers', () => {
  // 1) Heatmap: missing upstream marketCapUsd stays 0 (no volume * 8 fabrication), yet layout remains finite
  const rawNoCap: RawMarketCapCoin[] = [
    {
      id: 'btc',
      symbol: 'BTC',
      name: 'Bitcoin',
      marketCapRank: 1,
      marketCapUsd: 0,
      price: 60000,
      priceChange24hPct: 1.5,
      volume24hUsd: 25_000_000_000,
    },
    {
      id: 'eth',
      symbol: 'ETH',
      name: 'Ethereum',
      marketCapRank: 2,
      marketCapUsd: 0,
      price: 3000,
      priceChange24hPct: -0.5,
      volume24hUsd: 12_000_000_000,
    },
  ];
  const normalizedNoCap = normalizeTop50HeatmapCoins(rawNoCap, []);
  assert.equal(normalizedNoCap.length, 2);
  assert.equal(normalizedNoCap[0].marketCapUsd, 0);
  assert.equal(normalizedNoCap[1].marketCapUsd, 0);
  const mcapLayout = computeD3TreemapLayout(normalizedNoCap, 800, 400, 'marketCapUsd');
  assert.equal(mcapLayout.length, 2);
  assert.ok(mcapLayout.every((n) => n.width > 0 && n.height > 0));

  // 2) Market Regime: omitted avgFundingRate must not fabricate 0.0100% / 8h
  const candles = makeTrendingCandles(120, 60000, 120);
  const tech = analyzeTechnicals(candles, '1h');
  const quant = analyzeQuantMetrics(candles, '1h');
  const regimeNoFunding = detectMarketRegime({
    btcTech: tech,
    btcQuant: quant,
    global: {
      totalMarketCapUsd: 2e12,
      totalVolume24hUsd: 8e10,
      btcDominance: 55,
      ethDominance: 16,
      total3MarketCapUsd: 6e11,
      marketCapChange24hPct: 0.5,
      fearGreedValue: null,
      fearGreedLabel: 'Chưa có dữ liệu',
      altcoinSeasonScore: null,
      onChainConnected: false,
      onChainNote: 'Disconnected',
      dataQuality: {
        source: 'Test',
        fetchedAt: Date.now(),
        latencyMs: 10,
        freshnessSec: 1,
        isStale: false,
        hasMissingValues: true,
        hasOutliers: false,
        completenessPct: 50,
        status: 'STALE',
        warnings: [],
      },
    },
    advancingPct: 52,
  });
  const fundingFactor = regimeNoFunding.factors.find((f) => f.name === 'Funding trung bình');
  assert.equal(fundingFactor?.value, 'Chưa có dữ liệu');
  assert.equal(fundingFactor?.status, 'TRUNG TÍNH');

  // 3) Volatility Forecast: < 4 candles returns empty series & 0 vols (no fallbackVol = 42)
  const emptyVol = buildQuantVolatilityForecast('BTCUSDT', candles.slice(0, 2), 'Binance');
  assert.equal(emptyVol.historicalSeries.length, 0);
  assert.equal(emptyVol.forecastSeries.length, 0);
  assert.equal(emptyVol.currentVolPct, 0);
  assert.equal(emptyVol.avgForecastVolPct, 0);
  const safeMerged = mergeAiVolatilityAdjustments(emptyVol, {
    hourlyForecastVolPct: Array.from({ length: 24 }, () => 50),
  });
  assert.equal(safeMerged.forecastSeries.length, 0);

  // 4) On-Chain fallback: unavailable state reports dataAvailable=false and zero ratios (no 1.00x / 50%)
  const fallbackOnChain = buildFallbackOnChainSummary(null, null);
  assert.equal(fallbackOnChain.dataAvailable, false);
  assert.equal(fallbackOnChain.exchangeFlowRatio, 0);
  assert.equal(fallbackOnChain.outflowDemandPct, 0);
  assert.equal(fallbackOnChain.inflowSupplyPct, 0);

  // 5) Sentiment & Alpha Confluence: missing feeds report N/A without crashing or scoring fallback On-Chain as live
  const sent = buildQuantMarketSentimentBaseline({
    global: null,
    btcTicker: {
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      exchange: 'Binance',
      price: 60000,
      priceChange24hPct: 1.2,
      high24h: 61000,
      low24h: 59000,
      volume24hQuote: 1_000_000_000,
      volume24hBase: 16666,
    },
    ethTicker: null,
    advancingPct: 55,
    scannerRows: [],
    news: [],
  });
  assert.equal(sent.officialFearGreedValue, null);
  assert.equal(sent.officialFearGreedLabel, 'Chưa có dữ liệu');
  assert.ok(sent.pillars.find((p) => p.id === 'market_breadth')?.signalVi.includes('AltScore N/A'));
  assert.ok(sent.pillars.find((p) => p.id === 'majors_momentum')?.signalVi.includes('RSI TB N/A'));
  assert.ok(sent.pillars.find((p) => p.id === 'derivatives_crowding')?.signalVi.includes('FR N/A'));

  const alpha = computeNexusAlphaCommand({
    global: null,
    regime: null,
    dataQuality: null,
    advancingPct: 55,
    scannerRows: [],
    onChain: fallbackOnChain,
  });
  assert.equal(alpha.pillars.find((p) => p.key === 'onchain')?.signalVi, 'Chưa kết nối On-chain');
});







