import { defineConfig } from 'vite';

// Relative asset paths, so the build works at any address (including GitHub Pages sub-paths).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
