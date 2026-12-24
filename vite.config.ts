import { defineConfig } from 'vite';
import { offline } from './pwa.ts';

// Relative asset paths, so the build works at any address (including GitHub Pages sub-paths).
export default defineConfig({
  base: './',
  plugins: [offline()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
