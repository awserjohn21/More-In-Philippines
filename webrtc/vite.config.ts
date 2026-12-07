import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { ossNotices } from './vite-plugins/ossNotices'

// index.html's canonical and og:url read this. Vite leaves an undefined %VAR% in the HTML as
// literal text, so a build without it would publish "%VITE_SITE_URL%/" to Google. One image
// serves the test server and production, so this is not set per deployment: it is always the
// public address unless a build overrides it.
process.env.VITE_SITE_URL ||= 'https://morein.ph'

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

/**
 * Empties `dist/` before a build, falling back to `rm -rf` where Node cannot.
 *
 * On this repo's NFS mount `fs.rmSync` fails with EIO on a directory it has no trouble
 * reading, while `rm -rf` on the same path succeeds — so this is Node's recursive remove, not
 * Vite and not the output. Vite empties the out dir through that same call, which made **every
 * build after the first one fail**: the first found no `dist/assets`, the second could not
 * delete it. `npm run build` is the only typecheck this project has (`tsc --noEmit` checks
 * nothing — the root tsconfig is `files: []`), so a build that only works from clean is worse
 * than the missed hot reload above.
 *
 * `enforce: 'pre'` to land ahead of Vite's own `prepare-out-dir`, which then finds nothing to
 * do. On a filesystem where `rmSync` works this changes nothing — the fallback never runs.
 */
const emptyOutDirDespiteNfs = (outDir = 'dist'): Plugin => ({
  name: 'empty-out-dir-despite-nfs',
  enforce: 'pre',
  apply: 'build',
  buildStart() {
    if (!fs.existsSync(outDir)) return
    for (const entry of fs.readdirSync(outDir)) {
      const target = path.join(outDir, entry)
      try {
        fs.rmSync(target, { recursive: true, force: true })
      } catch (err) {
        execFileSync('rm', ['-rf', '--', target])
        this.warn(`[out-dir] ${target}: fs.rmSync failed (${(err as Error).message}), used rm -rf`)
      }
    }
  },
})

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
    plugins: [react(), ossNotices(), surviveWatcherErrors(), emptyOutDirDespiteNfs()],
    server: {
      host: true,
      https,
      watch: {
        // Nothing under these is imported by the frontend, so watching them is pure cost.
        // `target/**` was already listed for that reason; the EIO that actually killed the
        // dev server came from `src-rust/.sqlx`, a sibling of `target` rather than inside it.
        ignored: ['**/src-rust/**', '**/mls-wasm/target/**'],
      },
    },
    preview: {
      host: true,
      https,
      port: 5173,
    },
    build: {
      // Never inline a script as a data: URL. The site's Content-Security-Policy
      // (caddy/routes.caddy) refuses data: scripts, and the noise-suppression worklets, being
      // small, were inlined: in production noise cancellation silently fell back to the
      // browser's own. Other small assets may still inline as before.
      assetsInlineLimit: (filePath: string) => (/\.[cm]?js$/.test(filePath) ? false : undefined),
    },
  }
})
