// The landing tab, "Now": what each CI runner is doing and how far along, what is queued, how far
// main has reached, and the latest runs and deploys. A runner's big number is jobs done; its
// weight grows with progress. If it reads "All good" while a server is down, the pipeline state is misread.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { allRuns, deployIds, deployKind, deployText, DONE, PIPE, runAuthor, runKind, runTitle, sortWarnings, worstConn, type Any, type Kind } from '../lib/kinds'
import { clock, dur, mbps, wght } from '../lib/format'
import { St, tone } from '../ui/icons'
import { Ago, Elapsed, Left, ProgressBar, useNow } from '../ui/time'
import { By, People } from '../ui/People'
import { hostSummary, servicesSummary } from './Host'
import { Pipe } from './Deploys'

export const runHref = (r: Any) => '#run-' + r.id.slice(0, 8)
export const allWarnings = (s: Any) => sortWarnings([...((s && s.warnings) || []), ...((s && s.ci_board && s.ci_board.warnings) || [])])
export function WarnText({ text }: { text: string }) {
  const m = text.match(/^(.*?)(sudo rm \S+|ngit ci trigger .+)$/)
  return m ? <>{m[1]}<code>{m[2]}</code></> : <>{text}</>
}

export function Tile({ href, label, kind, big, sub }: { href: string; label: string; kind: Kind; big: React.ReactNode; sub: React.ReactNode }) {
  return <a className="tile" href={href}><span className="tile-l">{label}</span><span className="tile-v"><St kind={kind} />{big}</span><span className="tile-s">{sub}</span></a>
}

export function connectionSummary(c: Any): { kind: Kind; big: string; sub: string } | null {
  if (!c || !c.internet) return null
  const probes = [...c.relays, ...c.git, ...(c.registry ? [c.registry] : [])]
  const down = probes.filter((e: Any) => e.status === 'down'), slow = probes.filter((e: Any) => e.status === 'slow')
  const worst = worstConn([c.internet.down.status, c.internet.up.status, ...probes.map((e: Any) => e.status)])
  const l = c.internet.down.judged
  const speed = l ? mbps(l.mbps) + ' Mbps down' : 'speed not measured yet'
  if (down.length) return { kind: 'failure', big: down.length + (down.length === 1 ? ' server' : ' servers') + ' down', sub: down.map((e: Any) => e.name).join(', ') + ' not answering, ' + speed }
  if (slow.length || worst === 'slow') return { kind: 'warning', big: 'Slower than usual', sub: (slow.map((e: Any) => e.name).join(', ') || 'Internet') + ', ' + speed }
  return { kind: 'success', big: 'All answering', sub: speed }
}

export function dockerSummary(d: Any): { kind: Kind; big: string; sub: string } | null {
  if (!d) return null
  if (!d.ok) return { kind: 'neutral', big: 'Not connected', sub: d.error }
  return { kind: d.leftover ? 'warning' : 'success', big: d.running + ' running', sub: d.leftover ? d.leftover + ' stopped CI leftovers' : d.stopped + ' stopped' }
}

// One runner: the figure is jobs done over jobs in the run, drawn at a weight that is its progress.
function Runner({ slot, r }: { slot: number; r: Any }) {
  const now = useNow()
  if (!r) return <div className="runner"><div className="fig idle" style={{ fontVariationSettings: "'wght' 300" }}>Free</div>
    <h3>Runner {slot}</h3><span className="rd m">idle</span><span className="axis" /><span className="axl"><span>takes the next queued run</span><span>wght 300</span></span></div>
  const total = r.jobs_total || 0, done = r.jobs_done != null ? r.jobs_done : (r.jobs || []).filter((j: Any) => DONE.includes(j.state)).length
  const spent = r.started_at ? (now - Date.parse(r.started_at)) / 1000 : 0
  const f = total ? done / total : r.expected_secs ? spent / r.expected_secs : 0
  const job = (r.jobs || []).find((j: Any) => j.state === 'running')
  const who = runAuthor(r)
  return <a className="runner" href={runHref(r)}>
    <div className="fig" style={{ fontVariationSettings: "'wght' " + wght(f) }} aria-label={total ? done + ' of ' + total + ' jobs done' : 'running'}>
      {total ? <><span className="set" key={r.id + done}>{done}</span><small>/{total}</small></> : <>{Math.round(f * 100)}<small>%</small></>}</div>
    <h3>{r.label} · {runTitle(r)}</h3>
    <span className="rd m">runner {slot}<br />{(r.short || '').slice(0, 8)}{who ? <> · <People who={who} /></> : null}<br />
      {r.started_at ? <Elapsed since={r.started_at} /> : '—'}{r.expected_secs ? ' of ~' + dur(r.expected_secs) : ''}<br />
      {r.overdue ? 'overdue' : r.eta_finish ? 'ETA ' + clock(r.eta_finish) : ''}</span>
    <span className="axis"><i style={{ transform: 'scaleX(' + Math.min(1, f).toFixed(3) + ')' }} /></span>
    <span className="axl"><span>{job ? job.name + (job.legs_total > 1 ? ' ' + job.legs_done + '/' + job.legs_total : '') : 'starting'}</span><span>wght {wght(f)}</span></span>
  </a>
}

// The failed job's last lines on main, so a red main is explained where it is first seen.
const PROOF_LINES = 16
const proofs = new Map<string, string[] | null>()
function Proof({ run, job }: { run: Any; job: string }) {
  const key = run.id + '/' + job
  const [lines, setLines] = useState<string[] | null | undefined>(proofs.get(key))
  useEffect(() => {
    if (proofs.has(key)) { setLines(proofs.get(key)); return }
    let dead = false
    fetch('api/job-log?run=' + encodeURIComponent(run.id) + '&job=' + encodeURIComponent(job), { cache: 'no-store' })
      .then((r) => r.json())
      .then((b) => {
        const steps: Any[] = b.steps || []
        const bad = steps.find((s) => s.state === 'failure') || steps[steps.length - 1]
        const out = bad ? (bad.lines || []).slice(-PROOF_LINES) : null
        proofs.set(key, out)
        if (!dead) setLines(out)
      })
      .catch(() => { if (!dead) setLines(null) })
    return () => { dead = true }
  }, [key])
  return <div className="proof">
    <header><span><b>{job} failed</b> on {run.label} main <code>{(run.short || '').slice(0, 8)}</code></span><a className="m" href={runHref(run)}>open the run →</a></header>
    {lines === undefined ? <pre>Loading the log…</pre> : !lines || !lines.length ? <pre>ngit-ci didn't publish a log for this job.</pre>
      : <pre>{lines.map((l, i) => <span key={i} className={ERR.test(l) ? 'hit' : undefined}>{l + '\n'}</span>)}</pre>}
  </div>
}
const ERR = /FAILED|panicked|error(\[|:)|❌|exitcode/i

type Glyph = { at: string; g: string; kind: Kind; secs: number; text: string; href: string }
// Glyphs that arrive while the page is open weigh in; the first draw does not, so a reload never replays history.
const seenGlyphs = new Set<string>()
function Glyphs({ items }: { items: Glyph[] }) {
  const first = seenGlyphs.size === 0
  useEffect(() => { items.forEach((x) => seenGlyphs.add(x.href + x.at)) })
  return <div className="glyphs">{items.map((x) => <a key={x.href + x.at} className={'g' + (first || seenGlyphs.has(x.href + x.at) ? '' : ' new')} href={x.href} title={x.text}>
    <div className={'gl' + (x.kind === 'failure' ? ' bad' : '')} style={{ fontVariationSettings: "'wght' " + wght((x.secs || 0) / 3600) }}>{x.g}</div>
    <div className="c">{x.text}</div>
    <div className="c m"><span>{x.kind === 'failure' ? 'failed' : x.kind === 'success' ? 'passed' : x.kind === 'warning' ? 'stopped' : 'seen'}</span> · <span>{dur(x.secs)}</span> · <span><Ago iso={x.at} /></span></div></a>)}</div>
}

export function Overview() {
  const { state } = useApp()
  // The held bar wipes in only when the pipeline state changes, never on the first draw.
  const prevPipe = useRef<string | null>(null)
  useEffect(() => { prevPipe.current = state && state.pipeline ? state.pipeline.state : null })
  const lastPipe = prevPipe.current
  if (!state || !state.pipeline) return <p className="note">Reading the monitor…</p>
  const p = state.pipeline, m = state.main, b = state.ci_board
  const [kind, text] = PIPE[p.state] || (['info', p.state] as [Kind, string])
  const step = p.state === 'deploying' ? p.phases.findIndex((s: Any) => s.state === 'current') : -1
  const conn = connectionSummary(state.connection)
  const dock = dockerSummary(state.docker), host = hostSummary(state.host), svc = servicesSummary(state.host)
  const queue: Any[] = (b && b.queue) || []
  const red = ((b && b.mains) || []).find((x: Any) => x.run && runKind(x.state) === 'failure' && x.run.failed_jobs && x.run.failed_jobs.length)

  const ids = deployIds(state.deploys)
  const items = [
    ...(state.deploys || []).map((d: Any, i: number) => ({ at: d.at, g: 'D', kind: deployKind(d), secs: d.duration_secs, text: deployText(d), href: '#' + ids[i] })),
    ...allRuns(b).filter((r) => r.finished_at).map((r) => ({ at: r.finished_at, g: r.label === 'Offline' ? 'B' : 'A', kind: runKind(r.state), secs: r.duration_secs, text: runTitle(r), href: runHref(r) })),
  ].filter((x) => x.at).sort((a, c) => Date.parse(c.at) - Date.parse(a.at)).slice(0, 12)

  return <>
    <div className={'banner head ' + tone(kind) + (lastPipe && lastPipe !== p.state ? ' changed' : '')} key={p.state}>
      <St kind={kind} />
      <time className="m clock">{clock(state.generated_at)}</time>
      <div>
        <b>{p.state === 'deploying' && p.sha ? <>Deploying <code>{p.sha.slice(0, 8)}</code> to the test server</> : text}</b>
        {step >= 0 && <span>Step {step + 1} of {p.phases.length}: {p.phases[step].label}</span>}
        {p.state === 'ci-failed' && m.ci.failed_jobs && m.ci.failed_jobs.length > 0 && <span>Failed job{m.ci.failed_jobs.length > 1 ? 's' : ''}: {m.ci.failed_jobs.join(', ')}, on main <code>{m.short}</code><By who={m.author} />. The next commit merged into main will be deployed.</span>}
        {p.eta ? <span>{p.eta.overdue ? 'Taking longer than usual; it should be on the test server any minute.'
          : <>On the test server at about {clock(p.eta.finish_at)} (<Left until={p.eta.finish_at} />)</>}</span>
          : p.state === 'idle' && <span>Newest main <code>{m.short || '—'}</code><By who={m.author} />, next check {p.next_check ? clock(p.next_check) : 'soon'}</span>}
        {p.state === 'deploying' && p.eta && p.run_started && <ProgressBar start={p.run_started} secs={Math.max(1, (Date.parse(p.eta.finish_at) - Date.parse(p.run_started)) / 1000)} />}
      </div>
    </div>

    {b && b.runners && <div className="runners">{b.runners.map((s: Any) => <Runner key={s.slot} slot={s.slot} r={s.run} />)}</div>}

    <h3 className="hd">Latest runs and deploys <span>weight = how long it took · A Online · B Offline · D deploy</span></h3>
    {items.length ? <Glyphs items={items} /> : <p className="note">Nothing yet.</p>}

    {red && <Proof run={red.run} job={red.run.failed_jobs[0]} />}

    <h3 className="hd">Next <span>{queue.length ? queue.length + ' queued' : 'nothing queued'}</span></h3>
    {queue.length ? <ul className="rows">{queue.map((r: Any) => <li key={r.id}><a className="cover" href={runHref(r)} aria-label={runTitle(r)} />
      <St kind="queued" /><div><b>{r.label} · {runTitle(r)}</b><span className="m">{(r.short || '').slice(0, 8)}{runAuthor(r) ? <> · <People who={runAuthor(r)} /></> : null}</span></div>
      <time>{r.eta_start ? '≈ ' + clock(r.eta_start) : ''}</time></li>)}</ul>
      : <p className="note">Both runners take the next run as soon as one is queued.</p>}

    <h3 className="hd">Where main has reached</h3>
    <Pipe />

    <h3 className="hd">The machine <span>dev-1</span></h3>
    <div className="tiles">
      {dock && <Tile href="#docker" label="Docker" kind={dock.kind} big={dock.big} sub={dock.sub} />}
      {host && <Tile href="#host" label="Host" kind={host.kind} big={host.big} sub={host.sub} />}
      {svc && <Tile href="#host" label="Services" kind={svc.kind} big={svc.big} sub={svc.sub} />}
      {conn && <Tile href="#connection" label="Connection" kind={conn.kind} big={conn.big} sub={conn.sub} />}
    </div>
  </>
}

export function AlertList({ state }: { state: Any }) {
  const ws = allWarnings(state)
  const k = (l: string): Kind => (l === 'error' ? 'failure' : l === 'warn' ? 'warning' : 'neutral')
  return <ul className="rows">{ws.length ? ws.map((w: Any, i: number) => <li key={i}><St kind={k(w.level)} shape={w.level === 'info' ? 'info' : undefined} /><div><b style={{ fontWeight: 400 }}><WarnText text={w.text} /></b></div><span /></li>)
    : <li><St kind="success" /><div><b style={{ fontWeight: 400 }}>Nothing needs attention.</b></div><span /></li>}</ul>
}