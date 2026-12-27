/** The shapes printed on cards, chips and coins. What each deck does with them is in decks.ts. */
import type { Suit } from '../engine/cards'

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

export type Ctx = CanvasRenderingContext2D

/** Runs `draw` in a coordinate system centred on (x, y), scaled, and optionally upside down. */
export function at(ctx: Ctx, x: number, y: number, scale: number, flip: boolean, draw: () => void): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  if (flip) ctx.rotate(Math.PI)
  draw()
  ctx.restore()
}

export function suit(ctx: Ctx, which: Suit, x: number, y: number, size: number, flip = false): void {
  at(ctx, x, y, size / 100, flip, () => {
    ctx.translate(-50, -50)
    ctx.fill(new Path2D(SUIT_PATHS[which]))
  })
}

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

export function queensCrown(ctx: Ctx, body: string, accent: string): void {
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

export function kingsCrown(ctx: Ctx, body: string, accent: string): void {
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

/** A suit to put between words. */
export function suitIcon(suit: Suit): Element {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', suit.toLowerCase())
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', SUIT_PATHS[suit])
  svg.append(path)
  svg.classList.add('suit', suit.toLowerCase())
  return svg
}
