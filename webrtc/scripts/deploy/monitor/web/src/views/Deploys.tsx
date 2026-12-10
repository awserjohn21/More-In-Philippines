// The main → test → production line, the last test deploy step by step, and every version each
// server has run. A missing "Deploy to test" button means actions are off on dev-1 (the request
// folders are absent).
import { useEffect } from 'react'
import { useApp } from '../app/context'
import { FULL_SHA, useActs } from '../app/acts'
import { deployIds, deployKind, deployText, runKind, RUN_WORD, serverKind, serverWord, type Any, type Kind } from '../lib/kinds'
import { clock, dur } from '../lib/format'
import { NavIcon, St, tone } from '../ui/icons'
import { Ago } from '../ui/time'
import { By, People } from '../ui/People'
import { ActMenu } from '../ui/ActMenu'

const openDeploys = new Set<string>()
const commits = (n: number) => n + ' commit' + (n === 1 ? '' : 's')
const CI_PILL: Record<string, [Kind, string]> = { success: ['success', 'CI passed'], failure: ['failure', 'CI failed'], running: ['running', 'CI running'], none: ['neutral', 'No CI yet'] }

function Deployed({ s }: { s: Any }) {
  if (!s.deployed_at) return <span className="muted">Deployed before monitoring began</span>
  return <span className="muted">Deployed {s.deployed_at_exact ? <Ago iso={s.deployed_at} /> : clock(s.deployed_at) + ' (first seen)'}
    {s.deployed_by && <>, {/^by /.test(s.deployed_by) ? s.deployed_by : <>by <People who={s.deployed_by.split(' (')[0]} /></>}</>}</span>
}

type Phase = { label: string; cls: string; t: string; secs: number }
// Step bars share one time scale, so the slow step is the long bar.
export function PhaseBars({ items }: { items: Phase[] }) {
  const max = Math.max(1, ...items.map((s) => s.secs || 0))
  return <ol className="phases">{items.map((s, i) => <li key={i} className={s.cls}><b>{s.label}</b>
    <span className="t" aria-hidden="true"><i style={{ width: ((s.secs || 0) / max) * 100 + '%' }} /></span><span>{s.t}</span></li>)}</ol>
}
function Phases({ title, items }: { title: React.ReactNode; items: Phase[] }) {
  return <>
    <h3 className="sec">{title}</h3>
    <PhaseBars items={items} />
  </>
}

// main, the test server and production at one scale on one baseline, so how far main has got reads left to right.
// The rubber stamp on each leg of the trip main → test → production; the pill beside it says the same in plain words.
const STAMP: Partial<Record<Kind, string>> = { failure: 'Void', warning: 'Delayed', info: 'Boarding', running: 'Boarding', queued: 'Boarding' }
const Stamp = ({ k, ok }: { k: Kind; ok: string }) => {
  const w = k === 'success' ? ok : STAMP[k]
  return w ? <span className={'stamp ' + tone(k)} aria-hidden="true">{w}</span> : null
}

export function Pipe({ actions }: { actions?: boolean }) {
  const { state, canAct } = useApp()
  const acts = useActs()
  const m = state.main, t = state.servers.test, p = state.servers.production
  // state.main.ci comes from the deploy check, which reads CI only when it is about to deploy; the board knows sooner.
  const bm = ((state.ci_board && state.ci_board.mains) || []).find((x: Any) => x.sha === m.sha)
  const ci: [Kind, string] = CI_PILL[m.ci && m.ci.state] || (bm ? [runKind(bm.state), 'CI ' + (RUN_WORD[bm.state] || bm.state).toLowerCase()] : ['neutral', 'CI unknown'])
  return <div className="pipe">
    <div className="st"><span className="k">main <span className={'pill ' + tone(ci[0])}>{ci[1]}</span></span>
      <b className="sha">{m.short || '—'}</b><Stamp k={ci[0]} ok="Validated" />
      {m.subject && <p>{m.subject}</p>}
      {m.author && <span className="sub"><People who={m.author} />{m.date && <>, <Ago iso={m.date} /></>}</span>}
      {actions && canAct && FULL_SHA.test(m.sha || '') && <div className="lane-act"><button className="btn primary" type="button" onClick={() => acts.deployTest(m.sha)}><NavIcon name="key" /> Deploy to test…</button></div>}</div>
    <div className="st"><span className="k">{t.url ? <a href={t.url} target="_blank" rel="noopener">Test server</a> : 'Test server'} <span className={'pill ' + tone(serverKind(t))}>{serverWord(t)}</span></span>
      <b className="sha">{t.short || '—'}</b><Stamp k={serverKind(t)} ok="Landed" />
      <p>{t.subject}</p>
      <span className="sub">{t.version || '—'}{t.behind_main > 0 ? ' · ' + commits(t.behind_main) + ' behind main' : ''}</span>
      <Deployed s={t} />
      {actions && <div className="lane-act"><button className="btn danger" type="button" onClick={() => acts.prod(FULL_SHA.test(t.sha || '') ? t.sha : '')}><NavIcon name="key" /> Deploy to production…</button></div>}</div>
    <div className="st"><span className="k">{p.url ? <a href={p.url} target="_blank" rel="noopener">Production · {p.url.replace(/^https?:\/\/|\/$/g, '')}</a> : 'Production'} <span className={'pill ' + tone(serverKind(p))}>{serverWord(p)}</span></span>
      <b className="sha">{p.short || '—'}</b><Stamp k={serverKind(p)} ok="Landed" />
      <p>{p.same_as_test ? 'Same commit as test' : p.subject}</p>
      <span className="sub">{p.version || '—'}{!p.same_as_test && p.behind_test ? ' · ' + commits(p.behind_test) + ' behind test' : ''}</span>
      <Deployed s={p} /></div>
  </div>
}

function releaseLine(v: Any): [Kind, string] {
  const pre = v.prerelease ? ' · pre-release' : ''
  if (v.published == null) return ['warning', 'Registry not answering' + pre]
  return v.published ? ['success', 'Published' + pre] : ['neutral', 'Not published' + pre]
}

// Production versions and whether firms on the Standard setup can install them. The button only
// gives the command: publishing needs a key to the public registry, and dev-1 holds none.
function Releases() {
  const { state } = useApp()
  const acts = useActs()
  const r = state.releases
  if (!r || !r.versions) return null
  const vs: Any[] = r.versions
  return <>
    <h3 className="sec">Publish images <span className="muted">for Standard setup firms · {vs.length}</span></h3>
    <p className="note">The newest production versions made with the Standard setup (v tags only, never test-v). New firms install the one marked setup:latest.</p>
    <ul className="rows wide releases">{vs.length ? vs.map((v) => {
      const [kind, line] = releaseLine(v)
      return <li key={v.tag}>
        <St kind={kind} />
        <div><b><code>{v.tag}</code> {v.subject}{v.latest && <> <span className="pill ok">setup:latest</span></>}</b>
          <span>{line}</span></div>
        <time>{v.date && <Ago iso={v.date} />}</time>
        {v.publishable && v.published === false
          ? <span className="act"><button className="btn sm go" type="button" onClick={() => acts.publish(v)}>Publish…</button></span>
          : <span />}
      </li>
    }) : <li><span className="empty">No version made with the Standard setup yet.</span></li>}</ul>
  </>
}

export function Deploys({ hash }: { hash: string }) {
  const { state, canAct } = useApp()
  const acts = useActs()
  if (hash.startsWith('deploy-')) openDeploys.add(hash)
  useEffect(() => { if (hash.startsWith('deploy-')) document.getElementById(hash)?.scrollIntoView({ block: 'center' }) }, [hash])
  if (!state || !state.servers) return <p className="note">Reading the servers…</p>
  const pipe = state.pipeline
  const deploys: Any[] = state.deploys || []
  const ids = deployIds(deploys)
  const lastTest = deploys.find((d) => d.env === 'test' && d.steps && d.steps.length)
  const deploying = pipe && pipe.state === 'deploying'

  return <>
    <Pipe actions />

    {deploying ? <Phases title={<>Deploying <code>{(pipe.sha || '').slice(0, 8)}</code> to test{pipe.step_text ? ': ' + pipe.step_text : ''}</>}
      items={pipe.phases.map((s: Any) => ({ label: s.label, cls: s.state === 'todo' ? '' : s.state, secs: s.typical_secs, t: s.state === 'todo' ? 'usually ' + dur(s.typical_secs) : s.state === 'current' ? 'since ' + clock(s.started) : 'done' }))} />
      : lastTest && <Phases title={<>Last test deploy{lastTest.duration_secs != null ? ', ' + dur(lastTest.duration_secs) : ''}</>}
        items={lastTest.steps.map((s: Any) => ({ label: s.label, cls: s.state, secs: s.secs, t: s.secs != null ? dur(s.secs) : '' }))} />}

    <Releases />

    <h3 className="sec">History <span className="muted">{deploys.length}</span></h3>
    <ul className="rows wide">{deploys.length ? deploys.map((d, i) => {
      const id = ids[i]
      const menu = canAct && FULL_SHA.test(d.sha || '') && <span className="act"><ActMenu label={'Actions for ' + (d.short || 'this version')} items={[{ label: 'Deploy to test', onClick: () => acts.deployTest(d.sha) }]} /></span>
      return <li key={id} id={id}>
        <St kind={deployKind(d)} />
        <div><b>{d.env === 'production' ? 'Production' : 'Test'} <code>{d.short || '—'}</code> {d.subject || deployText(d)}</b>
          <span>{d.result === 'seen' ? 'version changed' : d.by || ''}<By who={d.author} />{d.duration_secs != null ? ', ' + dur(d.duration_secs) : ''}{d.error ? '. ' + d.error : ''}</span>
          {d.steps && d.steps.length > 0 && <details open={openDeploys.has(id)} onToggle={(e) => { if (e.currentTarget.open) openDeploys.add(id); else openDeploys.delete(id) }}>
            <summary>{d.steps.length} step{d.steps.length === 1 ? '' : 's'}</summary>
            <PhaseBars items={d.steps.map((s: Any) => ({ label: s.label, cls: s.state, secs: s.secs, t: clock(s.started) + ', ' + dur(s.secs) }))} />
          </details>}</div>
        <time><Ago iso={d.at} /></time>
        {menu || <span />}
      </li>
    }) : <li><span className="empty">None seen yet.</span></li>}</ul>
  </>
}