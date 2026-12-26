/** Things people leave on the table. Each stands on y = 0, sized against a card one unit wide. */
import {
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from 'three'
import type { BufferGeometry, Material } from 'three'

type Point = [number, number]

function build(add: (part: (g: BufferGeometry, m: Material, at?: [number, number, number]) => Mesh) => void): Group {
  const group = new Group()
  add((g, m, at = [0, 0, 0]) => {
    const mesh = new Mesh(g, m)
    mesh.position.set(...at)
    // See-through things would cast solid black shadows.
    mesh.castShadow = !m.transparent
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  })
  return group
}

/** Spins an outline of [radius, height] points into a round object. */
const turned = (points: Point[], sides = 40) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides)
const shiny = (color: string, roughness = 0.35) =>
  new MeshPhysicalMaterial({ color, roughness, clearcoat: 0.5, clearcoatRoughness: 0.2, side: 2 })
const glass = () =>
  new MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.16, roughness: 0.05, clearcoat: 1, side: 2, depthWrite: false })
const metal = (color: string, roughness = 0.25) => new MeshStandardMaterial({ color, metalness: 1, roughness })

/** The same scatter every time, so props don't rearrange themselves. */
const scatter = (i: number, seed: number) => {
  const v = Math.sin(i * 91.7 + seed * 17.3) * 9431.17
  return v - Math.floor(v)
}

export const beer = () =>
  build((part) => {
    part(turned([[0, 0], [0.7, 0], [0.72, 0.02], [0.72, 0.035], [0.7, 0.055], [0, 0.055]], 56), new MeshStandardMaterial({ color: '#b98d5a', roughness: 1 }))
    part(turned([[0, 0.12], [0.4, 0.12], [0.42, 1.08], [0, 1.08]]), new MeshPhysicalMaterial({ color: '#c96a00', roughness: 0.25, emissive: '#b34f00', emissiveIntensity: 0.6 }))
    part(turned([[0, 1.05], [0.42, 1.05], [0.46, 1.2], [0.4, 1.32], [0.2, 1.36], [0, 1.34]]), new MeshStandardMaterial({ color: '#fff3da', roughness: 1 }))
    part(turned([[0, 0.05], [0.46, 0.05], [0.48, 0.12], [0.48, 1.26], [0.45, 1.26]]), glass())
    part(new TorusGeometry(0.3, 0.07, 12, 32, Math.PI), glass(), [0.46, 0.66, 0]).rotation.z = -Math.PI / 2
  })

export const peanuts = () =>
  build((part) => {
    part(turned([[0, 0.02], [0.34, 0.02], [0.62, 0.3], [0.58, 0.32], [0.32, 0.08], [0, 0.08]]), shiny('#2b1a12'))
    const shell = new MeshStandardMaterial({ color: '#c8935a', roughness: 1 })
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4
      const r = Math.sqrt(i / 26) * 0.44
      const nut = part(new SphereGeometry(0.085, 12, 8), shell, [Math.cos(a) * r, 0.27 + scatter(i, 1) * 0.08 - r * 0.1, Math.sin(a) * r])
      nut.scale.set(1.7, 1, 1)
      nut.rotation.set(scatter(i, 2), scatter(i, 3) * 6, scatter(i, 4))
    }
  })

export const apple = () =>
  build((part) => {
    part(turned([[0, 0.1], [0.12, 0.03], [0.3, 0.06], [0.45, 0.3], [0.47, 0.5], [0.36, 0.72], [0.18, 0.78], [0, 0.66]]), shiny('#b3202a', 0.3))
    part(new CylinderGeometry(0.018, 0.026, 0.26, 8), new MeshStandardMaterial({ color: '#4a2d16', roughness: 1 }), [0.02, 0.8, 0]).rotation.z = -0.25
    const leaf = part(new SphereGeometry(0.15, 16, 8), new MeshStandardMaterial({ color: '#4f8a2b', roughness: 0.7 }), [0.18, 0.88, 0])
    leaf.scale.set(1, 0.14, 0.5)
    leaf.rotation.z = 0.35
  })

export const watermelon = () =>
  build((part) => {
    const wedge = (r: number, depth: number, color: string, z: number, y: number) => {
      const s = new Shape()
      s.absarc(0, 0, r, Math.PI, Math.PI * 2, false)
      s.closePath()
      part(new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 40 }), shiny(color, 0.55), [0, y, z])
    }
    wedge(1, 0.3, '#2f6b2a', 0, 1)
    wedge(0.95, 0.31, '#e9efc9', -0.005, 1.002)
    wedge(0.87, 0.32, '#dd3b42', -0.01, 1.004)
    const seed = new MeshStandardMaterial({ color: '#1b1210', roughness: 0.4 })
    for (const [x, y] of [[-0.5, 0.75], [-0.22, 0.55], [0.1, 0.72], [0.38, 0.5], [0.55, 0.8], [-0.05, 0.35]] as Point[]) {
      part(new SphereGeometry(0.045, 10, 8), seed, [x, y, 0.31]).scale.set(0.7, 1.2, 0.4)
    }
  })

export const lemonade = () =>
  build((part) => {
    part(turned([[0, 0.06], [0.36, 0.06], [0.42, 0.95], [0, 0.95]]), new MeshPhysicalMaterial({ color: '#f3dc5a', roughness: 0.15, transparent: true, opacity: 0.85 }))
    part(turned([[0, 0], [0.38, 0], [0.47, 1.2], [0.44, 1.2]]), glass())
    const slice = part(new CylinderGeometry(0.27, 0.27, 0.06, 32), shiny('#f2cf2e'), [0.4, 1.16, 0])
    slice.rotation.set(0, 0.3, Math.PI / 2)
    const straw = part(new CylinderGeometry(0.035, 0.035, 1.5, 10), shiny('#d23a42'), [-0.12, 0.98, 0.05])
    straw.rotation.z = 0.22
  })

const porcelain = () => shiny('#f4f2ec', 0.25)
const cobalt = () => shiny('#2448a8', 0.3)

export const tea = () =>
  build((part) => {
    part(turned([[0, 0.03], [0.4, 0.03], [0.82, 0.14], [0.84, 0.18], [0.4, 0.08], [0, 0.08]]), porcelain())
    part(new TorusGeometry(0.74, 0.022, 8, 48).rotateX(Math.PI / 2), cobalt(), [0, 0.158, 0])
    part(turned([[0, 0.08], [0.24, 0.08], [0.28, 0.14], [0.46, 0.38], [0.52, 0.68], [0.49, 0.68], [0.42, 0.4], [0, 0.2]]), porcelain())
    part(turned([[0.43, 0.3], [0.48, 0.38], [0.515, 0.5], [0.49, 0.5]]), cobalt())
    part(new CylinderGeometry(0.485, 0.47, 0.03, 40), shiny('#8a3a12', 0.1), [0, 0.57, 0])
    part(new TorusGeometry(0.17, 0.04, 10, 28), porcelain(), [0.6, 0.44, 0])
  })

/** Sushki: small, hard, ring-shaped tea bread. */
export const sushki = () =>
  build((part) => {
    part(turned([[0, 0.02], [0.4, 0.02], [0.78, 0.26], [0.75, 0.3], [0.38, 0.08], [0, 0.08]]), porcelain())
    part(new TorusGeometry(0.765, 0.025, 8, 48).rotateX(Math.PI / 2), cobalt(), [0, 0.28, 0])
    const crust = shiny('#c98a3e', 0.4)
    for (let i = 0; i < 13; i++) {
      const ring = part(new TorusGeometry(0.17, 0.066, 12, 26), crust, [
        Math.cos(i * 2.4) * (i < 8 ? 0.42 : 0.2), 0.24 + (i < 8 ? 0 : 0.14) + scatter(i, 5) * 0.05, Math.sin(i * 2.4) * (i < 8 ? 0.42 : 0.2),
      ])
      ring.rotation.set(Math.PI / 2 + (scatter(i, 6) - 0.5) * 0.9, (scatter(i, 7) - 0.5) * 0.9, 0)
    }
  })

export const candelabra = () =>
  build((part) => {
    const gold = metal('#d9a441')
    const wax = new MeshStandardMaterial({ color: '#f5ead2', roughness: 0.6, emissive: '#7a4a18', emissiveIntensity: 0.4 })
    const flame = new MeshStandardMaterial({ color: '#ffd98a', emissive: '#ffb347', emissiveIntensity: 5 })
    part(turned([[0, 0], [0.5, 0], [0.52, 0.06], [0.3, 0.14], [0.12, 0.26], [0.08, 0.5], [0.15, 0.62], [0.07, 0.74], [0.07, 1.1], [0, 1.1]]), gold)
    part(new TorusGeometry(0.52, 0.045, 12, 40, Math.PI), gold, [0, 1.15, 0]).rotation.z = Math.PI
    for (const [x, y] of [[-0.52, 1.12], [0, 1.12], [0.52, 1.12]] as Point[]) {
      part(turned([[0, 0], [0.1, 0.02], [0.19, 0.12], [0.16, 0.13], [0, 0.08]]), gold, [x, y, 0])
      part(new CylinderGeometry(0.075, 0.08, 0.55, 16), wax, [x, y + 0.36, 0])
      part(new SphereGeometry(0.055, 14, 12), flame, [x, y + 0.74, 0]).scale.set(1, 2.1, 1)
    }
  })

export const wine = () =>
  build((part) => {
    part(turned([[0, 0.72], [0.2, 0.74], [0.36, 0.95], [0.38, 1.1], [0, 1.1]]), new MeshPhysicalMaterial({ color: '#5e0716', roughness: 0.08, clearcoat: 1 }))
    part(turned([[0, 0.02], [0.36, 0.02], [0.34, 0.05], [0.05, 0.09], [0.04, 0.62], [0.2, 0.7], [0.38, 0.95], [0.4, 1.2], [0.34, 1.48], [0.32, 1.48]]), glass())
    part(new TorusGeometry(0.35, 0.02, 8, 40).rotateX(Math.PI / 2), metal('#d9a441'), [0, 0.03, 0])
  })

export const coins = () =>
  build((part) => {
    // Flat faces have little to mirror, so coins get some plain colour too.
    const gold = new MeshStandardMaterial({ color: '#e8b64e', metalness: 0.45, roughness: 0.4 })
    const coin = turned([[0, -0.018], [0.19, -0.018], [0.2, -0.027], [0.23, -0.027], [0.24, -0.018], [0.24, 0.018], [0.23, 0.027], [0.2, 0.027], [0.19, 0.018], [0, 0.018]], 36)
    for (let i = 0; i < 7; i++) {
      part(coin, gold, [scatter(i, 8) * 0.05, 0.03 + i * 0.058, scatter(i, 9) * 0.05])
    }
    for (const [x, z] of [[0.5, 0.25], [0.1, 0.52], [-0.45, 0.3]] as Point[]) part(coin, gold, [x, 0.03, z])
  })
