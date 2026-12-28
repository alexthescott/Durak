/** Where everything goes: seats, piles, the cards in play and the cards in your hand. */
import { Euler, Quaternion, Vector3 } from 'three'
import { suitOf } from '../engine/cards'
import type { Card, Suit } from '../engine/cards'
import { CARD_H, CARD_T, CARD_W } from './models'

/**
 * Where a card belongs. For cards in your hand this is relative to the camera rather than the
 * table, so they stay put on screen while you look around.
 */
export interface Spot {
  pos: Vector3
  quat: Quaternion
  scale: number
  inHand?: boolean
}

/** A place on screen, in CSS pixels from the top left. */
export interface Screen {
  x: number
  y: number
}

/** The part of the screen that belongs to a card in your hand. */
export interface HandSlot {
  card: Card
  left: number
  right: number
  top: number
}

export const FACE_UP = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0))
const FACE_DOWN = new Quaternion().setFromEuler(new Euler(Math.PI / 2, 0, 0))
const Z = new Vector3(0, 0, 1)
const HAND_DISTANCE = 6
/** The most cards shown in an opponent's hand. */
export const MAX_FAN = 12

/** The same card always lies slightly askew the same way. */
function jitter(seed: number): number {
  const v = Math.sin(seed * 127.1 + 3.7) * 43758.5453
  return (v - Math.floor(v)) * 2 - 1
}
export const spin = (q: Quaternion, angle: number): Quaternion => q.clone().multiply(new Quaternion().setFromAxisAngle(Z, angle))

export class Layout {
  /** Size of the picture, in CSS pixels. */
  width = 1
  height = 1
  /** What phones keep for themselves at the top and bottom of a picture that fills the screen. */
  top = 0
  bottom = 0
  portrait = false
  /** A phone on its side: too low for a row of buttons between the table and your hand. */
  low = false
  /** The buttons don't fit beside the line of text, so they get a row of their own below it. */
  narrow = false
  /** The lesson has its text and buttons beside the picture, so the table can have the room of the controls. */
  bare = false
  /** Everyone at the table, clockwise. You come first. */
  private seats: string[] = []

  /** `fov` is the camera's, in degrees. */
  constructor(private fov: number) {}

  resize(width: number, height: number, top = 0, bottom = 0): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.top = top
    this.bottom = bottom
    // Nearly square windows are too short for six people around an upright table.
    this.portrait = this.width / this.height < 0.8
    // The style sheet makes the same distinction, to move the buttons beside your hand.
    this.low = !this.bare && this.height <= 500 && this.width >= 540
    this.narrow = !this.low && this.width < 760
  }

  setSeats(ids: string[], me: string): void {
    // Rotated so you are always at the bottom, with play running clockwise from your left.
    const start = Math.max(0, ids.indexOf(me))
    this.seats = [...ids.slice(start), ...ids.slice(0, start)]
    if (ids.length > 0 && !ids.includes(me)) this.seats.unshift(me)
  }

  /** Where a player's name goes on the table, unless it is you or they aren't there. */
  nameSpot(id: string): Vector3 | null {
    const i = this.seats.indexOf(id)
    if (i < 1) return null
    const s = this.seatPosition(i)
    return new Vector3(s.x, 0, s.z + (this.portrait ? 0.4 : 0.52))
  }

  /** Where the label of the deck goes on the table. */
  deckLabelSpot(): Vector3 {
    const { x, z } = this.deckPosition()
    // Upright, a name is right beside the deck, so the label keeps a little more distance.
    return this.portrait ? new Vector3(x + 0.35, 0, z + 1) : new Vector3(x + 0.2, 0, z + 0.95)
  }

  seatPosition(i: number): { x: number; z: number; angle: number } {
    const opponents = this.seats.length - 1
    const edge = this.portrait ? 0.03 : 0.13
    const t = opponents === 1 ? 0.5 : edge + ((1 - 2 * edge) * (i - 1)) / (opponents - 1)
    const angle = Math.PI * (1 - t)
    const [rx, rz, cz] = this.portrait ? [2.25, 3.1, -1.05] : [5, 2.95, -0.4]
    return { x: Math.cos(angle) * rx, z: cz - Math.sin(angle) * rz, angle }
  }

  seatSpot(id: string, slot: number, count: number): Spot {
    const seat = this.seatPosition(Math.max(1, this.seats.indexOf(id)))
    const scale = this.portrait ? 0.5 : 0.72
    const shown = Math.min(count, MAX_FAN)
    const spread = Math.min(0.3, 1.5 / Math.max(1, shown)) * scale
    const offset = slot - (shown - 1) / 2
    // Held up towards their owner, leaning back so we see the backs.
    const quat = new Quaternion().setFromEuler(new Euler(-0.85, Math.PI, 0))
    return {
      pos: new Vector3(seat.x + offset * spread, 0.42 * scale + Math.cos(offset * 0.16) * 0.12, seat.z - slot * 0.012),
      quat: spin(quat, offset * 0.07),
      scale,
    }
  }

  /** Where the fool's cap lands: on the cards the durak is left with, or in the middle of the table if that is you. */
  capSpot(id: string): { x: number; y: number; z: number; size: number } {
    const i = this.seats.indexOf(id)
    if (i < 1) return { x: 0, y: 0, z: this.portrait ? 0.9 : 0.6, size: this.portrait ? 0.9 : 1.1 }
    const { x, z } = this.seatPosition(i)
    return this.portrait ? { x, y: 0.42, z: z + 0.05, size: 0.44 } : { x, y: 0.62, z: z + 0.05, size: 0.62 }
  }

  pileScale(): number {
    return this.portrait ? 0.78 : 1
  }
  deckPosition(): { x: number; z: number } {
    return this.portrait ? { x: -0.75, z: -0.95 } : { x: -4, z: 1.05 }
  }
  deckSpot(i: number): Spot {
    const { x, z } = this.deckPosition()
    return {
      pos: new Vector3(x + jitter(i) * 0.012, CARD_T * (i + 1.5), z + jitter(i + 60) * 0.012),
      quat: spin(FACE_DOWN, jitter(i + 120) * 0.015),
      scale: this.pileScale(),
    }
  }
  lobbyDeckSpot(i: number): Spot {
    const spot = this.deckSpot(i)
    const { x, z } = this.deckPosition()
    spot.pos.x += -x
    spot.pos.z += -0.5 - z
    return spot
  }
  trumpSpot(): Spot {
    const { x, z } = this.deckPosition()
    const s = this.pileScale()
    return { pos: new Vector3(x + 0.52 * s, CARD_T / 2, z), quat: spin(FACE_UP, -Math.PI / 2), scale: s }
  }
  discardSpot(i: number): Spot {
    const [x, z] = this.portrait ? [1.05, -0.95] : [4.1, 1.05]
    return {
      pos: new Vector3(x + jitter(i) * 0.1, CARD_T * (i + 0.5), z + jitter(i + 40) * 0.1),
      quat: spin(FACE_DOWN, jitter(i + 80) * 0.5),
      scale: this.pileScale(),
    }
  }

  pairSpots(index: number, count: number): { attack: Spot; defence: Spot } {
    const [areaW, areaH, cz] = this.portrait ? [5.3, 2.7, 1.75] : [5.4, 3.7, 0.55]
    const cellW = 1.5
    const cellH = 1.8
    let cols = 1
    let scale = 0
    for (let c = 1; c <= count; c++) {
      const s = Math.min(1.12, areaW / (c * cellW), areaH / (Math.ceil(count / c) * cellH))
      if (s > scale + 0.001) [cols, scale] = [c, s]
    }
    const rows = Math.ceil(count / cols)
    const row = Math.floor(index / cols)
    const inRow = row === rows - 1 ? count - row * cols : cols
    const x = ((index % cols) - (inRow - 1) / 2) * cellW * scale
    const z = cz + (row - (rows - 1) / 2) * cellH * scale
    const spot = (dx: number, y: number, dz: number, a: number): Spot => ({
      pos: new Vector3(x + dx * scale, y, z + dz * scale),
      quat: spin(FACE_UP, a),
      scale,
    })
    return {
      attack: spot(-0.1, CARD_T, -0.08, 0.05 + jitter(index) * 0.03),
      defence: spot(0.17, CARD_T * 2.6, 0.17, -0.12 + jitter(index + 9) * 0.03),
    }
  }

  /** The part of the picture the table has to fit in, in CSS pixels from the top. */
  tableRoom(): { top: number; bottom: number } {
    // On its side, the buttons at the top are in the corners, clear of the table.
    const floor = this.height - this.bottom - this.handHeight()
    if (this.bare) return { top: this.top + 48, bottom: floor - 48 }
    if (this.low) return { top: this.top + 30, bottom: floor - 22 }
    // Phones need two lines for the text above the buttons.
    const controls = !this.narrow ? 92 : this.width <= 380 ? 152 : 136
    return { top: this.top + 58, bottom: floor - controls }
  }

  /** Height of a card in your hand, in CSS pixels. */
  handHeight(): number {
    if (this.low) return Math.max(84, this.height * 0.27)
    if (this.bare) return Math.max(84, Math.min(this.height * 0.235, 170))
    return Math.max(112, Math.min(this.height * 0.235, this.portrait ? 150 : 230))
  }

  /** How many table units a CSS pixel takes up this far in front of the camera. */
  private perPixel(distance: number): number {
    return (2 * distance * Math.tan((this.fov * Math.PI) / 360)) / this.height
  }

  /** A card pulled out of your hand, with its middle at `x`, `y` on screen. It is in front of the others, and the same size. */
  draggedSpot({ x, y }: Screen): Spot {
    const distance = HAND_DISTANCE - 1
    const perPx = this.perPixel(distance)
    return {
      pos: new Vector3((x - this.width / 2) * perPx, (this.height / 2 - y) * perPx, -distance),
      quat: new Quaternion(),
      scale: (this.handHeight() * perPx) / CARD_H,
      inHand: true,
    }
  }

  /** Whether a card with its middle this far down the screen has been pulled out of your hand. */
  clearOfHand(y: number): boolean {
    return y < this.height - this.bottom - 14 - this.handHeight() * 1.05
  }

  /** `lift` says how far each card is raised, as a part of its height. */
  hand(cards: readonly Card[], trump: Suit, lift: (card: Card) => number): { spots: Spot[]; slots: HandSlot[] } {
    const h = this.handHeight()
    const w = (h * CARD_W) / CARD_H
    const firstTrump = cards.findIndex((c) => suitOf(c) === trump)
    // Trumps stand slightly apart, but still touching: a gap would be a dead spot for the pointer.
    const gap = firstTrump > 0 ? 0.21 : 0
    // On a low screen the sides are for buttons. The style sheet has the same measure, --side.
    const room = this.low ? Math.min(900, this.width) - 2 * Math.min(205, this.width * 0.27) : Math.min(this.width - 24, 1100)
    const units = cards.length - 1 + gap
    const step = units > 0 ? Math.min(w * 0.82, (room - w) / units) : 0
    const left = this.width / 2 - (units * step) / 2
    const turn = Math.min(0.035, 0.32 / Math.max(1, cards.length))
    const perPx = this.perPixel(HAND_DISTANCE)

    const floor = this.height - this.bottom - 14
    const slots: HandSlot[] = []
    const spots = cards.map((card, i) => {
      const x = left + (i + (gap && i >= firstTrump ? gap : 0)) * step
      const mid = i - (cards.length - 1) / 2
      const y = floor - h / 2 + Math.abs(mid * turn) * w * 0.45 - lift(card) * h
      slots.push({ card, left: x - w / 2, right: x + w / 2, top: floor - h * 1.05 })
      const pos = new Vector3((x - this.width / 2) * perPx, (this.height / 2 - y) * perPx, -HAND_DISTANCE + i * 0.022)
      return {
        pos,
        quat: new Quaternion().setFromAxisAngle(Z, -mid * turn),
        scale: (h * perPx) / CARD_H,
        inHand: true,
      }
    })
    return { spots, slots }
  }
}
