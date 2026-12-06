/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';

const repoRoot = path.resolve(__dirname, '../..');

// Browsers (including phones on the LAN) only reach the web port; the API stays on localhost.
const proxy = {
  '/api': { target: 'http://localhost:4000', changeOrigin: false },
  '/socket.io': { target: 'http://localhost:4000', changeOrigin: false, ws: true },
};

// Optional local HTTPS so phones on the LAN can install the PWA. Plain HTTP when unset.
function httpsOptions(mode: string) {
  // loadEnv also copies the API's NODE_ENV from the root .env into Vite, which would make the
  // production build bundle the development React.
  const userNodeEnv = process.env.VITE_USER_NODE_ENV;
  const env = loadEnv(mode, repoRoot, 'WEB_HTTPS_');
  if (userNodeEnv === undefined) delete process.env.VITE_USER_NODE_ENV;
  if (!env.WEB_HTTPS_CERT || !env.WEB_HTTPS_KEY) return undefined;
  return {
    cert: fs.readFileSync(path.resolve(repoRoot, env.WEB_HTTPS_CERT)),
    key: fs.readFileSync(path.resolve(repoRoot, env.WEB_HTTPS_KEY)),
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'LRMS',
        short_name: 'LRMS',
        description: 'Labour Room Management System, Colombo South Teaching Hospital',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Static shell only. No runtime caching, so API calls and the socket are never intercepted.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Lock-screen escalation alerts (public/push-sw.js).
        importScripts: ['push-sw.js'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
    strictPort: true,
    https: httpsOptions(mode),
    proxy,
  },
  preview: {
    port: 5173,
    host: true,
    strictPort: true,
    https: httpsOptions(mode),
    proxy,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.{test,spec}.{ts,tsx}'],
    pool: 'forks',
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
  },
}));
