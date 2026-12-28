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
  // As whole numbers, because the remainder of a fraction takes several times as long.
  let x0 = (fx | 0) % wrap
  let y0 = (fy | 0) % wrapY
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
export class Coarse {
  private grid: Float32Array

  constructor(private size: number, valueAt: (x: number, y: number) => number) {
    if (size & (size - 1)) throw new Error('The grid must be a power of two wide')
    this.grid = new Float32Array(size * size)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) this.grid[y * size + x] = valueAt(x / size, y / size)
  }

  at(x: number, y: number): number {
    const { size, grid } = this
    const last = size - 1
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

  /** Fills `out` with the points at `y`, evenly spaced from 0 to 1 and moved by `shift`. */
  row(y: number, out: Float64Array, shift = 0): Float64Array {
    const { size, grid } = this
    const last = size - 1
    const gy = y * size
    const fy = Math.floor(gy)
    const down = gy - fy
    const row0 = (fy & last) * size
    const row1 = ((fy + 1) & last) * size
    const count = out.length
    let [cell, from, to] = [-1, 0, 0]
    for (let i = 0; i < count; i++) {
      const gx = (i / count + shift) * size
      const fx = Math.floor(gx)
      if (fx !== cell) {
        cell = fx
        const [x0, x1] = [fx & last, (fx + 1) & last]
        from = grid[row0 + x0]! + (grid[row1 + x0]! - grid[row0 + x0]!) * down
        to = grid[row0 + x1]! + (grid[row1 + x1]! - grid[row0 + x1]!) * down
      }
      out[i] = from + (to - from) * (gx - fx)
    }
    return out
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

/**
 * `noise2` for a whole row of points at a time, which takes a fraction of the time: what depends only on how far
 * along the row a point is, is worked out once, and between two rows only the lattice has to be blended again.
 */
export class NoiseRows {
  private cell: Uint16Array
  private along: Float64Array
  private lattice: Float64Array
  readonly row: Float64Array

  /** Points at `scale` times 0 to 1 along x, moved by `shift`. */
  constructor(private size: number, scale: number, shift: number, private wrap = SIZE, private wrapY = SIZE) {
    this.cell = new Uint16Array(size)
    this.along = new Float64Array(size)
    this.row = new Float64Array(size)
    // One more, where the first comes round again.
    this.lattice = new Float64Array(wrap + 1)
    for (let i = 0; i < size; i++) {
      const x = (i / size) * scale + shift
      const fx = Math.floor(x)
      this.cell[i] = ((fx % wrap) + wrap) % wrap
      this.along[i] = ease(x - fx)
    }
  }

  /** Works out the row at `y`. The next one goes into the same list. */
  at(y: number): Float64Array {
    const { size, wrap, wrapY, cell, along, lattice, row } = this
    const fy = Math.floor(y)
    const v = ease(y - fy)
    const y0 = ((fy % wrapY) + wrapY) % wrapY
    const row0 = ORDER[y0 & 255]!
    const row1 = ORDER[(y0 + 1 === wrapY ? 0 : y0 + 1) & 255]!
    for (let c = 0; c < wrap; c++) {
      const near = VALUE[ORDER[(c + row0) & 255]!]!
      lattice[c] = near + (VALUE[ORDER[(c + row1) & 255]!]! - near) * v
    }
    lattice[wrap] = lattice[0]!
    for (let i = 0; i < size; i++) {
      const c = cell[i]!
      const near = lattice[c]!
      row[i] = near + (lattice[c + 1]! - near) * along[i]!
    }
    return row
  }
}

/** `noise2` straight down through one column of the lattice, at `scale` times 0 to 1. */
export function noiseDown(column: number, scale: number, out: Float64Array): void {
  const { length } = out
  let [cell, from, to] = [-1, 0, 0]
  for (let i = 0; i < length; i++) {
    const y = (i / length) * scale
    const fy = Math.floor(y)
    if (fy !== cell) {
      cell = fy
      from = VALUE[ORDER[(column + ORDER[fy & 255]!) & 255]!]!
      to = VALUE[ORDER[(column + ORDER[(fy + 1) & 255]!) & 255]!]!
    }
    out[i] = from + (to - from) * ease(y - fy)
  }
}
