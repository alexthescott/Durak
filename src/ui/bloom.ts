import { Box2, DataTexture, GreaterDepth, Vector2 } from 'three'
import type { BufferGeometry, IUniform, Mesh, ShaderMaterial, Texture, WebGLRenderer, WebGLRenderTarget } from 'three'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

/** How far each of the five blurs reaches, in its own pixels. Each has half as many of them as the one before. */
const REACH = [6, 10, 14, 18, 22]
const [SIDEWAYS, DOWN] = [new Vector2(1, 0), new Vector2(0, 1)]

/** Has only what lies inside `area` drawn into `target`, or all of it. */
function aim(target: WebGLRenderTarget, area: Box2 | null, across = 0, down = across): void {
  target.scissorTest = area !== null
  if (!area) return
  const reach = new Vector2(across, down)
  const box = new Box2(area.min.clone().sub(reach), area.max.clone().add(reach)).intersect(new Box2(new Vector2(), new Vector2(target.width, target.height)))
  const { x, y } = box.getSize(new Vector2())
  target.scissor.set(box.min.x, box.min.y, x, y)
}

/**
 * Bloom that is only worked out, not drawn: `GlowingOutput` adds it on the way to the screen. Cards
 * never glow, so while only they are moving, the glow already worked out is still right. It isn't once
 * they come to rest on top of something that does, such as a golden rim behind your hand.
 */
export class ReusableBloom extends UnrealBloomPass {
  /** The only part of the picture that changed since the last time, in pixels, or null for all of it. */
  changed: Box2 | null = null
  private quad = new FullScreenQuad()

  constructor(...args: ConstructorParameters<typeof UnrealBloomPass>) {
    super(...args)
    // The blurs differ only in how far they reach. As a number instead of a part of the shader, that takes compiling one, not five.
    const [from, to] = ['i < KERNEL_PAIRS', 'i < pairs']
    const most = Math.max(...this.separableBlurMaterials.map(({ defines }) => defines.KERNEL_PAIRS as number))
    const padded = (list: number[]) => [...list, ...Array<number>(most - list.length).fill(0)]
    for (const blur of this.separableBlurMaterials) {
      if (!blur.fragmentShader.includes(from)) throw new Error('UnrealBloomPass has changed')
      const { gaussianOffsets, gaussianWeights } = blur.uniforms
      blur.uniforms.pairs = { value: blur.defines.KERNEL_PAIRS as number }
      gaussianOffsets!.value = padded(gaussianOffsets!.value as number[])
      gaussianWeights!.value = padded(gaussianWeights!.value as number[])
      blur.defines.KERNEL_PAIRS = most
      blur.fragmentShader = `uniform int pairs;\n${blur.fragmentShader.replace(from, to)}`
    }
  }

  get glow(): Texture {
    return this.renderTargetsHorizontal[0]!.texture
  }

  /** The same steps as in three.js, but only where they can make a difference. three.js also blends the glow into the picture, which means smoothing every pixel a second time. */
  override render(renderer: WebGLRenderer, _: WebGLRenderTarget, { texture }: WebGLRenderTarget): void {
    /** What can have changed so far, in the pixels of the blur in question. */
    let area = this.changed
    const halve = () => {
      if (area) area = new Box2(area.min.clone().multiplyScalar(0.5).floor().subScalar(1), area.max.clone().multiplyScalar(0.5).ceil().addScalar(1))
    }
    const draw = (material: ShaderMaterial, to: WebGLRenderTarget) => {
      this.quad.material = material
      renderer.setRenderTarget(to)
      this.quad.render(renderer)
    }
    halve()
    let from = this.renderTargetBright
    aim(from, area)
    this.materialHighPassFilter.uniforms.tDiffuse!.value = texture
    draw(this.materialHighPassFilter, from)
    this.separableBlurMaterials.forEach((blur, i) => {
      const reach = REACH[i]!
      const [sideways, down] = [this.renderTargetsHorizontal[i]!, this.renderTargetsVertical[i]!]
      if (i > 0) halve()
      // Up and down comes second, and needs that much more of what was blurred sideways.
      aim(sideways, area, reach, reach * 2)
      aim(down, area, reach)
      if (area) area = area.clone().expandByScalar(reach)
      for (const [direction, source, to] of [[SIDEWAYS, from, sideways], [DOWN, sideways, down]] as const) {
        Object.assign(blur.uniforms.colorTexture!, { value: source.texture })
        Object.assign(blur.uniforms.direction!, { value: direction })
        draw(blur, to)
      }
      from = down
    })
    // The widest blur reaches most of the screen, so this is done for all of it.
    aim(this.renderTargetsHorizontal[0]!, null)
    this.compositeMaterial.uniforms.bloomRadius!.value = this.radius
    draw(this.compositeMaterial, this.renderTargetsHorizontal[0]!)
  }

  /** Everything it takes to work it out, for compiling ahead. */
  get materials(): ShaderMaterial[] {
    return [this.materialHighPassFilter, ...this.separableBlurMaterials, this.compositeMaterial]
  }
}

const NO_GLOW = new DataTexture(new Uint8Array(4), 1, 1)
NO_GLOW.needsUpdate = true

/** The last step to the screen, which also lays the glow over the picture. */
export class GlowingOutput extends OutputPass {
  private added: IUniform<Texture> = { value: NO_GLOW }
  private pixel: IUniform<Vector2> = { value: new Vector2() }
  private sheet: Mesh
  private whole: BufferGeometry

  constructor() {
    super()
    Object.assign(this.uniforms, { tGlow: this.added, pixel: this.pixel })
    this.material.uniforms = this.uniforms
    const plain = 'gl_FragColor = texture2D( tDiffuse, vUv );'
    if (!this.material.fragmentShader.includes(plain)) throw new Error('OutputPass has changed')
    this.material.fragmentShader = this.material.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform sampler2D tGlow;\nuniform vec2 pixel;')
      .replace(plain, 'vec2 at = gl_FragCoord.xy * pixel;\ngl_FragColor = texture2D( tDiffuse, at );\ngl_FragColor.rgb += texture2D( tGlow, at ).rgb;')
    this.material.vertexShader = 'attribute vec3 position;\nvoid main() { gl_Position = vec4( position.xy, 1.0, 1.0 ); }'
    this.material.depthFunc = GreaterDepth
    this.material.depthTest = this.material.depthWrite = true
    this.sheet = (this as unknown as { _fsQuad: { _mesh: Mesh } })._fsQuad._mesh
    this.sheet.frustumCulled = false
    this.whole = this.sheet.geometry
  }

  /** `width` and `height` are in pixels. */
  override setSize(width: number, height: number): void {
    this.pixel.value.set(1 / width, 1 / height)
  }

  /** Draws only these triangles, in the same place as on the screen, or everything. Pixels in several of them are drawn once, if the depth buffer is at 0 before. */
  set parts(triangles: BufferGeometry | null) {
    this.sheet.geometry = triangles ?? this.whole
  }

  set glow(texture: Texture | null) {
    this.added.value = texture ?? NO_GLOW
  }
}
