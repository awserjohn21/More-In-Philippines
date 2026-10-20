import * as fs from 'fs'
import * as path from 'path'
import type { Plugin } from 'vite'

const VIRTUAL_ID = 'virtual:oss-notices'
const RESOLVED_ID = '\0' + VIRTUAL_ID
const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|$|-)/i

type PkgJson = {
  name?: string
  version?: string
  license?: string | { type?: string }
  licenses?: Array<{ type?: string }>
  author?: string | { name?: string }
  dependencies?: Record<string, string>
}

/**
 * Production dependencies used only by the Node servers (yjs-server.cjs, peerjs-server.cjs),
 * never shipped to the browser. They and their exclusive dependencies are left out of the
 * notices; a package also reachable from a browser dependency is still listed.
 */
export const SERVER_ONLY_ROOTS = new Set(['express', 'ws', 'peer'])

const LICENSE_TEMPLATE_DIR = path.resolve(process.cwd(), 'vite-plugins/licenses')
const FALLBACK_IDS = ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'BSD-2-Clause', 'ISC']

function readJson(file: string): PkgJson | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as PkgJson
  } catch {
    return null
  }
}

/** Node resolution by hand: nearest node_modules/<name> walking up from `fromDir`. */
function findPackageDir(name: string, fromDir: string): string | null {
  let dir = fromDir
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate)
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function licenseId(pkg: PkgJson): string {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license?.type) return pkg.license.type
  const many = pkg.licenses?.map((l) => l.type).filter(Boolean)
  return many?.length ? many.join(' OR ') : 'UNKNOWN'
}

function licenseText(dir: string): string {
  const files = fs.readdirSync(dir).filter((f) => LICENSE_FILE.test(f)).sort()
  return files
    .map((f) => {
      try {
        return fs.readFileSync(path.join(dir, f), 'utf8').trim()
      } catch {
        return ''
      }
    })
    .filter(Boolean)
    .join('\n\n---\n\n')
}

/** First SPDX id in `expr` (e.g. "(MIT OR Apache-2.0)") that we bundle a standard text for. */
function fallbackId(expr: string): string | null {
  const ids = expr.split(/[\s()]+/).filter((t) => t !== 'OR' && t !== 'AND')
  return FALLBACK_IDS.find((id) => ids.includes(id)) ?? null
}

function copyrightLine(pkg: PkgJson): string {
  const raw = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name
  // Drop the "<email>" and "(url)" parts of an npm author string.
  const name = raw?.replace(/<[^>]*>|\([^)]*\)/g, '').trim()
  return `Copyright (c) ${name || `the ${pkg.name ?? 'package'} authors`}`
}

/** Standard text for the package's SPDX id, for packages that ship no licence file. */
function fallbackText(pkg: PkgJson): string {
  const id = fallbackId(licenseId(pkg))
  if (!id) return ''
  const body = fs.readFileSync(path.join(LICENSE_TEMPLATE_DIR, `${id}.txt`), 'utf8').trim()
  const filled =
    id === 'Apache-2.0'
      ? `${copyrightLine(pkg)}\n\n${body}`
      : body.replace('{{copyright}}', copyrightLine(pkg))
  return `Standard ${id} text; the package ships no licence file.\n\n${filled}`
}

/** Browser-reachable production dependencies of `root` and their transitive dependencies, deduped by name@version. */
export function collectNotices(root: string) {
  const rootPkg = readJson(path.join(root, 'package.json'))
  const seen = new Set<string>()
  const textIndex = new Map<string, number>()
  const texts: string[] = []
  const notices: Array<{ name: string; version: string; license: string; text: number | null }> = []

  const visit = (name: string, fromDir: string) => {
    const dir = findPackageDir(name, fromDir)
    if (!dir) return
    const pkg = readJson(path.join(dir, 'package.json'))
    if (!pkg) return
    const key = `${name}@${pkg.version ?? '?'}`
    if (seen.has(key)) return
    seen.add(key)

    const text = licenseText(dir) || fallbackText(pkg)
    let textId: number | null = null
    if (text) {
      // Many packages share identical licence text; store each distinct text once.
      textId = textIndex.get(text) ?? texts.push(text) - 1
      textIndex.set(text, textId)
    }
    notices.push({ name, version: pkg.version ?? '', license: licenseId(pkg), text: textId })
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, dir)
  }

  for (const dep of Object.keys(rootPkg?.dependencies ?? {})) {
    if (!SERVER_ONLY_ROOTS.has(dep)) visit(dep, root)
  }
  notices.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  return { notices, texts }
}

/** Own-code licence: present only once a LICENSE file exists at the repo root. */
export function readProjectLicense(repoRoot: string) {
  for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
    try {
      const text = fs.readFileSync(path.join(repoRoot, f), 'utf8').trim()
      if (text) return { title: text.split('\n').find((l) => l.trim())!.trim(), text }
    } catch {
      /* try next */
    }
  }
  return null
}

/** Exposes third-party licence notices and the project licence as `virtual:oss-notices`. */
export const ossNotices = (): Plugin => {
  const root = process.cwd()
  const repoRoot = path.resolve(root, '..')
  return {
    name: 'oss-notices',
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      const { notices, texts } = collectNotices(root)
      const project = readProjectLicense(repoRoot)
      return [
        `export const notices = ${JSON.stringify(notices)};`,
        `export const texts = ${JSON.stringify(texts)};`,
        `export const projectLicense = ${JSON.stringify(project)};`,
      ].join('\n')
    },
  }
}
