// Decides where the figure goes and what it does between monitor events: strolls along the snow,
// visits a prop (pats the snowman, shakes the gift), heads back to peek at the panel, or goes where
// someone clicked. Positions are in scene units; the world turns them into movement and poses.
import { DURATION, type Act } from './pose'

// gap: how far left of the prop he stands to use it, in figure heights' scale units.
export type Spot = { name: string; x: number; act: Act; gap?: number }
type Task = { kind: 'walk'; x: number } | { kind: 'act'; act: Act; face?: number }
export type Step = { x: number; gait: number; facing: number; act?: Act }

const SPEED = 1.4

export function createDirector({ rand = Math.random, idleActs, song }: { rand?: () => number; idleActs: Act[]; song?: Act }) {
  let minX = 0, maxX = 0, scale = 1, spots: Spot[] = [], placed = false
  let queue: Task[] = [], idleAt = 4, pausedUntil = -1, busyUntil = -1, face: number | undefined
  const d = {
    x: 0,
    layout(lo: number, hi: number, s: number, sp: Spot[]) {
      minX = lo; maxX = Math.max(lo, hi); scale = s; spots = sp
      d.x = placed ? Math.min(Math.max(d.x, minX), maxX) : minX
      placed = true
    },
    canWalk: () => maxX - minX > scale,
    goTo(x: number) { if (d.canWalk()) queue = [{ kind: 'walk', x: Math.min(Math.max(x, minX), maxX) }] },
    home() { queue = [{ kind: 'walk', x: minX }] },
    visit(name: string) {
      const s = spots.find((p) => p.name === name)
      if (!s || !d.canWalk()) return
      queue = [{ kind: 'walk', x: Math.min(Math.max(s.x - (s.gap ?? 1.35) * scale, minX), maxX) }, { kind: 'act', act: s.act, face: s.x }]
    },
    // Carolers sing at the door: the panel's edge is home.
    perform(act: Act) { queue = d.canWalk() ? [{ kind: 'walk', x: minX }, { kind: 'act', act, face: minX - 1 }] : [{ kind: 'act', act }] },
    pause(t: number, secs: number) { pausedUntil = Math.max(pausedUntil, t + secs) },
    step(t: number, dt: number): Step {
      if (t < pausedUntil) return { x: d.x, gait: 0, facing: 0 }
      if (t < busyUntil) return { x: d.x, gait: 0, facing: face === undefined ? 0 : Math.sign(face - d.x) }
      face = undefined
      if (!queue.length && t >= idleAt) idle()
      const task = queue[0]
      if (!task) return { x: d.x, gait: 0, facing: 0 }
      if (task.kind === 'walk') {
        const dx = task.x - d.x, step = SPEED * scale * dt
        if (Math.abs(dx) <= step) { d.x = task.x; queue.shift(); rest(t) } else d.x += Math.sign(dx) * step
        return { x: d.x, gait: Math.abs(dx) <= step ? 0 : 1, facing: Math.sign(dx) }
      }
      queue.shift()
      face = task.face
      busyUntil = t + DURATION[task.act]
      rest(t + DURATION[task.act])
      return { x: d.x, gait: 0, facing: face === undefined ? 0 : Math.sign(face - d.x), act: task.act }
    },
  }
  const rest = (t: number) => { idleAt = t + 6 + rand() * 6 }
  const inPlace = () => { if (idleActs.length) queue = [{ kind: 'act', act: idleActs[Math.floor(rand() * idleActs.length)] }] }
  function idle() {
    if (!d.canWalk()) return inPlace()
    const r = rand()
    if (song && r > 0.96) d.perform(song)
    else if (r < 0.3) d.goTo(minX + rand() * (maxX - minX))
    else if (r < 0.65 && spots.length) d.visit(spots[Math.floor(rand() * spots.length)].name)
    else if (r < 0.8) queue = [{ kind: 'walk', x: minX }, { kind: 'act', act: 'peek', face: minX - 1 }]
    else if (idleActs.length) inPlace()
    else d.goTo(minX + rand() * (maxX - minX))
  }
  return d
}