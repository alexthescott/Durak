import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { COLORS } from './art'

export const CARD_W = 1
export const CARD_H = 1.4
/** Thicker than a real card, so stacks have visible height from across the table. */
export const CARD_T = 0.016

function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape()
  const x = w / 2
  const y = h / 2
  s.moveTo(-x + r, -y)
  s.lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false)
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false)
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false)
  return s
}

/** Faces +z with its top towards +y. Material groups: front, back, edge. */
export function cardGeometry(): BufferGeometry {
  const shape = roundedRect(CARD_W, CARD_H, 0.066)
  const cap = () => {
    const g = new ShapeGeometry(shape, 6).toNonIndexed()
    const uv = g.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / CARD_W + 0.5, uv.getY(i) / CARD_H + 0.5)
    return g
  }
  const front = cap().translate(0, 0, CARD_T / 2)
  const back = cap().rotateY(Math.PI).translate(0, 0, -CARD_T / 2)

  const solid = new ExtrudeGeometry(shape, { depth: CARD_T, bevelEnabled: false, curveSegments: 6 })
  solid.translate(0, 0, -CARD_T / 2)
  const { start, count } = solid.groups[1]!
  const edge = new BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) {
    const a = solid.getAttribute(name)
    const part = (a.array as Float32Array).slice(start * a.itemSize, (start + count) * a.itemSize)
    edge.setAttribute(name, new BufferAttribute(part, a.itemSize))
  }
  return mergeGeometries([front, back, edge], true)
}

/** A flat rounded frame that sits under a card to mark it as a target. */
export function outlineGeometry(): ShapeGeometry {
  return new ShapeGeometry(roundedRect(CARD_W + 0.14, CARD_H + 0.14, 0.12), 6)
}

/** A tube along `points` whose radius runs from `r0` to `r1`. */
function horn(points: Vector3[], r0: number, r1: number): BufferGeometry {
  const curve = new CatmullRomCurve3(points)
  const segments = 28
  const sides = 18
  const frames = curve.computeFrenetFrames(segments)
  const position: number[] = []
  const index: number[] = []
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const c = curve.getPointAt(t)
    const r = r0 + (r1 - r0) * t ** 0.8
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2
      const p = c
        .clone()
        .addScaledVector(frames.normals[i]!, Math.cos(a) * r)
        .addScaledVector(frames.binormals[i]!, Math.sin(a) * r)
      position.push(p.x, p.y, p.z)
      if (i < segments && j < sides) {
        const k = i * (sides + 1) + j
        index.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** The fool's cap that lands on the table when someone becomes the durak. Stands on y = 0. */
export function foolsCap(): Group {
  const cap = new Group()
  const cloth = (color: string) =>
    new MeshPhysicalMaterial({ color, roughness: 0.75, sheen: 0.35, sheenRoughness: 0.4, sheenColor: color, side: 2 })
  const brass = new MeshStandardMaterial({ color: COLORS.brass, metalness: 1, roughness: 0.28 })
  const add = (g: BufferGeometry, m: MeshPhysicalMaterial | MeshStandardMaterial, at?: Vector3) => {
    const mesh = new Mesh(g, m)
    if (at) mesh.position.copy(at)
    mesh.castShadow = mesh.receiveShadow = true
    cap.add(mesh)
  }
  const colors = [COLORS.periwinkle, COLORS.red, COLORS.lavender]
  colors.forEach((color, i) => {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2
    const out = (r: number, y: number) => new Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
    add(horn([out(0.24, 0.1), out(0.32, 0.65), out(0.68, 1.12), out(1.12, 1.02), out(1.3, 0.62)], 0.42, 0.07), cloth(color))
    add(new SphereGeometry(0.13, 20, 14), brass, out(1.32, 0.52))
  })
  add(new CylinderGeometry(0.6, 0.64, 0.26, 40), cloth(COLORS.lavender), new Vector3(0, 0.15, 0))
  add(new TorusGeometry(0.63, 0.035, 10, 48).rotateX(Math.PI / 2), brass, new Vector3(0, 0.05, 0))
  return cap
}
