import { DataTexture } from 'three'
import type { IUniform, Texture, WebGLRenderer, WebGLRenderTarget } from 'three'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

/**
 * Bloom that is only worked out, not drawn: `GlowingOutput` adds it on the way to the screen. Cards
 * never glow, so while only they are moving, the glow already worked out is still right. It isn't once
 * they come to rest on top of something that does, such as a golden rim behind your hand.
 */
export class ReusableBloom extends UnrealBloomPass {
  get glow(): Texture {
    return this.renderTargetsHorizontal[0]!.texture
  }

  override render(
    renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget, delta: number, mask: boolean,
  ): void {
    // Blending it into a buffer with several samples per pixel means smoothing every pixel a second time.
    this.blendMaterial.visible = false
    super.render(renderer, writeBuffer, readBuffer, delta, mask)
  }
}

const NO_GLOW = new DataTexture(new Uint8Array(4), 1, 1)
NO_GLOW.needsUpdate = true

/** The last step to the screen, which also lays the glow over the picture. */
export class GlowingOutput extends OutputPass {
  private added: IUniform<Texture> = { value: NO_GLOW }

  constructor() {
    super()
    this.uniforms.tGlow = this.added
    this.material.uniforms = this.uniforms
    const plain = 'gl_FragColor = texture2D( tDiffuse, vUv );'
    if (!this.material.fragmentShader.includes(plain)) throw new Error('OutputPass has changed')
    this.material.fragmentShader = this.material.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform sampler2D tGlow;')
      .replace(plain, `${plain}\ngl_FragColor.rgb += texture2D( tGlow, vUv ).rgb;`)
  }

  set glow(texture: Texture | null) {
    this.added.value = texture ?? NO_GLOW
  }
}
