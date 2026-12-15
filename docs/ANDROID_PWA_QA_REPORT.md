# ANDROID & PWA QA REPORT — NEXUS-CRYPTO-AI

**Validation Verdict:** **MANIFEST, WORKBOX, VIETNAMESE UX & HEADLESS MOBILE VIEWPORT PASS / PHYSICAL ANDROID DEVICE & APK SIGNING `BLOCKED_EXTERNAL_ACCESS`**

---

## 1. Progressive Web App Configuration (`vite.config.ts`)

- **Web App Manifest (`dist/manifest.webmanifest`)**:
  - Localized Vietnamese metadata (`lang: 'vi'`, `name: 'NEXUS CRYPTO INTELLIGENCE AI'`, `short_name: 'Nexus AI'`, `display: 'standalone'`, `theme_color: '#0A0908'`).
  - Icons: `/pwa-192x192.png`, `/pwa-512x512.png`, and `/pwa-maskable-512x512.png` (`maskable`).
  - Vietnamese Quick Shortcuts: **Quét thị trường** (`/?tab=scanner`), **Tín hiệu giao dịch** (`/?tab=signals`), and **15 AI Agents** (`/?tab=agents`).
- **Workbox Caching & Financial API Isolation (`dist/sw.js`)**:
  - **Strict `NetworkOnly`**: `/api/auth*`, `/api/portfolio*`, `/api/paper-trading*`, `/api/risk*`, `/api/security*`, `/api/execution*`, `/api/signals*`, `/api/price-alerts*`, `/api/alerts*`, `/api/stream*`, and fallback `/api/*` endpoints so private balances and trading state are never served stale from Service Worker cache.
  - **`NetworkFirst` (`4s` timeout)**: Read-only public market views (`/api/market/overview`, `/api/market/coins`, `/api/market/heatmap`, `/api/news`, `/api/health`).

---

## 2. Offline Mutation Queue & Touch Ergonomics

- **Offline Action Safety (`src/utils/offlineQueue.ts`)**:
  - Enqueues only idempotent preference/alert updates (`SETTINGS_SYNC`, `ALERT_ACK`, `PRICE_ALERT_CREATE`).
  - **Hard Refusal**: Rejects high-risk trading/execution/scan actions while offline (`LIVE_EXECUTION`, `PAPER_ORDER`, `SIGNAL_LOCK`, `SIGNAL_SCAN`) cleanly without silently holding stale financial orders (`src/utils/offlineQueue.test.ts` verified).
- **Mobile Touch Pointer Handling (`src/utils/svgPointer.ts`)**:
  - Normalizes `TouchEvent` / pointer coordinates safely on D3 candlestick charts without throwing on absent `getScreenCTM()` (`src/utils/svgPointer.test.ts` `3/3 PASS`).

---

## 3. Vietnamese Operational State Clarity (`src/engine/healthMonitor.ts`, `HealthMonitorBar.tsx`, `GovernanceExecutionPanel.tsx`)

All **8 required operational states** are implemented deterministically in `resolveVietnameseOperationalState()` (`src/engine/engine.test.ts` Test `66` verified) and displayed in `[data-testid="health-vietnamese-state"]`:
1. `Đang kết nối` (Connecting)
2. `Đang tải dữ liệu` (Loading Data)
3. `Dữ liệu mới` (Fresh Data)
4. `Dữ liệu đã cũ` (Stale Data)
5. `Mất kết nối` (Disconnected)
6. `Đang đồng bộ` (Syncing)
7. `Không thể giao dịch` (Trading Halted / Kill Switch)
8. `Giao dịch đang chờ xác nhận` (Awaiting Order Confirmation)

Additionally, `GovernanceExecutionPanel.tsx` renders `[data-testid="testnet-connectors-status"]` (`BINANCE`, `BYBIT`, `OKX`) and `[data-testid="execution-mode-distinction"]` distinguishing Analysis, Paper Trading, Testnet, and Locked Live Trading clearly in Vietnamese.

---

## 4. Live Headless Chromium Verification & Physical Device Disclosure

- **Verified Live (`http://localhost:3000` via `playwright-cli`)**:
  - **Desktop (`1440x900`)**: `scrollWidth === 1440` (`0px` overflow), `Giám sát kết nối [Dữ liệu mới]`, live WebSocket (`ONLINE · 278–530 cặp`), `SSE: LIVE`, `Nguồn 3P: 11/11`, `0` console errors.
  - **Mobile (`390x844`)**: `scrollWidth === 390` (`0px` horizontal overflow), crisp 2x2 KPI layout, sticky 5-tab mobile navigation (`Tổng quan`, `Quét Coin`, `Tín hiệu`, `AI Agents`, `Workspace`).
- **Physical Hardware Gap (`BLOCKED_EXTERNAL_ACCESS`)**: Installing an Android TWA/WebAPK onto a real Android device, background push notifications, and real cellular/Wi-Fi handoff cannot be tested inside a headless Linux container.
