import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Serves/emits the theme's pre-paint script as /theme-init.js (a classic, same-origin script: CSP safe). */
function themeInit(): Plugin {
  const source = () => readFileSync(resolve(__dirname, 'src/theme/theme-init.js'), 'utf8');
  return {
    name: 'theme-init',
    configureServer(server) {
      server.middlewares.use('/theme-init.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(source());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'theme-init.js', source: source() });
    },
  };
}

export default defineConfig(({ command }) => {
  // `vite build` must always produce a production bundle, whatever NODE_ENV says (e.g. NODE_ENV=development in a shell or .env).
  if (command === 'build') process.env.NODE_ENV = 'production';
  return {
    root: resolve(__dirname),
    plugins: [react(), themeInit()],
    build: { outDir: resolve(__dirname, 'dist'), emptyOutDir: true, sourcemap: false },
    server: {
      port: 5173,
      proxy: {
        '/api': { target: 'http://localhost:3000', changeOrigin: true, ws: true },
      },
    },
  };
});
