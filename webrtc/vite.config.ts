import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'

// https://vite.dev/config/
const tlsOptions = {
  key: fs.readFileSync('./localhost+2-key.pem'),
  cert: fs.readFileSync('./localhost+2.pem'),
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    https: tlsOptions,
    watch: {
      ignored: ['**/src-rust/target/**'],
    },
  },
  preview: {
    host: true,
    https: tlsOptions,
    port: 5173,
  },
})

