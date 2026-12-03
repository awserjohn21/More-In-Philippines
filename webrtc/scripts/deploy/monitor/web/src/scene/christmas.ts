// The Christmas night set: GPU-driven falling snow, a parol lantern with halo, instanced string
// bulbs and snow drifts. A cheer briefly whirls the snow and brightens the lights.
import * as THREE from 'three'
import type { Set } from './world'
import type { Reaction } from './reaction'
import { damp, dotTex, glowTex, hump, mat, mesh, pointScale, sparkle, star } from './kit'

const FLAKES = 900
const BULB_COUNT = 22
const BULB_COLORS = [0xe0283f, 0x1fae6b, 0xf5c542, 0xf6f3ec].map((c) => new THREE.Color(c))

export function buildChristmas(): Set {
  const group = new THREE.Group()
  group.add(new THREE.HemisphereLight(0xbcd2ff, 0x0d1b3d, 1.4))
  const key = new THREE.DirectionalLight(0xfff1dc, 2.2)
  key.position.set(-4, 6, 8)
  group.add(key)

  // GPU-driven falling snow: zero per-frame CPU loop and zero buffer uploads.
  const pos = new Float32Array(FLAKES * 3), speed = new Float32Array(FLAKES), phase = new Float32Array(FLAKES), size = new Float32Array(FLAKES)
  for (let i = 0; i < FLAKES; i++) {
    pos.set([(Math.random() - 0.5) * 24, Math.random() * 12.5 - 5.5, Math.random() * 10 - 6], i * 3)
    speed[i] = 0.3 + Math.random() * 0.5
    phase[i] = Math.random() * Math.PI * 2
    size[i] = 0.11 + Math.random() * 0.11
  }
  const snowGeo = new THREE.BufferGeometry()
  snowGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1))
  snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  const snowUniforms = {
    uFall: { value: 0 },
    uTime: { value: 0 },
    uWhirl: { value: 0 },
    uMap: { value: dotTex() },
    uScale: pointScale,
  }
  const snowMat = new THREE.ShaderMaterial({
    uniforms: snowUniforms,
    vertexShader: `
      attribute float aSpeed;
      attribute float aPhase;
      attribute float aSize;
      uniform float uFall;
      uniform float uTime;
      uniform float uWhirl;
      uniform float uScale;
      void main() {
        vec3 p = position;
        float span = 12.5;
        p.y = 7.0 - mod(7.0 - p.y + uFall * aSpeed, span);
        p.x += sin(uTime * 0.6 + aPhase) * (0.35 + uWhirl * 0.85);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uScale / max(1.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(t.rgb, t.a * 0.9);
      }`,
    transparent: true,
    depthWrite: false,
  })
  const snow = new THREE.Points(snowGeo, snowMat)
  snow.frustumCulled = false
  group.add(snow)

  // A parol: a five-point star with a ring, warm halo and two tails, lit from inside.
  const parol = new THREE.Group()
  parol.position.set(0.7, 3.4, -3)
  parol.scale.setScalar(0.75)
  const glow = mat(0xf5c542, { emissive: 0xf5a623, emissiveIntensity: 1.4 })
  const st = mesh(new THREE.ExtrudeGeometry(star(1.1, 0.48), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 }), glow)
  parol.add(st)
  const ring = mesh(new THREE.TorusGeometry(1.25, 0.05, 8, 36), mat(0xc8102e, { emissive: 0xc8102e, emissiveIntensity: 0.9 }), 0, 0, 0.1)
  parol.add(ring)
  const tailGeo = new THREE.BoxGeometry(0.08, 0.9, 0.02)
  const tailMat = mat(0xf6f3ec, { emissive: 0xf6f3ec, emissiveIntensity: 0.4 })
  for (const s of [-1, 1]) {
    const tail = mesh(tailGeo, tailMat, 0.3 * s, -1.6, 0)
    tail.rotation.z = 0.12 * s; parol.add(tail)
  }
  const haloMat = new THREE.SpriteMaterial({ map: glowTex(), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })
  const halo = new THREE.Sprite(haloMat)
  halo.position.set(0, 0, -0.25)
  halo.scale.setScalar(4.4)
  halo.raycast = () => {}
  parol.add(halo)
  const lamp = new THREE.PointLight(0xffc35a, 6, 9)
  lamp.position.set(0, 0, 1)
  parol.add(lamp)
  group.add(parol)

  // A sagging string of 22 bulbs batched into a single InstancedMesh (1 draw call).
  const bulbGeo = new THREE.SphereGeometry(0.11, 10, 8)
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, BULB_COUNT)
  const dummy = new THREE.Object3D(), tmpCol = new THREE.Color()
  for (let i = 0; i < BULB_COUNT; i++) {
    const x = -10 + i, y = 4.3 - Math.sin((i / (BULB_COUNT - 1)) * Math.PI) * 0.6
    dummy.position.set(x, y, -1)
    dummy.updateMatrix()
    bulbs.setMatrixAt(i, dummy.matrix)
    bulbs.setColorAt(i, BULB_COLORS[i % BULB_COLORS.length])
  }
  bulbs.instanceMatrix.needsUpdate = true
  bulbs.raycast = () => {}
  group.add(bulbs)

  const drift = mat(0xf2f5fa, { roughness: 1 })
  const driftGeo = new THREE.SphereGeometry(1, 20, 10)
  for (const [x, s] of [[-3, 3.4], [1.5, 2.6], [5, 3.8]]) {
    const d = mesh(driftGeo, drift, x, -5.6 - s * 0.35, -2)
    d.scale.set(s * 1.6, s * 0.55, s); group.add(d)
  }

  const puffs = sparkle(0xffffff), sparks = sparkle(0xffc35a)
  group.add(puffs.group, sparks.group)
  let whirl = 0, fall = 0, t0 = -9, spin = 0, flare = 0
  return {
    group,
    hit: [parol],
    react(r: Reaction) { if (r === 'cheer' || r === 'relief') t0 = whirl },
    poke(o, at) {
      let onParol = false
      o?.traverseAncestors((a) => { if (a === parol) onParol = true })
      if (onParol) { spin = 10; flare = 1; sparks.fire(group.worldToLocal(at.clone()), 30, 3) }
      else puffs.fire(group.worldToLocal(at.clone()))
    },
    update(t, dt) {
      whirl = t
      const k = hump((t - t0) / 2.6)
      fall += dt * (1 + k * 2)
      snowUniforms.uFall.value = fall
      snowUniforms.uTime.value = t
      snowUniforms.uWhirl.value = k
      puffs.update(dt); sparks.update(dt)
      spin *= 1 - damp(1.5, dt); flare *= 1 - damp(1.2, dt)
      parol.rotation.y = Math.sin(t * 0.4) * 0.25 + (parol.userData.r = (parol.userData.r || 0) + spin * dt)
      ;(st.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.4 + flare * 2.5
      haloMat.opacity = 0.52 + Math.sin(t * 1.6) * 0.08 + flare * 0.45 + k * 0.2
      halo.scale.setScalar(4.4 + flare * 1.4 + k * 0.6)
      lamp.intensity = 6 + flare * 14
      for (let i = 0; i < BULB_COUNT; i++) {
        const b = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2 + i * 1.7)) + k * 0.45
        tmpCol.copy(BULB_COLORS[i % BULB_COLORS.length]).multiplyScalar(b)
        bulbs.setColorAt(i, tmpCol)
      }
      if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true
    },
  }
}
