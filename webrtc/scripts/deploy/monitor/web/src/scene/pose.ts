// How a figure holds itself during each reaction, as numbers both figures read the same way.
import type { Reaction } from './reaction'
import { ease, hump } from './kit'
import { songLength } from './songs'

// Reactions come from the monitor and clicks; the rest are things the figure does by itself or with a prop.
export type Act = Reaction | 'pat' | 'shake' | 'dance' | 'peek' | 'sing' | 'carol' | 'perform'
export type Pose = { bounce: number; lean: number; yaw: number; pitch: number; roll: number; arm: number; wave: number; mouth: number; brow: number; shoulders: number; wobble: number; reach: number; pat: number; spin: number }
export const DURATION: Record<Act, number> = { cheer: 2.6, shrug: 2.2, nod: 1.1, watch: 4.5, worry: 2.6, relief: 1.8, glance: 0.9, poke: 1.6, pat: 1.8, shake: 1.6, dance: 2.6, peek: 2.4, sing: 2.4, carol: songLength('carol') + 0.4, perform: songLength('miku') + 0.4 }
const zero = (): Pose => ({ bounce: 0, lean: 0, yaw: 0, pitch: 0, roll: 0, arm: 0, wave: 0, mouth: 0, brow: 0, shoulders: 0, wobble: 0, reach: 0, pat: 0, spin: 0 })
// Rises quickly, holds, settles: for looks that last (watching a deploy).
const hold = (k: number) => Math.min(ease(k * 6), 1 - ease((k - 0.85) * 6.6))

export function pose(r: Act | null, k: number, t: number, strength = 1): Pose {
  const p = zero()
  if (!r || k >= 1) return p
  const h = hump(k)
  switch (r) {
    case 'cheer':
      p.arm = Math.min(1, h * 1.6); p.wave = h; p.bounce = h * Math.abs(Math.sin(t * 9)) * 0.12
      p.mouth = 0.4 * h + 0.6 * h * Math.abs(Math.sin(t * 7)); p.roll = h * 0.15; p.brow = h; break
    case 'shrug':
      p.shoulders = h; p.pitch = h * 0.3; p.mouth = -0.6 * h; p.roll = -0.1 * h; p.brow = -0.6 * h; break
    case 'nod':
      p.pitch = Math.sin(k * Math.PI * 4) * 0.18 * (1 - k); break
    case 'watch':
      p.yaw = -0.6 * hold(k); p.pitch = 0.06 * hold(k); p.mouth = -0.15 * hold(k); p.lean = -0.04 * hold(k); break
    case 'worry':
      p.brow = -h; p.mouth = -0.5 * h; p.roll = 0.12 * Math.sin(t * 3) * h; p.lean = -0.05 * h; p.yaw = -0.3 * h; break
    case 'relief':
      p.shoulders = -0.4 * h; p.mouth = 0.5 * h; p.brow = 0.5 * h; p.pitch = -0.1 * h; break
    case 'glance':
      p.yaw = -0.45 * h; break
    case 'poke':
      p.pitch = -0.22 * h * strength; p.mouth = 0.3 * h + 0.7 * h * Math.abs(Math.sin(t * 14)); p.wobble = h * strength
      p.bounce = h * Math.abs(Math.sin(t * 12)) * 0.08 * strength; p.brow = h; p.arm = strength > 1 ? h * 0.8 : 0; p.wave = strength > 1 ? h : 0; break
    case 'pat':
      p.reach = 0.75 * hold(k); p.pat = Math.sin(t * 9) * 0.3 * hold(k); p.pitch = 0.2 * hold(k); p.mouth = 0.35 * h; p.brow = 0.5 * h; break
    case 'shake':
      p.reach = 0.95 * hold(k); p.pat = Math.sin(t * 18) * 0.15 * hold(k); p.mouth = 0.45 * h; p.brow = h; p.pitch = 0.15 * hold(k); break
    case 'dance':
      p.spin = ease(k) * Math.PI * 2; p.bounce = Math.abs(Math.sin(t * 8)) * 0.1 * h; p.arm = h * 0.9; p.wave = h; p.mouth = 0.5 * h; p.brow = h; break
    case 'peek':
      p.lean = -0.1 * hold(k); p.yaw = -0.55 * hold(k); p.brow = 0.3 * hold(k); p.pitch = 0.05 * hold(k); break
    case 'carol':
      // Swaying in time with the tambourine raised, the way carolers sing at a door.
      p.arm = 0.6 * hold(k); p.wave = 0.35 * hold(k); p.roll = Math.sin(t * Math.PI * 96 / 60) * 0.1 * hold(k)
      p.bounce = Math.abs(Math.sin(t * Math.PI * 96 / 60)) * 0.05 * hold(k); p.mouth = 0.25 + 0.6 * Math.abs(Math.sin(t * 7)) * hold(k); p.brow = 0.6 * hold(k); p.pitch = -0.1 * hold(k); break
    case 'perform':
      p.arm = 0.5 * hold(k); p.roll = Math.sin(t * Math.PI * 132 / 60) * 0.12 * hold(k); p.bounce = Math.abs(Math.sin(t * Math.PI * 132 / 60)) * 0.07 * hold(k)
      p.mouth = 0.25 + 0.6 * Math.abs(Math.sin(t * 8)) * hold(k); p.brow = 0.7 * hold(k); break
    case 'sing':
      p.arm = 0.55 * hold(k); p.mouth = 0.3 + 0.7 * h * Math.abs(Math.sin(t * 6)); p.roll = Math.sin(t * 2.4) * 0.12 * h; p.pitch = -0.15 * h; p.brow = h; break
  }
  return p
}