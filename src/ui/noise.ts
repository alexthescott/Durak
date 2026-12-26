/** Smooth randomness that comes out the same every time. All of it runs from 0 to 1. */

const SIZE = 256
const ORDER = new Uint8Array(SIZE)
const VALUE = new Float32Array(SIZE)
{
  let state = 20191216
  const next = () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
  for (let i = 0; i < SIZE; i++) [ORDER[i], VALUE[i]] = [i, next()]
  for (let i = SIZE - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[ORDER[i], ORDER[j]] = [ORDER[j]!, ORDER[i]!]
  }
}
const ease = (t: number) => t * t * (3 - 2 * t)

/**
 * `wrap` is how many units along x it takes to repeat, and `wrapY` the same along y. Textures call
 * this millions of times, hence the plain style.
 */
export function noise2(x: number, y: number, wrap = SIZE, wrapY = SIZE): number {
  const fx = Math.floor(x)
  const fy = Math.floor(y)
  const u = ease(x - fx)
  const v = ease(y - fy)
  let x0 = fx % wrap
  let y0 = fy % wrapY
  if (x0 < 0) x0 += wrap
  if (y0 < 0) y0 += wrapY
  const x1 = x0 + 1 === wrap ? 0 : x0 + 1
  const row0 = ORDER[y0 & 255]!
  const row1 = ORDER[(y0 + 1 === wrapY ? 0 : y0 + 1) & 255]!
  const a = VALUE[ORDER[(x0 + row0) & 255]!]!
  const b = VALUE[ORDER[(x0 + row1) & 255]!]!
  const near = a + (VALUE[ORDER[(x1 + row0) & 255]!]! - a) * u
  const far = b + (VALUE[ORDER[(x1 + row1) & 255]!]! - b) * u
  return near + (far - near) * v
}

/**
 * Works out something slow and smooth on a coarse grid once, then blends between its points. It
 * must repeat over 0 to 1, and so does the result.
 */
export function coarsely(size: number, valueAt: (x: number, y: number) => number): (x: number, y: number) => number {
  const grid = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) grid[y * size + x] = valueAt(x / size, y / size)
  const last = size - 1
  if (size & last) throw new Error('The grid must be a power of two wide')
  return (x, y) => {
    const gx = x * size
    const gy = y * size
    const fx = Math.floor(gx)
    const fy = Math.floor(gy)
    const row0 = (fy & last) * size
    const row1 = ((fy + 1) & last) * size
    const x0 = fx & last
    const x1 = (fx + 1) & last
    const near = grid[row0 + x0]! + (grid[row0 + x1]! - grid[row0 + x0]!) * (gx - fx)
    const far = grid[row1 + x0]! + (grid[row1 + x1]! - grid[row1 + x0]!) * (gx - fx)
    return near + (far - near) * (gy - fy)
  }
}

export function noise3(x: number, y: number, z: number): number {
  const fz = Math.floor(z)
  const near = noise2(x + fz * 37, y + fz * 17)
  return near + (noise2(x + (fz + 1) * 37, y + (fz + 1) * 17) - near) * ease(z - fz)
}

/** Large soft shapes with finer ones on top. Tiles over 0 to 1 when `cells` is whole. */
export function clouds(x: number, y: number, cells: number, layers = 4): number {
  let [sum, weight, total] = [0, 1, 0]
  for (let i = 0; i < layers; i++) {
    sum += noise2(x * cells + i * 31, y * cells, cells, cells) * weight
    total += weight
    weight *= 0.5
    cells *= 2
  }
  return sum / total
}

/** Unrelated numbers for things in a row: the same scatter every time, so props stay put. */
export const scatter = (i: number, seed: number): number => {
  const v = Math.sin(i * 91.7 + seed * 17.3) * 9431.17
  return v - Math.floor(v)
}

export const smooth = (from: number, to: number, v: number): number =>
  ease(Math.min(1, Math.max(0, (v - from) / (to - from))))
