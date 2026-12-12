import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  plugins: [react()],
  // where the site is served from: '/' by default, '/auvry/' on GitHub Pages (set by the deploy workflow)
  base: process.env.BASE_PATH || '/',
  // three.js is most of the bundle; one chunk loads faster here than several
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
});
