import { Type } from '@google/genai';
import {
  applyLivePriceToTrendPrediction,
  buildMarketTrendPrediction,
  HORIZON_SPEC,
} from '../src/engine/marketTrendPrediction';
import {
  MarketTrendHorizon,
  MarketTrendPredictionResult,
  OHLCV,
  Timeframe,
} from '../src/engine/types';
import { generateContentWithRetryFallback, getGeminiClient } from './geminiHelper';
import { getAllLiveTicks } from './liveStream';
import { fetchMacroContext } from './macroService';
import { buildScannerAndOverview, fetchKlines } from './marketService';

interface CachedTrendEntry {
  data: MarketTrendPredictionResult;
  expiresAt: number;
}

const trendCache = new Map<string, CachedTrendEntry>();

const ALLOWED_HORIZONS: MarketTrendHorizon[] = ['4H', '24H', '72H', '7D'];

export function normalizeTrendHorizon(raw: unknown): MarketTrendHorizon {
  const up = String(raw || '24H').toUpperCase().trim() as MarketTrendHorizon;
  return ALLOWED_HORIZONS.includes(up) ? up : '24H';
}

export async function generateMarketTrendPrediction(params: {
  symbol: string;
  horizon?: MarketTrendHorizon;
  forceRefresh?: boolean;
}): Promise<MarketTrendPredictionResult> {
  const symbol = (params.symbol || 'BTCUSDT').toUpperCase().trim();
  const horizon = normalizeTrendHorizon(params.horizon);
  const spec = HORIZON_SPEC[horizon];
  const cacheKey = `${symbol}:${horizon}`;
  const now = Date.now();

  const liveTick = getAllLiveTicks().get(symbol);
  const cached = trendCache.get(cacheKey);
  if (!params.forceRefresh && cached && cached.expiresAt > now) {
    return liveTick?.price
      ? applyLivePriceToTrendPrediction(cached.data, liveTick.price, now)
      : cached.data;
  }

  // Fetch multi-timeframe OHLCV series + market breadth/macro in parallel without blocking on non-critical sources
  const anchorLimit = spec.anchorTimeframe === '1d' ? 140 : 120;
  const [
    overviewSettled,
    macroSettled,
    k15mSettled,
    k1hSettled,
    k4hSettled,
    k1dSettled,
  ] = await Promise.allSettled([
    buildScannerAndOverview(),
    fetchMacroContext(),
    fetchKlines(symbol, '15m', spec.anchorTimeframe === '15m' ? anchorLimit : 80),
    fetchKlines(symbol, '1h', spec.anchorTimeframe === '1h' ? anchorLimit : 90),
    fetchKlines(symbol, '4h', spec.anchorTimeframe === '4h' ? anchorLimit : 80),
    fetchKlines(symbol, '1d', spec.anchorTimeframe === '1d' ? anchorLimit : 90),
  ]);

  const candlesByTf: Partial<Record<Timeframe, OHLCV[]>> = {};
  let bestSource = 'Binance · Bybit · OKX';
  let anyStale = false;

  const assignTf = (tf: Timeframe, res: PromiseSettledResult<Awaited<ReturnType<typeof fetchKlines>>>) => {
    if (res.status === 'fulfilled' && res.value.candles.length > 0) {
      candlesByTf[tf] = res.value.candles;
      if (tf === spec.anchorTimeframe) {
        bestSource = res.value.quality.source;
        anyStale = res.value.quality.isStale || res.value.quality.status === 'ERROR';
      }
    }
  };
  assignTf('15m', k15mSettled);
  assignTf('1h', k1hSettled);
  assignTf('4h', k4hSettled);
  assignTf('1d', k1dSettled);

  const availableTfCount = Object.keys(candlesByTf).length;
  if (availableTfCount === 0) {
    if (cached) {
      return liveTick?.price
        ? applyLivePriceToTrendPrediction(cached.data, liveTick.price, now)
        : cached.data;
    }
    throw new Error(`Không thể tải chuỗi nến đa khung thời gian cho ${symbol}.`);
  }

  const overview = overviewSettled.status === 'fulfilled' ? overviewSettled.value : null;
  const macro = macroSettled.status === 'fulfilled' ? macroSettled.value : null;

  const scannerRow = overview?.scannerRows.find((r) => r.ticker.symbol === symbol);
  const ticker =
    symbol === 'BTCUSDT'
      ? overview?.btcTicker ?? scannerRow?.ticker ?? null
      : symbol === 'ETHUSDT'
      ? overview?.ethTicker ?? scannerRow?.ticker ?? null
      : scannerRow?.ticker ?? null;

  const livePrice =
    liveTick?.price && liveTick.price > 0
      ? liveTick.price
      : ticker?.price && ticker.price > 0
      ? ticker.price
      : undefined;

  let result = buildMarketTrendPrediction({
    symbol,
    horizon,
    candlesByTf,
    livePrice,
    ticker,
    btcTicker: overview?.btcTicker ?? null,
    scannerRows: overview?.scannerRows,
    advancingPct: overview?.advancingPct,
    global: overview?.global ?? null,
    macro,
    source: bestSource,
    isStale: anyStale,
    nowMs: now,
  });

  // Optional non-blocking Gemini synthesis ONLY for bilingual institutional commentary;
  // calibrated numeric probabilities & walk-forward validation remain strictly quantitative.
  const ai = getGeminiClient();
  if (ai && result.historicalSeries.length >= 20) {
    try {
      const readableRegime =
        result.regimePhase === 'TREND_CONTINUATION'
          ? 'Tiếp diễn xu hướng (Trend Continuation)'
          : result.regimePhase === 'BREAKOUT_EXPANSION'
          ? 'Bùng nổ sau nén (Volatility Expansion)'
          : result.regimePhase === 'MEAN_REVERSION'
          ? 'Hồi quy về cân bằng (Mean Reversion)'
          : result.regimePhase === 'LIQUIDATION_SQUEEZE'
          ? 'Ép thanh lý đòn bẩy (Positioning Squeeze)'
          : 'Tích lũy biên độ (Range Equilibrium)';

      const prompt = [
        `Bạn là Trưởng nhóm Chiến lược Định lượng Vĩ mô (Market Trend Predictor).`,
        `Tài sản: ${symbol} | Khung dự đoán: ${horizon} | Giá hiện tại: $${result.currentPrice}.`,
        `Xác suất định lượng: Tăng ${result.bullProbPct}%, Đi ngang ${result.rangeProbPct}%, Giảm ${result.bearProbPct}% (Điểm hợp lưu: ${result.compositeScore}/100, Chế độ: ${readableRegime}).`,
        `Mục tiêu cơ sở: $${result.targetBasePrice} (${result.expectedDeltaPct >= 0 ? '+' : ''}${result.expectedDeltaPct}%), Bull $${result.targetBullPrice}, Bear $${result.targetBearPrice}, Vô hiệu hóa $${result.invalidationPrice}.`,
        `Các trụ cột: ${result.factors.map((f) => `${f.labelEn}: ${f.score} (${f.readingText})`).join(' | ')}.`,
        `Kiểm định Walk-Forward: ${result.walkForward.status === 'CALIBRATED' ? `${result.walkForward.hitRatePct}% hit-rate trên ${result.walkForward.sampleCount} mẫu, Brier=${result.walkForward.brierScore}` : `${result.walkForward.sampleCount} mẫu`}.`,
        `Hãy viết tổng hợp súc tích bằng ngôn ngữ tự nhiên (không dùng mã enum viết hoa gạch dưới, tối đa 2 câu mỗi ngôn ngữ) cùng 3 động lực và 2 rủi ro vô hiệu hóa bám sát hoàn toàn các con số trên.`,
      ].join('\n');

      const { response, modelUsed } = await generateContentWithRetryFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'Chỉ xuất JSON chuẩn tiếng Việt và tiếng Anh bám sát số liệu định lượng đã cung cấp. Tuyệt đối không bịa đặt số liệu mới.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summaryVi: { type: Type.STRING },
              summaryEn: { type: Type.STRING },
              catalystsVi: { type: Type.ARRAY, items: { type: Type.STRING } },
              catalystsEn: { type: Type.ARRAY, items: { type: Type.STRING } },
              risksVi: { type: Type.ARRAY, items: { type: Type.STRING } },
              risksEn: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summaryVi', 'summaryEn', 'catalystsVi', 'catalystsEn', 'risksVi', 'risksEn'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '').trim()) as {
        summaryVi?: string;
        summaryEn?: string;
        catalystsVi?: string[];
        catalystsEn?: string[];
        risksVi?: string[];
        risksEn?: string[];
      };

      result = {
        ...result,
        sourceMode: 'AI_HYBRID_QUANT',
        modelName: `Quant Ensemble + ${modelUsed}`,
        summaryVi:
          parsed.summaryVi && parsed.summaryVi.trim().length > 20 ? parsed.summaryVi.trim() : result.summaryVi,
        summaryEn:
          parsed.summaryEn && parsed.summaryEn.trim().length > 20 ? parsed.summaryEn.trim() : result.summaryEn,
        catalystsVi:
          Array.isArray(parsed.catalystsVi) && parsed.catalystsVi.length > 0
            ? parsed.catalystsVi.slice(0, 3)
            : result.catalystsVi,
        catalystsEn:
          Array.isArray(parsed.catalystsEn) && parsed.catalystsEn.length > 0
            ? parsed.catalystsEn.slice(0, 3)
            : result.catalystsEn,
        risksVi:
          Array.isArray(parsed.risksVi) && parsed.risksVi.length > 0
            ? parsed.risksVi.slice(0, 2)
            : result.risksVi,
        risksEn:
          Array.isArray(parsed.risksEn) && parsed.risksEn.length > 0
            ? parsed.risksEn.slice(0, 2)
            : result.risksEn,
      };
    } catch {
      // Keep pure deterministic quant rationale without breaking prediction availability
    }
  }

  // Only cache healthy non-stale data with sufficient candles
  if (result.historicalSeries.length >= 16 && !result.dataQuality.isStale) {
    const ttlMs = horizon === '4H' ? 45_000 : 90_000;
    trendCache.set(cacheKey, { data: result, expiresAt: now + ttlMs });
  }

  return result;
}
