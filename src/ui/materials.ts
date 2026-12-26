import { MeshPhysicalMaterial, MeshStandardMaterial, Vector2 } from 'three'
import { COLORS, backTexture, faceTexture } from './art'
import type { BackColors } from './art'
import type { Card } from '../engine/cards'
import { normalMap } from './surfaces'

/** The woven "air cushion" embossing on good playing cards. It breaks up the lamp's reflection. */
const linen = normalMap(64, (x, y) => {
  const wave = (v: number) => Math.abs(Math.sin((v / 64) * Math.PI * 8))
  return (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? wave(x) * 0.6 : wave(y) * 0.6
})
linen.repeat.set(9, 12.6)

const finish = {
  roughness: 0.5,
  specularIntensity: 0.6,
  clearcoat: 0.12,
  clearcoatRoughness: 0.38,
  normalMap: linen,
  normalScale: new Vector2(0.16, 0.16),
}

/** Each card gets its own front so it can be dimmed on its own. */
export function frontMaterial(card: Card | null): MeshPhysicalMaterial {
  if (!card) return new MeshPhysicalMaterial({ ...finish, color: COLORS.stock })
  const map = faceTexture(card)
  return new MeshPhysicalMaterial({ ...finish, map, emissiveMap: map })
}

export const backMaterial = (colors: BackColors): MeshPhysicalMaterial =>
  new MeshPhysicalMaterial({ ...finish, map: backTexture(colors) })

export const edgeMaterial = (): MeshStandardMaterial => new MeshStandardMaterial({ color: '#d9d4c7', roughness: 0.9 })
