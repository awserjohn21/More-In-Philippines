// The About dialog: how fresh the page is, where estimates come from, and links to the raw state.
import { useEffect, useRef, useState } from 'react'
import { dur } from '../lib/format'
import { clock } from '../lib/format'
import type { Any } from '../lib/kinds'
import { Ui } from '../ui/icons'

export function About({ state, open, onClose }: { state: Any; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [, redraw] = useState(0)
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); else if (!open && d.open) d.close() }, [open])
  const s = state || {}, b = s.ci_board || {}, meta = s.meta || {}, p = s.pipeline || {}, c = b.coordinator || {}
  const typical = Object.entries(b.typical_secs || {}).map(([k, v]) => k.replace('MoreInLaw-', '') + ' ~' + dur(v as number)).join(', ')
  // Notifications need a secure context; on plain http over the LAN the banner and tab title carry alerts instead.
  const canNotify = 'Notification' in window && window.isSecureContext && Notification.permission === 'default'
  return <dialog ref={ref} className="dlg" aria-labelledby="about-title" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
    <div className="dlg-in">
      <div className="dlg-h"><h3 id="about-title">About this page</h3><button className="icon-btn" type="button" aria-label="Close" onClick={onClose}><Ui name="close" /></button></div>
      <div className="dlg-b">
        <p>The page updates by itself. Deploy facts are checked every {meta.poll_secs || 10}s; CI follows the relays live{s.ci_stream ? ' (' + (s.ci_stream.connected ? 'connected' : 'reconnecting') + ')' : ''}.</p>
        <p>dev-1 shuts down at {meta.shutdown_at || '17:04'}; a deploy or run still going then is warned about.</p>
        <p>Estimates come from recent runs{p.typical ? ': CI ~' + dur(p.typical.ci_secs) + ', a deploy ~' + dur(p.typical.deploy_secs) : ''}{typical ? '; typical green run ' + typical : ''}.</p>
        <p>CI coordinator last heard {c.seen_at ? clock(c.seen_at) : '—'}. Runners are numbered in the order their runs started: ngit-ci doesn't say which machine a run uses.</p>
        <p>Who deployed production: {meta.audit_log ? "from Google Cloud's audit log" : 'unknown until the audit-log key is added, so production only shows when its version changed'}.</p>
        <p>{s.repo_web && <><a href={s.repo_web} target="_blank" rel="noopener">Team repository</a> · </>}<a href="api/state">State as JSON</a>
          {canNotify && <> · <a href="#" onClick={(e) => { e.preventDefault(); Notification.requestPermission().then(() => redraw((n) => n + 1)) }}>Tell me with desktop notifications</a></>}</p>
      </div>
    </div>
  </dialog>
}
