/**
 * The game as the Expert plays it in its head: the same rules as game.ts, and the same habits as `hardMove`,
 * on numbers in place of names. The Expert goes through thousands of positions before a single move, and
 * making a new `Game` for each of them took most of its time. A test plays both side by side.
 *
 * Cards are 0 to 51, by suit and then by rank, and players are numbered by seat.
 */
import { SUITS, rankOf, suitOf } from './cards'
import type { Card } from './cards'
import { tableRanks, trumpOf } from './game'
import type { Action, Game } from './game'

const DECK = 52
const SEATS = 6
/** Nothing there: no defence on an attack yet, or nobody it was bounced to. */
const NONE = 255
const HAND_SIZE = 6

/** Which suit and rank a card has, looked up because dividing takes longer. */
const SUIT = Uint8Array.from({ length: DECK }, (_, card) => Math.floor(card / 13))
const RANK = Uint8Array.from({ length: DECK }, (_, card) => card % 13)

const numberOf = (card: Card): number => SUITS.indexOf(suitOf(card)) * 13 + rankOf(card) - 2
const nameOf = (card: number): Card => `${SUITS[SUIT[card]!]!}${RANK[card]! + 2}`
/** Every card by its number and the other way round, worked out once. */
const NAMES = Array.from({ length: DECK }, (_, card) => nameOf(card))
const NUMBERS = new Map(NAMES.map((name) => [name, numberOf(name)]))

/** A move is a kind, a card, and what it is played on or who it goes to, in one number. */
export type Move = number
export const NO_MOVE: Move = 0
const ATTACK = 1
const DEFEND = 2
const BOUNCE = 3
const TAKE = 4
const DONE = 5
const SWAP = 6
const move = (kind: number, card = 0, on = 0): Move => kind | (card << 3) | (on << 9)
const kindOf = (m: Move): number => m & 7
const cardOf = (m: Move): number => (m >> 3) & 63
const onOf = (m: Move): number => m >> 9

export class Mind {
  /** All the lists below, one after the other, so that they are copied in one go. */
  private all = new Uint8Array(SEATS * DECK + 5 * DECK + SEATS)
  private used = 0
  private list = (size: number): Uint8Array => this.all.subarray(this.used, (this.used += size))

  private seats = 0
  private trump = 0
  private deck = this.list(DECK)
  private left = 0
  /** Hands keep their order, because habits settle ties by it. */
  private hands = this.list(SEATS * DECK)
  private held = this.list(SEATS)
  /** One bit for each seat. */
  private done = 0
  private out = 0
  private attacker = 0
  private defender = 0
  private taking = false

  /** The cards on the table, a row for each attack. */
  private pairs = 0
  private open = 0
  private attack = this.list(DECK)
  private defence = this.list(DECK)
  private by = this.list(DECK)
  private bouncedTo = this.list(DECK)
  private bouncedRight = 0
  /** The ranks on the table, one bit for each. */
  private ranks = 0

  over = false
  /** The seat of the fool, or -1 for a draw. Only means something once it is over. */
  durak = -1

  /** Starts from a real game, or one that could be real. */
  read(game: Game): this {
    const seatOf = (id: string) => game.players.findIndex((p) => p.id === id)
    this.seats = game.players.length
    this.trump = SUITS.indexOf(trumpOf(game))
    this.left = game.deck.length
    game.deck.forEach((card, i) => (this.deck[i] = NUMBERS.get(card)!))
    this.done = this.out = 0
    game.players.forEach((p, seat) => {
      this.held[seat] = p.hand.length
      p.hand.forEach((card, i) => (this.hands[seat * DECK + i] = NUMBERS.get(card)!))
      if (p.done) this.done |= 1 << seat
      if (game.finished.includes(p.id)) this.out |= 1 << seat
    })
    this.attacker = seatOf(game.attacker)
    this.defender = seatOf(game.defender)
    this.taking = game.taking === true
    this.pairs = game.table.length
    this.open = this.ranks = this.bouncedRight = 0
    game.table.forEach((p, i) => {
      this.attack[i] = NUMBERS.get(p.attack)!
      this.defence[i] = p.defence ? NUMBERS.get(p.defence)! : NONE
      this.by[i] = seatOf(p.by)
      this.bouncedTo[i] = p.bouncedTo ? seatOf(p.bouncedTo) : NONE
      if (p.bouncedTo) this.bouncedRight = p.bouncedRight ? 1 : 0
      if (!p.defence) this.open++
    })
    for (const rank of tableRanks(game.table)) this.ranks |= 1 << (rank - 2)
    this.over = game.over !== undefined
    this.durak = game.over?.durak ? seatOf(game.over.durak) : -1
    return this
  }

  /** Becomes the same as another. */
  copy(from: Mind): this {
    this.all.set(from.all)
    this.seats = from.seats
    this.trump = from.trump
    this.left = from.left
    this.done = from.done
    this.out = from.out
    this.attacker = from.attacker
    this.defender = from.defender
    this.taking = from.taking
    this.pairs = from.pairs
    this.open = from.open
    this.bouncedRight = from.bouncedRight
    this.ranks = from.ranks
    this.over = from.over
    this.durak = from.durak
    return this
  }

  /** Whether someone has got rid of all their cards for good. */
  isOut(seat: number): boolean {
    return (this.out >> seat & 1) === 1
  }

  // --- Choosing -------------------------------------------------------------------------------

  /** Every trump above every plain card, then by rank, as `strength` has it. */
  private strength(card: number): number {
    return RANK[card]! + (SUIT[card] === this.trump ? 100 : 0)
  }

  private beats(defence: number, attack: number): boolean {
    return SUIT[defence] === SUIT[attack] ? RANK[defence]! > RANK[attack]! : SUIT[defence] === this.trump
  }

  /** The attack that is hardest to beat. */
  private hardest(): number {
    let [best, most] = [NONE, -1]
    for (let i = 0; i < this.pairs; i++) {
      if (this.defence[i] !== NONE) continue
      const s = this.strength(this.attack[i]!)
      if (s > most) [best, most] = [this.attack[i]!, s]
    }
    return best
  }

  private holding(): number {
    let n = 0
    for (let seat = 0; seat < this.seats; seat++) if (this.held[seat]! > 0) n++
    return n
  }

  private nextWithCards(seat: number): number {
    for (let i = 1; i <= this.seats; i++) {
      const next = (seat + i) % this.seats
      if (this.held[next]! > 0) return next
    }
    throw new Error('Nobody has cards')
  }

  private before(seat: number): number {
    for (let i = 1; i < this.seats; i++) {
      const next = (seat - i + this.seats) % this.seats
      if (this.held[next]! > 0) return next
    }
    return seat
  }

  /** Who the defender could bounce to: the left neighbour, and the right one 8 bits up. NONE for either that can't be. */
  private neighbours(): number {
    const { defender, pairs } = this
    if (pairs === 0 || this.open < pairs) return NONE | (NONE << 8)
    const left = this.nextWithCards(defender)
    const right = this.before(defender)
    const fits = (seat: number) => (seat !== defender && this.held[seat]! > pairs ? seat : NONE)
    return fits(left) | ((right === left ? NONE : fits(right)) << 8)
  }

  /** What `hardMove` does in this seat. */
  habit(seat: number): Move {
    const { hands, trump } = this
    const start = seat * DECK
    const end = start + this.held[seat]!
    if (start === end) return NO_MOVE
    if (this.left > 0 && !this.taking) for (let i = start; i < end; i++) if (hands[i] === trump * 13) return move(SWAP)

    if (seat === this.defender) {
      if (this.taking || this.open === 0) return NO_MOVE
      const target = this.hardest()
      let [card, least] = [NONE, 1000]
      for (let i = start; i < end; i++) {
        const c = hands[i]!
        if (!this.beats(c, target)) continue
        const s = this.strength(c)
        if (s < least) [card, least] = [c, s]
      }
      if (card === NONE || SUIT[card] === trump) {
        const m = this.habitualBounce(seat, card !== NONE)
        if (m !== NO_MOVE) return m
      }
      return card === NONE ? move(TAKE) : move(DEFEND, card, target)
    }

    const opening = this.pairs === 0
    if (this.held[this.defender]! - this.open >= 1 && (!opening || seat === this.attacker)) {
      let [card, least] = [NONE, 1000]
      for (let i = start; i < end; i++) {
        const c = hands[i]!
        if (!opening && ((this.ranks >> RANK[c]! & 1) === 0 || (this.left > 0 && SUIT[c] === trump))) continue
        const s = this.strength(c)
        if (s < least) [card, least] = [c, s]
      }
      if (card !== NONE) return move(ATTACK, card)
    }
    return !opening && (this.done >> seat & 1) === 0 ? move(DONE) : NO_MOVE
  }

  /** Bounces with the cheapest card there is, but not with a trump if the attack can be beaten. */
  private habitualBounce(seat: number, canBeat: boolean): Move {
    if (this.left === 0 && this.holding() === 2) return NO_MOVE
    const both = this.neighbours()
    const [left, right] = [both & 255, both >> 8]
    if (left === NONE && right === NONE) return NO_MOVE
    let [card, least] = [NONE, 1000]
    for (let i = seat * DECK; i < seat * DECK + this.held[seat]!; i++) {
      const c = this.hands[i]!
      if ((this.ranks >> RANK[c]! & 1) === 0) continue
      const s = this.strength(c)
      if (s < least) [card, least] = [c, s]
    }
    if (card === NONE || (canBeat && SUIT[card] === this.trump)) return NO_MOVE
    return move(BOUNCE, card, left === NONE || (right !== NONE && this.held[right]! < this.held[left]!) ? right : left)
  }

  /** Every move worth looking into, with the habit first, so that it wins ties. Any attack but the hardest has to be beaten anyway. */
  choices(seat: number): Move[] {
    const habit = this.habit(seat)
    const out = [habit]
    const add = (m: Move) => void (m !== habit && out.push(m))
    const cards = this.hands.subarray(seat * DECK, seat * DECK + this.held[seat]!)
    if (cards.length === 0) return out
    if (seat === this.defender) {
      if (this.taking) return out
      const target = this.hardest()
      const both = this.neighbours()
      if (target !== NONE) for (const c of cards) if (this.beats(c, target)) add(move(DEFEND, c, target))
      for (const c of cards) {
        if ((this.ranks >> RANK[c]! & 1) === 0) continue
        for (const to of [both & 255, both >> 8]) if (to !== NONE) add(move(BOUNCE, c, to))
      }
      if (this.open > 0) add(move(TAKE))
      return out
    }
    if (this.held[this.defender]! - this.open >= 1) {
      for (const c of cards) if (this.pairs === 0 ? seat === this.attacker : this.ranks >> RANK[c]! & 1) add(move(ATTACK, c))
    }
    if (this.pairs > 0 && (this.done >> seat & 1) === 0) add(move(DONE))
    return out
  }

  /** Whose turn it is with two players: the defender answers what is there before the attacker adds more. */
  toMove(): number {
    if (!this.taking && this.open > 0) return this.defender
    for (let seat = 0; seat < this.seats; seat++) if (seat !== this.defender && this.held[seat]! > 0) return seat
    return -1
  }

  // --- Playing --------------------------------------------------------------------------------

  /** Makes a move that is known to be allowed. */
  play(seat: number, m: Move): void {
    const card = cardOf(m)
    switch (kindOf(m)) {
      case SWAP:
        this.swap(seat)
        return
      case ATTACK:
        this.lay(seat, card)
        this.bouncedTo[this.pairs - 1] = NONE
        this.done &= ~(1 << seat)
        this.taking = false
        break
      case DEFEND: {
        let i = 0
        while (this.attack[i] !== onOf(m)) i++
        this.takeOut(seat, card)
        this.defence[i] = card
        this.open--
        this.show(card)
        break
      }
      case BOUNCE: {
        const to = onOf(m)
        this.lay(seat, card)
        this.bouncedTo[this.pairs - 1] = to
        this.bouncedRight = this.nextWithCards(seat) !== to ? 1 : 0
        this.attacker = seat
        this.defender = to
        this.done = 0
        return
      }
      case TAKE:
        this.taking = true
        break
      case DONE:
        this.done |= 1 << seat
        break
    }
    if (this.taking) {
      if (!this.canAdd() || this.held[this.defender]! - this.open < 1) this.endBout()
    } else if (this.open === 0 && (!this.canAdd() || this.held[this.defender] === 0)) this.endBout()
  }

  /** Time is up for adding cards to a table that is being taken. */
  endTake(): void {
    if (this.taking) this.endBout()
  }

  /** Plays on to the end with everyone following their habits. Returns 1 if `seat` ends up the fool, 0 if not, and 0.5 if it never ends. */
  playOut(seat: number, longest: number): number {
    for (let i = 0; i < longest && !this.over; i++) {
      // Someone who is out can't lose any more.
      if (this.isOut(seat)) return 0
      let m = NO_MOVE
      for (let p = 0; p < this.seats && m === NO_MOVE; p++) if ((m = this.habit(p)) !== NO_MOVE) this.play(p, m)
      if (m !== NO_MOVE) continue
      if (!this.taking) break
      this.endBout()
    }
    if (!this.over) return 0.5
    return this.durak === seat ? 1 : 0
  }

  private canAdd(): boolean {
    for (let seat = 0; seat < this.seats; seat++) {
      if (seat !== this.defender && this.held[seat]! > 0 && (this.done >> seat & 1) === 0) return true
    }
    return false
  }

  /** Puts down a new attack. */
  private lay(seat: number, card: number): void {
    this.takeOut(seat, card)
    const i = this.pairs++
    this.attack[i] = card
    this.defence[i] = NONE
    this.by[i] = seat
    this.open++
    this.show(card)
  }

  /** A new rank gives everyone a fresh chance to add cards. */
  private show(card: number): void {
    const rank = 1 << RANK[card]!
    if ((this.ranks & rank) === 0) this.done = 0
    this.ranks |= rank
  }

  private takeOut(seat: number, card: number): void {
    const start = seat * DECK
    const end = start + this.held[seat]!
    let i = start
    while (this.hands[i] !== card) i++
    this.hands.copyWithin(i, i + 1, end)
    if (--this.held[seat]! === 0 && this.left === 0) this.out |= 1 << seat
  }

  private swap(seat: number): void {
    const two = this.trump * 13
    const start = seat * DECK
    let i = start
    while (this.hands[i] !== two) i++
    this.hands[i] = this.deck[0]!
    this.deck[0] = two
    this.sort(seat)
  }

  /** Weakest first, and by suit where that is the same. */
  private sort(seat: number): void {
    const { hands } = this
    const start = seat * DECK
    const end = start + this.held[seat]!
    const key = (card: number) => this.strength(card) * 4 + SUIT[card]!
    for (let i = start + 1; i < end; i++) {
      const card = hands[i]!
      const k = key(card)
      let j = i
      while (j > start && key(hands[j - 1]!) > k) hands[j] = hands[--j]!
      hands[j] = card
    }
  }

  private endBout(): void {
    const { held, hands, defender, seats, pairs } = this
    const taken = this.taking
    let bouncers = 0
    for (let i = 0; i < pairs; i++) {
      if (this.bouncedTo[i] !== NONE) bouncers |= 1 << this.by[i]!
      if (!taken) continue
      hands[defender * DECK + held[defender]!++] = this.attack[i]!
      if (this.defence[i] !== NONE) hands[defender * DECK + held[defender]!++] = this.defence[i]!
    }
    const sentBack = bouncers !== 0 && this.bouncedRight === 1
    const opener = this.by[0]!
    this.pairs = this.open = this.ranks = this.done = this.bouncedRight = 0
    this.taking = false
    // Whoever opened the attack draws first, then everyone else clockwise.
    for (let i = 0; i < seats; i++) {
      const seat = (opener + i) % seats
      while (held[seat]! < HAND_SIZE && this.left > 0) hands[seat * DECK + held[seat]!++] = this.deck[--this.left]!
    }
    let [holding, last] = [0, -1]
    for (let seat = 0; seat < seats; seat++) {
      this.sort(seat)
      if (held[seat]! > 0) holding++, (last = seat)
      else if (this.left === 0) this.out |= 1 << seat
    }
    if (holding <= 1) {
      this.over = true
      this.durak = !taken && last === defender ? -1 : last
      return
    }
    const attacksNext = !taken && held[defender]! > 0 && (!sentBack || (bouncers >> defender & 1) === 1)
    const due = attacksNext ? defender : this.nextWithCards(defender)
    let next = due
    while (bouncers >> next & 1) {
      next = this.nextWithCards(next)
      if (next === due || (taken && next === defender)) {
        next = due
        break
      }
    }
    this.attacker = next
    this.defender = this.nextWithCards(next)
  }
}

/** A move from the head to the table, in `game`. */
export function actionOf(m: Move, game: Game): Action {
  const { bout, defender } = game
  const card = NAMES[cardOf(m)]!
  switch (kindOf(m)) {
    case ATTACK: return { type: 'attack', bout, card, defender }
    case DEFEND: return { type: 'defend', bout, card, target: NAMES[onOf(m)]! }
    case BOUNCE: return { type: 'bounce', bout, card, to: game.players[onOf(m)]!.id }
    case TAKE: return { type: 'take', bout }
    case DONE: return { type: 'done', bout, ranks: tableRanks(game.table).size, defender }
    case SWAP: return { type: 'swap' }
    default: throw new Error('There is no such move')
  }
}
