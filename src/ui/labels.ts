/** The names and the deck count that float over the 3D table. */
import { suitOf } from '../engine/cards'
import type { GameView, PlayerView } from '../engine/view'
import { suitIcon } from './art'
import { h, render } from './dom'
import type { Screen } from './layout'
import type { TableScene } from './table'
import { cardCount } from './text'

const root = () => document.getElementById('labels') as HTMLElement

/** Something that floats over the 3D table, placed from the scene's own layout. */
export interface Tag {
  el: HTMLElement
  anchor: () => Screen | null
}
interface Label extends Tag {
  width: number
  height: number
  /** How far it is moved down to clear the others. */
  drop: number
}
let following: Label[] = []

interface Size { width: number; height: number }
/**
 * How large labels with this in them turn out, for as long as the page has this size and typeface. Measuring makes the browser
 * lay out the page then and there, which used to take longer than everything else that happens when a card is played.
 */
const sizes = new Map<string, Size>()
/** How wide the picture is that they float over. Not innerWidth: on an iPad that shrinks when the page is zoomed in. */
let across: number | undefined
const measureAcross = () => (across ??= root().clientWidth)
const forget = () => {
  sizes.clear()
  across = undefined
}
if (typeof document !== 'undefined') {
  addEventListener('resize', forget)
  document.fonts.addEventListener('loadingdone', forget)
  // The lesson makes the picture narrower without changing the window.
  new ResizeObserver(forget).observe(root())
}

/** `room` is how wide it can be at most, in pixels. */
function sizeOf(el: HTMLElement, room?: number): Size {
  const key = `${room} ${el.outerHTML}`
  let size = sizes.get(key)
  if (!size) {
    if (room !== undefined) el.style.setProperty('--room', `${room}px`)
    const { width, height } = el.getBoundingClientRect()
    sizes.set(key, (size = { width, height }))
  }
  return size
}

/** Where the middle of the top of a label goes. All of it stays on the screen. */
function placeOf({ anchor, width }: Pick<Label, 'anchor' | 'width'>): Screen | null {
  const at = anchor()
  const half = Math.round(width) / 2 + 4
  return at && { x: Math.min(measureAcross() - half, Math.max(half, at.x)), y: at.y }
}

/** Moves the labels along when only the view moved. */
export function followView(): void {
  for (const label of following) {
    const at = placeOf(label)
    if (at) label.el.style.transform = `translate(${at.x.toFixed(1)}px, ${(at.y + label.drop).toFixed(1)}px) translate(-50%, 0)`
  }
}

/** Names are not cut shorter than this. It has to fit "defending". */
const NARROWEST_TAG = 80

/** Keeps labels off each other where the table is small: first by cutting names short, then by moving labels down. */
function spaceLabels(): void {
  for (const label of following) Object.assign(label, sizeOf(label.el))
  const box = (label: Label) => {
    const at = placeOf(label) ?? { x: 0, y: 0 }
    return { label, x: at.x, top: at.y, half: label.width / 2, bottom: at.y + label.height }
  }
  type Box = ReturnType<typeof box>
  const level = (a: Box, b: Box) => a.top < b.bottom && b.top < a.bottom
  const boxes = following.map(box)
  boxes.forEach((one) => {
    const { el } = one.label
    if (!el.classList.contains('seat')) return
    // Each is centred on its seat, so two tags no wider than the distance between them can't touch.
    const gaps = boxes.filter((b) => b !== one && level(b, one)).map((b) => Math.abs(b.x - one.x))
    if (gaps.length === 0) return
    const room = Math.round(Math.max(NARROWEST_TAG, Math.min(...gaps) - 2))
    Object.assign(one.label, sizeOf(el, room))
    el.style.setProperty('--room', `${room}px`)
  })
  const placed: Box[] = []
  for (const one of following.map(box).sort((a, b) => a.top - b.top)) {
    const { top } = one
    for (const other of placed.sort((a, b) => a.top - b.top)) {
      if (!level(one, other) || one.x - one.half >= other.x + other.half || other.x - other.half >= one.x + one.half) continue
      one.bottom += other.bottom + 2 - one.top
      one.top = other.bottom + 2
    }
    one.label.drop = one.top - top
    placed.push(one)
  }
  followView()
}

/** Puts these labels on the table, instead of what was there. */
export function showLabels(tags: Tag[]): void {
  following = tags.map((tag) => ({ ...tag, width: 0, height: 0, drop: 0 }))
  render(root(), ...tags.map(({ el }) => el))
  spaceLabels()
}

/** What someone is doing in the game, in a word. */
export function gameRole(game: GameView, p: PlayerView): string {
  if (game.finished.includes(p.id)) return 'out'
  if (game.over) return ''
  if (p.id === game.defender) return game.taking ? 'taking' : 'defending'
  if (p.id === game.attacker && game.table.length === 0) return 'attacking'
  return p.done ? 'done' : ''
}

/** A name, how many cards they hold unless they are out, and what they are doing. */
export const seatTag = (table: TableScene, id: string, name: string, cards: number | null, role: string, button?: HTMLElement | false | null): Tag => ({
  el: h('div', { class: `seat ${role}` },
    h('span', { class: 'name' }, h('span', {}, name), cards === null ? null : h('b', { 'aria-label': cardCount(cards) }, String(cards))),
    role && h('span', { class: 'role' }, role),
    button),
  anchor: () => table.seatOnScreen(id),
})

export const deckTag = (table: TableScene, game: GameView): Tag => ({
  el: h('div', { class: 'deck' },
    suitIcon(suitOf(game.trumpCard)),
    h('span', {}, h('i', {}, 'trump, '), game.deck > 0 ? `${game.deck} left` : 'deck empty')),
  anchor: () => table.deckOnScreen(),
})
