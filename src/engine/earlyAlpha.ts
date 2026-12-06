import {
  DataSourceHealth,
  EarlyAlphaImpulseType,
  EarlyAlphaOpportunity,
  EarlyAlphaSnapshot,
  MarketTicker,
  ScannerRow,
  VenueName,
} from './types';

export interface EarlyAlphaLiveTickOverlay {
  price: number;
  velocity1mPct?: number | null;
  leadVenue?: VenueName | null;
  consensusSources?: number;
  crossExchangeSpreadBps?: number;
  venuePrices?: Partial<Record<VenueName, number>>;
  updatedAt?: number;
}

export interface ComputeEarlyAlphaInput {
  tickers: MarketTicker[];
  scannerRows?: ScannerRow[];
  liveTicks?: Record<string, EarlyAlphaLiveTickOverlay>;
  streamHealth?: DataSourceHealth[];
  now?: number;
  limit?: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function roundTo(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function computePerpSpotBasisBps(
  markPrice?: number,
  indexPrice?: number
): number | null {
  if (
    typeof markPrice !== 'number' ||
    typeof indexPrice !== 'number' ||
    !Number.isFinite(markPrice) ||
    !Number.isFinite(indexPrice) ||
    markPrice <= 0 ||
    indexPrice <= 0
  ) {
    return null;
  }
  return roundTo(((markPrice - indexPrice) / indexPrice) * 10_000, 2);
}

/**
 * Computes institutional pre-candle-close Early Alpha telemetry strictly from real
 * multi-exchange tickers, scanner quant features, and live WebSocket tape velocity.
 * Every opportunity carries `isPreCloseNonActionable: true` so preview/intrabar
 * telemetry can never bypass closed-candle publication safety gates.
 */
export function computeEarlyAlphaSnapshot(
  input: ComputeEarlyAlphaInput
): EarlyAlphaSnapshot {
  const now = input.now ?? Date.now();
  const limit = clamp(input.limit ?? 12, 3, 24);
  const scannerBySymbol = new Map<string, ScannerRow>();
  for (const row of input.scannerRows ?? []) {
    scannerBySymbol.set(row.ticker.symbol, row);
  }

  const btcTicker =
    input.tickers.find((t) => t.symbol === 'BTCUSDT') ??
    scannerBySymbol.get('BTCUSDT')?.ticker ??
    null;
  const btcChange24hPct =
    btcTicker && Number.isFinite(btcTicker.priceChange24hPct)
      ? btcTicker.priceChange24hPct
      : 0;

  const liveVenuesSet = new Set<VenueName>();
  for (const h of input.streamHealth ?? []) {
    if (h.status !== 'ONLINE') continue;
    if (h.id.includes('binance')) liveVenuesSet.add('Binance');
    if (h.id.includes('bybit')) liveVenuesSet.add('Bybit');
    if (h.id.includes('okx')) liveVenuesSet.add('OKX');
  }

  const opportunities: EarlyAlphaOpportunity[] = [];
  const spreadSamples: number[] = [];

  for (const ticker of input.tickers) {
    if (!ticker || !Number.isFinite(ticker.price) || ticker.price <= 0) continue;
    if (ticker.volume24hQuote < 5_000_000) continue;

    const row = scannerBySymbol.get(ticker.symbol);
    if (row?.coinQuality?.isJunk) continue;

    const liveOverlay = input.liveTicks?.[ticker.symbol];
    const price =
      liveOverlay && Number.isFinite(liveOverlay.price) && liveOverlay.price > 0
        ? liveOverlay.price
        : ticker.price;

    const venuePrices = liveOverlay?.venuePrices ?? ticker.venuePrices;
    if (venuePrices?.Binance) liveVenuesSet.add('Binance');
    if (venuePrices?.Bybit) liveVenuesSet.add('Bybit');
    if (venuePrices?.OKX) liveVenuesSet.add('OKX');

    const consensusSources =
      liveOverlay?.consensusSources ??
      ticker.consensusSources ??
      (venuePrices ? Object.keys(venuePrices).length : 1);

    const crossExchangeSpreadBps = roundTo(
      liveOverlay?.crossExchangeSpreadBps ?? ticker.crossExchangeSpreadBps ?? 0,
      2
    );
    if (consensusSources >= 2 && Number.isFinite(crossExchangeSpreadBps)) {
      spreadSamples.push(crossExchangeSpreadBps);
    }

    const isAnomalyGuarded = crossExchangeSpreadBps > 150;
    const high24h = Math.max(ticker.high24h || price, price);
    const low24h = ticker.low24h > 0 ? Math.min(ticker.low24h, price) : price;
    const rangeCompressionPct =
      high24h > low24h
        ? roundTo(((price - low24h) / (high24h - low24h)) * 100, 1)
        : 50;

    // Conservative beta proxy from volatility expansion if OLS beta isn't computed per coin
    const estimatedBeta =
      ticker.symbol === 'BTCUSDT'
        ? 1
        : clamp(
            0.85 + Math.abs(ticker.priceChange24hPct - btcChange24hPct) * 0.04,
            0.85,
            1.45
          );
    const idiosyncraticAlphaPct =
      ticker.symbol === 'BTCUSDT'
        ? 0
        : roundTo(ticker.priceChange24hPct - estimatedBeta * btcChange24hPct, 2);

    const basisBps = computePerpSpotBasisBps(ticker.markPrice, ticker.indexPrice);
    const fundingRatePct =
      typeof ticker.fundingRate === 'number' && Number.isFinite(ticker.fundingRate)
        ? roundTo(ticker.fundingRate * 100, 4)
        : null;
    const velocity1mPct =
      typeof liveOverlay?.velocity1mPct === 'number' &&
      Number.isFinite(liveOverlay.velocity1mPct)
        ? roundTo(liveOverlay.velocity1mPct, 3)
        : null;

    const leadVenue = liveOverlay?.leadVenue ?? null;

    let impulseType: EarlyAlphaImpulseType = 'PRE_BREAKOUT_EXPANSION';
    let bias: EarlyAlphaOpportunity['bias'] = 'NEUTRAL';
    let earlyScore = 40;
    let rationaleVi = '';
    let rationaleEn = '';

    if (isAnomalyGuarded) {
      impulseType = 'CROSS_VENUE_DIVERGENCE';
      bias = 'NEUTRAL';
      earlyScore = 24;
      rationaleVi = `Lệch giá liên sàn ${crossExchangeSpreadBps.toFixed(1)} bps (>150 bps) — khóa cảnh báo bất thường dữ liệu.`;
      rationaleEn = `Cross-exchange spread ${crossExchangeSpreadBps.toFixed(1)} bps (>150 bps) — guarded against venue feed anomaly.`;
    } else if (
      basisBps !== null &&
      basisBps <= -5 &&
      (ticker.fundingRate ?? 0) <= -0.0001 &&
      (idiosyncraticAlphaPct >= 0.4 || rangeCompressionPct >= 62)
    ) {
      impulseType = 'SHORT_SQUEEZE_COIL';
      bias = 'LONG';
      earlyScore = Math.round(
        clamp(
          62 +
            Math.min(16, Math.abs(basisBps) * 0.9) +
            Math.min(10, Math.max(0, idiosyncraticAlphaPct) * 2.2) +
            (consensusSources >= 3 ? 6 : consensusSources === 2 ? 3 : 0) +
            (velocity1mPct && velocity1mPct > 0.08 ? 5 : 0),
          45,
          94
        )
      );
      rationaleVi = `Basis âm ${basisBps.toFixed(1)} bps kèm Funding ${fundingRatePct !== null ? `${fundingRatePct}%` : 'âm'} và sức mạnh vượt BTC +${idiosyncraticAlphaPct}%.`;
      rationaleEn = `Negative perp basis ${basisBps.toFixed(1)} bps with ${fundingRatePct !== null ? `${fundingRatePct}%` : 'negative'} funding and +${idiosyncraticAlphaPct}% alpha vs BTC.`;
    } else if (
      rangeCompressionPct >= 78 &&
      idiosyncraticAlphaPct >= 1.2 &&
      (ticker.fundingRate ?? 0) <= 0.00025 &&
      (basisBps === null || basisBps <= 8)
    ) {
      impulseType =
        (velocity1mPct !== null && velocity1mPct >= 0.12) ||
        (row?.breakoutScore ?? 0) >= 75
          ? 'PRE_BREAKOUT_EXPANSION'
          : 'STEALTH_SPOT_ACCUMULATION';
      bias = 'LONG';
      earlyScore = Math.round(
        clamp(
          58 +
            (rangeCompressionPct - 70) * 0.45 +
            Math.min(15, idiosyncraticAlphaPct * 2.4) +
            (row?.signalClarityScore ? (row.signalClarityScore - 50) * 0.18 : 0) +
            (consensusSources >= 3 ? 5 : 2),
          48,
          93
        )
      );
      rationaleVi =
        impulseType === 'PRE_BREAKOUT_EXPANSION'
          ? `Áp sát đỉnh 24h (${rangeCompressionPct}%), Alpha +${idiosyncraticAlphaPct}% vs BTC${leadVenue ? ` · ${leadVenue} dẫn nhịp` : ''}.`
          : `Tích lũy Spot lành mạnh (Funding thấp, nén đỉnh ${rangeCompressionPct}%), vượt trội BTC +${idiosyncraticAlphaPct}%.`;
      rationaleEn =
        impulseType === 'PRE_BREAKOUT_EXPANSION'
          ? `Pressing 24h high (${rangeCompressionPct}%), +${idiosyncraticAlphaPct}% alpha vs BTC${leadVenue ? ` · ${leadVenue} leading` : ''}.`
          : `Healthy Spot-led accumulation (low funding, ${rangeCompressionPct}% range), +${idiosyncraticAlphaPct}% relative strength vs BTC.`;
    } else if (
      basisBps !== null &&
      basisBps >= 10 &&
      (ticker.fundingRate ?? 0) >= 0.00035 &&
      rangeCompressionPct >= 72
    ) {
      impulseType = 'CROWDED_CONTANGO';
      bias = 'SHORT';
      earlyScore = Math.round(
        clamp(
          58 +
            Math.min(18, basisBps * 0.75) +
            Math.min(12, ((ticker.fundingRate ?? 0) * 10_000) * 1.2) +
            (consensusSources >= 3 ? 5 : 2),
          46,
          91
        )
      );
      rationaleVi = `Phái sinh nóng (Basis +${basisBps.toFixed(1)} bps · Funding +${fundingRatePct}%) — cảnh báo Long quá tải dễ quét ngược.`;
      rationaleEn = `Crowded futures contango (Basis +${basisBps.toFixed(1)} bps · Funding +${fundingRatePct}%) — elevated long-liquidation flush risk.`;
    } else if (rangeCompressionPct <= 22 && idiosyncraticAlphaPct <= -1.4) {
      impulseType = 'DISTRIBUTION_FLUSH';
      bias = 'SHORT';
      earlyScore = Math.round(
        clamp(
          55 +
            (25 - rangeCompressionPct) * 0.55 +
            Math.min(16, Math.abs(idiosyncraticAlphaPct) * 2.2) +
            (consensusSources >= 3 ? 4 : 1),
          44,
          89
        )
      );
      rationaleVi = `Suy yếu về đáy 24h (${rangeCompressionPct}%), yếu hơn BTC ${idiosyncraticAlphaPct}%${velocity1mPct && velocity1mPct < -0.08 ? ` · xung lực 1m ${velocity1mPct}%` : ''}.`;
      rationaleEn = `Compressing near 24h low (${rangeCompressionPct}%), underperforming BTC by ${idiosyncraticAlphaPct}%${velocity1mPct && velocity1mPct < -0.08 ? ` · 1m velocity ${velocity1mPct}%` : ''}.`;
    } else if (
      Math.abs(idiosyncraticAlphaPct) >= 1.8 ||
      (velocity1mPct !== null && Math.abs(velocity1mPct) >= 0.12)
    ) {
      const positive = idiosyncraticAlphaPct >= 0;
      impulseType = positive ? 'PRE_BREAKOUT_EXPANSION' : 'DISTRIBUTION_FLUSH';
      bias = positive ? 'LONG' : 'SHORT';
      earlyScore = Math.round(
        clamp(
          50 +
            Math.min(20, Math.abs(idiosyncraticAlphaPct) * 2.8) +
            (velocity1mPct !== null ? Math.min(10, Math.abs(velocity1mPct) * 22) : 0) +
            (consensusSources >= 3 ? 4 : 0),
          42,
          86
        )
      );
      rationaleVi = positive
        ? `Động lượng tách pha BTC (+${idiosyncraticAlphaPct}%), vùng biên độ ${rangeCompressionPct}%, đồng thuận ${consensusSources} sàn.`
        : `Áp lực tách pha yếu hơn BTC (${idiosyncraticAlphaPct}%), vùng biên độ ${rangeCompressionPct}%, đồng thuận ${consensusSources} sàn.`;
      rationaleEn = positive
        ? `Decoupling positive momentum (+${idiosyncraticAlphaPct}% vs BTC), ${rangeCompressionPct}% range, ${consensusSources}-venue consensus.`
        : `Negative decoupling (${idiosyncraticAlphaPct}% vs BTC), ${rangeCompressionPct}% range, ${consensusSources}-venue consensus.`;
    } else {
      // Skip flat / noise symbols without clear early impulse
      continue;
    }

    opportunities.push({
      symbol: ticker.symbol,
      baseAsset: ticker.baseAsset,
      price,
      priceChange24hPct: roundTo(ticker.priceChange24hPct, 2),
      volume24hQuote: ticker.volume24hQuote,
      impulseType,
      bias,
      earlyScore,
      velocity1mPct,
      basisBps,
      fundingRatePct,
      idiosyncraticAlphaPct,
      rangeCompressionPct,
      consensusSources,
      crossExchangeSpreadBps,
      leadVenue,
      isAnomalyGuarded,
      isPreCloseNonActionable: true,
      rationaleVi,
      rationaleEn,
    });
  }

  opportunities.sort((a, b) => {
    if (a.isAnomalyGuarded !== b.isAnomalyGuarded) {
      return a.isAnomalyGuarded ? 1 : -1;
    }
    if (b.earlyScore !== a.earlyScore) return b.earlyScore - a.earlyScore;
    return b.volume24hQuote - a.volume24hQuote;
  });

  const latencies = (input.streamHealth ?? [])
    .filter((h) => h.status === 'ONLINE' && h.latencyMs > 0)
    .map((h) => h.latencyMs)
    .sort((a, b) => a - b);
  const medianLatencyMs =
    latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : 0;

  const avgCrossSpreadBps =
    spreadSamples.length > 0
      ? roundTo(spreadSamples.reduce((a, b) => a + b, 0) / spreadSamples.length, 2)
      : 0;

  const activeLiveVenues = Array.from(liveVenuesSet.values());

  return {
    generatedAt: now,
    btcChange24hPct: roundTo(btcChange24hPct, 2),
    activeLiveVenues,
    avgCrossSpreadBps,
    medianLatencyMs,
    opportunities: opportunities.slice(0, limit),
    telemetryNoteVi:
      'Cảnh báo sớm trước khi đóng nến (Pre-Close Telemetry) — chỉ dùng định vị quan sát, tuyệt đối không thay thế tín hiệu đã xác nhận đóng nến.',
    telemetryNoteEn:
      'Pre-close Early Alpha telemetry — for early positioning radar only; never substitutes for closed-candle confirmed signals.',
  };
}
