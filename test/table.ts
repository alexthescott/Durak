/** Setting up games and playing them, for the tests of the rules and of the computer players. */
import { expect } from 'vitest'
import { fullDeck } from '../src/engine/cards'
import type { Card, RandomInt } from '../src/engine/cards'
import { endTake, play, tableRanks } from '../src/engine/game'
import type { Action, Game } from '../src/engine/game'
import { optionsFor, viewFor } from '../src/engine/view'

/** Small seeded generator so failures can be replayed. */
export function seeded(seed: number): RandomInt {
  let s = seed >>> 0
  return (n) => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
}

/** Seats a, b, c... clockwise. `a` attacks `b`. Trump is hearts. */
export function setup(hands: Card[][], deck: Card[] = []): Game {
  return {
    trumpCard: 'Hearts2',
    deck,
    discard: [],
    players: hands.map((hand, i) => ({ id: 'abcdef'[i]!, hand, done: false })),
    bout: 1,
    attacker: 'a',
    defender: 'b',
    table: [],
    finished: [],
  }
}
export const attack = (card: Card, bout = 1, defender = 'b'): Action => ({ type: 'attack', bout, card, defender })
export const bounce = (card: Card, to: string, bout = 1): Action => ({ type: 'bounce', bout, card, to })
export const defend = (card: Card, target: Card, bout = 1): Action => ({ type: 'defend', bout, card, target })
export const take = (bout = 1): Action => ({ type: 'take', bout })
export const done = (g: Game): Action => ({ type: 'done', bout: g.bout, ranks: tableRanks(g.table).size, defender: g.defender })
/** Plays the moves in order. When someone takes, time runs out before anyone adds a card. */
export const run = (g: Game, ...moves: [string, Action | ((g: Game) => Action)][]): Game =>
  moves.reduce((s, [id, a]) => endTake(play(s, id, typeof a === 'function' ? a(s) : a)), g)
export const seenBy = (g: Game, id: string) => optionsFor(viewFor(g, id), id)
export const hand = (g: Game, id: string) => g.players.find((p) => p.id === id)!.hand

const DECK = fullDeck().sort().join(' ')
/** Every card is somewhere, once. Compared as text, because this runs after every move of whole games. */
export function checkInvariants(g: Game): void {
  const all = [...g.deck, ...g.discard, ...g.players.flatMap((p) => p.hand)]
  for (const p of g.table) all.push(p.attack, ...(p.defence ? [p.defence] : []))
  expect(all.sort().join(' ')).toBe(DECK)
}
