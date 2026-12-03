// Hatsune Miku as a small chibi fan figure (non-commercial, under Crypton's character licence): big
// teal eyes, short bangs, twin-tails down to her boots, grey top with teal tie, black skirt and
// sleeves, and a headset. Stands beside the panel, follows the mouse, waves a leek when cheering.
import * as THREE from 'three'
import type { Figure } from './world'
import { DURATION, pose, type Act } from './pose'
import { contactShadow, damp, mesh, noteBurst, shape, slab, tube } from './kit'
import { inked, toon } from './toon'

const TEAL = 0x39c5bb, HX = 1.04, HY = 0.96, HZ = 1
const faceZ = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - (x / HX) ** 2 - (y / HY) ** 2)) * HZ
function onFace<T extends THREE.Object3D>(o: T, x: number, y: number, out = 0.01): T {
  o.position.set(x, y, faceZ(x, y) + out); o.rotation.set(-y * 0.7, x * 0.9, 0); return o
}
const flat = (color: number) => new THREE.MeshBasicMaterial({ color })

export function buildMiku(): Figure {
  const group = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group()
  group.add(contactShadow(0.9, 0.65), body); body.add(head)
  const skin = toon(0xfbe3d6), hair = toon(TEAL), grey = toon(0xb5bec3), black = toon(0x23272b), teal = toon(TEAL), pink = toon(0xe12885)

  const lower = new THREE.Group(); group.add(lower)
  const legs = [-1, 1].map((k) => {
    const hip = new THREE.Group(); hip.position.set(0.24 * k, 0.8, 0)
    hip.add(inked(mesh(new THREE.CapsuleGeometry(0.17, 0.32, 8, 20), skin, 0, -0.25, 0)))
    hip.add(inked(mesh(new THREE.CapsuleGeometry(0.2, 0.3, 8, 20), black, 0.01 * k, -0.52, 0.02)))
    hip.add(mesh(new THREE.TorusGeometry(0.21, 0.035, 10, 28), teal, 0.01 * k, -0.3, 0.02).rotateX(Math.PI / 2))
    lower.add(hip); return hip
  })
  body.add(inked(mesh(new THREE.CylinderGeometry(0.45, 0.75, 0.45, 32), black, 0, 0.86, 0)))
  const torso = inked(mesh(new THREE.CapsuleGeometry(0.55, 0.4, 12, 32), grey, 0, 1.4, 0))
  torso.scale.z = 0.8; body.add(torso)
  body.add(mesh(slab(shape((s) => { s.moveTo(-0.07, 0); s.lineTo(0.07, 0); s.lineTo(0.1, -0.42); s.lineTo(0, -0.52); s.lineTo(-0.1, -0.42); s.closePath() }), 0.03, 0.012), teal, 0, 1.82, 0.46).rotateX(0.3))

  const arms = [-1, 1].map((k) => {
    const sh = new THREE.Group(); sh.position.set(0.56 * k, 1.68, 0)
    sh.add(inked(mesh(new THREE.CapsuleGeometry(0.13, 0.2, 8, 16), skin, 0, -0.18, 0)))
    sh.add(inked(mesh(new THREE.CylinderGeometry(0.15, 0.22, 0.42, 20), black, 0, -0.5, 0)))
    sh.add(mesh(new THREE.TorusGeometry(0.22, 0.03, 10, 28), teal, 0, -0.7, 0).rotateX(Math.PI / 2))
    sh.add(inked(mesh(new THREE.SphereGeometry(0.14, 20, 14), skin, 0, -0.82, 0)))
    sh.rotation.z = 0.25 * k; body.add(sh); return sh
  })
  // Arm extends along -Y, so when raised to wave, -Y points upward out of her hand.
  const leek = new THREE.Group(); leek.position.set(0, -0.84, 0.16); leek.rotation.set(0.35, 0, -0.25)
  const leekGreen = toon(0x4caf50)
  leek.add(inked(mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.48, 14), toon(0xf4f1e6), 0, -0.16, 0), 0.02))
  leek.add(inked(mesh(new THREE.CylinderGeometry(0.07, 0.055, 0.42, 14), leekGreen, 0, -0.58, 0), 0.02))
  for (const k of [-1, 1]) {
    const leaf = inked(mesh(new THREE.ConeGeometry(0.065, 0.42, 10), leekGreen, 0.07 * k, -0.92, 0), 0.015)
    leaf.rotation.z = Math.PI - 0.28 * k
    leek.add(leaf)
  }
  leek.visible = false; arms[0].add(leek)

  head.position.set(0, 2.62, 0)
  const face = inked(mesh(new THREE.SphereGeometry(1, 32, 24), skin), 0.05)
  face.scale.set(HX, HY, HZ); head.add(face)
  // Big anime eyes as flat layers: lid line, dark iris, light lower iris, two highlights.
  const eyes = [-1, 1].map((k) => {
    const e = onFace(new THREE.Group(), 0.38 * k, -0.04)
    const iris = mesh(new THREE.CircleGeometry(0.2, 32), flat(0x1f7f7a)); iris.scale.set(0.8, 1.15, 1); e.add(iris)
    const low = mesh(new THREE.CircleGeometry(0.12, 24), flat(0x7fe3da), 0, -0.08, 0.005); low.scale.set(0.9, 0.8, 1); e.add(low)
    e.add(mesh(new THREE.CircleGeometry(0.06, 16), flat(0xffffff), -0.05 * k, 0.1, 0.01))
    e.add(mesh(new THREE.CircleGeometry(0.03, 12), flat(0xffffff), 0.06 * k, -0.1, 0.01))
    e.add(mesh(tube([[-0.18, 0.18, 0.01], [0, 0.26, 0.01], [0.18, 0.2, 0.01], [0.24 * k, 0.24, 0.01]], 0.03, 16), flat(0x1c2a2c)))
    head.add(e); return e
  })
  for (const k of [-1, 1]) {
    const blush = onFace(mesh(new THREE.CircleGeometry(0.13, 24), new THREE.MeshBasicMaterial({ color: 0xf6a4b0, transparent: true, opacity: 0.6 })), 0.62 * k, -0.3, 0.02)
    blush.scale.y = 0.55; head.add(blush)
  }
  const mouth = onFace(new THREE.Group(), 0, -0.42, 0)
  mouth.add(mesh(slab(shape((s) => { s.moveTo(-0.12, 0.02); s.lineTo(0.12, 0.02); s.quadraticCurveTo(0.12, -0.16, 0, -0.16); s.quadraticCurveTo(-0.12, -0.16, -0.12, 0.02) }), 0.02, 0.012), toon(0x8a3b45)))
  head.add(mouth)

  const cap = inked(mesh(new THREE.SphereGeometry(1.08, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52), hair), 0.05)
  cap.scale.set(HX, 1, HZ); cap.rotation.x = -0.6; cap.position.y = 0.04; head.add(cap)
  // Short bangs that stop above the eyes.
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.27, y = 0.5 - Math.abs(i) * 0.05
    const bang = inked(mesh(new THREE.ConeGeometry(0.2, 0.42, 16), hair), 0.03)
    onFace(bang, x, y, 0.06); bang.rotation.z = Math.PI + i * 0.12; bang.rotation.x -= 0.3
    head.add(bang)
  }
  // Twin-tails: three-link chains reaching her boots, swinging with a lag.
  const tails = [-1, 1].map((k) => {
    const root = new THREE.Group(); root.position.set(0.92 * k, 0.55, -0.25)
    root.add(inked(mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), pink), 0.03))
    const links: THREE.Group[] = []
    let parent: THREE.Object3D = root
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group(); g.position.y = i ? -0.95 : -0.05
      const seg = inked(mesh(new THREE.CapsuleGeometry(0.3 - i * 0.06, 0.6, 10, 24), hair, 0.08 * k, -0.48, -0.05), 0.04)
      seg.scale.z = 0.6; g.add(seg)
      parent.add(g); links.push(g); parent = g
    }
    head.add(root); return links
  })
  for (const k of [-1, 1]) head.add(inked(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 28), black, 1.03 * k, -0.02, 0).rotateZ(Math.PI / 2), 0.03))
  head.add(mesh(tube([[-1.02, -0.1, 0.1], [-0.95, -0.42, 0.5], [-0.55, -0.5, 0.78]], 0.025, 16), black))
  head.add(mesh(new THREE.SphereGeometry(0.05, 12, 10), black, -0.53, -0.5, 0.8))

  const notes = noteBurst(['#86cecb', '#e12885', '#ffffff'])
  group.add(notes.group)

  let act: { r: Act; t0: number; s: number } | null = null, now = 0, phase = 0
  const look = { yaw: 0, pitch: 0 }
  return {
    group,
    head: () => head.localToWorld(new THREE.Vector3(0, 0.3, 0.8)),
    react(r, strength = 1) {
      act = { r, t0: now, s: strength }
      if (r === 'cheer' || r === 'poke' || r === 'sing' || r === 'dance' || r === 'perform') notes.fire(group.worldToLocal(head.localToWorld(new THREE.Vector3(-1.0, 0.9, 0.3))), r === 'poke' ? 3 + strength * 2 : 8)
    },
    update(t, dt, target, gait) {
      now = t
      phase += dt * 10 * gait
      notes.update(dt)
      const k = act ? (t - act.t0) / DURATION[act.r] : 1
      if (k >= 1) act = null
      const p = pose(act && act.r, k, t, act ? act.s : 1)
      look.yaw += (target.yaw - look.yaw) * damp(5, dt); look.pitch += (target.pitch - look.pitch) * damp(5, dt)
      body.position.y = Math.abs(Math.sin(t * 1.8)) * 0.035 + p.bounce * 2 + Math.abs(Math.sin(phase)) * 0.08 * gait
      body.rotation.z = Math.sin(t * 0.9) * 0.03 + p.roll * 0.3 + p.lean
      body.rotation.y = p.spin
      legs.forEach((l, i) => { l.rotation.x = Math.sin(phase + i * Math.PI) * 0.6 * gait })
      lower.rotation.y = p.spin
      head.rotation.set(look.pitch * 0.7 + p.pitch, look.yaw + p.yaw, Math.sin(t * 1.1) * 0.05 + p.roll)
      head.position.y = 2.62 - p.shoulders * 0.12
      const blink = Math.max(0, Math.sin(t * 0.55) - 0.985) * 60
      eyes.forEach((e) => { e.scale.y = p.mouth > 0.6 ? 0.35 : Math.max(0.1, 1 - blink) })
      mouth.scale.set(1, Math.max(0.5, 1 + p.mouth * 1.4), 1)
      tails.forEach((links, i) => links.forEach((g, j) => {
        g.rotation.z = Math.sin(t * 1.4 - j * 0.7 + i * Math.PI) * (0.04 + j * 0.03) + (i ? 1 : -1) * (p.mouth * 0.05 - p.shoulders * 0.05) + p.wobble * Math.sin(t * 12 - j) * 0.12
        g.rotation.x = Math.sin(t * 0.9 - j * 0.5) * 0.04
      }))
      arms[0].rotation.z = -0.25 - p.arm * 2.6 + p.wave * Math.sin(t * 10) * 0.4 + p.shoulders * 0.4
      arms[1].rotation.z = 0.25 - p.shoulders * 0.4 + Math.sin(t * 1.2) * 0.04
      arms.forEach((a, i) => { a.rotation.x = -p.reach * 1.3 + (i ? -p.pat : p.pat) - Math.sin(phase + i * Math.PI) * 0.45 * gait })
      leek.visible = p.wave > 0.05
    },
  }
}