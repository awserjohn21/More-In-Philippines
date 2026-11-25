// How times, durations, speeds and people read on every tab. A wrong clock here shows
// as "deployed 5 h ago" for something that just happened, or durations that never tick.

export function clock(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso), today = new Date()
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === today.toDateString() ? t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + t
}

// Durations read as "29m 3s", "13s", "1h 4m".
export function dur(secs: number | null | undefined): string {
  if (secs == null) return '—'
  const s = Math.max(0, Math.round(secs))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'
  return Math.floor(s / 3600) + 'h ' + (Math.floor(s / 60) % 60) + 'm'
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const s = (now - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return Math.floor(s / 60) + ' min ago'
  if (s < 86400) return Math.floor(s / 3600) + ' h ago'
  return Math.floor(s / 86400) + ' d ago'
}

export const mbps = (v: number | null | undefined): string =>
  v == null ? '—' : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)
export const msText = (v: number | null | undefined): string =>
  v == null ? '—' : v >= 1000 ? (v / 1000).toFixed(1) + ' s' : Math.round(v) + ' ms'
export const fmt = (metric: string, v: number | null | undefined): string => (metric === 'mbps' ? mbps(v) + ' Mbps' : msText(v))

export const bytes = (n: number | null | undefined): string => {
  if (n == null) return '—'
  const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let i = 0, v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i]
}

// Authors are often a bare npub, 63 characters that push every column apart.
export const shortNpub = (s: string): string => s.replace(/npub1[a-z0-9]{58}/g, (n) => n.slice(0, 10) + '…' + n.slice(-4))