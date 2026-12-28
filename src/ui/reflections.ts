/**
 * What shiny things reflect: a plain, softly lit room, in ever rougher versions, from a mirror to chalk. The room never
 * changes, so `npm run reflections` has three.js make them once, and they are packed into `room.bin`. Making them took a
 * graphics card longer than the first picture of the table did.
 */
import { CompressedCubeTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, PMREMGenerator, RGBAFormat } from 'three'
import type { Texture, WebGLRenderer } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import packed from './room.bin?url'

/** How wide each side of the room is as a mirror sees it. Every step after that is half as wide. */
export const SIZE = 256
/** The last one is 8 wide, and as rough as can be. */
export const LEVELS = 6
/** One, as a number of 16 bits. */
const ONE = 0x3c00

/** Has the graphics card make them, which can take a second. */
export function makeReflections(renderer: WebGLRenderer): Texture {
  const generator = new PMREMGenerator(renderer)
  const { texture } = generator.fromScene(new RoomEnvironment(), 0.04)
  generator.dispose()
  return texture
}

let bytes: Promise<Uint8Array> | undefined
/** Starts fetching them. Safe to call again. */
export const fetchReflections = (): Promise<Uint8Array> => (bytes ??= (async () => {
  const response = await fetch(packed)
  if (!response.ok || !response.body) throw new Error(`${response.status} for the reflections`)
  return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
})())

/**
 * Undoes what bench/reflections.mjs did. Light in this room is grey, so there is one number for each point. What was kept
 * of it is how far it is from what its neighbours suggest: the low bytes of all of them first, and then the high ones.
 */
export function unpack(bytes: Uint8Array): CompressedCubeTexture {
  const half = bytes.length / 2
  let next = 0
  const sides = Array.from({ length: 6 }, () => ({ width: SIZE, height: SIZE, mipmaps: [] as { data: Uint16Array; width: number; height: number }[] }))
  for (let width = SIZE, level = 0; level < LEVELS; level++, width >>= 1) {
    for (const { mipmaps } of sides) {
      const grey = new Uint16Array(width * width)
      const data = new Uint16Array(width * width * 4)
      for (let y = 0, i = 0; y < width; y++) {
        for (let x = 0; x < width; x++, i++, next++) {
          const left = x > 0 ? grey[i - 1]! : y > 0 ? grey[i - width]! : 0
          const above = y > 0 ? grey[i - width]! : left
          const corner = x > 0 && y > 0 ? grey[i - width - 1]! : left
          const zigzag = bytes[next]! | (bytes[half + next]! << 8)
          const value = (grey[i] = left + above - corner + ((zigzag >> 1) ^ -(zigzag & 1)))
          data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = value
          data[i * 4 + 3] = ONE
        }
      }
      mipmaps.push({ data, width, height: width })
    }
  }
  const texture = new CompressedCubeTexture(sides as never, RGBAFormat as never, HalfFloatType)
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.colorSpace = LinearSRGBColorSpace
  // This is how three.js knows what it is.
  Object.assign(texture, { name: 'Reflections', isPMREMTexture: true })
  texture.needsUpdate = true
  return texture
}
