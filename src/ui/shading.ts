/** Spares graphics cards from looking up the same point of the same picture twice, which is a good part of what a pixel costs. */
import { ShaderChunk } from 'three'
import type { MeshPhysicalMaterial, MeshStandardMaterial } from 'three'

function replaced(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`three.js has changed, and has no ${from}`)
  return text.replace(from, to)
}

/** For a material that glows, if it does at all, in the colours of its own picture. That is like having it as `emissiveMap` too. */
export function glowsAsPrinted<M extends MeshPhysicalMaterial | MeshStandardMaterial>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = replaced(shader.fragmentShader, '#include <emissivemap_fragment>', 'totalEmissiveRadiance *= sampledDiffuseColor.rgb;')
  }
  material.customProgramCacheKey = () => 'glows as printed'
  return material
}

const BUMPS = 'vec2 dHdxy_fwd() {'
const HERE = 'texture2D( bumpMap, vBumpMapUv ).x'
/** For a material with the same picture as `map` and as `bumpMap`. */
export function feelsAsPainted<M extends MeshPhysicalMaterial | MeshStandardMaterial>(material: M): M {
  material.onBeforeCompile = (shader) => {
    const bumps = replaced(replaced(ShaderChunk.bumpmap_pars_fragment, BUMPS, 'vec2 dHdxy_fwd( float here ) {'), HERE, 'here')
    shader.fragmentShader = replaced(shader.fragmentShader, '#include <bumpmap_pars_fragment>', bumps)
    shader.fragmentShader = replaced(shader.fragmentShader, '#include <normal_fragment_maps>', replaced(ShaderChunk.normal_fragment_maps, 'dHdxy_fwd()', 'dHdxy_fwd( sampledDiffuseColor.x )'))
  }
  material.customProgramCacheKey = () => 'feels as painted'
  return material
}
