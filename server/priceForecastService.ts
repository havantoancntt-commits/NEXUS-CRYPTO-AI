import { Type } from '@google/genai';
import { applyLiveTickToCandles } from '../src/engine/candlestick';
import {
  applyLivePriceToPriceForecast,
  buildQuantPriceForecastBaseline,
  mergeAiAgentPriceForecast,
} from '../src/engine/priceForecast';
import {
  analyzeLiquidityAndSMC,
  analyzeQuantMetrics,
  analyzeTechnicals,
} from '../src/engine/quant';
import { PriceForecastBias, PriceForecastResult, Timeframe } from '../src/engine/types';
import {
  formatGeminiErrorVi,
  generateContentWithRetryFallback,
  getGeminiClient,
} from './geminiHelper';
import { getAllLiveTicks } from './liveStream';
import { fetchAllTickers, fetchKlines } from './marketService';

interface CachedPriceForecast {
  data: PriceForecastResult;
  expiresAt: number;
}

const priceForecastCache = new Map<string, CachedPriceForecast>();

export async function generateShortTermPriceForecast(params: {
  symbol: string;
  timeframe: Timeframe;
  horizonSteps?: number;
  forceRefresh?: boolean;
}): Promise<PriceForecastResult> {
  const symbol = params.symbol.toUpperCase().trim() || 'BTCUSDT';
  const allowedTf: Timeframe[] = ['15m', '30m', '1h', '4h', '1d'];
  const timeframe: Timeframe = allowedTf.includes(params.timeframe) ? params.timeframe : '1h';
  const horizonSteps = params.horizonSteps === 24 ? 24 : 12;
  const cacheKey = `${symbol}:${timeframe}:${horizonSteps}`;
  const now = Date.now();
  const liveTick = getAllLiveTicks().get(symbol);

  const cached = priceForecastCache.get(cacheKey);
  if (!params.forceRefresh && cached && cached.expiresAt > now) {
    return applyLivePriceToPriceForecast(cached.data, liveTick?.price);
  }

  let candlesRes: Awaited<ReturnType<typeof fetchKlines>>;
  let tickersRes: Awaited<ReturnType<typeof fetchAllTickers>>;
  let btcCandlesRes: Awaited<ReturnType<typeof fetchKlines>> | null = null;

  try {
    const promises: [
      Promise<Awaited<ReturnType<typeof fetchKlines>>>,
      Promise<Awaited<ReturnType<typeof fetchAllTickers>>>,
      Promise<Awaited<ReturnType<typeof fetchKlines>>> | null
    ] = [
      fetchKlines(symbol, timeframe, 120),
      fetchAllTickers(),
      symbol !== 'BTCUSDT' ? fetchKlines('BTCUSDT', timeframe, 120).catch(() => null as never) : null,
    ];
    [candlesRes, tickersRes, btcCandlesRes] = await Promise.all([
      promises[0],
      promises[1],
      promises[2] ?? Promise.resolve(null),
    ]);
  } catch (err) {
    if (cached) return applyLivePriceToPriceForecast(cached.data, liveTick?.price);
    throw err;
  }

  const { quality } = candlesRes;
  const { tickers } = tickersRes;
  const ticker = tickers.find((t) => t.symbol === symbol);
  const liveSpotPrice =
    liveTick && liveTick.price > 0 ? liveTick.price : ticker?.price && ticker.price > 0 ? ticker.price : undefined;
  const candles =
    liveSpotPrice && candlesRes.candles.length > 0
      ? applyLiveTickToCandles(candlesRes.candles, liveSpotPrice, timeframe)
      : candlesRes.candles;
  const btcLivePrice = getAllLiveTicks().get('BTCUSDT')?.price;
  const btcCandles =
    btcCandlesRes?.candles && btcLivePrice && btcLivePrice > 0
      ? applyLiveTickToCandles(btcCandlesRes.candles, btcLivePrice, timeframe)
      : btcCandlesRes?.candles;

  const tech = analyzeTechnicals(candles, timeframe);
  const quant = analyzeQuantMetrics(candles, timeframe, btcCandles);
  const liquidity = analyzeLiquidityAndSMC(candles);

  const baseline = buildQuantPriceForecastBaseline({
    symbol,
    timeframe,
    candles,
    tech,
    quant,
    liquidity,
    horizonSteps,
    source: quality.source,
    isStale: quality.isStale || quality.status === 'ERROR',
  });

  const ai = getGeminiClient();
  if (!ai) {
    priceForecastCache.set(cacheKey, { data: baseline, expiresAt: now + 90_000 });
    return baseline;
  }

  const recent24Candles = candles.slice(-24).map((c) => ({
    t: new Date(c.time).toISOString().slice(11, 16),
    c: c.close,
    v: Math.round(c.volume),
  }));
  const baselineDeltas = baseline.forecastSeries
    .slice(1)
    .map((pt) => Number((((pt.price - baseline.currentPrice) / Math.max(1e-9, baseline.currentPrice)) * 100).toFixed(3)));

  const adv = quant.advanced;
  const prompt = [
    `Bạn là AI Price Forecast Agent (hợp nhất AG-02 Kỹ thuật, AG-03 Định lượng, AG-15 Tổng hợp).`,
    `Hãy dự báo quỹ đạo giá ngắn hạn cho ${symbol} trên khung ${timeframe.toUpperCase()} trong ${horizonSteps} nến tiếp theo (+1 đến +${horizonSteps}).`,
    `Giá hiện tại: $${baseline.currentPrice} | 24h: ${ticker ? `${ticker.priceChange24hPct.toFixed(2)}%` : 'N/A'} | Funding: ${ticker?.fundingRate !== undefined ? `${(ticker.fundingRate * 100).toFixed(4)}%` : 'N/A'}.`,
    `Chỉ báo kỹ thuật: Cấu trúc=${tech.structure}, EMA9=${tech.ema9}, EMA21=${tech.ema21}, EMA50=${tech.ema50}, RSI14=${tech.rsi14.toFixed(1)}, ADX14=${tech.adx14.toFixed(1)}, ATR%=${tech.atrPct.toFixed(2)}%, VWAP=${tech.vwap}.`,
    adv
      ? `Định lượng nâng cao: Hurst=${adv.hurstExponent.toFixed(3)} (${adv.hurstRegime}), Kalman FairValue=${adv.kalmanFairValue}, KalmanZ=${adv.kalmanZScore.toFixed(2)}σ, Clarity=${adv.signalClarityScore}/100, CVD Bias=${adv.cvdFlowBias.toFixed(2)}, CVaR95=${adv.cvar95Pct.toFixed(2)}%.`
      : `Định lượng: Sharpe=${quant.sharpeEstimate}, Volatility=${quant.annualizedVolatilityPct}%.`,
    `Thanh khoản SMC: Sweep=${liquidity.liquiditySweep}, TrapRisk=${liquidity.trapRisk}, Hỗ trợ=${baseline.keySupport}, Kháng cự=${baseline.keyResistance}.`,
    `24 nến lịch sử gần nhất: ${JSON.stringify(recent24Candles)}.`,
    `Đường cơ sở Kalman–Drift (% thay đổi tích lũy so với giá hiện tại cho +1..+${horizonSteps}): ${JSON.stringify(baselineDeltas)}.`,
    `Yêu cầu JSON chuẩn: stepDeltasPct (đúng ${horizonSteps} số % thay đổi tích lũy so với giá hiện tại, mượt và thực tế theo ATR%), biasLabel ('TĂNG GIÁ (BULLISH)' | 'GIẢM GIÁ (BEARISH)' | 'TRUNG TÍNH (SIDEWAYS)'), confidenceScore (30-90), keySupport, keyResistance, rationaleVi (2 câu súc tích tiếng Việt bám sát số liệu), catalysts (3 gạch đầu dòng động lực), risks (2-3 rủi ro vô hiệu hóa).`,
  ].join('\n');

  try {
    const { response, modelUsed } = await generateContentWithRetryFallback(ai, {
      contents: prompt,
      config: {
        systemInstruction:
          'Bạn là AI Agent Dự báo Giá Ngắn hạn chuẩn định chế. Chỉ xuất JSON chuẩn theo schema, mọi con số phải bám sát dữ liệu lịch sử thực tế đã cung cấp.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            stepDeltasPct: {
              type: Type.ARRAY,
              items: { type: Type.NUMBER },
              description: `Đúng ${horizonSteps} giá trị % thay đổi giá tích lũy so với giá hiện tại.`,
            },
            biasLabel: {
              type: Type.STRING,
              description: 'Một trong: TĂNG GIÁ (BULLISH), GIẢM GIÁ (BEARISH), TRUNG TÍNH (SIDEWAYS).',
            },
            confidenceScore: {
              type: Type.NUMBER,
              description: 'Điểm tin cậy 30-90.',
            },
            keySupport: {
              type: Type.NUMBER,
              description: 'Mức hỗ trợ quan trọng gần nhất.',
            },
            keyResistance: {
              type: Type.NUMBER,
              description: 'Mức kháng cự quan trọng gần nhất.',
            },
            rationaleVi: {
              type: Type.STRING,
              description: 'Nhận định ngắn gọn tối đa 2 câu bằng tiếng Việt.',
            },
            catalysts: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            risks: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['stepDeltasPct', 'biasLabel', 'confidenceScore', 'rationaleVi', 'catalysts', 'risks'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '').trim()) as {
      stepDeltasPct?: number[];
      biasLabel?: PriceForecastBias;
      confidenceScore?: number;
      keySupport?: number;
      keyResistance?: number;
      rationaleVi?: string;
      catalysts?: string[];
      risks?: string[];
    };

    if (!Array.isArray(parsed.stepDeltasPct) || parsed.stepDeltasPct.length < Math.min(6, horizonSteps)) {
      throw new Error('Dữ liệu đường cong dự báo giá từ AI Agent không đầy đủ');
    }

    const merged = mergeAiAgentPriceForecast(
      baseline,
      {
        stepDeltasPct: parsed.stepDeltasPct,
        biasLabel: parsed.biasLabel,
        confidenceScore: parsed.confidenceScore,
        keySupport: parsed.keySupport,
        keyResistance: parsed.keyResistance,
        rationaleVi: parsed.rationaleVi,
        catalysts: parsed.catalysts,
        risks: parsed.risks,
      },
      modelUsed
    );
    priceForecastCache.set(cacheKey, { data: merged, expiresAt: now + 90_000 });
    return merged;
  } catch (err) {
    const reasonVi = formatGeminiErrorVi(err);
    console.warn(`[PriceForecastService] Fallback to Kalman-ATR for ${symbol} (${timeframe}): ${reasonVi}`);

    const fallback: PriceForecastResult = {
      ...baseline,
      aiRationaleVi: `${reasonVi} — Đang hiển thị quỹ đạo Kalman–ATR tính từ ${candles.length} nến ${timeframe.toUpperCase()} thực tế (${baseline.aiRationaleVi})`,
    };
    priceForecastCache.set(cacheKey, { data: fallback, expiresAt: now + 30_000 });
    return fallback;
  }
}
