import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Keeps ./shop.config.js at the repository root (zero path churn for forks)
 * while serving it in dev and copying it unbundled into dist/shop.config.js.
 */
function rootShopConfigPlugin(): Plugin {
  const rootCfg = path.resolve(import.meta.dirname, 'shop.config.js');
  const templateCfg = path.resolve(import.meta.dirname, 'shop.config.js.template');

  return {
    name: 'vikretha-root-shop-config',
    configureServer(server) {
      server.middlewares.use('/shop.config.js', (_req, res, next) => {
        const src = fs.existsSync(rootCfg) ? rootCfg : templateCfg;
        if (!fs.existsSync(src)) return next();
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(src).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(import.meta.dirname, 'dist');
      const src = fs.existsSync(rootCfg) ? rootCfg : templateCfg;
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(outDir, 'shop.config.js'));
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    rootShopConfigPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Vikretha',
        short_name: 'Vikretha',
        description: 'Zero-cost shop management PWA for small retailers',
        start_url: './index.html',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f8fafc',
        theme_color: '#c2410c',
        icons: [
          { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['**/shop.config.js'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/shop.config.js'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'vikretha-runtime-config',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@firebase/firestore') || id.includes('node_modules/firebase/firestore')) {
            return 'firebase-firestore';
          }
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'firebase-core';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/react-router')) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
