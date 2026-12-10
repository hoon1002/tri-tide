import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// runs/ 폴더를 그대로 정적 자원으로 내보낸다: /index.json, /<seasonId>/log.json
export default defineConfig({
  root: resolve(import.meta.dirname),
  base: './',
  publicDir: resolve(import.meta.dirname, '../../runs'),
  plugins: [react()],
  build: { outDir: resolve(import.meta.dirname, '../../dist/site'), emptyOutDir: true },
  server: { port: 5173, host: true },
});
