import { beats, rankOf, suitOf } from './cards'
import type { Card, Suit } from './cards'
import { bounceTargets, roomForAttacks, tableRanks, unbeaten } from './game'
import type { BoutResult, Game, TablePair } from './game'

export interface PlayerView {
  id: string
  cards: number
  done: boolean
}

/** What one person is allowed to know about the game. Other hands are only counts. */
export interface GameView {
  trumpCard: Card
  deck: number
  discard: number
  players: PlayerView[]
  bout: number
  attacker: string
  defender: string
  table: TablePair[]
  finished: string[]
  last?: BoutResult
  over?: { durak: string | null }
  hand: Card[]
}

/** The game as `id` sees it. Someone without a seat gets an empty hand and can only watch. */
export function viewFor(game: Game, id: string): GameView {
  return {
    trumpCard: game.trumpCard,
    deck: game.deck.length,
    discard: game.discard.length,
    players: game.players.map((p) => ({ id: p.id, cards: p.hand.length, done: p.done })),
    bout: game.bout,
    attacker: game.attacker,
    defender: game.defender,
    table: game.table,
    finished: game.finished,
    ...(game.last && { last: game.last }),
    ...(game.over && { over: game.over }),
    hand: game.players.find((p) => p.id === id)?.hand ?? [],
  }
}

export interface Options {
  role: 'attack' | 'defend' | 'watch'
  /** Cards that can be played now. For the defender, mapped to the attacks each one beats. */
  attacks: Set<Card>
  defences: Map<Card, Card[]>
  /** Cards that can bounce the attack, mapped to the players it can go to, left neighbour first. */
  bounces: Map<Card, string[]>
  canTake: boolean
  canDone: boolean
}

/** Everything `id` may legally do, worked out from their view alone. */
export function optionsFor(view: GameView, id: string): Options {
  const out: Options = {
    role: 'watch', attacks: new Set(), defences: new Map(), bounces: new Map(), canTake: false, canDone: false,
  }
  const me = view.players.find((p) => p.id === id)
  if (!me || view.over || view.hand.length === 0) return out
  const open = unbeaten(view.table)

  if (id === view.defender) {
    out.role = 'defend'
    out.canTake = open.length > 0
    const trump: Suit = suitOf(view.trumpCard)
    const ranks = tableRanks(view.table)
    const neighbours = bounceTargets(view.players, id, view.table)
    for (const card of view.hand) {
      const targets = open.filter((p) => beats(card, p.attack, trump)).map((p) => p.attack)
      if (targets.length > 0) out.defences.set(card, targets)
      if (neighbours.length > 0 && ranks.has(rankOf(card))) out.bounces.set(card, neighbours)
    }
    return out
  }

  out.role = 'attack'
  out.canDone = view.table.length > 0 && !me.done
  const defenderCards = view.players.find((p) => p.id === view.defender)!.cards
  if (roomForAttacks(view.table, defenderCards) < 1) return out
  if (view.table.length === 0) {
    if (id === view.attacker) out.attacks = new Set(view.hand)
  } else {
    const ranks = tableRanks(view.table)
    out.attacks = new Set(view.hand.filter((c) => ranks.has(rankOf(c))))
  }
  return out
}
