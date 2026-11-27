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
    {s.deployed_by && <>, by <People who={s.deployed_by.split(' (')[0]} /></>}</span>
}

function Phases({ title, items }: { title: React.ReactNode; items: { label: string; cls: string; t: string }[] }) {
  return <>
    <h3 className="sec">{title}</h3>
    <ol className="phases">{items.map((s, i) => <li key={i} className={s.cls}><b>{s.label}</b><span>{s.t}</span></li>)}</ol>
  </>
}

export function Deploys({ hash }: { hash: string }) {
  const { state, canAct } = useApp()
  const acts = useActs()
  if (hash.startsWith('deploy-')) openDeploys.add(hash)
  useEffect(() => { if (hash.startsWith('deploy-')) document.getElementById(hash)?.scrollIntoView({ block: 'center' }) }, [hash])
  if (!state || !state.servers) return <p className="note">Reading the servers…</p>
  const m = state.main, t = state.servers.test, p = state.servers.production, pipe = state.pipeline
  // state.main.ci comes from the deploy check, which reads CI only when it is about to deploy; the board knows sooner.
  const bm = ((state.ci_board && state.ci_board.mains) || []).find((x: Any) => x.sha === m.sha)
  const ci: [Kind, string] = CI_PILL[m.ci && m.ci.state] || (bm ? [runKind(bm.state), 'CI ' + (RUN_WORD[bm.state] || bm.state).toLowerCase()] : ['neutral', 'CI unknown'])
  const deploys: Any[] = state.deploys || []
  const ids = deployIds(deploys)
  const lastTest = deploys.find((d) => d.env === 'test' && d.steps && d.steps.length)
  const deploying = pipe && pipe.state === 'deploying'

  return <>
    <div className="lanes">
      <div className="lane"><span className="tile-l">main</span><b><code>{m.short || '—'}</code></b>
        {m.subject && <span className="muted">{m.subject}</span>}
        {m.author && <span className="muted">by <People who={m.author} />{m.date && <>, <Ago iso={m.date} /></>}</span>}
        <span className={'pill ' + tone(ci[0])}>{ci[1]}</span>
        {canAct && FULL_SHA.test(m.sha || '') && <div className="lane-act"><button className="btn" type="button" onClick={() => acts.deployTest(m.sha)}><NavIcon name="key" /> Deploy to test…</button></div>}</div>
      <div className="arrow" aria-hidden="true">→</div>
      <div className="lane"><span className="tile-l">{t.url ? <a href={t.url} target="_blank" rel="noopener">Test server</a> : 'Test server'}</span>
        <b><St kind={serverKind(t)} />{serverWord(t)}</b>
        <span className="muted"><code>{t.version || '—'}</code> {t.subject}</span>
        <Deployed s={t} />
        {t.behind_main > 0 && <span className="muted">{commits(t.behind_main)} behind main</span>}
        <div className="lane-act"><button className="btn danger" type="button" onClick={() => acts.prod(FULL_SHA.test(t.sha || '') ? t.sha : '')}><NavIcon name="key" /> Deploy to production…</button></div></div>
      <div className="arrow" aria-hidden="true">→</div>
      <div className="lane"><span className="tile-l">{p.url ? <a href={p.url} target="_blank" rel="noopener">Production · {p.url.replace(/^https?:\/\/|\/$/g, '')}</a> : 'Production'}</span>
        <b><St kind={serverKind(p)} />{serverWord(p)}</b>
        <span className="muted"><code>{p.version || '—'}</code>{p.same_as_test ? ', same commit as test' : p.behind_test ? ', ' + commits(p.behind_test) + ' behind test' : ' ' + (p.subject || '')}</span>
        <Deployed s={p} /></div>
    </div>

    {deploying ? <Phases title={<>Deploying <code>{(pipe.sha || '').slice(0, 8)}</code> to test{pipe.step_text ? ': ' + pipe.step_text : ''}</>}
      items={pipe.phases.map((s: Any) => ({ label: s.label, cls: s.state === 'todo' ? '' : s.state, t: s.state === 'todo' ? 'usually ' + dur(s.typical_secs) : s.state === 'current' ? 'since ' + clock(s.started) : 'done' }))} />
      : lastTest && <Phases title={<>Last test deploy{lastTest.duration_secs != null ? ', ' + dur(lastTest.duration_secs) : ''}</>}
        items={lastTest.steps.map((s: Any) => ({ label: s.label, cls: s.state, t: s.secs != null ? dur(s.secs) : '' }))} />}

    <h3 className="sec">History <span className="muted">{deploys.length}</span></h3>
    <ul className="rows wide">{deploys.length ? deploys.map((d, i) => {
      const id = ids[i]
      const menu = canAct && FULL_SHA.test(d.sha || '') && <span className="act"><ActMenu label={'Actions for ' + (d.short || 'this version')} items={[{ label: 'Deploy to test', onClick: () => acts.deployTest(d.sha) }]} /></span>
      return <li key={id} id={id}>
        <St kind={deployKind(d)} />
        <div><b>{d.env === 'production' ? 'Production' : 'Test'} <code>{d.short || '—'}</code> {d.subject || deployText(d)}</b>
          <span>{d.result === 'seen' ? 'version changed' : d.by || ''}<By who={d.author} />{d.duration_secs != null ? ', ' + dur(d.duration_secs) : ''}{d.error ? '. ' + d.error : ''}</span>
          {d.steps && d.steps.length > 0 && <details open={openDeploys.has(id)} onToggle={(e) => { if (e.currentTarget.open) openDeploys.add(id); else openDeploys.delete(id) }}>
            <summary>{d.steps.length} steps</summary>
            <ol className="phases" style={{ marginTop: 6 }}>{d.steps.map((s: Any, j: number) => <li key={j} className={s.state}><b>{s.label}</b><span>{clock(s.started)}, {dur(s.secs)}</span></li>)}</ol>
          </details>}</div>
        <time><Ago iso={d.at} /></time>
        {menu || <span />}
      </li>
    }) : <li><span className="empty">None seen yet.</span></li>}</ul>
  </>
}