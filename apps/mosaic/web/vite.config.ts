import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Local dev: forward /api to the harness API (apps/mosaic/api, `bun run dev`). Recorded mode needs no API.
  server: { proxy: { '/api': 'http://localhost:8787' } },
});
