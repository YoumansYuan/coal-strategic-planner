import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { highsNoWasmUrl, highsWasmGz } from './highsNoWasmUrl';

export default defineConfig({
  base: './',
  plugins: [react(), highsNoWasmUrl(), highsWasmGz()],
  worker: { format: 'es', plugins: () => [highsNoWasmUrl()] },
});
