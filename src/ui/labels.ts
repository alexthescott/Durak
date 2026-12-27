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
  /** Half its width, to keep all of it on screen. */
  half: number
  /** How far it is moved down to clear the others. */
  drop: number
}
let following: Label[] = []

/** Moves the labels along when only the view moved. */
export function followView(): void {
  const labels = root()
  // Not innerWidth: on an iPad that shrinks when the page is zoomed in.
  const width = labels.clientWidth
  for (const { el, anchor, half, drop } of following) {
    const at = anchor()
    if (!at) continue
    const x = Math.min(width - half, Math.max(half, at.x))
    el.style.transform = `translate(${x.toFixed(1)}px, ${(at.y + drop).toFixed(1)}px) translate(-50%, 0)`
  }
}

/** Names are not cut shorter than this. It has to fit "defending". */
const NARROWEST_TAG = 80

/** Keeps labels off each other where the table is small: first by cutting names short, then by moving labels down. */
function spaceLabels(): void {
  const measure = () => {
    for (const label of following) label.half = label.el.offsetWidth / 2 + 4
    followView()
    return following.map(({ el }) => el.getBoundingClientRect())
  }
  const level = (a: DOMRect, b: DOMRect) => a.top < b.bottom && b.top < a.bottom
  const boxes = measure()
  following.forEach(({ el }, i) => {
    const box = boxes[i]!
    if (!el.classList.contains('seat')) return
    // Each is centred on its seat, so two tags no wider than the distance between them can't touch.
    const gaps = boxes.filter((b) => b !== box && level(b, box)).map((b) => Math.abs(b.left + b.right - box.left - box.right) / 2)
    if (gaps.length > 0) el.style.setProperty('--room', `${Math.max(NARROWEST_TAG, Math.min(...gaps) - 2).toFixed(0)}px`)
  })
  const placed: DOMRect[] = []
  const cut = measure()
  for (const i of [...cut.keys()].sort((a, b) => cut[a]!.top - cut[b]!.top)) {
    const box = cut[i]!
    const { top } = box
    for (const other of placed.sort((a, b) => a.top - b.top)) {
      if (level(box, other) && box.left < other.right && other.left < box.right) box.y = other.bottom + 2
    }
    following[i]!.drop = box.top - top
    placed.push(box)
  }
  followView()
}

/** Puts these labels on the table, instead of what was there. */
export function showLabels(tags: Tag[]): void {
  following = tags.map((tag) => ({ ...tag, half: 0, drop: 0 }))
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
