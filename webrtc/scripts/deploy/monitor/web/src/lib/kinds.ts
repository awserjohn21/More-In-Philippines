// Turns the monitor's states into a colour, a shape and a word, so every status reads
// without colour too. A wrong mapping shows a failed run as green or a live server as down.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Any = any
export type Kind = 'success' | 'failure' | 'warning' | 'info' | 'running' | 'queued' | 'neutral'

const RUN_KIND: Record<string, Kind> = { success: 'success', failure: 'failure', timed_out: 'failure', startup_failure: 'failure', cancelled: 'neutral',
  running: 'running', queued: 'queued', none: 'neutral', unknown: 'neutral', neutral: 'success', skipped: 'neutral' }
export const RUN_WORD: Record<string, string> = { success: 'Success', failure: 'Failure', timed_out: 'Timed out', startup_failure: "Didn't start", cancelled: 'Cancelled',
  running: 'In progress', queued: 'Queued', none: 'No run yet', unknown: 'Not read yet', neutral: 'Neutral', skipped: 'Skipped' }
export const runKind = (s: string): Kind => RUN_KIND[s] || 'neutral'
export const jobKind = (s: string): Kind => (s === 'pending' ? 'queued' : s === 'not-run' ? 'neutral' : runKind(s))
export const DONE = ['success', 'failure', 'cancelled', 'timed_out', 'startup_failure', 'neutral', 'skipped']
export const retryable = (r: Any): boolean => !!r.finished_at && !['success', 'skipped', 'neutral'].includes(r.state)
export const cancellable = (r: Any): boolean => r.state === 'running' || r.state === 'queued'

export const PIPE: Record<string, [Kind, string]> = {
  deploying: ['running', 'Deploying to the test server'], retrying: ['warning', 'Retrying the deploy'],
  'waiting-ci': ['queued', 'Waiting for CI before deploying'], 'waiting-check': ['queued', 'CI passed: the auto deploy starts at its next check'],
  idle: ['success', 'All good: nothing to deploy'], stuck: ['warning', 'The auto deploy looks stuck'],
  'ci-failed': ['failure', 'Not deploying: CI failed on main'], 'ci-untrusted': ['warning', 'Not deploying: this CI run was not maintainer-directed'],
  'deploy-failed': ['failure', 'The last deploy failed'], unreachable: ['failure', 'The test server is not answering'],
  held: ['info', 'The test server was set by hand; the next new commit on main replaces it'],
}
export const PIPE_SHORT: Record<string, string> = { deploying: 'Deploying', retrying: 'Retrying', 'waiting-ci': 'Waiting', 'waiting-check': 'Waiting', idle: 'All good',
  stuck: 'Stuck', 'ci-failed': 'CI failed', 'ci-untrusted': 'Not deploying', 'deploy-failed': 'Failed', unreachable: 'No answer', held: 'Set by hand' }

export function serverKind(s: Any): Kind {
  if (!s) return 'neutral'
  return s.status.level === 'error' ? 'failure' : s.status.key === 'deploying' ? 'info' : s.status.level === 'warn' ? 'warning' : 'success'
}
export function serverWord(s: Any): string {
  if (s.status.level === 'error') return 'Not answering'
  if (s.status.key === 'deploying') return 'Deploying'
  return s.status.level === 'warn' ? s.status.label : 'Live'
}

export function allRuns(board: Any): Any[] {
  if (!board || !board.runners) return []
  const seen = new Set<string>(), out: Any[] = []
  for (const r of [...board.runners.filter((s: Any) => s.run).map((s: Any) => s.run), ...(board.queue || []), ...(board.recent || [])]) {
    if (!seen.has(r.id)) { seen.add(r.id); out.push(r) }
  }
  return out
}
export function runTitle(r: Any): string {
  if (r.pr) return r.pr.title || 'Pull request'
  if (r.trigger === 'push') return 'Push to ' + (r.branch || '?')
  if (r.trigger === 'manual') return 'Re-run of ' + (r.branch || '?')
  return r.trigger || 'Run'
}
export const runAuthor = (r: Any): string | null => r.author || (r.pr && r.pr.author) || null

export function deployKind(d: Any): Kind {
  return ({ deployed: 'success', seen: 'info', failed: 'failure', 'gave-up': 'failure', killed: 'warning', retrying: 'warning' } as Record<string, Kind>)[d.result] || 'neutral'
}
export function deployText(d: Any): string {
  const where = d.env === 'production' ? 'Production' : 'the test server'
  if (d.result === 'seen') return (d.env === 'production' ? 'Production' : 'Test server') + ' now runs ' + (d.label || d.short)
  if (d.result === 'deployed') return 'Deployed ' + d.short + ' to ' + where
  if (d.result === 'killed') return 'Deploy of ' + d.short + ' stopped part-way'
  return 'Deploy of ' + d.short + ' failed'
}
// The same commit can be deployed twice, so a repeat gets its position too.
export function deployIds(deploys: Any[]): string[] {
  const seen: Record<string, number> = {}
  return (deploys || []).map((d) => {
    const base = 'deploy-' + d.env + '-' + (d.short || 'unknown').slice(0, 8)
    seen[base] = (seen[base] || 0) + 1
    return seen[base] > 1 ? base + '-' + seen[base] : base
  })
}

const LEVEL: Record<string, number> = { error: 0, warn: 1, info: 2 }
export const sortWarnings = <T extends { level: string }>(ws: T[]): T[] => [...ws].sort((a, b) => (LEVEL[a.level] ?? 3) - (LEVEL[b.level] ?? 3))
export const warnKind = (l: string): Kind => (l === 'error' ? 'failure' : l === 'warn' ? 'warning' : 'info')

export const CONN_KIND: Record<string, Kind> = { ok: 'success', new: 'success', slow: 'warning', down: 'failure', unknown: 'neutral' }
export const CONN_WORD: Record<string, string> = { ok: 'Normal', new: 'Measuring', slow: 'Slower than usual', down: 'Not answering', unknown: 'Not measured yet' }
const CONN_RANK: Record<string, number> = { down: 4, slow: 3, unknown: 2, new: 1, ok: 0 }
export const worstConn = (ss: string[]): string => [...ss].sort((a, b) => (CONN_RANK[b] ?? 0) - (CONN_RANK[a] ?? 0))[0] || 'unknown'
