// The top bar's sign-in chip: which key will sign Retry, Cancel and Deploy, and whether the
// monitor accepts it. The key stays in a Nostr extension (nos2x, Alby); the page only learns its
// public half. This runs when the user clicks "Sign in"; "Not a maintainer" means every press
// with that key will be refused, and "Checking…" that the maintainer list is still loading.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { signerRole } from '../lib/actions'
import { npub, shortNpub } from '../lib/format'
import { NavIcon, St } from './icons'

const KEY = 'deploy-monitor-signer'
// nos2x hands window.nostr only to https pages and localhost, so on the plain LAN address it never appears.
const blocked = () => location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$|\.localhost$/.test(location.hostname)
const SAYS: Record<string, string> = {
  success: 'You can retry, cancel and deploy.',
  warning: "The monitor will refuse this key's presses. Switch keys in your extension, then sign in again.",
  neutral: 'The monitor is still reading the maintainer list from the relays.',
}

export function SignIn() {
  const { state } = useApp()
  const [pk, setPk] = useState<string | null>(() => { try { return localStorage.getItem(KEY) } catch { return null } })
  const [hasExt, setHasExt] = useState(() => !!window.nostr)
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  // Extensions inject window.nostr a moment after the page starts.
  useEffect(() => {
    if (hasExt) return
    const ts = [300, 1500, 4000].map((ms) => setTimeout(() => setHasExt(!!window.nostr), ms))
    return () => ts.forEach(clearTimeout)
  }, [hasExt])
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('mousedown', off); addEventListener('keydown', esc)
    return () => { removeEventListener('mousedown', off); removeEventListener('keydown', esc) }
  }, [open])

  const signIn = async () => {
    setErr('')
    try {
      const k = await window.nostr!.getPublicKey()
      setPk(k); setOpen(false)
      try { localStorage.setItem(KEY, k) } catch { /* storage blocked */ }
    } catch {
      setErr("Your extension didn't share a key. Unlock it and try again."); setOpen(true)
    }
  }
  const forget = () => { setPk(null); setOpen(false); try { localStorage.removeItem(KEY) } catch { /* storage blocked */ } }
  const lists = (state && state.actions && state.actions.maintainers) || {}
  const role = pk ? signerRole(pk, lists) : null
  const loading = Object.keys(lists).filter((k) => lists[k] === null)
  const says = role && role[1].startsWith('Maintainer of ')
    ? 'You can act on ' + role[1].slice(14) + ' runs.' + (loading.length ? ' Still reading the ' + loading.join(' and ') + ' maintainer list.' : '')
    : role ? SAYS[role[0]] : ''
  const id = pk ? npub(pk) : ''

  return <div ref={ref} style={{ position: 'relative' }}>
    <button className={'bell signer' + (open ? ' on' : '')} type="button" aria-expanded={open}
      onClick={() => {
        // Look again on every click: an extension installed after the page loaded shows up only on reload, or late.
        const ext = !!window.nostr
        setHasExt(ext)
        if (!pk && ext && !open) signIn(); else setOpen((o) => !o)
      }}>
      {role ? <><St kind={role[0]} /><span>{shortNpub(id)}</span><span className="signer-role">{role[1]}</span></> : <><NavIcon name="key" />Sign in</>}
    </button>
    {open && <div className="pop sign" role="dialog" aria-label="Sign in">
      {pk && role ? <>
        <h4>Signed in</h4>
        <code>{id}</code>
        <p>{role[1]}. {says}</p>
        <p>Your key stays in your extension. This page only knows its public half.</p>
        <button className="btn sm" type="button" onClick={forget}>Forget this key</button>
      </> : <>
        <h4>Sign in with a Nostr extension</h4>
        <p>Retry, Cancel and Deploy are signed with a maintainer's key. Keep the key in a browser extension and this page asks it to sign each press.</p>
        <p>Never paste your nsec into a web page, this one included.</p>
        {hasExt ? <button className="btn sm primary" type="button" onClick={signIn}>Sign in with your extension</button> : <>
          <p className="links"><a href="https://chromewebstore.google.com/detail/nos2x/kpgefcfmnafjgpblomihpgmejjdanjjp" target="_blank" rel="noopener">nos2x for Chrome and Brave</a>
            <a href="https://getalby.com" target="_blank" rel="noopener">Alby</a></p>
          {blocked() ? <p>Already have nos2x? It only works on https pages and localhost, not on {location.host}. Open the monitor through a tunnel instead: run <code>ssh -L {location.port || 80}:localhost:{location.port || 80} {location.hostname}</code>, then go to <code>http://localhost:{location.port || 80}</code>.</p>
            : <p>Add your key there, then reload this page.</p>}
        </>}
      </>}
      {err && <p className="dlg-err" role="alert">{err}</p>}
    </div>}
  </div>
}