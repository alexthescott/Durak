/**
 * Paints tables, blankets and floors, as squares that tile. Usually in a worker (see easel.ts), so nothing here can
 * need the page. If a picture is wanted before the worker is done, the page paints it by itself, a few rows at a time.
 */
import { SUIT_PATHS } from './art'
import { Coarse, NoiseRows, clouds, noise2, noiseDown, smooth } from './noise'
import type { Work } from './work'

type Canvas = HTMLCanvasElement | OffscreenCanvas
type Ctx = CanvasRenderingContext2D
type Color = readonly [number, number, number]

/** An empty picture. Workers have no document to make one with. */
function blank(size: number): Canvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(size, size)
  const el = document.createElement('canvas')
  el.width = el.height = size
  return el
}
/** Both kinds of canvas are drawn on in the same way. */
const brush = (canvas: Canvas, options?: CanvasRenderingContext2DSettings): Ctx => canvas.getContext('2d', options) as Ctx

/** Paints a square of `size` pixels. */
function* tile(size: number, paint: (ctx: Ctx, size: number) => Work<void>): Work<Canvas> {
  const canvas = blank(size)
  yield* paint(brush(canvas), size)
  return canvas
}

/** How many rows of points are painted in one go. */
const ROWS = 32

/** Paints a tile a row at a time. `paintRow` is given how far down it is, from 0 to 1, and writes 0 to 255, four numbers for each point. */
function* rows(ctx: Ctx, size: number, paintRow: (y: number, out: Uint8ClampedArray, row: number) => void): Work<void> {
  const image = ctx.createImageData(size, size)
  image.data.fill(255)
  for (let row = 0; row < size; row++) {
    paintRow(row / size, image.data.subarray(row * size * 4, (row + 1) * size * 4), row)
    if (row % ROWS === 0) yield
  }
  ctx.putImageData(image, 0, 0)
}

let swatch: Ctx | undefined
/** The red, green and blue of any CSS colour. */
function rgb(color: string): [number, number, number] {
  const ctx = (swatch ??= brush(blank(1), { willReadFrequently: true }))
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return [r!, g!, b!]
}

/** Every picture gets its own luck, so that it comes out the same wherever it is painted. */
let random = Math.random
const between = (a: number, b: number) => a + random() * (b - a)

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
  const el = blank(size + margin * 2)
  const layer = brush(el)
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
function* planks(
  base: Color, count: number, contrast = 1, size = 1024, jointed = false,
): Work<Canvas> {
  const [hue, sat, light] = base
  // Darker wood is also redder.
  const ramp = Array.from({ length: 64 }, (_, i) => {
    const t = i / 63
    return rgb(`hsl(${hue - 5 + t * 9} ${sat + 8 - t * 12}% ${Math.max(2, light + (t - 0.62) * 30 * contrast)}%)`)
  })
  const boards = Array.from({ length: count }, () => ({
    seed: Math.floor(between(0, 250)), tone: between(-0.12, 0.12), heart: between(-0.3, 1.3), joint: random(),
  }))
  return yield* tile(size, function* (ctx) {
    // Everything along the board repeats, so the tile meets itself.
    const fines = new NoiseRows(size, 60, 0, 60)
    const pores = new NoiseRows(size, 44, 5, 44)
    let current = -1
    let [bow, wobble, fibres, patches] = [fines, fines, fines, fines]
    yield* rows(ctx, size, (y, out) => {
      const row = Math.min(count - 1, Math.floor(y * count))
      const across = y * count - row
      const board = boards[row]!
      const { seed, heart } = board
      if (row !== current) {
        current = row
        bow = new NoiseRows(size, 3, seed, 3)
        wobble = new NoiseRows(size, 9, seed, 9)
        fibres = new NoiseRows(size, 14, seed, 14)
        patches = new NoiseRows(size, 2, seed, 2)
      }
      const bows = bow.at(across * 1.3 + seed)
      const wobbles = wobble.at(across * 3 + seed * 2)
      const fibre = fibres.at(across * 110)
      const fine = fines.at(across * 260 + seed)
      const pore = pores.at(across * 170 + seed)
      const patch = patches.at(across + seed)
      const bowed = (across - heart) ** 2 * 5
      const edge = Math.min(across, 1 - across) * (size / count)
      const seam = smooth(-0.6, 3.2, edge) * 0.9 + 0.1
      for (let i = 0, o = 0; i < size; i++, o += 4) {
        const rings = (bowed + bows[i]! * 1.7 + wobbles[i]! * 0.35) * 5
        const ring = rings - Math.floor(rings)
        // Each year fades slowly into dark late wood, then stops short.
        const year = ring / 0.86
        const late = ring < 0.86 ? year * year * year : (1 - ring) / 0.14
        let tone = 0.68 + board.tone - late * 0.36 + (fibre[i]! - 0.5) * 0.34 + (fine[i]! - 0.5) * 0.16
        if (pore[i]! > 0.8) tone -= smooth(0.8, 0.95, pore[i]!) * 0.3
        tone += (patch[i]! - 0.5) * 0.22
        if (count > 1) {
          const gap = jointed ? Math.abs(i / size - board.joint) * size : edge
          tone *= gap < edge ? smooth(-0.6, 3.2, gap) * 0.9 + 0.1 : seam
        }
        const color = ramp[Math.max(0, Math.min(63, Math.round(tone * 63)))]!
        out[o] = color[0]
        out[o + 1] = color[1]
        out[o + 2] = color[2]
      }
    })
  })
}

/** Short fibres pressed flat: brushed lighter and darker in patches, with the odd stray thread. */
function* felt(base: Color): Work<Canvas> {
  const [hue, sat, light] = base
  const [dark, pale] = [rgb(`hsl(${hue} ${sat}% ${light * 0.72}%)`), rgb(`hsl(${hue} ${sat * 0.9}% ${light * 1.3}%)`)]
  const brushed = new Coarse(64, (x, y) => clouds(x, y, 4, 3))
  return yield* tile(1024, function* (ctx, size) {
    const brush = new Float64Array(size)
    const fibres = new NoiseRows(size, 256, 0, 256, 256)
    const [r, g, b] = [0, 1, 2].map((c) => pale[c]! - dark[c]!) as [number, number, number]
    yield* rows(ctx, size, (y, out) => {
      brushed.row(y, brush)
      const fibre = fibres.at(y * 256)
      for (let i = 0, o = 0; i < size; i++, o += 4) {
        const t = brush[i]! * 0.55 + fibre[i]! * 0.25 + random() * 0.2
        out[o] = dark[0] + r * t
        out[o + 1] = dark[1] + g * t
        out[o + 2] = dark[2] + b * t
      }
    })
    ctx.lineWidth = 1
    for (let i = 0; i < 700; i++) {
      const [x, y, a] = [between(8, size - 8), between(8, size - 8), between(0, 7)]
      ctx.strokeStyle = random() < 0.5 ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.1)'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4, x + Math.cos(a + 0.9) * 7, y + Math.sin(a + 0.9) * 7)
      ctx.stroke()
    }
  })
}

/** A checked cotton blanket that has been folded away in a drawer. */
function* gingham(): Work<Canvas> {
  const [white, red] = [[246, 241, 231], [200, 48, 54]] as const
  const CHECKS = 8
  const THREADS = 512
  const rumples = new Coarse(64, (x, y) => (clouds(x, y, 8, 2) - 0.5) * 0.12)
  return yield* tile(2048, function* (ctx, size) {
    // Creases where it was folded: a bright ridge beside a dark one.
    const crease = (t: number) => {
      const d = (t * 3 - Math.round(t * 3)) * 130
      return Math.exp(-((d - 0.8) ** 2)) * 0.07 - Math.exp(-((d + 0.8) ** 2) / 2) * 0.09
    }
    const across = Float32Array.from({ length: size }, (_, i) => crease(i / size))
    const down = Float32Array.from({ length: size }, (_, i) => crease(i / size + 0.12))
    const [rumple, thickness, wefts] = [new Float64Array(size), new Float64Array(THREADS), new Float64Array(size)]
    const wide = size / THREADS
    /** Whether the check that runs down is red here, and which way the thread runs. */
    const [warps, turns] = [new Uint8Array(size), new Uint8Array(size)]
    for (let i = 0; i < size; i++) [warps[i], turns[i]] = [((i / size) * CHECKS) % 1 < 0.5 ? 1 : 0, Math.floor(i / wide) & 1]
    // Half the threads run each way. Only one of the two is on top at any crossing.
    const colors = [0, 1].map((weft) => [0, 1].flatMap((warp) => [0, 1].map((upright) => {
      const dyed = 0.5 * (warp + weft) + 0.07 * (upright ? warp - weft : weft - warp)
      return white.map((w, c) => w + (red[c]! - w) * Math.min(1, Math.max(0, dyed * 0.84)))
    })))
    yield* rows(ctx, size, (y, out, row) => {
      rumples.row(y, rumple)
      const row4 = colors[(y * CHECKS) % 1 < 0.5 ? 1 : 0]!
      const ty = Math.floor(y * THREADS)
      // How thick each thread is here: all of those that run down, and the one that runs along this row.
      for (let tx = ty & 1; tx < THREADS; tx += 2) thickness[tx] = noise2(tx, y * 40)
      if (row % wide === 0) noiseDown(ty, 40, wefts)
      for (let i = 0, o = 0; i < size; i++, o += 4) {
        const upright = turns[i]! ^ (ty & 1) ^ 1
        const thread = 0.96 + (upright ? thickness[(i / wide) | 0]! : wefts[i]!) * 0.07
        const shade = thread + across[i]! + down[row]! + rumple[i]!
        const color = row4[warps[i]! * 2 + upright]!
        out[o] = color[0]! * shade
        out[o + 1] = color[1]! * shade
        out[o + 2] = color[2]! * shade
      }
    })
  })
}

function* grass(): Work<Canvas> {
  return yield* tile(1024, function* (ctx, size) {
    ctx.fillStyle = '#23460f'
    ctx.fillRect(0, 0, size, size)
    ctx.lineCap = 'round'
    for (let i = 0; i < 9000; i++) {
      const [x, y] = [random() * size, random() * size]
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
function* marble(): Work<Canvas> {
  // Veins follow the contours of warped noise, so they swell, thin out, and branch.
  const vein = (v: number, width: number) => Math.max(0, 1 - Math.abs(v - 0.5) / width)
  const shift = new Coarse(256, (x, y) => (clouds(x, y, 4, 4) - 0.5) * 0.34)
  yield
  const mists = new Coarse(256, (x, y) => clouds(x + shift.at(x, y), y + shift.at(x + 0.37, y + 0.61), 3, 4) ** 2.4 * 62)
  yield
  const gates = new Coarse(64, (x, y) => smooth(0.42, 0.66, noise2(x * 5 + 2, y * 5, 5, 5)))
  const goldGates = new Coarse(64, (x, y) => smooth(0.48, 0.7, noise2(x * 4, y * 4 + 2, 4, 4)))
  return yield* tile(1024, function* (ctx, size) {
    const [us, vs, mistRow, gateRow, goldRow] = Array.from({ length: 5 }, () => new Float64Array(size)) as
      [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array]
    yield* rows(ctx, size, (y, out) => {
      shift.row(y, us)
      shift.row(y + 0.61, vs, 0.37)
      mists.row(y, mistRow)
      gates.row(y, gateRow)
      goldGates.row(y, goldRow)
      for (let i = 0, o = 0; i < size; i++, o += 4) {
        const u = i / size + us[i]!
        const v = y + vs[i]!
        const gate = gateRow[i]!
        const goldGate = goldRow[i]!
        const main = noise2((u + v) * 3, (v - u) * 2 + 1, 3, 2)
        const second = noise2((u + v) * 4 + 2, (v - u) * 3, 4, 3)
        // Most points are on no vein at all.
        let [white, gold] = [0, 0]
        if (main > 0.45 && main < 0.55) white = vein(main, 0.004 + gate * 0.008) * (0.12 + gate * 0.62)
        if (gate > 0) white += (vein(main, 0.05) ** 3 * 0.1 + vein(noise2(u * 14, v * 14, 14, 14), 0.022) * 0.13) * gate
        if (second > 0.45 && second < 0.55) {
          gold = vein(second, 0.004 + goldGate * 0.01) * (0.1 + goldGate * 0.8) + vein(second, 0.05) ** 3 * 0.12 * goldGate
        }
        const mist = mistRow[i]!
        out[o] = 9 + mist * 0.95 + white * 178 + gold * 196
        out[o + 1] = 8 + mist * 0.92 + white * 174 + gold * 140
        out[o + 2] = 12 + mist * 1.2 + white * 190 + gold * 56
      }
    })
  })
}

/** A crimson carpet with the four suits as its damask. */
function* carpet(): Work<Canvas> {
  return yield* tile(1024, function* (ctx, size) {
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
    const wear = new Coarse(64, (x, y) => (clouds(x, y, 4, 3) - 0.5) * 0.5)
    const worn = new Float64Array(size)
    const tufts = new NoiseRows(size, size / 2, 0, size / 2, size / 2)
    // Tufts of wool, some catching the light, worn unevenly underfoot.
    const image = ctx.getImageData(0, 0, size, size)
    const { data } = image
    for (let y = 0, i = 0; y < size; y++) {
      const tuft = tufts.at(y / 2)
      wear.row(y / size, worn)
      for (let x = 0; x < size; x++, i += 4) {
        const shade = 0.62 + tuft[x]! * 0.5 + worn[x]!
        data[i]! *= shade
        data[i + 1]! *= shade
        data[i + 2]! *= shade
      }
      if (y % ROWS === 0) yield
    }
    ctx.putImageData(image, 0, 0)
  })
}

/** Uneven wear, for roughness maps: bright is rough, dark is polished. */
function* smudges(strength = 0.4): Work<Canvas> {
  return yield* tile(512, function* (ctx, size) {
    ctx.fillStyle = '#c8c8c8'
    ctx.fillRect(0, 0, size, size)
    softened(ctx, size, 14, (layer) => {
      for (let i = 0; i < 90; i++) {
        const [x, y, r] = [random() * size, random() * size, between(14, 70)]
        const [flat, turn, v] = [between(0.3, 1), between(0, 3), between(110, 255)]
        layer.fillStyle = `rgba(${v}, ${v}, ${v}, ${strength})`
        wrapped(layer, size, () => {
          layer.beginPath()
          layer.ellipse(x, y, r, r * flat, turn, 0, 7)
          layer.fill()
        })
      }
    })
    yield
  })
}

const PAINTERS = { planks, felt, gingham, grass, marble, carpet, smudges }
/** What to paint, and the number that decides everything about it that is left to chance. */
export type Recipe = { [K in keyof typeof PAINTERS]: [kind: K, seed: number, ...Parameters<(typeof PAINTERS)[K]>] }[keyof typeof PAINTERS]

export function* paint([kind, seed, ...how]: Recipe): Work<Canvas> {
  const work = (PAINTERS[kind] as (...how: unknown[]) => Work<Canvas>)(...how)
  let state = seed
  const luck = () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
  for (;;) {
    // Several can be worked on in turns.
    const before = random
    random = luck
    try {
      const { done, value } = work.next()
      if (done) return value
    } finally {
      random = before
    }
    yield
  }
}
