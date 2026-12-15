import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'NEXUS CRYPTO INTELLIGENCE AI',
          short_name: 'Nexus AI',
          description:
            'Nền tảng phân tích thị trường tiền mã hóa đa sàn với 15 AI Agents, biểu đồ nến thông minh và hỗ trợ ngoại tuyến cho di động.',
          theme_color: '#0A0908',
          background_color: '#0A0908',
          display: 'standalone',
          display_override: ['window-controls-overlay', 'standalone'],
          orientation: 'any',
          start_url: '/?source=pwa',
          scope: '/',
          lang: 'vi',
          categories: ['finance', 'productivity'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'Quét thị trường',
              short_name: 'Quét sàn',
              description: 'Mở bộ quét thị trường đa sàn theo thời gian thực',
              url: '/?tab=scanner&source=pwa-shortcut',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Tín hiệu giao dịch',
              short_name: 'Tín hiệu',
              description: 'Xem tín hiệu định lượng và điểm tin cậy đa khung',
              url: '/?tab=signals&source=pwa-shortcut',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: '15 AI Agents',
              short_name: 'AI Agents',
              description: 'Chạy đồng thuận 15 AI Agents đa chiều',
              url: '/?tab=agents&source=pwa-shortcut',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/assets/aistudio/**'],
          ignoreURLParametersMatching: [/^source$/, /^tab$/, /^utm_/, /^fbclid$/],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/assets\//,
            /^\/manifest\.webmanifest$/,
            /^\/sw\.js$/,
            /^\/workbox-/,
            /\.(?:js|css|png|jpg|jpeg|svg|ico|woff2?|json|map|mp4|webm)$/i,
          ],
          runtimeCaching: [
            {
              urlPattern: ({ url }) =>
                url.pathname.startsWith('/api/auth') ||
                url.pathname.startsWith('/api/portfolio') ||
                url.pathname.startsWith('/api/paper-trading') ||
                url.pathname.startsWith('/api/risk') ||
                url.pathname.startsWith('/api/security') ||
                url.pathname.startsWith('/api/execution') ||
                url.pathname.startsWith('/api/signals') ||
                url.pathname.startsWith('/api/price-alerts') ||
                url.pathname.startsWith('/api/alerts') ||
                url.pathname.startsWith('/api/stream'),
              handler: 'NetworkOnly',
            },
            {
              urlPattern: ({ url, request }) =>
                request.method === 'GET' &&
                (url.pathname === '/api/market/overview' ||
                  url.pathname === '/api/market/coins' ||
                  url.pathname === '/api/market/heatmap' ||
                  url.pathname === '/api/news' ||
                  url.pathname === '/api/health'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'nexus-public-market-api-v1',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 32, maxAgeSeconds: 60 * 60 * 24 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'disable-hmr-client-ws',
        apply: 'serve',
        enforce: 'post',
        transform(code, id) {
          if (!id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
            return null;
          }
          const noOpTransport = 'const transport = normalizeModuleRunnerTransport({ send() {}, async invoke() { return { result: undefined }; } });';
          const transportPattern = /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/;
          if (!transportPattern.test(code)) {
            return null;
          }
          const patched = code
            .replace(transportPattern, noOpTransport)
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            );
          return { code: patched, map: null };
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-three',
                test: /node_modules[\\/]three[\\/]/,
                priority: 40,
                maxSize: 450 * 1024,
              },
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 38,
              },
              {
                name: 'vendor-recharts',
                test: /node_modules[\\/](recharts|victory-vendor|redux|@reduxjs|reselect|decimal\.js)[\\/]/,
                priority: 35,
                maxSize: 450 * 1024,
              },
              {
                name: 'vendor-d3',
                test: /node_modules[\\/](d3|d3-.*|internmap|delaunator|robust-predicates)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-motion',
                test: /node_modules[\\/](motion|framer-motion)[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: false,
      ws: false,
      watch: null,
    },
  };
});
