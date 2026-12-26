/** Where the picnic blanket ends: its fringe, and the grass that leans over it. */
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial } from 'three'
import { noise2, scatter, smooth } from './noise'

const BLADES = 7000
const DAISIES = 26

/** Collects loose triangles, each corner with its own colour, all lit as if facing `up`. */
class Patch {
  private position: number[] = []
  private normal: number[] = []
  private color: number[] = []

  corner(x: number, y: number, z: number, c: Color, up: [number, number, number] = [0, 1, 0]): void {
    this.position.push(x, y, z)
    this.normal.push(...up)
    this.color.push(c.r, c.g, c.b)
  }
  mesh(castShadow: boolean): Mesh {
    const g = new BufferGeometry()
    for (const [name, values] of [['position', this.position], ['normal', this.normal], ['color', this.color]] as const) {
      g.setAttribute(name, new BufferAttribute(new Float32Array(values), 3))
    }
    // Nobody can get round to the far side, and lighting it properly would turn it dark.
    const mesh = new Mesh(g, new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }))
    mesh.castShadow = castShadow
    mesh.receiveShadow = true
    mesh.renderOrder = 2
    return mesh
  }
}

/** A point just outside the blanket: `t` runs around the edge and `out` is how far away. */
function beside(t: number, out: number, rx: number, rz: number): [number, number] {
  let along = t * 4 * (rx + rz)
  if (along < 2 * rx) return [along - rx, -rz - out]
  if ((along -= 2 * rx) < 2 * rx) return [along - rx, rz + out]
  if ((along -= 2 * rx) < 2 * rz) return [-rx - out, along - rz]
  return [rx + out, along - 2 * rz - rz]
}

export function blanketEdge(rx: number, rz: number): Group {
  const group = new Group()
  const grass = new Patch()
  const [root, lush, dry] = [new Color('#1c3a0c'), new Color('#4c8a26'), new Color('#93a83c')]
  const [tip, middle] = [new Color(), new Color()]
  for (let i = 0; i < BLADES; i++) {
    // Thickest right against the blanket, thinning out into the painted lawn.
    const [x, z] = beside(scatter(i, 1), 0.05 + scatter(i, 2) ** 1.7 * 2.4, rx, rz)
    const patch = noise2(x * 0.9 + 40, z * 0.9 + 40)
    const tall = (0.13 + scatter(i, 3) * 0.17) * (0.7 + patch * 0.6)
    const wide = 0.012 + scatter(i, 4) * 0.012
    // Blades face the player, give or take, and bend wherever they like.
    const face = (scatter(i, 5) - 0.5) * 1.5
    const [wx, wz] = [Math.cos(face) * wide, Math.sin(face) * wide]
    const [bx, bz] = [(scatter(i, 6) - 0.5) * tall * 1.3, (scatter(i, 7) - 0.6) * tall * 0.9]
    tip.lerpColors(lush, dry, smooth(0.45, 0.95, patch * 0.6 + scatter(i, 8) * 0.5)).multiplyScalar(0.8 + scatter(i, 9) * 0.5)
    middle.lerpColors(root, tip, 0.6)
    const [mx, my, mz] = [x + bx * 0.3, tall * 0.6 - 0.05, z + bz * 0.3]
    grass.corner(x - wx, -0.05, z - wz, root)
    grass.corner(x + wx, -0.05, z + wz, root)
    grass.corner(mx + wx * 0.8, my, mz + wz * 0.8, middle)
    grass.corner(x - wx, -0.05, z - wz, root)
    grass.corner(mx + wx * 0.8, my, mz + wz * 0.8, middle)
    grass.corner(mx - wx * 0.8, my, mz - wz * 0.8, middle)
    grass.corner(mx - wx * 0.8, my, mz - wz * 0.8, middle)
    grass.corner(mx + wx * 0.8, my, mz + wz * 0.8, middle)
    grass.corner(x + bx, tall - 0.05, z + bz, tip)
  }
  group.add(grass.mesh(false))

  const flowers = new Patch()
  const [white, shade, yolk, stem] = [new Color('#fbf9f0'), new Color('#cfd2c4'), new Color('#efb521'), new Color('#3f7421')]
  for (let i = 0; i < DAISIES; i++) {
    const [x, z] = beside(scatter(i, 11), 0.25 + scatter(i, 12) * 1.9, rx, rz)
    const y = 0.14 + scatter(i, 13) * 0.12
    const size = 0.075 + scatter(i, 14) * 0.03
    const [lx, lz] = [(scatter(i, 15) - 0.5) * 0.3, 0.1 + scatter(i, 16) * 0.3]
    // The head tips a little; `lift` is how high a point on it is.
    const at = (a: number, r: number, lift = 0): [number, number, number] => [x + Math.cos(a) * r, y + lift - (Math.cos(a) * lx + Math.sin(a) * lz) * r, z + Math.sin(a) * r]
    const petals = 13
    for (let p = 0; p < petals; p++) {
      const a = (p / petals) * Math.PI * 2 + i
      const ring: [[number, number, number], Color][] = [
        [at(a, size * 0.2), shade], [at(a + 0.2, size * 0.75, 0.006), white], [at(a + 0.09, size), white], [at(a - 0.09, size), white], [at(a - 0.2, size * 0.75, 0.006), white],
      ]
      for (let k = 1; k < ring.length - 1; k++) for (const [point, c] of [ring[0]!, ring[k]!, ring[k + 1]!]) flowers.corner(...point, c)
      const b = ((p + 1) / petals) * Math.PI * 2 + i
      flowers.corner(...at(0, 0, 0.03), yolk)
      flowers.corner(...at(b, size * 0.32, 0.01), yolk)
      flowers.corner(...at(a, size * 0.32, 0.01), yolk)
    }
    flowers.corner(x - 0.008, -0.05, z, stem)
    flowers.corner(x + 0.008, -0.05, z, stem)
    flowers.corner(x, y - 0.005, z, stem)
  }
  group.add(flowers.mesh(true))

  // Knotted cotton along the two short sides.
  const fringe = new Patch()
  const [cotton, frayed] = [new Color('#f3ecdc'), new Color('#cdbfa4')]
  const tassels = Math.round(rz * 13)
  for (const side of [-1, 1]) {
    for (let i = 0; i < tassels; i++) {
      const z = -rz + 0.35 + ((i + 0.5) / tassels) * (rz * 2 - 0.7)
      for (let s = 0; s < 4; s++) {
        const n = i * 4 + s
        const spread = (s - 1.5) * 0.026 + (scatter(n, side + 21) - 0.5) * 0.05
        const long = 0.2 + scatter(n, side + 23) * 0.1
        const [from, to] = [side * (rx - 0.02), side * (rx + long)]
        const [z0, z1] = [z + (s - 1.5) * 0.006, z + spread]
        const corners: [number, number, number, Color][] = [
          [from, -0.004, z0 - 0.009, cotton], [from, -0.004, z0 + 0.009, cotton], [to, -0.036, z1 + 0.006, frayed], [to, -0.036, z1 - 0.006, frayed],
        ]
        for (const k of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) fringe.corner(...corners[k]!)
      }
    }
  }
  group.add(fringe.mesh(true))
  return group
}
