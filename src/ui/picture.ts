/** Turns the scene into pixels, and as few of them as possible. */
import {
  ACESFilmicToneMapping, Box2, HalfFloatType, Light, Mesh, PCFShadowMap, PlaneGeometry, SRGBColorSpace, Texture, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { Color, Material, Matrix4, Object3D, PerspectiveCamera, Scene, SpotLight } from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GlowingOutput, ReusableBloom } from './bloom'
import { Mask, boxAround } from './patches'
import type { Patch } from './patches'
import { fetchReflections, makeReflections, unpack } from './reflections'
import { pause } from './work'

/** What changed since the last time, apart from where things are. */
export interface Changes {
  /** The part of the lamp's view in which something that casts a shadow moved, from 0 to 1. */
  shadows: Box2 | 'all' | 'none'
  /** Whether anything glows, and if so, whether the glow already worked out is still right, or in which part of the screen it isn't. */
  glow: 'none' | 'same' | 'fresh' | Box2
}

/** How many parts a picture that takes long is drawn in. */
const STRIPS = 6
/** The layer of whatever is drawn into the shadow map next. */
const CASTERS = 1
const corner = new Vector3()

/** The box around `mesh` on the screen (or in the lamp's view), or null if it reaches behind the viewer. */
function boundsOf(mesh: Mesh, project: (corner: Vector3) => Vector3, viewer: Matrix4): Box2 | null {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
  const { min, max } = mesh.geometry.boundingBox!
  const out = new Box2()
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(mesh.matrixWorld)
    // How far in front of the viewer it is; projecting what is behind them gives nonsense.
    const e = viewer.elements
    if (e[2]! * corner.x + e[6]! * corner.y + e[10]! * corner.z + e[14]! > -0.1) return null
    const { x, y } = project(corner)
    out.expandByPoint(new Vector2(x, y))
  }
  return out
}

function meshesIn(objects: readonly Object3D[]): Mesh[] {
  const out: Mesh[] = []
  for (const object of objects) object.traverse((o) => void (o instanceof Mesh && out.push(o)))
  return out
}

/** Every texture that `objects` are covered with, once each. */
const texturesOf = (objects: readonly Object3D[]): Set<Texture> =>
  new Set(meshesIn(objects).flatMap((mesh) => Object.values(mesh.material as Material).filter((v): v is Texture => v instanceof Texture)))

export class Picture {
  readonly renderer: WebGLRenderer
  /** Null on phones, where bloom costs more battery than it's worth. */
  private composer: EffectComposer | null = null
  /** Like the buffer the composer draws into, but tiny. Null on phones, which draw straight to the canvas. */
  private aside: WebGLRenderTarget | null = null
  private bloom = new ReusableBloom(new Vector2(1, 1), 0.3, 0.5, 1.5)
  private output = new GlowingOutput()
  private scenery: RenderPass
  private mask = new Mask()
  /** Whether the reflections are there, and everything that every picture needs is compiled. */
  private opened: Promise<void> | undefined
  /** Whether anything has ever been drawn into the shadow map. */
  private shadowed = false
  /** The size and sharpness it was last given. */
  private shape = ''

  constructor(
    private canvas: HTMLCanvasElement, private scene: Scene, private camera: PerspectiveCamera, private lamp: SpotLight, readonly rich: boolean,
  ) {
    // The composer smooths edges itself. The picture is kept because often only part is redrawn.
    // Browsers go to some trouble to show a canvas that was touched, even if it is still empty.
    canvas.style.visibility = 'hidden'
    this.renderer = new WebGLRenderer({ canvas, antialias: !rich, preserveDrawingBuffer: true })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // The soft one: three.js folded PCFSoftShadowMap into this type.
    this.renderer.shadowMap.type = PCFShadowMap
    // Lights never move, so shadows are only redrawn when a card does.
    this.renderer.shadowMap.autoUpdate = false
    lamp.shadow.camera.layers.set(CASTERS)
    void fetchReflections().catch(() => {})
    scene.add(this.mask)
    this.scenery = new RenderPass(scene, camera)

    if (rich) {
      const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, resolveDepthBuffer: false })
      this.aside = target.clone()
      this.composer = new EffectComposer(this.renderer, target)
      this.composer.addPass(this.scenery)
      // Card stock sits just under the threshold: flames and polished brass glow, faces stay crisp.
      this.composer.addPass(this.bloom)
      // Keeps the picture in one buffer from frame to frame, so part of it can be redrawn in place.
      this.output.needsSwap = false
      this.composer.addPass(this.output)
    }
  }

  /** Gets everything ready that has nothing to do with what is in the picture. Safe to call again. */
  open(): Promise<void> {
    return (this.opened ??= this.addReflections().then(async () => {
      const { bloom, output, composer, renderer, scene } = this
      this.drawUnseen([])
      await this.finished()
      if (!composer) return
      const sheet = new Mesh(new PlaneGeometry())
      sheet.frustumCulled = false
      for (const material of [...bloom.materials, output.material]) {
        sheet.material = material
        renderer.setRenderTarget(material === output.material ? null : bloom.renderTargetBright)
        renderer.compile(sheet, this.camera, scene)
      }
      renderer.setRenderTarget(null)
      await this.finished()
      // The last of the work is done for the first pixel.
      this.workOutGlow(new Box2(new Vector2(), new Vector2(1, 1)))
      await this.finished()
    }))
  }

  private async addReflections(): Promise<void> {
    if (this.scene.environment) return
    let room: Texture
    try {
      room = unpack(await fetchReflections())
      this.renderer.initTexture(room)
    } catch (err) {
      console.warn('Making the reflections here:', err)
      room = makeReflections(this.renderer)
    }
    this.scene.environment = room
    await this.finished()
  }

  /**
   * Call when the graphics card has lost its memory. Three.js uploads textures and shapes again
   * by itself, but reflections that were made on the card are gone, because there is no copy.
   */
  restore(): void {
    this.opened = undefined
    this.shadowed = false
    const { environment } = this.scene
    if (!environment?.isRenderTargetTexture) return
    environment.dispose()
    this.scene.environment = null
  }

  resize(width: number, height: number): void {
    // Even at the same size, it would make every buffer again.
    const shape = [width, height, devicePixelRatio].join()
    if (shape === this.shape) return
    this.shape = shape
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(width, height, false)
    this.composer?.setPixelRatio(this.renderer.getPixelRatio())
    this.composer?.setSize(width, height)
  }

  /**
   * Renders the whole picture, or only what lies inside `patches`. If that is an empty list, it only shows what was rendered
   * before, with the glow brought up to date.
   * Returns false if none of that is on screen. If it stays `unseen`, the canvas is left as it is.
   */
  paint(patches: Patch[] | null, { shadows, glow }: Changes, unseen = false): boolean {
    const { renderer, composer, bloom, scene, mask } = this
    const size = renderer.getSize(new Vector2())
    const background = scene.background as Color
    const whole = new Box2(new Vector2(), size)
    const partly = patches !== null && mask.open(patches, size, background)
    const drawn = partly ? boxAround(patches, new Box2(), size) : whole
    const area = drawn.isEmpty() ? new Box2(new Vector2(), new Vector2()) : drawn
    const freshGlow = composer !== null && typeof glow === 'object' ? glow : null
    const nothing = drawn.isEmpty()
    if (nothing && (patches!.length > 0 || !composer)) return false

    renderer.shadowMap.needsUpdate = shadows !== 'none'
    if (shadows !== 'none') this.aimShadows(shadows)
    const skipped = partly && !nothing ? this.skipOutside(patches) : []
    mask.visible = partly
    // The mask lays down the background where it is needed.
    renderer.autoClear = this.scenery.clear = !partly
    if (partly) scene.background = null

    const { x, y } = area.getSize(new Vector2())
    renderer.setScissor(area.min.x, area.min.y, x, y)
    // The glow reaches further than whatever it comes from.
    renderer.setScissorTest(partly && !nothing && !freshGlow && glow !== 'fresh')
    if (composer) {
      const ratio = renderer.getPixelRatio()
      this.scenery.enabled = !nothing
      bloom.enabled = glow === 'fresh' || freshGlow !== null
      bloom.changed = freshGlow && new Box2(freshGlow.min.clone().multiplyScalar(ratio).floor(), freshGlow.max.clone().multiplyScalar(ratio).ceil())
      this.output.glow = glow === 'none' ? null : bloom.glow
      this.output.enabled = !unseen
      const { readBuffer } = composer
      readBuffer.scissorTest = partly
      // Rounded the way the renderer rounds its own.
      readBuffer.scissor.set(area.min.x, area.min.y, x, y).multiplyScalar(ratio).round()
      composer.render()
    } else renderer.render(scene, this.camera)

    scene.background = background
    renderer.autoClear = true
    mask.visible = false
    for (const mesh of skipped) mesh.layers.enable(0)
    return true
  }

  /**
   * Renders the whole picture in strips, with the page and everything else getting a turn in between, and shows it once
   * it is complete. For when there is a lot to do that nobody has seen yet.
   */
  async paintInTurns(glow: 'none' | 'fresh', wanted: () => boolean): Promise<boolean> {
    const { x: width, y: height } = this.renderer.getSize(new Vector2())
    const { canvas, composer } = this
    // Without a buffer to collect them in, the strips go straight to the canvas.
    if (!composer) canvas.style.visibility = 'hidden'
    let done = false
    try {
      for (let i = 0; i < STRIPS; i++) {
        const [top, bottom] = [i, i + 1].map((n) => Math.round((n / STRIPS) * height)) as [number, number]
        const strip = [[0, top], [width, top], [width, bottom], [0, bottom]].map(([x, y]) => new Vector2(x, y))
        this.paint([strip], { shadows: i === 0 ? 'all' : 'none', glow: 'none' }, true)
        await this.finished()
        if (!wanted()) return false
      }
      if (composer && glow === 'fresh') {
        this.workOutGlow(null)
        await this.finished()
        if (!wanted()) return false
      }
      done = true
      if (!composer) return true
      this.paint([], { shadows: 'none', glow: glow === 'fresh' ? 'same' : 'none' })
      await this.finished()
      return true
    } finally {
      if (done) canvas.style.visibility = ''
    }
  }

  /** Works out the glow for what is in the buffer now, but doesn't show it yet. */
  private workOutGlow(changed: Box2 | null): void {
    const { bloom, composer, renderer } = this
    bloom.changed = changed
    bloom.render(renderer, composer!.writeBuffer, composer!.readBuffer)
    renderer.setRenderTarget(null)
  }

  /**
   * Has the graphics card do all it must before it can draw `objects`, so that nothing has to wait when they are
   * drawn. Whatever takes long is done one thing at a time, and waited for in between. `wanted` says whether to go on.
   */
  async load(objects: readonly Object3D[], wanted: () => boolean = () => true, rest: (busy: number) => Promise<void> = () => pause(0)): Promise<boolean> {
    const { renderer } = this
    const known = () => renderer.info.programs!.length
    const drawn: Object3D[] = []
    await this.open()
    for (const object of objects) {
      if (!wanted()) return false
      const [start, before] = [performance.now(), known()]
      // What is compiled depends on where it will be drawn.
      renderer.setRenderTarget(this.aside)
      renderer.compile(object, this.camera, this.scene)
      renderer.setRenderTarget(null)
      const textures = [...texturesOf([object])].filter((t) => !(renderer.properties.get(t) as { __webglInit?: true }).__webglInit)
      for (const texture of textures) renderer.initTexture(texture)
      const compiled = known() > before
      if (!compiled && textures.length === 0) continue
      await this.finished()
      // Graphics cards put off the last of the work until something is really drawn.
      if (compiled) {
        this.drawUnseen([object])
        drawn.push(object)
        await this.finished()
      }
      await rest(performance.now() - start)
    }
    if (!wanted()) return false
    // What is left is sending shapes, and that is quick.
    this.drawUnseen(objects.filter((o) => !drawn.includes(o)))
    await this.finished()
    return true
  }

  /** Waits for the graphics card to do all it was given, without holding up the page. */
  private async finished(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) await pause(1)
    gl.deleteSync(fence)
  }

  /** Has the graphics card do everything for `objects` except change a pixel: the mask is closed. */
  private drawUnseen(objects: readonly Object3D[]): void {
    const { renderer, scene, mask } = this
    const { background } = scene
    const hidden = scene.children.filter((o) => o.visible && !(o instanceof Light) && !objects.includes(o))
    const guests = objects.filter((o) => !o.parent)
    const culled = meshesIn(objects).filter((mesh) => mesh.frustumCulled)
    for (const o of hidden) o.visible = false
    // Even what is out of sight now may be needed later.
    for (const mesh of culled) mesh.frustumCulled = false
    scene.background = null
    for (const o of guests) scene.add(o)
    // What draws shadows is compiled apart. They are all drawn again before anyone sees them.
    if (!this.shadowed) {
      renderer.shadowMap.needsUpdate = true
      this.aimShadows('all')
      this.shadowed = objects.length > 0
    }
    mask.close()
    mask.visible = true
    renderer.autoClear = false
    // For the canvas. The other target is this small anyway.
    renderer.setScissor(0, 0, 1, 1)
    renderer.setScissorTest(true)
    renderer.setRenderTarget(this.aside)
    renderer.render(scene, this.camera)
    renderer.setRenderTarget(null)
    renderer.autoClear = true
    mask.visible = false
    for (const o of guests) scene.remove(o)
    for (const mesh of culled) mesh.frustumCulled = true
    for (const o of hidden) o.visible = true
    scene.background = background
  }

  /**
   * Frees what `objects` take up on the graphics card. three.js sends shapes and textures back by itself
   * if they are drawn again. What was compiled for them stays, because that takes the longest by far.
   */
  unload(objects: readonly Object3D[]): void {
    for (const mesh of meshesIn(objects)) mesh.geometry.dispose()
    for (const texture of texturesOf(objects)) texture.dispose()
  }

  /** The part of the lamp's view that `points` cover, from 0 to 1. */
  underLamp(points: Vector3[]): Box2 {
    const { shadow } = this.lamp
    return new Box2().setFromPoints(points.map((p) => {
      const { x, y } = corner.copy(p).applyMatrix4(shadow.matrix)
      return new Vector2(x, y)
    }))
  }

  /** Has the shadow map redrawn only inside `part`, and only by what can be seen there. */
  private aimShadows(part: Box2 | 'all'): void {
    const { shadow } = this.lamp
    const { map, camera, mapSize } = shadow
    const texels = part === 'all' || !map ? null : new Box2(
      part.min.clone().multiply(mapSize).floor().subScalar(2),
      part.max.clone().multiply(mapSize).ceil().addScalar(2),
    ).intersect(new Box2(new Vector2(), mapSize.clone()))
    if (map) map.scissorTest = texels !== null
    if (map && texels) {
      const size = texels.getSize(new Vector2())
      map.scissor.set(texels.min.x, texels.min.y, size.x, size.y)
    }
    const toTexels = (p: Vector3) => p.applyMatrix4(shadow.matrix).multiplyScalar(mapSize.x)
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh) || !o.castShadow) return
      const box = texels && o.frustumCulled ? boundsOf(o, toTexels, camera.matrixWorldInverse) : null
      if (!texels || !box || box.intersectsBox(texels)) o.layers.enable(CASTERS)
      else o.layers.disable(CASTERS)
    })
  }

  /** Hides what doesn't reach into any of `patches`, and returns it. */
  private skipOutside(patches: Patch[]): Mesh[] {
    const { camera, renderer } = this
    const size = renderer.getSize(new Vector2())
    const toPixels = (p: Vector3) => {
      p.project(camera)
      return p.set(((p.x + 1) / 2) * size.x, ((p.y + 1) / 2) * size.y, 0)
    }
    const near = patches.map((patch) => new Box2().setFromPoints(patch).expandByScalar(1))
    const skipped: Mesh[] = []
    this.scene.traverseVisible((o) => {
      if (!(o instanceof Mesh) || !o.frustumCulled) return
      const box = boundsOf(o, toPixels, camera.matrixWorldInverse)
      if (box && !near.some((n) => n.intersectsBox(box))) skipped.push(o)
    })
    for (const mesh of skipped) mesh.layers.disable(0)
    return skipped
  }
}
