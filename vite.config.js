import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));

// Writes sw.js with the exact list of built files so the app works offline.
function serviceWorker() {
  return {
    name: 'sigilo-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const statics = ['icons/icon-192.png', 'icons/icon-512.png', 'icons/badge-96.png', 'favicon.svg', 'manifest.webmanifest'];
      const assets = ['./', ...files.filter((f) => f !== 'index.html'), ...statics].map((f) => (f === './' ? f : './' + f));
      const tpl = readFileSync('scripts/sw-template.js', 'utf8');
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: tpl.replace('__VERSION__', pkg.version + '-' + Date.now()).replace('__ASSETS__', JSON.stringify(assets)) });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [serviceWorker()],
  build: { target: 'es2022', sourcemap: false, assetsInlineLimit: 0 },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5173 },
  preview: { port: 4173 },
});
