/** Everything printed on the cards, drawn at print resolution instead of shipped as images. */
import { CanvasTexture, SRGBColorSpace } from 'three'
import { rankOf, rankShort, suitOf } from '../engine/cards'
import type { Card, Suit } from '../engine/cards'
import type { DeckId } from '../themes'

export const CARD_FONT = '"Podkova Variable", Georgia, serif'
export const COLORS = {
  // Inks are printed a shade deeper than they should look: ACES tone mapping lifts and softens them.
  stock: '#fbf9f4',
  ink: '#0f0e16',
  red: '#b0141f',
  periwinkle: '#3a38d8',
  lavender: '#d8d6ff',
  brass: '#e0b354',
}

const W = 360
const H = 504

// Each suit fills a 100 x 100 box.
export const SUIT_PATHS: Record<Suit, string> = {
  Hearts:
    'M50 94C21 68 4 50 4 30 4 15 15 6 28 6c10 0 18 6 22 15C54 12 62 6 72 6c13 0 24 9 24 24 0 20-17 38-46 64Z',
  Diamonds: 'M50 2c10 18 24 35 39 48-15 13-29 30-39 48C40 80 26 63 11 50 26 37 40 20 50 2Z',
  Spades:
    'M50 4c10 20 46 37 46 60 0 13-9 21-21 21-9 0-17-5-21-13 1 12 5 20 12 25H34c7-5 11-13 12-25-4 8-12 13-21 13C13 85 4 77 4 64 4 41 40 24 50 4Z',
  Clubs:
    'M50 4c13 0 22 10 22 22 0 6-2 11-6 15 3-2 6-2 9-2 12 0 21 10 21 22s-9 22-21 22c-9 0-17-5-21-13 1 12 5 21 12 27H34c7-6 11-15 12-27-4 8-12 13-21 13C13 83 4 73 4 61s9-22 21-22c3 0 6 0 9 2-4-4-6-9-6-15C28 14 37 4 50 4Z',
}

export const suitColor = (suit: Suit): string =>
  suit === 'Hearts' || suit === 'Diamonds' ? COLORS.red : COLORS.ink

type Ctx = CanvasRenderingContext2D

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

/** Runs `draw` in a coordinate system centred on (x, y), scaled, and optionally upside down. */
function at(ctx: Ctx, x: number, y: number, scale: number, flip: boolean, draw: () => void): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  if (flip) ctx.rotate(Math.PI)
  draw()
  ctx.restore()
}

function suit(ctx: Ctx, which: Suit, x: number, y: number, size: number, flip = false): void {
  at(ctx, x, y, size / 100, flip, () => {
    ctx.translate(-50, -50)
    ctx.fill(new Path2D(SUIT_PATHS[which]))
  })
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

/** The fool's cap: three horns with bells. Drawn around (0, 0), about 200 wide, brim at the bottom. */
export function foolsCap(ctx: Ctx, body: string, side: string, bell: string): void {
  ctx.fillStyle = side
  ctx.fill(new Path2D('M-52 52C-62 4-40-22-70-34-88-41-98-26-96-8-122-42-104-78-66-74-26-70-12-30-6 52Z'))
  ctx.fill(new Path2D('M52 52C62 4 40-22 70-34 88-41 98-26 96-8 122-42 104-78 66-74 26-70 12-30 6 52Z'))
  ctx.fillStyle = body
  ctx.fill(new Path2D('M-34 52C-40-10-22-62 0-98 22-62 40-10 34 52Z'))
  ctx.fillStyle = bell
  for (const [x, y] of [[-96, 2], [96, 2], [0, -104]] as const) {
    ctx.beginPath()
    ctx.arc(x, y, 12, 0, 7)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.roundRect(-60, 50, 120, 20, 8)
  ctx.fill()
}

function queensCrown(ctx: Ctx, body: string, accent: string): void {
  ctx.fillStyle = body
  ctx.fill(new Path2D('M-62 48C-70 8-82-14-96-36-70-28-56-18-46-4-42-34-30-56 0-84 30-56 42-34 46-4 56-18 70-28 96-36 82-14 70 8 62 48Z'))
  ctx.fillStyle = accent
  for (const [x, y, r] of [[-97, -42, 11], [97, -42, 11], [0, -94, 14], [0, 8, 13], [-34, 22, 7], [34, 22, 7]] as const) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 7)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.roundRect(-66, 50, 132, 20, 8)
  ctx.fill()
}

function kingsCrown(ctx: Ctx, body: string, accent: string): void {
  ctx.fillStyle = body
  ctx.fill(new Path2D('M-78 48V-46L-40-8 0-70 40-8 78-46V48Z'))
  ctx.fillRect(-6, -112, 12, 46)
  ctx.fillRect(-20, -100, 40, 12)
  ctx.fillStyle = accent
  ctx.fill(new Path2D('M0-26 18 4 0 34-18 4Z'))
  ctx.fill(new Path2D('M-50 0-39 18-50 36-61 18Z'))
  ctx.fill(new Path2D('M50 0 61 18 50 36 39 18Z'))
  ctx.beginPath()
  ctx.roundRect(-82, 50, 164, 20, 4)
  ctx.fill()
}

function court(ctx: Ctx, rank: number, which: Suit): void {
  const color = suitColor(which)
  const red = color === COLORS.red
  const x = 88
  const y = 58
  const w = W - 2 * x
  const h = H - 2 * y

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 14)
  ctx.clip()
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
  // Two halves meet on a slanted sash, so the card reads the same either way up.
  ctx.translate(W / 2, H / 2)
  ctx.rotate(-0.32)
  ctx.fillStyle = COLORS.stock
  ctx.fillRect(-200, -31, 400, 62)
  ctx.fillStyle = red ? COLORS.brass : COLORS.periwinkle
  ctx.fillRect(-200, -41, 400, 6)
  ctx.fillRect(-200, 35, 400, 6)
  ctx.fillStyle = color
  for (const i of [-1, 0, 1]) suit(ctx, which, i * 58, 0, 38)
  ctx.restore()

  const accent = red ? COLORS.brass : '#8f8dff'
  for (const flip of [false, true]) {
    at(ctx, W / 2, flip ? H - 144 : 144, 0.72, flip, () => {
      if (rank === 11) foolsCap(ctx, COLORS.stock, accent, COLORS.stock)
      else if (rank === 12) queensCrown(ctx, COLORS.stock, accent)
      else kingsCrown(ctx, COLORS.stock, accent)
    })
  }
}

function drawFace(card: Card): Ctx {
  const ctx = canvas(W, H)
  const rank = rankOf(card)
  const which = suitOf(card)
  ctx.fillStyle = COLORS.stock
  ctx.fillRect(0, 0, W, H)
  // A faint printed edge keeps overlapping cards apart in the hand.
  ctx.strokeStyle = '#b9b5ac'
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.roundRect(1, 1, W - 2, H - 2, 24)
  ctx.stroke()

  ctx.fillStyle = suitColor(which)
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

  if (rank === 14) suit(ctx, which, W / 2, H / 2, 190)
  else if (rank > 10) court(ctx, rank, which)
  else for (const [cx, cy] of PIPS[rank]!) suit(ctx, which, W / 2 + cx * 62, H / 2 + cy * 156, 72, cy > 0)
  return ctx
}

const faces = new Map<Card, CanvasTexture>()
export function faceTexture(card: Card): CanvasTexture {
  let t = faces.get(card)
  if (!t) faces.set(card, (t = texture(drawFace(card))))
  return t
}

export interface BackColors {
  ground: string
  pattern: string
  line: string
  medal: string
  cap: string
  side: string
}
export type BackId = Exclude<DeckId, 'match'>
export const BACKS: Record<BackId, BackColors> = {
  violet: { ground: COLORS.periwinkle, pattern: '#5553ee', line: COLORS.lavender, medal: COLORS.periwinkle, cap: COLORS.lavender, side: '#a9a7ff' },
  crimson: { ground: '#7a1420', pattern: '#931e2b', line: '#f0b95c', medal: '#7a1420', cap: '#f6d08c', side: '#e0a040' },
  sky: { ground: '#1f77b8', pattern: '#2f8acb', line: '#fdf6dc', medal: '#1f77b8', cap: '#ffe58a', side: '#f7c93e' },
  porcelain: { ground: '#f4f2ec', pattern: '#dfe6f5', line: '#2448a8', medal: '#f4f2ec', cap: '#2448a8', side: '#6d8ad6' },
  midnight: { ground: '#15131a', pattern: '#221e2b', line: '#dba545', medal: '#15131a', cap: '#e7bd66', side: '#b07f2c' },
}

export function backTexture(colors: BackColors): CanvasTexture {
  const ctx = canvas(W, H)
  ctx.fillStyle = COLORS.stock
  ctx.fillRect(0, 0, W, H)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(20, 20, W - 40, H - 40, 14)
  ctx.clip()
  ctx.fillStyle = colors.ground
  ctx.fillRect(0, 0, W, H)
  // Harlequin diamonds.
  ctx.fillStyle = colors.pattern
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
  ctx.restore()
  ctx.strokeStyle = colors.line
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.roundRect(32, 32, W - 64, H - 64, 8)
  ctx.stroke()

  ctx.fillStyle = colors.medal
  ctx.beginPath()
  ctx.ellipse(W / 2, H / 2, 112, 168, 0, 0, 7)
  ctx.fill()
  ctx.stroke()
  for (const flip of [false, true]) {
    at(ctx, W / 2, H / 2 + (flip ? 70 : -70), 0.74, flip, () =>
      foolsCap(ctx, colors.cap, colors.side, colors.line),
    )
  }
  // Outside the rounded corner, so never seen on the back itself: the colour of the card's sides.
  ctx.fillStyle = '#d9d4c7'
  ctx.fillRect(0, H - 4, 4, 4)
  return texture(ctx)
}
