/** Turns the scene into pixels, and as few of them as possible. */
import {
  ACESFilmicToneMapping, Box2, HalfFloatType, PCFShadowMap, PMREMGenerator, SRGBColorSpace, Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { PerspectiveCamera, Scene } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ReusableBloom } from './bloom'

export const areaSize = (b: Box2) => (b.max.x - b.min.x) * (b.max.y - b.min.y)

/** Joins areas wherever drawing them together is cheaper than drawing them one by one. */
export function joinAreas(areas: Box2[]): Box2[] {
  const out: Box2[] = []
  for (let next of areas) {
    for (let i = 0; i < out.length; i++) {
      const both = next.clone().union(out[i]!)
      if (areaSize(both) > areaSize(next) + areaSize(out[i]!)) continue
      out.splice(i, 1)
      next = both
      // It has grown, so it may now reach ones it missed before.
      i = -1
    }
    out.push(next)
  }
  return out
}

/** What changed since the last time, apart from where things are. */
export interface Changes {
  /** Something that casts a shadow moved. */
  shadows: boolean
  /** Whether anything glows, and if so, whether the glow already worked out is still right. */
  glow: 'none' | 'same' | 'fresh'
}

export class Picture {
  readonly renderer: WebGLRenderer
  /** Null on phones, where bloom costs more battery than it's worth. */
  private composer: EffectComposer | null = null
  private bloom = new ReusableBloom(new Vector2(1, 1), 0.3, 0.5, 1.5)

  constructor(canvas: HTMLCanvasElement, private scene: Scene, private camera: PerspectiveCamera, rich: boolean) {
    // The composer smooths edges itself. The picture is kept because often only part is redrawn.
    this.renderer = new WebGLRenderer({ canvas, antialias: !rich, preserveDrawingBuffer: true })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    // The soft one: three.js folded PCFSoftShadowMap into this type.
    this.renderer.shadowMap.type = PCFShadowMap
    // Lights never move, so shadows are only redrawn when a card does.
    this.renderer.shadowMap.autoUpdate = false
    this.addReflections()

    if (rich) {
      const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 })
      this.composer = new EffectComposer(this.renderer, target)
      this.composer.addPass(new RenderPass(scene, camera))
      // Card stock sits just under the threshold: flames and polished brass glow, faces stay crisp.
      this.composer.addPass(this.bloom)
      const output = new OutputPass()
      // Keeps the picture in one buffer from frame to frame, so part of it can be redrawn in place.
      output.needsSwap = false
      this.composer.addPass(output)
    }
  }

  /** What shiny things reflect: a plain, softly lit room. */
  private addReflections(): void {
    const pmrem = new PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
  }

  /**
   * Call when the graphics card has forgotten everything. Three.js uploads textures and shapes again
   * by itself, but the reflections were made on the card, so there is no copy.
   */
  restore(): void {
    this.scene.environment?.dispose()
    this.addReflections()
  }

  resize(width: number, height: number): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(width, height, false)
    this.composer?.setPixelRatio(this.renderer.getPixelRatio())
    this.composer?.setSize(width, height)
  }

  /** Renders the whole picture, or only what lies inside `area` (CSS pixels from the bottom left). */
  paint(area: Box2 | null, { shadows, glow }: Changes): void {
    const { renderer, composer, bloom } = this
    renderer.shadowMap.needsUpdate = shadows

    if (area) {
      const size = area.getSize(new Vector2())
      renderer.setScissor(area.min.x, area.min.y, size.x, size.y)
    }
    renderer.setScissorTest(area !== null)
    if (composer) {
      bloom.enabled = glow !== 'none'
      bloom.reuse = glow === 'same'
      const { readBuffer } = composer
      readBuffer.scissorTest = area !== null
      if (area) {
        // Rounded the way the renderer rounds its own.
        const size = area.getSize(new Vector2())
        readBuffer.scissor.set(area.min.x, area.min.y, size.x, size.y).multiplyScalar(renderer.getPixelRatio()).round()
      }
      composer.render()
    } else renderer.render(this.scene, this.camera)
  }
}
