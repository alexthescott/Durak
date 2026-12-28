/** Textures for tables, blankets and floors, measured in card widths. */
import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three'
import type { Texture } from 'three'
import { order } from './easel'
import { paint } from './paint'
import type { Recipe } from './paint'
import { complete, once } from './work'
import type { Lazy } from './work'

type Without<R> = R extends [infer K, number, ...infer How] ? [K, ...How] : never
type Painting = Without<Recipe>

const recipeFor = ([kind, ...how]: Painting): Recipe => [kind, Math.floor(1 + Math.random() * 2147483645), ...how] as Recipe

function tiled(picture: ConstructorParameters<typeof CanvasTexture>[0], span: number, plain: boolean): Texture {
  const t = new CanvasTexture(picture)
  t.colorSpace = plain ? NoColorSpace : SRGBColorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(1 / span, 1 / span)
  t.anisotropy = 8
  return t
}

/** A painting that covers `span` units of table and is painted once, so turning a phone doesn't paint it again. `plain` ones aren't colours. */
export const surface = (span: number, painting: Painting, plain = false): Lazy<Texture> => once(function* () {
  const asked = order(recipeFor(painting))
  yield asked.promise
  const { done, recipe } = asked
  // Whoever can't wait for the worker has it painted here.
  const t = tiled(done ?? (yield* paint(recipe)), span, plain)
  // The worker already turned it over, because browsers don't do that for pictures from there.
  if (done) t.flipY = false
  return t
})

/** One that is too small to be worth asking the worker for. */
export const smallSurface = (span: number, painting: Painting): Texture => tiled(complete(paint(recipeFor(painting))), span, false)

/** Uneven wear, for roughness maps. */
export const smudges = (span: number, strength?: number): Lazy<Texture> => surface(span, strength === undefined ? ['smudges'] : ['smudges', strength], true)

/** Over-and-under threads, for cloth. */
export function weave(): DataTexture {
  const t = normalMap(64, (x, y) => {
    const over = (Math.floor(x / 8) + Math.floor(y / 8)) % 2
    return Math.sin((((over ? x : y) % 8) / 8) * Math.PI) * 1.4
  })
  t.repeat.set(5, 5)
  return t
}

/** Turns a height function into a repeating normal map. */
export function normalMap(size: number, height: (x: number, y: number) => number): DataTexture {
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x, y)
  const data = new Uint8Array(size * size * 4)
  const px = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = px(x - 1, y) - px(x + 1, y)
      const dy = px(x, y - 1) - px(x, y + 1)
      const len = Math.hypot(dx, dy, 1)
      data.set([(dx / len) * 127 + 128, (dy / len) * 127 + 128, 127 / len + 128, 255], (y * size + x) * 4)
    }
  }
  const t = new DataTexture(data, size, size)
  t.wrapS = t.wrapT = RepeatWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}
