// The 3D night behind the monitor: a set (snow and lights, or Miku's stage) and a figure who reacts
// when CI or a deploy finishes, follows the mouse, and laughs when clicked. It pauses whenever the
// tab or canvas is hidden, handles WebGL context loss, and draws one still frame under reduced motion.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Reaction } from './reaction'
import { DURATION, type Act } from './pose'
import { createDirector } from './director'
import { createPhysics } from './physics'
import { damp, pointScale } from './kit'
import { buildProps } from './props'
import { buildJmc } from './jmc'
import { buildMiku } from './miku'
import { buildChristmas } from './christmas'
import { buildMikuStage } from './mikuStage'

export type Look = { yaw: number; pitch: number }
export type Figure = { group: THREE.Group; update(t: number, dt: number, look: Look, gait: number): void; react(r: Act, strength?: number): void; head(): THREE.Vector3 }
export type Set = { group: THREE.Group; hit: THREE.Object3D[]; update(t: number, dt: number): void; react(r: Reaction): void; poke(o: THREE.Object3D | null, at: THREE.Vector3): void }
export type World = { react(r: Reaction): void; dispose(): void }
export type Hooks = { onPoke(x: number, y: number): void; onSong(act: 'carol' | 'perform', x: number, y: number): void; onSongStop(): void; onSfx(name: 'poke-jmc' | 'poke-miku' | 'pop' | 'pat'): void }

export function startWorld(canvas: HTMLCanvasElement, theme: string, hooks: Hooks): World {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'default' })
  const dpr = Math.min(devicePixelRatio, innerWidth * innerHeight > 2_000_000 ? 1.25 : 1.5); renderer.setPixelRatio(dpr)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  const scene = new THREE.Scene()
  // Soft image-based light is what makes the shapes read as round; dispose RoomEnvironment right after baking.
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const env = pmrem.fromScene(room, 0.04).texture
  room.dispose()
  pmrem.dispose()
  scene.environment = env
  scene.environmentIntensity = 0.55

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)
  camera.position.set(0, 0.4, 14)

  const miku = theme === 'miku'
  const set: Set = miku ? buildMikuStage() : buildChristmas()
  const fig: Figure = miku ? buildMiku() : buildJmc()
  const rim = new THREE.DirectionalLight(miku ? 0x86cecb : 0x8fb4ff, 3)
  rim.position.set(-5, 4, -6)
  rim.target = fig.group
  scene.add(set.group, fig.group, rim)
  const props = buildProps(theme)
  for (const p of props) scene.add(p.obj)
  const physics = createPhysics(props.map((p) => ({ name: p.name, radius: p.radius, mass: p.mass })))
  const director = createDirector({ idleActs: miku ? ['dance', 'sing'] : ['sing', 'peek'], song: miku ? undefined : 'carol' })
  let singUntil = -1
  const screen = (v: THREE.Vector3) => { const p = v.project(camera); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h] as const }
  let ground = 0, s = 1

  let w = 0, h = 0, unit = 0.01, visible = true, contextLost = false
  let raf = 0, t = 0, gait = 0, last = 0
  let headX = 0, headY = 0
  const draw = () => { if (visible && !contextLost) renderer.render(scene, camera) }

  function syncLoop() {
    cancelAnimationFrame(raf)
    raf = 0
    if (!document.hidden && visible && !still && !contextLost) {
      last = 0
      raf = requestAnimationFrame(loop)
    }
  }

  // He leans in from the right edge, sized to the strip of night the slab leaves open.
  function fit() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight
    visible = cw > 0 && ch > 0
    if (!visible) { syncLoop(); return }
    if (cw !== w || ch !== h) {
      w = cw; h = ch
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      // Match Three.js PointsMaterial perspective scaling (drawingBufferHeight * 0.5 / tan(fov/2)).
      pointScale.value = (h * renderer.getPixelRatio() * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    }
    unit = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z) / h
    const slab = document.querySelector('.app')?.getBoundingClientRect().right ?? 0
    const strip = Math.max(120, w - slab)
    // A desk-toy size: about a quarter of the window's height, and never wider than the strip.
    const tall = Math.min(h * 0.3, 300, (strip - 30) * 1.35) * unit
    s = tall / 3.9
    fig.group.scale.setScalar(s)
    const toWorldX = (px: number) => (px - w / 2) * unit
    // Home is close to the panel's edge; he can walk the snow out to the window's right edge.
    const minX = toWorldX(slab + 18) + 1.3 * s, maxX = toWorldX(w - 12) - 1.3 * s
    ground = camera.position.y - (h / 2) * unit + 0.35
    fig.group.position.y = ground
    // Props only come out when there is room to walk between them.
    const roomy = maxX - minX > 4 * s
    const propZ = -0.55 * s
    const spots = props.map((p) => {
      p.obj.visible = roomy
      p.obj.scale.setScalar(s)
      const px = minX + 1.6 * s + p.frac * (maxX - minX - 1.2 * s)
      p.obj.position.set(px, ground, propZ)
      return { name: p.name, x: px, act: p.act, gap: p.gap }
    })
    director.layout(minX, maxX, s, roomy ? spots : [])
    physics.layout(minX, maxX, s, spots.map((sp) => ({ name: sp.name, x: sp.x, z: propZ, active: roomy })))
    fig.group.position.set(physics.fig.x, ground + physics.fig.y, physics.fig.z)
    set.group.position.x = toWorldX(slab + strip / 2)
    set.group.scale.setScalar(THREE.MathUtils.clamp(s * 1.6, 0.5, 0.72))
    fig.group.updateMatrixWorld(true)
    const [ihx, ihy] = screen(fig.head()); headX = ihx; headY = ihy
    if (still) draw()
    else if (!raf) syncLoop()
  }
  fit()
  addEventListener('resize', fit)
  const ro = new ResizeObserver(fit), app = document.querySelector('.app')
  if (app) ro.observe(app)

  // He watches the mouse anywhere on the page; clicks only reach the scene outside the panel.
  const look: Look = { yaw: 0, pitch: 0 }, ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
  const scratchHit = new THREE.Vector3(), scratchAt = new THREE.Vector3()
  ray.camera = camera
  let lastPickAt = 0

  function pick(e: MouseEvent): THREE.Intersection | undefined {
    ndc.set((e.clientX / w) * 2 - 1, -(e.clientY / h) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const targets: THREE.Object3D[] = [fig.group, ...set.hit]
    for (const p of props) if (p.obj.visible) targets.push(p.obj)
    return ray.intersectObjects(targets, true).find((i) => !(i.object instanceof THREE.Sprite))
  }

  function aim(e: PointerEvent) {
    if (!visible) return
    look.yaw = THREE.MathUtils.clamp(Math.atan2(e.clientX - headX, 900), -0.75, 0.5)
    look.pitch = THREE.MathUtils.clamp(Math.atan2(e.clientY - headY, 1100), -0.3, 0.35)
    if (e.target === canvas) {
      const now = performance.now()
      if (now - lastPickAt >= 80) {
        lastPickAt = now
        canvas.style.cursor = pick(e) ? 'pointer' : 'default'
      }
    }
  }

  let lastPoke = -9, combo = 0
  function click(e: MouseEvent) {
    if (!visible) return
    const hit = pick(e)
    let inFig = false
    hit?.object.traverseAncestors((a) => { if (a === fig.group) inFig = true })
    if (inFig) {
      combo = t - lastPoke < 1.6 ? Math.min(combo + 1, 3) : 1
      lastPoke = t
      if (t >= singUntil) fig.react('poke', combo)
      physics.hopFigure(4.8 + combo * 1.1)
      hooks.onSfx(miku ? 'poke-miku' : 'poke-jmc')
      const [px, py] = screen(fig.head())
      hooks.onPoke(px, py)
    } else {
      const prop = props.find((p) => { let on = false; hit?.object.traverseAncestors((a) => { if (a === p.obj) on = true }); return on })
      let onSet = false
      if (hit && set.hit.includes(hit.object)) onSet = true
      hit?.object.traverseAncestors((a) => { if (set.hit.includes(a)) onSet = true })
      if (prop) {
        physics.nudgeProp(prop.name, prop.obj.position.x - physics.fig.x, 0.85)
        director.visit(prop.name)
      }
      else if (!miku && onSet && t >= singUntil) { director.perform('carol'); set.poke(hit!.object, hit!.point) }
      else {
        // A click low on the night is a place on the snow: walk there.
        const onPlane = ray.ray.intersectPlane(groundPlane, scratchHit)
        if (onPlane && onPlane.y < ground + 2.2 * s) {
          // Never stop inside a prop: stand beside it instead.
          const near = props.find((p) => p.obj.visible && Math.abs(p.obj.position.x - onPlane.x) < p.gap * s)
          director.goTo(near ? near.obj.position.x - near.gap * s : onPlane.x)
        }
        const at = hit ? hit.point : ray.ray.at(14 - 2, scratchAt)
        set.poke(hit ? hit.object : null, at)
      }
    }
    if (still) draw()
  }
  addEventListener('pointermove', aim, { passive: true })
  canvas.addEventListener('click', click)

  function onContextLost(e: Event) { e.preventDefault(); contextLost = true; syncLoop() }
  function onContextRestored() { contextLost = false; fit(); syncLoop() }
  canvas.addEventListener('webglcontextlost', onContextLost)
  canvas.addEventListener('webglcontextrestored', onContextRestored)

  const figShadow = fig.group.children.find((c) => c.userData.shadow) as THREE.Mesh | undefined
  const propShadows = props.map((p) => p.obj.children.find((c) => c.userData.shadow) as THREE.Mesh | undefined)
  function pinShadow(sh: THREE.Mesh | undefined, y: number, tiltZ = 0) {
    if (!sh) return
    const h = Math.max(0, y / Math.max(s, 0.001))
    const fade = Math.max(0.25, 1 - h * 0.28)
    sh.position.y = 0.015 - h
    sh.rotation.z = -tiltZ
    sh.scale.setScalar(fade)
    ;(sh.material as THREE.MeshBasicMaterial).opacity = (sh.userData.baseOpacity ?? 0.85) * fade
  }

  function loop(n: number) {
    raf = requestAnimationFrame(loop)
    // Cap at ~60fps on 120Hz+ displays to keep frame pacing steady; render immediately on first tick.
    if (last && n - last < 14) return
    const dt = last ? Math.min((n - last) / 1000, 0.05) : 1 / 60
    last = n
    t += dt
    const st = director.step(t, dt)
    const phys = physics.step(dt, st.x, st.gait > 0)
    // Only sync director position when a collision actually pushed the figure
    if (phys.pushed) director.x = physics.fig.x
    gait += (st.gait - gait) * damp(8, dt)
    fig.group.position.set(physics.fig.x, ground + physics.fig.y, physics.fig.z)
    // Squash-and-stretch on jump/landing
    const sq = physics.fig.squash
    fig.group.scale.set(s * (1 + sq * 0.45), s * (1 - sq * 0.5), s * (1 + sq * 0.45))
    pinShadow(figShadow, physics.fig.y)
    // Walking turns him side-on; using a prop turns him partly toward it; otherwise he faces out.
    const turn = st.gait ? st.facing * 1.15 : st.facing ? st.facing * 0.6 : -0.18
    fig.group.rotation.y += (turn - fig.group.rotation.y) * damp(6, dt)
    if (phys.figLanded > 0.35) {
      set.poke(null, scratchAt.set(physics.fig.x, ground + 0.1 * s, physics.fig.z))
    }
    for (const c of phys.collisions) {
      set.poke(null, scratchAt.set(c.x, ground + c.y, c.z))
    }
    if (st.act) {
      fig.react(st.act)
      if (st.act === 'dance') physics.hopFigure(5.5)
      const usedProp = props.find((p) => p.act === st.act && Math.abs(p.obj.position.x - physics.fig.x) < 3.0 * s)
      if (usedProp) {
        physics.nudgeProp(usedProp.name, usedProp.obj.position.x - physics.fig.x, st.act === 'shake' ? 0.95 : 0.6)
        const sound = usedProp.use()
        if (sound) hooks.onSfx(sound)
      }
      if (st.act === 'carol' || st.act === 'perform') {
        singUntil = t + DURATION[st.act]
        const [px, py] = screen(fig.head())
        hooks.onSong(st.act, px, py)
      }
    }
    for (let i = 0; i < props.length; i++) {
      const p = props[i], pb = physics.props[i]
      if (pb.active) {
        p.obj.position.set(pb.x, ground + pb.y, pb.z)
        p.obj.rotation.z = pb.tiltZ
        const psq = pb.squash
        p.obj.scale.set(s * (1 + psq * 0.4), s * (1 - psq * 0.45), s * (1 + psq * 0.4))
        pinShadow(propShadows[i], pb.y, pb.tiltZ)
      }
      p.update(t, dt)
    }
    set.update(t, dt); fig.update(t, dt, { yaw: look.yaw * (1 - gait), pitch: look.pitch * (1 - gait) }, gait)
    const [hx, hy] = screen(fig.head()); headX = hx; headY = hy
    draw()
  }

  if (still) { set.update(0, 0); fig.update(0, 0, look, 0); draw() } else syncLoop()
  document.addEventListener('visibilitychange', syncLoop)
  let lastWallReact = -9
  function onSlabDrag(e: Event) {
    if (still || !visible) return
    const { delta, phase, clamped } = (e as CustomEvent<{ delta: number; phase: 'move' | 'end'; clamped: boolean }>).detail
    if (phase === 'move' && delta > 0) {
      // Extending the panel pushes the figure & props rightward with real momentum
      const push = Math.min(4.2, delta * 0.12) * s
      physics.fig.vx = Math.max(physics.fig.vx, push)
      for (const p of physics.props) {
        if (p.active) { p.vx = Math.max(p.vx, push * 0.7); p.angVelZ -= Math.min(2.2, delta * 0.06) }
      }
      if (t - lastWallReact > 1.1 && (delta >= 6 || clamped)) {
        lastWallReact = t
        if (t >= singUntil) fig.react(clamped ? 'worry' : 'glance')
        physics.hopFigure(clamped ? 4.4 : 3.2)
        if (clamped) hooks.onSfx(miku ? 'poke-miku' : 'poke-jmc')
        set.poke(null, scratchAt.set(physics.fig.x - 0.6 * s, ground + 0.4 * s, physics.fig.z))
      }
    } else if (phase === 'end' && delta < -60) {
      // Pulling the panel back gives them more stage room — relieved hop!
      if (t >= singUntil) fig.react('relief')
      physics.hopFigure(4.6)
    }
  }
  addEventListener('deploy-monitor:slab-drag', onSlabDrag)

  return {
    react(r) {
      if (still) return
      // Small reactions wait out a song; a big moment stops it.
      if (t < singUntil) { if (r === 'nod' || r === 'glance' || r === 'poke') return; singUntil = -1; hooks.onSongStop() }
      fig.react(r); set.react(r)
      if (r === 'cheer' || r === 'relief') physics.hopFigure(r === 'cheer' ? 6.8 : 4.2)
      // A deploy starting sends him back to the panel to watch; other reactions play where he stands.
      if (r === 'watch') director.home()
      else director.pause(t, DURATION[r])
    },
    dispose() {
      cancelAnimationFrame(raf)
      removeEventListener('resize', fit)
      removeEventListener('pointermove', aim)
      canvas.removeEventListener('click', click)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      ro.disconnect()
      document.removeEventListener('visibilitychange', syncLoop)
      removeEventListener('deploy-monitor:slab-drag', onSlabDrag)
      const seenGeo = new globalThis.Set<THREE.BufferGeometry>()
      const seenMat = new globalThis.Set<THREE.Material>()
      const seenTex = new globalThis.Set<THREE.Texture>()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (o instanceof THREE.InstancedMesh) o.dispose()
        if (m.geometry && !seenGeo.has(m.geometry)) { seenGeo.add(m.geometry); m.geometry.dispose() }
        for (const mt of ([] as THREE.Material[]).concat(m.material || [])) {
          if (!mt || mt.userData?.shared || seenMat.has(mt)) continue
          seenMat.add(mt)
          const map = (mt as THREE.MeshStandardMaterial).map
          if (map && !map.userData?.shared && !seenTex.has(map)) { seenTex.add(map); map.dispose() }
          mt.dispose()
        }
      })
      env.dispose()
      renderer.dispose()
    },
  }
}
