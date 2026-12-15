# NEXUS-CRYPTO-AI — PWA & Android Optimization Report

**Document Status:** Desktop (`1440x900`) & Mobile (`390x844`) responsive layout verified in headless Chromium; Physical Android APK/TWA hardware install **`NOT VERIFIED`**

---

## 1. Progressive Web App (PWA) Architecture

Configured via `vite.config.ts` (`vite-plugin-pwa`) and client helpers:

1. **Manifest & Installability:**
   - Generates Web App Manifest (`manifest.webmanifest`) with standalone display posture, theme/background colors matching the dark financial terminal palette, and icon declarations.
   - `src/hooks/usePWAInstall.ts` listens for `beforeinstallprompt` and `appinstalled`, safely exposing install state without breaking iOS/desktop browsers lacking the prompt API.
   - `src/components/PWAInstallButton.tsx` surfaces non-intrusive install affordance when eligible.
2. **Service Worker Caching Policy (Security-First):**
   - Static build assets (`js`, `css`, `html`, fonts, SVG/PNG icons) are precached via Workbox for fast cold-start rendering.
   - **Private/Authenticated APIs (`/api/*`, `/api/auth/*`, `/api/orders/*`, `/api/risk/*`):** Strictly configured as **`NetworkOnly`** so authenticated financial payloads, session state, or live execution responses are **never cached** in CacheStorage.
3. **Offline Queue (`src/utils/offlineQueue.ts`):**
   - Queues idempotent/safe non-live UI preference updates when offline and replays them cleanly once connectivity resumes, while refusing to queue unauthenticated or restricted live-execution mutations.

---

## 2. Mobile & Android-First Viewport Performance

1. **Responsive Layout & Bottom Navigation:**
   - Mobile shell adapts seamlessly with touch-friendly bottom navigation (`<nav>`), collapsible secondary controls, and `min-h-screen` overflow discipline.
   - No desktop-only fixed sidebars clip mobile content.
2. **Resource & GPU Lifecycle Hygiene:**
   - Canvas/WebGL chart and telemetry visualizations dispose animation frames (`cancelAnimationFrame`) and WebSocket listeners cleanly on component unmount to prevent battery drain and mobile browser tab crashes.
3. **Live Headless Chromium Viewport Verification (`http://localhost:3000`):**
   - **Mobile (`390x844`):** `scrollWidth === innerWidth` (`390 === 390`, **0px horizontal overflow**), primary header, status indicators (`WS: ONLINE`, `SSE: LIVE`, `Nguồn 3P: 11/11`), and bottom navigation rendered cleanly with **0 console errors** and **0 failed API requests**.
   - **Desktop (`1440x900`):** `scrollWidth === innerWidth` (`1440 === 1440`, **0px horizontal overflow**), **0 console errors**.

---

## 3. Verification Boundaries

- **Verified:** Production Vite PWA build (`compile_applet`), Workbox `NetworkOnly` private API exclusions, offline queue logic, and Chromium headless responsive rendering at `390x844` and `1440x900`.
- **Not Verified:** Installation on physical Android hardware (Chrome Android / Samsung Internet PWA install prompt, TWA / Play Store APK packaging, background sync under Android Doze mode).
