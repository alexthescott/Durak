import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Matrix3,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import type { Material, Object3D } from 'three'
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

const cardShape = roundedRect(CARD_W, CARD_H, 0.066)

/** One printed side, facing +z with its top towards +y. */
function cardFace(): BufferGeometry {
  const g = new ShapeGeometry(cardShape, 6).toNonIndexed()
  const uv = g.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / CARD_W + 0.5, uv.getY(i) / CARD_H + 0.5)
  return g
}

export const cardFrontGeometry = (): BufferGeometry => cardFace().translate(0, 0, CARD_T / 2)

/**
 * Everything but the front, which is the same for every card, so all 52 are drawn in one go. The
 * sides take their colour from a corner of the back's texture that the rounded card never shows.
 */
export function cardBodyGeometry(): BufferGeometry {
  const back = cardFace().rotateY(Math.PI).translate(0, 0, -CARD_T / 2)
  const solid = new ExtrudeGeometry(cardShape, { depth: CARD_T, bevelEnabled: false, curveSegments: 6 })
  solid.translate(0, 0, -CARD_T / 2)
  const { start, count } = solid.groups[1]!
  const edge = new BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) {
    const a = solid.getAttribute(name)
    const part = (a.array as Float32Array).slice(start * a.itemSize, (start + count) * a.itemSize)
    edge.setAttribute(name, new BufferAttribute(part, a.itemSize))
  }
  const uv = edge.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.004, 0.003)
  return mergeGeometries([back, edge])
}

const normalMatrix = new Matrix3()
/** Writes a list of `mesh`, where it is in the world, into `out`, with a place of its own for each corner of each triangle. */
function spread(mesh: Mesh, name: string, out: Float32Array, start: number): void {
  const { index } = mesh.geometry as BufferGeometry
  const from = mesh.geometry.getAttribute(name) as BufferAttribute | undefined
  // Whatever has no texture coordinates doesn't need them either, and what has no colours is white.
  if (!from) return
  // Moved first, because most points are in several triangles.
  const moved = from.clone()
  if (name === 'position') moved.applyMatrix4(mesh.matrixWorld)
  else if (name === 'normal') moved.applyNormalMatrix(normalMatrix.getNormalMatrix(mesh.matrixWorld))
  const { array, itemSize } = moved
  if (!index) return out.set(array, start * itemSize)
  const { array: order } = index
  for (let i = 0, o = start * itemSize; i < order.length; i++) {
    for (let c = 0, at = order[i]! * itemSize; c < itemSize; c++) out[o++] = array[at + c]!
  }
}

/**
 * Joins still objects that share a material into single meshes. Looks identical, and takes one
 * draw call per material instead of one per peanut.
 */
export function mergeStill(objects: Object3D[]): Mesh[] {
  const batches = new Map<string, Mesh[]>()
  for (const object of objects) {
    object.updateMatrixWorld(true)
    object.traverse((o) => {
      if (!(o instanceof Mesh)) return
      const material = o.material as Material
      // See-through parts are blended in order of distance, so each must stay its own object.
      const key = material.transparent ? o.uuid : material.uuid
      const batch = batches.get(key)
      if (batch) batch.push(o)
      else batches.set(key, [o])
    })
  }
  return [...batches.values()].map((parts) => {
    const like = parts[0]!
    const corners = ({ geometry }: Mesh) => (geometry.index ?? geometry.getAttribute('position')).count as number
    const total = parts.reduce((n, part) => n + corners(part), 0)
    const geometry = new BufferGeometry()
    const { vertexColors } = like.material as Material
    for (const name of new Set([...Object.keys(like.geometry.attributes), 'uv', ...(vertexColors ? ['color'] : [])])) {
      const itemSize = name === 'uv' ? 2 : 3
      const all = new Float32Array(total * itemSize).fill(name === 'color' ? 1 : 0)
      let start = 0
      for (const part of parts) {
        spread(part, name, all, start)
        start += corners(part)
      }
      geometry.setAttribute(name, new BufferAttribute(all, itemSize))
    }
    for (const part of parts) part.geometry.dispose()
    const mesh = new Mesh(geometry, like.material)
    mesh.castShadow = like.castShadow
    mesh.receiveShadow = like.receiveShadow
    mesh.renderOrder = like.renderOrder
    if ((like.material as Material).transparent) {
      // Sorting looks at an object's origin, so put it back in the middle of the object.
      const centre = like.getWorldPosition(new Vector3())
      mesh.geometry.translate(-centre.x, -centre.y, -centre.z)
      mesh.position.copy(centre)
    }
    return mesh
  })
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
