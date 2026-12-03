// dev-1's load, memory, disks and temperatures, and the systemd services the deploy pipeline
// leans on. "Snapshot is old" means deploymon-host.timer stopped writing the host file.
import { useApp } from '../app/context'
import { type Any, type Kind } from '../lib/kinds'
import { bytes, clock, dur, wght } from '../lib/format'
import { St } from '../ui/icons'

const DISK_ALERT = 85
const TEMP_WARN = 85, TEMP_BAD = 95
const fill = (pct: number, warn: number, bad: number) => (pct >= bad ? ' bad' : pct >= warn ? ' warn' : '')
const gb = (n: number) => (n / 1e9).toFixed(0)

// Plain words for the units the pipeline depends on; others show systemd's own description.
const ABOUT: [RegExp, string][] = [
  [/^actions\.runner\./, 'Actions runner'], [/^docker\.service$/, 'Container engine'],
  [/^containerd\.service$/, 'Runs the containers for Docker'], [/^ssh\.service$/, 'SSH on port 22'],
  [/^ssh-tls\.service$/, 'SSH inside TLS on 8443'], [/^postgresql@/, 'Database'], [/^ufw\.service$/, 'Firewall'],
  [/^autodeploy\.timer$/, 'Deploys green main to test'], [/^autodeploy\.service$/, 'The last automatic deploy check'],
  [/^ci-docker-prune\.timer$/, 'Prunes CI leftovers nightly'], [/^ci-docker-prune\.service$/, 'The last CI prune'],
  [/^deploymon-ci\.path$/, 'Runs Cancel requests from this page'], [/^autodeploy-manual\.path$/, 'Runs Deploy to test requests from this page'],
  [/^deploymon-host\.timer$/, 'Writes the numbers on this tab'],
]
const about = (u: Any) => (ABOUT.find(([re]) => re.test(u.Id)) || [null, u.Description])[1]
const shortName = (id: string) => id.replace(/\.service$/, '').replace(/^actions\.runner\.[^.]+\./, 'actions.runner…')

function when(u: Any) {
  if (u.kind === 'failure') return 'failed' + (u.Result && u.Result !== 'success' ? ' (' + u.Result + ')' : '')
  if (u.Id.endsWith('.timer')) return u.next ? 'next ' + clock(u.next) : 'waiting'
  if (u.Id.endsWith('.path')) return 'watching'
  if (u.ActiveState === 'active') return u.since ? 'active since ' + clock(u.since) : 'active'
  return u.ActiveState
}

// k10temp's Tctl, or coretemp's package sensor, stands for the CPU; the rest are listed beside it.
function temps(list: Any[]) {
  const cpu = list.find((t) => /^k10temp/.test(t.chip) && /Tctl|Tdie/.test(t.label)) || list.find((t) => /^coretemp/.test(t.chip) && /Package/.test(t.label))
  const named = (re: RegExp, label: string) => { const t = list.find((x) => re.test(x.chip)); return t ? label + ' ' + t.c.toFixed(1) + ' °C' : null }
  return { cpu, others: [named(/^nvme/, 'NVMe'), named(/^amdgpu|^nouveau|^radeon/, 'GPU')].filter(Boolean).join(', ') }
}

export function servicesSummary(h: Any): { kind: Kind; big: string; sub: string } | null {
  if (!h || !h.ok) return null
  const watched = h.units.filter((u: Any) => !(u.ActiveState === 'inactive' && u.kind === 'neutral'))
  const bad = h.units.filter((u: Any) => u.kind === 'failure')
  const runners = h.units.filter((u: Any) => /^actions\.runner\./.test(u.Id)).length
  return bad.length ? { kind: 'failure', big: bad.length + ' failed', sub: bad.map((u: Any) => shortName(u.Id)).join(', ') }
    : { kind: 'success', big: watched.length + ' of ' + watched.length + ' up', sub: runners + ' Actions runners, postgres, ssh, timers' }
}

export function hostSummary(h: Any): { kind: Kind; big: string; sub: string } | null {
  if (!h) return null
  if (!h.ok) return { kind: 'neutral', big: 'No snapshot', sub: h.error }
  const root = h.disks.find((d: Any) => d.mount === '/') || h.disks[0]
  const t = temps(h.temps).cpu
  const hot = t && t.c >= TEMP_WARN, full = root && root.pct >= DISK_ALERT
  const kind: Kind = h.stale ? 'warning' : (t && t.c >= TEMP_BAD) || (root && root.pct >= 95) ? 'failure' : hot || full ? 'warning' : 'success'
  return { kind, big: h.stale ? 'Snapshot is old' : 'Load ' + h.load[0].toFixed(2),
    sub: 'Memory ' + bytes(h.mem.total - h.mem.available) + ' of ' + bytes(h.mem.total) + (root ? ', disk ' + Math.round(root.pct) + '%' : '') + (t ? ', CPU ' + t.c.toFixed(1) + ' °C' : '') }
}

export function Host() {
  const { state } = useApp()
  const h = state && state.host
  if (!h) return <p className="note">Reading the host…</p>
  if (!h.ok) return <div className="banner bad"><St kind="failure" /><div><b>No host snapshot</b><span>{h.error}</span></div></div>
  const t = temps(h.temps)
  const usedMem = h.mem.total - h.mem.available
  const units: Any[] = [...h.units].sort((a, b) => (a.kind === 'failure' ? 0 : 1) - (b.kind === 'failure' ? 0 : 1) || a.Id.localeCompare(b.Id))
  return <>
    {h.stale && <div className="banner warn"><St kind="warning" /><div><b>The host snapshot is {dur(h.age_secs)} old</b>
      <span>deploymon-host.timer writes it every 10 s; check it with <code>systemctl status deploymon-host.timer</code>.</span></div></div>}
    <div className="gauges">
      <div className="gauge"><span className="tile-l">Load (1, 5, 15 min)</span><b style={{ fontVariationSettings: "'wght' " + wght(h.load[0] / h.cpus) }}>{h.load.map((l: number) => l.toFixed(2)).join(' · ')}</b>
        <span className="bar"><span className={'fill' + fill((h.load[0] / h.cpus) * 100, 80, 100)} style={{ width: Math.min(100, (h.load[0] / h.cpus) * 100) + '%' }} /></span>
        <span className="muted">{h.cpus} cores</span></div>
      <div className="gauge"><span className="tile-l">Memory</span><b style={{ fontVariationSettings: "'wght' " + wght(h.mem.used_pct / 100) }}>{bytes(usedMem)} of {bytes(h.mem.total)}</b>
        <span className="bar"><span className={'fill' + fill(h.mem.used_pct, 85, 95)} style={{ width: h.mem.used_pct + '%' }} /></span>
        <span className="muted">{h.mem.cached != null ? bytes(h.mem.cached) + ' cache, ' : ''}{!h.swap.total ? 'no swap' : h.swap.total === h.swap.free ? 'swap unused' : bytes(h.swap.total - h.swap.free) + ' swap used'}</span></div>
      {h.disks.map((d: Any) => <div className="gauge" key={d.mount}><span className="tile-l">Disk {d.mount}</span><b style={{ fontVariationSettings: "'wght' " + wght(d.pct / 100) }}>{gb(d.used)} of {gb(d.size)} GB</b>
        <span className="bar"><span className={'fill' + fill(d.pct, DISK_ALERT, 95)} style={{ width: d.pct + '%' }} /></span>
        <span className="muted">{gb(d.avail)} GB free, alert at {DISK_ALERT}%</span></div>)}
      {t.cpu && <div className="gauge"><span className="tile-l">Temperature</span><b style={{ fontVariationSettings: "'wght' " + wght(t.cpu.c / TEMP_BAD) }}>CPU {t.cpu.c.toFixed(1)} °C</b>
        <span className="bar"><span className={'fill' + fill(t.cpu.c, TEMP_WARN, TEMP_BAD)} style={{ width: Math.min(100, t.cpu.c) + '%' }} /></span>
        <span className="muted">{t.others || t.cpu.chip}</span></div>}
    </div>
    <h3 className="sec">Services <span className="muted">up {dur(h.uptime_secs)}</span></h3>
    <ul className="rows units">{units.map((u) => <li key={u.Id} title={u.Id}><St kind={u.kind} />
      <div><b><code>{shortName(u.Id)}</code></b><span>{about(u)}</span></div><time>{when(u)}</time></li>)}</ul>
    <p className="note">From <code>/var/lib/deploymon/host/host.json</code>, written every 10 s by <code>deploymon-host.timer</code> on {h.hostname}. Unit state and numbers only, no logs.</p>
  </>
}