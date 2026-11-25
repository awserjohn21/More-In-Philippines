// Builds the page into dist/, which the Dockerfile copies to /app/static; the dev server
// proxies /api to a running monitor so the page can be worked on against real state.
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
  server: { proxy: { '/api': process.env.MONITOR_URL || 'http://192.168.1.90:8787' } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
