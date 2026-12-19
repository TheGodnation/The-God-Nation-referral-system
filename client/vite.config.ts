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

// The phone's own language file is asked for in the same moment as the main file (not after it): a tiny script in the page
// works out the language the same way the app does (?lang=, the saved choice, the phone's language) and preloads that file.
function preloadLanguage(): Plugin {
  return {
    name: 'preload-language',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((o) => o.type === 'chunk') as { fileName: string; facadeModuleId?: string | null }[];
        const find = (code: string) => chunks.find((c) => (c.facadeModuleId ?? '').replace(/\\/g, '/').endsWith(`/i18n/${code}.json`));
        const en = find('en');
        const fr = find('fr');
        if (!en || !fr) return html;
        const script = `<script>(function(){try{var q=new URLSearchParams(location.search).get('lang');var s=localStorage.getItem('i18nextLng');var l=String(q||s||navigator.language||'en').slice(0,2)==='fr'?'fr':'en';var f={en:'/${en.fileName}',fr:'/${fr.fileName}'}[l];var a=document.createElement('link');a.rel='modulepreload';a.href=f;document.head.appendChild(a)}catch(e){}})()</script>`;
        return html.replace('</head>', `${script}</head>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), assetList(), preloadLanguage()],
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
