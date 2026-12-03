import {
  HedgeOrderRecommendation,
  MacroContextSummary,
  OHLCV,
  PaperOrder,
  PortfolioAssetExposureBreakdown,
  PortfolioPosition,
  PortfolioStressScenario,
  PortfolioVarHedgeAnalysis,
  ScannerRow,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round(v: number, decimals = 2): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

function computeLogReturnsByTime(candles: OHLCV[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const cur = candles[i].close;
    if (prev > 0 && cur > 0 && Number.isFinite(prev) && Number.isFinite(cur)) {
      out.set(candles[i].time, Math.log(cur / prev));
    }
  }
  return out;
}

function inferBarsPerDay(candles: OHLCV[]): number {
  if (candles.length < 3) return 24;
  const diffs: number[] = [];
  for (let i = 1; i < Math.min(candles.length, 20); i++) {
    const dt = candles[i].time - candles[i - 1].time;
    if (dt > 0) diffs.push(dt);
  }
  if (diffs.length === 0) return 24;
  diffs.sort((a, b) => a - b);
  const medianDt = diffs[Math.floor(diffs.length / 2)];
  return clamp(86_400_000 / Math.max(60_000, medianDt), 1, 1440);
}

function quantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const pos = clamp(q, 0, 1) * (sortedAsc.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  const w = pos - lo;
  return sortedAsc[lo] * (1 - w) + sortedAsc[hi] * w;
}

export interface ComputePortfolioHedgeInput {
  positions: PortfolioPosition[];
  paperOrders?: PaperOrder[];
  priceMap: Record<string, number>;
  accountEquityUsd: number;
  candlesBySymbol?: Record<string, OHLCV[]>;
  scannerRows?: ScannerRow[];
  macroContext?: MacroContextSummary | null;
  systemicRiskScore?: number | null;
  overrideHedgeRatioPct?: number;
  includePaperOrders?: boolean;
  now?: number;
}

interface UnifiedExposureLeg {
  symbol: string;
  baseAsset: string;
  side: 'LONG' | 'SHORT';
  source: 'PORTFOLIO' | 'PAPER';
  quantity: number;
  price: number;
  notionalUsd: number;
  signedNotionalUsd: number;
}

export function computePortfolioVarAndHedge(
  input: ComputePortfolioHedgeInput
): PortfolioVarHedgeAnalysis {
  const {
    positions,
    paperOrders = [],
    priceMap,
    candlesBySymbol = {},
    scannerRows = [],
    macroContext = null,
    systemicRiskScore = null,
    overrideHedgeRatioPct,
    includePaperOrders = true,
    now = Date.now(),
  } = input;

  const accountEquityUsd = Math.max(100, Number(input.accountEquityUsd) || 10_000);
  const scannerBySymbol = new Map(scannerRows.map((r) => [r.ticker.symbol.toUpperCase(), r]));

  const legs: UnifiedExposureLeg[] = [];
  let portfolioLegsCount = 0;
  let paperLegsCount = 0;

  for (const p of positions) {
    const sym = p.symbol.toUpperCase();
    const live = priceMap[sym];
    const px = typeof live === 'number' && Number.isFinite(live) && live > 0 ? live : p.entryPrice;
    if (px <= 0 || p.quantity <= 0) continue;
    const notional = px * p.quantity;
    legs.push({
      symbol: sym,
      baseAsset: sym.replace(/USDT$|USD$/i, '') || sym,
      side: p.side,
      source: 'PORTFOLIO',
      quantity: p.quantity,
      price: px,
      notionalUsd: notional,
      signedNotionalUsd: p.side === 'LONG' ? notional : -notional,
    });
    portfolioLegsCount++;
  }

  if (includePaperOrders) {
    for (const o of paperOrders) {
      if (o.status !== 'OPEN' && o.status !== 'PARTIAL_TP1') continue;
      const sym = o.symbol.toUpperCase();
      const live = priceMap[sym];
      const px = typeof live === 'number' && Number.isFinite(live) && live > 0 ? live : o.markPrice || o.entryPrice;
      if (px <= 0 || o.remainingQuantity <= 0) continue;
      const notional = px * o.remainingQuantity;
      legs.push({
        symbol: sym,
        baseAsset: sym.replace(/USDT$|USD$/i, '') || sym,
        side: o.side,
        source: 'PAPER',
        quantity: o.remainingQuantity,
        price: px,
        notionalUsd: notional,
        signedNotionalUsd: o.side === 'LONG' ? notional : -notional,
      });
      paperLegsCount++;
    }
  }

  const btcCandles = candlesBySymbol['BTCUSDT'] ?? [];
  const btcReturnsMap = computeLogReturnsByTime(btcCandles);
  const btcTickerRow = scannerBySymbol.get('BTCUSDT');
  const btcPriceUsd =
    (typeof priceMap['BTCUSDT'] === 'number' && priceMap['BTCUSDT'] > 0
      ? priceMap['BTCUSDT']
      : btcCandles[btcCandles.length - 1]?.close) ??
    btcTickerRow?.ticker.price ??
    0;
  const btcDailyVolEst = Math.max(0.015, ((btcTickerRow?.volatilityPct ?? 3.2) / 100) * 0.72);

  // Compute OLS BTC-Beta and daily volatility per unique symbol
  const betaCache = new Map<string, { beta: number; source: 'OLS_KLINE' | 'SCANNER_PROXY'; dailyVolPct: number; returnsMap: Map<number, number> }>();
  const barsPerDay = inferBarsPerDay(btcCandles);

  const uniqueSymbols = [...new Set(legs.map((l) => l.symbol))];
  for (const sym of uniqueSymbols) {
    const assetCandles = candlesBySymbol[sym] ?? [];
    const returnsMap = computeLogReturnsByTime(assetCandles);

    if (sym === 'BTCUSDT') {
      const vals = Array.from(returnsMap.values());
      let barStd = btcDailyVolEst / Math.sqrt(barsPerDay);
      if (vals.length >= 12) {
        const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
        const v = vals.reduce((s, x) => s + (x - mean) ** 2, 0) / (vals.length - 1);
        barStd = Math.sqrt(Math.max(1e-10, v));
      }
      betaCache.set(sym, {
        beta: 1.0,
        source: returnsMap.size >= 12 ? 'OLS_KLINE' : 'SCANNER_PROXY',
        dailyVolPct: round(barStd * Math.sqrt(barsPerDay) * 100, 2),
        returnsMap,
      });
      continue;
    }

    // Align returns with BTCUSDT for exact OLS beta = Cov(asset, btc) / Var(btc)
    const pairs: Array<{ a: number; b: number }> = [];
    for (const [ts, ra] of returnsMap.entries()) {
      const rb = btcReturnsMap.get(ts);
      if (rb !== undefined) {
        pairs.push({ a: ra, b: rb });
      }
    }

    if (pairs.length >= 15) {
      const meanA = pairs.reduce((s, p) => s + p.a, 0) / pairs.length;
      const meanB = pairs.reduce((s, p) => s + p.b, 0) / pairs.length;
      let cov = 0;
      let varB = 0;
      let varA = 0;
      for (const p of pairs) {
        const da = p.a - meanA;
        const db = p.b - meanB;
        cov += da * db;
        varB += db * db;
        varA += da * da;
      }
      const rawBeta = varB > 1e-12 ? cov / varB : 1.0;
      const boundedBeta = clamp(round(rawBeta, 2), -1.5, 2.8);
      const assetBarStd = Math.sqrt(Math.max(1e-10, varA / (pairs.length - 1)));
      betaCache.set(sym, {
        beta: boundedBeta,
        source: 'OLS_KLINE',
        dailyVolPct: round(assetBarStd * Math.sqrt(inferBarsPerDay(assetCandles)) * 100, 2),
        returnsMap,
      });
    } else {
      const row = scannerBySymbol.get(sym);
      const volPct = row?.volatilityPct ?? 4.5;
      const impliedBeta = clamp(round((volPct / Math.max(1.8, btcTickerRow?.volatilityPct ?? 3.2)) * 0.85, 2), 0.35, 2.2);
      const dailyVolPct = round(Math.max(1.8, volPct * 0.72), 2);
      betaCache.set(sym, {
        beta: impliedBeta,
        source: 'SCANNER_PROXY',
        dailyVolPct,
        returnsMap,
      });
    }
  }

  let grossNotionalUsd = 0;
  let netDirectionalNotionalUsd = 0;
  let btcBetaNetExposureUsd = 0;

  const assetBreakdown: PortfolioAssetExposureBreakdown[] = legs.map((leg) => {
    const stats = betaCache.get(leg.symbol)!;
    const btcEq = leg.signedNotionalUsd * stats.beta;
    grossNotionalUsd += leg.notionalUsd;
    netDirectionalNotionalUsd += leg.signedNotionalUsd;
    btcBetaNetExposureUsd += btcEq;
    return {
      symbol: leg.symbol,
      baseAsset: leg.baseAsset,
      side: leg.side,
      source: leg.source,
      notionalUsd: round(leg.notionalUsd, 2),
      signedNotionalUsd: round(leg.signedNotionalUsd, 2),
      btcBeta: stats.beta,
      betaSource: stats.source,
      btcEquivalentUsd: round(btcEq, 2),
      assetDailyVolPct: stats.dailyVolPct,
    };
  });

  // Sort largest gross legs first
  assetBreakdown.sort((a, b) => b.notionalUsd - a.notionalUsd);

  // Build aligned empirical return timestamps across all legs (and BTC for post-hedge simulation)
  const allTimestamps = Array.from(btcReturnsMap.keys()).sort((a, b) => a - b);
  const portfolioBarPnls: number[] = [];
  const alignedBtcReturns: number[] = [];

  if (legs.length > 0 && allTimestamps.length >= 18) {
    for (const ts of allTimestamps) {
      const rBtc = btcReturnsMap.get(ts);
      if (rBtc === undefined) continue;
      let barPnl = 0;
      let validCount = 0;
      for (const leg of legs) {
        const stats = betaCache.get(leg.symbol)!;
        const rAsset = stats.returnsMap.get(ts);
        if (rAsset !== undefined) {
          barPnl += leg.signedNotionalUsd * rAsset;
          validCount++;
        } else {
          // Beta projection on missing single bar timestamp
          barPnl += leg.signedNotionalUsd * (stats.beta * rBtc);
        }
      }
      if (validCount > 0 || btcReturnsMap.size >= 18) {
        portfolioBarPnls.push(barPnl);
        alignedBtcReturns.push(rBtc);
      }
    }
  }

  let dailyVar95Usd = 0;
  let dailyVar99Usd = 0;
  let dailyCvar95Usd = 0;
  let portfolioAnnualizedVolPct = 0;
  let varMethod: PortfolioVarHedgeAnalysis['varMethod'] = 'PARAMETRIC_VARIANCE';
  const sampleBarsCount = portfolioBarPnls.length;

  const computeEmpiricalVarFromBarPnls = (barPnls: number[], scaleBarsPerDay: number) => {
    const lossesDesc = barPnls.map((p) => -p).sort((a, b) => a - b); // ascending loss
    const sqrtDay = Math.sqrt(scaleBarsPerDay);
    const meanPnl = barPnls.reduce((s, p) => s + p, 0) / barPnls.length;
    const varPnl =
      barPnls.reduce((s, p) => s + (p - meanPnl) ** 2, 0) / Math.max(1, barPnls.length - 1);
    const barStdUsd = Math.sqrt(Math.max(0, varPnl));

    const q95 = Math.max(0, quantile(lossesDesc, 0.95) * sqrtDay);
    const q99 = Math.max(q95, quantile(lossesDesc, 0.99) * sqrtDay);

    const tailStart = Math.max(0, Math.floor(lossesDesc.length * 0.95));
    const tailSlice = lossesDesc.slice(tailStart);
    const tailMean =
      tailSlice.length > 0
        ? (tailSlice.reduce((s, l) => s + l, 0) / tailSlice.length) * sqrtDay
        : q95;
    const cvar95 = Math.max(q95, tailMean);
    const annVolPct =
      accountEquityUsd > 0 ? ((barStdUsd * Math.sqrt(scaleBarsPerDay * 365)) / accountEquityUsd) * 100 : 0;

    return { q95, q99, cvar95, annVolPct };
  };

  if (legs.length > 0 && portfolioBarPnls.length >= 20) {
    varMethod = 'HISTORICAL_EMPIRICAL';
    const emp = computeEmpiricalVarFromBarPnls(portfolioBarPnls, barsPerDay);
    dailyVar95Usd = emp.q95;
    dailyVar99Usd = emp.q99;
    dailyCvar95Usd = emp.cvar95;
    portfolioAnnualizedVolPct = emp.annVolPct;
  } else if (legs.length > 0) {
    // Parametric covariance proxy using systemic correlation + idiosyncratic variance
    const sysVarUsd = (Math.abs(btcBetaNetExposureUsd) * btcDailyVolEst) ** 2;
    let idioVarUsd = 0;
    for (const item of assetBreakdown) {
      const dailyVolDec = item.assetDailyVolPct / 100;
      const totalAssetSigma = Math.abs(item.signedNotionalUsd) * dailyVolDec;
      const sysComponent = Math.abs(item.signedNotionalUsd * item.btcBeta) * btcDailyVolEst;
      const residualSq = Math.max(0, totalAssetSigma ** 2 - Math.min(totalAssetSigma ** 2 * 0.85, sysComponent ** 2));
      idioVarUsd += residualSq;
    }
    const portDailySigmaUsd = Math.sqrt(sysVarUsd + idioVarUsd);
    dailyVar95Usd = 1.64485 * portDailySigmaUsd;
    dailyVar99Usd = 2.32635 * portDailySigmaUsd;
    dailyCvar95Usd = 2.0627 * portDailySigmaUsd;
    portfolioAnnualizedVolPct =
      accountEquityUsd > 0 ? ((portDailySigmaUsd * Math.sqrt(365)) / accountEquityUsd) * 100 : 0;
  }

  const dailyVar95Pct = accountEquityUsd > 0 ? (dailyVar95Usd / accountEquityUsd) * 100 : 0;
  const dailyVar99Pct = accountEquityUsd > 0 ? (dailyVar99Usd / accountEquityUsd) * 100 : 0;
  const dailyCvar95Pct = accountEquityUsd > 0 ? (dailyCvar95Usd / accountEquityUsd) * 100 : 0;
  const btcBetaLeverageRatio = accountEquityUsd > 0 ? btcBetaNetExposureUsd / accountEquityUsd : 0;

  let tailRiskStatus: PortfolioVarHedgeAnalysis['tailRiskStatus'] = 'AN TOÀN';
  if (dailyCvar95Pct >= 10 || Math.abs(btcBetaLeverageRatio) >= 2.2) {
    tailRiskStatus = 'RỦI RO ĐUÔI CAO';
  } else if (dailyCvar95Pct >= 4.5 || Math.abs(btcBetaLeverageRatio) >= 1.1) {
    tailRiskStatus = 'CẦN PHÒNG HỘ';
  }

  // Dynamic Hedge Ratio synced with Macro & Systemic Risk
  const macroScore = macroContext?.dataAvailable ? macroContext.macroScore : null;
  const macroRegime = macroContext?.dataAvailable ? macroContext.macroRegime : null;
  let suggestedRatio = 75;
  if ((macroScore !== null && macroScore <= 42) || (systemicRiskScore !== null && systemicRiskScore >= 65)) {
    suggestedRatio = 100;
  } else if (macroScore !== null && macroScore >= 62 && Math.abs(btcBetaLeverageRatio) < 1.8) {
    suggestedRatio = 50;
  }
  const hedgeRatioPct =
    typeof overrideHedgeRatioPct === 'number' && Number.isFinite(overrideHedgeRatioPct)
      ? clamp(Math.round(overrideHedgeRatioPct), 25, 100)
      : suggestedRatio;

  const absBetaUsd = Math.abs(btcBetaNetExposureUsd);
  const hedgeNeeded = legs.length > 0 && absBetaUsd >= 100 && btcPriceUsd > 0;
  const hedgeSide: 'LONG' | 'SHORT' = btcBetaNetExposureUsd >= 0 ? 'SHORT' : 'LONG';
  const hedgeNotionalUsd = hedgeNeeded ? absBetaUsd * (hedgeRatioPct / 100) : 0;
  const hedgeSignedNotional = hedgeSide === 'LONG' ? hedgeNotionalUsd : -hedgeNotionalUsd;
  const hedgeQuantity = btcPriceUsd > 0 ? Number((hedgeNotionalUsd / btcPriceUsd).toFixed(4)) : 0;
  const hedgeLev = 3;
  const requiredMarginUsd = hedgeNotionalUsd / hedgeLev;

  const projectedNetBetaAfterUsd = round(btcBetaNetExposureUsd + hedgeSignedNotional, 2);

  // Project Post-Hedge VaR 95%
  let projectedVar95AfterUsd = dailyVar95Usd;
  if (hedgeNeeded) {
    if (varMethod === 'HISTORICAL_EMPIRICAL' && portfolioBarPnls.length >= 20) {
      const hedgedBarPnls = portfolioBarPnls.map(
        (pnl, i) => pnl + hedgeSignedNotional * (alignedBtcReturns[i] ?? 0)
      );
      projectedVar95AfterUsd = computeEmpiricalVarFromBarPnls(hedgedBarPnls, barsPerDay).q95;
    } else {
      const residualSysUsd = Math.abs(projectedNetBetaAfterUsd) * btcDailyVolEst;
      const unhedgedSysUsd = Math.abs(btcBetaNetExposureUsd) * btcDailyVolEst;
      const baseSigmaUsd = dailyVar95Usd / 1.64485;
      const idioVar = Math.max(0, baseSigmaUsd ** 2 - unhedgedSysUsd ** 2);
      projectedVar95AfterUsd = 1.64485 * Math.sqrt(residualSysUsd ** 2 + idioVar);
    }
  }

  const projectedVarReductionPct =
    dailyVar95Usd > 0 && hedgeNeeded
      ? round(clamp(((dailyVar95Usd - projectedVar95AfterUsd) / dailyVar95Usd) * 100, 0, 99), 1)
      : 0;

  // Directional valid SL/TP for BTC Hedge leg
  const slDistPct = 0.035;
  const tp1DistPct = 0.045;
  const tp2DistPct = 0.075;
  const hedgeSl =
    btcPriceUsd > 0
      ? Number((hedgeSide === 'SHORT' ? btcPriceUsd * (1 + slDistPct) : btcPriceUsd * (1 - slDistPct)).toFixed(2))
      : 0;
  const hedgeTp1 =
    btcPriceUsd > 0
      ? Number((hedgeSide === 'SHORT' ? btcPriceUsd * (1 - tp1DistPct) : btcPriceUsd * (1 + tp1DistPct)).toFixed(2))
      : 0;
  const hedgeTp2 =
    btcPriceUsd > 0
      ? Number((hedgeSide === 'SHORT' ? btcPriceUsd * (1 - tp2DistPct) : btcPriceUsd * (1 + tp2DistPct)).toFixed(2))
      : 0;

  let macroRationaleVi = 'Chưa có vị thế mở đáng kể cần phòng hộ Beta.';
  let macroRationaleEn = 'No material open directional beta requires hedging.';
  if (hedgeNeeded) {
    if (macroScore !== null && macroScore <= 42) {
      macroRationaleVi = `Vĩ mô Risk-Off (${macroScore}/100): Nên phòng hộ ${hedgeRatioPct}% ròng BTC Beta bằng lệnh ${hedgeSide} BTCUSDT để khóa rủi ro dây chuyền.`;
      macroRationaleEn = `Macro Risk-Off (${macroScore}/100): Recommend ${hedgeRatioPct}% BTC Beta hedge via ${hedgeSide} BTCUSDT to neutralize systemic tail drawdown.`;
    } else if (systemicRiskScore !== null && systemicRiskScore >= 65) {
      macroRationaleVi = `Rủi ro hệ thống cao (${systemicRiskScore}/100): Hedge ${hedgeRatioPct}% BTC Beta giúp triệt tiêu đồng pha toàn danh mục.`;
      macroRationaleEn = `High systemic contagion (${systemicRiskScore}/100): Hedging ${hedgeRatioPct}% BTC Beta neutralizes cross-asset correlation shocks.`;
    } else {
      macroRationaleVi = `Phòng hộ linh hoạt ${hedgeRatioPct}% Beta ròng ($${Math.round(absBetaUsd).toLocaleString('en-US')}) — dự kiến giảm ${projectedVarReductionPct}% VaR 95% hàng ngày.`;
      macroRationaleEn = `Tactical ${hedgeRatioPct}% hedge on net BTC Beta ($${Math.round(absBetaUsd).toLocaleString('en-US')}) — projected to cut daily 95% VaR by ${projectedVarReductionPct}%.`;
    }
  }

  const shocks = [
    { id: 'shock_down_10', btcShockPct: -10, labelVi: 'Sốc BTC -10%', labelEn: 'BTC -10% Crash' },
    { id: 'shock_down_5', btcShockPct: -5, labelVi: 'Điều chỉnh -5%', labelEn: 'BTC -5% Pullback' },
    { id: 'shock_up_5', btcShockPct: 5, labelVi: 'Hồi phục +5%', labelEn: 'BTC +5% Rally' },
  ];

  const stressScenarios: PortfolioStressScenario[] = shocks.map((s) => {
    const r = s.btcShockPct / 100;
    const estPnl = btcBetaNetExposureUsd * r;
    const postPnl = projectedNetBetaAfterUsd * r;
    return {
      id: s.id,
      labelVi: s.labelVi,
      labelEn: s.labelEn,
      btcShockPct: s.btcShockPct,
      estimatedPortfolioPnlUsd: round(estPnl, 2),
      estimatedPortfolioPctOfEquity: accountEquityUsd > 0 ? round((estPnl / accountEquityUsd) * 100, 2) : 0,
      postHedgePnlUsd: round(postPnl, 2),
    };
  });

  const recommendation: HedgeOrderRecommendation = {
    needed: hedgeNeeded,
    hedgeSymbol: 'BTCUSDT',
    side: hedgeSide,
    hedgeRatioPct,
    leverage: hedgeLev,
    hedgeNotionalUsd: round(hedgeNotionalUsd, 2),
    hedgeQuantity,
    entryPrice: round(btcPriceUsd, 2),
    stopLoss: hedgeSl,
    takeProfit1: hedgeTp1,
    takeProfit2: hedgeTp2,
    requiredMarginUsd: round(requiredMarginUsd, 2),
    macroRationaleVi,
    macroRationaleEn,
    projectedNetBetaAfterUsd,
    projectedVar95AfterUsd: round(projectedVar95AfterUsd, 2),
    projectedVarReductionPct,
  };

  return {
    accountEquityUsd: round(accountEquityUsd, 2),
    portfolioLegsCount,
    paperLegsCount,
    grossNotionalUsd: round(grossNotionalUsd, 2),
    netDirectionalNotionalUsd: round(netDirectionalNotionalUsd, 2),
    btcBetaNetExposureUsd: round(btcBetaNetExposureUsd, 2),
    btcBetaLeverageRatio: round(btcBetaLeverageRatio, 2),
    dailyVar95Usd: round(dailyVar95Usd, 2),
    dailyVar95Pct: round(dailyVar95Pct, 2),
    dailyVar99Usd: round(dailyVar99Usd, 2),
    dailyVar99Pct: round(dailyVar99Pct, 2),
    dailyCvar95Usd: round(dailyCvar95Usd, 2),
    dailyCvar95Pct: round(dailyCvar95Pct, 2),
    portfolioAnnualizedVolPct: round(portfolioAnnualizedVolPct, 1),
    varMethod,
    sampleBarsCount,
    tailRiskStatus,
    btcPriceUsd: round(btcPriceUsd, 2),
    macroScore,
    macroRegime,
    assetBreakdown,
    stressScenarios,
    recommendation,
    generatedAt: now,
  };
}
