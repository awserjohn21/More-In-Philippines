// How dev-1's internet, relays, git servers and registry are doing, judged against their
// own last 7 days. "Slower than usual" is relative to that normal, not a fixed number.
import { useEffect, useState } from 'react'
import { useApp } from '../app/context'
import { CONN_KIND, type Any } from '../lib/kinds'
import { clock, fmt, mbps, msText, wght } from '../lib/format'
import { St } from '../ui/icons'
import { Ago, useNow } from '../ui/time'

const NOT_YET = 'normal appears after about 6 measurements'
const ck = (s: string) => CONN_KIND[s] || 'neutral'

// A gauge's bar is the reading's place between the 7-day low and high, so a full bar is "as good as it gets".
function place(e: Any, v: number | undefined) {
  if (v == null || !e.normal) return 50
  const { low, high } = e.normal, f = high > low ? (v - low) / (high - low) : 0.5
  return Math.round(Math.min(1, Math.max(0.04, e.metric === 'ms' ? 1 - f : f)) * 100)
}
function Gauge({ label, e, extra }: { label: string; e: Any; extra?: string }) {
  const l = e.judged, k = ck(e.status), v = l ? (e.metric === 'mbps' ? l.mbps : l.ms) : undefined
  const fill = k === 'failure' ? ' bad' : k === 'warning' ? ' warn' : ''
  return <div className="gauge"><span className="tile-l">{label}</span>
    <b style={{ fontVariationSettings: "'wght' " + wght(place(e, v) / 100) }}>{l ? (e.metric === 'mbps' ? mbps(l.mbps) + ' Mbps' : msText(l.ms)) : '—'}</b>
    <span className="bar"><span className={'fill' + fill} style={{ width: place(e, v) + '%' }} /></span>
    <span className="muted">{e.normal ? 'normal ' + fmt(e.metric, e.normal.median).replace(/ \S+$/, '') + ' (' + fmt(e.metric, e.normal.low).replace(/ \S+$/, '') + ' to ' + fmt(e.metric, e.normal.high).replace(/ \S+$/, '') + ')' : NOT_YET}{extra ? ', ' + extra : ''}</span></div>
}
function ProbeRow({ e }: { e: Any }) {
  const l = e.latest
  const value = l && l.ok ? (e.metric === 'mbps' ? mbps(l.mbps) + ' Mbps, ' + msText(l.ms) : msText(l.ms)) : ''
  const detail = l && !l.ok ? l.error || 'no answer' : !l ? 'not measured yet' : value + (e.normal ? ', normally ' + fmt(e.metric, e.normal.median) : '') + (l.dns_ms >= 1000 ? ', name lookup ' + msText(l.dns_ms) : '')
  // A failed latest probe outranks a status judged on older samples, so an unresolvable host is never a green check.
  return <li><St kind={l && !l.ok && e.status !== 'down' ? 'warning' : ck(e.status)} /><div><b>{e.name}</b><span>{detail}</span></div><time>{l ? <Ago iso={l.at} /> : ''}</time></li>
}

// The server refuses a relay check within 10 s of the last and a speed test within 5 min or while
// CI or a deploy runs; the button counts down whatever wait it was told.
type Re = { pending: boolean; until: number; note: string; bad: boolean }
const LABEL: Record<string, string> = { relays: 'Recheck relays', speed: 'Run speed test' }
const PENDING: Record<string, string> = { relays: 'Checking…', speed: 'Testing… up to a minute' }
function Recheck({ what, re, run }: { what: string; re: Re; run: () => void }) {
  const left = Math.ceil((re.until - useNow()) / 1000)
  const label = re.pending ? PENDING[what] : left > 0 ? LABEL[what] + ' (' + (left >= 60 ? Math.ceil(left / 60) + ' min' : left + ' s') + ')' : LABEL[what]
  return <><button className="btn sm" type="button" disabled={re.pending || left > 0} onClick={run}>{label}</button>
    {re.note && <span className={re.bad ? 'note-bad' : 'note-ok'}>{re.note}</span>}</>
}

export function Connection() {
  const { state, patch } = useApp()
  const [re, setRe] = useState<Record<string, Re>>({ relays: { pending: false, until: 0, note: '', bad: false }, speed: { pending: false, until: 0, note: '', bad: false } })
  const every = (state && state.connection && state.connection.live_every) || 30
  // Asking for the live summary makes the server recheck relays, git and registry, at most once per live_every.
  useEffect(() => {
    const load = async () => {
      try {
        const live = await (await fetch('api/connection/live', { cache: 'no-store' })).json()
        patch((s: Any) => (s ? { ...s, connection: live } : s))
      } catch { /* keep the last answer */ }
    }
    load()
    const t = setInterval(load, every * 1000)
    return () => clearInterval(t)
  }, [every])

  const recheck = async (what: string) => {
    const set = (v: Partial<Re>) => setRe((o) => ({ ...o, [what]: { ...o[what], ...v } }))
    set({ pending: true, note: '', bad: false })
    try {
      const res = await fetch('api/connection/recheck/' + what, { method: 'POST', cache: 'no-store' })
      const body = await res.json()
      if (res.ok) {
        patch((s: Any) => (s ? { ...s, connection: body } : s))
        const gap = body.recheck && body.recheck[what === 'speed' ? 'speed_every' : 'relays_every']
        set({ pending: false, until: Date.now() + (gap || 0) * 1000, note: 'Checked ' + clock(new Date().toISOString()) })
      } else {
        const retry = body.details && body.details.retry_in
        set({ pending: false, until: retry ? Date.now() + retry * 1000 : 0, note: body.error || 'The check failed (' + res.status + ').', bad: res.status >= 500 })
      }
    } catch { set({ pending: false, note: 'The monitor did not answer.', bad: true }) }
  }

  const c = state && state.connection
  if (!c || !c.internet) return <p className="note">Measuring the connection…</p>
  const i = c.internet
  const lat = i.latency.judged
  const others = [...c.git, ...(c.registry ? [c.registry] : [])]
  return <>
    {i.down.latest && !i.down.latest.ok && <div className="banner bad"><St kind="failure" /><div><b>The last speed test failed</b><span>{i.down.latest.error || 'no answer'}</span></div></div>}
    <div className="gauges">
      <Gauge label="Download" e={i.down} /><Gauge label="Upload" e={i.up} />
      <Gauge label="Response time" e={i.latency} extra={lat && lat.dns_ms != null ? 'DNS ' + msText(lat.dns_ms) : undefined} />
    </div>
    <div className="row-btns">
      <Recheck what="relays" re={re.relays} run={() => recheck('relays')} />
      <Recheck what="speed" re={re.speed} run={() => recheck('speed')} />
    </div>
    <h3 className="sec">Relays</h3>
    <ul className="rows">{c.relays.length ? c.relays.map((e: Any) => <ProbeRow key={e.target} e={e} />) : <li><span className="empty">No relays.</span></li>}</ul>
    <h3 className="sec">Git servers and registry</h3>
    <ul className="rows">{others.length ? others.map((e: Any) => <ProbeRow key={e.target} e={e} />) : <li><span className="empty">No git servers.</span></li>}</ul>
    <p className="note">{i.last_speedtest ? 'Last speed test ' + clock(i.last_speedtest) : 'No speed test yet'}, every {Math.round(i.every_secs / 60)} min, about {Math.round(10 + i.up_bytes / 1e6)} MB{i.waiting_for_quiet ? '; the next one waits until CI and deploys finish' : ''}.
      {c.live_at ? ' Relays and git servers checked ' + clock(c.live_at) + ', again every ' + c.live_every + ' s while this tab is open.' : ''} Normal is the middle value of the last 7 days.</p>
  </>
}