// Every container on dev-1 with its state, CPU and memory, and the stopped CI containers the
// nightly prune missed. "Not connected" means the docker-proxy service is missing or down; this
// tab can only look, never start or remove anything.
import { useApp } from '../app/context'
import { type Any, type Kind } from '../lib/kinds'
import { bytes } from '../lib/format'
import { St, tone } from '../ui/icons'
import { Ago } from '../ui/time'

const SHOWN_DEBRIS = 20
const HEALTH: Record<string, Kind> = { healthy: 'success', up: 'success', starting: 'running', unhealthy: 'failure', exited: 'neutral', created: 'neutral', dead: 'failure' }

function Mem({ c, hostMem }: { c: Any; hostMem: number | null }) {
  if (c.mem_bytes == null) return <span className="muted">—</span>
  // A container without a memory limit reports the whole machine as its limit.
  const limited = c.mem_limit && (!hostMem || c.mem_limit < hostMem * 0.95)
  const pct = (c.mem_bytes / (limited ? c.mem_limit : hostMem || c.mem_limit)) * 100
  return <><span className="bar"><span className={'fill' + (limited && pct >= 90 ? ' bad' : limited && pct >= 75 ? ' warn' : '')} style={{ width: Math.max(1, pct) + '%' }} /></span>
    <span className="muted">{bytes(c.mem_bytes)}{limited ? ' of ' + bytes(c.mem_limit) : ''}</span></>
}

// buildx leaves one idle builder per CI setup; one row for them reads better than six.
function builders(cs: Any[]): Any[] {
  const b = cs.filter((c) => c.state === 'running' && c.name.startsWith('buildx_buildkit_'))
  if (b.length < 2) return cs
  const sum = (k: string) => b.reduce((t, c) => (c[k] == null ? t : (t ?? 0) + c[k]), null as number | null)
  const row = { ...b[0], name: 'buildx_buildkit_builder ×' + b.length, image: 'moby/buildkit', project: 'idle CI builders',
    cpu_pct: sum('cpu_pct'), mem_bytes: sum('mem_bytes'), health: b.every((c) => c.health === 'up') ? 'up' : b[0].health }
  const rest = cs.filter((c) => !b.includes(c))
  return [row, ...rest]
}

export function Docker() {
  const { state } = useApp()
  const d = state && state.docker
  if (!d) return <p className="note">Reading containers…</p>
  if (!d.ok) return <div className="banner bad"><St kind="failure" /><div><b>Can't read Docker</b><span>{d.error}</span></div></div>
  // Without the host snapshot, the largest limit any container reports is the machine's memory.
  const hostMem = (state.host && state.host.ok && state.host.mem && state.host.mem.total) || Math.max(0, ...d.containers.map((c: Any) => c.mem_limit || 0)) || null
  const debris: Any[] = d.containers.filter((c: Any) => c.leftover)
  const shown = builders(d.containers.filter((c: Any) => !c.leftover))
  return <>
    {debris.length > 0 && <div className="banner warn"><St kind="warning" /><div>
      <b>{debris.length} stopped CI container{debris.length === 1 ? ' is' : 's are'} still on disk</b>
      <span>They outlived the nightly <code>ci-docker-prune</code>. Cleaning up is a separate job; this tab only shows them.</span></div></div>}
    <div className="tbl-wrap"><table className="tbl">
      <thead><tr><th>Container</th><th>State</th><th className="num">CPU</th><th>Memory</th></tr></thead>
      <tbody>{shown.map((c) => <tr key={c.name}>
        <td><b>{c.name}</b><span className="muted block"><code>{c.image}</code>{c.project ? ' · ' + c.project : ''}</span></td>
        <td><span className={'pill ' + tone(HEALTH[c.health] || 'neutral')}>{c.health}</span>
          {c.state !== 'running' && <span className="muted block">{c.status}</span>}</td>
        <td className="num">{c.cpu_pct != null ? c.cpu_pct.toFixed(2) + '%' : '—'}</td>
        <td style={{ minWidth: 140 }}><Mem c={c} hostMem={hostMem} /></td>
      </tr>)}</tbody>
    </table></div>
    {debris.length > 0 && <details className="debris"><summary>Show the {debris.length} stopped CI containers</summary>
      <ul className="mono">{debris.slice(0, SHOWN_DEBRIS).map((c) => <li key={c.name}>{c.name} · {c.status}</li>)}
        {debris.length > SHOWN_DEBRIS && <li className="muted">…and {debris.length - SHOWN_DEBRIS} more</li>}</ul></details>}
    <p className="note">{d.running} running, {d.stopped} stopped. Read <Ago iso={d.at} /> through a docker-socket-proxy that only allows GET on containers. CPU is as <code>docker stats</code> shows it: 100% is one core. Logs are not shown here.</p>
  </>
}