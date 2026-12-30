/** Turns the scene into pixels, and as few of them as possible. */
import {
  ACESFilmicToneMapping, BackSide, Box2, DoubleSide, HalfFloatType, InstancedMesh, Light, Mesh, MeshDepthMaterial, PCFShadowMap, PlaneGeometry, SRGBColorSpace, Texture, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { Color, Material, Matrix4, MeshStandardMaterial, Object3D, PerspectiveCamera, Scene, SpotLight } from 'three'
import { GlowingOutput, ReusableBloom } from './bloom'
import { Mask, boxAround, grouped } from './patches'
import type { Patch } from './patches'
import { fetchReflections, makeReflections, unpack } from './reflections'
import { pause } from './work'

/** What changed since the last time, apart from where things are. */
export interface Changes {
  /** The parts of the lamp's view in which something that casts a shadow moved, from 0 to 1. */
  shadows: readonly Box2[] | 'all' | 'none'
  /** Whether anything glows, and if so, whether the glow already worked out is still right, or in which part of the screen it isn't. */
  glow: 'none' | 'same' | 'fresh' | Box2
}

/** How many parts a picture that takes long is drawn in. */
const STRIPS = 6
/** What a part of the picture has to save to be drawn apart from the others, in square pixels, and the same for shadows, as a part of all of them. */
const APART = 150_000
const SHADOWS_APART = 0.03
/** The layer of whatever is drawn into the shadow map next. */
const CASTERS = 1
/** Shadows need to know how far away things are, and nothing else. */
const DEPTH = new MeshDepthMaterial({ colorWrite: false })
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
  /** Holds the picture before the glow is added, from frame to frame. Null on phones, where bloom costs more battery than it's worth. */
  private buffer: WebGLRenderTarget | null = null
  /** Like that one, but tiny. Null on phones, which draw straight to the canvas. */
  private aside: WebGLRenderTarget | null = null
  /** Card stock sits just under the threshold: flames and polished brass glow, faces stay crisp. */
  private bloom = new ReusableBloom(new Vector2(1, 1), 0.3, 0.5, 1.5)
  private output = new GlowingOutput()
  private mask = new Mask()
  /** Whether the reflections are there, and everything that every picture needs is compiled. */
  private opened: Promise<void> | undefined
  private glowOpened: Promise<void> | undefined
  /** The parts of the shadow map to draw next. */
  private shadowParts: (Box2 | 'all')[] = []
  /** What the shaders for shadows are compiled for: anything that isn't the canvas. */
  private elsewhere = new WebGLRenderTarget(1, 1)
  /** Whether anything has ever been drawn into the shadow map. */
  private shadowed = false
  /** Where whatever can't move is on the screen, for as long as the view doesn't change. Null reaches behind the viewer. */
  private places = new Map<Mesh, Box2 | null>()
  /** The size and sharpness it was last given. */
  private shape = ''

  constructor(
    private canvas: HTMLCanvasElement, private scene: Scene, private camera: PerspectiveCamera, private lamp: SpotLight, readonly rich: boolean,
  ) {
    // Browsers go to some trouble to show a canvas that was touched, even if it is still empty.
    canvas.style.visibility = 'hidden'
    // The buffer smooths edges itself. The picture is kept because often only part is redrawn.
    this.renderer = new WebGLRenderer({ canvas, antialias: !rich, preserveDrawingBuffer: true })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // The soft one: three.js folded PCFSoftShadowMap into this type.
    this.renderer.shadowMap.type = PCFShadowMap
    // Lights never move, so shadows are only redrawn when a card does.
    this.renderer.shadowMap.autoUpdate = false
    // three.js would go by material, but every card has its own, and those in a hand cover each other.
    this.renderer.setOpaqueSort((a, b) =>
      a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || (a.renderOrder > 0 ? a.material.id - b.material.id : 0) || a.z - b.z || a.id - b.id)
    lamp.shadow.camera.layers.set(CASTERS)
    this.splitShadows()
    void fetchReflections().catch(() => {})
    scene.add(this.mask)

    if (rich) {
      this.buffer = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, resolveDepthBuffer: false })
      this.aside = this.buffer.clone()
      this.output.renderToScreen = true
    }
  }

  /** Things that move far apart from each other cast shadows far apart, so each part of the shadow map is drawn by itself. */
  private splitShadows(): void {
    const { shadowMap } = this.renderer
    const draw = shadowMap.render
    shadowMap.render = (...args) => {
      // Drawing a sheet for the glow or the screen goes through here too, without lights.
      if (args[0].length === 0) return
      for (const part of this.shadowParts.splice(0)) {
        shadowMap.needsUpdate = true
        this.aimShadows(part)
        draw.apply(shadowMap, args)
      }
    }
  }

  /** Gets everything ready that has nothing to do with what is in the picture. Safe to call again. */
  private open(): Promise<void> {
    return (this.opened ??= this.addReflections().then(async () => {
      this.drawUnseen([])
      await this.finished()
    }))
  }

  /** The same for the glow, which not every table has. */
  openGlow(): Promise<void> {
    return (this.glowOpened ??= this.open().then(async () => {
      const { bloom, buffer, renderer } = this
      if (!buffer) return
      const sheet = new Mesh(new PlaneGeometry())
      sheet.frustumCulled = false
      renderer.setRenderTarget(bloom.renderTargetBright)
      for (const material of bloom.materials) {
        sheet.material = material
        renderer.compile(sheet, this.camera, this.scene)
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
    this.opened = this.glowOpened = undefined
    this.shadowed = false
    // three.js starts over with a new shadow map.
    this.splitShadows()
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
    if (!this.buffer) return
    const { x, y } = this.renderer.getDrawingBufferSize(new Vector2())
    for (const part of [this.buffer, this.bloom, this.output]) part.setSize(x, y)
  }

  /**
   * Renders the whole picture, or only what lies inside `patches`. If that is an empty list, it only shows what was rendered
   * before, with the glow brought up to date.
   * Returns false if none of that is on screen. If it stays `unseen`, the canvas is left as it is.
   */
  paint(patches: Patch[] | null, { shadows, glow }: Changes, unseen = false): boolean {
    const { renderer, buffer, bloom, output, mask } = this
    const size = renderer.getSize(new Vector2())
    if (!patches) this.places.clear()
    const freshGlow = buffer !== null && typeof glow === 'object' ? glow : null
    // Phones draw straight to the canvas, and there every part costs as much as all of it.
    const parts = patches && (buffer ? grouped(patches, (p) => boxAround([p], new Box2(), size), APART) : [{ things: patches }])
      .map(({ things }) => ({ patches: things, box: boxAround(things, new Box2(), size) }))
      .filter(({ box }) => !box.isEmpty())
    if (parts?.length === 0 && (patches!.length > 0 || !buffer)) return false
    this.shadowParts = shadows === 'none' ? [] : shadows === 'all' ? ['all'] : grouped(shadows, (box) => box, SHADOWS_APART).map(({ box }) => box)

    // From here on they belong to a picture. Getting another table ready must leave them alone, even between two strips of this one.
    if (shadows === 'all') this.shadowed = true

    // The glow reaches further than whatever it comes from, so then all of it is shown, once everything is drawn.
    const together = freshGlow !== null || glow === 'fresh'
    const show = (part: Box2 | null) => {
      output.glow = glow === 'none' ? null : bloom.glow
      output.parts = part && mask.geometry
      const { x, y } = (part ?? new Box2(new Vector2(), size)).getSize(new Vector2())
      renderer.setScissor(part?.min.x ?? 0, part?.min.y ?? 0, x, y)
      renderer.setScissorTest(part !== null)
      this.block()
      output.render(renderer, buffer!, buffer!, 0, false)
      renderer.autoClear = true
    }
    if (!parts) this.renderPart(null, size)
    for (const part of parts ?? []) {
      const partly = this.renderPart(part, size)
      if (buffer && !unseen && !together) show(partly ? part.box : null)
    }
    if (!buffer || unseen) return true
    if (together) {
      const ratio = renderer.getPixelRatio()
      this.workOutGlow(freshGlow && new Box2(freshGlow.min.clone().multiplyScalar(ratio).floor(), freshGlow.max.clone().multiplyScalar(ratio).ceil()))
    }
    if (together || !parts || parts.length === 0) show(null)
    return true
  }

  /** Has the depth buffer say that something right in front of the viewer hides everything. */
  private block(): void {
    const { renderer } = this
    const { depth } = renderer.state.buffers
    renderer.autoClear = false
    depth.setMask(true)
    depth.setClear(0)
    renderer.clear(false, true, false)
    depth.setClear(1)
  }

  /** Renders everything in one part of the picture, or all of it, but doesn't show it yet if there is a buffer for it. Returns whether it was only the part. */
  private renderPart(part: { patches: Patch[]; box: Box2 } | null, size: Vector2): boolean {
    const { renderer, buffer, scene, mask } = this
    const background = scene.background as Color
    const partly = part !== null && mask.open(part.patches, size, background)
    const { min, max } = partly ? part.box : new Box2(new Vector2(), size)
    const skipped = partly ? this.skipOutside(part.patches) : []
    mask.visible = partly
    // The mask lays down the background where it is needed.
    renderer.autoClear = !partly
    if (partly) scene.background = null
    if (buffer) {
      buffer.scissorTest = partly
      // Rounded the way the renderer rounds its own.
      buffer.scissor.set(min.x, min.y, max.x - min.x, max.y - min.y).multiplyScalar(renderer.getPixelRatio()).round()
      renderer.setRenderTarget(buffer)
    } else {
      renderer.setScissor(min.x, min.y, max.x - min.x, max.y - min.y)
      renderer.setScissorTest(partly)
    }
    if (partly) this.block()
    renderer.render(scene, this.camera)
    renderer.setRenderTarget(null)
    scene.background = background
    renderer.autoClear = true
    mask.visible = false
    for (const mesh of skipped) mesh.layers.enable(0)
    return partly
  }

  /**
   * Renders the whole picture in strips, with the page and everything else getting a turn in between, and shows it once
   * it is complete. For when there is a lot to do that nobody has seen yet.
   */
  async paintInTurns(glow: 'none' | 'fresh', wanted: () => boolean): Promise<boolean> {
    const { x: width, y: height } = this.renderer.getSize(new Vector2())
    this.places.clear()
    const { canvas, buffer } = this
    // Without a buffer to collect them in, the strips go straight to the canvas.
    if (!buffer) canvas.style.visibility = 'hidden'
    let done = false
    try {
      for (let i = 0; i < STRIPS; i++) {
        // They overlap. Unless a pixel of the page is a whole number of pixels on the screen, they would leave gaps if they only met.
        const [top, bottom] = [Math.max(0, Math.round((i / STRIPS) * height) - 1), Math.round(((i + 1) / STRIPS) * height)]
        const strip = [[0, top], [width, top], [width, bottom], [0, bottom]].map(([x, y]) => new Vector2(x, y))
        this.paint([strip], { shadows: i === 0 ? 'all' : 'none', glow: 'none' }, true)
        await this.finished()
        if (!wanted()) return false
      }
      if (buffer && glow === 'fresh') {
        await this.openGlow()
        this.workOutGlow(null)
        await this.finished()
        if (!wanted()) return false
      }
      done = true
      if (!buffer) return true
      this.paint([], { shadows: 'none', glow: glow === 'fresh' ? 'same' : 'none' })
      await this.finished()
      return true
    } finally {
      if (done) canvas.style.visibility = ''
    }
  }

  /** Works out the glow for what is in the buffer now, but doesn't show it yet. */
  private workOutGlow(changed: Box2 | null): void {
    const { bloom, buffer, renderer } = this
    bloom.changed = changed
    bloom.render(renderer, buffer!, buffer!)
    renderer.setRenderTarget(null)
  }

  /**
   * Gets everything compiled and sent that it takes to draw `objects`, all in one go, because somebody is waiting for them.
   * What graphics cards put off until something is really drawn is left for `paintInTurns`.
   */
  async rush(objects: readonly Object3D[]): Promise<void> {
    await this.open()
    const { renderer } = this
    renderer.setRenderTarget(this.aside)
    for (const object of objects) if (!object.parent) renderer.compile(object, this.camera, this.scene)
    // Whatever is there already, like the cards. None of the furniture is, until the first table comes in.
    renderer.compile(this.scene, this.camera)
    this.compileShadows([...objects, this.scene])
    renderer.setRenderTarget(null)
    for (const texture of texturesOf(objects)) renderer.initTexture(texture)
    await this.finished()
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
      this.compileShadows([object])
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

  /** What draws shadows is compiled apart. three.js would only begin with that once it draws the first one, with the page waiting for it. */
  private compileShadows(objects: readonly Object3D[]): void {
    const casters = meshesIn(objects).filter((mesh) => mesh.castShadow)
    const { renderer, scene } = this
    const { fog } = scene
    renderer.setRenderTarget(this.elsewhere)
    // The way three.js goes about it: without fog, and from behind.
    scene.fog = null
    // One for things that come in numbers, and one for all others.
    for (const mesh of [casters.find((m) => m instanceof InstancedMesh), casters.find((m) => !(m instanceof InstancedMesh))]) {
      if (!mesh) continue
      const material = mesh.material as MeshStandardMaterial
      mesh.material = Object.assign(DEPTH, { map: material.map, side: material.side === DoubleSide ? DoubleSide : BackSide })
      renderer.compile(mesh, this.camera, scene)
      mesh.material = material
    }
    scene.fog = fog
  }

  /** Waits for the graphics card to do all it was given, without holding up the page. */
  private async finished(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) await pause(1)
    gl.deleteSync(fence)
    // Linking goes on beside everything else, and doesn't count as work. Asking for a result before it is there would hold up the page.
    const linked = () => (this.renderer.info.programs as unknown as { isReady(): boolean }[]).every((program) => program.isReady())
    while (!gl.isContextLost() && !linked()) await pause(1)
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
      this.shadowParts = ['all']
      this.shadowed = objects.length > 0
    }
    mask.close()
    mask.visible = true
    // For the canvas. The other target is this small anyway.
    renderer.setScissor(0, 0, 1, 1)
    renderer.setScissorTest(true)
    renderer.setRenderTarget(this.aside)
    this.block()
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
      o.customDepthMaterial ??= DEPTH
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
      let box = this.places.get(o)
      if (box === undefined) {
        box = boundsOf(o, toPixels, camera.matrixWorldInverse)
        if (!o.matrixAutoUpdate && o.parent !== this.scene) this.places.set(o, box)
      }
      if (box && !near.some((n) => n.intersectsBox(box))) skipped.push(o)
    })
    for (const mesh of skipped) mesh.layers.disable(0)
    return skipped
  }
}
