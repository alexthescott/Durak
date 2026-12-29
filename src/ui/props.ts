/** Things people leave on the table. Each stands on y = 0, sized against a card one unit wide. */
import {
  BoxGeometry,
  BufferAttribute,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  SplineCurve,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'
import type { BufferGeometry, Material } from 'three'
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Suit } from '../engine/cards'
import * as finish from './finishes'
import { glass, glazed, lightSpot, liquid, matte, metal, shadowSpot } from './finishes'
import { noise3, scatter, smooth } from './noise'
import { smallSurface } from './surfaces'

type Point = [number, number]
type Place = [number, number, number]
type Part = (g: BufferGeometry, m: Material, at?: Place, turn?: Place) => Mesh

const TURN = Math.PI * 2

function build(add: (part: Part) => void): Group {
  const group = new Group()
  add((g, m, at = [0, 0, 0], turn = [0, 0, 0]) => {
    const mesh = new Mesh(g, m)
    mesh.position.set(...at)
    mesh.rotation.set(...turn)
    // See-through things would cast solid black shadows.
    mesh.castShadow = !m.transparent
    mesh.receiveShadow = true
    // After the cards, before the table. Glass is blended over whatever lies flat beneath it.
    mesh.renderOrder = 1
    group.add(mesh)
    return mesh
  })
  return group
}

// --- Shapes -------------------------------------------------------------------------------------

/** Spins an outline of [radius, height] points into a round object. */
const turned = (points: Point[], sides = 48) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides)

/** Like `turned`, but through a smooth curve, and `press` can dent or bulge it at any angle. */
function thrown(
  points: Point[], sides: number, rows: number, press: (angle: number, r: number, y: number) => Point = (_, r, y) => [r, y],
): BufferGeometry {
  const curve = new SplineCurve(points.map(([r, y]) => new Vector2(r, y)))
  const p = new Vector2()
  const g = new ParametricGeometry((u, v, out) => {
    curve.getPointAt(Math.min(1, Math.max(0, v)), p)
    const [r, y] = press(u * TURN, Math.max(0.0005, p.x), p.y)
    out.set(Math.sin(u * TURN) * r, y, Math.cos(u * TURN) * r)
  }, sides, rows)
  // Where the outline meets the axis there is no width to work out a slope from.
  const normal = g.getAttribute('normal')
  const last = points.length - 1
  for (let i = 0; i <= sides; i++) {
    if (points[0]![0] === 0) normal.setXYZ(i, 0, -1, 0)
    if (points[last]![0] === 0) normal.setXYZ(rows * (sides + 1) + i, 0, 1, 0)
  }
  return g
}

const tube = (points: Place[], radius: number, segments = 40, sides = 12, closed = false) =>
  new TubeGeometry(new CatmullRomCurve3(points.map((p) => new Vector3(...p)), closed), segments, radius, sides, closed)

/** Lays a printed circle flat over an object, out to `radius`. */
function printed<G extends BufferGeometry>(g: G, radius: number): G {
  const [position, uv] = [g.getAttribute('position'), g.getAttribute('uv')]
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + position.getX(i) / radius / 2, 0.5 - position.getZ(i) / radius / 2)
  return g
}

/** Colours each point of a shape by where it is and which way it faces. */
function painted<G extends BufferGeometry>(g: G, colorAt: (p: Vector3, normal: Vector3, out: Color) => void): G {
  const [position, normal] = [g.getAttribute('position'), g.getAttribute('normal')]
  const colors = new Float32Array(position.count * 3)
  const [p, n, c] = [new Vector3(), new Vector3(), new Color()]
  for (let i = 0; i < position.count; i++) {
    colorAt(p.fromBufferAttribute(position, i), n.fromBufferAttribute(normal, i), c)
    c.toArray(colors, i * 3)
  }
  g.setAttribute('color', new BufferAttribute(colors, 3))
  return g
}

/** Many copies of small shapes as one, for see-through things that can't be joined later. */
const together = (parts: BufferGeometry[]) => mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))

/** Darkens the table where something touches it, a little wider than the thing itself. */
function grounded(part: Part, radius: number, strength = 0.6, x = 0, z = 0, stretch = 1): void {
  const spot = part(new CircleGeometry(radius * 1.45, 32).rotateX(-Math.PI / 2).scale(stretch, 1, 1), shadowSpot(strength), [x, 0.004, z])
  spot.receiveShadow = false
  spot.renderOrder = 0
}

/** Droplets on cold glass, whose side is at `radiusAt` a given height. */
const dew = (count: number, from: number, to: number, radiusAt: (y: number) => number) =>
  together(Array.from({ length: count }, (_, i) => {
    const y = from + scatter(i, 31) * (to - from)
    const a = scatter(i, 32) * TURN
    const r = 0.007 + scatter(i, 33) ** 3 * 0.014
    return new SphereGeometry(r, 7, 5).scale(1, 1.25, 0.6).rotateY(a).translate(Math.sin(a) * radiusAt(y), y, Math.cos(a) * radiusAt(y))
  }))

const iceCube = (size: number) => new RoundedBoxGeometry(size, size, size, 3, size * 0.16)
const ice = () => glass({ clear: 0.2, edge: 0.75, shine: 3, color: '#f4fbff', roughness: 0.12 })

// --- Bar ----------------------------------------------------------------------------------------

const MUG_COLUMNS = 9
/** The thumbprints pressed into a beer mug, in two staggered rows. */
function dimple(angle: number, y: number): number {
  let deepest = 0
  for (const [row, middle] of [0.42, 0.84].entries()) {
    const column = (angle / TURN) * MUG_COLUMNS + row / 2
    const across = ((column - Math.floor(column) - 0.5) / 0.47) ** 2
    const up = ((y - middle) / 0.2) ** 2
    deepest = Math.max(deepest, 1 - across - up)
  }
  return smooth(0, 0.75, deepest)
}

export const beer = () =>
  build((part) => {
    const mat = finish.beerMat()
    grounded(part, 0.74, 0.7)
    part(printed(turned([[0, 0], [0.7, 0], [0.72, 0.012], [0.72, 0.034], [0.7, 0.046], [0, 0.046]], 64), 0.73), matte({ map: mat, bumpMap: mat, bumpScale: 0.4, roughness: 1 }))
    const wet = part(new CircleGeometry(0.62, 32).rotateX(-Math.PI / 2), shadowSpot(0.55), [0, 0.05, 0])
    wet.receiveShadow = false
    wet.renderOrder = 0

    const beerIn = liquid('#7a4000', 0.5, { map: finish.beerColors() })
    part(thrown([[0.36, 0.17], [0.405, 0.2], [0.41, 0.6], [0.415, 1.12]], 63, 26, (a, r, y) => [r - dimple(a, y) * 0.045, y]), beerIn)

    // The head stands proud of the rim, and has run over it here and there.
    const bubbles = finish.foamBubbles()
    const foam = matte({ map: bubbles, bumpMap: bubbles, bumpScale: 1.6, roughness: 0.95, emissive: '#5a3a18', emissiveIntensity: 0.22 })
    foam.map!.repeat.set(4, 2)
    const lumps = (a: number, r: number, y: number): Point => {
      const [x, z] = [Math.sin(a) * r, Math.cos(a) * r]
      const lump = noise3(x * 5 + 9, y * 5, z * 5 + 4) - 0.5
      const fine = noise3(x * 13, y * 13, z * 13) - 0.5
      const up = smooth(1.2, 1.34, y)
      return [r * (1 + (lump * 0.09 + fine * 0.03) * up), y + (lump * 0.09 + fine * 0.035) * up]
    }
    part(thrown([[0.41, 1.02], [0.42, 1.1], [0.43, 1.25], [0.475, 1.34], [0.455, 1.41], [0.32, 1.45], [0.12, 1.46], [0, 1.46]], 52, 24, lumps), foam)
    for (const [a, long, wide] of [[0.5, 0.24, 0.05], [0.78, 0.13, 0.042], [-0.85, 0.18, 0.045], [2.9, 0.2, 0.05]] as Place[]) {
      const run = new SphereGeometry(wide, 14, 12).scale(1.15, long / wide / 2, 0.55).translate(0, -long / 2, 0)
      part(together([run, new SphereGeometry(wide * 1.12, 14, 10).scale(1, 1.1, 0.7).translate(0, -long * 0.92, 0)]), foam, [Math.sin(a) * 0.5, 1.36, Math.cos(a) * 0.5], [0, a, 0])
    }

    const wall = glass()
    part(
      thrown([[0.3, 0.05], [0.45, 0.055], [0.49, 0.1], [0.488, 0.3], [0.488, 0.7], [0.488, 1.12], [0.492, 1.28], [0.476, 1.31], [0.458, 1.28], [0.455, 1.14]], 72, 44, (a, r, y) => [r - dimple(a, y) * 0.055, y]),
      wall,
    )
    // A thick foot, which is what makes a mug look heavy.
    part(turned([[0, 0.055], [0.44, 0.055], [0.47, 0.09], [0.46, 0.15], [0.38, 0.17], [0, 0.17]]), glass({ clear: 0.14, edge: 0.7, shine: 3, color: '#f3d9ae' }))
    part(tube([[0.44, 1.1, 0], [0.6, 1.15, 0], [0.78, 1.05, 0], [0.82, 0.78, 0], [0.76, 0.5, 0], [0.6, 0.34, 0], [0.44, 0.32, 0]], 0.062, 44, 14), glass({ clear: 0.1, edge: 0.7 }))
    part(dew(46, 0.2, 1.1, () => 0.487), glass({ clear: 0.1, edge: 0.6, shine: 3.4 }))
  })

/** One peanut in its shell, lying along x: two lobes, a waist, and a net of ridges. */
function peanut(seed: number): BufferGeometry {
  const waist = 0.2 + scatter(seed, 1) * 0.16
  const lean = (scatter(seed, 2) - 0.5) * 0.24
  const bend = (scatter(seed, 3) - 0.5) * 0.07
  const long = 0.165 + scatter(seed, 4) * 0.04
  const net = (a: number, t: number) => {
    const along = Math.abs(Math.sin(a * 5 + Math.sin(t * 5 + seed) * 0.25))
    const across = Math.abs(Math.sin(t * 9 + Math.sin(a * 5) * 0.5))
    return Math.max(1 - along * 2.4, (1 - across * 2.6) * 0.75, 0)
  }
  const g = new ParametricGeometry((u, v, out) => {
    const t = Math.min(1, Math.max(0, v)) * 2 - 1
    const a = u * TURN
    const body = Math.sqrt(Math.max(1e-5, 1 - Math.abs(t) ** 3.2)) * (1 - waist * Math.exp(-(((t - lean) * 2.7) ** 2))) * (1 + t * lean * 0.6)
    const r = 0.088 * body + net(a, t) * 0.005 * body
    out.set(t * long, Math.cos(a) * r + bend * t * t, Math.sin(a) * r)
  }, 26, 18)
  const [pale, dark] = [new Color('#d9a462'), new Color('#8a5222')]
  const uv = g.getAttribute('uv')
  let i = 0
  return painted(g, (p, _, c) => {
    const ridge = net(uv.getX(i) * TURN, uv.getY(i) * 2 - 1)
    i++
    c.lerpColors(dark, pale, Math.min(1, 0.3 + ridge * 0.65 + noise3(p.x * 16 + seed, p.y * 16, p.z * 16) * 0.4)).multiplyScalar(0.8 + scatter(seed, 6) * 0.28)
  })
}

/** Something turned on a lathe from one piece of wood, so the grain runs straight through it. */
function turnedWood(points: Point[], color: [number, number, number]): [BufferGeometry, Material] {
  const map = smallSurface(1, ['planks', color, 1, 0.8, 256])
  const g = turned(points, 64)
  const [position, uv] = [g.getAttribute('position'), g.getAttribute('uv')]
  for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) * 0.5, position.getZ(i) * 0.6 + position.getY(i) * 0.5 + 0.5)
  return [g, glazed({ map, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.35 })]
}

export const peanuts = () =>
  build((part) => {
    grounded(part, 0.58, 0.75)
    part(...turnedWood([[0, 0], [0.3, 0], [0.33, 0.03], [0.32, 0.06], [0.5, 0.17], [0.62, 0.33], [0.635, 0.36], [0.615, 0.375], [0.585, 0.35], [0.47, 0.21], [0.3, 0.12], [0, 0.1]], [24, 48, 25]))
    const shell = matte({ vertexColors: true, bumpMap: finish.crumb(), bumpScale: 0.6 })
    const shapes = [1, 2, 3, 4, 5].map(peanut)
    // From the bottom of the bowl up: how many, how far out, how high.
    let i = 0
    for (const [count, r, y] of [[10, 0.42, 0.29], [6, 0.24, 0.26], [9, 0.32, 0.4], [4, 0.13, 0.42], [3, 0.12, 0.51]] as Place[]) {
      const start = scatter(count, 9) * 6
      for (let k = 0; k < count; k++, i++) {
        const a = start + (k / count) * TURN
        part(shapes[i % shapes.length]!, shell, [Math.cos(a) * r, y + scatter(i, 1) * 0.035, Math.sin(a) * r], [scatter(i, 2) * 6, scatter(i, 3) * 6, (scatter(i, 4) - 0.5) * 0.7])
      }
    }
    // A few that got away, and two already out of their shells.
    for (const [x, z, turn] of [[-0.56, 0.62, 0.5], [0.2, 0.86, 2.3]] as Place[]) {
      grounded(part, 0.13, 0.65, x, z, 1.4)
      part(shapes[i++ % shapes.length]!, shell, [x, 0.088, z], [0.4, turn, 0])
    }
    const skin = glazed({ color: '#7d2f17', roughness: 0.6, clearcoat: 0.2, bumpMap: finish.crumb(), bumpScale: 0.5 })
    for (const [x, z, turn] of [[-0.2, 0.8, 0.3], [-0.08, 0.93, 1.6]] as Place[]) {
      grounded(part, 0.07, 0.6, x, z)
      part(new SphereGeometry(0.052, 16, 12).scale(1.45, 1, 1), skin, [x, 0.05, z], [0, turn, 0])
    }
  })

export const pretzels = () =>
  build((part) => {
    grounded(part, 0.5, 0.7)
    const glaze = glazed({ color: '#23262b', roughness: 0.4, clearcoat: 0.8 })
    part(turned([[0, 0.015], [0.32, 0], [0.34, 0.03], [0.53, 0.1], [0.56, 0.135], [0.54, 0.145], [0.34, 0.07], [0, 0.06]], 56), glaze)
    const crust = glazed({ vertexColors: true, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.35, bumpMap: finish.crumb(), bumpScale: 0.35 })
    const [baked, pale] = [new Color('#8f4a10'), new Color('#e0a856')]
    // The usual pretzel: one rope, crossed over itself, with its ends laid on the loop.
    const rope: Place[] = Array.from({ length: 41 }, (_, i) => {
      const t = (i / 40) * 7.4 - 3.7
      const over = smooth(2, 3.4, Math.abs(t)) * 0.035 + (t > 0 ? 1 : -1) * smooth(1.1, 0, Math.abs(Math.abs(t) - 2.35)) * 0.012
      return [(3.3 - 0.4 * t * t) * Math.sin(t) * 0.075, over, -(2.5 - 0.3 * t * t) * Math.cos(t) * 0.085]
    })
    const ends = [rope[0]!, rope.at(-1)!].map((p) => new SphereGeometry(0.038, 10, 8).translate(...p))
    const twist = painted(together([tube(rope, 0.038, 72, 10), ...ends]), (p, n, c) => c.lerpColors(pale, baked, smooth(-0.7, 1.15, n.y + noise3(p.x * 14, p.y, p.z * 14) * 0.5)))
    const curve = new CatmullRomCurve3(rope.map((p) => new Vector3(...p)))
    const salt = matte({ color: '#fffaf0', roughness: 0.4 })
    const grains = together(Array.from({ length: 17 }, (_, i) => {
      const p = curve.getPointAt((i + scatter(i, 21)) / 17)
      const size = 0.011 + scatter(i, 22) * 0.008
      return new BoxGeometry(size, size, size).rotateY(i).rotateX(i * 2).translate(p.x + (scatter(i, 23) - 0.5) * 0.03, p.y + 0.038, p.z + (scatter(i, 24) - 0.5) * 0.03)
    }))
    const lay = (at: Place, turn: Place) => {
      part(twist, crust, at, turn)
      part(grains, salt, at, turn)
    }
    for (let i = 0; i < 8; i++) {
      const upper = i >= 5
      const r = upper ? 0.17 : 0.31
      const a = i * (upper ? TURN / 3 : TURN / 5) + (upper ? 0.5 : 0)
      const tilt = upper ? 0.35 : 0.2
      lay([Math.cos(a) * r, (upper ? 0.19 : 0.115) + scatter(i, 11) * 0.02, Math.sin(a) * r], [(scatter(i, 12) - 0.5) * tilt, scatter(i, 13) * 6, (scatter(i, 14) - 0.5) * tilt])
    }
    grounded(part, 0.2, 0.6, 0.66, 0.3)
    lay([0.66, 0.036, 0.3], [0, 0.6, 0])
  })

// --- Picnic -------------------------------------------------------------------------------------

export const apple = () =>
  build((part) => {
    grounded(part, 0.4, 0.75)
    const [red, dark, gold] = [new Color('#b5121b'), new Color('#7c0912'), new Color('#d9b23a')]
    const body = thrown(
      [[0, 0.13], [0.07, 0.06], [0.16, 0.02], [0.3, 0.09], [0.42, 0.27], [0.475, 0.5], [0.42, 0.7], [0.28, 0.8], [0.14, 0.79], [0.05, 0.7], [0, 0.64]], 72, 48,
      // Five faint ribs, strongest around the foot, and never quite symmetrical.
      (a, r, y) => [r * (1 + Math.cos(a * 5) * 0.03 * smooth(0.7, 0, y) + Math.sin(a + 1) * 0.02), y + Math.cos(a * 5) * 0.012 * smooth(0.4, 0, y)],
    )
    painted(body, (p, _, c) => {
      const a = Math.atan2(p.z, p.x)
      const streak = noise3(Math.cos(a) * 9, p.y * 1.2, Math.sin(a) * 9)
      c.lerpColors(red, dark, smooth(0.45, 0.9, streak) * 0.8)
      const nearStem = smooth(0.3, 0.02, Math.hypot(p.x, p.z)) * smooth(0.5, 0.65, p.y)
      const blush = smooth(0.62, 0.95, noise3(p.x * 2 + 7, p.y * 2, p.z * 2) + (streak - 0.5) * 0.5)
      c.lerp(gold, Math.min(1, nearStem * (0.5 + streak * 0.6) + blush * 0.55))
    })
    part(body, glazed({ vertexColors: true, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.12 }))
    part(tube([[0, 0.62, 0], [0.01, 0.76, 0], [0.05, 0.88, 0.01], [0.11, 0.97, 0.02]], 0.017, 16, 8), matte({ color: '#4a2d16' }))
    // A leaf folded along its middle and curling at the tip.
    const leaf = new ParametricGeometry((u, v, out) => {
      const wide = Math.sin(Math.PI * u ** 0.8) * 0.095
      const across = v * 2 - 1
      out.set(u * 0.36, Math.sin(u * 2.6) * 0.09 + Math.abs(across) * 0.03 + Math.sin(u * 40) * 0.002 * Math.abs(across), across * wide)
    }, 24, 10)
    painted(leaf, (p, _, c) => c.set('#3f7a22').lerp(new Color('#8dbb4e'), smooth(0.012, 0, Math.abs(p.z)) * 0.8))
    part(leaf, glazed({ vertexColors: true, roughness: 0.5, clearcoat: 0.25 }), [0.05, 0.84, 0.01], [0.2, 0.5, 0.1])
  })

const SLICE = 0.24
/** Half a round of watermelon lying flat: straight side along x, rind towards +z. */
function melonSlice(): { flesh: BufferGeometry; rind: BufferGeometry } {
  // The print runs from the heart outwards, so every cut face shows the same rings.
  const face = (y: number, up: number) => {
    const g = new RingGeometry(0.0001, 1, 48, 6, 0, Math.PI).rotateX((-Math.PI / 2) * up).translate(0, y, 0)
    // Both sides are turned the same way round, so the rind is always towards +z.
    if (up > 0) g.rotateY(Math.PI)
    const [position, uv] = [g.getAttribute('position'), g.getAttribute('uv')]
    for (let i = 0; i < uv.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)]
      uv.setXY(i, Math.hypot(x, z) * 0.985, Math.atan2(z, x) / Math.PI)
    }
    return g
  }
  const cut = new ParametricGeometry((u, v, out) => out.set(1 - u * 2, v * SLICE, 0), 40, 2)
  const uv = cut.getAttribute('uv')
  // Only the seedless edge of the print: a cut across the middle shows few seeds.
  for (let i = 0; i < uv.count; i++) uv.setXY(i, Math.abs(1 - uv.getX(i) * 2) * 0.985, uv.getY(i) * 0.03)
  const rind = new ParametricGeometry((u, v, out) => {
    const bulge = 1 + Math.sin(v * Math.PI) * 0.012
    out.set(Math.cos(u * Math.PI) * bulge, 0.008 + v * (SLICE - 0.016), Math.sin(u * Math.PI) * bulge)
  }, 72, 4)
  const [light, deep] = [new Color('#5d9440'), new Color('#143a17')]
  painted(rind, (p, _, c) => {
    const a = Math.atan2(p.z, p.x)
    c.lerpColors(light, deep, smooth(0.35, 0.6, noise3(a * 7, p.y * 3, 2) * 0.6 + (Math.sin(a * 22) * 0.5 + 0.5) * 0.45))
  })
  return { flesh: together([face(SLICE, 1), face(0, -1), cut]), rind }
}

export const watermelon = () =>
  build((part) => {
    const { flesh, rind } = melonSlice()
    const map = finish.melonFlesh()
    const wet = glazed({ map, bumpMap: map, bumpScale: 0.7, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.25 })
    const skin = glazed({ vertexColors: true, roughness: 0.4 })
    grounded(part, 0.85, 0.55, 0, 0.4, 1.2)
    // The second slice rests on the first.
    for (const [at, turn] of [[[0, 0.005, 0], [0, 0, 0]], [[0.3, 0.2, 0.52], [0.2, 0.75, -0.13]]] as [Place, Place][]) {
      part(flesh, wet, at, turn)
      part(rind, skin, at, turn)
    }
    for (const [x, z] of [[-0.75, 0.95], [-0.9, 0.72]] as Point[]) {
      part(new SphereGeometry(0.04, 12, 8).scale(1.3, 0.45, 0.8), glazed({ color: '#170d0a', roughness: 0.3 }), [x, 0.018, z], [0, x * 9, 0])
    }
  })

export const lemonade = () =>
  build((part) => {
    grounded(part, 0.38, 0.7)
    const pool = part(new CircleGeometry(0.85, 32).rotateX(-Math.PI / 2), lightSpot('#ffd84a', 0.16), [0.42, 0.006, 0.3])
    pool.receiveShadow = false
    pool.renderOrder = 0
    const radius = (y: number) => 0.38 + (y / 1.25) * 0.09
    part(turned([[0, 0.1], [0.345, 0.1], [0.36, 0.14], [0.41, 0.93], [0, 0.93]]), liquid('#c98f0c', 0.26, { color: '#f0c51c' }))
    const cubes = ice()
    for (const [x, y, z, turn] of [[0.12, 0.97, 0.16, 0.4], [-0.17, 0.95, -0.12, 1.2], [0.16, 0.99, -0.19, 2.1]] as const) part(iceCube(0.23), cubes, [x, y, z], [turn, turn * 2, turn / 3])
    const mint = matte({ vertexColors: true, roughness: 0.6 })
    for (let i = 0; i < 5; i++) {
      const leaf = new ParametricGeometry((u, v, out) => {
        const across = v * 2 - 1
        out.set(u * 0.24, Math.sin(u * 2.4) * 0.05 + Math.abs(across) * 0.022, across * Math.sin(Math.PI * u ** 0.75) * (0.07 + Math.abs(Math.sin(u * 26)) * 0.006))
      }, 26, 8)
      painted(leaf, (p, _, c) => c.set('#2f7a2c').lerp(new Color('#86c06a'), smooth(0.01, 0, Math.abs(p.z)) * 0.7))
      part(leaf, mint, [-0.16, 1.03, 0.2], [0, i * 1.3, 0.35 + (i % 2) * 0.3])
    }
    part(turned([[0, 0.002], [0.36, 0.002], [0.38, 0.03], [0.47, 1.25], [0.458, 1.262], [0.445, 1.25], [0.36, 0.1], [0, 0.08]], 56), glass())
    part(dew(40, 0.12, 0.95, radius), glass({ clear: 0.1, edge: 0.6, shine: 3.4 }))
    const cut = finish.lemonCut()
    part(printed(turned([[0, -0.03], [0.25, -0.03], [0.265, -0.015], [0.265, 0.015], [0.25, 0.03], [0, 0.03]]), 0.27), glazed({ map: cut, bumpMap: cut, bumpScale: 0.5, roughness: 0.35 }), [0.4, 1.23, 0.12], [1.35, 0, 0.55])
    // A paper straw, striped like a barber's pole.
    const straw = new CylinderGeometry(0.034, 0.034, 1.55, 24, 120, true)
    painted(straw, (p, _, c) => {
      const along = (Math.atan2(p.z, p.x) / TURN + p.y * 5.5) % 1
      c.set((along + 1) % 1 < 0.5 ? '#c8202b' : '#fbf6ea')
    })
    part(straw, matte({ vertexColors: true, roughness: 0.7 }), [-0.16, 0.95, -0.08], [-0.1, 0, 0.24])
  })

// --- Dining room --------------------------------------------------------------------------------

const porcelain = () => glazed({ color: '#f4f2ec', roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.08 })
const gzhel = () => glazed({ map: finish.gzhel(), roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.08 })

export const tea = () =>
  build((part) => {
    const white = porcelain()
    const flowers = gzhel()
    const silver = metal('#d8d8dc', 0.2)
    grounded(part, 0.6, 0.6)
    part(turned([[0.3, 0.035], [0.32, 0], [0.42, 0], [0.42, 0.035], [0.82, 0.14], [0.85, 0.165]], 64), white)
    part(turned([[0.36, 0.088], [0.46, 0.09], [0.6, 0.115], [0.74, 0.15], [0.85, 0.185]], 72), flowers)
    part(turned([[0, 0.075], [0.33, 0.075], [0.36, 0.088]]), white)
    // Outside of the cup, then over the lip and down the inside.
    part(thrown([[0.25, 0.09], [0.26, 0.14], [0.36, 0.23], [0.46, 0.39], [0.5, 0.56], [0.535, 0.72]], 72, 24), flowers)
    part(turned([[0.535, 0.72], [0.53, 0.73], [0.515, 0.722], [0.48, 0.56], [0.44, 0.4], [0.34, 0.26], [0, 0.2]], 64), white)
    part(turned([[0.27, 0.075], [0.27, 0.12], [0.24, 0.13]]), white)
    part(tube([[0.48, 0.62, 0], [0.6, 0.68, 0], [0.73, 0.62, 0], [0.74, 0.46, 0], [0.62, 0.34, 0], [0.43, 0.32, 0]], 0.034, 36, 12), white)
    // Tea climbs the cup a little where they touch, and is palest there.
    const brew = liquid('#5e1c03', 0.12, { vertexColors: true, roughness: 0.05 })
    const [strong, thin] = [new Color('#7a2406'), new Color('#d9771f')]
    part(painted(turned([[0.505, 0.612], [0.49, 0.604], [0.46, 0.601], [0.4, 0.6], [0.2, 0.6], [0, 0.6]], 64), (p, _, c) => c.lerpColors(strong, thin, smooth(0.38, 0.5, Math.hypot(p.x, p.z)))), brew)
    const cut = finish.lemonCut()
    part(printed(turned([[0, 0], [0.2, 0], [0.21, 0.012], [0.21, 0.02], [0.2, 0.03], [0, 0.03]]), 0.213), glazed({ map: cut, roughness: 0.3 }), [-0.12, 0.592, 0.1], [0.03, 0.5, -0.03])
    // Spoon, resting in the saucer.
    part(new SphereGeometry(0.1, 24, 12, 0, TURN, Math.PI / 2, Math.PI / 2).scale(1.4, 0.35, 0.9), silver, [-0.32, 0.18, 0.58], [0, 0.22, 0.02])
    part(tube([[-0.2, 0.172, 0.555], [-0.05, 0.2, 0.52], [0.2, 0.215, 0.5], [0.46, 0.225, 0.47]], 0.016, 30, 8), silver)
    part(new SphereGeometry(0.036, 14, 10).scale(1.5, 0.5, 1), silver, [0.47, 0.226, 0.47], [0, 0.1, 0])
  })

/** Sushki: small, hard, ring-shaped tea bread. */
export const sushki = () =>
  build((part) => {
    grounded(part, 0.62, 0.65)
    const white = porcelain()
    part(turned([[0.34, 0.035], [0.35, 0], [0.42, 0], [0.42, 0.035], [0.7, 0.16], [0.82, 0.275]], 64), white)
    part(turned([[0, 0.05], [0.36, 0.05], [0.42, 0.06]], 64), white)
    part(turned([[0.42, 0.06], [0.58, 0.11], [0.72, 0.19], [0.79, 0.255], [0.82, 0.29]], 72), gzhel())
    const crust = glazed({ vertexColors: true, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.25, bumpMap: finish.crumb(), bumpScale: 0.35 })
    const seed = matte({ color: '#1c1a22', roughness: 0.6 })
    const [golden, brown, pale] = [new Color('#cf8a34'), new Color('#8c4310'), new Color('#ecc684')]
    const ring = (n: number) => {
      const fat = 0.062 + scatter(n, 41) * 0.012
      const g = new TorusGeometry(0.165, fat, 16, 40).rotateX(-Math.PI / 2)
      const position = g.getAttribute('position')
      // Rolled by hand: thicker in places, with a seam where the ends were joined.
      for (let i = 0; i < position.count; i++) {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
        const swell = 1 + (noise3(x * 7 + n * 5, 1, z * 7) - 0.5) * 0.1
        position.setXYZ(i, x * swell, y * (swell + (swell - 1) * 3), z * swell)
      }
      g.computeVertexNormals()
      return painted(g, (p, normal, c) => {
        const patch = noise3(p.x * 9 + n * 3, p.y * 9, p.z * 9)
        c.lerpColors(golden, brown, smooth(0.2, 1, normal.y * 0.7 + patch * 0.6))
        // The split along the inside, where the dough opened in the oven.
        c.lerp(pale, smooth(0.13, 0.1, Math.hypot(p.x, p.z)) * 0.8 + smooth(0, -0.8, normal.y) * 0.5)
      })
    }
    const poppy = (n: number) =>
      together(Array.from({ length: 34 }, (_, i) => {
        const [a, b] = [scatter(i, n + 50) * TURN, (scatter(i, n + 60) - 0.5) * 2]
        const r = 0.165 + Math.sin(b) * 0.069
        return new SphereGeometry(0.0085, 5, 4).translate(Math.cos(a) * r, Math.cos(b) * 0.069, Math.sin(a) * r)
      }))
    const rings = [1, 2, 3, 4].map(ring)
    const seeds = [1, 2].map(poppy)
    for (let i = 0; i < 14; i++) {
      const layer = i < 7 ? 0 : i < 12 ? 1 : 2
      const [count, r, y] = ([[7, 0.44, 0.17], [5, 0.26, 0.27], [2, 0.12, 0.38]] as Place[])[layer]!
      const a = i * (TURN / count) + layer * 0.7
      const at: Place = [Math.cos(a) * r, y + scatter(i, 5) * 0.03, Math.sin(a) * r]
      const turn: Place = [(scatter(i, 6) - 0.5) * 0.8, scatter(i, 8) * 6, (scatter(i, 7) - 0.5) * 0.8]
      part(rings[i % 4]!, crust, at, turn)
      if (i % 3 !== 1) part(seeds[i % 2]!, seed, at, turn)
    }
  })

// --- Mansion ------------------------------------------------------------------------------------

export const candelabra = () =>
  build((part) => {
    const gold = metal('#d9a441', 0.22)
    const wax = matte({ vertexColors: true, roughness: 0.45, emissive: '#6b3a10', emissiveIntensity: 0.5 })
    // Brighter than white, so it glows.
    const flame = new MeshBasicMaterial({ vertexColors: true, color: new Color(4.4, 4.4, 4.4) })
    const wick = matte({ color: '#1a1210' })
    grounded(part, 0.5, 0.8)
    const pool = part(new CircleGeometry(1.35, 40).rotateX(-Math.PI / 2), lightSpot('#ff9a3c', 0.3), [0.1, 0.005, 0])
    pool.receiveShadow = false
    pool.renderOrder = 0
    part(
      thrown(
        [[0, 0], [0.5, 0], [0.54, 0.025], [0.52, 0.06], [0.46, 0.075], [0.42, 0.11], [0.26, 0.16], [0.14, 0.23], [0.09, 0.32], [0.13, 0.36], [0.09, 0.4], [0.065, 0.5], [0.1, 0.58], [0.16, 0.66], [0.1, 0.75], [0.06, 0.82], [0.11, 0.86], [0.06, 0.9], [0.055, 1.1], [0, 1.12]], 80, 100,
        // Gadroons around the foot and the knop, as on old silver.
        (a, r, y) => [r * (1 + Math.cos(a * 16) * 0.035 * smooth(0.07, 0.12, y) * smooth(0.24, 0.17, y) + Math.cos(a * 10) * 0.06 * smooth(0.58, 0.64, y) * smooth(0.75, 0.68, y)), y],
      ),
      gold,
    )
    for (const side of [-1, 1]) {
      part(tube([[0, 0.82, 0], [side * 0.14, 0.7, 0], [side * 0.34, 0.66, 0], [side * 0.5, 0.78, 0], [side * 0.53, 0.98, 0], [side * 0.52, 1.13, 0]], 0.034, 48, 12), gold)
      // A scroll curling back under each arm.
      const scroll = Array.from({ length: 16 }, (_, i): Place => {
        const [a, r] = [i * 0.42, 0.13 * (1 - i / 19)]
        return [side * (0.25 + Math.cos(a) * r), 0.8 + Math.sin(a) * r, 0]
      })
      part(tube(scroll, 0.018, 48, 8), gold)
      part(new SphereGeometry(0.03, 14, 10), gold, [side * 0.25, 0.8, 0])
    }
    const [warm, cool] = [new Color('#ffdf9e'), new Color('#efe2c6')]
    for (const [i, x] of [-0.52, 0, 0.52].entries()) {
      const tall = 0.5 + scatter(i, 70) * 0.1
      part(turned([[0.03, 0], [0.05, 0.02], [0.09, 0.025], [0.2, 0.09], [0.21, 0.105], [0.195, 0.11], [0.11, 0.06], [0.1, 0.13], [0.085, 0.14], [0, 0.12]], 40), gold, [x, 1.1, 0])
      const candle = thrown([[0.078, 0], [0.076, tall * 0.5], [0.075, tall - 0.02], [0.068, tall], [0.05, tall - 0.012], [0.02, tall - 0.03], [0, tall - 0.03]], 28, 40, (a, r, y) => {
        // Wax that ran down and set.
        const run = noise3(Math.sin(a) * 2.2 + i * 5, 0, Math.cos(a) * 2.2)
        return [r + (r > 0.06 ? smooth(0.5, 0.75, run) * smooth(tall * (1.1 - run), tall * 0.98, y) * 0.02 : 0), y]
      })
      part(painted(candle, (p, _, c) => c.lerpColors(cool, warm, smooth(tall * 0.4, tall, p.y))), wax, [x, 1.21, 0])
      part(new CylinderGeometry(0.006, 0.008, 0.07, 6), wick, [x, 1.21 + tall, 0], [0, 0, 0.12])
      const fire = thrown([[0, 0], [0.028, 0.02], [0.046, 0.07], [0.04, 0.13], [0.018, 0.2], [0, 0.26]], 20, 24)
      const [base, heart, tip] = [new Color('#ff7a1c'), new Color('#ffe3a0'), new Color('#ff9a35')]
      painted(fire, (p, _, c) => (p.y < 0.1 ? c.lerpColors(base, heart, smooth(0, 0.08, p.y)) : c.lerpColors(heart, tip, smooth(0.12, 0.26, p.y))))
      const lit = part(fire, flame, [x, 1.215 + tall, 0], [0, 0, -0.04 + i * 0.03])
      lit.castShadow = false
    }
  })

export const wine = () =>
  build((part) => {
    grounded(part, 0.34, 0.55)
    const gold = metal('#d9a441')
    const pool = part(new CircleGeometry(0.42, 32).rotateX(-Math.PI / 2), lightSpot('#8c0f22', 0.4), [0.36, 0.006, -0.28])
    pool.receiveShadow = false
    pool.renderOrder = 0
    const [deep, rim] = [new Color('#3d0310'), new Color('#a3152f')]
    const drink = turned([[0, 0.735], [0.12, 0.75], [0.24, 0.81], [0.33, 0.91], [0.375, 1.02], [0.383, 1.08], [0.375, 1.075], [0.34, 1.07], [0.2, 1.07], [0, 1.07]], 56)
    part(painted(drink, (p, _, c) => c.lerpColors(deep, rim, smooth(1, 1.08, p.y) * smooth(0.28, 0.38, Math.hypot(p.x, p.z)))), liquid('#260109', 0.1, { vertexColors: true, roughness: 0.05 }))
    part(
      thrown([[0.36, 0.012], [0.35, 0.03], [0.2, 0.045], [0.07, 0.07], [0.034, 0.14], [0.028, 0.35], [0.032, 0.58], [0.07, 0.68], [0.22, 0.76], [0.35, 0.9], [0.4, 1.06], [0.385, 1.26], [0.335, 1.5], [0.328, 1.512]], 72, 80),
      glass({ clear: 0.03, edge: 0.6, shine: 3 }),
    )
    part(new TorusGeometry(0.355, 0.013, 8, 56).rotateX(Math.PI / 2), gold, [0, 0.016, 0])
    part(new TorusGeometry(0.33, 0.009, 8, 56).rotateX(Math.PI / 2), gold, [0, 1.51, 0])
  })

export const coins = () =>
  build((part) => {
    const relief = finish.coinRelief()
    // Flat faces have little to mirror, so coins get some plain colour too.
    const gold = matte({ color: '#f5b942', metalness: 0.6, roughness: 0.32, bumpMap: relief, bumpScale: 5, map: relief })
    const old = matte({ color: '#d08a35', metalness: 0.75, roughness: 0.4, bumpMap: relief, bumpScale: 5, map: relief })
    const face = printed(turned([[0, -0.02], [0.2, -0.02], [0.215, -0.028], [0.232, -0.028]], 48), 0.26).toNonIndexed()
    const top = printed(turned([[0.232, 0.028], [0.215, 0.028], [0.2, 0.02], [0, 0.02]], 48), 0.26).toNonIndexed()
    const milled = new CylinderGeometry(0.24, 0.24, 0.05, 120, 1, true)
    const [position, uv] = [milled.getAttribute('position'), milled.getAttribute('uv')]
    for (let i = 0; i < position.count; i++) {
      const s = i % 2 ? 0.975 : 1
      position.setXYZ(i, position.getX(i) * s, position.getY(i), position.getZ(i) * s)
      uv.setXY(i, 0.02, 0.02)
    }
    milled.computeVertexNormals()
    const coin = mergeGeometries([face, top, milled.toNonIndexed()])
    const drop = (x: number, y: number, z: number, i: number, turn: Place = [0, scatter(i, 90) * 6, 0]) => part(coin, i % 4 === 2 ? old : gold, [x, y, z], turn)
    grounded(part, 0.3, 0.75)
    for (let i = 0; i < 9; i++) drop(scatter(i, 8) * 0.05, 0.03 + i * 0.058, scatter(i, 9) * 0.05, i)
    grounded(part, 0.3, 0.7, 0.5, 0.2)
    for (let i = 0; i < 4; i++) drop(0.5 + scatter(i, 18) * 0.05, 0.03 + i * 0.058, 0.2 + scatter(i, 19) * 0.05, i + 9)
    for (const [i, [x, z]] of ([[0.1, 0.56], [-0.46, -0.1], [0.58, 0.72]] as Point[]).entries()) {
      grounded(part, 0.25, 0.65, x, z)
      drop(x, 0.03, z, i + 20)
    }
    // One propped against its neighbour.
    drop(0.33, 0.085, 0.68, 30, [0.1, 0.4, 0.26])
  })

// --- Classic ------------------------------------------------------------------------------------

const CHIPS = ([['#a3131f', 'Hearts'], ['#1b1a24', 'Spades'], ['#2b2ab0', 'Diamonds']] as [string, Suit][]).map(([color, suit]) => finish.chipFace(color, suit))

/** Stacks of chips: [colour, how many, x, z]. */
export const chips = (stacks: [number, number, number, number][]) =>
  build((part) => {
    const clay = CHIPS.map((face) => {
      const map = face()
      return glazed({ map, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4 })
    })
    // The print wraps over the edge, so the pale wedges run down the side of the stack.
    const chip = printed(turned([[0, 0], [0.285, 0], [0.3, 0.01], [0.3, 0.056], [0.285, 0.066], [0.2, 0.066], [0.19, 0.06], [0, 0.06]], 40), 0.303)
    let below = 0
    for (const [color, count, x, z] of stacks) {
      grounded(part, 0.32, 0.8, x, z)
      // From the top down, or every chip would be painted only for the next one to cover it.
      for (let k = count - 1; k >= 0; k--) {
        const i = below + k
        part(chip, clay[color]!, [x + (scatter(i, 81) - 0.5) * 0.035, 0.002 + k * 0.067, z + (scatter(i, 82) - 0.5) * 0.035], [0, scatter(i, 83) * 6, 0])
      }
      below += count
    }
  })
