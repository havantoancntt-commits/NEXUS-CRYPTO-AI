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
}

type TickSubscriber = (ticks: Record<string, LiveMiniTick>, health: DataSourceHealth) => void;

const liveTickMap = new Map<string, LiveMiniTick>();
const dirtySymbols = new Set<string>();
const subscribers = new Set<TickSubscriber>();

let wsInstance: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempt = 0;
let isStopping = false;
let connectedAt = 0;
let lastMessageAt = 0;
let lastLatencyMs = 0;
let wsStatus: DataSourceHealth['status'] = 'OFFLINE';

export function getLiveTick(symbol: string): LiveMiniTick | undefined {
  return liveTickMap.get(symbol.toUpperCase());
}

export function getAllLiveTicks(): Map<string, LiveMiniTick> {
  return liveTickMap;
}

export function getStreamHealth(): DataSourceHealth {
  const ageMs = lastMessageAt > 0 ? Date.now() - lastMessageAt : Infinity;
  const effectiveStatus: DataSourceHealth['status'] =
    wsStatus === 'ONLINE' && ageMs < 15_000
      ? 'ONLINE'
      : liveTickMap.size > 0 && ageMs < 60_000
      ? 'DEGRADED'
      : 'OFFLINE';

  return {
    id: 'binance_ws',
    name: 'Binance WebSocket Stream',
    role: 'Luồng giá Tick thời gian thực (!miniTicker@arr)',
    status: effectiveStatus,
    latencyMs: lastLatencyMs,
    lastUpdatedAt: lastMessageAt || connectedAt,
    recordsCount: liveTickMap.size,
    detail:
      effectiveStatus === 'ONLINE'
        ? `Đang nhận ${liveTickMap.size} cặp thời gian thực`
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

function scheduleReconnect() {
  if (isStopping || reconnectTimer) return;
  const delayMs = Math.min(30_000, 1500 * Math.pow(1.6, reconnectAttempt));
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delayMs);
}

function connectWebSocket() {
  if (isStopping || typeof WebSocket === 'undefined') return;
  if (wsInstance && (wsInstance.readyState === WebSocket.OPEN || wsInstance.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const startMs = Date.now();
  try {
    const ws = new WebSocket('wss://stream.binance.com:9443/ws/!miniTicker@arr');
    wsInstance = ws;

    ws.onopen = () => {
      connectedAt = Date.now();
      lastLatencyMs = connectedAt - startMs;
      wsStatus = 'ONLINE';
      reconnectAttempt = 0;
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
        lastMessageAt = now;
        wsStatus = 'ONLINE';

        for (const item of arr) {
          if (!item.s || !item.s.endsWith('USDT')) continue;
          const price = Number(item.c);
          const open24h = Number(item.o);
          const high24h = Number(item.h);
          const low24h = Number(item.l);
          const volumeBase = Number(item.v);
          const volumeQuote = Number(item.q);
          if (!Number.isFinite(price) || price <= 0) continue;

          const priceChange24hPct =
            open24h > 0 ? Number((((price - open24h) / open24h) * 100).toFixed(2)) : 0;

          if (item.E && now - item.E > 0 && now - item.E < 10_000) {
            lastLatencyMs = Math.max(10, Math.round(now - item.E));
          }

          liveTickMap.set(item.s, {
            symbol: item.s,
            price,
            open24h,
            high24h,
            low24h,
            volumeBase,
            volumeQuote,
            priceChange24hPct,
            updatedAt: now,
          });
          dirtySymbols.add(item.s);
        }
      } catch {
        // Ignore malformed WS frame
      }
    };

    ws.onerror = () => {
      wsStatus = 'DEGRADED';
    };

    ws.onclose = () => {
      wsStatus = 'OFFLINE';
      wsInstance = null;
      scheduleReconnect();
    };
  } catch {
    wsStatus = 'OFFLINE';
    scheduleReconnect();
  }
}

export function startLiveMarketStream() {
  isStopping = false;
  connectWebSocket();
  if (!flushTimer) {
    flushTimer = setInterval(flushDirtyTicks, 1500);
  }
}

export function stopLiveMarketStream() {
  isStopping = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (wsInstance) {
    try {
      wsInstance.close();
    } catch {
      // Ignore
    }
    wsInstance = null;
  }
}
