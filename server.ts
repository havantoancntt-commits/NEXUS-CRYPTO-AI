import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { runBacktest } from './src/engine/backtest';
import { applyLiveTickToCandles } from './src/engine/candlestick';
import { analyzePortfolioRisk } from './src/engine/portfolio';
import { AnalysisMode, BacktestConfig, PortfolioPosition, Timeframe } from './src/engine/types';
import { runMultiAgentAnalysis } from './server/agentsOrchestrator';
import {
  buildCoinDeepDive,
  buildCvdLiquidationForSymbol,
  buildScannerAndOverview,
  fetchAllTickers,
  fetchCryptoNews,
  fetchKlines,
  fetchTop50HeatmapCoins,
  getAllSourcesHealth,
} from './server/marketService';
import { fetchMacroContext } from './server/macroService';
import {
  getAllLiveTicks,
  startLiveMarketStream,
  subscribeMarketTicks,
} from './server/liveStream';
import {
  computeTopCoinsVolatility24h,
  generateVolatilityForecast24h,
} from './server/volatilityService';
import { computeTopCoinsCorrelationMatrix } from './server/correlationService';
import { fetchLiveOnChainFlow } from './server/onChainFlowService';
import { generateShortTermPriceForecast } from './server/priceForecastService';
import { generateLongTermRegressionForecast } from './server/longTermForecastService';
import { generateAiMarketSentiment } from './server/sentimentService';
import { generateAiNewsDigest } from './server/newsDigestService';
import { formatGeminiErrorVi } from './server/geminiHelper';
import { selectNewSignalsToPublish } from './src/engine/signalRadar';
import { buildLiveSignalRadar } from './server/signalRadarService';
import { computePaperAccountSummary } from './src/engine/paperTrading';
import {
  acknowledgeAlerts,
  addPortfolioPosition,
  cancelSignalById,
  clearReadAlerts,
  closeOrCancelPaperOrderRecord,
  createPriceAlertRuleRecord,
  deleteAlertById,
  deletePriceAlertRuleRecord,
  evaluatePriceAlertRulesWithLivePrices,
  getAlerts,
  getDebateSessions,
  getPaperAccountState,
  getPortfolioState,
  getPriceAlertRules,
  getSignals,
  modifyPaperOrderProtection,
  placePaperOrderRecord,
  pushAlertWithCooldown,
  removePortfolioPosition,
  resetPaperAccountRecord,
  saveBatchSignals,
  saveSignalRecord,
  updateAccountEquity,
  updatePaperOrdersWithLivePrices,
  updatePriceAlertRuleRecord,
  updateSignalsWithLivePrices,
} from './server/storage';
import { fetchOrderBookAndDerivatives } from './server/marketService';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Simple in-memory rate limiter for AI endpoints
  const aiCallsByIp = new Map<string, number[]>();
  function checkAiRateLimit(ip: string): boolean {
    const now = Date.now();
    const list = (aiCallsByIp.get(ip) || []).filter((t) => now - t < 60_000);
    if (list.length >= 12) return false;
    list.push(now);
    aiCallsByIp.set(ip, list);
    return true;
  }

  function computeSignalStats(signals: ReturnType<typeof getDebateSessions>[number]['finalSignal'][]) {
    const directional = signals.filter((s) => s.direction === 'LONG' || s.direction === 'SHORT');
    const closedWins = directional.filter((s) => s.status.startsWith('TP'));
    const closedLosses = directional.filter((s) => s.status === 'SL đạt');
    const closedTotal = closedWins.length + closedLosses.length;

    const longSignals = directional.filter((s) => s.direction === 'LONG');
    const shortSignals = directional.filter((s) => s.direction === 'SHORT');
    const longWins = longSignals.filter((s) => s.status.startsWith('TP')).length;
    const longClosed = longSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;
    const shortWins = shortSignals.filter((s) => s.status.startsWith('TP')).length;
    const shortClosed = shortSignals.filter((s) => s.status.startsWith('TP') || s.status === 'SL đạt').length;

    return {
      totalSignals: signals.length,
      directionalSignals: directional.length,
      closedSampleSize: closedTotal,
      overallWinRatePct: closedTotal > 0 ? Number(((closedWins.length / closedTotal) * 100).toFixed(1)) : null,
      longWinRatePct: longClosed > 0 ? Number(((longWins / longClosed) * 100).toFixed(1)) : null,
      shortWinRatePct: shortClosed > 0 ? Number(((shortWins / shortClosed) * 100).toFixed(1)) : null,
      avgConfidence:
        signals.length > 0
          ? Math.round(signals.reduce((a, b) => a + b.confidenceScore, 0) / signals.length)
          : 0,
      sampleWarning:
        closedTotal < 30
          ? `Cỡ mẫu đã đóng hiện là ${closedTotal} lệnh (< 30 lệnh) — chưa đủ ý nghĩa thống kê để kết luận hiệu suất.`
          : null,
    };
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      timestamp: Date.now(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      sourcesHealth: getAllSourcesHealth(),
    });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      const [overview, news, macro] = await Promise.all([
        buildScannerAndOverview(),
        fetchCryptoNews(),
        fetchMacroContext().catch(() => null),
      ]);
      const priceMap: Record<string, number> = {};
      for (const row of overview.scannerRows) {
        priceMap[row.ticker.symbol] = row.ticker.price;
      }
      if (overview.btcTicker) priceMap.BTCUSDT = overview.btcTicker.price;
      if (overview.ethTicker) priceMap.ETHUSDT = overview.ethTicker.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }

      const { signals } = updateSignalsWithLivePrices(priceMap);
      const { paperAccount } = updatePaperOrdersWithLivePrices(priceMap);
      const priceAlertEval = evaluatePriceAlertRulesWithLivePrices(priceMap);
      const stats = computeSignalStats(signals);
      const { positions, accountEquityUsd } = getPortfolioState();
      const riskSummary = analyzePortfolioRisk(positions, priceMap, accountEquityUsd);

      res.json({
        overview,
        signals,
        stats,
        debates: getDebateSessions(),
        news,
        macro,
        portfolio: { positions, accountEquityUsd, priceMap, riskSummary },
        paperTrading: {
          account: paperAccount,
          summary: computePaperAccountSummary(paperAccount),
        },
        priceAlertRules: priceAlertEval.rules,
        alerts: getAlerts(),
        sourcesHealth: getAllSourcesHealth(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu tổng hợp' });
    }
  });

  app.get('/api/stream/market', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 20_000);

    const unsubscribe = subscribeMarketTicks((ticks, streamHealth) => {
      const priceMap: Record<string, number> = {};
      for (const [sym, t] of Object.entries(ticks)) {
        priceMap[sym] = t.price;
      }
      const sigEval = updateSignalsWithLivePrices(priceMap);
      const paperEval = updatePaperOrdersWithLivePrices(priceMap);
      const priceAlertEval = evaluatePriceAlertRulesWithLivePrices(priceMap);
      const newAlerts = [
        ...sigEval.newlyTriggeredAlerts,
        ...paperEval.newlyTriggeredAlerts,
        ...priceAlertEval.newlyTriggeredAlerts,
      ];
      const compactTicks: Record<string, { price: number; priceChange24hPct: number; volumeQuote: number }> = {};
      for (const [sym, t] of Object.entries(ticks)) {
        compactTicks[sym] = {
          price: t.price,
          priceChange24hPct: t.priceChange24hPct,
          volumeQuote: t.volumeQuote,
        };
      }
      const eventPayload = {
        ts: Date.now(),
        streamHealth,
        ticks: compactTicks,
        signals: sigEval.changed ? sigEval.signals : undefined,
        stats: sigEval.changed ? computeSignalStats(sigEval.signals) : undefined,
        paperTrading: paperEval.changed
          ? {
              account: paperEval.paperAccount,
              summary: computePaperAccountSummary(paperEval.paperAccount),
            }
          : undefined,
        priceAlertRules: priceAlertEval.changed ? priceAlertEval.rules : undefined,
        alerts: newAlerts.length > 0 ? getAlerts() : undefined,
        newAlerts: newAlerts.length > 0 ? newAlerts : undefined,
      };
      res.write(`data: ${JSON.stringify(eventPayload)}\n\n`);
    });

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.get('/api/market/overview', async (_req, res) => {
    try {
      const overview = await buildScannerAndOverview();
      // Trigger automatic threshold alerts on real conditions with cooldown
      if (overview.dataQuality.status === 'ERROR') {
        pushAlertWithCooldown({
          id: `ALT-DATA-${Date.now()}`,
          type: 'DATA_ERROR',
          priority: 'KHẨN CẤP',
          symbol: 'SYSTEM',
          title: 'Lỗi nguồn dữ liệu sàn giao dịch',
          message: overview.dataQuality.warnings.join('; ') || 'Mất kết nối API thị trường.',
          timestamp: Date.now(),
          acknowledged: false,
        });
      }
      if (overview.btcTicker && Math.abs(overview.btcTicker.priceChange24hPct) >= 5.5) {
        const isUp = overview.btcTicker.priceChange24hPct > 0;
        pushAlertWithCooldown({
          id: `ALT-BTC-MOVE-${Date.now()}`,
          type: isUp ? 'BTC_BREAKOUT' : 'BTC_BREAKDOWN',
          priority: 'CAO',
          symbol: 'BTCUSDT',
          title: isUp ? 'BTC bứt phá biên độ mạnh 24h' : 'BTC giảm sâu biên độ 24h',
          message: `BTC biến động ${overview.btcTicker.priceChange24hPct.toFixed(2)}% trong 24h tại vùng giá $${overview.btcTicker.price.toLocaleString('en-US')}.`,
          timestamp: Date.now(),
          acknowledged: false,
        });
      }
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu thị trường' });
    }
  });

  app.get('/api/market/scanner', async (_req, res) => {
    try {
      const overview = await buildScannerAndOverview();
      res.json({
        rows: overview.scannerRows,
        tickersCount: overview.tickersCount,
        regime: overview.regime,
        dataQuality: overview.dataQuality,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi quét thị trường' });
    }
  });

  app.get('/api/market/heatmap', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const heatmap = await fetchTop50HeatmapCoins(forceRefresh);
      res.json(heatmap);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu bản đồ nhiệt Top 50',
      });
    }
  });

  app.get('/api/market/coin/:symbol', async (req, res) => {
    try {
      const symbol = req.params.symbol;
      const timeframe = (req.query.timeframe as Timeframe) || '1h';
      const data = await buildCoinDeepDive(symbol, timeframe);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải phân tích coin' });
    }
  });

  app.get('/api/market/klines/:symbol', async (req, res) => {
    try {
      const rawSymbol = String(req.params.symbol || 'BTCUSDT').toUpperCase().trim();
      const allowedTf: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
      const requestedTf = String(req.query.timeframe || '15m') as Timeframe;
      const timeframe: Timeframe = allowedTf.includes(requestedTf) ? requestedTf : '15m';
      const rawLimit = Number(req.query.limit || 84);
      const limit = Number.isFinite(rawLimit) ? Math.min(120, Math.max(20, Math.round(rawLimit))) : 84;

      const { candles, quality } = await fetchKlines(rawSymbol, timeframe, limit);
      const liveTick = getAllLiveTicks().get(rawSymbol);
      const liveCandles = applyLiveTickToCandles(candles, liveTick?.price, timeframe);

      res.json({
        symbol: rawSymbol,
        timeframe,
        candles: liveCandles,
        quality,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu nến thị trường',
      });
    }
  });

  app.get('/api/market/volatility-forecast/:symbol', async (req, res) => {
    try {
      const symbol = req.params.symbol || 'BTCUSDT';
      const forceRefresh = req.query.refresh === '1';
      const forecast = await generateVolatilityForecast24h(symbol, forceRefresh);
      res.json(forecast);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tạo dự báo biến động 24h',
      });
    }
  });

  app.get('/api/market/volatility-analysis-24h', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const limit = Number(req.query.limit || 10);
      const summary = await computeTopCoinsVolatility24h(limit, forceRefresh);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi phân tích độ lệch chuẩn giá 24h',
      });
    }
  });

  app.get('/api/market/correlation-matrix', async (req, res) => {
    try {
      const windowParam = req.query.window;
      const window =
        windowParam === '24h' || windowParam === '30d' ? windowParam : '7d';
      const limit = Number(req.query.limit || 8);
      const forceRefresh = req.query.refresh === '1';
      const matrix = await computeTopCoinsCorrelationMatrix(
        window,
        limit,
        forceRefresh
      );
      res.json(matrix);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tính ma trận tương quan giá',
      });
    }
  });

  app.get('/api/market/onchain-flow', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const summary = await fetchLiveOnChainFlow(forceRefresh);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu dòng tiền On-chain',
      });
    }
  });

  app.get('/api/market/macro', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const summary = await fetchMacroContext(forceRefresh);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu Vĩ mô & Dòng vốn ETF',
      });
    }
  });

  app.get('/api/market/cvd-liquidation/:symbol', async (req, res) => {
    try {
      const symbol = req.params.symbol || 'BTCUSDT';
      const timeframe = (req.query.timeframe as Timeframe) || '1h';
      const summary = await buildCvdLiquidationForSymbol(symbol, timeframe);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi phân tích phân kỳ CVD & Cụm thanh lý',
      });
    }
  });

  app.get('/api/market/price-forecast/:symbol', async (req, res) => {
    try {
      const symbol = req.params.symbol || 'BTCUSDT';
      const timeframe = (req.query.timeframe as Timeframe) || '1h';
      const horizonSteps = Number(req.query.horizon) === 24 ? 24 : 12;
      const forceRefresh = req.query.refresh === '1';
      const forecast = await generateShortTermPriceForecast({
        symbol,
        timeframe,
        horizonSteps,
        forceRefresh,
      });
      res.json(forecast);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tạo dự báo giá ngắn hạn AI',
      });
    }
  });

  app.get('/api/market/long-term-forecast/:symbol', async (req, res) => {
    try {
      const symbol = req.params.symbol || 'BTCUSDT';
      const modeParam = String(req.query.mode || 'MONTHLY').toUpperCase();
      const mode = modeParam === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const forceRefresh = req.query.refresh === '1';
      const forecast = await generateLongTermRegressionForecast({
        symbol,
        mode,
        forceRefresh,
      });
      res.json(forecast);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi tính hồi quy tuyến tính dài hạn',
      });
    }
  });

  app.get('/api/market/sentiment', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const sentiment = await generateAiMarketSentiment(forceRefresh);
      res.json(sentiment);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tổng hợp phân tích tâm lý thị trường',
      });
    }
  });

  app.get('/api/news', async (_req, res) => {
    try {
      const items = await fetchCryptoNews();
      res.json({ items, fetchedAt: Date.now() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải tin tức' });
    }
  });

  app.get('/api/news/digest', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const result = await generateAiNewsDigest(forceRefresh);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: formatGeminiErrorVi(err) || 'Lỗi tổng hợp bản tin AI Digest',
      });
    }
  });

  app.post('/api/agents/analyze', async (req, res) => {
    const ip = req.ip || 'local';
    if (!checkAiRateLimit(ip)) {
      res.status(429).json({ error: 'Vượt giới hạn tần suất phân tích AI (tối đa 12 lượt/phút). Vui lòng chờ giây lát.' });
      return;
    }
    try {
      const symbol = String(req.body?.symbol || 'BTCUSDT').toUpperCase();
      const timeframe = (req.body?.timeframe as Timeframe) || '1h';
      const mode = (req.body?.mode as AnalysisMode) || 'full_debate';
      const session = await runMultiAgentAnalysis({ symbol, timeframe, mode });
      res.json(session);
    } catch (err) {
      res.status(500).json({ error: formatGeminiErrorVi(err) || 'Lỗi điều phối Multi-Agent' });
    }
  });

  app.get('/api/debates', (_req, res) => {
    res.json({ debates: getDebateSessions() });
  });

  app.get('/api/signals', async (_req, res) => {
    try {
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }

      const { signals } = updateSignalsWithLivePrices(priceMap);
      const stats = computeSignalStats(signals);
      res.json({ signals, stats });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải lịch sử tín hiệu' });
    }
  });

  app.get('/api/signals/live-radar', async (req, res) => {
    try {
      const tfParam = String(req.query.timeframe || '1h') as Timeframe;
      const forceRefresh = req.query.refresh === '1';
      const radar = await buildLiveSignalRadar(tfParam, forceRefresh);
      res.json(radar);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi quét Radar tín hiệu trực tiếp',
      });
    }
  });

  app.post('/api/signals/scan', async (req, res) => {
    try {
      const tfParam = String(req.body?.timeframe || '1h') as Timeframe;
      const maxPublish = Math.min(5, Math.max(1, Number(req.body?.maxPublish) || 3));
      const radar = await buildLiveSignalRadar(tfParam, true);
      const existing = getSignals();
      const chosen = selectNewSignalsToPublish(radar.candidates, existing, {
        maxPublish,
      });
      const { added, signals } = saveBatchSignals(chosen);
      for (const sig of added) {
        if (sig.qualityTier === 'S3' || sig.qualityTier === 'S4') {
          pushAlertWithCooldown(
            {
              id: `ALT-SIG-${sig.signalId}`,
              type: 'SIGNAL_CONFIRMATION',
              priority: sig.qualityTier === 'S4' ? 'KHẨN CẤP' : 'CAO',
              symbol: sig.symbol,
              title: `Tín hiệu Radar mới: ${sig.symbol} ${sig.direction} (${sig.qualityTier})`,
              message: `Khung ${sig.timeframe.toUpperCase()} · Entry ${sig.entryZone.min}–${sig.entryZone.max} · R:R 1:${sig.riskReward} · Conf ${sig.confidenceScore}/100`,
              timestamp: Date.now(),
              acknowledged: false,
              suggestedSide: sig.direction === 'SHORT' ? 'SHORT' : 'LONG',
            },
            60_000
          );
        }
      }
      const stats = computeSignalStats(signals);
      res.json({ added, signals, stats, radar, alerts: getAlerts() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi quét và phát hành tín hiệu mới',
      });
    }
  });

  app.post('/api/signals/lock', async (req, res) => {
    try {
      const symbol = String(req.body?.symbol || '').toUpperCase().trim();
      const tfParam = String(req.body?.timeframe || '1h') as Timeframe;
      if (!symbol) {
        res.status(400).json({ error: 'Thiếu mã tài sản (symbol).' });
        return;
      }
      const deep = await buildCoinDeepDive(symbol, tfParam);
      const verifiedSig = deep.preliminarySignal;
      const existing = getSignals();
      const recentDup = existing.find(
        (ex) =>
          ex.symbol === verifiedSig.symbol &&
          ex.timeframe === verifiedSig.timeframe &&
          ex.direction === verifiedSig.direction &&
          Date.now() - ex.detectedAt < 900_000
      );
      if (recentDup) {
        const stats = computeSignalStats(existing);
        res.json({ signal: recentDup, alreadyExists: true, signals: existing, stats });
        return;
      }
      saveSignalRecord(verifiedSig);
      const signals = getSignals();
      const stats = computeSignalStats(signals);
      res.json({ signal: verifiedSig, alreadyExists: false, signals, stats });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi khóa tín hiệu vào sổ cái',
      });
    }
  });

  app.post('/api/signals/:id/cancel', (req, res) => {
    const updated = cancelSignalById(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Không tìm thấy tín hiệu' });
      return;
    }
    res.json({ signal: updated });
  });

  app.post('/api/backtest', async (req, res) => {
    try {
      const cfg = req.body as Partial<BacktestConfig>;
      const symbol = String(cfg.symbol || 'BTCUSDT').toUpperCase();
      const timeframe = (cfg.timeframe as Timeframe) || '1h';
      const { candles, quality } = await fetchKlines(symbol, timeframe, 500);
      if (candles.length < 40 || quality.status === 'ERROR') {
        res.status(400).json({
          error: 'Không đủ dữ liệu nến lịch sử thực tế từ sàn để chạy Backtest.',
          warnings: quality.warnings,
        });
        return;
      }

      const config: BacktestConfig = {
        symbol,
        strategy: cfg.strategy || 'Trend Following',
        timeframe,
        initialCapital: Math.max(100, Number(cfg.initialCapital) || 10000),
        feePct: Math.max(0, Number(cfg.feePct ?? 0.05)),
        slippageBps: Math.max(0, Number(cfg.slippageBps ?? 5)),
        fundingRatePer8hPct: Number(cfg.fundingRatePer8hPct ?? 0.01),
        riskPerTradePct: Math.min(10, Math.max(0.2, Number(cfg.riskPerTradePct ?? 1.5))),
        stopLossAtrMult: Math.max(0.5, Number(cfg.stopLossAtrMult ?? 1.8)),
        takeProfitRR: Math.max(1.0, Number(cfg.takeProfitRR ?? 2.2)),
        allowShort: cfg.allowShort !== false,
      };

      const result = runBacktest(candles, config);
      res.json({ result, dataQuality: quality });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi chạy Backtest' });
    }
  });

  app.get('/api/portfolio', async (_req, res) => {
    try {
      const { positions, accountEquityUsd } = getPortfolioState();
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        if (tick.price > 0) priceMap[sym] = tick.price;
      }
      const riskSummary = analyzePortfolioRisk(positions, priceMap, accountEquityUsd);
      res.json({ positions, accountEquityUsd, priceMap, riskSummary });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải danh mục' });
    }
  });

  app.post('/api/portfolio', (req, res) => {
    const body = req.body as Partial<PortfolioPosition> & { accountEquityUsd?: number; onlyEquity?: boolean };
    if (body.onlyEquity) {
      const eq = Number(body.accountEquityUsd);
      if (!Number.isFinite(eq) || eq <= 0) {
        res.status(400).json({ error: 'Vốn tài khoản (accountEquityUsd) phải lớn hơn 0.' });
        return;
      }
      const updated = updateAccountEquity(eq);
      res.json(updated);
      return;
    }

    const symbol = String(body.symbol || '').toUpperCase().trim();
    const side: 'LONG' | 'SHORT' = body.side === 'SHORT' ? 'SHORT' : 'LONG';
    const entryPrice = Number(body.entryPrice);
    const quantity = Number(body.quantity);
    const stopLoss = Number(body.stopLoss);
    const rawLeverage = body.leverage !== undefined ? Number(body.leverage) : 1;

    if (
      !symbol ||
      !Number.isFinite(entryPrice) ||
      entryPrice <= 0 ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(stopLoss) ||
      stopLoss <= 0
    ) {
      res.status(400).json({
        error: 'Thông tin vị thế bắt buộc không hợp lệ (Mã, Giá vào > 0, Khối lượng > 0, Stop Loss > 0).',
      });
      return;
    }

    if (!Number.isFinite(rawLeverage) || rawLeverage < 1 || rawLeverage > 50) {
      res.status(400).json({ error: 'Đòn bẩy danh mục phải nằm trong khoảng 1x – 50x.' });
      return;
    }

    const takeProfit =
      body.takeProfit !== undefined
        ? Number(body.takeProfit)
        : side === 'SHORT'
        ? entryPrice * 0.95
        : entryPrice * 1.05;

    if (!Number.isFinite(takeProfit) || takeProfit <= 0) {
      res.status(400).json({ error: 'Take Profit phải lớn hơn 0.' });
      return;
    }

    if (side === 'LONG') {
      if (stopLoss >= entryPrice || takeProfit <= entryPrice) {
        res.status(400).json({
          error: 'Vị thế LONG yêu cầu Stop Loss < Giá vào < Take Profit.',
        });
        return;
      }
    } else {
      if (stopLoss <= entryPrice || takeProfit >= entryPrice) {
        res.status(400).json({
          error: 'Vị thế SHORT yêu cầu Take Profit < Giá vào < Stop Loss.',
        });
        return;
      }
    }

    const safeEquity =
      body.accountEquityUsd !== undefined &&
      Number.isFinite(Number(body.accountEquityUsd)) &&
      Number(body.accountEquityUsd) > 0
        ? Number(body.accountEquityUsd)
        : undefined;

    const pos: PortfolioPosition = {
      id: `POS-${Date.now().toString(36).toUpperCase()}`,
      symbol,
      side,
      entryPrice,
      quantity,
      leverage: Math.round(rawLeverage),
      stopLoss,
      takeProfit,
      openedAt:
        Number.isFinite(Number(body.openedAt)) && Number(body.openedAt) > 0
          ? Number(body.openedAt)
          : Date.now(),
    };
    const updated = addPortfolioPosition(pos, safeEquity);
    res.json(updated);
  });

  app.delete('/api/portfolio/:id', (req, res) => {
    const updated = removePortfolioPosition(req.params.id);
    res.json(updated);
  });

  app.get('/api/alerts', (_req, res) => {
    res.json({ alerts: getAlerts(), rules: getPriceAlertRules() });
  });

  app.post('/api/alerts/ack', (req, res) => {
    const alerts = acknowledgeAlerts(req.body?.id);
    res.json({ alerts });
  });

  app.post('/api/alerts/clear-read', (_req, res) => {
    const alerts = clearReadAlerts();
    res.json({ alerts });
  });

  app.delete('/api/alerts/:id', (req, res) => {
    const alerts = deleteAlertById(req.params.id);
    res.json({ alerts });
  });

  // Custom Price Threshold Rules APIs
  app.get('/api/price-alerts', (_req, res) => {
    res.json({ rules: getPriceAlertRules(), alerts: getAlerts() });
  });

  app.post('/api/price-alerts', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const symbol = String(body.symbol || 'BTCUSDT').toUpperCase().trim();
      let liveMarketPrice = getAllLiveTicks().get(symbol)?.price || 0;
      if (!liveMarketPrice) {
        const { tickers } = await fetchAllTickers();
        liveMarketPrice = tickers.find((t) => t.symbol === symbol)?.price || 0;
      }
      if (!liveMarketPrice || liveMarketPrice <= 0) {
        res.status(400).json({ error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.` });
        return;
      }

      const condition =
        body.condition === 'ABOVE' || body.condition === 'BELOW' || body.condition === 'CROSS_ENTRY_ZONE'
          ? body.condition
          : 'ABOVE';

      const result = createPriceAlertRuleRecord(
        {
          symbol,
          condition,
          targetPrice: body.targetPrice !== undefined ? Number(body.targetPrice) : undefined,
          zoneMin: body.zoneMin !== undefined ? Number(body.zoneMin) : undefined,
          zoneMax: body.zoneMax !== undefined ? Number(body.zoneMax) : undefined,
          note: typeof body.note === 'string' ? body.note : undefined,
          suggestedSide:
            body.suggestedSide === 'LONG' || body.suggestedSide === 'SHORT'
              ? body.suggestedSide
              : undefined,
          repeatMode: body.repeatMode === 'RECURRING' ? 'RECURRING' : 'ONCE',
          pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : true,
        },
        liveMarketPrice
      );

      if (result.error) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({
        rule: result.rule,
        rules: result.rules,
        alerts: result.alerts,
        newlyTriggeredAlerts: result.newlyTriggeredAlerts,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tạo ngưỡng cảnh báo giá' });
    }
  });

  app.patch('/api/price-alerts/:id', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const result = updatePriceAlertRuleRecord(req.params.id, {
      status: body.status === 'ACTIVE' || body.status === 'PAUSED' ? body.status : undefined,
      pushEnabled: typeof body.pushEnabled === 'boolean' ? body.pushEnabled : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
      repeatMode: body.repeatMode === 'ONCE' || body.repeatMode === 'RECURRING' ? body.repeatMode : undefined,
      targetPrice: body.targetPrice !== undefined ? Number(body.targetPrice) : undefined,
      zoneMin: body.zoneMin !== undefined ? Number(body.zoneMin) : undefined,
      zoneMax: body.zoneMax !== undefined ? Number(body.zoneMax) : undefined,
    });
    if (result.error) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json({ rule: result.rule, rules: result.rules });
  });

  app.delete('/api/price-alerts/:id', (req, res) => {
    const rules = deletePriceAlertRuleRecord(req.params.id);
    res.json({ rules });
  });

  // Paper Trading Simulation & Smart Order Tracking APIs
  app.get('/api/paper-trading', async (_req, res) => {
    try {
      const { tickers } = await fetchAllTickers();
      const priceMap: Record<string, number> = {};
      for (const t of tickers) priceMap[t.symbol] = t.price;
      for (const [sym, tick] of getAllLiveTicks().entries()) {
        priceMap[sym] = tick.price;
      }
      const { paperAccount } = updatePaperOrdersWithLivePrices(priceMap);
      res.json({
        account: paperAccount,
        summary: computePaperAccountSummary(paperAccount),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải tài khoản mô phỏng' });
    }
  });

  app.post('/api/paper-trading/order', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const symbol = String(body.symbol || 'BTCUSDT').toUpperCase().trim();
      const liveTick = getAllLiveTicks().get(symbol);
      const { tickers } = await fetchAllTickers();
      const ticker = tickers.find((t) => t.symbol === symbol);
      const liveMarketPrice = liveTick?.price || ticker?.price || 0;

      if (!liveMarketPrice || liveMarketPrice <= 0) {
        res.status(400).json({ error: `Không lấy được giá thị trường trực tiếp cho ${symbol}.` });
        return;
      }

      const deriv = await fetchOrderBookAndDerivatives(symbol, liveMarketPrice);
      const result = placePaperOrderRecord({
        symbol,
        side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
        orderType: body.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
        leverage: Number(body.leverage) || 1,
        quantity: Number(body.quantity),
        liveMarketPrice,
        bestBid: deriv.orderBook?.bestBid,
        bestAsk: deriv.orderBook?.bestAsk,
        limitPrice: body.limitPrice ? Number(body.limitPrice) : undefined,
        stopLoss: Number(body.stopLoss),
        takeProfit1: body.takeProfit1 ? Number(body.takeProfit1) : undefined,
        takeProfit2: Number(body.takeProfit2),
        trailingStopPct: body.trailingStopPct ? Number(body.trailingStopPct) : undefined,
        autoBreakeven: Boolean(body.autoBreakeven),
        signalId: body.signalId ? String(body.signalId) : undefined,
      });

      if (result.error) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({
        order: result.order,
        account: result.paperAccount,
        summary: computePaperAccountSummary(result.paperAccount),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đặt lệnh mô phỏng' });
    }
  });

  app.patch('/api/paper-trading/order/:id', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const result = modifyPaperOrderProtection(req.params.id, {
      stopLoss: body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
      takeProfit1: body.takeProfit1 !== undefined ? Number(body.takeProfit1) : undefined,
      takeProfit2: body.takeProfit2 !== undefined ? Number(body.takeProfit2) : undefined,
      trailingStopPct: body.trailingStopPct !== undefined ? Number(body.trailingStopPct) : undefined,
      autoBreakeven: typeof body.autoBreakeven === 'boolean' ? body.autoBreakeven : undefined,
    });
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      order: result.order,
      account: result.paperAccount,
      summary: computePaperAccountSummary(result.paperAccount),
    });
  });

  app.post('/api/paper-trading/order/:id/close', async (req, res) => {
    try {
      const account = getPaperAccountState();
      const target = account.orders.find((o) => o.orderId === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Không tìm thấy lệnh mô phỏng.' });
        return;
      }
      let livePrice = getAllLiveTicks().get(target.symbol)?.price;
      if (!livePrice) {
        const { tickers } = await fetchAllTickers();
        livePrice = tickers.find((t) => t.symbol === target.symbol)?.price;
      }
      const result = closeOrCancelPaperOrderRecord(req.params.id, livePrice);
      if (result.error) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({
        order: result.order,
        account: result.paperAccount,
        summary: computePaperAccountSummary(result.paperAccount),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đóng lệnh mô phỏng' });
    }
  });

  app.post('/api/paper-trading/reset', (req, res) => {
    const rawBalance = req.body?.initialBalanceUsd;
    let initialBalanceUsd = 10000;
    if (rawBalance !== undefined) {
      const parsed = Number(rawBalance);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        res.status(400).json({ error: 'Số dư khởi tạo tài khoản mô phỏng phải lớn hơn 0.' });
        return;
      }
      initialBalanceUsd = parsed;
    }
    const account = resetPaperAccountRecord(initialBalanceUsd);
    res.json({
      account,
      summary: computePaperAccountSummary(account),
    });
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API endpoint không tồn tại: ${req.originalUrl}` });
  });

  // Vite dev middleware or static production assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startLiveMarketStream();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS CRYPTO INTELLIGENCE AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
