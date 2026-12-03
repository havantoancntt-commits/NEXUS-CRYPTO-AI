import { calcATR, calcBollingerBands, calcEMA, calcRSI } from './quant';
import {
  BacktestConfig,
  BacktestResult,
  BacktestStrategyType,
  BacktestTrade,
  MonteCarloRiskSummary,
  OHLCV,
  Timeframe,
  WalkForwardValidation,
} from './types';

const BAR_HOURS_MAP: Record<Timeframe, number> = {
  '1m': 1 / 60,
  '5m': 5 / 60,
  '15m': 0.25,
  '30m': 0.5,
  '1h': 1,
  '4h': 4,
  '1d': 24,
  '1w': 168,
};

const ALL_STRATEGIES: BacktestStrategyType[] = [
  'Trend Following',
  'Breakout',
  'Mean Reversion',
  'Momentum',
  'Multi-Timeframe Confluence',
];

function computeWalkForwardValidation(trades: BacktestTrade[]): WalkForwardValidation | undefined {
  if (trades.length < 5) return undefined;
  const splitIdx = Math.max(2, Math.floor(trades.length * 0.6));
  const inSample = trades.slice(0, splitIdx);
  const outSample = trades.slice(splitIdx);
  if (outSample.length === 0) return undefined;

  const isWins = inSample.filter((t) => t.pnlUsd > 0).length;
  const oosWins = outSample.filter((t) => t.pnlUsd > 0).length;
  const inSampleWinRatePct = Number(((isWins / inSample.length) * 100).toFixed(1));
  const outOfSampleWinRatePct = Number(((oosWins / outSample.length) * 100).toFixed(1));

  const inSampleExpectancyR = Number(
    (inSample.reduce((a, b) => a + b.rMultiple, 0) / inSample.length).toFixed(2)
  );
  const outOfSampleExpectancyR = Number(
    (outSample.reduce((a, b) => a + b.rMultiple, 0) / outSample.length).toFixed(2)
  );

  const degradationPct = Number((inSampleWinRatePct - outOfSampleWinRatePct).toFixed(1));
  const robustnessVerdict: WalkForwardValidation['robustnessVerdict'] =
    outOfSampleExpectancyR >= 0 && degradationPct <= 12
      ? 'BỀN VỮNG'
      : degradationPct <= 25
      ? 'SUY GIẢM NHẸ'
      : 'NGUY CƠ OVERFIT';

  return {
    inSampleTrades: inSample.length,
    outOfSampleTrades: outSample.length,
    inSampleWinRatePct,
    outOfSampleWinRatePct,
    inSampleExpectancyR,
    outOfSampleExpectancyR,
    degradationPct,
    robustnessVerdict,
  };
}

function computeRiskOfRuinPct(
  winRateFrac: number,
  avgWinR: number,
  riskPerTradePct: number
): number {
  const lossRateFrac = 1 - winRateFrac;
  const edge = winRateFrac * Math.max(0.1, avgWinR) - lossRateFrac;
  if (edge <= 0) return 100;
  const riskFrac = Math.min(0.2, Math.max(0.002, riskPerTradePct / 100));
  const capitalUnits = Math.max(5, Math.round(0.5 / riskFrac));
  const ratio = Math.max(0, Math.min(0.999, (1 - edge) / (1 + edge)));
  const ror = Math.pow(ratio, capitalUnits) * 100;
  return Number(Math.min(100, Math.max(0, ror)).toFixed(2));
}

function computeMonteCarloRisk(
  trades: BacktestTrade[],
  initialCapital: number,
  riskPerTradePct: number
): MonteCarloRiskSummary | undefined {
  if (trades.length < 4 || initialCapital <= 0) return undefined;

  const simulations = 2000;
  const returnsPct: number[] = [];
  const maxDrawdowns: number[] = [];
  let profitableRuns = 0;
  let median1000 = 0;

  let seed = 1337 + trades.length * 97;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const rMults = trades.map((t) => t.rMultiple);
  const riskFrac = Math.min(0.1, Math.max(0.002, riskPerTradePct / 100));

  for (let s = 0; s < simulations; s++) {
    let eq = initialCapital;
    let peak = eq;
    let maxDD = 0;

    for (let k = 0; k < rMults.length; k++) {
      const idx = Math.min(rMults.length - 1, Math.floor(nextRand() * rMults.length));
      const r = rMults[idx];
      eq = Math.max(1, eq + eq * riskFrac * r);
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDD) maxDD = dd;
    }

    const totalRet = ((eq - initialCapital) / initialCapital) * 100;
    returnsPct.push(totalRet);
    maxDrawdowns.push(maxDD);
    if (totalRet > 0) profitableRuns++;

    if (s === 999) {
      const halfSorted = [...returnsPct].sort((a, b) => a - b);
      median1000 = halfSorted[Math.floor(halfSorted.length * 0.5)] ?? 0;
    }
  }

  returnsPct.sort((a, b) => a - b);
  maxDrawdowns.sort((a, b) => a - b);

  const pickPct = (arr: number[], q: number) =>
    Number(arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * q)))].toFixed(2));

  const median2000 = pickPct(returnsPct, 0.5);

  return {
    simulations,
    p05ReturnPct: pickPct(returnsPct, 0.05),
    medianReturnPct: median2000,
    p95ReturnPct: pickPct(returnsPct, 0.95),
    p95MaxDrawdownPct: pickPct(maxDrawdowns, 0.95),
    profitProbabilityPct: Number(((profitableRuns / simulations) * 100).toFixed(1)),
    convergenceDeltaPct: Number(Math.abs(median2000 - median1000).toFixed(2)),
  };
}

function runBacktestCore(
  candles: OHLCV[],
  config: BacktestConfig,
  precomputed?: {
    closes: number[];
    ema9: number[];
    ema21: number[];
    ema50: number[];
    rsi14: number[];
    atr14: number[];
    bb: ReturnType<typeof calcBollingerBands>;
  }
): BacktestResult {
  const auditWarnings: string[] = [];
  if (candles.length < 60) {
    auditWarnings.push('Số lượng nến lịch sử dưới 60 — kết quả chưa đủ ý nghĩa thống kê.');
  }
  if (config.feePct < 0.02) {
    auditWarnings.push('Phí giao dịch thiết lập thấp (< 0.02%), có thể lạc quan hơn thực tế.');
  }

  const closes = precomputed?.closes ?? candles.map((c) => c.close);
  const ema9 = precomputed?.ema9 ?? calcEMA(closes, 9);
  const ema21 = precomputed?.ema21 ?? calcEMA(closes, 21);
  const ema50 = precomputed?.ema50 ?? calcEMA(closes, 50);
  const rsi14 = precomputed?.rsi14 ?? calcRSI(closes, 14);
  const atr14 = precomputed?.atr14 ?? calcATR(candles, 14);
  const bb = precomputed?.bb ?? calcBollingerBands(closes, 20, 2);

  const barHours = BAR_HOURS_MAP[config.timeframe] || 1;
  const barsPer8h = 8 / barHours;
  const leverage = Math.min(25, Math.max(1, config.leverage ?? 1));
  const spreadBps = Math.max(0, config.spreadBps ?? 0);

  let equity = config.initialCapital;
  let peakEquity = equity;
  let maxDrawdownPct = 0;
  let totalFeesPaidUsd = 0;
  let fundingPaidUsd = 0;
  let sameBarCollisionCount = 0;
  let liquidationsCount = 0;
  let barsInPosition = 0;
  let closedBarsTotal = 0;

  const trades: BacktestTrade[] = [];
  const equityCurve: Array<{ time: number; equity: number; drawdownPct: number }> = [];

  interface OpenPos {
    side: 'LONG' | 'SHORT';
    entryTime: number;
    entryPrice: number;
    qty: number;
    stopLoss: number;
    takeProfit: number;
    liquidationPrice: number;
    riskUsd: number;
    barsHeld: number;
    entryFeeUsd: number;
  }

  let openPos: OpenPos | null = null;
  const execCostMult = (config.slippageBps + spreadBps * 0.5) / 10000;
  const feeMult = config.feePct / 100;

  const warmup = Math.min(52, Math.max(22, Math.floor(candles.length * 0.15)));

  for (let i = warmup; i < candles.length - 1; i++) {
    const bar = candles[i];
    const nextBar = candles[i + 1];

    // 1. Evaluate open position intrabar (Liquidation -> SL -> TP conservative precedence)
    if (openPos) {
      barsInPosition++;
      openPos.barsHeld++;
      let exitPrice: number | null = null;
      let exitReason: BacktestTrade['exitReason'] | null = null;

      if (openPos.side === 'LONG') {
        const hitLiq = leverage > 1 && bar.low <= openPos.liquidationPrice;
        const hitSl = bar.low <= openPos.stopLoss;
        const hitTp = bar.high >= openPos.takeProfit;
        if (hitSl && hitTp) sameBarCollisionCount++;
        if (hitLiq) {
          exitPrice = openPos.liquidationPrice * (1 - execCostMult);
          exitReason = 'LIQUIDATION';
          liquidationsCount++;
        } else if (hitSl) {
          exitPrice = openPos.stopLoss * (1 - execCostMult);
          exitReason = 'SL';
        } else if (hitTp) {
          exitPrice = openPos.takeProfit * (1 - execCostMult);
          exitReason = 'TP';
        }
      } else {
        const hitLiq = leverage > 1 && bar.high >= openPos.liquidationPrice;
        const hitSl = bar.high >= openPos.stopLoss;
        const hitTp = bar.low <= openPos.takeProfit;
        if (hitSl && hitTp) sameBarCollisionCount++;
        if (hitLiq) {
          exitPrice = openPos.liquidationPrice * (1 + execCostMult);
          exitReason = 'LIQUIDATION';
          liquidationsCount++;
        } else if (hitSl) {
          exitPrice = openPos.stopLoss * (1 + execCostMult);
          exitReason = 'SL';
        } else if (hitTp) {
          exitPrice = openPos.takeProfit * (1 + execCostMult);
          exitReason = 'TP';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const grossPnl =
          openPos.side === 'LONG'
            ? (exitPrice - openPos.entryPrice) * openPos.qty
            : (openPos.entryPrice - exitPrice) * openPos.qty;

        const exitFee = exitPrice * openPos.qty * feeMult;
        // Signed funding: +rate costs LONG & credits SHORT; -rate credits LONG & costs SHORT
        const fundingPeriods = openPos.barsHeld / barsPer8h;
        const signedFundingCost =
          openPos.entryPrice *
          openPos.qty *
          (config.fundingRatePer8hPct / 100) *
          fundingPeriods *
          (openPos.side === 'LONG' ? 1 : -1);

        const equityDelta = grossPnl - exitFee - signedFundingCost;
        const netPnl = equityDelta - openPos.entryFeeUsd;
        totalFeesPaidUsd += exitFee;
        fundingPaidUsd += signedFundingCost;
        equity += equityDelta;
        closedBarsTotal += openPos.barsHeld;

        const notional = openPos.entryPrice * openPos.qty;
        const pnlPct = notional > 0 ? (netPnl / notional) * 100 : 0;
        const rMultiple = openPos.riskUsd > 0 ? netPnl / openPos.riskUsd : 0;

        trades.push({
          entryTime: openPos.entryTime,
          exitTime: bar.time,
          side: openPos.side,
          entryPrice: openPos.entryPrice,
          exitPrice,
          pnlUsd: Number(netPnl.toFixed(2)),
          pnlPct: Number(pnlPct.toFixed(2)),
          rMultiple: Number(rMultiple.toFixed(2)),
          exitReason,
        });
        openPos = null;
      }
    }

    // 2. Track equity & drawdown curve
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    equityCurve.push({ time: bar.time, equity: Number(equity.toFixed(2)), drawdownPct: Number(ddPct.toFixed(2)) });

    // 3. Check new entry signal using ONLY data up to index i (zero look-ahead)
    if (!openPos && equity > 10 && Number.isFinite(atr14[i]) && atr14[i] > 0) {
      const c = closes[i];
      const prevC = closes[i - 1];
      const e9 = ema9[i];
      const e21 = ema21[i];
      const e50 = ema50[i];
      const rsi = rsi14[i];
      const atr = atr14[i];

      let signalSide: 'LONG' | 'SHORT' | null = null;

      if (config.strategy === 'Trend Following') {
        if (e9 > e21 && e21 > e50 && c > e21 && rsi > 50 && rsi < 72) signalSide = 'LONG';
        else if (config.allowShort && e9 < e21 && e21 < e50 && c < e21 && rsi < 50 && rsi > 28) signalSide = 'SHORT';
      } else if (config.strategy === 'Breakout') {
        const high20 = Math.max(...candles.slice(i - 20, i).map((k) => k.high));
        const low20 = Math.min(...candles.slice(i - 20, i).map((k) => k.low));
        if (c > high20 && prevC <= high20 && rsi > 52) signalSide = 'LONG';
        else if (config.allowShort && c < low20 && prevC >= low20 && rsi < 48) signalSide = 'SHORT';
      } else if (config.strategy === 'Mean Reversion') {
        if (Number.isFinite(bb.lower[i]) && c < bb.lower[i] && rsi < 33) signalSide = 'LONG';
        else if (config.allowShort && Number.isFinite(bb.upper[i]) && c > bb.upper[i] && rsi > 67) signalSide = 'SHORT';
      } else if (config.strategy === 'Momentum') {
        const mom = (c - closes[i - 5]) / closes[i - 5];
        if (mom > 0.015 && rsi > 56 && rsi < 75 && c > e21) signalSide = 'LONG';
        else if (config.allowShort && mom < -0.015 && rsi < 44 && rsi > 25 && c < e21) signalSide = 'SHORT';
      } else {
        if (c > e50 && e9 > e21 && rsi >= 48 && rsi <= 68) signalSide = 'LONG';
        else if (config.allowShort && c < e50 && e9 < e21 && rsi <= 52 && rsi >= 32) signalSide = 'SHORT';
      }

      if (signalSide) {
        const rawOpen = nextBar.open;
        const entryPrice = signalSide === 'LONG' ? rawOpen * (1 + execCostMult) : rawOpen * (1 - execCostMult);
        const slDist = atr * config.stopLossAtrMult;
        const stopLoss = signalSide === 'LONG' ? entryPrice - slDist : entryPrice + slDist;
        const takeProfit =
          signalSide === 'LONG'
            ? entryPrice + slDist * config.takeProfitRR
            : entryPrice - slDist * config.takeProfitRR;
        const liquidationPrice =
          leverage > 1
            ? signalSide === 'LONG'
              ? entryPrice * Math.max(0.01, 1 - 0.92 / leverage)
              : entryPrice * (1 + 0.92 / leverage)
            : 0;

        const riskUsd = equity * (config.riskPerTradePct / 100);
        const maxCapMultiplier = Math.max(2, leverage);
        const qty = slDist > 0 ? Math.min((equity * maxCapMultiplier) / entryPrice, riskUsd / slDist) : 0;
        if (qty > 0) {
          const entryFee = entryPrice * qty * feeMult;
          equity -= entryFee;
          totalFeesPaidUsd += entryFee;
          openPos = {
            side: signalSide,
            entryTime: nextBar.time,
            entryPrice,
            qty,
            stopLoss,
            takeProfit,
            liquidationPrice,
            riskUsd,
            barsHeld: 0,
            entryFeeUsd: entryFee,
          };
        }
      }
    }
  }

  // Close remaining position at last candle close
  if (openPos && candles.length > 0) {
    const lastBar = candles[candles.length - 1];
    const exitPrice =
      openPos.side === 'LONG' ? lastBar.close * (1 - execCostMult) : lastBar.close * (1 + execCostMult);
    const grossPnl =
      openPos.side === 'LONG'
        ? (exitPrice - openPos.entryPrice) * openPos.qty
        : (openPos.entryPrice - exitPrice) * openPos.qty;
    const exitFee = exitPrice * openPos.qty * feeMult;
    const fundingPeriods = openPos.barsHeld / barsPer8h;
    const signedFundingCost =
      openPos.entryPrice *
      openPos.qty *
      (config.fundingRatePer8hPct / 100) *
      fundingPeriods *
      (openPos.side === 'LONG' ? 1 : -1);
    const equityDelta = grossPnl - exitFee - signedFundingCost;
    const netPnl = equityDelta - openPos.entryFeeUsd;
    totalFeesPaidUsd += exitFee;
    fundingPaidUsd += signedFundingCost;
    equity += equityDelta;
    closedBarsTotal += openPos.barsHeld;
    const notional = openPos.entryPrice * openPos.qty;
    trades.push({
      entryTime: openPos.entryTime,
      exitTime: lastBar.time,
      side: openPos.side,
      entryPrice: openPos.entryPrice,
      exitPrice,
      pnlUsd: Number(netPnl.toFixed(2)),
      pnlPct: notional > 0 ? Number(((netPnl / notional) * 100).toFixed(2)) : 0,
      rMultiple: openPos.riskUsd > 0 ? Number((netPnl / openPos.riskUsd).toFixed(2)) : 0,
      exitReason: 'END_OF_DATA',
    });
    if (equity > peakEquity) peakEquity = equity;
    const endDdPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (endDdPct > maxDrawdownPct) maxDrawdownPct = endDdPct;
    equityCurve.push({
      time: lastBar.time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(endDdPct.toFixed(2)),
    });
  }

  if (sameBarCollisionCount > 0) {
    auditWarnings.push(
      `Có ${sameBarCollisionCount} nến chạm cả SL và TP trong cùng 1 bar — hệ thống bảo thủ tính SL trước.`
    );
  }
  if (liquidationsCount > 0) {
    auditWarnings.push(`Phát hiện ${liquidationsCount} lệnh bị thanh lý (Liquidation) ở đòn bẩy ${leverage}x.`);
  }

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossWin = wins.reduce((a, b) => a + b.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b.pnlUsd, 0));

  const longTradesList = trades.filter((t) => t.side === 'LONG');
  const shortTradesList = trades.filter((t) => t.side === 'SHORT');

  let maxConsecLosses = 0;
  let curConsec = 0;
  for (const t of trades) {
    if (t.pnlUsd <= 0) {
      curConsec++;
      if (curConsec > maxConsecLosses) maxConsecLosses = curConsec;
    } else {
      curConsec = 0;
    }
  }

  const tradeReturns = trades.map((t) => t.pnlPct / 100);
  const avgTradeRet = tradeReturns.length > 0 ? tradeReturns.reduce((a, b) => a + b, 0) / tradeReturns.length : 0;
  const stdTradeRet =
    tradeReturns.length > 1
      ? Math.sqrt(tradeReturns.reduce((a, b) => a + Math.pow(b - avgTradeRet, 2), 0) / (tradeReturns.length - 1))
      : 0;
  const downTradeRets = tradeReturns.filter((r) => r < 0);
  const downStd =
    downTradeRets.length > 1
      ? Math.sqrt(downTradeRets.reduce((a, b) => a + b * b, 0) / downTradeRets.length)
      : stdTradeRet;

  const sharpeRatio = stdTradeRet > 0 ? Number(((avgTradeRet / stdTradeRet) * Math.sqrt(trades.length)).toFixed(2)) : 0;
  const sortinoRatio = downStd > 0 ? Number(((avgTradeRet / downStd) * Math.sqrt(trades.length)).toFixed(2)) : 0;

  if (trades.length < 30) {
    auditWarnings.push(`Cỡ mẫu chỉ có ${trades.length} lệnh (< 30 lệnh) — chưa đủ độ tin cậy để kết luận hiệu quả dài hạn.`);
  }

  const netReturnUsd = equity - config.initialCapital;
  const totalReturnPct = config.initialCapital > 0 ? (netReturnUsd / config.initialCapital) * 100 : 0;
  const startTime = candles[0]?.time ?? 0;
  const endTime = candles[candles.length - 1]?.time ?? 0;
  const spanDays = Math.max(1, (endTime - startTime) / 86_400_000);
  const annualizedReturnPct = totalReturnPct * (365 / spanDays);
  const calmarRatio =
    maxDrawdownPct > 0 ? Number((annualizedReturnPct / maxDrawdownPct).toFixed(2)) : 0;

  const winRatePct = trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(1)) : 0;
  const avgWinR =
    wins.length > 0
      ? wins.reduce((a, b) => a + Math.max(0.1, b.rMultiple), 0) / wins.length
      : config.takeProfitRR;
  const riskOfRuinPct =
    trades.length >= 3 ? computeRiskOfRuinPct(winRatePct / 100, avgWinR, config.riskPerTradePct) : 0;
  const avgHoldingHours =
    trades.length > 0 ? Number(((closedBarsTotal / trades.length) * barHours).toFixed(1)) : 0;

  const walkForward = computeWalkForwardValidation(trades);
  const monteCarlo = computeMonteCarloRisk(trades, config.initialCapital, config.riskPerTradePct);
  if (walkForward?.robustnessVerdict === 'NGUY CƠ OVERFIT') {
    auditWarnings.push(
      `Walk-Forward Out-of-Sample suy giảm ${walkForward.degradationPct}% win rate — chiến lược có dấu hiệu nhạy cảm với giai đoạn mẫu.`
    );
  }

  return {
    config,
    candleCount: candles.length,
    startTime,
    endTime,
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    netReturnUsd: Number(netReturnUsd.toFixed(2)),
    finalCapital: Number(equity.toFixed(2)),
    winRatePct,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0,
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    avgWinPct: wins.length > 0 ? Number((wins.reduce((a, b) => a + b.pnlPct, 0) / wins.length).toFixed(2)) : 0,
    avgLossPct: losses.length > 0 ? Number((losses.reduce((a, b) => a + b.pnlPct, 0) / losses.length).toFixed(2)) : 0,
    expectancyR: trades.length > 0 ? Number((trades.reduce((a, b) => a + b.rMultiple, 0) / trades.length).toFixed(2)) : 0,
    totalTrades: trades.length,
    longTrades: longTradesList.length,
    longWinRatePct:
      longTradesList.length > 0
        ? Number(((longTradesList.filter((t) => t.pnlUsd > 0).length / longTradesList.length) * 100).toFixed(1))
        : 0,
    shortTrades: shortTradesList.length,
    shortWinRatePct:
      shortTradesList.length > 0
        ? Number(((shortTradesList.filter((t) => t.pnlUsd > 0).length / shortTradesList.length) * 100).toFixed(1))
        : 0,
    maxConsecutiveLosses: maxConsecLosses,
    exposurePct: candles.length > 0 ? Number(((barsInPosition / candles.length) * 100).toFixed(1)) : 0,
    totalFeesPaidUsd: Number(totalFeesPaidUsd.toFixed(2)),
    fundingPaidUsd: Number(fundingPaidUsd.toFixed(2)),
    sameBarCollisionCount,
    liquidationsCount,
    equityCurve,
    trades,
    auditWarnings,
    walkForward,
    monteCarlo,
    riskOfRuinPct,
    avgHoldingHours,
  };
}

/**
 * Zero-look-ahead-bias bar-by-bar backtest engine with timeframe-scaled signed funding,
 * spread + slippage costs, leverage liquidation guards, Walk-Forward validation,
 * 2000-run Monte Carlo with convergence check, Calmar Ratio, and same-bar tie disclosure.
 */
export function runBacktest(candles: OHLCV[], config: BacktestConfig): BacktestResult {
  const closes = candles.map((c) => c.close);
  const precomputed = {
    closes,
    ema9: calcEMA(closes, 9),
    ema21: calcEMA(closes, 21),
    ema50: calcEMA(closes, 50),
    rsi14: calcRSI(closes, 14),
    atr14: calcATR(candles, 14),
    bb: calcBollingerBands(closes, 20, 2),
  };

  const base = runBacktestCore(candles, config, precomputed);

  const slGrid = Array.from(
    new Set([
      Number(Math.max(0.8, config.stopLossAtrMult * 0.75).toFixed(1)),
      Number(config.stopLossAtrMult.toFixed(1)),
      Number(Math.min(4.5, config.stopLossAtrMult * 1.35).toFixed(1)),
    ])
  );
  const rrGrid = Array.from(
    new Set([
      Number(Math.max(1.2, config.takeProfitRR * 0.75).toFixed(1)),
      Number(config.takeProfitRR.toFixed(1)),
      Number(Math.min(5.0, config.takeProfitRR * 1.3).toFixed(1)),
    ])
  );

  const parameterSensitivity: NonNullable<BacktestResult['parameterSensitivity']> = [];
  for (const slMult of slGrid) {
    for (const rr of rrGrid) {
      if (slMult === Number(config.stopLossAtrMult.toFixed(1)) && rr === Number(config.takeProfitRR.toFixed(1))) {
        parameterSensitivity.push({
          stopLossAtrMult: slMult,
          takeProfitRR: rr,
          totalReturnPct: base.totalReturnPct,
          profitFactor: base.profitFactor,
          maxDrawdownPct: base.maxDrawdownPct,
          totalTrades: base.totalTrades,
        });
      } else {
        const sub = runBacktestCore(candles, { ...config, stopLossAtrMult: slMult, takeProfitRR: rr }, precomputed);
        parameterSensitivity.push({
          stopLossAtrMult: slMult,
          takeProfitRR: rr,
          totalReturnPct: sub.totalReturnPct,
          profitFactor: sub.profitFactor,
          maxDrawdownPct: sub.maxDrawdownPct,
          totalTrades: sub.totalTrades,
        });
      }
    }
  }

  const strategyComparison: NonNullable<BacktestResult['strategyComparison']> = ALL_STRATEGIES.map((strategy) => {
    const res =
      strategy === config.strategy
        ? base
        : runBacktestCore(candles, { ...config, strategy }, precomputed);
    return {
      strategy,
      totalTrades: res.totalTrades,
      winRatePct: res.winRatePct,
      totalReturnPct: res.totalReturnPct,
      profitFactor: res.profitFactor,
      maxDrawdownPct: res.maxDrawdownPct,
      sharpeRatio: res.sharpeRatio,
    };
  });

  return {
    ...base,
    parameterSensitivity,
    strategyComparison,
  };
}
