/** The table, what stands on and under it, and the light that falls on it. */
import {
  Box3, CatmullRomCurve3, Color, DirectionalLight, ExtrudeGeometry, FogExp2, HemisphereLight, Mesh, Path, PlaneGeometry, Shape,
  ShapeGeometry, SpotLight, TubeGeometry, Vector3,
} from 'three'
import type { Object3D, Scene } from 'three'
import { buildLegs } from './legs'
import { mergeStill } from './models'
import type { Setting } from './settings'
import type { Work } from './work'

/** A table and its surroundings. */
export interface Furniture {
  objects: Object3D[]
  /** How much room everything standing on it takes up. */
  standing: Box3[]
  /** Whether there is nothing but the flat top at this place: no rim, and nothing that grows over the edge. */
  flat: (x: number, z: number) => boolean
}

/** How far in from the edge a rim can reach, and then some. */
const EDGE = 0.5

/** Builds a table. `portrait` is for upright phones, and `closeUp` gives only an endless top. */
export function* buildFurniture(setting: Setting, portrait: boolean, closeUp: boolean): Work<Furniture> {
  const out: Object3D[] = []
  const { shape, thickness, height, top, rim, trim = [], legs, floor, border, props } = setting
  /** How far it reaches from its middle. */
  const [rx, rz] = portrait ? [3.7, 5.3] : setting.size
  const finishes = closeUp ? [top] : [top, rim?.material, ...trim.map((t) => t.material), legs?.material, floor]
  // The painter does one thing after another, so it is told about all of them at once.
  for (const finish of finishes) finish?.begin?.()
  yield
  for (const finish of finishes) if (finish?.ahead) yield* finish.ahead()

  const flat = (x: number, z: number) => {
    const [across, down] = [Math.abs(x) / (rx - EDGE), Math.abs(z) / (rz - EDGE)]
    return closeUp || (shape === 'oval' ? Math.hypot(across, down) : Math.max(across, down)) < 1
  }

  /** The outline of the top, or of something laid `inset` from its edge. */
  const trace = <T extends Path>(path: T, inset = 0): T => {
    const [x, z] = [rx - inset, rz - inset]
    if (closeUp) return path.absellipse(0, 0, 30, 30, 0, Math.PI * 2)
    if (shape === 'oval') return path.absellipse(0, 0, x, z, 0, Math.PI * 2)
    const r = Math.max(0.12, 0.35 - inset)
    path.moveTo(-x + r, -z).lineTo(x - r, -z)
    path.absarc(x - r, -z + r, r, -Math.PI / 2, 0, false).lineTo(x, z - r)
    path.absarc(x - r, z - r, r, 0, Math.PI / 2, false).lineTo(-x + r, z)
    path.absarc(-x + r, z - r, r, Math.PI / 2, Math.PI, false).lineTo(-x, -z + r)
    return path.absarc(-x + r, -z + r, r, Math.PI, Math.PI * 1.5, false)
  }
  const outline = trace(new Shape())
  // Extruding keeps texture coordinates in table units, so patterns stay to scale at any size.
  const bevel = Math.min(0.09, thickness / 3)
  const board = new ExtrudeGeometry(outline, {
    depth: thickness - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 72,
  })
  board.rotateX(-Math.PI / 2).translate(0, bevel - thickness, 0)
  const surface = new Mesh(board, top())
  surface.receiveShadow = surface.castShadow = true
  // Everything is drawn front to back, so nothing is shaded only to be covered up.
  surface.renderOrder = 3
  out.push(surface)
  if (closeUp) return { objects: still(out), standing: [], flat }
  yield

  for (const { material, inset, width } of trim) {
    const band = trace(new Shape(), inset)
    band.holes.push(trace(new Path(), inset + width))
    // Slightly above the top, so that the two surfaces don't flicker through each other.
    const strip = new Mesh(new ShapeGeometry(band, 72).rotateX(-Math.PI / 2).translate(0, 0.003, 0), material())
    strip.receiveShadow = true
    strip.renderOrder = 2
    out.push(strip)
  }
  if (border) out.push(...mergeStill([border(rx, rz)]))
  yield
  if (rim) {
    const points = Array.from({ length: 96 }, (_, i) => {
      const a = (i / 96) * Math.PI * 2
      return new Vector3(Math.cos(a) * rx, rim.lift, Math.sin(a) * rz)
    })
    const material = rim.material()
    for (const map of [material.map, material.bumpMap]) map?.repeat.set(12, 0.5)
    material.roughnessMap?.repeat.set(16, 1)
    const tube = new Mesh(new TubeGeometry(new CatmullRomCurve3(points, true), 192, rim.radius, 18, true), material)
    tube.castShadow = tube.receiveShadow = true
    tube.renderOrder = 2
    out.push(tube)
  }
  if (legs) out.push(...mergeStill(buildLegs(legs, rx, rz, thickness, height)))
  if (floor) {
    const side = 90
    const plane = new PlaneGeometry(side, side).rotateX(-Math.PI / 2)
    const uv = plane.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * side, uv.getY(i) * side)
    const ground = new Mesh(plane, floor())
    ground.position.y = -height
    ground.receiveShadow = true
    ground.renderOrder = 4
    out.push(ground)
  }
  // The table on an upright phone is too small for anything but cards.
  const things: Object3D[] = []
  if (!portrait) {
    for (const make of props) {
      yield
      things.push(make())
    }
    yield
  }
  const standing = things.map((thing) => new Box3().setFromObject(thing))
  out.push(...mergeStill(things))
  return { objects: still(out), standing, flat }
}

/** Nothing here ever moves again, so three.js needn't check every time. */
function still(objects: Object3D[]): Object3D[] {
  for (const object of objects) {
    object.updateMatrixWorld()
    object.matrixAutoUpdate = object.matrixWorldAutoUpdate = false
  }
  return objects
}

export class Lights {
  readonly lamp = new SpotLight()
  private fill = new DirectionalLight()
  private rimLight = new DirectionalLight()
  private sky = new HemisphereLight()

  constructor(private scene: Scene) {
    const { lamp, fill, rimLight, sky } = this
    lamp.castShadow = true
    lamp.decay = 2
    lamp.shadow.mapSize.set(2048, 2048)
    lamp.shadow.bias = -0.0005
    lamp.shadow.normalBias = 0.01
    lamp.shadow.radius = 5
    // Comes from behind the player, so the cards in their hand are evenly lit.
    fill.position.set(1, 9, 9)
    // From across the table, to pick out far edges.
    rimLight.position.set(3, 5, -9)
    scene.add(lamp, lamp.target, fill, rimLight, sky)
  }

  /** How far the soft edge of a shadow can spread on the table, in table units. */
  get softEdge(): number {
    const { angle, position, shadow } = this.lamp
    // The renderer samples this many texels around each point, and one more where it blends them.
    return ((shadow.radius + 2) * 2 * Math.tan(angle) * position.length() * 1.2) / shadow.mapSize.x
  }

  apply(setting: Setting): void {
    const { lamp, fill, rimLight, sky } = this
    lamp.color.set(setting.lamp.color)
    lamp.intensity = setting.lamp.intensity
    lamp.angle = setting.lamp.angle
    lamp.penumbra = setting.lamp.softness
    lamp.position.set(...setting.lamp.at)
    lamp.shadow.camera.near = 4
    lamp.shadow.camera.far = lamp.position.length() * 1.8
    lamp.shadow.camera.updateProjectionMatrix()
    fill.color.set(setting.fill[0])
    fill.intensity = setting.fill[1]
    rimLight.color.set(setting.rimLight[0])
    rimLight.intensity = setting.rimLight[1]
    sky.color.set(setting.sky[0])
    sky.groundColor.set(setting.sky[1])
    sky.intensity = setting.sky[2]
    this.scene.background = new Color(setting.background)
    this.scene.fog = new FogExp2(setting.background, setting.haze)
    this.scene.environmentIntensity = setting.reflections
  }
}
