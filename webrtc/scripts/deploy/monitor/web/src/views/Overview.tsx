// The landing tab: is the pipeline healthy, what is each server running, and what changed
// last. If it reads "All good" while a server is down, the pipeline state is being misread.
import { useApp } from '../app/context'
import { allRuns, deployIds, deployKind, deployText, PIPE, runAuthor, runKind, runTitle, RUN_WORD, serverKind, serverWord, sortWarnings, worstConn, type Any, type Kind } from '../lib/kinds'
import { clock, mbps } from '../lib/format'
import { St, tone } from '../ui/icons'
import { Ago, Left, ProgressBar } from '../ui/time'
import { By, People } from '../ui/People'
import { hostSummary, servicesSummary } from './Host'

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

export function Overview() {
  const { state } = useApp()
  if (!state || !state.pipeline) return <p className="note">Reading the monitor…</p>
  const p = state.pipeline, m = state.main
  const [kind, text] = PIPE[p.state] || (['info', p.state] as [Kind, string])
  const step = p.state === 'deploying' ? p.phases.findIndex((s: Any) => s.state === 'current') : -1
  const conn = connectionSummary(state.connection)
  const dock = dockerSummary(state.docker), host = hostSummary(state.host), svc = servicesSummary(state.host)

  const ids = deployIds(state.deploys)
  const items = [
    ...(state.deploys || []).map((d: Any, i: number) => ({ at: d.at, kind: deployKind(d), text: deployText(d), author: d.author, href: '#' + ids[i] })),
    ...allRuns(state.ci_board).filter((r) => r.finished_at).map((r) => ({ at: r.finished_at, kind: runKind(r.state), text: r.label + ' CI: ' + runTitle(r), author: runAuthor(r), href: runHref(r) })),
  ].filter((x) => x.at).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6)

  return <>
    <div className={'banner ' + tone(kind)}>
      <St kind={kind} />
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

    <div className="tiles">
      {([['test', 'Test server'], ['production', 'Production']] as const).map(([env, name]) => {
        const s = state.servers[env]
        return <Tile key={env} href="#deploys" label={name} kind={serverKind(s)} big={serverWord(s)}
          sub={<><code>{s.version || '—'}</code>{env === 'production' && s.same_as_test ? ', same as test' : <By who={s.author} />}</>} />
      })}
      {((state.ci_board && state.ci_board.mains) || []).map((mm: Any) => {
        const r = mm.run
        return <Tile key={mm.repo} href={r ? runHref(r) : '#ci-' + mm.label.toLowerCase()} label={mm.label + ' CI'} kind={runKind(mm.state)} big={RUN_WORD[mm.state] || mm.state}
          sub={<>main {mm.short && <code>{mm.short.slice(0, 8)}</code>}{r && (r.finished_at ? <>, <Ago iso={r.finished_at} /></> : ', running')}</>} />
      })}
      {dock && <Tile href="#docker" label="Docker" kind={dock.kind} big={dock.big} sub={dock.sub} />}
      {host && <Tile href="#host" label="Host" kind={host.kind} big={host.big} sub={host.sub} />}
      {svc && <Tile href="#host" label="Services" kind={svc.kind} big={svc.big} sub={svc.sub} />}
      {conn && <Tile href="#connection" label="Connection" kind={conn.kind} big={conn.big} sub={conn.sub} />}
    </div>

    <h3 className="sec">Latest activity</h3>
    <ul className="rows">{items.length ? items.map((x, i) => <li key={i}><a className="cover" href={x.href} aria-label={x.text} /><St kind={x.kind} />
      <div><b>{x.text}</b><span>{x.author ? <>by <People who={x.author} /></> : ' '}</span></div>
      <time><Ago iso={x.at} /></time></li>) : <li><span /><span className="empty">Nothing yet.</span></li>}</ul>
  </>
}

export function AlertList({ state }: { state: Any }) {
  const ws = allWarnings(state)
  const k = (l: string): Kind => (l === 'error' ? 'failure' : l === 'warn' ? 'warning' : 'neutral')
  return <ul className="rows">{ws.length ? ws.map((w: Any, i: number) => <li key={i}><St kind={k(w.level)} shape={w.level === 'info' ? 'info' : undefined} /><div><b style={{ fontWeight: 400 }}><WarnText text={w.text} /></b></div><span /></li>)
    : <li><St kind="success" /><div><b style={{ fontWeight: 400 }}>Nothing needs attention.</b></div><span /></li>}</ul>
}