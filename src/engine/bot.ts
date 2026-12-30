import { cryptoRandomInt } from './cards'
import type { RandomInt } from './cards'
import { expertMove } from './expert'
import type { Effort, Memory } from './expert'
import type { Action } from './game'
import { hardMove, legalMoves } from './moves'
import { optionsFor } from './view'
import type { GameView } from './view'

/** How well the computer plays, weakest first. */
export const LEVELS = { beginner: 'Beginner', easy: 'Easy', medium: 'Medium', hard: 'Hard', expert: 'Expert' } as const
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
const SLIPS: Record<Level, number> = { beginner: 60, easy: 30, medium: 12, hard: 0, expert: 0 }

/**
 * Picks a move for a computer player, or null if there is nothing to do. Weaker levels play like
 * the strongest one, except that now and then they slip up. Half of a defender's slips are picking
 * up cards they may well have been able to beat. The rest are any legal move at random, such as
 * wasting a trump or missing a chance to add a card. But nobody begins to beat a table by mistake and
 * then gives up on it, because people don't play like that. The Expert also needs to be told what it remembers.
 */
export function botMove(
  view: GameView, id: string, level: Level = 'hard', random: RandomInt = cryptoRandomInt, memory?: Memory, effort?: Partial<Effort>,
): Action | null {
  const slips = (view.takes ?? 0) < STALEMATE ? SLIPS[level] : Math.max(SLIPS[level], STALEMATE_SLIPS)
  if (random(100) < slips) {
    const options = optionsFor(view, id)
    const begun = view.table.some((p) => p.defence)
    if (options.canTake && !begun && random(2) === 0) return { type: 'take', bout: view.bout }
    if (!options.canTake || !begun) {
      const moves = legalMoves(view, options).filter((m) => m.type !== 'defend' || !regrets(view, id, m))
      return moves.length > 0 ? moves[random(moves.length)]! : null
    }
  }
  return level === 'expert' && memory ? expertMove(view, id, memory, random, effort) : hardMove(view, id)
}

/** Whether they would take the table right after beating this one card. */
function regrets(view: GameView, id: string, { card, target }: Extract<Action, { type: 'defend' }>): boolean {
  const after: GameView = {
    ...view,
    hand: view.hand.filter((c) => c !== card),
    table: view.table.map((p) => (p.attack === target ? { ...p, defence: card } : p)),
    players: view.players.map((p) => (p.id === id ? { ...p, cards: p.cards - 1 } : p)),
  }
  return hardMove(after, id)?.type === 'take'
}
