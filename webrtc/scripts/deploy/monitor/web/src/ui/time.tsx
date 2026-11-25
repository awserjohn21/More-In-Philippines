// Clocks that tick on their own once a second, so elapsed and remaining times stay
// current between pushes without redrawing the whole page.
import { useSyncExternalStore } from 'react'
import { ago, dur } from '../lib/format'

let now = Date.now()
const subs = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
function subscribe(cb: () => void) {
  subs.add(cb)
  if (!timer) timer = setInterval(() => { now = Date.now(); subs.forEach((f) => f()) }, 1000)
  return () => { subs.delete(cb); if (!subs.size) { clearInterval(timer); timer = undefined } }
}
export const useNow = () => useSyncExternalStore(subscribe, () => now)

export function Elapsed({ since }: { since: string }) {
  const n = useNow()
  return <>{dur((n - Date.parse(since)) / 1000)}</>
}
export function Left({ until }: { until: string }) {
  const left = (Date.parse(until) - useNow()) / 1000
  return <>{left < 0 ? 'any minute' : 'in ' + dur(left)}</>
}
export function Ago({ iso }: { iso: string | null | undefined }) {
  return <>{ago(iso, useNow())}</>
}
export function ProgressBar({ start, secs }: { start: string; secs: number }) {
  const f = (useNow() - Date.parse(start)) / 1000 / secs
  return <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, f) * 100)}>
    <span className="fill" style={{ width: Math.min(100, Math.max(2, f * 100)) + '%' }} /></span>
}
