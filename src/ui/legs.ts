/** What holds the table up. */
import { CylinderGeometry, LatheGeometry, Mesh, Vector2 } from 'three'
import type { BufferGeometry, Material } from 'three'
import type { Finish } from './settings'

/** A leg from the floor (0) to the table top (1), as [how high, how wide]. Widths are in table units. */
type Profile = readonly (readonly [number, number])[]

export interface Legs {
  /** Round legs are turned on a lathe; square ones just taper. */
  shape: 'square' | Profile
  material: Finish<Material>
  /** Where they stand, from the middle (0) to the edge (1). The front two show on either side of your hand. */
  at: [number, number]
}

/** Heavy, with a bulb below the top and a ball for a foot. */
export const BULBOUS: Profile = [
  [0, 0.17], [0.02, 0.26], [0.055, 0.29], [0.09, 0.25], [0.11, 0.15], [0.13, 0.14], [0.145, 0.21], [0.165, 0.21], [0.18, 0.15],
  [0.4, 0.21], [0.6, 0.29], [0.68, 0.34], [0.74, 0.31], [0.785, 0.19], [0.8, 0.18], [0.815, 0.27], [0.84, 0.27], [0.855, 0.3], [1, 0.3],
]
/** Straight and slim, with a wide collar and foot. */
export const COLUMN: Profile = [
  [0, 0.34], [0.02, 0.34], [0.035, 0.28], [0.05, 0.17], [0.075, 0.14], [0.8, 0.14], [0.82, 0.2], [0.84, 0.2], [0.86, 0.15], [0.94, 0.17], [0.97, 0.3], [1, 0.32],
]
/** Waisted, on a small ball, as in a palace. */
export const PALACE: Profile = [
  [0, 0.12], [0.015, 0.2], [0.045, 0.235], [0.075, 0.2], [0.09, 0.11], [0.105, 0.1], [0.12, 0.16], [0.135, 0.16], [0.15, 0.115],
  [0.45, 0.17], [0.66, 0.24], [0.69, 0.33], [0.72, 0.33], [0.74, 0.2], [0.78, 0.22], [0.86, 0.36], [0.93, 0.4], [1, 0.4],
]

/** Four legs under a top that reaches `rx` and `rz` from its middle and is `thickness` deep. */
export function buildLegs({ shape, material, at }: Legs, rx: number, rz: number, thickness: number, height: number): Mesh[] {
  const length = height - thickness + 0.02
  const shared = material()
  return [-1, 1].flatMap((sx) => [-1, 1].map((sz) => {
    const leg: BufferGeometry = shape === 'square'
      ? new CylinderGeometry(0.42, 0.24, length, 4).rotateY(Math.PI / 4).translate(0, length / 2, 0)
      : new LatheGeometry(shape.map(([y, r]) => new Vector2(r, y * length)), 28)
    // Textures are measured in table units, and the grain of wood runs along x: here, up the leg.
    const uv = leg.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * length, uv.getX(i) * 1.6)
    const mesh = new Mesh(leg, shared)
    mesh.position.set(sx * rx * at[0], -height, sz * rz * at[1])
    mesh.castShadow = mesh.receiveShadow = true
    mesh.renderOrder = 3
    return mesh
  }))
}
