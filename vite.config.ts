import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { host: true },
  // the bundled font glyph data (~360 kB) pushes the single chunk just past Vite's 500 kB default
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 700 },
});
