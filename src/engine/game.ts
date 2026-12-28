/**
 * Siege durak, following the house rules in the README. Pure game logic: no DOM, no network.
 *
 * Play is divided into bouts. In each bout one player opens the attack against the player on
 * their left, anyone else may pile on cards of ranks already on the table, and the bout ends
 * when the defender takes the table or every attack is beaten and nobody wants to add more.
 * A defender who hasn't beaten anything yet may instead bounce the attack to a neighbour by
 * adding a card of the same rank, but then can't be the one to open the very next bout, unless that
 * would hand it to whoever just took the table.
 */
import { beats, fullDeck, rankOf, shuffle, sortHand, strength, suitOf } from './cards'
import type { Card, RandomInt, Suit } from './cards'

export const HAND_SIZE = 6
export const MIN_PLAYERS = 2
export const MAX_PLAYERS = 6

export interface Player {
  id: string
  hand: Card[]
  /** Has said they will add nothing more to the current bout. */
  done: boolean
}

export interface TablePair {
  attack: Card
  by: string
  /** Set when this card was played to bounce the attack: who had to defend from then on. */
  bouncedTo?: string
  /** Set when that bounce went to the right, against the order of play. Never set with two players left. */
  bouncedRight?: true
  defence?: Card
}

/** How the previous bout ended, so clients can animate and describe it. */
export interface BoutResult {
  kind: 'beaten' | 'taken'
  defender: string
  /** Who played the first card, even if the attack was bounced after that. They drew first. */
  opener: string
  cards: Card[]
  /** Players who would have attacked next, but were passed over for bouncing in this bout. */
  skipped?: string[]
}

/** What someone got up to in a game, for telling the story of it afterwards. */
export interface Tally {
  /** The most cards they took in one go, and how many altogether. */
  most: number
  taken: number
  /** Every trump that was ever in their hand, once each. */
  trumps: Card[]
  /** How many attacks they beat. */
  beaten: number
  bounces: number
  /** Cards they added to an attack that had already begun. */
  added: number
}

export interface Game {
  trumpCard: Card
  /** Drawn from the end; the face-up trump card is at index 0 and is drawn last. */
  deck: Card[]
  discard: Card[]
  /** Seating order, clockwise. */
  players: Player[]
  bout: number
  /** Whoever opened the bout, or the last to bounce it. */
  attacker: string
  defender: string
  table: TablePair[]
  /** Players who got rid of all their cards, first out first. */
  finished: string[]
  /**
   * The defender has given up, but the others may still add cards. The bout ends once nobody can or
   * wants to, or when whoever keeps the time calls `endTake`. A card added before then clears this:
   * the defender faces something new, so they decide again.
   */
  taking?: true
  /** Set once someone has put the two of trumps under the deck, and which card they took for it. */
  swap?: { by: string; took: Card }
  last?: BoutResult
  /**
   * How many bouts in a row have only moved cards from hand to hand: the table was taken and nobody
   * drew. A position can only come round again that way, since anything else uses up cards for good.
   * Missing means none.
   */
  takes?: number
  /**
   * Cards everyone has seen go into someone's hand, and not come out again. Missing in games saved
   * before this was kept. Only the Expert gets to use it: people have to remember for themselves.
   */
  known?: Record<string, Card[]>
  /** By player, from the first card on. Missing in games saved before this was kept. */
  tally?: Record<string, Tally>
  /** Set when the game ends. `durak` is null if nobody has cards left, or only someone who has just beaten the final attack. */
  over?: { durak: string | null }
}

/**
 * Every action names the bout it was meant for, so an action that crosses paths with the end
 * of a bout is rejected instead of being applied to the next one. Adding cards, or declining to,
 * also names the defender, because a bounce can change who that is in the middle of a bout.
 */
export type Action =
  | { type: 'attack'; bout: number; card: Card; defender: string }
  | { type: 'defend'; bout: number; card: Card; target: Card }
  | { type: 'bounce'; bout: number; card: Card; to: string }
  | { type: 'take'; bout: number }
  /** `ranks` is how many ranks the player could see; if a new one was played meanwhile, ask again. */
  | { type: 'done'; bout: number; ranks: number; defender: string }
  /** Trades the two of trumps for the trump card under the deck. Allowed at any time, so it does not name a bout. */
  | { type: 'swap' }

export class IllegalMove extends Error {}

export const trumpOf = (game: Pick<Game, 'trumpCard'>): Suit => suitOf(game.trumpCard)

/** The card that can be traded for the trump card under the deck, for as long as there is a deck. */
export const swapCard = (game: Pick<Game, 'trumpCard'>): Card => `${trumpOf(game)}2`

export function tableRanks(table: readonly TablePair[]): Set<number> {
  return new Set(table.flatMap((p) => (p.defence ? [p.attack, p.defence] : [p.attack])).map(rankOf))
}

export const unbeaten = (table: readonly TablePair[]): TablePair[] => table.filter((p) => !p.defence)

/** How many more attack cards the defender can be made to face. */
export const roomForAttacks = (table: readonly TablePair[], defenderCards: number): number =>
  defenderCards - unbeaten(table).length

/**
 * Who `from` could bounce the attack to, left neighbour first. Players without cards are passed
 * over, and a neighbour with too few cards to answer the whole attack can't be chosen.
 */
export function bounceTargets(
  seats: readonly { id: string; cards: number }[],
  from: string,
  table: readonly TablePair[],
): string[] {
  if (table.length === 0 || table.some((p) => p.defence)) return []
  const at = seats.findIndex((p) => p.id === from)
  const others = [...seats.slice(at + 1), ...seats.slice(0, at)].filter((p) => p.cards > 0)
  const neighbours = others.length > 1 ? [others[0]!, others.at(-1)!] : others
  return neighbours.filter((p) => p.cards > table.length).map((p) => p.id)
}

/** A game that can be changed without changing `game`. Much quicker than `structuredClone`, because it only copies what `play` changes in place. */
const copy = (game: Game): Game => ({
  ...game,
  deck: [...game.deck],
  discard: [...game.discard],
  players: game.players.map((p) => ({ ...p, hand: [...p.hand] })),
  table: game.table.map((p) => ({ ...p })),
  finished: [...game.finished],
  known: { ...game.known },
  ...(game.tally && { tally: { ...game.tally } }),
})

/** Notes which trumps are among the cards that just came into someone's hand. */
const countTrumps = (game: Game, id: string, cards: readonly Card[]): void =>
  count(game, id, ({ trumps }) => ({ trumps: [...trumps, ...cards.filter((c) => suitOf(c) === trumpOf(game) && !trumps.includes(c))] }))

/** Notes that everyone saw these cards go to someone. */
const reveal = (game: Game, id: string, cards: readonly Card[]): void => {
  game.known = { ...game.known, [id]: [...(game.known?.[id] ?? []), ...cards] }
}
const forget = (game: Game, id: string, card: Card): void => {
  if (game.known?.[id]?.includes(card)) game.known[id] = game.known[id]!.filter((c) => c !== card)
}

const count = (game: Game, id: string, change: (soFar: Tally) => Partial<Tally>): void => {
  const soFar = game.tally?.[id]
  // Counting from halfway would tell a different story.
  if (soFar) game.tally = { ...game.tally, [id]: { ...soFar, ...change(soFar) } }
}

export function newGame(ids: readonly string[], random: RandomInt): Game {
  if (ids.length < MIN_PLAYERS || ids.length > MAX_PLAYERS) {
    throw new Error(`Durak needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players`)
  }
  const deck = shuffle(fullDeck(), random)
  const trumpCard = deck[0]!
  const trump = suitOf(trumpCard)
  const players = ids.map((id): Player => ({ id, hand: [], done: false }))
  for (let i = 0; i < HAND_SIZE; i++) for (const p of players) p.hand.push(deck.pop()!)
  for (const p of players) p.hand = sortHand(p.hand, trump)

  // Lowest card opens. Plain cards count as lower than trumps, and ties are broken at random.
  const lowest = Math.min(...players.map((p) => strength(p.hand[0]!, trump)))
  const openers = players.filter((p) => strength(p.hand[0]!, trump) === lowest)
  const attacker = openers[random(openers.length)]!.id

  const game: Game = {
    trumpCard,
    deck,
    discard: [],
    players,
    bout: 1,
    attacker,
    defender: '',
    table: [],
    finished: [],
    tally: Object.fromEntries(players.map((p) => [p.id, { most: 0, taken: 0, trumps: p.hand.filter((c) => suitOf(c) === trump), beaten: 0, bounces: 0, added: 0 }])),
  }
  game.defender = nextWithCards(game, attacker)
  return game
}

function player(game: Game, id: string): Player {
  const found = game.players.find((p) => p.id === id)
  if (!found) throw new IllegalMove('You are not in this game')
  return found
}

/** The next player clockwise from `id` who still holds cards. */
function nextWithCards(game: Game, id: string): string {
  const start = game.players.findIndex((p) => p.id === id)
  for (let i = 1; i <= game.players.length; i++) {
    const p = game.players[(start + i) % game.players.length]!
    if (p.hand.length > 0) return p.id
  }
  throw new Error('Nobody has cards')
}

/** Returns the game after `action`, or throws IllegalMove. The input is never modified. */
export function play(before: Game, id: string, action: Action): Game {
  const game = copy(before)
  if (game.over) throw new IllegalMove('The game is over')
  const me = player(game, id)
  if (action.type === 'swap') {
    swapTrump(game, me)
    return game
  }
  if (action.bout !== game.bout) throw new IllegalMove('That round just ended')
  const defender = player(game, game.defender)
  const trump = trumpOf(game)
  if (game.taking && id === game.defender) throw new IllegalMove('You are already taking the cards')

  switch (action.type) {
    case 'attack': {
      if (id === game.defender) throw new IllegalMove('You are defending')
      if (action.defender !== game.defender) throw new IllegalMove('The attack was just bounced')
      requireCard(me, action.card)
      if (game.table.length === 0) {
        if (id !== game.attacker) throw new IllegalMove('Wait for the first attack')
      } else if (!tableRanks(game.table).has(rankOf(action.card))) {
        throw new IllegalMove('You can only add ranks already on the table')
      }
      if (roomForAttacks(game.table, defender.hand.length) < 1) {
        throw new IllegalMove('The defender has no more cards to answer with')
      }
      discardFromHand(game, me, action.card)
      const newRank = !tableRanks(game.table).has(rankOf(action.card))
      if (game.table.length > 0) count(game, id, ({ added }) => ({ added: added + 1 }))
      game.table.push({ attack: action.card, by: id })
      if (newRank) reopen(game)
      me.done = false
      // A new card gives the defender the choice between defending and taking again.
      delete game.taking
      break
    }
    case 'defend': {
      if (id !== game.defender) throw new IllegalMove('You are not defending')
      requireCard(me, action.card)
      const pair = game.table.find((p) => p.attack === action.target)
      if (!pair || pair.defence) throw new IllegalMove('That attack is already beaten')
      if (!beats(action.card, pair.attack, trump)) throw new IllegalMove('That card does not beat it')
      const newRank = !tableRanks(game.table).has(rankOf(action.card))
      discardFromHand(game, me, action.card)
      pair.defence = action.card
      count(game, id, ({ beaten }) => ({ beaten: beaten + 1 }))
      if (newRank) reopen(game)
      break
    }
    case 'bounce': {
      if (id !== game.defender) throw new IllegalMove('You are not defending')
      requireCard(me, action.card)
      if (game.table.length === 0) throw new IllegalMove('Nobody has attacked yet')
      if (game.table.some((p) => p.defence)) throw new IllegalMove('You have already started defending')
      if (!tableRanks(game.table).has(rankOf(action.card))) {
        throw new IllegalMove('You can only bounce with a card of the same rank')
      }
      const seats = game.players.map((p) => ({ id: p.id, cards: p.hand.length }))
      if (!bounceTargets(seats, id, game.table).includes(action.to)) {
        throw new IllegalMove('You cannot bounce the attack to them')
      }
      discardFromHand(game, me, action.card)
      const pair: TablePair = { attack: action.card, by: id, bouncedTo: action.to }
      if (nextWithCards(game, id) !== action.to) pair.bouncedRight = true
      game.table.push(pair)
      count(game, id, ({ bounces }) => ({ bounces: bounces + 1 }))
      game.attacker = id
      game.defender = action.to
      // Adding cards against someone else is a new decision.
      reopen(game)
      return game
    }
    case 'take': {
      if (id !== game.defender) throw new IllegalMove('You are not defending')
      if (unbeaten(game.table).length === 0) throw new IllegalMove('There is nothing to take')
      game.taking = true
      break
    }
    case 'done': {
      if (id === game.defender) throw new IllegalMove('You are defending')
      if (game.table.length === 0) throw new IllegalMove('Nobody has attacked yet')
      if (action.defender !== game.defender) throw new IllegalMove('The attack was just bounced')
      if (action.ranks !== tableRanks(game.table).size) throw new IllegalMove('A new card was just played')
      me.done = true
      break
    }
    default:
      // Actions arrive over the network, so `type` can be anything.
      throw new IllegalMove('Unknown move')
  }

  // Counts everyone with cards who hasn't passed, even without a card that fits. Ending early because nobody has
  // one would reveal what they hold.
  const canAdd = game.players.some((p) => p.id !== game.defender && p.hand.length > 0 && !p.done)
  if (game.taking) {
    if (!canAdd || roomForAttacks(game.table, defender.hand.length) < 1) endBout(game, 'taken')
  } else if (unbeaten(game.table).length === 0) {
    if (!canAdd || defender.hand.length === 0) endBout(game, 'beaten')
  }
  return game
}

/** Time is up for adding cards to a table that is being taken. The input is never modified. */
export function endTake(before: Game): Game {
  const game = copy(before)
  if (game.taking) endBout(game, 'taken')
  return game
}

function swapTrump(game: Game, me: Player): void {
  const two = swapCard(game)
  requireCard(me, two)
  if (game.deck.length === 0) throw new IllegalMove('The trump card has already been drawn')
  const took = game.trumpCard
  me.hand = sortHand([...me.hand.filter((c) => c !== two), took], trumpOf(game))
  game.trumpCard = game.deck[0] = two
  game.swap = { by: me.id, took }
  forget(game, me.id, two)
  countTrumps(game, me.id, [took])
  reveal(game, me.id, [took])
}

function requireCard(p: Player, card: Card): void {
  if (!p.hand.includes(card)) throw new IllegalMove('You do not have that card')
}

function discardFromHand(game: Game, p: Player, card: Card): void {
  p.hand = p.hand.filter((c) => c !== card)
  forget(game, p.id, card)
  markFinished(game, p)
}

/** With no deck left to draw from, an empty hand is final. */
function markFinished(game: Game, p: Player): void {
  if (p.hand.length === 0 && game.deck.length === 0 && !game.finished.includes(p.id)) game.finished.push(p.id)
}

/** A new rank gives everyone a fresh chance to add cards. */
function reopen(game: Game): void {
  for (const p of game.players) p.done = false
}

function endBout(game: Game, kind: BoutResult['kind']): void {
  const cards = game.table.flatMap((p) => (p.defence ? [p.attack, p.defence] : [p.attack]))
  const defender = player(game, game.defender)
  const sentBack = game.table.filter((p) => p.bouncedTo).at(-1)?.bouncedRight === true
  const bouncers = new Set(game.table.filter((p) => p.bouncedTo).map((p) => p.by))
  if (kind === 'taken') {
    defender.hand.push(...cards)
    reveal(game, defender.id, cards)
    count(game, defender.id, ({ most, taken }) => ({ most: Math.max(most, cards.length), taken: taken + cards.length }))
    countTrumps(game, defender.id, cards)
  } else game.discard.push(...cards)
  const opener = game.table[0]!.by
  game.last = { kind, defender: defender.id, opener, cards }
  game.table = []
  delete game.taking
  game.bout++
  reopen(game)
  const undrawn = game.deck.length
  drawUp(game, opener)
  game.takes = kind === 'taken' && game.deck.length === undrawn ? (game.takes ?? 0) + 1 : 0

  const trump = trumpOf(game)
  for (const p of game.players) {
    p.hand = sortHand(p.hand, trump)
    // Someone who ran out earlier in the bout may have found the deck already emptied.
    markFinished(game, p)
  }

  const holding = game.players.filter((p) => p.hand.length > 0)
  if (holding.length <= 1) {
    // Beating the final attack saves the defender, however many cards they have left.
    const saved = kind === 'beaten' && holding[0] === defender
    game.over = { durak: saved ? null : holding[0]?.id ?? null }
    return
  }
  // A defender who held attacks next, unless the attack was bounced to them from their left: the
  // turn has already gone past them, so it carries on. (If they bounced too, they are skipped for
  // that below.) One who took misses that turn.
  // Bouncing only matters here: anyone who wasn't about to attack doesn't lose a turn in later bouts.
  const attacksNext = kind === 'beaten' && defender.hand.length > 0 && (!sentBack || bouncers.has(defender.id))
  const due = attacksNext ? defender.id : nextWithCards(game, defender.id)
  let next = due
  let skipped: string[] = []
  while (bouncers.has(next)) {
    skipped.push(next)
    next = nextWithCards(game, next)
    // Taking is the greater penalty, so a skip never hands the attack to whoever took: with two
    // players, a bounce that is taken costs nothing. Nor does it if everyone with cards bounced.
    if (next === due || (kind === 'taken' && next === defender.id)) {
      next = due
      skipped = []
      break
    }
  }
  if (skipped.length > 0) game.last.skipped = skipped
  game.attacker = next
  game.defender = nextWithCards(game, game.attacker)
}

/** Whoever opened the attack draws first, however often it was bounced, then everyone else clockwise. */
function drawUp(game: Game, opener: string): void {
  const start = game.players.findIndex((p) => p.id === opener)
  for (const p of [...game.players.slice(start), ...game.players.slice(0, start)]) {
    while (p.hand.length < HAND_SIZE && game.deck.length > 0) {
      const card = game.deck.pop()!
      p.hand.push(card)
      countTrumps(game, p.id, [card])
      // The last one has been lying face up all along.
      if (game.deck.length === 0) reveal(game, p.id, [card])
    }
  }
}
