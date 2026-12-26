import {
  ACESFilmicToneMapping,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  Euler,
  ExtrudeGeometry,
  FogExp2,
  Group,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PlaneGeometry,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  SpotLight,
  Spherical,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import type { Material, MeshPhysicalMaterial, MeshStandardMaterial } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { suitOf } from '../engine/cards'
import type { Card } from '../engine/cards'
import type { GameView, Options } from '../engine/view'
import type { ThemeId } from '../themes'
import { backMaterial, edgeMaterial, frontMaterial } from './materials'
import { CARD_H, CARD_T, CARD_W, cardGeometry, foolsCap, outlineGeometry } from './models'
import { SETTINGS } from './settings'
import type { Setting } from './settings'

/**
 * Where a card belongs. For cards in your hand this is relative to the camera rather than the
 * table, so they stay put on screen while you look around.
 */
interface Spot {
  pos: Vector3
  quat: Quaternion
  scale: number
  inHand?: boolean
}

interface CardMesh {
  mesh: Mesh
  front: MeshPhysicalMaterial
  from: Spot
  to: Spot
  start: number
  duration: number
  arc: number
  /** Removed once it arrives. */
  leaving?: boolean
}

interface Screen {
  x: number
  y: number
}

const FACE_UP = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0))
const FACE_DOWN = new Quaternion().setFromEuler(new Euler(Math.PI / 2, 0, 0))
const Z = new Vector3(0, 0, 1)
const HAND_DISTANCE = 6
/** Idle camera sway: how far, in radians, and how long one breath takes, in seconds. */
const SWAY = 0.007
const BREATH = 11
const MAX_FAN = 12

/** The same card always lies slightly askew the same way. */
function jitter(seed: number): number {
  const v = Math.sin(seed * 127.1 + 3.7) * 43758.5453
  return (v - Math.floor(v)) * 2 - 1
}
const spin = (q: Quaternion, angle: number) => q.clone().multiply(new Quaternion().setFromAxisAngle(Z, angle))
const easeOut = (t: number) => 1 - (1 - t) ** 3

export class TableScene {
  onHand: (card: Card) => void = () => {}
  onTarget: (card: Card) => void = () => {}
  /** Fires when what is on the table changed, so labels need rebuilding. */
  onLayout: () => void = () => {}
  /** Fires when only the view moved, so labels need to follow. */
  onView: () => void = () => {}

  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(30, 1, 0.1, 100)
  /** Where the player has turned the view to. The camera follows it, plus the idle sway. */
  private orbit = new PerspectiveCamera()
  private controls: OrbitControls
  /** Null on phones, where bloom costs more battery than it's worth. */
  private composer: EffectComposer | null = null
  private touch = matchMedia('(pointer: coarse)')
  private shadowsStale = true
  private lastDrawn = 0
  private geometry = cardGeometry()
  private edge = edgeMaterial()
  /** Seen face on, a card's sides are thinner than a pixel and only flicker through the next card. */
  private noEdge = new MeshBasicMaterial({ visible: false })
  private theme: ThemeId = 'classic'
  private setting: Setting = SETTINGS.classic
  private back = backMaterial(this.setting.back)
  private cards = new Map<string, CardMesh>()
  private outlines: Mesh[] = []
  /** Table, floor and everything lying about; replaced whole when the theme changes. */
  private furniture = new Group()
  private furnishedFor = ''
  private lamp = new SpotLight()
  private fill = new DirectionalLight()
  private rimLight = new DirectionalLight()
  private sky = new HemisphereLight()
  private cap: Group = foolsCap()
  private capDrop: { start: number } | null = null
  private portrait = false
  /** The front page moves in close, so the cloth fills the window. */
  private closeUp = false
  private width = 1
  private height = 1
  private frame = 0
  private viewCentre = 0
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

  private game: GameView | null = null
  private me = ''
  private seats: string[] = []
  private options: Options | null = null
  private selected: Card | null = null
  private hovered: Card | null = null
  private handSlots: { card: Card; left: number; right: number; top: number }[] = []

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // The soft one: three.js folded PCFSoftShadowMap into this type.
    this.renderer.shadowMap.type = PCFShadowMap
    // Lights never move, so shadows are only redrawn when a card does.
    this.renderer.shadowMap.autoUpdate = false

    const pmrem = new PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.addLights()

    this.cap.visible = false
    this.scene.add(this.furniture, this.cap, this.camera)

    // Ours first: a press on a card must switch the controls off before they see it.
    this.listen()
    this.controls = new OrbitControls(this.orbit, canvas)
    this.controls.enableDamping = !this.reduceMotion.matches
    this.controls.dampingFactor = 0.05
    this.controls.enablePan = false
    this.controls.rotateSpeed = 0.35
    this.controls.zoomSpeed = 0.5
    this.controls.addEventListener('change', () => this.wake())

    if (!this.touch.matches) {
      const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 })
      this.composer = new EffectComposer(this.renderer, target)
      this.composer.addPass(new RenderPass(this.scene, this.camera))
      // Card stock sits just under the threshold: flames and polished brass glow, faces stay crisp.
      this.composer.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.3, 0.5, 1.5))
      this.composer.addPass(new OutputPass())
    }
    document.addEventListener('visibilitychange', () => this.wake())

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    this.resize()
  }

  private addLights(): void {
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
    this.scene.add(lamp, lamp.target, fill, rimLight, sky)
    this.applyLight()
  }

  private applyLight(): void {
    const { lamp, fill, rimLight, sky, setting } = this
    this.renderer.toneMappingExposure = setting.exposure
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

  setTheme(theme: ThemeId): void {
    if (theme === this.theme) return
    this.theme = theme
    this.setting = SETTINGS[theme]
    this.applyLight()
    const old = this.back
    this.back = backMaterial(this.setting.back)
    for (const { mesh } of this.cards.values()) (mesh.material as Material[])[1] = this.back
    old.map?.dispose()
    old.dispose()
    this.resize()
  }

  /** Builds the table and its surroundings, unless they are already right. */
  private furnish(rx: number, rz: number): void {
    const key = [this.theme, this.portrait, this.closeUp].join()
    if (key === this.furnishedFor) return
    this.furnishedFor = key
    for (const old of [...this.furniture.children]) {
      this.furniture.remove(old)
      old.traverse((o) => {
        if (!(o instanceof Mesh)) return
        o.geometry.dispose()
        for (const m of [o.material].flat() as MeshStandardMaterial[]) {
          for (const map of [m.map, m.normalMap, m.bumpMap, m.roughnessMap]) map?.dispose()
          m.dispose()
        }
      })
    }

    const { shape, thickness, height, top, rim, floor, props } = this.setting
    const outline = new Shape()
    if (this.closeUp) outline.absellipse(0, 0, 30, 30, 0, Math.PI * 2)
    else if (shape === 'oval') outline.absellipse(0, 0, rx, rz, 0, Math.PI * 2)
    else {
      const r = 0.35
      outline.moveTo(-rx + r, -rz).lineTo(rx - r, -rz)
      outline.absarc(rx - r, -rz + r, r, -Math.PI / 2, 0, false).lineTo(rx, rz - r)
      outline.absarc(rx - r, rz - r, r, 0, Math.PI / 2, false).lineTo(-rx + r, rz)
      outline.absarc(-rx + r, rz - r, r, Math.PI / 2, Math.PI, false).lineTo(-rx, -rz + r)
      outline.absarc(-rx + r, -rz + r, r, Math.PI, Math.PI * 1.5, false)
    }
    // Extruding keeps texture coordinates in table units, so patterns stay to scale at any size.
    const bevel = Math.min(0.09, thickness / 3)
    const board = new ExtrudeGeometry(outline, {
      depth: thickness - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 72,
    })
    board.rotateX(-Math.PI / 2).translate(0, bevel - thickness, 0)
    const surface = new Mesh(board, top())
    surface.receiveShadow = surface.castShadow = true
    this.furniture.add(surface)
    if (this.closeUp) return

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
      this.furniture.add(tube)
    }
    if (floor) {
      const side = 90
      const plane = new PlaneGeometry(side, side).rotateX(-Math.PI / 2)
      const uv = plane.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * side, uv.getY(i) * side)
      const ground = new Mesh(plane, floor())
      ground.position.y = -height
      ground.receiveShadow = true
      this.furniture.add(ground)
    }
    // A phone held upright has no table to spare.
    if (!this.portrait) for (const prop of props()) this.furniture.add(prop)
  }

  // --- What to show ---------------------------------------------------------------------------

  /** A decorative table behind the front page. */
  showHome(): void {
    this.clear()
    this.seats = []
    this.closeUp = true
    this.resize()
    const spread: Card[] = ['Spades12', 'Hearts13', 'Clubs11', 'Diamonds14']
    const side = this.portrait ? 0 : 2.3
    const size = this.portrait ? 1 : 1.3
    spread.forEach((card, i) => {
      const a = (1.5 - i) * 0.24
      this.put(card, card, {
        pos: new Vector3(side + (i - 1.5) * 0.73 * size, CARD_T * (i + 1), (this.portrait ? -2.95 : 0.9) + Math.abs(i - 1.5) * 0.12),
        quat: spin(FACE_UP, a),
        scale: size,
      })
    })
    this.cap.position.set(side, 0, this.portrait ? -4.75 : -1.7)
    this.cap.rotation.y = 0.4
    this.cap.scale.setScalar(this.portrait ? 0.85 : 1)
    this.cap.visible = true
    this.capDrop = null
    this.redraw()
  }

  /** People gathering around a closed deck. */
  showLobby(ids: string[], me: string): void {
    if (this.game || this.closeUp) this.clear()
    this.leaveCloseUp()
    this.setSeats(ids, me)
    for (let i = 0; i < 40; i++) if (!this.cards.has(`deck:${i}`)) this.put(`deck:${i}`, null, this.lobbyDeckSpot(i))
    this.redraw()
  }

  update(game: GameView, me: string, options: Options, selected: Card | null): void {
    const before = this.game
    const fresh = !before || game.bout < before.bout || (before.over !== undefined && !game.over)
    if (fresh) this.clear()
    this.leaveCloseUp()
    this.setSeats(game.players.map((p) => p.id), me)
    this.game = game
    this.options = options
    this.selected = selected
    if (this.hovered && !game.hand.includes(this.hovered)) this.hovered = null

    const dealing = fresh && game.bout === 1 && game.table.length === 0 && !game.over
    if (before && !fresh && game.bout > before.bout) this.sweep(game, before)
    this.place(fresh && !dealing, dealing, before !== null && !fresh && game.bout > before.bout)

    if (game.over?.durak && !this.cap.visible) {
      this.cap.visible = true
      this.cap.rotation.y = 0.4
      this.cap.scale.setScalar(this.portrait ? 0.9 : 1.1)
      this.capDrop = { start: performance.now() + 700 }
    }
    this.redraw()
  }

  /** Lifts a card as if pointed at. Used by keyboard focus. */
  hover(card: Card | null): void {
    if (card === this.hovered) return
    this.hovered = card
    if (this.game) this.place(false, false, false)
    this.redraw()
  }

  /** Where a player's name goes, in CSS pixels. */
  seatOnScreen(id: string): Screen | null {
    const i = this.seats.indexOf(id)
    if (i < 1) return null
    const s = this.seatPosition(i)
    return this.toScreen(new Vector3(s.x, 0, s.z + (this.portrait ? 0.4 : 0.52)))
  }

  deckOnScreen(): Screen {
    const { x, z } = this.deckPosition()
    return this.toScreen(new Vector3(x + 0.2, 0, z + 0.95 * this.pileScale()))
  }

  private leaveCloseUp(): void {
    if (!this.closeUp) return
    this.closeUp = false
    this.resize()
  }

  // --- Layout ---------------------------------------------------------------------------------

  private setSeats(ids: string[], me: string): void {
    this.me = me
    // Rotated so you are always at the bottom, with play running clockwise from your left.
    const start = Math.max(0, ids.indexOf(me))
    this.seats = [...ids.slice(start), ...ids.slice(0, start)]
    if (!ids.includes(me)) this.seats.unshift(me)
  }

  private resize(): void {
    const box = this.canvas.parentElement!.getBoundingClientRect()
    this.width = Math.max(1, box.width)
    this.height = Math.max(1, box.height)
    this.portrait = this.width / this.height < 0.9
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(this.width, this.height, false)
    this.composer?.setPixelRatio(this.renderer.getPixelRatio())
    this.composer?.setSize(this.width, this.height)
    this.frameCamera()
    this.anchorView()
    const [rx, rz] = this.portrait ? [3.7, 5.3] : this.setting.size
    this.furnish(rx, rz)
    if (this.game) this.place(true, false, false)
    this.redraw()
  }

  /** Pulls the camera back until the playing area fits between the top bar and the hand. */
  private frameCamera(): void {
    const cam = this.camera
    cam.aspect = this.width / this.height
    cam.updateProjectionMatrix()
    const [x, top, bottom] = this.portrait ? [2.95, -4.5, 2.7] : [5.9, -3.7, 2.35]
    const topLimit = 1 - (2 * 58) / this.height
    const bottomLimit = -1 + (2 * (this.handHeight() + 92)) / this.height
    const tilt = this.portrait ? 1.12 : 1.02
    if (this.closeUp) {
      const [d, z] = this.portrait ? [16.5, -0.4] : [12.5, -0.35]
      this.viewCentre = z
      cam.position.set(0, Math.sin(0.9) * d, z + Math.cos(0.9) * d)
      cam.lookAt(0, 0, z)
      cam.updateMatrixWorld()
      return
    }
    const corner = new Vector3()
    for (let d = 8; d < 60; d += 0.25) {
      // Slide the view until the far edge touches the top limit, then see if the rest fits.
      let lo = -20
      let hi = 20
      for (let i = 0; i < 24; i++) {
        const z = (lo + hi) / 2
        cam.position.set(0, Math.sin(tilt) * d, z + Math.cos(tilt) * d)
        this.viewCentre = z
        cam.lookAt(0, 0, z)
        cam.updateMatrixWorld()
        if (corner.set(0, 0, top).project(cam).y > topLimit) hi = z
        else lo = z
      }
      const wide = Math.max(corner.set(x, 0, top).project(cam).x, corner.set(x, 0, bottom).project(cam).x)
      if (wide <= 1 && corner.set(0, 0, bottom).project(cam).y >= bottomLimit) break
    }
  }

  /** Lets the player lean and peer around from the framed view, but never lose the table. */
  private anchorView(): void {
    const { camera, controls, orbit } = this
    controls.target.set(0, 0, this.viewCentre)
    orbit.position.copy(camera.position)
    orbit.quaternion.copy(camera.quaternion)
    const { phi, radius } = new Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    controls.minAzimuthAngle = -0.4
    controls.maxAzimuthAngle = 0.4
    controls.minPolarAngle = Math.max(0.05, phi - 0.35)
    controls.maxPolarAngle = phi + 0.22
    controls.minDistance = radius * 0.72
    controls.maxDistance = radius * 1.12
    controls.update()
  }

  private toScreen(p: Vector3): Screen {
    const v = p.clone().project(this.camera)
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height }
  }

  private seatPosition(i: number): { x: number; z: number; angle: number } {
    const opponents = this.seats.length - 1
    const edge = this.portrait ? 0.03 : 0.13
    const t = opponents === 1 ? 0.5 : edge + ((1 - 2 * edge) * (i - 1)) / (opponents - 1)
    const angle = Math.PI * (1 - t)
    const [rx, rz, cz] = this.portrait ? [2.25, 3.1, -1.05] : [5, 2.95, -0.4]
    return { x: Math.cos(angle) * rx, z: cz - Math.sin(angle) * rz, angle }
  }

  private seatSpot(id: string, slot: number, count: number): Spot {
    const seat = this.seatPosition(Math.max(1, this.seats.indexOf(id)))
    const scale = this.portrait ? 0.5 : 0.72
    const shown = Math.min(count, MAX_FAN)
    const spread = Math.min(0.3, 1.5 / Math.max(1, shown)) * scale
    const offset = slot - (shown - 1) / 2
    // Held up towards their owner, leaning back so we see the backs.
    const quat = new Quaternion().setFromEuler(new Euler(-0.85, Math.PI, 0))
    return {
      pos: new Vector3(seat.x + offset * spread, 0.42 * scale + Math.cos(offset * 0.16) * 0.12, seat.z - slot * 0.012),
      quat: spin(quat, offset * 0.07),
      scale,
    }
  }

  private pileScale(): number {
    return this.portrait ? 0.78 : 1
  }
  private deckPosition(): { x: number; z: number } {
    return this.portrait ? { x: -0.75, z: -0.95 } : { x: -4, z: 1.05 }
  }
  private deckSpot(i: number): Spot {
    const { x, z } = this.deckPosition()
    return {
      pos: new Vector3(x + jitter(i) * 0.012, CARD_T * (i + 1.5), z + jitter(i + 60) * 0.012),
      quat: spin(FACE_DOWN, jitter(i + 120) * 0.015),
      scale: this.pileScale(),
    }
  }
  private lobbyDeckSpot(i: number): Spot {
    const spot = this.deckSpot(i)
    const { x, z } = this.deckPosition()
    spot.pos.x += -x
    spot.pos.z += -0.5 - z
    return spot
  }
  private trumpSpot(): Spot {
    const { x, z } = this.deckPosition()
    const s = this.pileScale()
    return { pos: new Vector3(x + 0.52 * s, CARD_T / 2, z), quat: spin(FACE_UP, -Math.PI / 2), scale: s }
  }
  private discardSpot(i: number): Spot {
    const [x, z] = this.portrait ? [1.05, -0.95] : [4.1, 1.05]
    return {
      pos: new Vector3(x + jitter(i) * 0.1, CARD_T * (i + 0.5), z + jitter(i + 40) * 0.1),
      quat: spin(FACE_DOWN, jitter(i + 80) * 0.5),
      scale: this.pileScale(),
    }
  }

  private pairSpots(index: number, count: number): { attack: Spot; defence: Spot } {
    const [areaW, areaH, cz] = this.portrait ? [5.3, 2.7, 1.75] : [5.4, 3.7, 0.55]
    const cellW = 1.5
    const cellH = 1.8
    let cols = 1
    let scale = 0
    for (let c = 1; c <= count; c++) {
      const s = Math.min(1.12, areaW / (c * cellW), areaH / (Math.ceil(count / c) * cellH))
      if (s > scale + 0.001) [cols, scale] = [c, s]
    }
    const rows = Math.ceil(count / cols)
    const row = Math.floor(index / cols)
    const inRow = row === rows - 1 ? count - row * cols : cols
    const x = ((index % cols) - (inRow - 1) / 2) * cellW * scale
    const z = cz + (row - (rows - 1) / 2) * cellH * scale
    const spot = (dx: number, y: number, dz: number, a: number): Spot => ({
      pos: new Vector3(x + dx * scale, y, z + dz * scale),
      quat: spin(FACE_UP, a),
      scale,
    })
    return {
      attack: spot(-0.1, CARD_T, -0.08, 0.05 + jitter(index) * 0.03),
      defence: spot(0.17, CARD_T * 2.6, 0.17, -0.12 + jitter(index + 9) * 0.03),
    }
  }

  /** Height of a card in your hand, in CSS pixels. */
  private handHeight(): number {
    return Math.max(112, Math.min(this.height * 0.235, this.portrait ? 150 : 230))
  }

  private handSpots(cards: readonly Card[]): Spot[] {
    const h = this.handHeight()
    const w = (h * CARD_W) / CARD_H
    const trump = suitOf(this.game!.trumpCard)
    const firstTrump = cards.findIndex((c) => suitOf(c) === trump)
    // Trumps stand slightly apart, but still touching: a gap would be a dead spot for the pointer.
    const gap = firstTrump > 0 ? 0.21 : 0
    const units = cards.length - 1 + gap
    const step = units > 0 ? Math.min(w * 0.82, (Math.min(this.width - 24, 1100) - w) / units) : 0
    const left = this.width / 2 - (units * step) / 2
    const turn = Math.min(0.035, 0.32 / Math.max(1, cards.length))
    const perPx = (2 * HAND_DISTANCE * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height

    this.handSlots = []
    return cards.map((card, i) => {
      const x = left + (i + (gap && i >= firstTrump ? gap : 0)) * step
      const mid = i - (cards.length - 1) / 2
      const lifted = card === this.selected ? 0.24 : card === this.hovered ? 0.15 : 0
      const y = this.height - 14 - h / 2 + Math.abs(mid * turn) * w * 0.45 - lifted * h
      this.handSlots.push({ card, left: x - w / 2, right: x + w / 2, top: this.height - 14 - h * 1.05 })
      const pos = new Vector3((x - this.width / 2) * perPx, (this.height / 2 - y) * perPx, -HAND_DISTANCE + i * 0.022)
      return {
        pos,
        quat: new Quaternion().setFromAxisAngle(Z, -mid * turn),
        scale: (h * perPx) / CARD_H,
        inHand: true,
      }
    })
  }

  // --- Moving cards ---------------------------------------------------------------------------

  private clear(): void {
    for (const key of [...this.cards.keys()]) this.drop(key)
    for (const o of this.outlines) o.visible = false
    this.game = null
    this.cap.visible = false
    this.capDrop = null
    this.hovered = null
    this.handSlots = []
  }

  private drop(key: string): void {
    const c = this.cards.get(key)
    if (!c) return
    this.scene.remove(c.mesh)
    c.front.dispose()
    this.cards.delete(key)
  }

  private rename(from: string, to: string): void {
    const c = this.cards.get(from)
    if (!c) return
    this.drop(to)
    this.cards.delete(from)
    this.cards.set(to, c)
  }

  /** Puts a card straight into place. */
  private put(key: string, face: Card | null, spot: Spot): CardMesh {
    this.drop(key)
    const front = frontMaterial(face)
    const mesh = new Mesh(this.geometry, [front, this.back, this.edge])
    this.scene.add(mesh)
    const card: CardMesh = { mesh, front, from: spot, to: spot, start: 0, duration: 0, arc: 0 }
    this.cards.set(key, card)
    this.pose(card, 1)
    return card
  }

  private send(card: CardMesh, spot: Spot, delay: number, duration = 420): void {
    const same =
      Boolean(card.to.inHand) === Boolean(spot.inHand) && card.to.pos.distanceTo(spot.pos) < 1e-4 && card.to.quat.angleTo(spot.quat) < 1e-3 && card.to.scale === spot.scale
    if (same) return
    const { mesh } = card
    const sliding = Boolean(card.to.inHand && spot.inHand)
    card.from = { pos: mesh.position.clone(), quat: mesh.quaternion.clone(), scale: mesh.scale.x, inHand: sliding }
    if (sliding) {
      this.camera.worldToLocal(card.from.pos)
      card.from.quat.premultiply(this.camera.quaternion.clone().invert())
    }
    card.to = spot
    card.start = performance.now() + delay
    card.duration = this.reduceMotion.matches ? 0 : sliding ? 160 : duration
    card.arc = sliding ? 0 : Math.min(1.1, card.from.pos.distanceTo(this.inWorld(spot).pos) * 0.16)
  }

  private inWorld(spot: Spot): Spot {
    if (!spot.inHand) return spot
    return {
      ...spot,
      pos: this.camera.localToWorld(spot.pos.clone()),
      quat: this.camera.quaternion.clone().multiply(spot.quat),
    }
  }

  private pose(card: CardMesh, t: number): void {
    const { mesh } = card
    const from = this.inWorld(card.from)
    const to = this.inWorld(card.to)
    const e = easeOut(t)
    mesh.position.lerpVectors(from.pos, to.pos, e)
    mesh.position.y += Math.sin(Math.PI * e) * card.arc
    mesh.quaternion.slerpQuaternions(from.quat, to.quat, e)
    mesh.scale.setScalar(from.scale + (to.scale - from.scale) * e)
    // Cards held up to the camera would throw giant shadows on the table.
    const inHand = Boolean((to.inHand && t > 0.5) || (from.inHand && t < 0.4))
    mesh.castShadow = mesh.receiveShadow = !inHand
    ;(mesh.material as Material[])[2] = inHand ? this.noEdge : this.edge
  }

  /** Hands the cards of a finished bout to the discard pile or to whoever took them. */
  private sweep(game: GameView, before: GameView): void {
    const { last } = game
    if (!last || (last.kind === 'taken' && last.defender === this.me)) return
    last.cards.forEach((card, i) => {
      if (!this.cards.has(card)) {
        // The deciding card can end the bout before anyone sees it on the table.
        const from = this.originFor(before.defender)
        this.put(card, card, from)
      }
      if (last.kind === 'beaten') this.rename(card, `discard:${before.discard + i}`)
      else {
        const slot = before.players.find((p) => p.id === last.defender)!.cards + i
        this.rename(card, slot < MAX_FAN ? `seat:${last.defender}:${slot}` : `gone:${card}`)
        const moved = this.cards.get(`gone:${card}`)
        if (moved) {
          this.send(moved, this.seatSpot(last.defender, MAX_FAN - 1, MAX_FAN), 0)
          moved.leaving = true
        }
      }
    })
  }

  private originFor(id: string): Spot {
    if (id === this.me) return this.handSpots(['Spades2'])[0]!
    const count = this.game?.players.find((p) => p.id === id)?.cards ?? 1
    return this.seatSpot(id, Math.floor(Math.min(count, MAX_FAN) / 2), count)
  }

  /** Works out where every card should be and sends each one there. */
  private place(instantly: boolean, dealing: boolean, newBout: boolean): void {
    const game = this.game!
    const want = new Map<string, { face: Card | null; spot: Spot; origin?: Spot }>()
    const deckTop = this.deckSpot(Math.max(0, game.deck - 1))

    for (let i = 0; i < game.deck - 1; i++) want.set(`deck:${i}`, { face: null, spot: this.deckSpot(i) })
    if (game.deck > 0) want.set(game.trumpCard, { face: game.trumpCard, spot: this.trumpSpot() })
    for (let i = 0; i < game.discard; i++) want.set(`discard:${i}`, { face: null, spot: this.discardSpot(i) })

    game.table.forEach((pair, i) => {
      const { attack, defence } = this.pairSpots(i, game.table.length)
      want.set(pair.attack, { face: pair.attack, spot: attack, origin: this.originFor(pair.by) })
      if (pair.defence) want.set(pair.defence, { face: pair.defence, spot: defence, origin: this.originFor(game.defender) })
    })
    // Round by round, the way a dealer would.
    for (let slot = 0; slot < MAX_FAN; slot++) {
      for (const p of game.players) {
        if (p.id === this.me || slot >= p.cards) continue
        want.set(`seat:${p.id}:${slot}`, { face: null, spot: this.seatSpot(p.id, slot, p.cards), origin: deckTop })
      }
    }
    // Once it's over the result covers your hand, so any leftover cards are put away.
    const held = game.over ? [] : game.hand
    const hand = this.handSpots(held)
    held.forEach((card, i) => want.set(card, { face: card, spot: hand[i]!, origin: deckTop }))

    for (const [key, card] of this.cards) if (!want.has(key) && !card.leaving) this.drop(key)

    let drawn = 0
    const dealOrder = [...want.keys()].filter((k) => !this.cards.has(k) && want.get(k)!.origin === deckTop)
    const step = dealing ? Math.min(60, 1500 / Math.max(1, dealOrder.length)) : 80
    for (const [key, { face, spot, origin }] of want) {
      const existing = this.cards.get(key)
      if (instantly || (!existing && !origin)) {
        this.put(key, face, spot)
      } else if (existing) {
        // Leave a finished bout on the table for a beat so the last card can be read.
        this.send(existing, spot, newBout && !spot.inHand ? 260 : 0)
      } else {
        const card = this.put(key, face, origin!)
        const isDraw = origin === deckTop
        this.send(card, spot, isDraw ? (newBout ? 320 : 150) + drawn++ * step : 0, isDraw ? 480 : 420)
      }
    }
    this.shade()
  }

  /** Dims cards that can't be played and marks the attacks the chosen card can beat. */
  private shade(): void {
    const { game, options } = this
    if (!game || !options) return
    const deciding = options.canTake || options.attacks.size > 0
    for (const card of game.hand) {
      const playable = options.attacks.has(card) || options.defences.has(card)
      const front = this.cards.get(card)?.front
      front?.color.set(!deciding || playable ? '#ffffff' : '#8d8d99')
      // Your hand is outside the pool of lamplight, so it needs a little help to read as white.
      front?.emissive.set(!deciding || playable ? '#2e2d2a' : '#08080a')
    }
    for (const { attack, defence } of game.table) {
      for (const card of [attack, defence]) if (card) this.cards.get(card)?.front.emissive.set('#000000')
    }
    const pointed = this.selected ?? this.hovered
    const targets = (pointed && options.defences.get(pointed)) ?? []
    targets.forEach((target, i) => {
      if (!this.outlines[i]) {
        const material = new MeshBasicMaterial({ toneMapped: false })
        this.scene.add((this.outlines[i] = new Mesh(outlineGeometry(), material)))
      }
      ;(this.outlines[i]!.material as MeshBasicMaterial).color.set(this.setting.accent)
      const { pos, quat, scale } = this.cards.get(target)!.to
      const o = this.outlines[i]!
      o.position.copy(pos).setY(0.006)
      o.quaternion.copy(quat)
      o.scale.setScalar(scale)
    })
    this.outlines.forEach((o, i) => (o.visible = i < targets.length))
  }

  // --- Pointer --------------------------------------------------------------------------------

  private listen(): void {
    const { canvas } = this
    let pressed: Card | null = null
    const point = (e: PointerEvent): Screen => {
      const box = canvas.getBoundingClientRect()
      return { x: e.clientX - box.left, y: e.clientY - box.top }
    }
    canvas.addEventListener('pointermove', (e) => {
      const at = point(e)
      const card = this.handAt(at)
      this.hover(card)
      canvas.style.cursor = card || this.targetAt(at) ? 'pointer' : this.closeUp ? '' : 'grab'
    })
    canvas.addEventListener('pointerleave', () => this.hover(null))
    canvas.addEventListener('pointerdown', (e) => {
      const at = point(e)
      pressed = this.handAt(at) ?? this.targetAt(at)
      this.controls.enabled = !pressed && !this.closeUp
      this.hover(this.handAt(at))
    })
    canvas.addEventListener('pointerup', (e) => {
      const at = point(e)
      const card = this.handAt(at)
      const target = card ? null : this.targetAt(at)
      if (card && card === pressed) this.onHand(card)
      else if (target && target === pressed) this.onTarget(target)
      if (e.pointerType !== 'mouse') this.hover(null)
    })
  }

  /** Uses fixed slots rather than the meshes, so a card lifting under the pointer doesn't flicker. */
  private handAt({ x, y }: Screen): Card | null {
    for (let i = this.handSlots.length - 1; i >= 0; i--) {
      const s = this.handSlots[i]!
      const lift = s.card === this.selected ? this.handHeight() * 0.24 : 0
      if (x >= s.left && x <= s.right && y >= s.top - lift) return s.card
    }
    return null
  }

  private targetAt({ x, y }: Screen): Card | null {
    const targets = this.selected && this.options?.defences.get(this.selected)
    if (!targets) return null
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2), this.camera)
    return targets.find((t) => ray.intersectObject(this.cards.get(t)!.mesh).length > 0) ?? null
  }

  // --- Drawing --------------------------------------------------------------------------------

  /** Something on the table changed. */
  private redraw(): void {
    this.shadowsStale = true
    this.onLayout()
    this.wake()
  }

  private wake(): void {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.draw())
  }

  private draw(): void {
    this.frame = 0
    if (document.hidden) return
    const now = performance.now()
    let moving = this.capDrop ? this.dropCap(now) : false
    for (const card of this.cards.values()) if (now < card.start + card.duration) moving = true

    // Phones and anyone who asked for less motion get a still camera and an idle GPU.
    const swaying = !this.reduceMotion.matches && !this.touch.matches
    // Alone, the sway is slow enough that half the frames will do.
    if (swaying && !moving && !this.shadowsStale && now - this.lastDrawn < 30) return this.wake()
    this.lastDrawn = now
    const turned = this.controls.update()
    this.moveCamera(swaying ? now / 1000 : null)

    for (const [key, card] of [...this.cards]) {
      if (now < card.start) this.pose(card, 0)
      else if (now < card.start + card.duration) this.pose(card, (now - card.start) / card.duration)
      else {
        this.pose(card, 1)
        if (card.leaving) this.drop(key)
      }
    }
    this.renderer.shadowMap.needsUpdate = moving || this.shadowsStale
    this.shadowsStale = false
    if (this.composer) this.composer.render()
    else this.renderer.render(this.scene, this.camera)
    this.onView()
    if (moving || turned || swaying) this.wake()
  }

  /** Follows the player's view, breathing very slightly around it. */
  private moveCamera(seconds: number | null): void {
    const { camera, orbit, controls } = this
    const arm = new Spherical().setFromVector3(orbit.position.clone().sub(controls.target))
    if (seconds !== null) {
      const phase = (seconds / BREATH) * Math.PI * 2
      arm.theta += Math.sin(phase) * SWAY
      arm.phi += Math.sin(phase * 0.63 + 1) * SWAY * 0.6
    }
    camera.position.setFromSpherical(arm).add(controls.target)
    camera.lookAt(controls.target)
    camera.updateMatrixWorld()
  }

  private dropCap(now: number): boolean {
    const t = this.reduceMotion.matches ? 9 : (now - this.capDrop!.start) / 1000
    const z = this.portrait ? 0.9 : 0.6
    if (t < 0) {
      this.cap.position.set(0, 30, z)
      return true
    }
    // Falls, squashes, and bounces twice.
    const fall = 0.5
    const bounces = [[0.42, 1.1], [0.26, 0.35]] as const
    let y = 0
    let left = t - fall
    if (left < 0) y = 9 * (1 - (t / fall) ** 2)
    else {
      for (const [length, height] of bounces) {
        if (left < length) {
          y = 4 * height * (left / length) * (1 - left / length)
          break
        }
        left -= length
      }
    }
    const done = t > fall + 0.68 + 0.2
    const squash = done || y > 0.05 || t < fall ? 0 : 0.12 * Math.exp(-(t - fall) * 5)
    const size = this.portrait ? 0.9 : 1.1
    this.cap.position.set(0, y, z)
    this.cap.rotation.y = 0.4 + Math.max(0, fall - t) * 5
    this.cap.scale.set(size * (1 + squash), size * (1 - squash * 1.6), size * (1 + squash))
    return !done
  }
}
