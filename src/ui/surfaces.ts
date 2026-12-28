/**
 * Painted textures for tables, blankets and floors. All of them tile, measured in card widths. The large
 * ones take a tenth of a second or more, so they are painted a few rows at a time.
 */
import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three'
import { SUIT_PATHS } from './art'
import { clouds, coarsely, noise2, smooth } from './noise'
import { complete } from './work'
import type { Work } from './work'

type Ctx = CanvasRenderingContext2D

/** Paints a square tile that covers `span` units of table. */
function* tile(size: number, span: number, paint: (ctx: Ctx, size: number) => Work<void>): Work<CanvasTexture> {
  const el = document.createElement('canvas')
  el.width = el.height = size
  yield* paint(el.getContext('2d')!, size)
  const t = new CanvasTexture(el)
  t.colorSpace = SRGBColorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(1 / span, 1 / span)
  t.anisotropy = 8
  return t
}

/** How many rows of points are painted in one go. */
const ROWS = 8

/** Paints a tile point by point. `colorAt` is given 0 to 1 across and down, and writes 0 to 255. */
function* pixels(ctx: Ctx, size: number, colorAt: (x: number, y: number, out: number[]) => void): Work<void> {
  const image = ctx.createImageData(size, size)
  const { data } = image
  const out = [0, 0, 0]
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      colorAt(x / size, y / size, out)
      data[i] = out[0]!
      data[i + 1] = out[1]!
      data[i + 2] = out[2]!
      data[i + 3] = 255
    }
    if (y % ROWS === 0) yield
  }
  ctx.putImageData(image, 0, 0)
}

/** The red, green and blue of any CSS colour. */
function rgb(color: string): [number, number, number] {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return [r!, g!, b!]
}

const between = (a: number, b: number) => a + Math.random() * (b - a)

/** Draws at every wrapped position, so nothing is cut off at a tile edge. */
function wrapped(ctx: Ctx, size: number, draw: () => void): void {
  for (const dx of [-size, 0, size]) {
    for (const dy of [-size, 0, size]) {
      ctx.save()
      ctx.translate(dx, dy)
      draw()
      ctx.restore()
    }
  }
}

/** Paints a layer and blurs it once as a whole; blurring stroke by stroke takes seconds. */
function softened(ctx: Ctx, size: number, blur: number, paint: (ctx: Ctx) => void): void {
  const margin = blur * 3
  const el = document.createElement('canvas')
  el.width = el.height = size + margin * 2
  const layer = el.getContext('2d')!
  layer.translate(margin, margin)
  paint(layer)
  ctx.filter = `blur(${blur}px)`
  ctx.drawImage(el, -margin, -margin)
  ctx.filter = 'none'
}

/**
 * Boards running left to right, sawn from logs: growth rings that bow into arches, fine fibres,
 * and open pores. `jointed` boards are cut to length and laid like a floor.
 */
export function* planks(
  base: [number, number, number], count: number, span: number, contrast = 1, size = 1024, jointed = false,
): Work<CanvasTexture> {
  const [hue, sat, light] = base
  // Darker wood is also redder.
  const ramp = Array.from({ length: 64 }, (_, i) => {
    const t = i / 63
    return rgb(`hsl(${hue - 5 + t * 9} ${sat + 8 - t * 12}% ${Math.max(2, light + (t - 0.62) * 30 * contrast)}%)`)
  })
  const boards = Array.from({ length: count }, () => ({
    seed: Math.floor(between(0, 250)), tone: between(-0.12, 0.12), heart: between(-0.3, 1.3), joint: Math.random(),
  }))
  return yield* tile(size, span, function* (ctx) {
    yield* pixels(ctx, size, (x, y, out) => {
      const row = Math.min(count - 1, Math.floor(y * count))
      const across = y * count - row
      const board = boards[row]!
      const { seed, heart } = board
      // Everything along the board repeats, so the tile meets itself.
      const drift = noise2(x * 3 + seed, across * 1.3 + seed, 3) * 1.7 + noise2(x * 9 + seed, across * 3 + seed * 2, 9) * 0.35
      const rings = ((across - heart) ** 2 * 5 + drift) * 5
      const ring = rings - Math.floor(rings)
      // Each year fades slowly into dark late wood, then stops short.
      const late = ring < 0.86 ? (ring / 0.86) ** 3 : (1 - ring) / 0.14
      const fibre = noise2(x * 14 + seed, across * 110, 14)
      const fine = noise2(x * 60, across * 260 + seed, 60)
      const pore = smooth(0.8, 0.95, noise2(x * 44 + 5, across * 170 + seed, 44))
      let tone = 0.68 + board.tone - late * 0.36 + (fibre - 0.5) * 0.34 + (fine - 0.5) * 0.16 - pore * 0.3
      tone += (noise2(x * 2 + seed, across + seed, 2) - 0.5) * 0.22
      let gap = Math.min(across, 1 - across) * (size / count)
      if (jointed) gap = Math.min(gap, Math.abs(x - board.joint) * size)
      if (count > 1) tone *= smooth(-0.6, 3.2, gap) * 0.9 + 0.1
      const color = ramp[Math.max(0, Math.min(63, Math.round(tone * 63)))]!
      out[0] = color[0]
      out[1] = color[1]
      out[2] = color[2]
    })
  })
}

/** Short fibres pressed flat: brushed lighter and darker in patches, with the odd stray thread. */
export function* felt(base: [number, number, number]): Work<CanvasTexture> {
  const [hue, sat, light] = base
  const [dark, pale] = [rgb(`hsl(${hue} ${sat}% ${light * 0.72}%)`), rgb(`hsl(${hue} ${sat * 0.9}% ${light * 1.3}%)`)]
  const brushed = coarsely(64, (x, y) => clouds(x, y, 4, 3))
  return yield* tile(1024, 5, function* (ctx, size) {
    yield* pixels(ctx, size, (x, y, out) => {
      const t = brushed(x, y) * 0.55 + noise2(x * 256, y * 256, 256, 256) * 0.25 + Math.random() * 0.2
      for (let c = 0; c < 3; c++) out[c] = dark[c]! + (pale[c]! - dark[c]!) * t
    })
    ctx.lineWidth = 1
    for (let i = 0; i < 700; i++) {
      const [x, y, a] = [between(8, size - 8), between(8, size - 8), between(0, 7)]
      ctx.strokeStyle = Math.random() < 0.5 ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.1)'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4, x + Math.cos(a + 0.9) * 7, y + Math.sin(a + 0.9) * 7)
      ctx.stroke()
    }
  })
}

/** A checked cotton blanket that has been folded away in a drawer. */
export function* gingham(): Work<CanvasTexture> {
  const [white, red] = [[246, 241, 231], [200, 48, 54]]
  const CHECKS = 8
  const THREADS = 512
  const rumples = coarsely(64, (x, y) => (clouds(x, y, 8, 2) - 0.5) * 0.12)
  return yield* tile(2048, 12, function* (ctx, size) {
    // Creases where it was folded: a bright ridge beside a dark one.
    const crease = (t: number) => {
      const d = (t * 3 - Math.round(t * 3)) * 130
      return Math.exp(-((d - 0.8) ** 2)) * 0.07 - Math.exp(-((d + 0.8) ** 2) / 2) * 0.09
    }
    const across = Float32Array.from({ length: size }, (_, i) => crease(i / size))
    const down = Float32Array.from({ length: size }, (_, i) => crease(i / size + 0.12))
    yield* pixels(ctx, size, (x, y, out) => {
      const warp = (x * CHECKS) % 1 < 0.5 ? 1 : 0
      const weft = (y * CHECKS) % 1 < 0.5 ? 1 : 0
      // Half the threads run each way. Only one of the two is on top at any crossing.
      const tx = Math.floor(x * THREADS)
      const ty = Math.floor(y * THREADS)
      const upright = (tx + ty) % 2 === 0
      const dyed = 0.5 * (warp + weft) + 0.07 * (upright ? warp - weft : weft - warp)
      const thread = 0.96 + (upright ? noise2(tx, y * 40) : noise2(ty, x * 40)) * 0.07
      const shade = thread + across[x * size]! + down[y * size]! + rumples(x, y)
      for (let c = 0; c < 3; c++) out[c] = (white[c]! + (red[c]! - white[c]!) * Math.min(1, Math.max(0, dyed * 0.84))) * shade
    })
  })
}

export function* grass(): Work<CanvasTexture> {
  return yield* tile(1024, 6, function* (ctx, size) {
    ctx.fillStyle = '#23460f'
    ctx.fillRect(0, 0, size, size)
    ctx.lineCap = 'round'
    for (let i = 0; i < 9000; i++) {
      const [x, y] = [Math.random() * size, Math.random() * size]
      const lean = between(-9, 9)
      const long = between(10, 26)
      // It grows in patches, some lusher and some drier.
      const lush = clouds(x / size, y / size, 4, 2)
      ctx.strokeStyle = `hsl(${between(74, 96) + lush * 22} ${between(38, 58)}% ${between(15, 30) + (1 - lush) * between(4, 24)}%)`
      ctx.lineWidth = between(1, 2.6)
      const blade = () => {
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(x + lean * 0.3, y - long * 0.6, x + lean, y - long)
        ctx.stroke()
      }
      if (y < 30 || x < 12 || x > size - 12) wrapped(ctx, size, blade)
      else blade()
      if (i % 200 === 0) yield
    }
    for (let i = 0; i < 26; i++) {
      const [x, y] = [between(12, size - 12), between(12, size - 12)]
      ctx.fillStyle = '#f7f5ec'
      for (let p = 0; p < 7; p++) {
        ctx.beginPath()
        ctx.ellipse(x + Math.cos((p / 7) * 6.283) * 5, y + Math.sin((p / 7) * 6.283) * 5, 3.4, 3.4, 0, 0, 7)
        ctx.fill()
      }
      ctx.fillStyle = '#eebf3a'
      ctx.beginPath()
      ctx.arc(x, y, 3.4, 0, 7)
      ctx.fill()
    }
  })
}

/** Black marble shot through with white and gold. */
export function* marble(): Work<CanvasTexture> {
  // Veins follow the contours of warped noise, so they swell, thin out, and branch.
  const vein = (v: number, width: number) => Math.max(0, 1 - Math.abs(v - 0.5) / width)
  const shift = coarsely(256, (x, y) => (clouds(x, y, 4, 4) - 0.5) * 0.34)
  yield
  const mists = coarsely(256, (x, y) => clouds(x + shift(x, y), y + shift(x + 0.37, y + 0.61), 3, 4) ** 2.4 * 62)
  yield
  const gates = coarsely(64, (x, y) => smooth(0.42, 0.66, noise2(x * 5 + 2, y * 5, 5, 5)))
  const goldGates = coarsely(64, (x, y) => smooth(0.48, 0.7, noise2(x * 4, y * 4 + 2, 4, 4)))
  return yield* tile(1024, 9, function* (ctx, size) {
    yield* pixels(ctx, size, (x, y, out) => {
      const u = x + shift(x, y)
      const v = y + shift(x + 0.37, y + 0.61)
      const gate = gates(x, y)
      const goldGate = goldGates(x, y)
      const main = noise2((u + v) * 3, (v - u) * 2 + 1, 3, 2)
      const second = noise2((u + v) * 4 + 2, (v - u) * 3, 4, 3)
      const web = noise2(u * 14, v * 14, 14, 14)
      const white = vein(main, 0.004 + gate * 0.008) * (0.12 + gate * 0.62) + (vein(main, 0.05) ** 3 * 0.1 + vein(web, 0.022) * 0.13) * gate
      const gold = vein(second, 0.004 + goldGate * 0.01) * (0.1 + goldGate * 0.8) + vein(second, 0.05) ** 3 * 0.12 * goldGate
      const mist = mists(x, y)
      out[0] = 9 + mist * 0.95 + white * 178 + gold * 196
      out[1] = 8 + mist * 0.92 + white * 174 + gold * 140
      out[2] = 12 + mist * 1.2 + white * 190 + gold * 56
    })
  })
}

/** A crimson carpet with the four suits as its damask. */
export function* carpet(): Work<CanvasTexture> {
  return yield* tile(1024, 9, function* (ctx, size) {
    ctx.fillStyle = '#5c0f1b'
    ctx.fillRect(0, 0, size, size)
    const cell = size / 4
    const suits = Object.values(SUIT_PATHS)
    for (let row = 0; row <= 4; row++) {
      for (let col = 0; col <= 4; col++) {
        const x = col * cell
        const y = row * cell
        ctx.strokeStyle = '#a8782f'
        ctx.lineWidth = 5
        ctx.beginPath()
        ctx.moveTo(x, y - cell / 2)
        ctx.quadraticCurveTo(x + cell * 0.1, y - cell * 0.1, x + cell / 2, y)
        ctx.quadraticCurveTo(x + cell * 0.1, y + cell * 0.1, x, y + cell / 2)
        ctx.quadraticCurveTo(x - cell * 0.1, y + cell * 0.1, x - cell / 2, y)
        ctx.quadraticCurveTo(x - cell * 0.1, y - cell * 0.1, x, y - cell / 2)
        ctx.stroke()
        for (const [ox, oy, s, color] of [[0, 0, 0.62, '#c08f3e'], [cell / 2, cell / 2, 1, '#7d1a29']] as const) {
          ctx.save()
          ctx.translate(x + ox, y + oy)
          ctx.scale(s, s)
          ctx.translate(-50, -50)
          ctx.fillStyle = color
          ctx.fill(new Path2D(suits[((row % 4) + (col % 4)) % 4]!))
          ctx.restore()
        }
      }
    }
    const wear = coarsely(64, (x, y) => (clouds(x, y, 4, 3) - 0.5) * 0.5)
    // Tufts of wool, some catching the light, worn unevenly underfoot.
    const image = ctx.getImageData(0, 0, size, size)
    for (let y = 0, i = 0; y < size; y++) {
      for (let x = 0; x < size; x++, i += 4) {
        const tuft = noise2(x / 2, y / 2, size / 2, size / 2)
        const shade = 0.62 + tuft * 0.5 + wear(x / size, y / size)
        for (let c = 0; c < 3; c++) image.data[i + c]! *= shade
      }
      if (y % ROWS === 0) yield
    }
    ctx.putImageData(image, 0, 0)
  })
}

/** Uneven wear, for roughness maps: bright is rough, dark is polished. */
export function smudges(span: number, strength = 0.4): CanvasTexture {
  const t = complete(tile(512, span, function* (ctx, size) {
    ctx.fillStyle = '#c8c8c8'
    ctx.fillRect(0, 0, size, size)
    softened(ctx, size, 14, (layer) => {
      for (let i = 0; i < 90; i++) {
        const [x, y, r] = [Math.random() * size, Math.random() * size, between(14, 70)]
        const [flat, turn, v] = [between(0.3, 1), between(0, 3), between(110, 255)]
        layer.fillStyle = `rgba(${v}, ${v}, ${v}, ${strength})`
        wrapped(layer, size, () => {
          layer.beginPath()
          layer.ellipse(x, y, r, r * flat, turn, 0, 7)
          layer.fill()
        })
      }
    })
  }))
  t.colorSpace = NoColorSpace
  return t
}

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
