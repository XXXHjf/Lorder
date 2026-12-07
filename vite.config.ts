import { readFile } from 'node:fs/promises';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function switchPolyfillCssPlugin(): Plugin {
  return {
    name: 'lorder-switch-polyfill-css',
    async generateBundle() {
      const cssPath = path.resolve(
        import.meta.dirname,
        'node_modules/input-switch-polyfill/input-switch-polyfill.css',
      );
      const source = await readFile(cssPath, 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'assets/input-switch-polyfill.css',
        source,
      });
    },
  };
}

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'web'),
  plugins: [react(), switchPolyfillCssPlugin()],
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/web'),
    emptyOutDir: true,
    target: 'esnext',
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3855',
    },
  },
});
