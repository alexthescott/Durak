import type { IUniform, WebGLRenderer, WebGLRenderTarget } from 'three'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

/**
 * Bloom that can be laid over a partly redrawn picture. Cards never glow, so while only they are
 * moving the glow already worked out is still right, and just needs blending in again.
 */
export class ReusableBloom extends UnrealBloomPass {
  reuse = false

  override render(
    renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget, delta: number, mask: boolean,
  ): void {
    if (!this.reuse) return super.render(renderer, writeBuffer, readBuffer, delta, mask)
    // The last step of UnrealBloomPass.render, on its own.
    const { autoClear } = renderer
    renderer.autoClear = false
    const { _fsQuad: quad } = this as unknown as { _fsQuad: FullScreenQuad }
    quad.material = this.blendMaterial
    ;(this.copyUniforms as { tDiffuse: IUniform }).tDiffuse.value = this.renderTargetsHorizontal[0]!.texture
    renderer.setRenderTarget(readBuffer)
    quad.render(renderer)
    renderer.autoClear = autoClear
  }
}
