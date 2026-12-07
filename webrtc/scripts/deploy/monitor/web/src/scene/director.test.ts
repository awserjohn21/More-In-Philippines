import { describe, expect, it } from 'vitest'
import { createDirector } from './director'

const spots = [{ name: 'gift', x: 3, act: 'shake' as const }, { name: 'snowman', x: 5, act: 'pat' as const }]
const run = (d: ReturnType<typeof createDirector>, from: number, to: number, dt = 0.05) => {
  const acts: string[] = []
  for (let t = from; t < to; t += dt) { const o = d.step(t, dt); if (o.act) acts.push(o.act) }
  return acts
}

describe('director', () => {
  it('walks to a clicked prop, faces it, then uses it once', () => {
    const d = createDirector({ rand: () => 0.99, idleActs: ['sing'] })
    d.layout(0, 6, 0.5, spots)
    d.visit('gift')
    const first = d.step(0, 0.05)
    expect(first.facing).toBe(1)
    expect(first.gait).toBeGreaterThan(0)
    const acts = run(d, 0.05, 6)
    expect(acts).toEqual(['shake'])
    expect(Math.abs(d.x - (3 - 0.5 * 1.35))).toBeLessThan(0.06)
  })
  it('walks to a clicked spot on the snow, clamped to the strip', () => {
    const d = createDirector({ rand: () => 0.99, idleActs: [] })
    d.layout(0, 6, 1, [])
    d.goTo(42)
    run(d, 0, 10)
    expect(d.x).toBeCloseTo(6, 1)
  })
  it('stays put and only acts in place when the strip is too narrow to walk', () => {
    const d = createDirector({ rand: () => 0.1, idleActs: ['dance'] })
    d.layout(0, 0.3, 1, spots)
    const acts = run(d, 0, 40)
    expect(d.x).toBe(0)
    expect(acts.length).toBeGreaterThan(0)
    expect(new Set(acts)).toEqual(new Set(['dance']))
  })
  it('holds still while a reaction plays, then carries on', () => {
    const d = createDirector({ rand: () => 0.99, idleActs: [] })
    d.layout(0, 6, 1, [])
    d.goTo(5)
    d.pause(0, 2)
    run(d, 0, 1.9)
    expect(d.x).toBe(0)
    run(d, 1.9, 9)
    expect(d.x).toBeCloseTo(5, 1)
  })
  it('heads home', () => {
    const d = createDirector({ rand: () => 0.99, idleActs: [] })
    d.layout(1, 6, 1, [])
    d.goTo(5); run(d, 0, 6)
    d.home(); run(d, 6, 12)
    expect(d.x).toBeCloseTo(1, 1)
  })
})