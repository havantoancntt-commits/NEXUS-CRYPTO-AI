# PWA & Android Performance Audit

## 1. Web App Manifest & Installability (`vite.config.ts`, `public/`)

- **Manifest Identity & Display**: `id: '/'`, `name: 'NEXUS CRYPTO INTELLIGENCE AI'`, `short_name: 'Nexus AI'`, `display: 'standalone'`, `display_override: ['window-controls-overlay', 'standalone']`, `theme_color: '#0A0908'`, `background_color: '#0A0908'`, `start_url: '/?source=pwa'`.
- **Icons Verified in `/public/`**: `icon.svg`, `apple-touch-icon.png`, `pwa-192x192.png` (`any`), `pwa-512x512.png` (`any`), and `pwa-maskable-512x512.png` (`maskable` adaptive Android icon).
- **App Shortcuts**: Direct Android home-screen long-press shortcuts configured for **Market Scanner** (`/?tab=scanner`), **Trading Signals** (`/?tab=signals`), and **15 AI Agents** (`/?tab=agents`).
- **In-App Controls (`src/components/PWAInstallButton.tsx`)**: Captures `beforeinstallprompt`, offers explicit install CTA, detects iOS/Android standalone instructions, and exposes `PWAUpdateBanner` + `OfflineIndicator`.

## 2. Workbox Service Worker & Offline Safety Guardrails

- **Precache**: `vite-plugin-pwa` v2.0.0 (`generateSW`, `registerType: 'autoUpdate'`, `skipWaiting: true`, `clientsClaim: true`) precaches **`67` entries (`3344.26 KiB`)** while excluding large non-runtime screenshots (`**/assets/aistudio/**`).
- **Strict API Caching Boundary (`NetworkOnly` vs `NetworkFirst`)**:
  - **Private / Trading / Auth / Stream (`NetworkOnly`)**: `/api/auth*`, `/api/portfolio*`, `/api/paper-trading*`, `/api/risk*`, `/api/security*`, `/api/execution*`, `/api/signals*`, `/api/price-alerts*`, `/api/alerts*`, `/api/stream*`, and fallback `/api/*` **never** return stale cached auth or execution responses.
  - **Public Market Telemetry (`NetworkFirst`, 4s timeout)**: `/api/market/overview`, `/api/market/coins`, `/api/market/heatmap`, `/api/news`, `/api/health` fall back cleanly when offline (`nexus-public-market-api-v1`).
- **Safe Offline Queue (`src/utils/offlineQueue.ts`)**: Coalesces non-trading preferences (`ALERT_ACK`, `PRICE_ALERT_TOGGLE`, `RISK_SETTINGS_SAVE`) via `dedupeKey` for reconnect replay, and strictly blocks `LIVE_EXECUTION`, `PAPER_ORDER`, `SIGNAL_LOCK`, and `SIGNAL_SCAN` (`REFUSED_UNSAFE_OFFLINE`).

## 3. Android Bundle Splitting & Touch Ergonomics

- **Code Splitting**: Converted heavy routes, modals, 3D scene (`Workspace3D`), and D3/Recharts/Macro panels to `React.lazy` + `<Suspense>` in `src/App.tsx`, `WorkspaceHubView.tsx`, and `DashboardView.tsx`, paired with Rolldown `codeSplitting.groups` (`vendor-three`, `vendor-react`, `vendor-recharts`, `vendor-d3`, `vendor-motion`, `vendor-icons`).
- **Measured Production Bundle Impact**:
  - Initial entry script (`dist/assets/index-*.js`): **`314.22 kB` (`78.89 kB` gzip)** (down from `2,419.19 kB` / `639.89 kB` gzip baseline).
  - Global CSS (`dist/assets/index-*.css`): **`87.55 kB` (`14.24 kB` gzip)**.
  - **0 Vite `>500 kB` chunk warnings**.
- **Touch & Cross-Tab Ergonomics**: `src/utils/svgPointer.ts` handles Android `TouchEvent` coordinates safely across D3 charts; `src/utils/tabLeaderSync.ts` uses Web Locks / BroadcastChannel leader election so only one tab holds active WebSocket/SSE streams to preserve mobile battery.
