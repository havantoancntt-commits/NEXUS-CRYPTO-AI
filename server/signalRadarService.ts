import { applyLiveTickToCandles } from '../src/engine/candlestick';
import { computeCvdAndLiquidationMap } from '../src/engine/cvdLiquidation';
import { splitClosedAndLiveCandle } from '../src/engine/dataIntegrity';
import {
  evaluateCoinQuality,
  isTickerEligibleForInstitutionalScan,
} from '../src/engine/junkFilter';
import {
  analyzeLiquidityAndSMC,
  analyzeQuantMetrics,
  analyzeTechnicals,
} from '../src/engine/quant';
import {
  buildLiveRadarSummary,
  scoreAndRankRadarCandidate,
} from '../src/engine/signalRadar';
import { buildDeterministicSignal } from '../src/engine/signals';
import {
  CoinQualityAssessment,
  LiveSignalRadarResponse,
  MacroContextSummary,
  MarketTicker,
  OHLCV,
  RadarSignalCandidate,
  Timeframe,
} from '../src/engine/types';
import { getAllLiveTicks } from './liveStream';
import { fetchMacroContext } from './macroService';
import { evaluateSymbolMicrostructure } from './microstructureService';
import {
  fetchAllTickers,
  fetchGlobalOverview,
  fetchKlines,
  fetchMarketCapDirectory,
  fetchOrderBookAndDerivatives,
  fetchPerpKlines,
} from './marketService';
import { getSignalCalibrationStats, pushAlertWithCooldown } from './storage';

const CORE_RADAR_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

const radarCache = new Map<Timeframe, LiveSignalRadarResponse>();
const radarInFlight = new Map<Timeframe, Promise<LiveSignalRadarResponse>>();

function resolveHigherTimeframe(tf: Timeframe): Timeframe {
  if (tf === '1m' || tf === '5m') return '15m';
  if (tf === '15m' || tf === '30m') return '1h';
  if (tf === '1h') return '4h';
  return '1d';
}

function normalizeLookupBase(baseAsset: string): string {
  return baseAsset.toUpperCase().trim().replace(/^(10000|1000|1M)/, '');
}

export async function buildLiveSignalRadar(
  timeframe: Timeframe = '1h',
  forceRefresh = false
): Promise<LiveSignalRadarResponse> {
  const allowed: Timeframe[] = ['15m', '1h', '4h'];
  const safeTf: Timeframe = allowed.includes(timeframe) ? timeframe : '1h';
  const cached = radarCache.get(safeTf);
  const age = cached ? Date.now() - cached.generatedAt : Infinity;

  if (!forceRefresh && cached && age <= 20_000) {
    return cached;
  }

  if (!forceRefresh && cached && age <= 90_000) {
    if (!radarInFlight.has(safeTf)) {
      void runLiveRadarScan(safeTf).catch(() => undefined);
    }
    return cached;
  }

  const existingFlight = radarInFlight.get(safeTf);
  if (existingFlight) return existingFlight;

  const promise = runLiveRadarScan(safeTf).finally(() => {
    radarInFlight.delete(safeTf);
  });
  radarInFlight.set(safeTf, promise);
  return promise;
}

async function runLiveRadarScan(timeframe: Timeframe): Promise<LiveSignalRadarResponse> {
  const t0 = Date.now();
  const higherTf = resolveHigherTimeframe(timeframe);

  const [{ tickers, quality: tickerQuality }, global, macroContext, btcBenchRes, marketCapDir] =
    await Promise.all([
      fetchAllTickers(),
      fetchGlobalOverview(),
      fetchMacroContext().catch(() => null as MacroContextSummary | null),
      fetchKlines('BTCUSDT', timeframe, 240).catch(() => null),
      fetchMarketCapDirectory().catch(() => null),
    ]);

  const marketCapDirAvailable = Boolean(marketCapDir && marketCapDir.size >= 40);
  const futuresFeedOnline = tickers.some(
    (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
  );

  const liveTicks = getAllLiveTicks();
  const tickerBySymbol = new Map<string, MarketTicker>();
  const preQualityBySymbol = new Map<string, CoinQualityAssessment>();
  const junkFilteredSymbols: string[] = [];

  for (const t of tickers) {
    const live = liveTicks.get(t.symbol);
    const syncedTicker: MarketTicker =
      live && live.price > 0
        ? {
            ...t,
            price: live.price,
            priceChange24hPct: live.priceChange24hPct,
            volume24hQuote: Math.max(t.volume24hQuote, live.volumeQuote),
          }
        : t;
    tickerBySymbol.set(t.symbol, syncedTicker);

    const capEntry =
      marketCapDir?.get(syncedTicker.baseAsset.toUpperCase()) ??
      marketCapDir?.get(normalizeLookupBase(syncedTicker.baseAsset));
    const qualityCheck = evaluateCoinQuality({
      ticker: syncedTicker,
      marketCapUsd: capEntry?.marketCapUsd,
      marketCapRank: capEntry?.marketCapRank,
      marketCapDirAvailable,
      futuresFeedOnline,
    });
    preQualityBySymbol.set(t.symbol, qualityCheck);
    if (!isTickerEligibleForInstitutionalScan(qualityCheck)) {
      junkFilteredSymbols.push(t.symbol);
    }
  }

  // Pick 4 core institutional pairs + 4 highest-liquidity momentum/volatility NON-JUNK pairs (8 pairs total)
  const selectedSymbols: string[] = [];
  for (const core of CORE_RADAR_SYMBOLS) {
    const q = preQualityBySymbol.get(core);
    if (tickerBySymbol.has(core) && !selectedSymbols.includes(core) && (!q || !q.isJunk)) {
      selectedSymbols.push(core);
    }
  }
  const extraCandidates = [...tickerBySymbol.values()]
    .filter((t) => {
      if (selectedSymbols.includes(t.symbol) || t.volume24hQuote < 15_000_000) return false;
      const q = preQualityBySymbol.get(t.symbol);
      return q ? isTickerEligibleForInstitutionalScan(q) : true;
    })
    .sort((a, b) => {
      const qa = preQualityBySymbol.get(a.symbol)?.score ?? 75;
      const qb = preQualityBySymbol.get(b.symbol)?.score ?? 75;
      const scoreA = Math.log10(Math.max(1e6, a.volume24hQuote)) * 4 + Math.abs(a.priceChange24hPct) + qa * 0.15;
      const scoreB = Math.log10(Math.max(1e6, b.volume24hQuote)) * 4 + Math.abs(b.priceChange24hPct) + qb * 0.15;
      return scoreB - scoreA;
    });
  for (const item of extraCandidates) {
    if (selectedSymbols.length >= 8) break;
    selectedSymbols.push(item.symbol);
  }

  const calStats = getSignalCalibrationStats({
    timeframe,
    modelVersion: 'NEXUS-QUANT-2.0',
  });
  const btcBenchmarkCandles = btcBenchRes?.candles;

  const evaluated = await Promise.allSettled(
    selectedSymbols.map(async (sym): Promise<RadarSignalCandidate | null> => {
      const baseTicker = tickerBySymbol.get(sym);
      if (!baseTicker || baseTicker.price <= 0) return null;

      const [klinesRes, higherRes, perpRes, deriv] = await Promise.all([
        fetchKlines(sym, timeframe, 240),
        fetchKlines(sym, higherTf, 240).catch(() => ({ candles: [] as OHLCV[] })),
        fetchPerpKlines(sym, timeframe, 72).catch(() => ({ candles: [] as OHLCV[], source: 'Không có Perp' })),
        fetchOrderBookAndDerivatives(sym, baseTicker.price).catch(() => ({
          orderBook: null,
          openInterestUsd: null,
          longShortRatio: null,
          takerBuySellRatio: null,
        })),
      ]);

      if (klinesRes.candles.length < 25) return null;

      const livePrice = liveTicks.get(sym)?.price || baseTicker.price;
      const syncedCandles = applyLiveTickToCandles(klinesRes.candles, livePrice, timeframe, Date.now(), 260);
      const syncedHigher =
        higherRes.candles.length >= 25
          ? applyLiveTickToCandles(higherRes.candles, livePrice, higherTf, Date.now(), 260)
          : undefined;

      const primarySplit = splitClosedAndLiveCandle(syncedCandles, timeframe);
      const higherSplit = syncedHigher ? splitClosedAndLiveCandle(syncedHigher, higherTf) : null;
      const analysisCandles = primarySplit.analysisCandles;
      const analysisHigher = higherSplit ? higherSplit.analysisCandles : undefined;

      const ticker: MarketTicker = {
        ...baseTicker,
        price: livePrice,
        openInterestUsd: deriv.openInterestUsd ?? baseTicker.openInterestUsd,
        longShortRatio: deriv.longShortRatio ?? baseTicker.longShortRatio,
        takerBuySellRatio: deriv.takerBuySellRatio ?? baseTicker.takerBuySellRatio,
        spreadPct: deriv.orderBook?.spreadPct ?? baseTicker.spreadPct,
      };

      const capEntry =
        marketCapDir?.get(ticker.baseAsset.toUpperCase()) ??
        marketCapDir?.get(normalizeLookupBase(ticker.baseAsset));
      const fullCoinQuality = evaluateCoinQuality({
        ticker,
        marketCapUsd: capEntry?.marketCapUsd,
        marketCapRank: capEntry?.marketCapRank,
        marketCapDirAvailable,
        candles: analysisCandles,
        orderBook: deriv.orderBook,
        futuresFeedOnline,
      });

      if (fullCoinQuality.isJunk) {
        junkFilteredSymbols.push(sym);
        return null;
      }

      const primaryTech = analyzeTechnicals(analysisCandles, timeframe);
      const higherTech = analysisHigher ? analyzeTechnicals(analysisHigher, higherTf) : undefined;
      const bench = sym === 'BTCUSDT' ? analysisCandles : btcBenchmarkCandles;
      const quant = analyzeQuantMetrics(analysisCandles, timeframe, bench);
      const liquidity = analyzeLiquidityAndSMC(analysisCandles);
      const cvdOverview = computeCvdAndLiquidationMap({
        spotCandles: analysisCandles,
        perpCandles: perpRes.candles,
        liquidity,
        currentPrice: livePrice,
        openInterestUsd: ticker.openInterestUsd,
        longShortRatio: ticker.longShortRatio,
        fundingRate: ticker.fundingRate,
        spotSource: klinesRes.quality.source,
        perpSource: perpRes.source,
      });

      const { microstructure, liquiditySweep } = evaluateSymbolMicrostructure({
        symbol: sym,
        orderBook: deriv.orderBook,
        currentPrice: livePrice,
        candles: analysisCandles,
        liquidity,
        cvdLiquidation: cvdOverview,
      });

      if (liquiditySweep.detected && liquiditySweep.strengthScore >= 68) {
        pushAlertWithCooldown(
          {
            id: `ALT-SWEEP-${sym}-${liquiditySweep.direction}-${Date.now().toString(36)}`,
            type: 'LIQUIDITY_SWEEP',
            priority: liquiditySweep.strengthScore >= 78 ? 'KHẨN CẤP' : 'CAO',
            symbol: sym,
            title:
              liquiditySweep.direction === 'BULLISH_REVERSAL'
                ? `Quét Thanh khoản Đáy (${sym} Stop-Hunt LONG)`
                : `Quét Thanh khoản Đỉnh (${sym} Stop-Hunt SHORT)`,
            message: liquiditySweep.verdictVi,
            timestamp: Date.now(),
            acknowledged: false,
            suggestedSide: liquiditySweep.direction === 'BULLISH_REVERSAL' ? 'LONG' : 'SHORT',
          },
          180_000
        );
      }

      const coinSpreadBps = ticker.crossExchangeSpreadBps ?? tickerQuality.crossExchangeSpreadBps ?? 0;
      const crossExchangeAnomaly = coinSpreadBps > 150;
      const isIntegrityVerified =
        klinesRes.quality.status !== 'ERROR' &&
        klinesRes.quality.status !== 'STALE' &&
        (klinesRes.quality.isIntegrityVerified ?? true) &&
        !crossExchangeAnomaly;

      const combinedQuality = {
        ...klinesRes.quality,
        completenessPct: Math.min(klinesRes.quality.completenessPct, tickerQuality.completenessPct),
        consensusExchanges: tickerQuality.consensusExchanges,
        crossExchangeSpreadBps: coinSpreadBps,
        integrityClassification: crossExchangeAnomaly
          ? ('CROSS_EXCHANGE_ANOMALY' as const)
          : klinesRes.quality.integrityClassification,
        isIntegrityVerified,
        streamMode: tickerQuality.streamMode,
        candleConfirmationStatus: primarySplit.candleConfirmationStatus,
      };

      const signal = buildDeterministicSignal({
        ticker,
        timeframe,
        primaryTech,
        higherTech,
        quant,
        liquidity,
        dataQuality: combinedQuality,
        fearGreedValue: global.fearGreedValue,
        macroContext,
        cvdLiquidation: cvdOverview,
        coinQuality: fullCoinQuality,
        microstructure,
        sweepSignal: liquiditySweep,
        candleCloseTime: primarySplit.lastClosedCandleTime,
        verifiedBacktestSample: calStats.sampleSize,
        verifiedBacktestWinRate: calStats.winRatePct,
        oosCalibration: calStats.oosCalibration,
      });

      return scoreAndRankRadarCandidate(signal, {
        cvdOverview,
        macro: macroContext,
      });
    })
  );

  const candidates: RadarSignalCandidate[] = [];
  for (const res of evaluated) {
    if (res.status === 'fulfilled' && res.value) {
      candidates.push(res.value);
    }
  }

  const dedupedJunk = [...new Set(junkFilteredSymbols)];
  const summary: LiveSignalRadarResponse = {
    ...buildLiveRadarSummary(
      timeframe,
      candidates,
      Date.now() - t0,
      macroContext,
      Date.now(),
      { count: dedupedJunk.length, symbols: dedupedJunk.slice(0, 10) }
    ),
    dataQuality: tickerQuality,
  };
  radarCache.set(timeframe, summary);
  return summary;
}
