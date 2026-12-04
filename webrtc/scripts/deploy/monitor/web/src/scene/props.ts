// Things on the snow the figure walks to and uses: a snowman to pat and a gift to shake for
// Christmas, a mic stand to sing at and a speaker to dance by for Miku. Click one to send him there.
import * as THREE from 'three'
import type { Act } from './pose'
import { contactShadow, damp, mesh, noteBurst, sparkle } from './kit'
import { inked, toon } from './toon'

// use() returns the sound it makes, if any.
export type Prop = { name: string; obj: THREE.Group; frac: number; act: Act; gap: number; radius: number; mass: number; use(): 'pop' | 'pat' | void; update(t: number, dt: number): void }

function snowman(): Prop {
  const obj = new THREE.Group(), body = new THREE.Group(); obj.add(contactShadow(0.85, 0.62), body)
  const snow = toon(0xf4f7fb), coal = toon(0x1b1b1f)
  for (const [r, y] of [[0.75, 0.68], [0.55, 1.7], [0.42, 2.48]]) body.add(inked(mesh(new THREE.SphereGeometry(r, 24, 16), snow, 0, y, 0), 0.04))
  const nose = mesh(new THREE.ConeGeometry(0.07, 0.4, 16), toon(0xf08a24), 0, 2.46, 0.55); nose.rotation.x = Math.PI / 2; body.add(nose)
  for (const k of [-1, 1]) body.add(mesh(new THREE.SphereGeometry(0.055, 12, 10), coal, 0.15 * k, 2.6, 0.37))
  for (const y of [1.85, 1.65, 1.45]) body.add(mesh(new THREE.SphereGeometry(0.06, 12, 10), coal, 0, y, 0.54))
  body.add(inked(mesh(new THREE.TorusGeometry(0.4, 0.1, 14, 32), toon(0xd7262d), 0, 2.15, 0).rotateX(Math.PI / 2), 0.03))
  body.add(inked(mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.4, 24), coal, 0, 2.98, 0), 0.03))
  body.add(mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 28), coal, 0, 2.79, 0))
  let wob = 0
  return { name: 'snowman', obj, frac: 0.92, act: 'pat', gap: 2.35, radius: 0.92, mass: 1.4, use() { wob = 1; return 'pat' }, update(t, dt) { wob *= 1 - damp(0.9, dt); body.rotation.z = Math.sin(t * 9) * 0.12 * wob; body.scale.y = 1 + Math.sin(t * 9) * 0.03 * wob } }
}

function gift(): Prop {
  const obj = new THREE.Group(), box = new THREE.Group(), lid = new THREE.Group(); obj.add(contactShadow(0.65, 0.5), box)
  const red = toon(0xd7262d), gold = toon(0xe0b23a)
  box.add(inked(mesh(new THREE.BoxGeometry(0.8, 0.7, 0.8), red, 0, 0.35, 0), 0.03))
  box.add(mesh(new THREE.BoxGeometry(0.14, 0.72, 0.82), gold, 0, 0.35, 0), mesh(new THREE.BoxGeometry(0.82, 0.72, 0.14), gold, 0, 0.35, 0))
  lid.position.y = 0.72
  lid.add(inked(mesh(new THREE.BoxGeometry(0.88, 0.16, 0.88), red, 0, 0.08, 0), 0.03))
  for (const k of [-1, 1]) lid.add(inked(mesh(new THREE.TorusGeometry(0.15, 0.05, 10, 24), gold, 0.14 * k, 0.3, 0).rotateZ(0.5 * k), 0.02))
  box.add(lid)
  const fx = sparkle(0xf5c542), notes = noteBurst(['#d9a92e', '#d7262d', '#ffffff']); obj.add(fx.group, notes.group)
  let jig = 0, open = 0, uses = 0
  return {
    name: 'gift', obj, frac: 0.42, act: 'shake', gap: 2.0, radius: 0.68, mass: 0.75,
    use() { jig = 1; if (++uses % 2 === 0) { open = 1; fx.fire(new THREE.Vector3(0, 1, 0), 30, 2.4); notes.fire(new THREE.Vector3(0, 1, 0), 4); return 'pop' } },
    update(t, dt) {
      fx.update(dt); notes.update(dt)
      jig *= 1 - damp(1.4, dt); open = Math.max(0, open - dt * 0.4)
      box.rotation.z = Math.sin(t * 22) * 0.08 * jig; box.position.y = Math.abs(Math.sin(t * 22)) * 0.05 * jig
      lid.position.y = 0.72 + Math.sin(Math.min(1, open) * Math.PI) * 0.7; lid.rotation.z = open * 0.8
    },
  }
}

function micStand(): Prop {
  const obj = new THREE.Group(), stand = new THREE.Group(); obj.add(contactShadow(0.55, 0.42), stand)
  const dark = toon(0x23272b), teal = toon(0x39c5bb)
  stand.add(inked(mesh(new THREE.CylinderGeometry(0.4, 0.45, 0.08, 28), dark, 0, 0.04, 0), 0.03))
  stand.add(inked(mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 12), dark, 0, 1.2, 0), 0.02))
  const mic = inked(mesh(new THREE.CapsuleGeometry(0.11, 0.25, 8, 16), dark, -0.12, 2.45, 0.05), 0.02); mic.rotation.z = 0.7; stand.add(mic)
  stand.add(mesh(new THREE.TorusGeometry(0.11, 0.025, 8, 20), teal, -0.18, 2.5, 0.05).rotateY(Math.PI / 2))
  let sway = 0
  return { name: 'mic', obj, frac: 0.42, act: 'perform', gap: 1.85, radius: 0.55, mass: 0.7, use() { sway = 1 }, update(t, dt) { sway *= 1 - damp(0.8, dt); stand.rotation.z = Math.sin(t * 5) * 0.08 * sway } }
}

function speaker(): Prop {
  const obj = new THREE.Group(), cones: THREE.Mesh[] = []; obj.add(contactShadow(0.72, 0.52))
  obj.add(inked(mesh(new THREE.BoxGeometry(1.0, 1.5, 0.8), toon(0x23272b), 0, 0.75, 0), 0.03))
  for (const [y, r] of [[1.22, 0.12], [0.6, 0.34]]) {
    const c = new THREE.Group(); c.position.set(0, y, 0.41); cones.push(c as unknown as THREE.Mesh); obj.add(c)
    c.add(mesh(new THREE.CircleGeometry(r, 32), toon(0x15181b)))
    c.add(mesh(new THREE.TorusGeometry(r, 0.04, 10, 32), toon(0x39c5bb), 0, 0, 0.01))
    c.add(mesh(new THREE.SphereGeometry(r * 0.3, 16, 12), toon(0x2e3236), 0, 0, 0))
  }
  let beat = 0
  return { name: 'speaker', obj, frac: 0.92, act: 'dance', gap: 2.15, radius: 0.75, mass: 1.6, use() { beat = 1 }, update(t, dt) { beat = Math.max(0, beat - dt * 0.35); cones.forEach((c, i) => c.scale.setScalar(1 + Math.abs(Math.sin(t * 8 + i)) * 0.18 * beat)) } }
}

export const buildProps = (theme: string): Prop[] => (theme === 'miku' ? [micStand(), speaker()] : [gift(), snowman()])