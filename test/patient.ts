/**
 * The Expert as it was when it still thought in whole games, with the same `play` and `hardMove` as everyone
 * else. It is slow, but it can't get the rules wrong. The real one has to agree with it on every move.
 */
import { fullDeck, rankOf, shuffle, strength } from '../src/engine/cards'
import type { Card, RandomInt } from '../src/engine/cards'
import { endTake, play, tableRanks, trumpOf, unbeaten } from '../src/engine/game'
import type { Action, Game } from '../src/engine/game'
import { hardMove, legalMoves } from '../src/engine/moves'
import { optionsFor, viewFor } from '../src/engine/view'
import type { GameView } from '../src/engine/view'

/** What someone who has paid attention knows, besides what they can see now. */
export interface Memory {
  /** Every card that has been beaten and put away. */
  gone: readonly Card[]
  /** Cards that were seen going into someone's hand, and are still there. */
  known: Readonly<Record<string, readonly Card[]>>
}
export const memoryOf = (game: Game): Memory => ({ gone: game.discard, known: game.known ?? {} })

export interface Effort {
  /** How many games to play out for each move, at most. */
  games: number
  /** How many positions to look at in the final duel, at most. */
  positions: number
  /** When to settle for the best move so far, in milliseconds. */
  time: number
}
const EFFORT: Effort = { games: 40, positions: 1000, time: 90 }

/** How many moves to play out before calling it a stalemate, which counts as half lost. */
const LONGEST_GAME = 400

export function expertMove(view: GameView, id: string, memory: Memory, random: RandomInt, effort: Partial<Effort> = {}): Action | null {
  const { games, positions, time } = { ...EFFORT, ...effort }
  const habit = hardMove(view, id)
  if (!habit || habit.type === 'swap') return habit
  const until = performance.now() + time
  if (isDuel(view)) {
    const game = imagine(view, id, memory, random)
    // Whoever attacks loses nothing by waiting for the answer to the cards already there.
    if (toMove(game) !== id) return null
    return lookAhead(game, id, positions, until)
  }
  const moves = worthTrying(view, id, habit)
  if (moves.length < 2) return habit

  const lost = moves.map(() => 0)
  const differed = moves.map(() => 0)
  let left = [...moves.keys()]
  for (let i = 1; i <= games && left.length > 1 && (i <= 4 || performance.now() < until); i++) {
    // Every move is tried on the same deal, so luck with the cards doesn't decide between them.
    const game = imagine(view, id, memory, random)
    const ends = new Map(left.map((m) => [m, playOut(play(game, id, moves[m]!), id)]))
    for (const [m, end] of ends) {
      lost[m]! += end
      differed[m]! += (end - (ends.get(0) ?? 0)) ** 2
    }
    if (i % 16 > 0) continue
    const least = Math.min(...left.map((m) => lost[m]!))
    const chance = Math.min(0.5, Math.max(0.05, least / i))
    const spread = 2.2 * Math.sqrt(2 * chance * (1 - chance) * i)
    left = left.filter((m) => lost[m]! - least < (m === 0 ? 2 * spread : spread))
  }
  const best = left.find((m) => lost[m] === Math.min(...left.map((l) => lost[l]!)))!
  return moves[left.includes(0) && lost[0]! - lost[best]! < Math.sqrt(differed[best]!) ? 0 : best]!
}

const isDuel = (view: GameView): boolean => view.deck === 0 && view.players.filter((p) => p.cards > 0).length === 2

/** The moves to choose from, with the one Hard would make first, so that it wins ties. */
function worthTrying(view: GameView, id: string, habit: Action): Action[] {
  const all = legalMoves(view, optionsFor(view, id)).filter((m) => m.type !== 'swap')
  // The hardest attack comes first, as for Hard. Beating another one instead only makes sense with a high card, to fish.
  const trump = trumpOf(view)
  const [hardest] = unbeaten(view.table).map((p) => p.attack).sort((a, b) => strength(b, trump) - strength(a, trump))
  const on = tableRanks(view.table)
  const fishing = unbeaten(view.table).flatMap(({ attack }) =>
    all.filter((m) => m.type === 'defend' && m.target === attack && attack !== hardest && rankOf(m.card) >= 9 && !on.has(rankOf(m.card))))
  const moves = [
    ...all.filter((m) => m.type === 'attack' || (m.type === 'defend' && m.target === hardest)), ...fishing,
    ...all.filter((m) => m.type !== 'attack' && m.type !== 'defend'),
  ]
  const isHabit = (m: Action) => JSON.stringify(m) === JSON.stringify(habit)
  return [habit, ...moves.filter((m) => !isHabit(m))]
}

/** A whole game that this player could be in, with the cards they haven't seen dealt out at random. */
function imagine(view: GameView, id: string, { gone, known }: Memory, random: RandomInt): Game {
  const seen = new Set<Card>([...view.hand, ...gone, ...view.table.flatMap((p) => (p.defence ? [p.attack, p.defence] : [p.attack]))])
  if (view.deck > 0) seen.add(view.trumpCard)
  for (const p of view.players) if (p.id !== id) for (const card of known[p.id] ?? []) seen.add(card)
  const unseen = shuffle(fullDeck().filter((card) => !seen.has(card)), random)
  const players = view.players.map((p) => {
    if (p.id === id) return { id, hand: [...view.hand], done: p.done }
    const hand = [...(known[p.id] ?? [])]
    while (hand.length < p.cards) hand.push(unseen.pop()!)
    return { id: p.id, hand, done: p.done }
  })
  const { trumpCard, bout, attacker, defender, table, finished, taking, takes } = view
  return {
    trumpCard, bout, attacker, defender, table, finished, players,
    deck: view.deck > 0 ? [trumpCard, ...unseen] : [],
    discard: [...gone],
    ...(taking && { taking }),
    ...(takes && { takes }),
  }
}

/** Plays a game to its end with everyone playing like Hard. Returns 1 if `id` ends up the fool, and 0 if not. */
function playOut(game: Game, id: string): number {
  for (let i = 0; i < LONGEST_GAME && !game.over; i++) {
    // Someone who is out can't lose any more.
    if (game.finished.includes(id)) return 0
    let move: Action | null = null
    for (const p of game.players) {
      if (p.hand.length === 0 || !(move = hardMove(viewFor(game, p.id), p.id))) continue
      game = play(game, p.id, move)
      break
    }
    if (move) continue
    if (!game.taking) break
    game = endTake(game)
  }
  if (!game.over) return 0.5
  return game.over.durak === id ? 1 : 0
}

// --- The final duel -----------------------------------------------------------------------------

/** Whose turn it is with two players: the defender answers what is there before the attacker adds more. */
const toMove = (game: Game): string =>
  !game.taking && unbeaten(game.table).length > 0 ? game.defender : game.players.find((p) => p.id !== game.defender && p.hand.length > 0)!.id

class OutOfTime extends Error {}

/** Looks one move further each time, until the end of the game or of its patience. */
function lookAhead(game: Game, id: string, positions: number, until: number): Action {
  let left = positions
  let best: Action | undefined
  /** What would work if the other player played like Hard. */
  let hope: Action | undefined
  /** How good the position is for `id`: 1 if they can get out, -1 if they are the fool. */
  const value = (at: Game, depth: number, alpha: number, beta: number): number => {
    if (at.over) return at.over.durak === null ? 0 : at.over.durak === id ? -1 : 1
    if (left-- <= 0 || (left % 64 === 0 && performance.now() > until)) throw new OutOfTime()
    if (depth === 0) return 0.9 * (1 - 2 * playOut(at, id))
    const mover = toMove(at)
    const mine = mover === id
    let found = mine ? -Infinity : Infinity
    for (const move of choices(at, mover)) {
      const v = value(play(at, mover, move), depth - 1, alpha, beta)
      if (mine) alpha = Math.max(alpha, (found = Math.max(found, v)))
      else beta = Math.min(beta, (found = Math.min(found, v)))
      if (alpha >= beta) break
    }
    return found
  }
  let moves = choices(game, id)
  try {
    for (let depth = 0; depth < 60; depth++) {
      let alpha = -Infinity
      for (const move of moves) {
        const v = value(play(game, id, move), depth, alpha, Infinity)
        if (v > alpha) [alpha, best] = [v, move]
      }
      hope ??= best
      // Lost whatever happens, unless the other player doesn't see it.
      if (alpha === -1) return hope!
      if (alpha === 1) break
      moves = [best!, ...moves.filter((m) => m !== best)]
    }
  } catch (err) {
    if (!(err instanceof OutOfTime)) throw err
  }
  return best ?? moves[0]!
}

function choices(game: Game, id: string): Action[] {
  const view = viewFor(game, id)
  return worthTrying(view, id, hardMove(view, id)!)
}
