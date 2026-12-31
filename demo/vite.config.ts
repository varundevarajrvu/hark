import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const STRIP_HEIGHT = 40; // .demo-strip in demo.css

/** The two lines of the app that assume a real server or a whole window. Fails the build if they move. */
const EDITS: Record<string, [from: string, to: string]> = {
  '/web/src/pages/Home.tsx': ['src={panelFrameUrl(panel)}', 'srcDoc={(window as any).vectorPanelDocument(panel.id)}'],
  '/web/src/main.tsx': ['Math.round(viewport.height)', `Math.round(viewport.height) - ${STRIP_HEIGHT}`],
};
const adaptApp: Plugin = {
  name: 'vector-demo-edits',
  enforce: 'pre',
  transform(code, id) {
    const edit = Object.entries(EDITS).find(([file]) => id.replaceAll('\\', '/').endsWith(file))?.[1];
    if (!edit) return;
    if (code.split(edit[0]).length !== 2) throw new Error(`demo: expected exactly one "${edit[0]}" in ${id}`);
    return { code: code.replace(edit[0], () => edit[1]), map: null };
  },
};

/** Vector as a static page: `npm run build:web-demo` writes it to demo/dist. */
export default defineConfig({
  root: here('.'),
  base: './', // works from any folder, such as a GitHub Pages project site
  publicDir: here('../web/public'),
  define: { 'process.env': 'globalThis.vectorEnv' },
  plugins: [adaptApp, react()],
  resolve: {
    alias: [
      { find: 'node:sqlite', replacement: here('./shims/sqlite.ts') },
      { find: 'node:crypto', replacement: here('./shims/crypto.ts') },
      { find: /^node:(fs|path|os)$/, replacement: here('./shims/node.ts') },
      { find: '@anthropic-ai/sdk', replacement: here('./shims/anthropic.ts') },
      { find: /^buffer$/, replacement: here('../node_modules/buffer/index.js') },
    ],
  },
  build: { outDir: here('./dist'), emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 3000 },
});
