// Rows keep their actions behind one button so a history reads as a list, not a column of buttons.
import { useEffect, useRef, useState } from 'react'
import { Ui } from './icons'

export type Item = { label: string; danger?: boolean; onClick: () => void }

export function ActMenu({ label, items }: { label: string; items: Item[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    box.current?.querySelector<HTMLButtonElement>('.menu button')?.focus()
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!items.length) return <span className="act-slot" aria-hidden="true" />
  return (
    <div className="act-menu" ref={box}>
      <button ref={btn} className="icon-btn" type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} title="Actions" onClick={() => setOpen(!open)}>
        <Ui name="dots" /></button>
      {open && <div className="menu" role="menu">{items.map((it) =>
        <button key={it.label} type="button" role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => { setOpen(false); it.onClick() }}>{it.label}</button>)}</div>}
    </div>
  )
}
