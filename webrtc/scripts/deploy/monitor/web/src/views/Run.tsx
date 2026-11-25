// One CI run beside the run list: its state, its jobs drawn as the workflow orders them, and
// the picked job's step log. A running job's log is re-read every 5 s; "can't be read yet"
// means the runner's copy is not there yet.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { useActs } from '../app/acts'
import { cancellable, jobKind, retryable, runAuthor, runKind, runTitle, RUN_WORD, type Any } from '../lib/kinds'
import { dur } from '../lib/format'
import { layout } from '../lib/graph'
import { St, tone } from '../ui/icons'
import { Elapsed } from '../ui/time'
import { By, People } from '../ui/People'

type Log = { state: string; at: number; steps: Any[] | null; loading?: boolean }
const logs = new Map<string, Log>()
const openSteps = new Map<string, boolean>()
const showAll = new Set<string>()
const LOG_LIMIT = 200
// ngit-ci publishes a job's log only when the whole run ends, so a running job's log is re-read.
const LIVE_LOG_MS = 5000
const ERR = /❌|exitcode|error/i
const JOB_WORD: Record<string, string> = { success: 'done', failure: 'failed', running: 'running', pending: 'waiting', 'not-run': 'skipped' }

// Ports sit level with a card's first row, so a box of several jobs joins at its top job.
const PORT_Y = 19
function edgePath(x1: number, y1: number, x2: number, y2: number) {
  if (Math.abs(y1 - y2) < 1) return 'M' + x1 + ' ' + y1 + ' H' + x2
  const mx = x1 + (x2 - x1) / 2, r = Math.min(8, Math.abs(y2 - y1) / 2, (x2 - x1) / 2), s = y2 > y1 ? 1 : -1
  return 'M' + x1 + ' ' + y1 + ' H' + (mx - r) + ' Q' + mx + ' ' + y1 + ' ' + mx + ' ' + (y1 + s * r) +
    ' V' + (y2 - s * r) + ' Q' + mx + ' ' + y2 + ' ' + (mx + r) + ' ' + y2 + ' H' + x2
}
const TRIGGER: Record<string, string> = { pull_request: 'pull_request', push: 'push', manual: 'workflow_dispatch' }

function Graph({ run, sel, pick }: { run: Any; sel: string | null; pick: (n: string) => void }) {
  const jobs: Any[] = run.jobs || []
  const g = layout(jobs.map((j) => j.name), run.needs || {})
  const by = Object.fromEntries(jobs.map((j) => [j.name, j]))
  const box = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<{ d: string; a: [number, number]; b: [number, number] }[]>([])
  const shape = JSON.stringify([g.cards, g.edges])
  // Edges follow the cards wherever the grid puts them, so they are measured, not computed.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const o = el.getBoundingClientRect()
      const rect = (id: string) => el.querySelector<HTMLElement>('[data-card="' + id + '"]')?.getBoundingClientRect()
      setLines(g.edges.flatMap(([a, b]) => {
        const ra = rect(a), rb = rect(b)
        if (!ra || !rb) return []
        const p: [number, number] = [ra.right - o.left, ra.top - o.top + PORT_Y], q: [number, number] = [rb.left - o.left, rb.top - o.top + PORT_Y]
        return [{ d: edgePath(p[0], p[1], q[0], q[1]), a: p, b: q }]
      }))
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [shape])

  const file = (run.workflow || '').split('/').pop()
  return <div className="wf">
    {file && <div className="wf-h"><b>{file}</b><span>on: {TRIGGER[run.trigger] || run.trigger || 'unknown'}</span></div>}
    <div className="wf-grid" ref={box} style={{ gridTemplateColumns: 'repeat(' + g.cols + ', minmax(136px, 220px))' }}>
      <svg className="wf-edges" aria-hidden="true">{lines.map((l, i) => <g key={i}><path d={l.d} />
        <circle cx={l.a[0]} cy={l.a[1]} r="4" /><circle cx={l.b[0]} cy={l.b[1]} r="4" /></g>)}</svg>
      {g.cards.map((c) => {
        const first = by[c.jobs[0]]
        const matrix = c.jobs.length === 1 && first.legs_total > 1
        const running = c.jobs.some((n) => by[n].state === 'running')
        return <div key={c.id} data-card={c.id} className={'wf-card' + (matrix ? ' matrix' : '') + (running ? ' run' : '')} style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}>
          {matrix && <span className="wf-tab">Matrix: {first.name}</span>}
          {c.jobs.map((n) => {
            const j = by[n], k = jobKind(j.state), word = JOB_WORD[j.state] || j.state
            const label = matrix ? (j.legs_done >= j.legs_total ? j.legs_total + ' jobs' : j.legs_done + '/' + j.legs_total + ' jobs') : n
            return <button key={n} type="button" className="wf-job" aria-pressed={sel === n} title={n + ': ' + word} onClick={() => pick(n)}>
              <St kind={k} /><span className="n">{label}</span><span /></button>
          })}
        </div>
      })}
    </div>
  </div>
}

function Step({ k, s, current }: { k: string; s: Any; current: boolean }) {
  const [, redraw] = useState(0)
  const cls = current ? 'run' : s.state === 'failure' ? 'bad' : ''
  const open = openSteps.has(k) ? openSteps.get(k) : s.state === 'failure' || current
  const lines: string[] = s.lines || [], cut = showAll.has(k) ? 0 : Math.max(0, lines.length - LOG_LIMIT)
  return <details open={open} onToggle={(e) => openSteps.set(k, e.currentTarget.open)}>
    <summary className={cls}><St kind={current ? 'running' : s.state ? jobKind(s.state) : 'neutral'} /><span className="n">{s.name}</span>
      <span className="t">{s.secs != null ? dur(s.secs) : current ? 'running' : ''}</span></summary>
    <div className="lines">
      {cut > 0 && <button className="more" type="button" onClick={() => { showAll.add(k); redraw((n) => n + 1) }}>Show all {lines.length} lines</button>}
      {lines.length ? lines.slice(cut).map((l, j) => <div key={j}><span className="ln">{cut + j + 1}</span><span className={ERR.test(l) ? 'err' : undefined}>{l}</span></div>) : <div className="muted">No output.</div>}
    </div>
  </details>
}

function StepLog({ r, job }: { r: Any; job: Any }) {
  const key = r.id + '/' + job.name
  const [log, setLog] = useState<Log | undefined>(logs.get(key))
  const finished = !['pending', 'running'].includes(job.state), live = job.state === 'running'
  useEffect(() => {
    setLog(logs.get(key))
    if (!finished && !live) return
    let dead = false
    const load = async () => {
      const prev = logs.get(key)
      const keep = prev && prev.state === job.state ? prev.steps : null
      logs.set(key, { state: job.state, at: Date.now(), steps: keep, loading: true })
      if (!keep && !dead) setLog(logs.get(key))
      let steps: Any[] | null = null
      try {
        const res = await fetch('api/job-log?run=' + encodeURIComponent(r.id) + '&job=' + encodeURIComponent(job.name), { cache: 'no-store' })
        steps = (await res.json()).steps || null
      } catch { /* shown as unreadable */ }
      logs.set(key, { state: job.state, at: Date.now(), steps })
      if (!dead) setLog(logs.get(key))
    }
    const cached = logs.get(key)
    if (!cached || cached.state !== job.state || live) load()
    const t = live ? setInterval(load, LIVE_LOG_MS) : undefined
    return () => { dead = true; clearInterval(t) }
  }, [key, job.state])

  // A log cut to its tail ("Earlier output") leaves out most steps, so they don't add up to the job's time.
  const whole = log && log.steps && log.steps.length && log.steps[0].name !== 'Earlier output'
  const secs = whole ? log!.steps!.reduce((t: number, s: Any) => t + (s.secs || 0), 0) : null
  let body
  if (!finished && !live) body = <span className="muted">This job hasn't started yet.</span>
  else if (!log || (log.loading && !log.steps)) body = <span className="muted">Loading the log…</span>
  else if (!log.steps) body = <span className="muted">{live ? "This job is running, but the runner's output can't be read yet. Its log appears here when it finishes." : "ngit-ci didn't publish a log for this job."}</span>
  else body = log.steps.map((s: Any, i: number) => <Step key={i} k={key + '#' + i} s={s} current={live && i === log.steps!.length - 1} />)
  return <>
    <h4>Step log: {job.name} <span className="muted" style={{ fontWeight: 400 }}>{live ? (log && log.steps ? 'live from the runner' : '') : secs ? dur(secs) : ''}</span></h4>
    <div className="log">{body}</div>
  </>
}

export function RunDetail({ r }: { r: Any }) {
  const { state, canAct } = useApp()
  const acts = useActs()
  const [picked, setPicked] = useState<string | null>(null)
  const jobs: Any[] = r.jobs || []
  const sel = picked && jobs.some((j) => j.name === picked) ? picked : (jobs.find((j) => jobKind(j.state) === 'failure') || jobs.find((j) => j.state === 'running') || jobs[0] || {}).name || null
  const job = jobs.find((j) => j.name === sel)
  const k = runKind(r.state)
  const via = r.pr ? 'pull request' : r.trigger === 'manual' ? 're-run' : r.trigger === 'push' ? 'push' : r.trigger || ''
  const a = state.actions || {}
  const cancelled = a.cancelled && a.cancelled[r.id]
  const waits = cancellable(r) && (a.cancel_waiting || []).includes(r.id)
  let when: React.ReactNode = null
  if (r.state === 'running') when = r.overdue ? <>overdue, expected about {dur(r.expected_secs)}</> : r.started_at ? <>running <Elapsed since={r.started_at} />{r.expected_secs ? ', usually ' + dur(r.expected_secs) : ''}</> : null
  else if (r.state === 'queued') when = <>waiting <Elapsed since={r.queued_at} /></>
  else if (r.finished_at) when = <>took {dur(r.duration_secs)}</>

  return <div className="detail">
    <div className="dh"><b>CI on <code>{(r.short || '').slice(0, 8)}</code></b><span className={'pill ' + tone(k)}>{RUN_WORD[r.state] || r.state}</span>
      {when && <span className="muted">{when}</span>}<span className="grow" />
      {canAct && (cancellable(r) ? <button className="btn sm danger" type="button" onClick={() => acts.cancel(r)}>Cancel run</button>
        : retryable(r) && <button className="btn sm" type="button" onClick={() => acts.retry(r)}>Retry run</button>)}</div>
    <p className="note">{runTitle(r)} · {r.link ? <a href={r.link} target="_blank" rel="noopener">{r.label}</a> : r.label}{via && ' ' + via}<By who={runAuthor(r)} />{r.branch && <> · branch <code>{r.branch}</code></>}</p>
    {cancelled && <p className="note">Cancel asked by <People who={cancelled} />{waits ? (r.state === 'queued' ? '. It is still queued; it stops the run as soon as it starts' : ". It waits for the run's jobs to start, then stops them") : ''}.</p>}
    {jobs.length ? <Graph run={r} sel={sel} pick={setPicked} /> : <p className="note">No jobs reported yet.</p>}
    {job && <StepLog key={r.id + '/' + job.name} r={r} job={job} />}
  </div>
}