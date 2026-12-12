import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // three.js is most of the bundle; one chunk loads faster here than several
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
});
