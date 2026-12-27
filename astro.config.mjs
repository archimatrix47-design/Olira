import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { makeShares } from './lib/share-picture.js';

// after the pages, in every build (deploy, nightly refresh, tests): the picture a chat shows
// for each product page, drawn in a process of its own (box share-pictures, WO-16)
const sharePictures = { name: 'olira-share-pictures', hooks: { 'astro:build:done': ({ dir, logger }) => makeShares(fileURLToPath(dir), { log: (m) => logger.info(m) }) } };

export default defineConfig({
  output: 'static',
  integrations: [sharePictures],
  // ASTRO_OUT_DIR: the data pipeline test (scripts/pipeline-test.mjs) builds into a
  // throwaway folder so it never replaces the site being served from dist/
  outDir: process.env.ASTRO_OUT_DIR || './dist',

  // Image optimization
  image: {
    service: {
      entrypoint: 'astro/assets/services/sharp'
    },
  },

  // Vite config for minimal bundle and API proxy
  vite: {
    build: {
      // esbuild, not terser: terser runs in Node worker threads, and on the
      // server even two of them could not reserve their memory inside the cPanel
      // deploy task's 4 GB address-space cap ("Failed to reserve virtual memory
      // for CodeRange"). esbuild minifies in its own process. Cost: 3 KB of
      // compressed script across the whole site (157 KB to 160 KB).
      minify: 'esbuild',
      rollupOptions: {
        output: {
          // two small helpers many pages use go into one file, so sharing them costs a page no request more
          manualChunks: (id) => (/[\\/]lib[\\/](text|thumb-url)\.js$/.test(id) ? 'small' : undefined)
        }
      }
    },
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, '/api'),
          secure: false,
          ws: true
        },
        // small copies of catalogue photos (lib/thumbs.js): made by the API server,
        // so without this every product card shows a broken image in dev
        '/thumb': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          secure: false
        }
      }
    }
  },

  // Dev server config.
  // Port 4321 (Astro's default) deliberately — NOT 3000, which is the Express
  // API (server.js). They collided before, so Astro silently auto-incremented
  // to 3001/3002/… and the frontend URL changed between runs. The `/api` proxy
  // above still points at the API on :3000.
  server: {
    host: true,
    port: 4321,
  },
});
