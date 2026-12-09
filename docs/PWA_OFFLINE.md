# PWA, Offline Cache & Synchronization

## 1. Service Worker Strategy (`vite.config.ts`)

- **App Shell & Static Assets**: Workbox precaches JS, CSS, HTML, SVG, icons, and fonts (`registerType: 'autoUpdate'`, `skipWaiting: true`, `clientsClaim: true`).
- **Strict API Cache Split**:
  - **Private / Auth / Trading / Stream (`NetworkOnly`)**: `/api/auth*`, `/api/portfolio*`, `/api/paper-trading*`, `/api/risk*`, `/api/security*`, `/api/execution*`, `/api/signals*`, `/api/price-alerts*`, `/api/alerts*`, `/api/stream*` NEVER serve stale cached mutations or auth states.
  - **Public Read-Only Market Feeds (`NetworkFirst`, 4s timeout)**: `/api/market/overview`, `/api/market/coins`, `/api/market/heatmap`, `/api/news`, `/api/health` fall back to cached snapshots when offline.

## 2. IndexedDB SWR & Cross-Tab Coordination

- `src/utils/syncStore.ts` caches the latest `/api/bootstrap` payload in IndexedDB (with timeout-safe memory fallback) for instant cold-start hydration on Android Chrome and desktop PWAs.
- `src/utils/tabLeaderSync.ts` uses Web Locks (`BroadcastChannel` + leader election) so only one active tab maintains live SSE / Exchange WebSocket streams.

## 3. Offline UX, STALE Guardrails & Safe Mutation Queue

- **Explicit `STALE` Indicators**: When `!isOnline`, `syncMode === 'OFFLINE'`, `syncMode === 'CACHE_HYDRATED'`, or `dataQuality.isStale` is true, `HealthMonitorBar` displays a `STALE` badge and `App.tsx` surfaces `data-testid="stale-data-banner"`.
- **Safe Offline Queue (`src/utils/offlineQueue.ts`)**: Allows offline queuing (with `dedupeKey` coalescing and capped FIFO storage) strictly for non-trading preference updates (`ALERT_ACK`, `PRICE_ALERT_TOGGLE`, `RISK_SETTINGS_SAVE`) and auto-replays them on reconnect (`online` event).
- **Refusal of Unsafe Offline Trading**: `LIVE_EXECUTION`, `PAPER_ORDER`, `SIGNAL_LOCK`, `SIGNAL_SCAN`, and live 15-Agent analysis are refused when offline/STALE so stale prices can never trigger unintended orders.
