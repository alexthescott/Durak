import { cryptoRandomInt, strength, suitOf } from './cards'
import type { Card, RandomInt } from './cards'
import { tableRanks, trumpOf, unbeaten } from './game'
import type { Action } from './game'
import { optionsFor } from './view'
import type { GameView, Options } from './view'

/** How well the computer plays, weakest first. */
export const LEVELS = { beginner: 'Beginner', easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const
export type Level = keyof typeof LEVELS
export const LEVEL_IDS = Object.keys(LEVELS) as Level[]
export const asLevel = (value: unknown): Level => LEVEL_IDS.find((id) => id === value) ?? 'medium'

/** How long the computer thinks before each move. */
export const SPEEDS = { fast: 'Fast', medium: 'Medium', slow: 'Slow' } as const
export type Speed = keyof typeof SPEEDS
export const SPEED_IDS = Object.keys(SPEEDS) as Speed[]
export const asSpeed = (value: unknown): Speed => SPEED_IDS.find((id) => id === value) ?? 'medium'

/**
 * Computers have fixed habits, so near the end they can hand the same cards round in circles. After
 * this many bouts in a row that only moved cards between hands, they start to vary their play.
 */
const STALEMATE = 8
const STALEMATE_SLIPS = 25

/** Out of 100 moves, how many are made without thinking. */
const SLIPS: Record<Level, number> = { beginner: 60, easy: 30, medium: 12, hard: 0 }

/**
 * Picks a move for a computer player, or null if there is nothing to do. Weaker levels play like
 * the strongest one, except that now and then they slip up. Half of a defender's slips are picking
 * up cards they may well have been able to beat. The rest are any legal move at random, such as
 * wasting a trump or missing a chance to add a card.
 */
export function botMove(view: GameView, id: string, level: Level = 'hard', random: RandomInt = cryptoRandomInt): Action | null {
  const slips = (view.takes ?? 0) < STALEMATE ? SLIPS[level] : Math.max(SLIPS[level], STALEMATE_SLIPS)
  if (random(100) < slips) {
    const options = optionsFor(view, id)
    if (options.canTake && random(2) === 0) return { type: 'take', bout: view.bout }
    const moves = legalMoves(view, options)
    return moves.length > 0 ? moves[random(moves.length)]! : null
  }
  return bestMove(view, id)
}

/** Every move `options` allows. */
export function legalMoves(view: GameView, options: Options): Action[] {
  const { bout, defender } = view
  const out: Action[] = [...options.attacks].map((card) => ({ type: 'attack', bout, card, defender }))
  for (const [card, targets] of options.defences) for (const target of targets) out.push({ type: 'defend', bout, card, target })
  for (const [card, seats] of options.bounces) for (const to of seats) out.push({ type: 'bounce', bout, card, to })
  if (options.canTake) out.push({ type: 'take', bout })
  if (options.canDone) out.push({ type: 'done', bout, ranks: tableRanks(view.table).size, defender })
  if (options.canSwap) out.push({ type: 'swap' })
  return out
}

/**
 * Picks a move using only what a human in that seat could see, or null if there is nothing to do.
 * Plays its cheapest legal card and holds trumps back until the deck runs out. Bouncing can cost
 * the next attack, so it only does that to save a trump or to avoid taking.
 */
function bestMove(view: GameView, id: string): Action | null {
  const options = optionsFor(view, id)
  const { bout } = view
  // Every other trump is better than the two. Adding a card to a table being taken can't wait, though.
  if (options.canSwap && !view.taking) return { type: 'swap' }
  const trump = trumpOf(view)
  const cheapest = (cards: Iterable<Card>): Card | undefined =>
    [...cards].sort((a, b) => strength(a, trump) - strength(b, trump))[0]

  if (options.role === 'defend') {
    if (!options.canTake) return null
    // Answer the hardest attack first: if it can't be beaten, don't waste cards on the others.
    const target = unbeaten(view.table)
      .map((p) => p.attack)
      .sort((a, b) => strength(b, trump) - strength(a, trump))[0]!
    const card = cheapest([...options.defences].filter(([, t]) => t.includes(target)).map(([c]) => c))
    // In the final duel, two computers bouncing by fixed habits can pass the same cards back and forth forever.
    const duel = view.deck === 0 && view.players.filter((p) => p.cards > 0).length === 2
    const bouncer = duel ? undefined : cheapest(options.bounces.keys())
    if (bouncer && (!card || (suitOf(card) === trump && suitOf(bouncer) !== trump))) {
      // Whoever is closest to getting out.
      const cardsOf = (seat: string) => view.players.find((p) => p.id === seat)!.cards
      const to = [...options.bounces.get(bouncer)!].sort((a, b) => cardsOf(a) - cardsOf(b))[0]!
      return { type: 'bounce', bout, card: bouncer, to }
    }
    return card ? { type: 'defend', bout, card, target } : { type: 'take', bout }
  }

  if (options.role === 'attack') {
    const opening = view.table.length === 0
    const card = cheapest(
      [...options.attacks].filter((c) => opening || view.deck === 0 || suitOf(c) !== trump),
    )
    if (card) return { type: 'attack', bout, card, defender: view.defender }
    if (options.canDone) return { type: 'done', bout, ranks: tableRanks(view.table).size, defender: view.defender }
  }
  return null
}
