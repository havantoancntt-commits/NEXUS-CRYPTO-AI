import { applyLiveTickToCandles } from '../src/engine/candlestick';
import { computePortfolioVarAndHedge } from '../src/engine/portfolioHedge';
import { assessSystemicRisk } from '../src/engine/systemicRisk';
import {
  MacroContextSummary,
  OHLCV,
  PortfolioVarHedgeAnalysis,
  Timeframe,
} from '../src/engine/types';
import { computeTopCoinsCorrelationMatrix } from './correlationService';
import { getAllLiveTicks } from './liveStream';
import { fetchMacroContext } from './macroService';
import { fetchAllTickers, fetchKlines } from './marketService';
import { getPaperAccountState, getPortfolioState } from './storage';

export interface BuildPortfolioHedgeOptions {
  userId?: string;
  hedgeRatioPct?: number;
  includePaperOrders?: boolean;
  timeframe?: Timeframe;
}

export async function buildPortfolioRiskAndHedgeReport(
  options: BuildPortfolioHedgeOptions = {}
): Promise<PortfolioVarHedgeAnalysis> {
  const includePaperOrders = options.includePaperOrders !== false;
  const tf: Timeframe = options.timeframe === '4h' ? '4h' : '1h';

  const { positions, accountEquityUsd } = getPortfolioState(options.userId);
  const paperAccount = getPaperAccountState(options.userId);

  const [{ tickers }, macroContext, correlationSummary] = await Promise.all([
    fetchAllTickers(),
    fetchMacroContext().catch(() => null as MacroContextSummary | null),
    computeTopCoinsCorrelationMatrix('7d', 8).catch(() => null),
  ]);

  const priceMap: Record<string, number> = {};
  for (const t of tickers) {
    priceMap[t.symbol] = t.price;
  }
  for (const [sym, tick] of getAllLiveTicks().entries()) {
    if (tick.price > 0) priceMap[sym] = tick.price;
  }

  const activeSymbols = new Set<string>(['BTCUSDT']);
  for (const p of positions) {
    if (p.symbol && p.quantity > 0) activeSymbols.add(p.symbol.toUpperCase());
  }
  if (includePaperOrders) {
    for (const o of paperAccount.orders) {
      if ((o.status === 'OPEN' || o.status === 'PARTIAL_TP1') && o.remainingQuantity > 0) {
        activeSymbols.add(o.symbol.toUpperCase());
      }
    }
  }

  const symbolList = [...activeSymbols].slice(0, 16);
  const klineResults = await Promise.allSettled(
    symbolList.map((sym) => fetchKlines(sym, tf, 96))
  );

  const candlesBySymbol: Record<string, OHLCV[]> = {};
  symbolList.forEach((sym, idx) => {
    const res = klineResults[idx];
    if (res.status === 'fulfilled' && res.value.candles.length > 0) {
      const livePx = priceMap[sym];
      candlesBySymbol[sym] =
        typeof livePx === 'number' && livePx > 0
          ? applyLiveTickToCandles(res.value.candles, livePx, tf)
          : res.value.candles;
    }
  });

  // Derive lightweight scanner rows from live tickers for proxy volatility fallback when klines unavailable
  const scannerRows = tickers.slice(0, 60).map((t) => {
    const rangePct = t.low24h > 0 ? ((t.high24h - t.low24h) / t.low24h) * 100 : 0;
    const liqScore = Math.max(
      15,
      Math.min(100, Math.round(Math.log10(Math.max(1e6, t.volume24hQuote)) * 12 - 60))
    );
    const trend1h: 'TĂNG' | 'GIẢM' | 'ĐI NGANG' =
      t.priceChange24hPct > 2.2 ? 'TĂNG' : t.priceChange24hPct < -2.2 ? 'GIẢM' : 'ĐI NGANG';
    return {
      ticker: t,
      trend1h,
      rsi14: 0,
      volatilityPct: Number(rangePct.toFixed(2)),
      breakoutScore: 0,
      momentumScore: 0,
      liquidityScore: liqScore,
      preliminaryBias: 'WAIT' as const,
      confidenceEstimate: 0,
      riskFlag: (rangePct > 11 ? 'CAO' : rangePct > 5.5 ? 'TRUNG BÌNH' : 'THẤP') as
        | 'THẤP'
        | 'TRUNG BÌNH'
        | 'CAO',
    };
  });

  const combinedEquity =
    positions.length > 0
      ? accountEquityUsd
      : Math.max(accountEquityUsd, paperAccount.balanceUsd);

  const systemicRiskScore = correlationSummary
    ? assessSystemicRisk(correlationSummary, [], positions, paperAccount.orders).systemicRiskScore
    : null;

  return computePortfolioVarAndHedge({
    positions,
    paperOrders: paperAccount.orders,
    priceMap,
    accountEquityUsd: combinedEquity,
    candlesBySymbol,
    scannerRows,
    macroContext,
    systemicRiskScore,
    overrideHedgeRatioPct: options.hedgeRatioPct,
    includePaperOrders,
    now: Date.now(),
  });
}
