import { fuseExchangePrices, VenueName, VenuePriceQuote } from '../src/engine/dataFusion';
import { DataSourceHealth } from '../src/engine/types';

export interface LiveMiniTick {
  symbol: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volumeBase: number;
  volumeQuote: number;
  priceChange24hPct: number;
  updatedAt: number;
  venuePrices?: Partial<Record<VenueName, number>>;
  venueUpdatedAt?: Partial<Record<VenueName, number>>;
  consensusSources?: number;
  crossExchangeSpreadBps?: number;
  leadVenue?: VenueName | null;
  velocity1mPct?: number | null;
}

type TickSubscriber = (ticks: Record<string, LiveMiniTick>, health: DataSourceHealth) => void;

const DEFAULT_STREAM_SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT',
  'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT', 'TONUSDT', 'TRXUSDT',
  'DOTUSDT', 'NEARUSDT', 'APTUSDT', 'LTCUSDT', 'BCHUSDT', 'UNIUSDT',
  'AAVEUSDT', 'PEPEUSDT', 'ARBUSDT', 'OPUSDT', 'TAOUSDT', 'FETUSDT',
];

let trackedLiquidSymbols: string[] = [...DEFAULT_STREAM_SYMBOLS];

const liveTickMap = new Map<string, LiveMiniTick>();
const priceHistoryMap = new Map<string, Array<{ t: number; p: number }>>();
const dirtySymbols = new Set<string>();
const subscribers = new Set<TickSubscriber>();

const BINANCE_WS_ENDPOINTS = [
  'wss://stream.binance.com:9443/ws/!miniTicker@arr',
  'wss://data-stream.binance.vision/ws/!miniTicker@arr',
] as const;
const BYBIT_SPOT_WS = 'wss://stream.bybit.com/v5/public/spot';
const OKX_SPOT_WS = 'wss://ws.okx.com:8443/ws/v5/public';

let isStopping = false;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let lastSeededAt = 0;

interface VenueSocketState {
  ws: WebSocket | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  reconnectAttempt: number;
  endpointIdx: number;
  connectedAt: number;
  lastMessageAt: number;
  lastLatencyMs: number;
  status: DataSourceHealth['status'];
  subscribedSymbols: Set<string>;
}

function createVenueState(): VenueSocketState {
  return {
    ws: null,
    reconnectTimer: null,
    watchdogTimer: null,
    pingTimer: null,
    reconnectAttempt: 0,
    endpointIdx: 0,
    connectedAt: 0,
    lastMessageAt: 0,
    lastLatencyMs: 0,
    status: 'OFFLINE',
    subscribedSymbols: new Set(),
  };
}

const binanceState = createVenueState();
const bybitState = createVenueState();
const okxState = createVenueState();

export function getLiveTick(symbol: string): LiveMiniTick | undefined {
  return liveTickMap.get(symbol.toUpperCase());
}

export function getAllLiveTicks(): Map<string, LiveMiniTick> {
  return liveTickMap;
}

function recordPriceHistory(symbol: string, price: number, now: number): number | null {
  let hist = priceHistoryMap.get(symbol);
  if (!hist) {
    hist = [];
    priceHistoryMap.set(symbol, hist);
  }
  const last = hist[hist.length - 1];
  if (!last || now - last.t >= 2_500) {
    hist.push({ t: now, p: price });
  } else {
    last.p = price;
    last.t = now;
  }
  const cutoff = now - 65_000;
  while (hist.length > 0 && hist[0].t < cutoff) {
    hist.shift();
  }
  if (hist.length >= 2 && now - hist[0].t >= 10_000 && hist[0].p > 0) {
    return Number((((price - hist[0].p) / hist[0].p) * 100).toFixed(3));
  }
  return null;
}

function applyVenueQuote(params: {
  symbol: string;
  venue: VenueName;
  price: number;
  now: number;
  open24h?: number;
  high24h?: number;
  low24h?: number;
  volumeBase?: number;
  volumeQuote?: number;
  priceChange24hPct?: number;
}) {
  const { symbol, venue, price, now } = params;
  if (!symbol.endsWith('USDT') || !Number.isFinite(price) || price <= 0) return;

  const existing = liveTickMap.get(symbol);
  const nextVenuePrices: Partial<Record<VenueName, number>> = {
    ...(existing?.venuePrices ?? {}),
    [venue]: price,
  };
  const nextVenueUpdatedAt: Partial<Record<VenueName, number>> = {
    ...(existing?.venueUpdatedAt ?? {}),
    [venue]: now,
  };

  // Prune stale venue quotes > 45s old if fresh alternatives exist
  const freshQuotes: VenuePriceQuote[] = [];
  (['Binance', 'Bybit', 'OKX'] as VenueName[]).forEach((v) => {
    const qp = nextVenuePrices[v];
    const qt = nextVenueUpdatedAt[v] ?? 0;
    if (typeof qp === 'number' && qp > 0 && now - qt <= 45_000) {
      freshQuotes.push({ venue: v, price: qp });
    }
  });

  const fused = fuseExchangePrices(
    freshQuotes.length > 0 ? freshQuotes : [{ venue, price }]
  );
  const consensusPrice = fused.consensusPrice || price;

  const prevPrice = existing?.price ?? price;
  const movedSignificant =
    prevPrice > 0 && Math.abs((price - prevPrice) / prevPrice) * 10_000 >= 0.4;
  const leadVenue: VenueName | null = movedSignificant
    ? venue
    : existing?.leadVenue ?? venue;

  const open24h =
    params.open24h && params.open24h > 0
      ? params.open24h
      : existing?.open24h ?? price;
  const priceChange24hPct =
    typeof params.priceChange24hPct === 'number' &&
    Number.isFinite(params.priceChange24hPct)
      ? Number(params.priceChange24hPct.toFixed(2))
      : open24h > 0
      ? Number((((consensusPrice - open24h) / open24h) * 100).toFixed(2))
      : existing?.priceChange24hPct ?? 0;

  const high24h = Math.max(
    existing?.high24h ?? 0,
    params.high24h && params.high24h > 0 ? params.high24h : 0,
    consensusPrice
  );
  const candidateLow = [
    existing?.low24h,
    params.low24h && params.low24h > 0 ? params.low24h : undefined,
    consensusPrice,
  ].filter((v): v is number => typeof v === 'number' && v > 0);
  const low24h = candidateLow.length > 0 ? Math.min(...candidateLow) : consensusPrice;

  const volumeBase =
    venue === 'Binance' && params.volumeBase
      ? params.volumeBase
      : Math.max(existing?.volumeBase ?? 0, params.volumeBase ?? 0);
  const volumeQuote =
    venue === 'Binance' && params.volumeQuote
      ? params.volumeQuote
      : Math.max(existing?.volumeQuote ?? 0, params.volumeQuote ?? 0);

  const velocity1mPct = recordPriceHistory(symbol, consensusPrice, now);

  liveTickMap.set(symbol, {
    symbol,
    price: consensusPrice,
    open24h,
    high24h,
    low24h,
    volumeBase,
    volumeQuote,
    priceChange24hPct,
    updatedAt: now,
    venuePrices: nextVenuePrices,
    venueUpdatedAt: nextVenueUpdatedAt,
    consensusSources: fused.acceptedVenues.length,
    crossExchangeSpreadBps: fused.spreadBps,
    leadVenue,
    velocity1mPct,
  });

  dirtySymbols.add(symbol);
}

export function seedLiveTicksFromMarketTickers(
  tickers: Array<{
    symbol: string;
    price: number;
    priceChange24hPct: number;
    high24h: number;
    low24h: number;
    volume24hBase: number;
    volume24hQuote: number;
    venuePrices?: Partial<Record<VenueName, number>>;
    consensusSources?: number;
    crossExchangeSpreadBps?: number;
  }>
): void {
  const now = Date.now();
  let seededAny = false;
  const top24 = tickers
    .slice(0, 24)
    .map((t) => t.symbol)
    .filter((s) => s.endsWith('USDT'));
  if (top24.length >= 8) {
    trackedLiquidSymbols = top24;
    if (bybitState.ws?.readyState === WebSocket.OPEN) {
      syncBybitSubscriptions(bybitState.ws);
    }
    if (okxState.ws?.readyState === WebSocket.OPEN) {
      syncOkxSubscriptions(okxState.ws);
    }
  }

  for (const t of tickers.slice(0, 80)) {
    if (!t.symbol || !Number.isFinite(t.price) || t.price <= 0) continue;
    const existing = liveTickMap.get(t.symbol);
    // Never overwrite fresh WebSocket ticks; only seed missing or stale (>45s) entries
    if (existing && now - existing.updatedAt < 45_000) continue;
    const pctDivisor = 1 + (t.priceChange24hPct || 0) / 100;
    const open24h = pctDivisor > 0 ? t.price / pctDivisor : t.price;
    liveTickMap.set(t.symbol, {
      symbol: t.symbol,
      price: t.price,
      open24h,
      high24h: t.high24h > 0 ? t.high24h : t.price,
      low24h: t.low24h > 0 ? t.low24h : t.price,
      volumeBase: t.volume24hBase || 0,
      volumeQuote: t.volume24hQuote || 0,
      priceChange24hPct: t.priceChange24hPct || 0,
      updatedAt: now,
      venuePrices: t.venuePrices ?? { Binance: t.price },
      consensusSources: t.consensusSources ?? (t.venuePrices ? Object.keys(t.venuePrices).length : 1),
      crossExchangeSpreadBps: t.crossExchangeSpreadBps ?? 0,
      leadVenue: null,
      velocity1mPct: existing?.velocity1mPct ?? null,
    });
    seededAny = true;
  }
  if (seededAny) {
    lastSeededAt = now;
  }
}

function evaluateVenueEffectiveStatus(state: VenueSocketState, staleThresholdMs = 22_000): DataSourceHealth['status'] {
  const ageMs = state.lastMessageAt > 0 ? Date.now() - state.lastMessageAt : Infinity;
  if (state.status === 'ONLINE' && ageMs < staleThresholdMs) return 'ONLINE';
  if (state.status === 'DEGRADED' || (state.lastMessageAt > 0 && ageMs < 60_000)) return 'DEGRADED';
  return 'OFFLINE';
}

export function getMultiVenueStreamHealth(): DataSourceHealth[] {
  const bStatus = evaluateVenueEffectiveStatus(binanceState, 16_000);
  const byStatus = evaluateVenueEffectiveStatus(bybitState, 30_000);
  const okStatus = evaluateVenueEffectiveStatus(okxState, 30_000);

  return [
    {
      id: 'binance_ws',
      name: 'Binance WS Stream',
      role: 'Tick Spot toàn thị trường (!miniTicker@arr)',
      status: bStatus,
      latencyMs: binanceState.lastLatencyMs,
      lastUpdatedAt: binanceState.lastMessageAt || binanceState.connectedAt || lastSeededAt,
      recordsCount: liveTickMap.size,
      detail:
        bStatus === 'ONLINE'
          ? `${liveTickMap.size} cặp sub-second`
          : 'Tự động xoay mirror / SWR dự phòng',
    },
    {
      id: 'bybit_ws',
      name: 'Bybit WS Stream',
      role: `Đối chiếu Top ${trackedLiquidSymbols.length} Spot thời gian thực`,
      status: byStatus,
      latencyMs: bybitState.lastLatencyMs,
      lastUpdatedAt: bybitState.lastMessageAt || bybitState.connectedAt,
      recordsCount: bybitState.subscribedSymbols.size,
      detail:
        byStatus === 'ONLINE'
          ? `Đồng bộ ${bybitState.subscribedSymbols.size} cặp Spot`
          : 'Đang kết nối lại Bybit Spot WS',
    },
    {
      id: 'okx_ws',
      name: 'OKX WS Stream',
      role: `Đồng thuận 3 sàn Top ${trackedLiquidSymbols.length} Spot`,
      status: okStatus,
      latencyMs: okxState.lastLatencyMs,
      lastUpdatedAt: okxState.lastMessageAt || okxState.connectedAt,
      recordsCount: okxState.subscribedSymbols.size,
      detail:
        okStatus === 'ONLINE'
          ? `Đồng bộ ${okxState.subscribedSymbols.size} cặp Spot`
          : 'Đang kết nối lại OKX Spot WS',
    },
  ];
}

export function getStreamHealth(): DataSourceHealth {
  const venues = getMultiVenueStreamHealth();
  const onlineVenues = venues.filter((v) => v.status === 'ONLINE');
  const onlineNames = onlineVenues.map((v) => v.name.replace(' WS Stream', ''));
  const latencies = onlineVenues.map((v) => v.latencyMs).filter((ms) => ms > 0);
  const avgLatency =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : binanceState.lastLatencyMs;

  const status: DataSourceHealth['status'] =
    onlineVenues.length >= 1
      ? 'ONLINE'
      : liveTickMap.size > 0 && Date.now() - lastSeededAt < 60_000
      ? 'DEGRADED'
      : 'OFFLINE';

  return {
    id: 'multi_venue_ws',
    name:
      onlineNames.length > 0
        ? `Multi-Venue WS (${onlineNames.join(' + ')})`
        : 'Multi-Venue WebSocket Engine',
    role: 'Luồng đồng thuận Spot đa sàn thời gian thực',
    status,
    latencyMs: avgLatency,
    lastUpdatedAt:
      Math.max(
        binanceState.lastMessageAt,
        bybitState.lastMessageAt,
        okxState.lastMessageAt,
        lastSeededAt
      ) || Date.now(),
    recordsCount: liveTickMap.size,
    detail:
      onlineNames.length > 0
        ? `${onlineNames.length}/3 sàn WS trực tuyến (${onlineNames.join(' · ')}) · ${liveTickMap.size} cặp`
        : liveTickMap.size > 0
        ? `Đã nạp ${liveTickMap.size} cặp khởi tạo · Đang nối lại WS đa sàn`
        : 'Tự động kết nối lại / Dùng REST SWR dự phòng',
  };
}

export function subscribeMarketTicks(cb: TickSubscriber): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

function flushDirtyTicks() {
  if (subscribers.size === 0 || dirtySymbols.size === 0) return;
  const payload: Record<string, LiveMiniTick> = {};
  for (const sym of dirtySymbols) {
    const tick = liveTickMap.get(sym);
    if (tick) payload[sym] = tick;
  }
  dirtySymbols.clear();
  const health = getStreamHealth();
  for (const sub of subscribers) {
    try {
      sub(payload, health);
    } catch {
      // Ignore closed subscriber errors
    }
  }
}

function clearTimers(state: VenueSocketState) {
  if (state.watchdogTimer) {
    clearTimeout(state.watchdogTimer);
    state.watchdogTimer = null;
  }
  if (state.pingTimer) {
    clearInterval(state.pingTimer);
    state.pingTimer = null;
  }
}

function scheduleReconnect(
  state: VenueSocketState,
  connectFn: () => void,
  endpointCount = 1
) {
  if (isStopping || state.reconnectTimer) return;
  if (endpointCount > 1) {
    state.endpointIdx = (state.endpointIdx + 1) % endpointCount;
  }
  const jitter = (state.reconnectAttempt % 3) * 250;
  const delayMs =
    state.reconnectAttempt === 0
      ? 400
      : Math.min(28_000, 1200 * Math.pow(1.55, state.reconnectAttempt - 1) + jitter);
  state.reconnectAttempt++;
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    connectFn();
  }, delayMs);
}

function connectBinanceWs() {
  if (isStopping || typeof WebSocket === 'undefined') return;
  if (
    binanceState.ws &&
    (binanceState.ws.readyState === WebSocket.OPEN ||
      binanceState.ws.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const endpoint =
    BINANCE_WS_ENDPOINTS[binanceState.endpointIdx] ?? BINANCE_WS_ENDPOINTS[0];
  const startMs = Date.now();
  clearTimers(binanceState);

  try {
    const ws = new WebSocket(endpoint);
    binanceState.ws = ws;

    binanceState.watchdogTimer = setTimeout(() => {
      binanceState.watchdogTimer = null;
      if (binanceState.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
        binanceState.ws = null;
        binanceState.status = 'DEGRADED';
        scheduleReconnect(binanceState, connectBinanceWs, BINANCE_WS_ENDPOINTS.length);
      }
    }, 5500);

    ws.onopen = () => {
      clearTimers(binanceState);
      binanceState.connectedAt = Date.now();
      binanceState.lastLatencyMs = binanceState.connectedAt - startMs;
      binanceState.status = 'ONLINE';
      binanceState.reconnectAttempt = 0;
    };

    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const arr = JSON.parse(raw) as Array<{
          s: string;
          c: string;
          o: string;
          h: string;
          l: string;
          v: string;
          q: string;
          E: number;
        }>;
        if (!Array.isArray(arr)) return;
        const now = Date.now();
        binanceState.lastMessageAt = now;
        binanceState.status = 'ONLINE';

        for (const item of arr) {
          if (!item.s || !item.s.endsWith('USDT')) continue;
          const price = Number(item.c);
          const open24h = Number(item.o);
          const high24h = Number(item.h);
          const low24h = Number(item.l);
          const volumeBase = Number(item.v);
          const volumeQuote = Number(item.q);
          if (!Number.isFinite(price) || price <= 0) continue;

          if (item.E && now - item.E > 0 && now - item.E < 10_000) {
            binanceState.lastLatencyMs = Math.max(10, Math.round(now - item.E));
          }

          applyVenueQuote({
            symbol: item.s,
            venue: 'Binance',
            price,
            now,
            open24h,
            high24h,
            low24h,
            volumeBase,
            volumeQuote,
            priceChange24hPct:
              open24h > 0 ? ((price - open24h) / open24h) * 100 : undefined,
          });
        }
      } catch {
        // Ignore malformed Binance frame
      }
    };

    ws.onerror = () => {
      binanceState.status = 'DEGRADED';
    };

    ws.onclose = () => {
      clearTimers(binanceState);
      binanceState.status = 'OFFLINE';
      if (binanceState.ws === ws) binanceState.ws = null;
      scheduleReconnect(binanceState, connectBinanceWs, BINANCE_WS_ENDPOINTS.length);
    };
  } catch {
    clearTimers(binanceState);
    binanceState.status = 'OFFLINE';
    scheduleReconnect(binanceState, connectBinanceWs, BINANCE_WS_ENDPOINTS.length);
  }
}

function syncBybitSubscriptions(ws: WebSocket) {
  if (ws.readyState !== WebSocket.OPEN) return;
  const desired = trackedLiquidSymbols.slice(0, 24);
  const missing = desired.filter((s) => !bybitState.subscribedSymbols.has(s));
  if (missing.length === 0) return;

  // Bybit v5 allows max 10 args per subscribe packet cleanly
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);
    try {
      ws.send(
        JSON.stringify({
          op: 'subscribe',
          args: chunk.map((s) => `tickers.${s}`),
        })
      );
      chunk.forEach((s) => bybitState.subscribedSymbols.add(s));
    } catch {
      // Ignore send error
    }
  }
}

function connectBybitWs() {
  if (isStopping || typeof WebSocket === 'undefined') return;
  if (
    bybitState.ws &&
    (bybitState.ws.readyState === WebSocket.OPEN ||
      bybitState.ws.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const startMs = Date.now();
  clearTimers(bybitState);
  bybitState.subscribedSymbols.clear();

  try {
    const ws = new WebSocket(BYBIT_SPOT_WS);
    bybitState.ws = ws;

    bybitState.watchdogTimer = setTimeout(() => {
      bybitState.watchdogTimer = null;
      if (bybitState.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        bybitState.ws = null;
        bybitState.status = 'DEGRADED';
        scheduleReconnect(bybitState, connectBybitWs);
      }
    }, 6500);

    ws.onopen = () => {
      clearTimers(bybitState);
      bybitState.connectedAt = Date.now();
      bybitState.lastLatencyMs = bybitState.connectedAt - startMs;
      bybitState.status = 'ONLINE';
      bybitState.reconnectAttempt = 0;
      syncBybitSubscriptions(ws);
      bybitState.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ op: 'ping' }));
          } catch {
            // Ignore
          }
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const msg = JSON.parse(raw) as {
          topic?: string;
          ts?: number;
          data?: {
            symbol?: string;
            lastPrice?: string;
            highPrice24h?: string;
            lowPrice24h?: string;
            turnover24h?: string;
            volume24h?: string;
            price24hPcnt?: string;
          };
        };
        const now = Date.now();
        if (!msg.topic || !msg.topic.startsWith('tickers.') || !msg.data?.symbol) return;
        const price = Number(msg.data.lastPrice);
        if (!Number.isFinite(price) || price <= 0) return;

        bybitState.lastMessageAt = now;
        bybitState.status = 'ONLINE';
        if (msg.ts && now - msg.ts > 0 && now - msg.ts < 10_000) {
          bybitState.lastLatencyMs = Math.max(10, Math.round(now - msg.ts));
        }

        const chgPct = msg.data.price24hPcnt
          ? Number(msg.data.price24hPcnt) * 100
          : undefined;
        applyVenueQuote({
          symbol: msg.data.symbol,
          venue: 'Bybit',
          price,
          now,
          high24h: Number(msg.data.highPrice24h) || undefined,
          low24h: Number(msg.data.lowPrice24h) || undefined,
          volumeBase: Number(msg.data.volume24h) || undefined,
          volumeQuote: Number(msg.data.turnover24h) || undefined,
          priceChange24hPct: Number.isFinite(chgPct) ? chgPct : undefined,
        });
      } catch {
        // Ignore malformed Bybit frame
      }
    };

    ws.onerror = () => {
      bybitState.status = 'DEGRADED';
    };

    ws.onclose = () => {
      clearTimers(bybitState);
      bybitState.status = 'OFFLINE';
      if (bybitState.ws === ws) bybitState.ws = null;
      scheduleReconnect(bybitState, connectBybitWs);
    };
  } catch {
    clearTimers(bybitState);
    bybitState.status = 'OFFLINE';
    scheduleReconnect(bybitState, connectBybitWs);
  }
}

function syncOkxSubscriptions(ws: WebSocket) {
  if (ws.readyState !== WebSocket.OPEN) return;
  const desired = trackedLiquidSymbols.slice(0, 24);
  const missing = desired.filter((s) => !okxState.subscribedSymbols.has(s));
  if (missing.length === 0) return;

  const args = missing.map((s) => ({
    channel: 'tickers',
    instId: s.endsWith('USDT') ? `${s.slice(0, -4)}-USDT` : s,
  }));
  try {
    ws.send(JSON.stringify({ op: 'subscribe', args }));
    missing.forEach((s) => okxState.subscribedSymbols.add(s));
  } catch {
    // Ignore send error
  }
}

function connectOkxWs() {
  if (isStopping || typeof WebSocket === 'undefined') return;
  if (
    okxState.ws &&
    (okxState.ws.readyState === WebSocket.OPEN ||
      okxState.ws.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const startMs = Date.now();
  clearTimers(okxState);
  okxState.subscribedSymbols.clear();

  try {
    const ws = new WebSocket(OKX_SPOT_WS);
    okxState.ws = ws;

    okxState.watchdogTimer = setTimeout(() => {
      okxState.watchdogTimer = null;
      if (okxState.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        okxState.ws = null;
        okxState.status = 'DEGRADED';
        scheduleReconnect(okxState, connectOkxWs);
      }
    }, 6500);

    ws.onopen = () => {
      clearTimers(okxState);
      okxState.connectedAt = Date.now();
      okxState.lastLatencyMs = okxState.connectedAt - startMs;
      okxState.status = 'ONLINE';
      okxState.reconnectAttempt = 0;
      syncOkxSubscriptions(ws);
      okxState.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send('ping');
          } catch {
            // Ignore
          }
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        if (raw === 'pong') return;
        const msg = JSON.parse(raw) as {
          arg?: { channel?: string; instId?: string };
          data?: Array<{
            instId?: string;
            last?: string;
            open24h?: string;
            high24h?: string;
            low24h?: string;
            vol24h?: string;
            volCcy24h?: string;
            ts?: string;
          }>;
        };
        if (msg.arg?.channel !== 'tickers' || !Array.isArray(msg.data)) return;
        const now = Date.now();
        okxState.lastMessageAt = now;
        okxState.status = 'ONLINE';

        for (const item of msg.data) {
          if (!item.instId?.endsWith('-USDT')) continue;
          const symbol = item.instId.replace('-USDT', 'USDT');
          const price = Number(item.last);
          if (!Number.isFinite(price) || price <= 0) continue;
          const open24h = Number(item.open24h);
          const tsNum = Number(item.ts);
          if (tsNum && now - tsNum > 0 && now - tsNum < 10_000) {
            okxState.lastLatencyMs = Math.max(10, Math.round(now - tsNum));
          }
          applyVenueQuote({
            symbol,
            venue: 'OKX',
            price,
            now,
            open24h: open24h > 0 ? open24h : undefined,
            high24h: Number(item.high24h) || undefined,
            low24h: Number(item.low24h) || undefined,
            volumeBase: Number(item.vol24h) || undefined,
            volumeQuote: Number(item.volCcy24h) || undefined,
            priceChange24hPct:
              open24h > 0 ? ((price - open24h) / open24h) * 100 : undefined,
          });
        }
      } catch {
        // Ignore malformed OKX frame
      }
    };

    ws.onerror = () => {
      okxState.status = 'DEGRADED';
    };

    ws.onclose = () => {
      clearTimers(okxState);
      okxState.status = 'OFFLINE';
      if (okxState.ws === ws) okxState.ws = null;
      scheduleReconnect(okxState, connectOkxWs);
    };
  } catch {
    clearTimers(okxState);
    okxState.status = 'OFFLINE';
    scheduleReconnect(okxState, connectOkxWs);
  }
}

export function startLiveMarketStream() {
  isStopping = false;
  connectBinanceWs();
  connectBybitWs();
  connectOkxWs();
  if (!flushTimer) {
    flushTimer = setInterval(flushDirtyTicks, 1250);
  }
}

export function stopLiveMarketStream() {
  isStopping = true;
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  for (const state of [binanceState, bybitState, okxState]) {
    clearTimers(state);
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.ws) {
      try {
        state.ws.close();
      } catch {
        // Ignore
      }
      state.ws = null;
    }
  }
}
