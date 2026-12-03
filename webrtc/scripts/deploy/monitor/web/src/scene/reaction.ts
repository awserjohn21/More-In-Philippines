// What the figure does when the monitor changes or someone pokes him, and how often he may react.
import { PIPE, type Any } from '../lib/kinds'

export type Reaction = 'cheer' | 'shrug' | 'nod' | 'watch' | 'worry' | 'relief' | 'glance' | 'poke'
export const REACT_EVENT = 'monitor-react'
const REACTIONS: Reaction[] = ['cheer', 'shrug', 'nod', 'watch', 'worry', 'relief', 'glance', 'poke']
const BIG = new Set<Reaction>(['cheer', 'shrug', 'watch', 'worry', 'relief'])

// announce() sends a toast kind; everything else sends a reaction by name.
export function toReaction(x: string): Reaction | null {
  if (x === 'success') return 'cheer'
  if (x === 'failure' || x === 'warning') return 'shrug'
  return (REACTIONS as string[]).includes(x) ? (x as Reaction) : null
}

// Several things can change in one update; spacing keeps him from flailing, and a big moment
// (a run passing, a deploy failing) always wins over a nod or a glance.
export function gate(now: number, last: { t: number; r: Reaction } | null, r: Reaction): boolean {
  if (!last) return true
  const gap = now - last.t
  if (BIG.has(r)) return !BIG.has(last.r) || gap >= 4000
  return gap >= (BIG.has(last.r) ? 4000 : 1500)
}

const trouble = (s: Any) => [...((s && s.warnings) || []), ...((s && s.ci_board && s.ci_board.warnings) || [])].filter((w: Any) => w.level !== 'info').length
const runIds = (s: Any) => new Set(((s && s.ci_board && s.ci_board.runners) || []).map((x: Any) => x.run && x.run.id).filter(Boolean))

// The one reaction a state change deserves, most important first.
export function diffReaction(before: Any, after: Any): Reaction | null {
  if (!before || !after) return null
  const bp = before.pipeline && before.pipeline.state, ap = after.pipeline && after.pipeline.state
  if (bp === 'deploying' && ap !== 'deploying') return (PIPE[ap] || [])[0] === 'failure' ? 'shrug' : 'cheer'
  if (bp !== 'deploying' && ap === 'deploying') return 'watch'
  const tb = trouble(before), ta = trouble(after)
  if (ta > tb) return 'worry'
  if (tb > 0 && ta === 0) return 'relief'
  const old = runIds(before)
  for (const id of runIds(after)) if (!old.has(id)) return 'nod'
  return null
}
