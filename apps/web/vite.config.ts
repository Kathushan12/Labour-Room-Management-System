/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { spawnSync } from 'child_process';
import { X509Certificate } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';

const repoRoot = path.resolve(__dirname, '../..');

function rootEnv(mode: string) {
  // loadEnv also copies the API's NODE_ENV from the root .env into Vite, which would make the
  // production build bundle the development React.
  const userNodeEnv = process.env.VITE_USER_NODE_ENV;
  const env = loadEnv(mode, repoRoot, ['WEB_HTTPS_', 'PORT']);
  if (userNodeEnv === undefined) delete process.env.VITE_USER_NODE_ENV;
  return env;
}

// Browsers (including phones on the LAN) only reach the web port; the API stays on this PC.
// xfwd passes the client address and http/https on to the API (added after any X-Forwarded-*
// headers from Tailscale Serve), so sign-in lockout and secure cookies see the real client.
function apiProxy(mode: string) {
  const target = `http://127.0.0.1:${rootEnv(mode).PORT || '4000'}`;
  return {
    '/api': { target, changeOrigin: false, xfwd: true },
    '/socket.io': { target, changeOrigin: false, xfwd: true, ws: true },
  };
}

// Tailscale Serve gives this PC a fixed https://<pc>.<tailnet>.ts.net address for phones.
const allowedHosts = ['.ts.net'];

// The addresses Vite prints under "Network"; they change whenever the PC joins another network.
function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((info) => info.family === 'IPv4' && !info.internal)
    .map((info) => info.address);
}

// An mkcert certificate only covers the addresses it was made for, so after the IP changes phones
// refuse the page. Remake it for the current addresses when mkcert is installed.
let certChecked = false;

function ensureCertCoversLan(certFile: string, keyFile: string): void {
  if (certChecked) return;
  certChecked = true;
  const certPath = path.resolve(repoRoot, certFile);
  const keyPath = path.resolve(repoRoot, keyFile);
  const cert = new X509Certificate(fs.readFileSync(certPath));
  const addresses = lanAddresses();
  const missing = addresses.filter((ip) => !cert.checkIP(ip));
  if (missing.length === 0) return;

  const hosts = ['localhost', '127.0.0.1', ...addresses];
  if (cert.issuer.includes('mkcert')) {
    const args = ['-cert-file', certPath, '-key-file', keyPath, ...hosts];
    if (spawnSync('mkcert', args, { stdio: 'ignore' }).status === 0) {
      console.log(`HTTPS certificate renewed for ${missing.join(', ')}`);
      return;
    }
  }
  console.warn(
    `HTTPS certificate does not cover ${missing.join(', ')}. Run from the repo root:\n` +
      `  mkcert -cert-file ${certFile} -key-file ${keyFile} ${hosts.join(' ')}`,
  );
}

// Optional local HTTPS so phones on the LAN can install the PWA. Plain HTTP when unset.
function httpsOptions(command: string, mode: string) {
  if (command !== 'serve' || process.env.VITEST) return undefined;
  const env = rootEnv(mode);
  if (!env.WEB_HTTPS_CERT || !env.WEB_HTTPS_KEY) return undefined;
  ensureCertCoversLan(env.WEB_HTTPS_CERT, env.WEB_HTTPS_KEY);
  return {
    cert: fs.readFileSync(path.resolve(repoRoot, env.WEB_HTTPS_CERT)),
    key: fs.readFileSync(path.resolve(repoRoot, env.WEB_HTTPS_KEY)),
  };
}

export default defineConfig(({ command, mode }) => ({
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
    allowedHosts,
    https: httpsOptions(command, mode),
    proxy: apiProxy(mode),
  },
  preview: {
    port: 5173,
    host: true,
    strictPort: true,
    allowedHosts,
    https: httpsOptions(command, mode),
    proxy: apiProxy(mode),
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
