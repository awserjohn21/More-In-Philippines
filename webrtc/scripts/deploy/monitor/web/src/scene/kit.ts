// Shared 3D helpers: materials, geometry builders, pooled particle bursts and grounded shadows.
import * as THREE from 'three'

export const mat = (color: number, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.04, ...o })

export const shape = (draw: (s: THREE.Shape) => void) => { const s = new THREE.Shape(); draw(s); return s }
export const slab = (s: THREE.Shape, depth = 0.06, bevel = 0.02) =>
  new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2 })
export const tube = (pts: [number, number, number][], r: number, segs = 16) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), segs, r, 8, false)

export function sculpt(g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => [number, number, number]) {
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) p.setXYZ(i, ...f(p.getX(i), p.getY(i), p.getZ(i)))
  g.computeVertexNormals()
  return g
}
// Small deterministic bumps for fur and pompoms.
export const bumps = (x: number, y: number, z: number) => Math.sin(x * 23) * Math.sin(y * 19) * Math.sin(z * 29)

export function mesh(geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(geo, m)
  o.position.set(x, y, z)
  return o
}

export function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  draw(cv.getContext('2d')!)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

let cachedDot: THREE.CanvasTexture | null = null
// A soft round dot, shared across snow, bokeh and sparkles.
export const dotTex = () => {
  if (cachedDot) return cachedDot
  cachedDot = canvasTex(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = g; c.fillRect(0, 0, 64, 64)
  })
  cachedDot.userData.shared = true
  return cachedDot
}

let cachedShadow: THREE.CanvasTexture | null = null
function shadowTex() {
  if (cachedShadow) return cachedShadow
  cachedShadow = canvasTex(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(8,14,32,0.52)'); g.addColorStop(0.55, 'rgba(8,14,32,0.22)'); g.addColorStop(1, 'rgba(8,14,32,0)')
    c.fillStyle = g; c.fillRect(0, 0, 64, 64)
  })
  cachedShadow.userData.shared = true
  return cachedShadow
}

let cachedGlow: THREE.CanvasTexture | null = null
export const glowTex = () => {
  if (cachedGlow) return cachedGlow
  cachedGlow = canvasTex(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,232,168,0.85)'); g.addColorStop(0.4, 'rgba(255,195,90,0.32)'); g.addColorStop(1, 'rgba(255,195,90,0)')
    c.fillStyle = g; c.fillRect(0, 0, 64, 64)
  })
  cachedGlow.userData.shared = true
  return cachedGlow
}

// Soft contact shadow so figures and props sit grounded on the snow or stage.
const noopRaycast = () => {}
export function contactShadow(rx: number, rz = rx * 0.72, opacity = 0.85): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(rx * 2, rz * 2),
    new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, opacity, depthWrite: false }),
  )
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.015
  m.raycast = noopRaycast
  m.userData.shadow = true
  m.userData.baseOpacity = opacity
  return m
}

// An eighth note drawn with paths (head, stem, flag), for the singing burst.
export const noteTex = (color: string) => canvasTex(64, 64, (c) => {
  c.fillStyle = color; c.strokeStyle = color; c.lineWidth = 5
  c.beginPath(); c.ellipse(22, 48, 11, 8, -0.4, 0, Math.PI * 2); c.fill()
  c.beginPath(); c.moveTo(32, 46); c.lineTo(32, 8); c.stroke()
  c.beginPath(); c.moveTo(32, 8); c.quadraticCurveTo(50, 16, 46, 32); c.stroke()
})

export function star(outer: number, inner: number, points = 5): THREE.Shape {
  const s = new THREE.Shape()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer, a = Math.PI / 2 + (i * Math.PI) / points
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    else s.moveTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  return s
}

export const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
// 0 → 1 → 0 over a reaction, for poses that rise and settle.
export const hump = (t: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)))
// Frame-rate-independent exponential smoothing.
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)
// Shared perspective point-size scale, updated by world.ts on resize to match PointsMaterial.
export const pointScale = { value: 900 }

// Pooled GPU Points burst: 1 draw call and zero per-click allocations.
export function sparkle(color: number, max = 96) {
  const group = new THREE.Group()
  const pos = new Float32Array(max * 3)
  const vel = new Float32Array(max * 3)
  const age = new Float32Array(max).fill(99)
  const size = new Float32Array(max)
  const alpha = new Float32Array(max)
  const geo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pos, 3)
  const sizeAttr = new THREE.BufferAttribute(size, 1)
  const alphaAttr = new THREE.BufferAttribute(alpha, 1)
  posAttr.setUsage(THREE.DynamicDrawUsage)
  sizeAttr.setUsage(THREE.DynamicDrawUsage)
  alphaAttr.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posAttr)
  geo.setAttribute('aSize', sizeAttr)
  geo.setAttribute('aAlpha', alphaAttr)
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uMap: { value: dotTex() }, uScale: pointScale },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      varying float vAlpha;
      uniform float uScale;
      void main() {
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aAlpha > 0.001 ? aSize * uScale / max(1.0, -mv.z) : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform sampler2D uMap;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.001) discard;
        vec4 t = texture2D(uMap, gl_PointCoord);
        gl_FragColor = vec4(uColor * t.rgb, t.a * vAlpha);
      }`,
    transparent: true,
    depthWrite: false,
  }))
  points.frustumCulled = false
  points.raycast = noopRaycast
  points.visible = false
  group.add(points)
  let cursor = 0, alive = 0
  return {
    group,
    fire(at: THREE.Vector3, n = 26, speed = 2.2) {
      points.visible = true
      for (let i = 0; i < n; i++) {
        const idx = cursor++ % max
        if (age[idx] >= 1.4) alive++
        const i3 = idx * 3
        pos[i3] = at.x; pos[i3 + 1] = at.y; pos[i3 + 2] = at.z
        const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 1.2, sc = 0.4 + Math.random() * 0.6
        vel[i3] = Math.cos(a) * speed * sc
        vel[i3 + 1] = (Math.sin(a) * speed * 0.8 + e) * sc
        vel[i3 + 2] = (Math.random() - 0.5) * speed * sc
        age[idx] = 0
        size[idx] = 0.14 + Math.random() * 0.16
        alpha[idx] = 1
      }
      posAttr.needsUpdate = sizeAttr.needsUpdate = alphaAttr.needsUpdate = true
    },
    update(dt: number) {
      if (!alive) return
      const drag = Math.exp(-1.6 * dt)
      let any = false
      for (let i = 0; i < max; i++) {
        if (age[i] >= 1.4) continue
        age[i] += dt
        if (age[i] >= 1.4) { alpha[i] = 0; alive = Math.max(0, alive - 1); continue }
        any = true
        const i3 = i * 3
        vel[i3] *= drag; vel[i3 + 1] = vel[i3 + 1] * drag - 0.8 * dt; vel[i3 + 2] *= drag
        pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt
        alpha[i] = Math.max(0, 1 - age[i] / 1.4)
      }
      posAttr.needsUpdate = alphaAttr.needsUpdate = true
      if (!any) { alive = 0; points.visible = false }
    },
  }
}

// Pooled musical notes that float up and fade; zero per-burst material allocations and clean disposal.
export function noteBurst(colors: string[], max = 20) {
  const group = new THREE.Group()
  const texs = colors.map((c) => noteTex(c))
  const pool = Array.from({ length: max }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: texs[i % texs.length], transparent: true, depthWrite: false }))
    s.visible = false
    s.raycast = noopRaycast
    group.add(s)
    return { s, v: new THREE.Vector3(), age: 99 }
  })
  let cursor = 0, alive = 0
  return {
    group,
    fire(from: THREE.Vector3, n = 9) {
      for (let i = 0; i < n; i++) {
        const p = pool[cursor++ % max]
        if (p.age >= 2.4) alive++
        p.s.position.copy(from)
        p.s.scale.setScalar(0.32 + Math.random() * 0.22)
        p.v.set(-0.3 + Math.random() * 0.9, 1.1 + Math.random() * 0.9, (Math.random() - 0.5) * 0.6)
        p.age = -i * 0.09
        p.s.visible = p.age >= 0
        ;(p.s.material as THREE.SpriteMaterial).opacity = 1
      }
    },
    update(dt: number) {
      if (!alive) return
      let any = false
      for (let i = 0; i < max; i++) {
        const p = pool[i]
        if (p.age >= 2.4) continue
        p.age += dt
        if (p.age < 0) { p.s.visible = false; any = true; continue }
        if (p.age >= 2.4) { p.s.visible = false; alive = Math.max(0, alive - 1); continue }
        any = true
        p.s.visible = true
        p.s.position.addScaledVector(p.v, dt)
        p.s.position.x += Math.sin(p.age * 5 + i) * 0.36 * dt
        ;(p.s.material as THREE.SpriteMaterial).opacity = 1 - p.age / 2.4
      }
      if (!any) alive = 0
    },
  }
}
