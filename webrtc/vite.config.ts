import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const keyPath = './localhost+2-key.pem'
  const certPath = './localhost+2.pem'
  const hasCerts = fs.existsSync(keyPath) && fs.existsSync(certPath)

  // `vite build` just writes static files and never serves HTTPS itself, so
  // it must never depend on these local dev certs existing (a deployment
  // build server won't have them). Only `dev`/`preview` need them.
  const https = command !== 'build' && hasCerts
    ? { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }
    : undefined

  return {
    plugins: [react()],
    server: {
      host: true,
      https,
      watch: {
        ignored: ['**/src-rust/target/**'],
      },
    },
    preview: {
      host: true,
      https,
      port: 5173,
    },
  }
})

