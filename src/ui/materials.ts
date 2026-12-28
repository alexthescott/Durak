import { MeshPhysicalMaterial, Vector2 } from 'three'
import { backTexture, faceTexture } from './decks'
import type { BackId } from './decks'
import type { Card } from '../engine/cards'
import { glowsAsPrinted } from './shading'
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
export const frontMaterial = (card: Card, deck: BackId): MeshPhysicalMaterial =>
  glowsAsPrinted(new MeshPhysicalMaterial({ ...finish, map: faceTexture(card, deck) }))

export const backMaterial = (deck: BackId): MeshPhysicalMaterial =>
  new MeshPhysicalMaterial({ ...finish, map: backTexture(deck) })
