// Every CI run of the last two days across the repositories, the shared queue, and the picked
// run beside them. "The CI coordinator has gone quiet" means no advertisement from ngit-ci.
import { useApp } from '../app/context'
import { useActs } from '../app/acts'
import { allRuns, runAuthor, runKind, runTitle, type Any } from '../lib/kinds'
import { clock, dur, shortNpub } from '../lib/format'
import { St } from '../ui/icons'
import { Elapsed } from '../ui/time'
import { RunDetail } from './Run'
import { runHref } from './Overview'

const FILTERS: [string, string, string][] = [['all', 'All', '#ci'], ['Online', 'Online', '#ci-online'], ['Offline', 'Offline', '#ci-offline']]

function RunItem({ r, current, pos, filter }: { r: Any; current: boolean; pos?: number; filter: string }) {
  const who = runAuthor(r)
  const done = (r.jobs || []).filter((j: Any) => j.state === 'success').length
  let meta: React.ReactNode
  if (r.state === 'queued') meta = <>#{pos} in the queue, waiting <Elapsed since={r.queued_at} /></>
  else if (r.state === 'running') meta = r.jobs_total ? done + ' of ' + r.jobs_total + ' jobs done' : <>running <Elapsed since={r.started_at} /></>
  else meta = dur(r.duration_secs)
  return <li><button type="button" aria-current={current} onClick={() => { location.hash = runHref(r) + (filter === 'all' ? '' : '-' + filter.toLowerCase()) }}>
    <St kind={runKind(r.state)} />
    <div><b><code>{(r.short || '').slice(0, 8)}</code> {runTitle(r)}</b><span>{r.label}{who ? ', ' + shortNpub(who) : ''}. {meta}</span></div>
  </button></li>
}

export function Ci({ filter, runKey }: { filter: string; runKey?: string }) {
  const { state, canAct } = useApp()
  const acts = useActs()
  const b = state && state.ci_board
  if (!b || !b.runners) return <p className="note">Reading CI from the relays…</p>
  const runs = allRuns(b)
  const inFilter = (r: Any) => filter === 'all' || r.label === filter
  // Both repos share the runners, so a filtered queue keeps each run's place in the whole line.
  const queued = b.queue.map((r: Any, i: number) => ({ r, pos: i + 1 })).filter(({ r }: Any) => inFilter(r))
  const listed = runs.filter((r) => r.state !== 'queued' && inFilter(r))
  const sel = (runKey && runs.find((r) => r.id.startsWith(runKey))) || listed.find((r) => r.state === 'running') || listed[0] || (queued[0] && queued[0].r)
  const busy = b.runners.filter((s: Any) => s.run).length
  const count = (f: string) => runs.filter((r) => f === 'all' || r.label === f).length

  return <>
    <div className="strip">
      {!b.coordinator.online ? <><St kind="warning" />The CI coordinator has gone quiet, last heard {clock(b.coordinator.seen_at)}. Nothing queued starts until it is back.</>
        : <><St kind={busy ? 'running' : 'success'} />{busy} of {b.capacity} runners busy, {b.queue.length ? b.queue.length + ' queued' : 'nothing queued'}. Coordinator online, seen {clock(b.coordinator.seen_at)}.</>}
      {busy > 0 && canAct && <button className="btn sm danger" type="button" onClick={() => acts.cancelAll()}>Cancel all running</button>}
      <span className="grow" />
      <div className="seg big" role="group" aria-label="Repositories">{FILTERS.map(([f, label, href]) =>
        <button key={f} type="button" aria-pressed={filter === f} onClick={() => { location.hash = href }}>{label} {count(f)}</button>)}</div>
    </div>
    {runKey && !runs.some((r) => r.id.startsWith(runKey)) && <p className="note">That run is no longer in the last two days of CI.</p>}
    <div className="split">
      <ul className="runlist" aria-label="Runs">
        {queued.length > 0 && <li className="qh">Queue{b.coordinator.online && ', start times estimated from recent runs'}</li>}
        {queued.map(({ r, pos }: Any) => <RunItem filter={filter} key={r.id} r={r} pos={pos} current={sel === r} />)}
        {queued.length > 0 && <li className="qh">Last two days</li>}
        {listed.length ? listed.map((r) => <RunItem filter={filter} key={r.id} r={r} current={sel === r} />) : <li className="note" style={{ padding: '8px 10px' }}>No runs in the last two days.</li>}
      </ul>
      {sel ? <RunDetail key={sel.id} r={sel} /> : <span />}
    </div>
  </>
}
