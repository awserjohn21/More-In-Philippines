// Places a run's jobs as a workflow view: a column per step of waiting, and jobs
// that wait on the same jobs and feed the same jobs sharing one box. A job whose needs are
// unknown starts in the first column.

export type Card = { id: string; col: number; row: number; jobs: string[] }

export function layout(names: string[], needs: Record<string, string[]> = {}) {
  const deps = (n: string) => (needs[n] || []).filter((x) => names.includes(x) && x !== n)
  const depth: Record<string, number> = {}
  const visiting = new Set<string>()
  const d = (n: string): number => {
    if (n in depth) return depth[n]
    if (visiting.has(n)) return 0 // a cycle in a broken workflow file; draw it flat rather than hang
    visiting.add(n)
    const ds = deps(n)
    depth[n] = ds.length ? 1 + Math.max(...ds.map(d)) : 0
    visiting.delete(n)
    return depth[n]
  }
  names.forEach(d)
  const feeds = (n: string) => names.filter((m) => deps(m).includes(n))
  const key = (n: string) => depth[n] + '|' + [...deps(n)].sort().join(',') + '|' + feeds(n).sort().join(',')

  const cards: Card[] = []
  const cardOf: Record<string, Card> = {}
  const byKey: Record<string, Card> = {}
  const rows: number[] = []
  for (const n of names) {
    let c = byKey[key(n)]
    if (!c) {
      const col = depth[n]
      c = byKey[key(n)] = { id: '', col, row: rows[col] = (rows[col] ?? -1) + 1, jobs: [] }
      cards.push(c)
    }
    c.jobs.push(n)
    cardOf[n] = c
  }
  cards.sort((a, b) => a.col - b.col || a.row - b.row).forEach((c, i) => { c.id = 'c' + i })

  const out = new Map<string, Set<string>>()
  for (const n of names) for (const dep of deps(n)) {
    const a = cardOf[dep].id, b = cardOf[n].id
    if (a !== b) (out.get(a) || out.set(a, new Set()).get(a)!).add(b)
  }
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    [...(out.get(from) || [])].some((x) => x === to || (!seen.has(x) && (seen.add(x), reaches(x, to, seen))))
  const edges: [string, string][] = []
  for (const [a, bs] of out) for (const b of bs) {
    if (![...bs].some((m) => m !== b && reaches(m, b))) edges.push([a, b])
  }
  edges.sort((x, y) => x[0].localeCompare(y[0], 'en', { numeric: true }) || x[1].localeCompare(y[1], 'en', { numeric: true }))
  return { cards, edges, cols: Math.max(1, ...cards.map((c) => c.col + 1)) }
}