import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { highsNoWasmUrl, highsWasmGz, katexWoff2Only } from './highsNoWasmUrl';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file (used for the shareable artifact build): npx vite build -c vite.single.config.ts
export default defineConfig({
  plugins: [katexWoff2Only(), react(), viteSingleFile(), highsNoWasmUrl(), highsWasmGz()],
  worker: { plugins: () => [highsNoWasmUrl()] },
  build: { outDir: 'dist-single', chunkSizeWarningLimit: 4000 },
});
