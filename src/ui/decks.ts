/**
 * The decks. Each has its own back, paper, inks, number cards and court cards, drawn at print
 * resolution instead of shipped as images. What they share is the corner: rank over suit, always in
 * the same place, typeface and size, because that is all you see of most cards in a hand.
 */
import { CanvasTexture, SRGBColorSpace } from 'three'
import { rankOf, rankShort, suitOf } from '../engine/cards'
import type { Card, Suit } from '../engine/cards'
import type { DeckId } from '../themes'
import { CARD_FONT, COLORS, at, foolsCap, kingsCrown, queensCrown, suit } from './art'
import type { Ctx } from './art'

const W = 360
const H = 504
const TURN = Math.PI * 2

export type BackId = Exclude<DeckId, 'match'>

interface Design {
  stock: string
  /** The strongest tone printed behind the corners. Inks have to stand out from this as well. */
  tone: string
  /** A faint printed edge that keeps overlapping cards apart in the hand. */
  outline: string
  /** The colour of the card's sides. */
  side: string
  inks: Record<Suit, string>
  /** Dark paper hardly shows whether a card is lit, so the inks have to. */
  dark?: boolean
  /** Printed under everything else on the front. */
  ground?: (ctx: Ctx) => void
  number: (ctx: Ctx, rank: number, which: Suit, ink: string) => void
  ace: (ctx: Ctx, which: Suit, ink: string) => void
  court: (ctx: Ctx, rank: number, which: Suit, ink: string) => void
  back: (ctx: Ctx) => void
}

const isRed = (which: Suit) => which === 'Hearts' || which === 'Diamonds'
const twoInks = (red: string, black: string): Record<Suit, string> => ({ Hearts: red, Diamonds: red, Spades: black, Clubs: black })

// --- Shared by several decks --------------------------------------------------------------------

function disc(ctx: Ctx, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
}

function ring(ctx: Ctx, x: number, y: number, r: number, width: number, color: string): void {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.stroke()
}

function frame(ctx: Ctx, inset: number, radius: number, width: number, color: string): void {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.roundRect(inset, inset, W - 2 * inset, H - 2 * inset, radius)
  ctx.stroke()
}

/** Draws only inside a rounded rectangle. */
function within(ctx: Ctx, x: number, y: number, w: number, h: number, radius: number, draw: () => void): void {
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.clip()
  draw()
  ctx.restore()
}

/** Wedges of light from (x, y) out past the edges. */
function rays(ctx: Ctx, x: number, y: number, count: number, color: string): void {
  ctx.fillStyle = color
  for (let i = 0; i < count; i++) {
    const [a, b] = [((i + 0.25) / count) * TURN, ((i + 0.75) / count) * TURN]
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * 700, y + Math.sin(a) * 700)
    ctx.lineTo(x + Math.cos(b) * 700, y + Math.sin(b) * 700)
    ctx.fill()
  }
}

/** A petal or leaf growing up from (0, 0). */
function petal(ctx: Ctx, long: number, wide: number): void {
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(-wide * 1.4, -long * 0.4, -wide, -long, 0, -long)
  ctx.bezierCurveTo(wide, -long, wide * 1.4, -long * 0.4, 0, 0)
  ctx.fill()
}

function petals(ctx: Ctx, x: number, y: number, count: number, from: number, long: number, wide: number, turn = 0): void {
  for (let i = 0; i < count; i++) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(turn + (i / count) * TURN)
    ctx.translate(0, -from)
    petal(ctx, long, wide)
    ctx.restore()
  }
}

/** The jack is the fool, then the queen and the king. */
function headgear(ctx: Ctx, rank: number, body: string, accent: string, trim = body): void {
  if (rank === 11) foolsCap(ctx, body, accent, trim)
  else if (rank === 12) queensCrown(ctx, body, accent)
  else kingsCrown(ctx, body, accent)
}

// Pip positions as [column, row] in -1..1, following the usual playing-card arrangement.
const PIPS: Record<number, [number, number][]> = (() => {
  const four: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
  const six: [number, number][] = [...four, [-1, 0], [1, 0]]
  const eight: [number, number][] = [...four, [-1, -1 / 3], [1, -1 / 3], [-1, 1 / 3], [1, 1 / 3]]
  return {
    2: [[0, -1], [0, 1]],
    3: [[0, -1], [0, 0], [0, 1]],
    4: four,
    5: [...four, [0, 0]],
    6: six,
    7: [...six, [0, -0.5]],
    8: [...six, [0, -0.5], [0, 0.5]],
    9: [...eight, [0, 0]],
    10: [...eight, [0, -2 / 3], [0, 2 / 3]],
  }
})()

function pips(ctx: Ctx, rank: number, which: Suit, ink: string): void {
  ctx.fillStyle = ink
  for (const [cx, cy] of PIPS[rank]!) suit(ctx, which, W / 2 + cx * 62, H / 2 + cy * 156, 72, cy > 0)
}

/** The part of a court card inside the corners. */
const COURT = { x: 88, y: 58, w: W - 2 * 88, h: H - 2 * 58 }

// --- Jester: harlequin diamonds and the fool's cap ----------------------------------------------

const jester: Design = {
  stock: COLORS.stock,
  tone: COLORS.stock,
  outline: '#b9b5ac',
  side: '#d9d4c7',
  inks: twoInks(COLORS.red, COLORS.ink),
  number: pips,
  ace(ctx, which, ink) {
    ctx.fillStyle = ink
    suit(ctx, which, W / 2, H / 2, 190)
  },
  court(ctx, rank, which, ink) {
    const { x, y, w, h } = COURT
    within(ctx, x, y, w, h, 14, () => {
      ctx.fillStyle = ink
      ctx.fillRect(x, y, w, h)
      // Two halves meet on a slanted sash, so the card reads the same either way up.
      ctx.translate(W / 2, H / 2)
      ctx.rotate(-0.32)
      ctx.fillStyle = COLORS.stock
      ctx.fillRect(-200, -31, 400, 62)
      ctx.fillStyle = isRed(which) ? COLORS.brass : COLORS.periwinkle
      ctx.fillRect(-200, -41, 400, 6)
      ctx.fillRect(-200, 35, 400, 6)
      ctx.fillStyle = ink
      for (const i of [-1, 0, 1]) suit(ctx, which, i * 58, 0, 38)
    })
    for (const flip of [false, true]) {
      at(ctx, W / 2, flip ? H - 144 : 144, 0.72, flip, () => headgear(ctx, rank, COLORS.stock, isRed(which) ? COLORS.brass : '#8f8dff'))
    }
  },
  back(ctx) {
    within(ctx, 20, 20, W - 40, H - 40, 14, () => {
      ctx.fillStyle = COLORS.periwinkle
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#5553ee'
      const dx = 32
      const dy = 46.4
      for (let row = -1; row < 12; row++) {
        for (let col = -1; col < 13; col++) {
          if ((row + col) % 2) continue
          const x = 20 + col * dx
          const y = 20 + row * dy
          ctx.beginPath()
          ctx.moveTo(x, y - dy)
          ctx.lineTo(x + dx, y)
          ctx.lineTo(x, y + dy)
          ctx.lineTo(x - dx, y)
          ctx.fill()
        }
      }
    })
    frame(ctx, 32, 8, 4, COLORS.lavender)
    ctx.fillStyle = COLORS.periwinkle
    ctx.beginPath()
    ctx.ellipse(W / 2, H / 2, 112, 168, 0, 0, 7)
    ctx.fill()
    ctx.stroke()
    for (const flip of [false, true]) {
      at(ctx, W / 2, H / 2 + (flip ? 70 : -70), 0.74, flip, () => foolsCap(ctx, COLORS.lavender, '#a9a7ff', COLORS.lavender))
    }
  },
}

// --- Sunburst: cream paper and rays of crimson and gold -----------------------------------------

const CREAM = '#f8ebcd'
const CRIMSON = '#8a101d'
const GOLD = '#e9a93c'

/** Half a sun on the middle line, its light filling the space above. */
function sunrise(ctx: Ctx, y: number, r: number, light: string, core: string): void {
  ctx.fillStyle = light
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (1 + (i + 0.5) / 9)
    ctx.beginPath()
    ctx.moveTo(W / 2, y)
    ctx.lineTo(W / 2 + Math.cos(a - 0.085) * 500, y + Math.sin(a - 0.085) * 500)
    ctx.lineTo(W / 2 + Math.cos(a + 0.085) * 500, y + Math.sin(a + 0.085) * 500)
    ctx.fill()
  }
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(W / 2, y, r, Math.PI, 0)
  ctx.fill()
}

const sunburst: Design = {
  stock: CREAM,
  tone: '#f1ddb0',
  outline: '#b79c68',
  side: '#d8bd85',
  inks: twoInks('#a50f1b', '#1c110d'),
  ground: (ctx) => rays(ctx, W / 2, H / 2, 24, '#f1ddb0'),
  number: pips,
  ace(ctx, which, ink) {
    ctx.fillStyle = ink
    petals(ctx, W / 2, H / 2, 24, 112, 34, 4)
    disc(ctx, W / 2, H / 2, 104, ink)
    ring(ctx, W / 2, H / 2, 95, 3, GOLD)
    ctx.fillStyle = CREAM
    suit(ctx, which, W / 2, H / 2 + 2, 118)
  },
  court(ctx, rank, which, ink) {
    const { x, y, w, h } = COURT
    within(ctx, x, y, w, h, 4, () => {
      ctx.fillStyle = ink
      ctx.fillRect(x, y, w, h)
      for (const flip of [false, true]) {
        ctx.save()
        if (flip) {
          ctx.translate(W, H)
          ctx.rotate(Math.PI)
        }
        ctx.beginPath()
        ctx.rect(0, 0, W, H / 2)
        ctx.clip()
        sunrise(ctx, H / 2, 62, isRed(which) ? '#c8303a' : '#4a3226', GOLD)
        ctx.fillStyle = ink
        suit(ctx, which, W / 2, H / 2 - 25, 38)
        ctx.restore()
      }
      ctx.fillStyle = CREAM
      ctx.fillRect(x, H / 2 - 3, w, 6)
    })
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 4
    ctx.strokeRect(x + 7, y + 7, w - 14, h - 14)
    for (const flip of [false, true]) at(ctx, W / 2, flip ? H - 134 : 134, 0.66, flip, () => headgear(ctx, rank, CREAM, GOLD))
  },
  back(ctx) {
    ctx.fillStyle = CREAM
    ctx.fillRect(0, 0, W, H)
    within(ctx, 18, 18, W - 36, H - 36, 8, () => {
      ctx.fillStyle = CRIMSON
      ctx.fillRect(0, 0, W, H)
      rays(ctx, W / 2, H / 2, 32, '#b3202c')
      // Every other gap gets a thin beam of gold.
      ctx.fillStyle = GOLD
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TURN
        ctx.beginPath()
        ctx.moveTo(W / 2 + Math.cos(a) * 60, H / 2 + Math.sin(a) * 60)
        ctx.lineTo(W / 2 + Math.cos(a - 0.018) * 400, H / 2 + Math.sin(a - 0.018) * 400)
        ctx.lineTo(W / 2 + Math.cos(a + 0.018) * 400, H / 2 + Math.sin(a + 0.018) * 400)
        ctx.fill()
      }
    })
    // Steps cut into the corners, as on the front of a picture palace.
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 5
    ctx.beginPath()
    const steps = [[30, 74], [52, 74], [52, 52], [74, 52], [74, 30]] as const
    const corners = [
      ...steps, ...steps.map(([x, y]) => [W - x, y] as const).reverse(),
      ...steps.map(([x, y]) => [W - x, H - y] as const), ...steps.map(([x, y]) => [x, H - y] as const).reverse(),
    ]
    for (const [x, y] of corners) ctx.lineTo(x, y)
    ctx.closePath()
    ctx.stroke()
    ctx.fillStyle = GOLD
    petals(ctx, W / 2, H / 2, 16, 74, 46, 9)
    disc(ctx, W / 2, H / 2, 84, GOLD)
    disc(ctx, W / 2, H / 2, 74, CRIMSON)
    ctx.fillStyle = CREAM
    petals(ctx, W / 2, H / 2, 8, 0, 64, 10)
    ctx.fillStyle = GOLD
    petals(ctx, W / 2, H / 2, 8, 0, 48, 7, TURN / 16)
    disc(ctx, W / 2, H / 2, 13, CRIMSON)
  },
}

// --- Daisies: four colours, and one big symbol for each number ----------------------------------

const YOLK = '#f7bd24'

function daisy(ctx: Ctx, x: number, y: number, r: number, color: string, turn = 0, core = YOLK): void {
  ctx.fillStyle = color
  petals(ctx, x, y, 13, r * 0.16, r * 0.84, r * 0.15, turn)
  if (core) disc(ctx, x, y, r * 0.3, core)
}

const daisies: Design = {
  stock: '#fdfdf9',
  tone: '#fdfdf9',
  outline: '#adb9bd',
  side: '#d5dcdc',
  // The usual four-colour deck, so no two suits can be mistaken for each other.
  inks: { Hearts: '#c2141f', Diamonds: '#0b5cb5', Clubs: '#0c6b30', Spades: '#16141c' },
  number(ctx, rank, which, ink) {
    ctx.fillStyle = ink
    suit(ctx, which, W / 2, H / 2, 236)
    ctx.fillStyle = this.stock
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.font = `700 96px ${CARD_FONT}`
    const label = rankShort(rank)
    // How far below its centre each symbol has the most room. At this size every number then lies well
    // inside, clear of the notches in clubs and spades.
    const middle = { Hearts: -10, Diamonds: 0, Clubs: 9, Spades: 8 }[which]
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = ctx.measureText(label)
    ctx.save()
    ctx.translate(W / 2, H / 2 + middle + (up - down) / 2)
    if (label.length > 1) ctx.scale(0.86, 1)
    ctx.fillText(label, 0, 0)
    ctx.restore()
  },
  ace(ctx, which, ink) {
    ctx.fillStyle = ink
    suit(ctx, which, W / 2, H / 2, 236)
    daisy(ctx, W / 2, H / 2 + { Hearts: -8, Diamonds: 0, Clubs: 20, Spades: 24 }[which], 58, this.stock)
  },
  court(ctx, rank, _, ink) {
    // As large as it can be without touching the corners.
    daisy(ctx, W / 2, H / 2, 138, ink, 0, '')
    disc(ctx, W / 2, H / 2, 82, YOLK)
    ring(ctx, W / 2, H / 2, 82, 7, this.stock)
    at(ctx, W / 2, H / 2 + 13, 0.6, false, () => headgear(ctx, rank, ink, ink === this.inks.Spades ? '#5b5668' : ink, ink))
  },
  back(ctx) {
    ctx.fillStyle = '#1b86cf'
    ctx.fillRect(0, 0, W, H)
    const flowers = [
      [84, 96, 74, 0.1], [262, 62, 52, 0.4], [196, 172, 48, 0.2], [312, 178, 66, 0], [60, 226, 46, 0.3], [18, 20, 34, 0.1], [352, 262, 26, 0.2],
    ] as const
    const spots = [[164, 34], [170, 104], [330, 104], [122, 184], [250, 226], [14, 156], [248, 124]] as const
    for (const flip of [false, true]) {
      ctx.save()
      if (flip) {
        ctx.translate(W, H)
        ctx.rotate(Math.PI)
      }
      for (const [x, y] of spots) disc(ctx, x, y, 7, '#8fd0f5')
      for (const [x, y, r, turn] of flowers) {
        ctx.fillStyle = '#35a35c'
        petals(ctx, x, y, 3, r * 0.7, r * 0.55, r * 0.16, turn + 0.5)
        daisy(ctx, x, y, r, '#ffffff', turn)
      }
      ctx.restore()
    }
    daisy(ctx, W / 2, H / 2, 40, '#ffe58a', 0, '#e8842a')
    frame(ctx, 5, 20, 12, '#fdfdf9')
  },
}

// --- Porcelain: cobalt and iron red on white, painted with a loaded brush -----------------------

const COBALT = '#17399a'

/** One stroke, dark along one side. */
function stroke(ctx: Ctx, long: number, wide: number, rgb: string, strength = 1): void {
  const g = ctx.createLinearGradient(-wide, 0, wide, 0)
  g.addColorStop(0, `rgba(${rgb}, ${strength})`)
  g.addColorStop(1, `rgba(${rgb}, ${strength * 0.3})`)
  ctx.fillStyle = g
  petal(ctx, long, wide)
}

const BLUE = '23, 57, 154'
const IRON = '178, 34, 24'

function brushFlower(ctx: Ctx, x: number, y: number, r: number, rgb: string, strength = 1): void {
  for (const [count, long, wide, turn] of [[9, 1, 0.3, 0], [7, 0.66, 0.22, 0.3]] as const) {
    for (let i = 0; i < count; i++) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(turn + (i / count) * TURN)
      stroke(ctx, r * long, r * wide, rgb, strength)
      ctx.restore()
    }
  }
  disc(ctx, x, y, r * 0.17, '#f7f8fb')
  disc(ctx, x, y, r * 0.09, `rgb(${rgb})`)
}

/** A curling stem with leaves, growing right and down from (0, 0). */
function sprig(ctx: Ctx, rgb: string, strength: number): void {
  ctx.strokeStyle = `rgba(${rgb}, ${strength})`
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(50, -8, 92, 22, 84, 66)
  ctx.bezierCurveTo(80, 92, 48, 88, 54, 64)
  ctx.stroke()
  for (const [x, y, turn, long] of [[26, -1, 0.5, 34], [34, 1, 2.5, 30], [62, 13, 1, 34], [68, 19, 3.2, 28], [84, 48, 1.8, 32]] as const) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(turn)
    stroke(ctx, long, long * 0.26, rgb, strength)
    ctx.restore()
  }
}

function plate(ctx: Ctx, r: number, rgb: string): void {
  const ink = `rgb(${rgb})`
  disc(ctx, 0, 0, r, '#ffffff')
  ring(ctx, 0, 0, r, 6, ink)
  ring(ctx, 0, 0, r * 0.75, 3, ink)
  for (let i = 0; i < 18; i++) {
    ctx.save()
    ctx.rotate((i / 18) * TURN)
    ctx.translate(0, -r * 0.78)
    stroke(ctx, r * 0.17, r * 0.075, rgb)
    ctx.restore()
  }
}

const porcelain: Design = {
  stock: '#f7f8fb',
  tone: '#f7f8fb',
  outline: '#a9b5cf',
  side: '#d3d9e6',
  inks: twoInks('#b22218', COBALT),
  ground(ctx) {
    // In the two corners without a rank.
    for (const flip of [false, true]) {
      at(ctx, flip ? 24 : W - 24, flip ? H - 26 : 26, 0.62, flip, () => {
        ctx.scale(-1, 1)
        sprig(ctx, BLUE, 0.34)
      })
    }
  },
  number: pips,
  ace(ctx, which, ink) {
    const rgb = isRed(which) ? IRON : BLUE
    for (let i = 0; i < 16; i++) {
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.rotate((i / 16) * TURN)
      ctx.translate(0, -96)
      stroke(ctx, 40, 13, rgb)
      ctx.restore()
    }
    ring(ctx, W / 2, H / 2, 92, 4, ink)
    ctx.fillStyle = ink
    suit(ctx, which, W / 2, H / 2 + 2, 118)
  },
  court(ctx, rank, which, ink) {
    const other = isRed(which) ? COBALT : '#b22218'
    for (const flip of [false, true]) {
      at(ctx, W / 2, flip ? H - 154 : 154, 1, flip, () => {
        plate(ctx, 94, isRed(which) ? IRON : BLUE)
        at(ctx, 0, 12, 0.56, false, () => headgear(ctx, rank, ink, other, ink))
      })
    }
  },
  back(ctx) {
    ctx.fillStyle = '#f7f8fb'
    ctx.fillRect(0, 0, W, H)
    frame(ctx, 21, 12, 14, COBALT)
    frame(ctx, 36, 6, 3, COBALT)
    for (const flip of [false, true]) {
      for (const mirror of [1, -1]) {
        at(ctx, W / 2, H / 2, 1, flip, () => {
          ctx.scale(mirror, 1)
          at(ctx, 16, -112, 1.25, false, () => sprig(ctx, BLUE, 1))
          ctx.save()
          ctx.translate(12, -100)
          ctx.rotate(-Math.PI / 2)
          ctx.scale(0.95, 0.95)
          sprig(ctx, BLUE, 0.75)
          ctx.restore()
        })
      }
      at(ctx, W / 2, H / 2, 1, flip, () => brushFlower(ctx, 0, -172, 34, BLUE))
    }
    brushFlower(ctx, W / 2, H / 2, 100, BLUE)
  },
}

// --- Black and gold: dark paper, bright inks, gilt edges ----------------------------------------

const NIGHT = '#16131b'
const LEAF = '#f0c566'

/** Rows of overlapping fans, each drawn as `lines` arcs. */
function fans(ctx: Ctx, r: number, lines: number, color: string): void {
  for (let row = -1; row * r * 0.5 < H + r * 2; row++) {
    for (let col = -1; col * r * 2 < W + r * 2; col++) {
      const x = W / 2 + (col - Math.round(W / 4 / r)) * r * 2 + (row % 2 ? r : 0)
      const y = row * r * 0.5
      disc(ctx, x, y, r, NIGHT)
      for (let i = 0; i < lines; i++) ring(ctx, x, y, r * (1 - i / lines) - 2, i ? 2.5 : 5, color)
    }
  }
}

const midnight: Design = {
  stock: NIGHT,
  tone: NIGHT,
  outline: '#a87c34',
  side: '#c8963e',
  inks: twoInks('#ff5f55', LEAF),
  dark: true,
  number: pips,
  ace(ctx, which, ink) {
    ctx.fillStyle = ink
    petals(ctx, W / 2, H / 2, 32, 124, 18, 2)
    ring(ctx, W / 2, H / 2, 116, 4, ink)
    suit(ctx, which, W / 2, H / 2 + 2, 140)
  },
  court(ctx, rank, which, ink) {
    const { x, y, w, h } = COURT
    within(ctx, x, y, w, h, 92, () => {
      ctx.fillStyle = ink
      ctx.fillRect(x, y, w, h)
      for (const flip of [false, true]) {
        at(ctx, W / 2, H / 2, 1, flip, () => {
          // A peacock's tail behind each head.
          for (let i = 0; i < 11; i++) {
            ctx.save()
            ctx.rotate(((i - 5) / 11) * Math.PI)
            ctx.translate(0, -62)
            ctx.fillStyle = 'rgba(22, 19, 27, 0.28)'
            petal(ctx, 124, 12)
            ctx.restore()
          }
        })
      }
      disc(ctx, W / 2, H / 2, 46, NIGHT)
      ctx.fillStyle = ink
      suit(ctx, which, W / 2, H / 2, 50)
    })
    for (const flip of [false, true]) at(ctx, W / 2, flip ? H - 138 : 138, 0.64, flip, () => headgear(ctx, rank, NIGHT, '#fff3d2', NIGHT))
  },
  back(ctx) {
    ctx.fillStyle = NIGHT
    ctx.fillRect(0, 0, W, H)
    within(ctx, 30, 30, W - 60, H - 60, 10, () => fans(ctx, 75, 3, '#d9a441'))
    disc(ctx, W / 2, H / 2, 96, NIGHT)
    ring(ctx, W / 2, H / 2, 96, 6, LEAF)
    ring(ctx, W / 2, H / 2, 84, 2.5, '#d9a441')
    for (const flip of [false, true]) at(ctx, W / 2, H / 2 + (flip ? 34 : -34), 0.42, flip, () => kingsCrown(ctx, LEAF, NIGHT))
    frame(ctx, 30, 10, 5, '#d9a441')
    frame(ctx, 3, 22, 6, '#a87c34')
  },
}

export const DESIGNS: Record<BackId, Design> = { violet: jester, crimson: sunburst, sky: daisies, porcelain, midnight }

// --- Printing -----------------------------------------------------------------------------------

function canvas(w: number, h: number): Ctx {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el.getContext('2d')!
}

function texture(ctx: Ctx): CanvasTexture {
  const t = new CanvasTexture(ctx.canvas)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  return t
}

function drawFace(card: Card, deck: BackId): Ctx {
  const ctx = canvas(W, H)
  const design = DESIGNS[deck]
  const rank = rankOf(card)
  const which = suitOf(card)
  const ink = design.inks[which]
  ctx.fillStyle = design.stock
  ctx.fillRect(0, 0, W, H)
  design.ground?.(ctx)
  ctx.strokeStyle = design.outline
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.roundRect(1, 1, W - 2, H - 2, 24)
  ctx.stroke()

  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  for (const flip of [false, true]) {
    at(ctx, flip ? W - 46 : 46, flip ? H - 80 : 80, 1, flip, () => {
      const label = rankShort(rank)
      ctx.font = `700 ${label.length > 1 ? 76 : 88}px ${CARD_FONT}`
      if (label.length > 1) ctx.scale(0.8, 1)
      ctx.fillText(label, 0, 0)
    })
    suit(ctx, which, flip ? W - 46 : 46, flip ? H - 122 : 122, 54, flip)
  }

  if (rank === 14) design.ace(ctx, which, ink)
  else if (rank > 10) design.court(ctx, rank, which, ink)
  else design.number(ctx, rank, which, ink)
  return ctx
}

function drawBack(deck: BackId): Ctx {
  const ctx = canvas(W, H)
  const design = DESIGNS[deck]
  ctx.fillStyle = design.stock
  ctx.fillRect(0, 0, W, H)
  design.back(ctx)
  return ctx
}

/** Only for the deck in use: a whole one takes up a lot of memory. */
const faces = new Map<Card, CanvasTexture>()
let printed: BackId | undefined
export function faceTexture(card: Card, deck: BackId): CanvasTexture {
  if (deck !== printed) {
    for (const t of faces.values()) t.dispose()
    faces.clear()
    printed = deck
  }
  let t = faces.get(card)
  if (!t) faces.set(card, (t = texture(drawFace(card, deck))))
  return t
}

export function backTexture(deck: BackId): CanvasTexture {
  const ctx = drawBack(deck)
  // Outside the rounded corner, so never seen on the back itself: the colour of the card's sides.
  ctx.fillStyle = DESIGNS[deck].side
  ctx.fillRect(0, H - 4, 4, 4)
  return texture(ctx)
}

/** For choosing a deck: a king with the back of another card over it. */
const pictures = new Map<BackId, HTMLCanvasElement>()
export function deckPicture(deck: BackId): HTMLCanvasElement {
  let made = pictures.get(deck)
  if (!made) {
    const ctx = canvas(320, 260)
    ctx.imageSmoothingQuality = 'high'
    const lay = (card: HTMLCanvasElement, x: number, turn: number) => {
      ctx.save()
      ctx.translate(x, 136)
      ctx.rotate(turn)
      ctx.scale(0.46, 0.46)
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.roundRect(-W / 2, -H / 2, W, H, 24)
      ctx.fill()
      ctx.shadowColor = 'transparent'
      ctx.clip()
      ctx.drawImage(card, -W / 2, -H / 2)
      ctx.restore()
    }
    lay(drawBack(deck).canvas, 104, -0.1)
    lay(drawFace('Hearts13', deck).canvas, 212, 0.1)
    pictures.set(deck, (made = ctx.canvas))
  }
  // Each place it is shown needs its own.
  const copy = canvas(made.width, made.height)
  copy.drawImage(made, 0, 0)
  return copy.canvas
}

/** One card, front or back, for looking at a design by itself. */
export const drawCard = (deck: BackId, card: Card | null): HTMLCanvasElement => (card ? drawFace(card, deck) : drawBack(deck)).canvas
