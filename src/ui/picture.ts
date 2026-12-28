/** Turns the scene into pixels, and as few of them as possible. */
import {
  ACESFilmicToneMapping, Box2, HalfFloatType, Mesh, PCFShadowMap, PMREMGenerator, SRGBColorSpace, Texture, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { Color, Material, Matrix4, Object3D, PerspectiveCamera, Scene, SpotLight } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GlowingOutput, ReusableBloom } from './bloom'
import { Mask, boxAround } from './patches'
import type { Patch } from './patches'
import { pause } from './work'

/** What changed since the last time, apart from where things are. */
export interface Changes {
  /** The part of the lamp's view in which something that casts a shadow moved, from 0 to 1. */
  shadows: Box2 | 'all' | 'none'
  /** Whether anything glows, and if so, whether the glow already worked out is still right. */
  glow: 'none' | 'same' | 'fresh'
}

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
  /** Whether part of the picture has ever been drawn on its own. */
  private warm = false
  /** Whether bloom has ever been worked out. */
  private bloomed = false
  /** The size and sharpness it was last given. */
  private shape = ''

  constructor(
    canvas: HTMLCanvasElement, private scene: Scene, private camera: PerspectiveCamera, private lamp: SpotLight, readonly rich: boolean,
  ) {
    // The composer smooths edges itself. The picture is kept because often only part is redrawn.
    this.renderer = new WebGLRenderer({ canvas, antialias: !rich, preserveDrawingBuffer: true })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // The soft one: three.js folded PCFSoftShadowMap into this type.
    this.renderer.shadowMap.type = PCFShadowMap
    // Lights never move, so shadows are only redrawn when a card does.
    this.renderer.shadowMap.autoUpdate = false
    lamp.shadow.camera.layers.set(CASTERS)
    this.addReflections()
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

  /** What shiny things reflect: a plain, softly lit room. */
  private addReflections(): void {
    const pmrem = new PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
  }

  /**
   * Call when the graphics card has lost its memory. Three.js uploads textures and shapes again
   * by itself, but the reflections were made on the card, so there is no copy.
   */
  restore(): void {
    this.warm = this.bloomed = false
    this.scene.environment?.dispose()
    this.addReflections()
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

  /** Renders the whole picture, or only what lies inside `patches`. Returns false if none of that is on screen. */
  paint(patches: Patch[] | null, { shadows, glow }: Changes): boolean {
    const { renderer, composer, bloom, scene, mask } = this
    const size = renderer.getSize(new Vector2())
    const background = scene.background as Color
    const partly = patches !== null && mask.open(patches, size, background)
    const area = partly ? boxAround(patches, new Box2(), size) : new Box2(new Vector2(), size)
    if (area.isEmpty()) return false

    renderer.shadowMap.needsUpdate = shadows !== 'none'
    if (shadows !== 'none') this.aimShadows(shadows)
    const skipped = partly ? this.skipOutside(patches) : []
    mask.visible = partly
    // The mask lays down the background where it is needed.
    renderer.autoClear = this.scenery.clear = !partly
    if (partly) scene.background = null

    const { x, y } = area.getSize(new Vector2())
    renderer.setScissor(area.min.x, area.min.y, x, y)
    renderer.setScissorTest(partly)
    if (composer) {
      bloom.enabled = glow === 'fresh'
      this.bloomed ||= bloom.enabled
      this.output.glow = glow === 'none' ? null : bloom.glow
      const { readBuffer } = composer
      readBuffer.scissorTest = partly
      // Rounded the way the renderer rounds its own.
      readBuffer.scissor.set(area.min.x, area.min.y, x, y).multiplyScalar(renderer.getPixelRatio()).round()
      composer.render()
    } else renderer.render(scene, this.camera)

    scene.background = background
    renderer.autoClear = true
    mask.visible = false
    for (const mesh of skipped) mesh.layers.enable(0)
    if (!this.warm) {
      // Drawing a corner compiles everything the mask needs, so the first card to move doesn't wait for it.
      this.warm = true
      this.paint([[new Vector2(0, 0), new Vector2(2, 0), new Vector2(0, 2)]], { shadows: 'none', glow: glow === 'none' ? glow : 'same' })
    }
    return true
  }

  /**
   * Has the graphics card do all it must before it can draw `object`, so that nothing has to wait when it
   * comes into the scene. Done once the card has really finished.
   */
  async load(object: Object3D): Promise<void> {
    await this.compile(object)
    // It may have come into the scene meanwhile, and then it was drawn already.
    if (object.parent) return
    for (const texture of texturesOf([object])) this.renderer.initTexture(texture)
    // Graphics cards put off the last of the work until something is really drawn.
    this.drawUnseen(object)
    if (this.composer && !this.bloomed) {
      this.bloomed = true
      const { writeBuffer, readBuffer } = this.composer
      this.bloom.render(this.renderer, writeBuffer, readBuffer, 0, false)
      this.renderer.setRenderTarget(null)
    }
    await this.finished()
  }

  /** Compiles what it takes to draw `object`. The browser does it on the side if it can. */
  private async compile(object: Object3D): Promise<void> {
    if (object.parent) return
    const { renderer } = this
    // What is compiled depends on where it will be drawn.
    renderer.setRenderTarget(this.aside)
    const compiled = renderer.compileAsync(object, this.camera, this.scene)
    renderer.setRenderTarget(null)
    await compiled
  }

  /** Waits for the graphics card to do all it was given, without holding up the page. */
  private async finished(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) await pause(4)
    gl.deleteSync(fence)
  }

  /** Has the graphics card do everything for `object` except change a pixel: the mask is closed. */
  private drawUnseen(object: Object3D): void {
    const { renderer, scene, mask } = this
    const { background } = scene
    scene.background = null
    scene.add(object)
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
    scene.remove(object)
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
