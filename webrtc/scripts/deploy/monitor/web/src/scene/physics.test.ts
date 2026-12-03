import { describe, expect, it } from 'vitest'
import { createPhysics } from './physics'

describe('physics', () => {
  it('separates overlapping figure and prop so they never clip', () => {
    const p = createPhysics([{ name: 'snowman', radius: 0.92, mass: 1.4 }])
    p.layout(-5, 5, 1, [{ name: 'snowman', x: 1, z: 0, active: true }])
    // Force figure right onto snowman
    p.fig.x = 0.8; p.fig.z = 0
    p.step(0.016, 0.8, false)
    const dist = Math.hypot(p.props[0].x - p.fig.x, p.props[0].z - p.fig.z)
    expect(dist).toBeGreaterThanOrEqual(p.fig.r + p.props[0].r - 0.01)
  })

  it('tracks full walk speed without lagging behind director', () => {
    const p = createPhysics([])
    p.layout(0, 10, 1, [])
    let targetX = 0
    const dt = 1 / 60
    for (let i = 0; i < 60; i++) {
      targetX += 1.4 * dt
      p.step(dt, targetX, true)
    }
    expect(p.fig.x).toBeGreaterThan(1.25)
    expect(Math.abs(p.fig.x - targetX)).toBeLessThan(0.15)
  })

  it('sidesteps forward in +z when walking past a prop', () => {
    const p = createPhysics([{ name: 'gift', radius: 0.68, mass: 0.75 }])
    p.layout(0, 10, 1, [{ name: 'gift', x: 2.5, z: -0.5, active: true }])
    let targetX = 0
    const dt = 1 / 60
    let maxZ = 0
    for (let i = 0; i < 180; i++) {
      targetX = Math.min(6, targetX + 1.4 * dt)
      p.step(dt, targetX, targetX < 6)
      if (p.fig.z > maxZ) maxZ = p.fig.z
    }
    expect(maxZ).toBeGreaterThan(0.5)
  })

  it('hops and lands back on ground with gravity', () => {
    const p = createPhysics([])
    p.layout(0, 6, 1, [])
    p.hopFigure(6)
    let peak = 0, landed = 0
    for (let i = 0; i < 90; i++) {
      const r = p.step(1 / 60, 0, false)
      if (p.fig.y > peak) peak = p.fig.y
      if (r.figLanded > 0) landed++
    }
    expect(peak).toBeGreaterThan(0.5)
    expect(landed).toBeGreaterThan(0)
    expect(p.fig.y).toBe(0)
  })

  it('keeps figure and props clamped inside wall bounds', () => {
    const p = createPhysics([{ name: 'gift', radius: 0.68, mass: 0.75 }])
    p.layout(0, 4, 1, [{ name: 'gift', x: 3.8, z: -0.5, active: true }])
    p.nudgeProp('gift', 1, 5)
    for (let i = 0; i < 30; i++) p.step(1 / 60, 0, false)
    expect(p.props[0].x).toBeLessThanOrEqual(4)
    expect(p.props[0].x).toBeGreaterThanOrEqual(0)
  })
})
