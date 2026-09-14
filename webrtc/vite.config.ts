import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'

// https://vite.dev/config/
const tlsOptions = {
  key: fs.readFileSync('./localhost+2-key.pem'),
  cert: fs.readFileSync('./localhost+2.pem'),
}

/**
 * Stops a file-watcher error from taking the dev server down with it.
 *
 * This repo is on an NFS mount that intermittently returns EIO on directory reads. Chokidar
 * emits those as an `error` event; nothing listened for one, so Node's unhandled-'error' rule
 * turned a transient read failure into `npm run frontend exited with code 1`. `npm run dev`
 * runs the three servers under `concurrently` with no --kill-others, so Yjs and PeerJS kept
 * running and the stack looked healthy with no frontend behind it.
 *
 * Narrowing `watch.ignored` below reduces the exposure, but an EIO can surface on any path on
 * this mount — so the guarantee has to be that a watch error is survivable, not that it never
 * happens. Losing a watcher costs at worst a missed hot reload.
 */
const surviveWatcherErrors = (): Plugin => ({
  name: 'survive-watcher-errors',
  configureServer(server) {
    server.watcher.on('error', (err) => {
      server.config.logger.warn(`[watcher] ignored: ${err.message}`)
    })
  },
})

export default defineConfig({
  plugins: [react(), surviveWatcherErrors()],
  server: {
    host: true,
    https: tlsOptions,
    watch: {
      // Nothing under these is imported by the frontend, so watching them is pure cost.
      // `target/**` was already listed for that reason; the EIO that actually killed the
      // dev server came from `src-rust/.sqlx`, a sibling of `target` rather than inside it.
      ignored: ['**/src-rust/**', '**/mls-wasm/target/**'],
    },
  },
  preview: {
    host: true,
    https: tlsOptions,
    port: 5173,
  },
})

