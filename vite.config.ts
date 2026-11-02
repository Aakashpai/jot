import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** precache.json: every built file, so the service worker can keep the whole app on first visit (offline from day one). */
const precacheList = (): Plugin => ({
  name: 'precache-list',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => !f.endsWith('.wasm') && !f.endsWith('.map')).map((f) => `/${f}`);
    this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify(files) });
  },
});

export default defineConfig({
  plugins: [react(), precacheList()],
  optimizeDeps: { exclude: ['@huggingface/transformers'] }, // ships its own engine files; pre-bundling breaks them
  worker: { format: 'es' },
});
