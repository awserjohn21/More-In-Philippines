// Jose Mari Chan as a small chibi toy: big round head, side-parted black hair, the closed-eye grin,
// navy suit, gold tie and a Santa hat. He stands on the snow beside the panel and looks toward it,
// follows the mouse, laughs when clicked, and reacts to the monitor (see pose.ts).
import * as THREE from 'three'
import type { Figure } from './world'
import { DURATION, pose, type Act } from './pose'
import { contactShadow, damp, mesh, noteBurst, shape, slab, tube } from './kit'
import { inked, toon } from './toon'

const HX = 1.05, HY = 0.95, HZ = 1
const faceZ = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - (x / HX) ** 2 - (y / HY) ** 2)) * HZ
function onFace<T extends THREE.Object3D>(o: T, x: number, y: number, out = 0.01): T {
  o.position.set(x, y, faceZ(x, y) + out); o.rotation.set(-y * 0.7, x * 0.9, 0); return o
}

export function buildJmc(): Figure {
  const group = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group()
  group.add(contactShadow(0.9, 0.65), body); body.add(head)
  const skin = toon(0xf2c29a), hair = toon(0x15151a), suit = toon(0x24305c), lapel = toon(0x18203f)
  const shirt = toon(0xfbf8f1), gold = toon(0xe0b23a), ink = new THREE.MeshBasicMaterial({ color: 0x0d1b3d }), red = toon(0xd7262d)

  // Legs and shoes, from the ground up; the group's origin is at his feet.
  // Legs hang from hip pivots so they can swing when he walks.
  const lower = new THREE.Group(); group.add(lower)
  const legs = [-1, 1].map((k) => {
    const hip = new THREE.Group(); hip.position.set(0.28 * k, 0.66, 0)
    hip.add(inked(mesh(new THREE.CapsuleGeometry(0.2, 0.3, 8, 20), toon(0x1a2244), 0, -0.26, 0)))
    const shoe = inked(mesh(new THREE.SphereGeometry(0.24, 24, 16), toon(0x111111), 0.02 * k, -0.54, 0.08))
    shoe.scale.set(1, 0.6, 1.35); hip.add(shoe)
    lower.add(hip); return hip
  })
  const torso = inked(mesh(new THREE.CapsuleGeometry(0.72, 0.55, 12, 32), suit, 0, 1.25, 0))
  torso.scale.z = 0.82; body.add(torso)
  const front = new THREE.Group(); front.position.set(0, 1.78, 0.5); front.rotation.x = 0.35
  front.add(mesh(slab(shape((s) => { s.moveTo(-0.3, 0); s.lineTo(0.3, 0); s.lineTo(0, -0.62); s.closePath() }), 0.02, 0.01), shirt, 0, 0, 0.02))
  for (const k of [-1, 1]) front.add(mesh(slab(shape((s) => { s.moveTo(0.28 * k, 0.02); s.lineTo(0.5 * k, -0.15); s.lineTo(0.06 * k, -0.7); s.closePath() }), 0.03, 0.012), lapel, 0, 0, 0.05))
  front.add(mesh(slab(shape((s) => { s.moveTo(-0.08, -0.02); s.lineTo(0.08, -0.02); s.lineTo(0.06, -0.12); s.lineTo(0.11, -0.55); s.lineTo(0, -0.66); s.lineTo(-0.11, -0.55); s.lineTo(-0.06, -0.12); s.closePath() }), 0.03, 0.012), gold, 0, 0, 0.08))
  front.add(mesh(new THREE.SphereGeometry(0.05, 16, 12), gold, -0.36, -0.2, 0.1))
  body.add(front)

  const arms = [-1, 1].map((k) => {
    const sh = new THREE.Group(); sh.position.set(0.72 * k, 1.6, 0)
    const arm = inked(mesh(new THREE.CapsuleGeometry(0.17, 0.42, 8, 20), suit, 0, -0.32, 0)); sh.add(arm)
    sh.add(inked(mesh(new THREE.SphereGeometry(0.17, 20, 14), skin, 0, -0.68, 0.02)))
    sh.rotation.z = 0.25 * k; body.add(sh); return sh
  })

  head.position.set(0, 2.72, 0)
  const face = inked(mesh(new THREE.SphereGeometry(1, 32, 24), skin), 0.05)
  face.scale.set(HX, HY, HZ); head.add(face)
  for (const k of [-1, 1]) head.add(inked(mesh(new THREE.SphereGeometry(0.2, 20, 16), skin, 1.03 * k, -0.02, 0)))
  // Closed, smiling eyes: his trademark squint.
  for (const k of [-1, 1]) {
    head.add(onFace(mesh(tube([[-0.16, -0.04, 0], [0, 0.08, 0], [0.16, -0.04, 0]], 0.045, 24), ink), 0.36 * k, 0.02))
    const blush = onFace(mesh(new THREE.CircleGeometry(0.15, 24), new THREE.MeshBasicMaterial({ color: 0xf4978e, transparent: true, opacity: 0.55 })), 0.6 * k, -0.2, 0.02)
    blush.scale.y = 0.6; head.add(blush)
  }
  const brows = [-1, 1].map((k) => { const b = onFace(mesh(tube([[-0.15, 0, 0], [0, 0.05, 0], [0.15, 0, 0]], 0.04, 16), ink), 0.36 * k, 0.28); head.add(b); return b })
  head.add(onFace(mesh(new THREE.SphereGeometry(0.07, 16, 12), toon(0xe8a982)), 0, -0.12, 0))
  const mouth = onFace(new THREE.Group(), 0, -0.36, 0.0)
  mouth.add(mesh(slab(shape((s) => { s.moveTo(-0.3, 0.04); s.lineTo(0.3, 0.04); s.quadraticCurveTo(0.3, -0.42, 0, -0.42); s.quadraticCurveTo(-0.3, -0.42, -0.3, 0.04) }), 0.03, 0.02), toon(0x6b1c22)))
  mouth.add(mesh(slab(shape((s) => { s.moveTo(-0.26, 0.02); s.lineTo(0.26, 0.02); s.lineTo(0.24, -0.08); s.lineTo(-0.24, -0.08); s.closePath() }), 0.01, 0.01), shirt, 0, 0, 0.05))
  const tongue = mesh(new THREE.CircleGeometry(0.15, 24), toon(0xe0646c), 0, -0.3, 0.05); tongue.scale.y = 0.5; mouth.add(tongue)
  head.add(mouth)

  // Hair: a cap tipped back so the forehead shows, a fuller back, and the swept side part.
  const cap = inked(mesh(new THREE.SphereGeometry(1.08, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52), hair), 0.05)
  cap.scale.set(HX, 1, HZ); cap.rotation.x = -0.55; cap.position.y = 0.04; head.add(cap)
  const swoop = inked(mesh(new THREE.SphereGeometry(0.5, 32, 20), hair, -0.22, 0.72, 0.5), 0.04)
  swoop.scale.set(1.5, 0.55, 0.9); swoop.rotation.set(-0.5, 0, 0.35); head.add(swoop)
  for (const k of [-1, 1]) head.add(mesh(new THREE.CapsuleGeometry(0.1, 0.22, 6, 12), hair, 0.98 * k, 0.22, 0.12))

  const hat = new THREE.Group(); hat.position.set(0.2, 0.86, -0.18); hat.rotation.set(-0.3, 0, -0.42)
  const cone = new THREE.ConeGeometry(0.72, 1.3, 40, 10)
  const cp = cone.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < cp.count; i++) { const n = (cp.getY(i) + 0.65) / 1.3; cp.setX(i, cp.getX(i) + n * n * 0.55); cp.setY(i, cp.getY(i) - n * n * 0.15) }
  cone.computeVertexNormals()
  hat.add(inked(mesh(cone, red, 0, 0.62, 0), 0.04))
  const brim = inked(mesh(new THREE.TorusGeometry(0.74, 0.2, 20, 48), shirt), 0.04); brim.rotation.x = Math.PI / 2; hat.add(brim)
  const pom = inked(mesh(new THREE.SphereGeometry(0.2, 24, 16), shirt, 0.55, 1.15, 0), 0.03); hat.add(pom)
  head.add(hat)

  // A tansan tambourine (bottle caps on a ring) held by its rim just past his hand (-Y along arm).
  const tamb = new THREE.Group(); tamb.position.set(0, -1.0, 0.08); tamb.rotation.set(0.2, 0.35, 0)
  tamb.add(inked(mesh(new THREE.TorusGeometry(0.3, 0.048, 12, 28), toon(0x8a5a2b)), 0.02))
  const capGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.028, 12)
  // Place bottle caps in the same XY plane as the torus ring, skipping the grip point at +Y (hand).
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    if (Math.sin(a) > 0.85) continue
    const c = mesh(capGeo, gold, Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0)
    c.rotation.z = a
    tamb.add(c)
  }
  tamb.visible = false; arms[0].add(tamb)

  const notes = noteBurst(['#d9a92e', '#f6f3ec', '#c8102e'])
  group.add(notes.group)

  let act: { r: Act; t0: number; s: number } | null = null, now = 0, phase = 0
  const look = { yaw: 0, pitch: 0 }
  return {
    group,
    head: () => head.localToWorld(new THREE.Vector3(0, 0.3, 0.8)),
    react(r, strength = 1) {
      act = { r, t0: now, s: strength }
      if (r === 'cheer' || r === 'poke' || r === 'sing' || r === 'carol') notes.fire(group.worldToLocal(head.localToWorld(new THREE.Vector3(-1.0, 0.9, 0.3))), r === 'poke' ? 3 + strength * 2 : 8)
    },
    update(t, dt, target, gait) {
      now = t
      phase += dt * 9 * gait
      notes.update(dt)
      const k = act ? (t - act.t0) / DURATION[act.r] : 1
      if (k >= 1) act = null
      const p = pose(act && act.r, k, t, act ? act.s : 1)
      look.yaw += (target.yaw - look.yaw) * damp(5, dt); look.pitch += (target.pitch - look.pitch) * damp(5, dt)
      body.position.y = Math.abs(Math.sin(t * 1.6)) * 0.03 + p.bounce * 2 + Math.abs(Math.sin(phase)) * 0.08 * gait
      body.rotation.z = Math.sin(t * 0.8) * 0.03 + p.roll * 0.3 + p.lean
      body.rotation.y = p.spin
      legs.forEach((l, i) => { l.rotation.x = Math.sin(phase + i * Math.PI) * 0.6 * gait })
      lower.rotation.y = p.spin
      head.rotation.set(look.pitch * 0.7 + p.pitch, look.yaw + p.yaw, Math.sin(t * 1.1) * 0.05 + p.roll)
      head.position.y = 2.72 - p.shoulders * 0.12
      mouth.scale.set(1, Math.max(0.35, 0.7 + 0.08 * Math.sin(t * 2.4) + p.mouth * 0.45), 1)
      brows.forEach((b, i) => { b.position.y = 0.28 + p.brow * 0.05; b.rotation.z = p.brow < 0 ? p.brow * 0.35 * (i ? 1 : -1) : 0 })
      hat.rotation.z = -0.42 + p.wobble * 0.25 * Math.sin(t * 13)
      tamb.visible = !!act && act.r === 'carol'
      if (tamb.visible) tamb.rotation.z = Math.sin(t * 24) * 0.25
      arms[0].rotation.z = -0.25 - p.arm * 2.6 + p.wave * Math.sin(t * 10) * 0.4 + p.shoulders * 0.4
      arms[1].rotation.z = 0.25 + p.shoulders * -0.4 + Math.sin(t * 1.2) * 0.04
      arms.forEach((a, i) => { a.rotation.x = -p.reach * 1.3 + (i ? -p.pat : p.pat) - Math.sin(phase + i * Math.PI) * 0.45 * gait })
    },
  }
}