/** The moves there are, and how the Hard computer picks one. The Expert imagines everyone playing like it. */
import { tableRanks } from './game'
import type { Action } from './game'
import { Mind, NO_MOVE, actionOf } from './mind'
import type { GameView, Options } from './view'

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

const head = new Mind()

/**
 * Picks a move using only what a human in that seat could see, or null if there is nothing to do. It
 * weighs up the whole table before it plays the first card, so it doesn't spend good cards on a defence it
 * can't finish, and takes the table when beating it would cost more than it is worth.
 */
export function hardMove(view: GameView, id: string): Action | null {
  const seat = view.players.findIndex((p) => p.id === id)
  if (view.over || seat < 0) return null
  const move = head.see(view, id).habit(seat)
  return move === NO_MOVE ? null : actionOf(move, view)
}
