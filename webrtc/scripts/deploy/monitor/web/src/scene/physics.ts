// Lightweight 3D collision & spring-rigid-body physics for the figure and props:
// - Circle-circle XZ non-penetration solver (prevents figure/prop and prop/prop clipping)
// - Smart Z-lane sidestepping when walking past a prop
// - Gravity, ground bounce, squash-and-stretch landing, and roly-poly tilt impulses
export type Body = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  r: number
  mass: number
  squash: number
}

export type PropBody = Body & {
  name: string
  homeX: number
  homeZ: number
  tiltZ: number
  angVelZ: number
  active: boolean
}

export type Collision = {
  prop: string
  x: number
  y: number
  z: number
  strength: number
}

const GRAVITY = 24

export function createPhysics(propDefs: { name: string; radius: number; mass?: number }[]) {
  const fig: Body = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 1.18, mass: 1.2, squash: 0 }
  const props: PropBody[] = propDefs.map((d) => ({
    name: d.name,
    x: 0, y: 0, z: -0.5,
    vx: 0, vy: 0, vz: 0,
    homeX: 0, homeZ: -0.5,
    r: d.radius,
    mass: d.mass ?? 1,
    squash: 0,
    tiltZ: 0,
    angVelZ: 0,
    active: false,
  }))
  const baseRadii = propDefs.map((d) => d.radius)
  let minX = -5, maxX = 5, scale = 1, initialized = false

  function layout(lo: number, hi: number, s: number, spots: { name: string; x: number; z: number; active: boolean }[]) {
    minX = lo; maxX = Math.max(lo, hi); scale = s
    fig.r = 1.18 * s
    if (!initialized) {
      fig.x = lo; fig.y = 0; fig.z = 0; fig.vx = fig.vy = fig.vz = 0
      initialized = true
    } else {
      fig.x = Math.min(Math.max(fig.x, minX), maxX)
    }
    props.forEach((p, i) => {
      const sp = spots.find((o) => o.name === p.name)
      p.r = baseRadii[i] * s
      if (!sp) { p.active = false; return }
      const wasActive = p.active
      p.active = sp.active
      p.homeX = sp.x
      p.homeZ = sp.z
      if (!wasActive || Math.abs(p.x - p.homeX) > (maxX - minX) * 0.6 + 2 * s) {
        p.x = sp.x; p.z = sp.z; p.y = 0; p.vx = p.vy = p.vz = 0; p.tiltZ = p.angVelZ = 0
      } else {
        p.x = Math.min(Math.max(p.x, minX), maxX)
      }
    })
  }

  function hopFigure(strength = 6.2) {
    if (fig.y <= 0.08 * scale) {
      fig.vy = Math.max(fig.vy, strength * scale)
      fig.squash = -0.18
    }
  }

  function nudgeProp(name: string, dirX: number, strength = 1) {
    const p = props.find((o) => o.name === name && o.active)
    if (!p) return
    const sign = dirX === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(dirX)
    p.vx += sign * 2.2 * strength * scale
    p.vy = Math.max(p.vy, 3.6 * strength * scale)
    p.angVelZ -= sign * 4.5 * strength
    p.squash = -0.14 * strength
  }

  function step(dt: number, targetX: number, walking: boolean): { collisions: Collision[]; figLanded: number; pushed: boolean } {
    const collisions: Collision[] = []
    let figLanded = 0
    const s = scale

    // 1. Track director's targetX at full speed while preserving physical impulse momentum.
    const dxTarget = targetX - fig.x
    const desiredVx = Math.max(-5 * s, Math.min(5 * s, dxTarget / Math.max(dt, 0.01)))
    const accel = 1 - Math.exp(-22 * dt)
    fig.vx += (desiredVx - fig.vx) * accel
    if (!walking && Math.abs(dxTarget) < 0.01 * s && Math.abs(fig.vx) < 0.05 * s) fig.vx = 0

    let desiredZ = 0
    if (walking) {
      for (const p of props) {
        if (!p.active) continue
        const minSpan = Math.min(fig.x, targetX) - (fig.r + p.r)
        const maxSpan = Math.max(fig.x, targetX) + (fig.r + p.r)
        if (p.x >= minSpan && p.x <= maxSpan && Math.abs(fig.x - p.x) < fig.r + p.r + 0.9 * s) {
          desiredZ = Math.max(desiredZ, p.z + fig.r + p.r + 0.18 * s)
        }
      }
    }
    fig.vz += ((desiredZ - fig.z) * 10 - fig.vz) * (1 - Math.exp(-12 * dt))

    // Integrate figure position + gravity
    fig.x += fig.vx * dt
    fig.z += fig.vz * dt
    fig.vy -= GRAVITY * s * dt
    fig.y += fig.vy * dt
    if (fig.y <= 0) {
      if (fig.vy < -1.8 * s) {
        figLanded = Math.min(1, Math.abs(fig.vy) / (8 * s))
        fig.squash = 0.22 * figLanded
        fig.vy = -fig.vy * 0.2
      } else {
        fig.vy = 0
      }
      fig.y = 0
    }
    fig.squash *= Math.exp(-10 * dt)

    // 2. Integrate props: soft anchor spring, snow friction, gravity, roly-poly tilt spring
    const friction = Math.exp(-4.2 * dt)
    for (const p of props) {
      if (!p.active) continue
      // Soft restoring force so bumped props slide naturally then settle back home
      p.vx = (p.vx + (p.homeX - p.x) * 2.4 * dt) * friction
      p.vz = (p.vz + (p.homeZ - p.z) * 3.0 * dt) * friction
      p.x += p.vx * dt
      p.z += p.vz * dt
      p.vy -= GRAVITY * s * dt
      p.y += p.vy * dt
      if (p.y <= 0) {
        if (p.vy < -1.4 * s) {
          p.squash = Math.min(0.24, Math.abs(p.vy) / (10 * s))
          p.vy = -p.vy * 0.32
        } else {
          p.vy = 0
        }
        p.y = 0
      }
      p.squash *= Math.exp(-10 * dt)
      // Roly-poly tilt spring
      p.angVelZ += (-36 * p.tiltZ - 6.2 * p.angVelZ) * dt
      p.tiltZ = Math.max(-0.55, Math.min(0.55, p.tiltZ + p.angVelZ * dt))
    }

    // 3. Iterative circle-circle XZ collision resolution (3 passes = zero clipping)
    const collidedThisStep = new Set<string>(); let pushed = false
    for (let iter = 0; iter < 3; iter++) {
      // Figure vs Props
      for (const p of props) {
        if (!p.active) continue
        const dx = p.x - fig.x, dz = p.z - fig.z
        const dist = Math.hypot(dx, dz)
        const minDist = fig.r + p.r
        if (dist < minDist) {
          const nx = dist > 1e-4 ? dx / dist : (p.homeX >= fig.x ? 1 : -1)
          const nz = dist > 1e-4 ? dz / dist : 0
          const pen = minDist - dist
          const invF = 1 / fig.mass, invP = 1 / p.mass, invSum = invF + invP
          // Separate immediately
          pushed = true
          fig.x -= nx * pen * (invF / invSum)
          fig.z -= nz * pen * (invF / invSum)
          p.x += nx * pen * (invP / invSum)
          p.z += nz * pen * (invP / invSum)
          // Relative velocity along normal
          const rvn = (p.vx - fig.vx) * nx + (p.vz - fig.vz) * nz
          if (rvn < 0) {
            const j = -(1 + 0.45) * rvn / invSum
            fig.vx -= j * nx * invF
            fig.vz -= j * nz * invF
            p.vx += j * nx * invP
            p.vz += j * nz * invP
            const impact = Math.min(1, Math.abs(rvn) / (3.2 * s))
            p.angVelZ -= nx * (2.6 + impact * 5.2)
            if (impact > 0.15) p.vy = Math.max(p.vy, impact * 3.0 * s)
            if (!collidedThisStep.has(p.name) && impact > 0.18) {
              collidedThisStep.add(p.name)
              collisions.push({ prop: p.name, x: fig.x + nx * fig.r, y: 0.9 * s, z: fig.z + nz * fig.r, strength: impact })
            }
          }
        }
      }

      // Prop vs Prop
      for (let i = 0; i < props.length; i++) {
        const a = props[i]
        if (!a.active) continue
        for (let k = i + 1; k < props.length; k++) {
          const b = props[k]
          if (!b.active) continue
          const dx = b.x - a.x, dz = b.z - a.z
          const dist = Math.hypot(dx, dz)
          const minDist = a.r + b.r
          if (dist < minDist) {
            const nx = dist > 1e-4 ? dx / dist : 1
            const nz = dist > 1e-4 ? dz / dist : 0
            const pen = minDist - dist
            const invA = 1 / a.mass, invB = 1 / b.mass, invSum = invA + invB
            a.x -= nx * pen * (invA / invSum); a.z -= nz * pen * (invA / invSum)
            b.x += nx * pen * (invB / invSum); b.z += nz * pen * (invB / invSum)
            const rvn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz
            if (rvn < 0) {
              const j = -(1 + 0.5) * rvn / invSum
              a.vx -= j * nx * invA; a.vz -= j * nz * invA
              b.vx += j * nx * invB; b.vz += j * nz * invB
              a.angVelZ += nx * 2.4; b.angVelZ -= nx * 2.4
            }
          }
        }
      }

      // Wall bounds [minX, maxX]
      if (fig.x < minX) { fig.x = minX; if (fig.vx < 0) fig.vx = -fig.vx * 0.25 }
      if (fig.x > maxX) { fig.x = maxX; if (fig.vx > 0) fig.vx = -fig.vx * 0.25 }
      for (const p of props) {
        if (!p.active) continue
        if (p.x < minX) { p.x = minX; if (p.vx < 0) { p.angVelZ += 2.2; p.vx = -p.vx * 0.35 } }
        if (p.x > maxX) { p.x = maxX; if (p.vx > 0) { p.angVelZ -= 2.2; p.vx = -p.vx * 0.35 } }
      }
    }

    return { collisions, figLanded, pushed }
  }

  return { fig, props, layout, step, hopFigure, nudgeProp }
}
