/** Painted textures for tables, blankets and floors. All of them tile, measured in card widths. */
import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three'
import { SUIT_PATHS } from './art'

type Ctx = CanvasRenderingContext2D

/** Paints a square tile that covers `span` units of table. */
function tile(size: number, span: number, paint: (ctx: Ctx, size: number) => void): CanvasTexture {
  const el = document.createElement('canvas')
  el.width = el.height = size
  paint(el.getContext('2d')!, size)
  const t = new CanvasTexture(el)
  t.colorSpace = SRGBColorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(1 / span, 1 / span)
  t.anisotropy = 8
  return t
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

/** Boards running left to right. */
export function planks(base: [number, number, number], count: number, span: number, contrast = 1): CanvasTexture {
  const [hue, sat, light] = base
  return tile(1024, span, (ctx, size) => {
    const w = size / count
    for (let i = 0; i < count; i++) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, i * w, size, w)
      ctx.clip()
      ctx.fillStyle = `hsl(${hue + between(-3, 3)} ${sat}% ${light + between(-3, 3) * contrast}%)`
      ctx.fillRect(0, i * w, size, w)
      for (let g = 0; g < 70; g++) {
        const y = i * w + Math.random() * w
        const dark = Math.random() < 0.6
        ctx.strokeStyle = `hsl(${hue} ${sat}% ${light + (dark ? -9 : 7) * contrast}% / ${between(0.1, 0.5)})`
        ctx.lineWidth = between(0.6, 3)
        ctx.beginPath()
        // Whole sine periods, so the grain meets itself at the seam.
        const amp = between(1, 6)
        const phase = between(0, 7)
        const waves = Math.random() < 0.5 ? 1 : 2
        for (let x = 0; x <= size; x += 32) ctx.lineTo(x, y + Math.sin((x / size) * Math.PI * 2 * waves + phase) * amp)
        ctx.stroke()
      }
      ctx.restore()
      ctx.fillStyle = `hsl(${hue} ${sat}% ${light * 0.3}% / 0.8)`
      ctx.fillRect(0, i * w - 1.5, size, 3)
    }
  })
}

export function gingham(): CanvasTexture {
  return tile(256, 1.5, (ctx, size) => {
    ctx.fillStyle = '#f6f1e7'
    ctx.fillRect(0, 0, size, size)
    // Two sets of half-strength stripes: where they cross the red doubles up, as in woven cloth.
    ctx.fillStyle = 'rgba(196, 38, 46, 0.55)'
    ctx.fillRect(0, 0, size / 2, size)
    ctx.fillRect(0, 0, size, size / 2)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)'
    for (let i = 0; i < size; i += 4) {
      ctx.fillRect(i, 0, 1, size)
      ctx.fillRect(0, i, size, 1)
    }
  })
}

export function grass(): CanvasTexture {
  return tile(1024, 6, (ctx, size) => {
    ctx.fillStyle = '#2f5a1c'
    ctx.fillRect(0, 0, size, size)
    ctx.lineCap = 'round'
    for (let i = 0; i < 9000; i++) {
      const [x, y] = [Math.random() * size, Math.random() * size]
      const lean = between(-9, 9)
      const long = between(10, 26)
      ctx.strokeStyle = `hsl(${between(78, 112)} ${between(40, 62)}% ${between(18, 42)}%)`
      ctx.lineWidth = between(1, 2.6)
      const blade = () => {
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.quadraticCurveTo(x + lean * 0.3, y - long * 0.6, x + lean, y - long)
        ctx.stroke()
      }
      if (y < 30 || x < 12 || x > size - 12) wrapped(ctx, size, blade)
      else blade()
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
export function marble(): CanvasTexture {
  return tile(1024, 9, (ctx, size) => {
    ctx.fillStyle = '#0d0c10'
    ctx.fillRect(0, 0, size, size)
    softened(ctx, size, 40, (layer) => {
      for (let i = 0; i < 14; i++) {
        const [x, y, r] = [Math.random() * size, Math.random() * size, between(60, 160)]
        layer.fillStyle = `rgba(74, 70, 92, ${between(0.1, 0.35)})`
        wrapped(layer, size, () => {
          layer.beginPath()
          layer.ellipse(x, y, r, r * 0.4, 0.7, 0, 7)
          layer.fill()
        })
      }
    })
    const veins = Array.from({ length: 22 }, (_, i) => {
      const start: [number, number] = [Math.random() * size, Math.random() * size]
      const points = [start]
      let angle = 0.7 + between(-0.4, 0.4)
      for (let s = 0; s < 26; s++) {
        const [x, y] = points.at(-1)!
        angle += between(-0.35, 0.35)
        points.push([x + Math.cos(angle) * 22, y + Math.sin(angle) * 22])
      }
      return { points, width: between(0.8, 3.2), color: i % 3 === 0 ? '214, 164, 74' : '190, 186, 206' }
    })
    const drawVeins = (layer: Ctx, scale: number, alpha: number) => {
      for (const { points, width, color } of veins) {
        layer.lineWidth = width * scale
        layer.strokeStyle = `rgba(${color}, ${alpha})`
        wrapped(layer, size, () => {
          layer.beginPath()
          for (const [x, y] of points) layer.lineTo(x, y)
          layer.stroke()
        })
      }
    }
    softened(ctx, size, 5, (layer) => drawVeins(layer, 4, 0.22))
    drawVeins(ctx, 1, 0.6)
  })
}

/** A crimson carpet with the four suits as its damask. */
export function carpet(): CanvasTexture {
  return tile(1024, 9, (ctx, size) => {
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
    ctx.fillStyle = 'rgba(0, 0, 0, 0.12)'
    for (let i = 0; i < size; i += 4) ctx.fillRect(0, i, size, 2)
  })
}

/** Uneven wear, for roughness maps: bright is rough, dark is polished by years of sleeves. */
export function smudges(span: number): CanvasTexture {
  const t = tile(512, span, (ctx, size) => {
    ctx.fillStyle = '#c8c8c8'
    ctx.fillRect(0, 0, size, size)
    softened(ctx, size, 14, (layer) => {
      for (let i = 0; i < 90; i++) {
        const [x, y, r] = [Math.random() * size, Math.random() * size, between(14, 70)]
        const [flat, turn, v] = [between(0.3, 1), between(0, 3), between(110, 255)]
        layer.fillStyle = `rgba(${v}, ${v}, ${v}, 0.4)`
        wrapped(layer, size, () => {
          layer.beginPath()
          layer.ellipse(x, y, r, r * flat, turn, 0, 7)
          layer.fill()
        })
      }
    })
  })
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
