// The toy look both figures share: flat three-step shading and a navy outline, the same navy that
// rules the tickets in the panel, so the figure reads as part of the page rather than a realistic bust.
import * as THREE from 'three'

let ramp: THREE.DataTexture | null = null
function gradient() {
  if (ramp) return ramp
  ramp = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat)
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter
  ramp.needsUpdate = true
  ramp.userData.shared = true
  return ramp
}
export const toon = (color: number, o: THREE.MeshToonMaterialParameters = {}) => new THREE.MeshToonMaterial({ color, gradientMap: gradient(), ...o })

const LINE = new THREE.MeshBasicMaterial({ color: 0x0d1b3d, side: THREE.BackSide })
LINE.userData.shared = true
const noopRaycast = () => {}

// Inverted-hull outline: the same shape a little larger, drawn from behind in navy.
export function inked<T extends THREE.Mesh>(m: T, w = 0.045, line: THREE.Material = LINE): T {
  m.geometry.computeBoundingSphere()
  const r = m.geometry.boundingSphere!.radius || 1
  const o = new THREE.Mesh(m.geometry, line)
  o.scale.setScalar(1 + w / r)
  o.userData.outline = true
  o.raycast = noopRaycast
  m.add(o)
  return m
}
export const lineMat = (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
