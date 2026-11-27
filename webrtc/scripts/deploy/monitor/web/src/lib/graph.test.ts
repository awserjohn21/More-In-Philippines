import { describe, expect, it } from 'vitest'
import { layout } from './graph'

const CHAIN = { 'integration-tests': ['build-backend'], migrations: ['integration-tests'], 'code-quality': ['migrations'], frontend: ['code-quality'] }
const at = (g: ReturnType<typeof layout>) => Object.fromEntries(g.cards.map((c) => [c.jobs.join('+'), [c.col, c.row]]))

describe('layout', () => {
  it("draws ngit-ci's chained jobs one per column, each joined to the next", () => {
    const g = layout(['build-backend', 'integration-tests', 'migrations', 'code-quality', 'frontend'], CHAIN)
    expect(g.cols).toBe(5)
    expect(at(g)).toEqual({ 'build-backend': [0, 0], 'integration-tests': [1, 0], migrations: [2, 0], 'code-quality': [3, 0], frontend: [4, 0] })
    expect(g.edges).toHaveLength(4)
  })

  it('puts jobs that wait on the same jobs and feed the same jobs in one box', () => {
    const g = layout(['changes', 'build', 'it', 'mig', 'lint', 'web', 'deploy'],
      { build: ['changes'], it: ['build'], mig: ['changes'], lint: ['changes'], web: ['changes'], deploy: ['build', 'it', 'mig', 'lint', 'web'] })
    expect(at(g)).toEqual({ changes: [0, 0], build: [1, 0], 'mig+lint+web': [1, 1], it: [2, 0], deploy: [3, 0] })
    expect(g.edges).toEqual([['c0', 'c1'], ['c0', 'c2'], ['c1', 'c3'], ['c2', 'c4'], ['c3', 'c4']])
  })

  it('leaves out an arrow that a longer path already shows', () => {
    const g = layout(['a', 'b', 'c'], { b: ['a'], c: ['a', 'b'] })
    expect(g.edges).toEqual([['c0', 'c1'], ['c1', 'c2']])
  })

  it('without needs shows the jobs as one box', () => {
    const g = layout(['a', 'b', 'c'])
    expect(g.cards).toEqual([{ id: 'c0', col: 0, row: 0, jobs: ['a', 'b', 'c'] }])
    expect(g.edges).toEqual([])
  })

  it('survives a cycle and needs on jobs the run did not report', () => {
    const g = layout(['a', 'b'], { a: ['b'], b: ['a', 'ghost'] })
    expect(g.cards.flatMap((c) => c.jobs).sort()).toEqual(['a', 'b'])
  })
})