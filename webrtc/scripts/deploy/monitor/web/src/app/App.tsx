// The shell: sidebar tabs with a live status badge each, the theme switch, the alerts bell and
// the routed tab. "Reconnecting…" in the top bar means the live stream from the monitor dropped.
// A card above the theme switch names the worst CI problem (main failed, a run overdue, the
// internet too slow for CI) and links to it; when CI is fine it is not shown.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Ctx, type DialogSpec } from './context'
import { useMonitor } from './useMonitor'
import { DONE, PIPE, PIPE_SHORT, RUN_WORD, runKind, serverKind, type Any, type Kind } from '../lib/kinds'
import { clock, dur, mbps } from '../lib/format'
import { NavIcon, St, tone } from '../ui/icons'
import { Dialog } from '../ui/Dialog'
import { SignIn } from '../ui/SignIn'
import { allWarnings, AlertList, dockerSummary, Overview, runHref } from '../views/Overview'
import { Docker } from '../views/Docker'
import { Host, servicesSummary } from '../views/Host'
import { Deploys } from '../views/Deploys'
import { Ci } from '../views/Ci'
import { Connection } from '../views/Connection'
import { About } from '../views/About'

const THEMES = ['auto', 'light', 'dark', 'miku'] as const
type Theme = (typeof THEMES)[number]
const THEME_KEY = 'deploy-monitor-theme'
function readTheme(): Theme {
  try { const t = localStorage.getItem(THEME_KEY) as Theme; return THEMES.includes(t) ? t : 'auto' } catch { return 'auto' }
}

function useHash() {
  const [h, setH] = useState(() => location.hash.slice(1))
  useEffect(() => { const on = () => setH(location.hash.slice(1)); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on) }, [])
  return h
}
// "#servers" and "#deploy" are the old page's names; links to them still land on Deploys.
export function route(h: string): { tab: string; filter?: string; run?: string } {
  if (h === 'deploys' || h === 'servers' || h === 'deploy' || h.startsWith('deploy-')) return { tab: 'deploys' }
  if (h === 'ci' || h === 'ci-online' || h === 'ci-offline') return { tab: 'ci', filter: h === 'ci-online' ? 'Online' : h === 'ci-offline' ? 'Offline' : 'all' }
  if (h.startsWith('run-')) {
    // The filter rides along (#run-<id>-online) so picking a run keeps the list it was picked from.
    const [run, f] = h.slice(4).split('-')
    return { tab: 'ci', filter: f === 'online' ? 'Online' : f === 'offline' ? 'Offline' : 'all', run }
  }
  if (h === 'connection' || h === 'docker' || h === 'host') return { tab: h }
  return { tab: 'overview' }
}

function netTrouble(c: Any): { down: number; slow: number } | null {
  if (!c || !c.internet) return null
  const all = [c.internet.down, c.internet.up, ...c.relays, ...c.git]
  return { down: all.filter((e: Any) => e.status === 'down').length, slow: all.filter((e: Any) => e.status === 'slow').length }
}

type Cue = { kind: Kind; title: string; detail: string; href: string }
export function cue(state: Any): Cue | null {
  const b = state && state.ci_board
  if (!b || !b.runners) return null
  const n = netTrouble(state.connection)
  const red = b.mains.find((m: Any) => m.run && runKind(m.state) === 'failure')
  if (red) {
    // ngit-ci reports a run it killed at the job time limit as a job named __ngit_ci_timeout__.
    const why = red.state === 'timed_out' || red.run.failed_jobs.includes('__ngit_ci_timeout__') ? 'it ran out of time'
      : red.run.failed_jobs.join(', ') || (RUN_WORD[red.state] || red.state).toLowerCase()
    return { kind: 'failure', title: red.label + "'s main failed CI", detail: red.short + ': ' + why + '. Nothing deploys until the next merge passes.', href: runHref(red.run) }
  }
  const late = b.runners.map((s: Any) => s.run).find((r: Any) => r && r.overdue)
  if (late) {
    return { kind: 'warning', title: 'A CI run is overdue', href: runHref(late),
      detail: late.label + ' ' + late.short + ' usually takes ' + dur(late.expected_secs) + '.' + (n && (n.down || n.slow) ? ' The internet is slow right now, which may be why.' : '') }
  }
  // CI downloads every commit it tests, so a bad connection only matters while there is work.
  const busy = b.runners.some((s: Any) => s.run) || (b.queue && b.queue.length)
  if (busy && n && n.down) return { kind: 'failure', title: 'The internet is down', detail: "CI can't download code until it's back.", href: '#connection' }
  if (busy && n && n.slow) return { kind: 'warning', title: 'The internet is slow', detail: 'CI downloads code, so runs will take longer than usual.', href: '#connection' }
  return null
}

type Badge = [Kind, string] | null
function badges(state: Any): Record<string, Badge> {
  const out: Record<string, Badge> = {}
  const p = state && state.pipeline
  out.overview = p ? [(PIPE[p.state] || ['info'])[0], PIPE_SHORT[p.state] || p.state] : null
  if (state && state.servers) {
    const k = [state.servers.test, state.servers.production].map(serverKind)
    out.deploys = k.includes('failure') ? ['failure', 'not answering'] : k.includes('info') ? ['info', 'deploying'] : ['success', 'live']
  }
  const b = state && state.ci_board
  if (b && b.runners) {
    const red = b.mains.some((m: Any) => runKind(m.state) === 'failure'), busy = b.runners.filter((s: Any) => s.run).length
    out.ci = red ? ['failure', 'main red'] : busy ? ['running', busy + ' running'] : ['success', 'green']
  }
  const d = dockerSummary(state && state.docker)
  if (d) out.docker = d.kind === 'neutral' ? ['neutral', 'not connected'] : state.docker.leftover ? ['warning', state.docker.leftover + ' stale'] : ['success', state.docker.running + ' running']
  const sv = servicesSummary(state && state.host)
  if (state && state.host) out.host = !state.host.ok ? ['neutral', 'no snapshot'] : sv && sv.kind === 'failure' ? ['failure', sv.big] : state.host.stale ? ['warning', 'stale'] : ['success', sv ? sv.big.replace(' up', '') : 'ok']
  const n = netTrouble(state && state.connection)
  if (n) {
    const l = state.connection.internet.down.judged
    out.connection = n.down ? ['failure', n.down + ' down'] : n.slow ? ['warning', 'slow'] : l ? ['success', mbps(l.mbps) + ' Mbps'] : ['neutral', 'measuring']
  }
  return out
}

const TABS: [string, string][] = [['overview', 'Now'], ['ci', 'CI'], ['deploys', 'Deploys'], ['docker', 'Docker'], ['host', 'Host & services'], ['connection', 'Connection']]

export function App() {
  const hash = useHash()
  const r = route(hash)
  const [toast, setToast] = useState<{ kind: Kind; text: string } | null>(null)
  const [dlg, setDlg] = useState<DialogSpec | null>(null)
  const [about, setAbout] = useState(false)
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [bell, setBell] = useState(false)
  const bellRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!bell) return
    const off = (e: MouseEvent) => { if (!bellRef.current?.contains(e.target as Node)) setBell(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setBell(false) }
    addEventListener('mousedown', off); addEventListener('keydown', esc)
    return () => { removeEventListener('mousedown', off); removeEventListener('keydown', esc) }
  }, [bell])

  const announce = useCallback((kind: Kind, text: string) => {
    setToast({ kind, text })
    if ('Notification' in window && Notification.permission === 'granted') new Notification('Deploy Monitor', { body: text })
  }, [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 20000); return () => clearTimeout(t) }, [toast])

  const onChange = useCallback((before: Any, after: Any) => {
    const old = Object.fromEntries(((before.ci_board && before.ci_board.mains) || []).map((m: Any) => [m.repo, m]))
    for (const m of (after.ci_board && after.ci_board.mains) || []) {
      const o = old[m.repo]
      if (o && o.sha === m.sha && !DONE.includes(o.state) && DONE.includes(m.state)) {
        announce(m.state === 'success' ? 'success' : 'failure', m.label + ' main ' + m.short + ': CI ' + (RUN_WORD[m.state] || m.state).toLowerCase() + '.')
      }
    }
    const t0 = before.servers && before.servers.test, t1 = after.servers && after.servers.test
    if (t0 && t1 && t0.version !== t1.version && t1.version) announce('success', 'The test server now runs ' + t1.version + '.')
  }, [announce])
  const { state, live, patch } = useMonitor(onChange)

  useEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* storage blocked */ }
  }, [theme])

  useEffect(() => {
    const b = state && state.ci_board, p = state && state.pipeline
    const running = b && b.runners ? b.runners.filter((s: Any) => s.run).length : 0, queued = b && b.queue ? b.queue.length : 0
    const bits = [running && running + ' running', queued && queued + ' queued', p && p.state === 'deploying' && 'deploying'].filter(Boolean)
    document.title = (bits.length ? '(' + bits.join(', ') + ') ' : '') + 'Deploy Monitor'
  }, [state])

  useEffect(() => { scrollTo(0, 0) }, [r.tab, r.run])

  const bs = badges(state)
  const cu = cue(state)
  const alerts = state ? allWarnings(state).filter((w: Any) => w.level !== 'info').length : 0
  const updated = live ? 'Live · updated ' + clock(state && state.generated_at) : state && state.generated_at ? 'Reconnecting… (shown: ' + clock(state.generated_at) + ')' : 'Reconnecting…'
  const title = TABS.find(([k]) => k === r.tab)?.[1] || ''
  let view: ReactNode
  if (r.tab === 'ci') view = <Ci filter={r.filter || 'all'} runKey={r.run} />
  else if (r.tab === 'deploys') view = <Deploys hash={hash} />
  else if (r.tab === 'connection') view = <Connection />
  else if (r.tab === 'docker') view = <Docker />
  else if (r.tab === 'host') view = <Host />
  else view = <Overview />

  return <Ctx.Provider value={{ state, canAct: !!(state && state.actions && state.actions.enabled), announce, open: setDlg, patch }}>
    <div className="app">
      <aside className="side">
        <div className="brand"><span className="logo"><NavIcon name="logo" /></span><div><b>MoreInLaw</b><span>Deploy monitor · dev-1</span></div></div>
        <div className="live" title={updated}><i key={state && state.generated_at} className={live ? 'beat' : 'off'} />{updated}</div>
        <nav className="navs" aria-label="Monitor sections">{TABS.map(([k, label]) => {
          const b = bs[k]
          return <a key={k} className="nav" href={'#' + k} aria-current={r.tab === k ? 'page' : undefined} title={label + (b ? ': ' + b[1] : '')}>
            <NavIcon name={k} /><span>{label}</span>{b ? <span className="badge"><St kind={b[0]} />{b[1]}</span> : <span />}</a>
        })}</nav>
        <div className="grow" />
        <div className="cue-slot" role="status">{cu && r.tab !== 'overview' && <a className={'banner cue ' + tone(cu.kind)} href={cu.href}>
          <St kind={cu.kind} /><div><b>{cu.title}</b><span>{cu.detail}</span></div></a>}</div>
        <div className="seg" role="group" aria-label="Theme">{THEMES.map((t) =>
          <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>
      </aside>
      <main className="main">
        <div className="bar-top">
          <span className="crumb"><span>dev-1 /</span> <b>{title}</b></span>
          <span className="synced"><i className={live ? '' : 'off'} />{live ? 'Synced' : 'Reconnecting…'}</span>
          <span className="grow" />
          <SignIn />
          <button className="icon-btn" type="button" aria-label="About this page" title="About this page" onClick={() => setAbout(true)}><NavIcon name="info" /></button>
          <div ref={bellRef} style={{ position: 'relative' }}>
            <button className={'bell' + (bell ? ' on' : '')} type="button" aria-expanded={bell} onClick={() => setBell((o) => !o)}>
              <NavIcon name="bell" />{alerts ? alerts + ' alert' + (alerts === 1 ? '' : 's') : 'No alerts'}</button>
            {bell && <div className="pop" role="dialog" aria-label="Alerts"><AlertList state={state} /></div>}
          </div>
        </div>
        <div className="view">{view}</div>
        <div className="seg theme-foot" role="group" aria-label="Theme">{THEMES.map((t) =>
          <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>
      </main>
    </div>
    <Dialog spec={dlg} onClose={() => setDlg(null)} announce={announce} />
    <About state={state} open={about} onClose={() => setAbout(false)} />
    {toast && <button className="toast" type="button" role="status" onClick={() => setToast(null)}><St kind={toast.kind} /><span>{toast.text}</span></button>}
  </Ctx.Provider>
}