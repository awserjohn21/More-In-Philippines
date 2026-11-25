// The confirm dialog every button press goes through. A press that fails keeps the dialog
// open with the monitor's own reason, so "Deploy" never silently does nothing.
import { useEffect, useRef, useState } from 'react'
import type { DialogSpec } from '../app/context'
import type { Any, Kind } from '../lib/kinds'
import { Ui } from './icons'

export function Dialog({ spec, onClose, announce }: { spec: DialogSpec | null; onClose: () => void; announce: (k: Kind, t: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const ctx = useRef<Record<string, Any>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (spec) { ctx.current = {}; setErr(''); setBusy(false); if (!d.open) d.showModal() } else if (d.open) d.close()
  }, [spec])

  if (!spec) return <dialog ref={ref} className="dlg" onClose={onClose} />
  const go = async () => {
    if (!spec.run) return
    setBusy(true); setErr('')
    try {
      const msg = await spec.run(ctx.current)
      onClose()
      announce('success', msg)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <dialog ref={ref} className="dlg" aria-labelledby="dlg-title" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="dlg-in">
        <div className="dlg-h"><h3 id="dlg-title">{spec.title}</h3>
          <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}><Ui name="close" /></button></div>
        <div className="dlg-b">{spec.body(ctx.current)}</div>
        {err && <div className="dlg-err" role="alert">{err}</div>}
        <div className="dlg-f">
          <button className="btn" type="button" onClick={onClose}>{spec.go ? 'Back' : 'Close'}</button>
          {spec.go && <button className={'btn ' + (spec.danger ? 'danger-fill' : 'primary')} type="button" disabled={busy} onClick={go}>
            {busy ? 'Waiting for your signature…' : spec.go}</button>}
        </div>
      </div>
    </dialog>
  )
}
