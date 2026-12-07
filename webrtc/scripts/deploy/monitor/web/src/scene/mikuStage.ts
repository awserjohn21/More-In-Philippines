// Miku's set: a dark teal stage with light beams, GPU floating notes of light and an instanced
// equalizer that jumps when a run passes.
import * as THREE from 'three'
import type { Set } from './world'
import type { Reaction } from './reaction'
import { damp, dotTex, hump, mat, mesh, pointScale, sparkle } from './kit'

const BARS = 14
const PARTICLES = 260
const TEAL = new THREE.Color(0x39c5bb)
const PINK = new THREE.Color(0xe12885)

export function buildMikuStage(): Set {
  const group = new THREE.Group()
  group.add(new THREE.HemisphereLight(0xc8fff8, 0x1f2224, 1.3))
  const key = new THREE.DirectionalLight(0xffffff, 2)
  key.position.set(-3, 5, 8); group.add(key)

  const floor = mesh(new THREE.CylinderGeometry(6, 6.4, 0.4, 32), mat(0x23292c, { roughness: 0.4, metalness: 0.3 }), 3, -5.2, -2)
  group.add(floor)
  group.add(mesh(new THREE.TorusGeometry(6.1, 0.05, 8, 48), mat(0x39c5bb, { emissive: 0x39c5bb, emissiveIntensity: 1.5 }), 3, -5, -2).rotateX(Math.PI / 2))

  const beams: THREE.Mesh[] = []
  const beamGeo = new THREE.ConeGeometry(1.4, 12, 18, 1, true)
  for (const [x, c] of [[-2, 0x39c5bb], [2.5, 0xe12885], [6, 0x39c5bb]] as const) {
    const b = mesh(beamGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), x, 1, -4)
    b.raycast = () => {}
    beams.push(b); group.add(b)
  }

  // 14 equalizer bars batched into a single InstancedMesh (1 draw call, clickable via raycast).
  const bars = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.32, 1, 0.32),
    new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    BARS,
  )
  const dummy = new THREE.Object3D(), tmpCol = new THREE.Color()
  for (let i = 0; i < BARS; i++) {
    dummy.position.set(1.2 + i * 0.55, -3.6, -6)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    bars.setMatrixAt(i, dummy.matrix)
    bars.setColorAt(i, i % 3 ? TEAL : PINK)
  }
  bars.instanceMatrix.needsUpdate = true
  group.add(bars)

  // GPU-driven rising light motes: zero per-frame CPU loop and zero buffer uploads.
  const pos = new Float32Array(PARTICLES * 3)
  for (let i = 0; i < PARTICLES; i++) pos.set([(Math.random() - 0.5) * 22, Math.random() * 11 - 5, Math.random() * 8 - 6], i * 3)
  const pGeo = new THREE.BufferGeometry()
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  const pUniforms = { uTime: { value: 0 }, uMap: { value: dotTex() }, uScale: pointScale }
  const motes = new THREE.Points(pGeo, new THREE.ShaderMaterial({
    uniforms: pUniforms,
    vertexShader: `
      uniform float uTime;
      uniform float uScale;
      void main() {
        vec3 p = position;
        p.y = -5.0 + mod(p.y + 5.0 + uTime * 0.25, 11.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = 0.14 * uScale / max(1.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(vec3(0.525, 0.808, 0.796) * t.rgb, t.a);
      }`,
    transparent: true,
    depthWrite: false,
  }))
  motes.frustumCulled = false
  group.add(motes)

  const puffs = sparkle(0x86cecb), sparks = sparkle(0xe12885)
  group.add(puffs.group, sparks.group)
  let now = 0, t0 = -9, flash = 0
  return {
    group,
    hit: [bars],
    react(r: Reaction) { if (r === 'cheer' || r === 'relief') t0 = now },
    poke(o, at) {
      if (o === bars) { flash = 1; t0 = now; sparks.fire(group.worldToLocal(at.clone()), 30, 3) }
      else { flash = 0.6; puffs.fire(group.worldToLocal(at.clone())) }
    },
    update(t, dt) {
      now = t
      const k = hump((t - t0) / 2.6)
      pUniforms.uTime.value = t
      puffs.update(dt); sparks.update(dt)
      flash *= 1 - damp(2, dt)
      beams.forEach((b, i) => { b.rotation.z = Math.sin(t * 0.5 + i * 2) * 0.35; (b.material as THREE.MeshBasicMaterial).opacity = 0.09 + flash * 0.25 })
      const boost = 0.85 + k * 0.35 + flash * 0.25
      for (let i = 0; i < BARS; i++) {
        const h = 0.4 + (0.5 + 0.5 * Math.sin(t * 2.2 + i * 0.9)) * (0.9 + k * 2.4)
        dummy.position.set(1.2 + i * 0.55, -4.1 + h / 2, -6)
        dummy.scale.set(1, h, 1)
        dummy.updateMatrix()
        bars.setMatrixAt(i, dummy.matrix)
        tmpCol.copy(i % 3 ? TEAL : PINK).multiplyScalar(boost)
        bars.setColorAt(i, tmpCol)
      }
      bars.instanceMatrix.needsUpdate = true
      if (bars.instanceColor) bars.instanceColor.needsUpdate = true
    },
  }
}
