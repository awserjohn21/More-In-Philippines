import { describe, expect, it } from 'vitest'
import { diffReaction, gate, toReaction } from './reaction'

const st = (o: Record<string, unknown> = {}) => ({ pipeline: { state: 'idle' }, warnings: [], ci_board: { runners: [{ slot: 1, run: null }, { slot: 2, run: null }], warnings: [] }, ...o })

describe('toReaction', () => {
  it('maps announce kinds and passes reactions through', () => {
    expect(toReaction('success')).toBe('cheer')
    expect(toReaction('failure')).toBe('shrug')
    expect(toReaction('warning')).toBe('shrug')
    expect(toReaction('info')).toBeNull()
    expect(toReaction('nod')).toBe('nod')
    expect(toReaction('bogus')).toBeNull()
  })
})

describe('gate', () => {
  it('spaces big reactions 4 s apart and lets them cut into small ones', () => {
    expect(gate(10000, null, 'cheer')).toBe(true)
    expect(gate(10000, { t: 8000, r: 'cheer' }, 'shrug')).toBe(false)
    expect(gate(12000, { t: 8000, r: 'cheer' }, 'shrug')).toBe(true)
    expect(gate(8500, { t: 8000, r: 'nod' }, 'cheer')).toBe(true)
  })
  it('never lets a small reaction cut into a big one', () => {
    expect(gate(9000, { t: 8000, r: 'cheer' }, 'nod')).toBe(false)
    expect(gate(9000, { t: 8000, r: 'glance' }, 'nod')).toBe(false)
    expect(gate(10000, { t: 8000, r: 'glance' }, 'nod')).toBe(true)
  })
})

describe('diffReaction', () => {
  it('watches a deploy start and cheers or shrugs at its end', () => {
    expect(diffReaction(st(), st({ pipeline: { state: 'deploying' } }))).toBe('watch')
    expect(diffReaction(st({ pipeline: { state: 'deploying' } }), st({ pipeline: { state: 'idle' } }))).toBe('cheer')
    expect(diffReaction(st({ pipeline: { state: 'deploying' } }), st({ pipeline: { state: 'deploy-failed' } }))).toBe('shrug')
  })
  it('worries when trouble appears and relaxes when it clears', () => {
    const bad = st({ warnings: [{ level: 'error', text: 'x' }] })
    expect(diffReaction(st(), bad)).toBe('worry')
    expect(diffReaction(bad, st())).toBe('relief')
    expect(diffReaction(st(), st({ warnings: [{ level: 'info', text: 'x' }] }))).toBeNull()
  })
  it('nods when a runner picks up a new run', () => {
    const busy = st({ ci_board: { runners: [{ slot: 1, run: { id: 'a' } }, { slot: 2, run: null }], warnings: [] } })
    expect(diffReaction(st(), busy)).toBe('nod')
    expect(diffReaction(busy, busy)).toBeNull()
  })
  it('ignores the first state', () => {
    expect(diffReaction(null, st())).toBeNull()
  })
})
