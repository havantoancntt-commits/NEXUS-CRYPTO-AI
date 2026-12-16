import { Type } from '@google/genai';
import { applyLiveTickToCandles } from '../src/engine/candlestick';
import {
  applyLivePriceToVolatilityForecast,
  buildQuantVolatilityForecast,
  mergeAiVolatilityAdjustments,
} from '../src/engine/volatilityForecast';
import {
  computeCoinPriceStdDev24h,
  summarizeMarketVolatility24h,
} from '../src/engine/volatilityAnalysis24h';
import { isStablecoinPair } from '../src/engine/dataFusion';
import { evaluateCoinQuality } from '../src/engine/junkFilter';
import {
  CoinVolatility24hStat,
  MarketVolatility24hSummary,
  VolatilityForecastRegime,
  VolatilityForecastResult,
} from '../src/engine/types';
import { getAllLiveTicks } from './liveStream';
import {
  fetchAllTickers,
  fetchKlines,
  fetchMarketCapDirectory,
  normalizeBaseAssetForCapLookup,
} from './marketService';
import {
  formatGeminiErrorVi,
  generateContentWithRetryFallback,
  getGeminiClient,
} from './geminiHelper';

interface CachedForecast {
  data: VolatilityForecastResult;
  expiresAt: number;
}

const forecastCache = new Map<string, CachedForecast>();

export async function generateVolatilityForecast24h(
  rawSymbol: string,
  forceRefresh = false
): Promise<VolatilityForecastResult> {
  const symbol = rawSymbol.toUpperCase().trim() || 'BTCUSDT';
  const now = Date.now();
  const liveTick = getAllLiveTicks().get(symbol);
  const cached = forecastCache.get(symbol);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return applyLivePriceToVolatilityForecast(cached.data, liveTick?.price);
  }

  let candlesResult: Awaited<ReturnType<typeof fetchKlines>>;
  let tickersResult: Awaited<ReturnType<typeof fetchAllTickers>>;

  try {
    [candlesResult, tickersResult] = await Promise.all([
      fetchKlines(symbol, '1h', 96),
      fetchAllTickers(),
    ]);
  } catch (marketErr) {
    if (cached) {
      return applyLivePriceToVolatilityForecast(cached.data, liveTick?.price);
    }
    throw marketErr;
  }

  const { quality } = candlesResult;
  const { tickers } = tickersResult;

  const ticker = tickers.find((t) => t.symbol === symbol);
  const liveSpotPrice =
    liveTick && liveTick.price > 0 ? liveTick.price : ticker?.price && ticker.price > 0 ? ticker.price : undefined;
  const candles =
    liveSpotPrice && candlesResult.candles.length > 0
      ? applyLiveTickToCandles(candlesResult.candles, liveSpotPrice, '1h')
      : candlesResult.candles;

  const baseline = buildQuantVolatilityForecast(
    symbol,
    candles,
    quality.source,
    quality.isStale || quality.status === 'ERROR'
  );

  const ai = getGeminiClient();
  if (!ai || baseline.historicalSeries.length === 0 || baseline.forecastSeries.length < 25) {
    forecastCache.set(symbol, { data: baseline, expiresAt: now + (baseline.historicalSeries.length === 0 ? 20_000 : 90_000) });
    return baseline;
  }

  const recent24History = baseline.historicalSeries.map((pt) => ({
    hourOffset: pt.hourOffset,
    volPct: pt.volatilityPct,
    price: pt.price,
  }));
  const quantBaseline24 = baseline.forecastSeries.slice(1).map((pt) => pt.volatilityPct);

  const prompt = [
    `Phân tích và dự báo Chỉ số Biến động Giá năm hóa (Annualized Volatility Index %) cho cặp ${symbol} trong 24 giờ tới (+1h đến +24h).`,
    `Giá hiện tại: $${baseline.currentPrice.toLocaleString('en-US')}. Biến động 24h: ${ticker ? `${ticker.priceChange24hPct.toFixed(2)}%` : 'N/A'}. Volume 24h: ${ticker ? `$${Math.round(ticker.volume24hQuote).toLocaleString('en-US')}` : 'N/A'}. Funding Rate: ${ticker?.fundingRate !== undefined ? `${(ticker.fundingRate * 100).toFixed(4)}%` : 'N/A'}.`,
    `Chuỗi biến động thực tế 24h qua (-24h -> 0h): ${JSON.stringify(recent24History)}.`,
    `Đường cơ sở định lượng EWMA/Parkinson 24h tới (+1h -> +24h): ${JSON.stringify(quantBaseline24)}.`,
    `Yêu cầu: Trả về mảng đúng 24 số thực dương (hourlyForecastVolPct cho +1h..+24h, tính theo %, phạm vi hợp lý 5-280), phân loại regimeLabel ('NÉN BIẾN ĐỘNG' | 'BÌNH THƯỜNG' | 'BIẾN ĐỘNG CAO' | 'BÙNG NỔ'), giải thích rationaleVi ngắn gọn bằng tiếng Việt (tối đa 2 câu, bám sát số liệu), và 3 drivers chính bằng tiếng Việt.`,
  ].join('\n');

  try {
    const { response, modelUsed } = await generateContentWithRetryFallback(ai, {
      contents: prompt,
      config: {
        systemInstruction:
          'Bạn là Chuyên gia Định lượng Rủi ro Crypto (Quant Volatility Analyst). Chỉ xuất JSON chuẩn theo schema, không bịa số liệu giá.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hourlyForecastVolPct: {
              type: Type.ARRAY,
              items: { type: Type.NUMBER },
              description: 'Đúng 24 giá trị dự báo Chỉ số Biến động (%) từ +1h đến +24h.',
            },
            regimeLabel: {
              type: Type.STRING,
              description: 'Một trong: NÉN BIẾN ĐỘNG, BÌNH THƯỜNG, BIẾN ĐỘNG CAO, BÙNG NỔ.',
            },
            rationaleVi: {
              type: Type.STRING,
              description: 'Nhận định ngắn gọn tối đa 2 câu bằng tiếng Việt.',
            },
            drivers: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 yếu tố thúc đẩy biến động chính bằng tiếng Việt.',
            },
          },
          required: ['hourlyForecastVolPct', 'regimeLabel', 'rationaleVi', 'drivers'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    const parsed = JSON.parse(rawText) as {
      hourlyForecastVolPct?: number[];
      regimeLabel?: VolatilityForecastRegime;
      rationaleVi?: string;
      drivers?: string[];
    };

    if (!Array.isArray(parsed.hourlyForecastVolPct) || parsed.hourlyForecastVolPct.length < 12) {
      throw new Error('Dữ liệu đường cong dự báo từ AI không đầy đủ');
    }

    const merged = mergeAiVolatilityAdjustments(
      baseline,
      {
        hourlyForecastVolPct: parsed.hourlyForecastVolPct,
        regimeLabel: parsed.regimeLabel,
        rationaleVi: parsed.rationaleVi,
        drivers: parsed.drivers,
      },
      modelUsed
    );
    forecastCache.set(symbol, { data: merged, expiresAt: now + 120_000 });
    return merged;
  } catch (err) {
    const reasonVi = formatGeminiErrorVi(err);
    console.warn(`[VolatilityService] Gemini fallback to EWMA-Parkinson for ${symbol}: ${reasonVi}`);

    const fallbackForecast: VolatilityForecastResult = {
      ...baseline,
      aiRationaleVi: `${reasonVi} — biểu đồ đang sử dụng đường cơ sở định lượng EWMA-Parkinson tính trực tiếp từ ${candles.length} nến 1h thực tế (${baseline.aiRationaleVi})`,
    };
    // Short cache TTL (30s) so user refresh or next load retries AI once high-demand clears
    forecastCache.set(symbol, { data: fallbackForecast, expiresAt: now + 30_000 });
    return fallbackForecast;
  }
}

interface CachedTopVolatility24h {
  data: MarketVolatility24hSummary;
  expiresAt: number;
}

let topVolatility24hCache: CachedTopVolatility24h | null = null;

export async function computeTopCoinsVolatility24h(
  limit = 10,
  forceRefresh = false
): Promise<MarketVolatility24hSummary> {
  const now = Date.now();
  if (!forceRefresh && topVolatility24hCache && topVolatility24hCache.expiresAt > now) {
    return topVolatility24hCache.data;
  }

  const [{ tickers, quality }, marketCapDir] = await Promise.all([
    fetchAllTickers(),
    fetchMarketCapDirectory().catch(() => null),
  ]);
  const marketCapDirAvailable = Boolean(marketCapDir && marketCapDir.size >= 40);
  const futuresFeedOnline = tickers.some(
    (tk) => tk.fundingRate !== undefined || (tk.openInterestUsd !== undefined && tk.openInterestUsd > 0)
  );
  const topTickers = tickers
    .filter((t) => {
      if (isStablecoinPair(t.symbol, t.price, t.high24h, t.low24h) || t.price <= 0 || t.volume24hQuote <= 0) {
        return false;
      }
      const capEntry = marketCapDir?.get(normalizeBaseAssetForCapLookup(t.baseAsset));
      const q = evaluateCoinQuality({
        ticker: t,
        marketCapUsd: capEntry?.marketCapUsd,
        marketCapRank: capEntry?.marketCapRank,
        marketCapDirAvailable,
        futuresFeedOnline,
      });
      return !q.isJunk;
    })
    .sort((a, b) => b.volume24hQuote - a.volume24hQuote)
    .slice(0, Math.max(4, Math.min(15, limit)));

  const klineResults = await Promise.allSettled(
    topTickers.map((t) => fetchKlines(t.symbol, '1h', 25))
  );

  const stats: CoinVolatility24hStat[] = topTickers.map((ticker, idx) => {
    const res = klineResults[idx];
    const candles = res.status === 'fulfilled' ? res.value.candles : [];
    return computeCoinPriceStdDev24h(candles, ticker);
  });

  const summary = summarizeMarketVolatility24h(stats, `${quality.source} · 24h 1H Klines`);
  topVolatility24hCache = { data: summary, expiresAt: now + 45_000 };
  return summary;
}

