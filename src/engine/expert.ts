/**
 * The Expert remembers every card it has seen. It deals out the ones it hasn't seen in ways that fit
 * what it knows, plays each of those games to the end in its head, and picks the move after which it
 * was the fool least often. Once the deck is gone and two players are left, there is nothing more to
 * guess, so it looks ahead move by move instead.
 *
 * It never looks at anything a person with a perfect memory at that seat would not know.
 */
import { fullDeck, shuffle } from './cards'
import type { Card, RandomInt } from './cards'
import type { Action, Game } from './game'
import { Mind, actionOf } from './mind'
import type { Move } from './mind'
import { hardMove } from './moves'
import type { GameView } from './view'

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
const EFFORT: Effort = { games: 150, positions: 5000, time: 90 }

/** How many moves to play out before calling it a stalemate, which counts as half lost. */
const LONGEST_GAME = 400

export function expertMove(view: GameView, id: string, memory: Memory, random: RandomInt, effort: Partial<Effort> = {}): Action | null {
  const { games, positions, time } = { ...EFFORT, ...effort }
  const habit = hardMove(view, id)
  if (!habit || habit.type === 'swap') return habit
  const until = performance.now() + time
  const seat = view.players.findIndex((p) => p.id === id)
  const now = new Mind()
  if (isDuel(view)) {
    const game = imagine(view, id, memory, random)
    // Whoever attacks loses nothing by waiting for the answer to the cards already there.
    return now.read(game).toMove() === seat ? actionOf(lookAhead(now, seat, positions, until), game) : null
  }
  // What there is to choose from is the same however the other cards are dealt.
  let game = imagine(view, id, memory, () => 0)
  const moves = now.read(game).choices(seat)
  if (moves.length < 2) return habit

  const lost = moves.map(() => 0)
  /** How often a move and the habit ended differently on the same deal. */
  const differed = moves.map(() => 0)
  let left = moves.map((_, m) => m)
  const next = new Mind()
  for (let i = 1; i <= games && left.length > 1 && (i <= 4 || performance.now() < until); i++) {
    // Every move is tried on the same deal, so luck with the cards doesn't decide between them.
    now.read((game = imagine(view, id, memory, random)))
    let byHabit = 0
    for (const m of left) {
      next.copy(now).play(seat, moves[m]!)
      const fool = next.playOut(seat, LONGEST_GAME)
      if (m === 0) byHabit = fool
      lost[m]! += fool
      differed[m]! += (fool - byHabit) ** 2
    }
    if (i % ROUND === 0) left = stillInIt(left, lost, i)
  }
  const best = left.reduce((a, b) => (lost[b]! < lost[a]! ? b : a))
  // A few games more or less can be luck. Then the habit is the better guess, and doesn't change from one card to the next.
  const luck = left[0] === 0 && lost[0]! - lost[best]! < Math.sqrt(differed[best]!)
  return actionOf(moves[luck ? 0 : best]!, game)
}

/** After this many games, the moves that are clearly worse are dropped, which leaves more time for the others. */
const ROUND = 16

/** The habit stays for longer, because everything is compared with it. */
function stillInIt(moves: number[], lost: readonly number[], games: number): number[] {
  const least = Math.min(...moves.map((m) => lost[m]!))
  const chance = Math.min(0.5, Math.max(0.05, least / games))
  const spread = 2.2 * Math.sqrt(2 * chance * (1 - chance) * games)
  return moves.filter((m) => lost[m]! - least < (m === 0 ? 2 * spread : spread))
}

const isDuel = (view: GameView): boolean => view.deck === 0 && view.players.filter((p) => p.cards > 0).length === 2

/** A whole game that this player could be in, with the cards they haven't seen dealt out at random. */
export function imagine(view: GameView, id: string, { gone, known }: Memory, random: RandomInt): Game {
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

// --- The final duel -----------------------------------------------------------------------------

class OutOfTime extends Error {}

/** Looks one move further each time, until the end of the game or of its patience. */
function lookAhead(game: Mind, me: number, positions: number, until: number): Move {
  let left = positions
  let best: Move | undefined
  /** What would work if the other player played like Hard. */
  let hope: Move | undefined
  /** One position for each move further, used again and again. */
  const line: Mind[] = []
  const after = (at: Mind, seat: number, move: Move, step: number): Mind => {
    const next = (line[step] ??= new Mind()).copy(at)
    next.play(seat, move)
    return next
  }
  /** How good the position is for `me`: 1 if they can get out, -1 if they are the fool. */
  const value = (at: Mind, depth: number, alpha: number, beta: number, step: number): number => {
    if (at.over) return at.durak < 0 ? 0 : at.durak === me ? -1 : 1
    if (left-- <= 0 || (left % 64 === 0 && performance.now() > until)) throw new OutOfTime()
    if (depth === 0) return 0.9 * (1 - 2 * at.playOut(me, LONGEST_GAME))
    const mover = at.toMove()
    const mine = mover === me
    let found = mine ? -Infinity : Infinity
    for (const move of at.choices(mover)) {
      const v = value(after(at, mover, move, step), depth - 1, alpha, beta, step + 1)
      if (mine) alpha = Math.max(alpha, (found = Math.max(found, v)))
      else beta = Math.min(beta, (found = Math.min(found, v)))
      if (alpha >= beta) break
    }
    return found
  }
  let moves = game.choices(me)
  try {
    for (let depth = 0; depth < 60; depth++) {
      let alpha = -Infinity
      for (const move of moves) {
        const v = value(after(game, me, move, 0), depth, alpha, Infinity, 1)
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
