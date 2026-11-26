// Signed button presses. The monitor acts only on a request signed by a maintainer's key;
// a wrong URL, method or body hash makes it answer "The signature is for a different request".
import { sha256hex } from './sha256'
import type { Kind } from './kinds'

export type Template = { kind: number; created_at: number; content: string; tags: string[][]; pubkey?: string }
export type Signed = Template & { id: string; pubkey: string; sig: string }
export type Signer = (t: Template) => Promise<Signed>

declare global { interface Window { nostr?: { signEvent(t: Template): Promise<Signed>; getPublicKey(): Promise<string> } } }

export const NO_EXTENSION = "No Nostr extension found. Install one, such as nos2x or Alby, signed in with a maintainer's key."
export const extensionSigner: Signer = async (t) => {
  if (!window.nostr) throw new Error(NO_EXTENSION)
  return window.nostr.signEvent(t)
}

// What the sign-in chip says about a key, from the maintainer lists the monitor read off the relays.
export function signerRole(pubkey: string, maintainers: Record<string, string[] | null> | undefined): [Kind, string] {
  const lists = Object.entries(maintainers || {})
  const mine = lists.filter(([, l]) => l && l.includes(pubkey)).map(([label]) => label)
  if (mine.length && mine.length === lists.length) return ['success', 'Maintainer']
  if (mine.length) return ['success', 'Maintainer of ' + mine.join(', ')]
  if (!lists.length || lists.some(([, l]) => l === null)) return ['neutral', 'Checking…']
  return ['warning', 'Not a maintainer']
}

// The monitor checks the signature against the URL it was reached at, so sign exactly that.
export function nip98(url: string, body: string, now = Date.now()): Template {
  return { kind: 27235, created_at: Math.floor(now / 1000), content: '', tags: [['u', url], ['method', 'POST'], ['payload', sha256hex(body)]] }
}
export function authHeader(event: Signed): string {
  return 'Nostr ' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(event))))
}

async function answer(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'The monitor answered ' + res.status + '.')
  return data
}

export async function signedPost(name: string, payload: unknown, sign: Signer) {
  const body = JSON.stringify(payload)
  const event = await sign(nip98(location.origin + '/api/actions/' + name, body))
  return answer(await fetch('api/actions/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: authHeader(event) }, body }))
}

// A retry is the run's own trigger event signed again; the monitor only republishes it.
export async function retryRun(runId: string, sign: Signer) {
  const template = await answer(await fetch('api/actions/retry-template?run=' + encodeURIComponent(runId), { cache: 'no-store' }))
  const event = await sign({ ...template, created_at: Math.floor(Date.now() / 1000) })
  return answer(await fetch('api/actions/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ run: runId, event }) }))
}