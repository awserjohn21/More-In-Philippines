// Keeps the page's copy of the monitor's state current. When the stream drops the page says
// "Reconnecting…" and keeps showing the last state, so a stale screen never looks live.
import { useEffect, useRef, useState } from 'react'
import type { Any } from '../lib/kinds'

export function useMonitor(onChange: (before: Any, after: Any) => void) {
  const [state, setState] = useState<Any>(null)
  const [live, setLive] = useState(false)
  const prev = useRef<Any>(null)
  const changed = useRef(onChange)
  changed.current = onChange

  useEffect(() => {
    const apply = (next: Any) => {
      if (prev.current) changed.current(prev.current, next)
      prev.current = next
      setState(next)
    }
    const refresh = async (polling: boolean) => {
      try {
        const r = await fetch('api/state', { cache: 'no-store' })
        if (!r.ok) throw new Error('HTTP ' + r.status)
        const data = await r.json()
        if (polling) setLive(true)
        apply(data)
      } catch { setLive(false) }
    }
    if (!window.EventSource) {
      refresh(true)
      const t = setInterval(() => refresh(true), 10000)
      return () => clearInterval(t)
    }
    // EventSource reconnects by itself; onerror only tells the page it is behind.
    const es = new EventSource('api/stream')
    es.onopen = () => setLive(true)
    es.onmessage = (ev) => { try { const data = JSON.parse(ev.data); setLive(true); apply(data) } catch { /* ignore malformed frame */ } }
    es.onerror = () => {
      setLive(false)
      // A proxy that buffers the stream would leave the page empty; show the state once.
      if (!prev.current) refresh(false)
    }
    return () => es.close()
  }, [])

  const patch = (fn: (s: Any) => Any) => setState((s: Any) => { const n = fn(s); prev.current = n; return n })
  return { state, live, patch }
}
