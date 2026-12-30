/** Where the arrow keys go during a game, and which letters do what. Everything here is an id of a button. */
import type { Card } from '../engine/cards'

/** The letters that press a button, by the id of that button. */
export const LETTERS = { take: 'T', done: 'D', swap: 'S', forward: 'F' } as const
/** Bounces the lifted card. There can be a button for each neighbour, so this has no single one. */
export const BOUNCE = 'B'

/** What can be reached, from the top of the screen to the bottom. Your hand comes last. */
export interface Rows {
  buttons: string[]
  /** The ways to play the card that was chosen, if it has more than one. */
  ways: string[]
  hand: string[]
}

/**
 * Where an arrow key goes from `at`, or null if it isn't one or there is nowhere to go. `home` is
 * where your place in the hand is, and `fresh` the cards to begin at when you have none yet.
 */
export function step(key: string, at: string | null, { buttons, ways, hand }: Rows, home?: string, fresh: string[] = hand): string | null {
  const rows = [buttons, ways, hand].filter((row) => row.length > 0)
  const inHand = home !== undefined && hand.includes(home) ? home : (key === 'ArrowLeft' ? fresh.at(-1) : fresh[0]) ?? hand[0]
  const first = (row: string[] | undefined): string | null => (row === hand ? inHand : row?.[0]) ?? null
  const y = rows.findIndex((row) => at !== null && row.includes(at))
  const row = rows[y]
  if (key === 'ArrowUp') return first(row ? rows[y - 1] : [...rows].reverse().find((r) => r !== hand))
  if (key === 'ArrowDown') return first(row ? rows[y + 1] : rows.find((r) => r === hand))
  if (key === 'Home' || key === 'End') return (row ?? hand).at(key === 'Home' ? 0 : -1) ?? null
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  // Choosing how to play a card comes before anything else.
  if (!row) return ways[0] ?? first(hand)
  return row.at((row.indexOf(at!) + (key === 'ArrowRight' ? 1 : -1)) % row.length)!
}

/** Your place in the hand once it has changed: the same card, or else the nearest one that is still there. */
export function keepPlace(card: Card | undefined, before: readonly Card[], now: readonly Card[]): Card | undefined {
  if (!card || now.includes(card)) return card
  const at = before.indexOf(card)
  if (at < 0) return undefined
  return [...before.slice(at + 1), ...before.slice(0, at).reverse()].find((c) => now.includes(c))
}

/** The letter on a key. Keyboards for other alphabets, such as Cyrillic, have ours in the same places as in English. */
export function letterOf({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (/^[a-z]$/i.test(key)) return key.toUpperCase()
  return /^\p{L}$/u.test(key) ? /^Key([A-Z])$/.exec(code)?.[1] ?? '' : ''
}
