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

// Progress or duration drawn as type weight: hairline at nothing, black when done.
export const wght = (f: number): number => Math.round(300 + 700 * Math.min(1, Math.max(0, f || 0)))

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

const B32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
function polymod(v: number[]): number {
  const g = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let c = 1
  for (const x of v) { const top = c >>> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((top >>> i) & 1) c ^= g[i] }
  return c
}
// An extension hands over a hex public key; people know their key by its npub.
export function npub(hex: string): string {
  const data: number[] = []
  let acc = 0, bits = 0
  for (const b of hex.match(/../g) || []) { acc = (acc << 8) | parseInt(b, 16); bits += 8; while (bits >= 5) { bits -= 5; data.push((acc >>> bits) & 31) } }
  if (bits) data.push((acc << (5 - bits)) & 31)
  const hrp = [3, 3, 3, 3, 0, 14, 16, 21, 2] // "npub" expanded for the checksum
  const pm = polymod([...hrp, ...data, 0, 0, 0, 0, 0, 0]) ^ 1
  return 'npub1' + [...data, ...[0, 1, 2, 3, 4, 5].map((i) => (pm >>> (5 * (5 - i))) & 31)].map((d) => B32[d]).join('')
}

// Authors are often a bare npub, 63 characters that push every column apart.
export const shortNpub = (s: string): string => s.replace(/npub1[a-z0-9]{58}/g, (n) => n.slice(0, 10) + '…' + n.slice(-4))