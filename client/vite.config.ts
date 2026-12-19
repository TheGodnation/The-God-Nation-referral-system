import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// Writes /asset-list.json: every file of this build (screens, styles, fonts). The app reads it once per update and fetches
// them quietly, so the phone keeps the whole app (public/sw.js) and every screen opens without internet, even one never
// opened before.
function assetList(): Plugin {
  return {
    name: 'asset-list',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && !f.endsWith('.map'))
        .sort()
        .map((f) => `/${f}`);
      let h = 0;
      for (const f of files) for (const ch of f) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      this.emitFile({ type: 'asset', fileName: 'asset-list.json', source: JSON.stringify({ version: h.toString(36), files }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), assetList()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000',
        changeOrigin: true,
        // The live line (WebSocket) goes through the same address.
        ws: true,
      },
    },
  },
});
