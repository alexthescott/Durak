import { describe, expect, it } from 'vitest'
import { beats, cryptoRandomInt, fullDeck, rankOf, suitOf } from '../src/engine/cards'
import type { Card, RandomInt, Suit } from '../src/engine/cards'
import { IllegalMove, endTake, newGame, play, tableRanks } from '../src/engine/game'
import type { Action, Game } from '../src/engine/game'
import { optionsFor, viewFor, waitingOn } from '../src/engine/view'
import { LEVEL_IDS, asLevel, botMove } from '../src/engine/bot'
import { legalMoves } from '../src/engine/moves'
import type { Level } from '../src/engine/bot'
import { expertMove, imagine, memoryOf } from '../src/engine/expert'

/** Small seeded generator so failures can be replayed. */
function seeded(seed: number): RandomInt {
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
function setup(hands: Card[][], deck: Card[] = []): Game {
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
const attack = (card: Card, bout = 1, defender = 'b'): Action => ({ type: 'attack', bout, card, defender })
const bounce = (card: Card, to: string, bout = 1): Action => ({ type: 'bounce', bout, card, to })
const defend = (card: Card, target: Card, bout = 1): Action => ({ type: 'defend', bout, card, target })
const take = (bout = 1): Action => ({ type: 'take', bout })
const done = (g: Game): Action => ({ type: 'done', bout: g.bout, ranks: tableRanks(g.table).size, defender: g.defender })
/** Plays the moves in order. When someone takes, time runs out before anyone adds a card. */
const run = (g: Game, ...moves: [string, Action | ((g: Game) => Action)][]): Game =>
  moves.reduce((s, [id, a]) => endTake(play(s, id, typeof a === 'function' ? a(s) : a)), g)
const seenBy = (g: Game, id: string) => optionsFor(viewFor(g, id), id)
const hand = (g: Game, id: string) => g.players.find((p) => p.id === id)!.hand

describe('cards', () => {
  it('beats with a higher card of the same suit or any trump', () => {
    expect(beats('Clubs9', 'Clubs8', 'Hearts')).toBe(true)
    expect(beats('Clubs7', 'Clubs8', 'Hearts')).toBe(false)
    expect(beats('Spades9', 'Clubs8', 'Hearts')).toBe(false)
    expect(beats('Hearts2', 'Clubs14', 'Hearts')).toBe(true)
    expect(beats('Clubs14', 'Hearts2', 'Hearts')).toBe(false)
    expect(beats('Hearts3', 'Hearts2', 'Hearts')).toBe(true)
  })
})

describe('dealing', () => {
  it('gives six cards each and lets the lowest plain card open', () => {
    for (let seed = 0; seed < 200; seed++) {
      const n = 2 + (seed % 5)
      const g = newGame([...'abcdef'].slice(0, n), seeded(seed))
      const trump = suitOf(g.trumpCard)
      expect(g.players.every((p) => p.hand.length === 6)).toBe(true)
      expect(g.deck).toHaveLength(52 - 6 * n)
      expect(g.deck[0]).toBe(g.trumpCard)
      const plain = g.players.flatMap((p) => p.hand).filter((c) => suitOf(c) !== trump)
      const low = Math.min(...plain.map(rankOf))
      expect(hand(g, g.attacker).some((c) => suitOf(c) !== trump && rankOf(c) === low)).toBe(true)
      const seat = g.players.findIndex((p) => p.id === g.attacker)
      expect(g.defender).toBe(g.players[(seat + 1) % n]!.id)
    }
  })
  it('refuses one player or seven', () => {
    expect(() => newGame(['a'], seeded(1))).toThrow()
    expect(() => newGame([...'abcdefg'], seeded(1))).toThrow()
  })
})

describe('a bout', () => {
  const three = () =>
    setup([
      ['Clubs5', 'Spades9', 'Spades3'],
      ['Clubs9', 'Clubs10', 'Hearts4'],
      ['Diamonds5', 'Diamonds9', 'Diamonds2'],
    ])

  it('only lets the attacker open, then others add matching ranks', () => {
    const g = three()
    expect(() => play(g, 'c', attack('Diamonds5'))).toThrow(IllegalMove)
    const g2 = play(g, 'a', attack('Clubs5'))
    expect(() => play(g2, 'c', attack('Diamonds9'))).toThrow(IllegalMove)
    const g3 = run(g2, ['c', attack('Diamonds5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(play(g3, 'c', attack('Diamonds9')).table).toHaveLength(3)
  })

  it('never makes the defender face more cards than they hold', () => {
    const g = setup([['Clubs5', 'Spades5', 'Spades3'], ['Clubs9'], ['Diamonds5', 'Clubs2']])
    const g2 = play(g, 'a', attack('Clubs5'))
    expect(() => play(g2, 'c', attack('Diamonds5'))).toThrow(IllegalMove)
    expect(optionsFor(viewFor(g2, 'c'), 'c').attacks.size).toBe(0)
  })

  it('rejects cards you do not hold, bad defences and defending twice', () => {
    const g = play(three(), 'a', attack('Clubs5'))
    expect(() => play(g, 'b', defend('Hearts14', 'Clubs5'))).toThrow(IllegalMove)
    expect(() => play(g, 'a', defend('Spades9', 'Clubs5'))).toThrow(IllegalMove)
    const g2 = run(g, ['c', attack('Diamonds5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(() => play(g2, 'b', defend('Clubs10', 'Clubs5'))).toThrow(IllegalMove)
    expect(() => play(g2, 'b', defend('Clubs10', 'Diamonds5'))).toThrow(IllegalMove)
  })

  it('makes a successful defender the next attacker', () => {
    const g = run(three(), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')], ['a', done], ['c', done])
    expect(g.last).toMatchObject({ kind: 'beaten', defender: 'b' })
    expect(g.discard).toEqual(['Clubs5', 'Clubs9'])
    expect([g.attacker, g.defender, g.bout]).toEqual(['b', 'c', 2])
  })

  it('skips a defender who takes', () => {
    const g = run(three(), ['a', attack('Clubs5')], ['c', attack('Diamonds5')], ['b', take()])
    expect(hand(g, 'b')).toHaveLength(5)
    expect([g.attacker, g.defender]).toEqual(['c', 'a'])
  })

  it('reopens the attack when a new rank appears, but not otherwise', () => {
    let g = run(three(), ['a', attack('Clubs5')], ['c', done])
    expect(g.players[2]!.done).toBe(true)
    g = play(g, 'b', defend('Clubs9', 'Clubs5'))
    expect(g.players[2]!.done).toBe(false)
  })

  it('rejects moves that raced with a new card or a finished bout', () => {
    const g = run(three(), ['a', attack('Clubs5')])
    const stale = done(g)
    const g2 = play(g, 'b', defend('Clubs9', 'Clubs5'))
    expect(() => play(g2, 'c', stale)).toThrow(IllegalMove)
    const g3 = run(g, ['b', take()])
    expect(g3.attacker).toBe('c')
    expect(() => play(g3, 'c', attack('Diamonds5', 1))).toThrow('round just ended')
  })

  it('draws attacker first, then clockwise, with the defender in turn', () => {
    const g = setup(
      [['Clubs5', 'Spades9'], ['Clubs9', 'Clubs10'], ['Diamonds2', 'Diamonds3', 'Diamonds4', 'Diamonds6', 'Diamonds7']],
      ['Hearts2', 'Spades2', 'Spades4', 'Spades5', 'Spades6', 'Spades7', 'Spades8'],
    )
    const g2 = run(g, ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')], ['a', done], ['c', done])
    expect(hand(g2, 'a')).toEqual(expect.arrayContaining(['Spades8', 'Spades7', 'Spades6', 'Spades5', 'Spades4']))
    expect(hand(g2, 'b').sort()).toEqual(['Clubs10', 'Hearts2', 'Spades2'])
    expect(hand(g2, 'c')).toHaveLength(5)
  })
})

describe('taking', () => {
  const start = () =>
    play(
      setup([
        ['Clubs5', 'Diamonds5', 'Clubs6'],
        ['Clubs9', 'Clubs10', 'Clubs11', 'Clubs12'],
        ['Spades5', 'Spades6', 'Hearts5'],
      ]),
      'a',
      attack('Clubs5'),
    )

  it('leaves the others time to add a card, after which the defender decides again', () => {
    let g = play(start(), 'b', take())
    expect([g.taking, g.bout, g.table.length]).toEqual([true, 1, 1])
    g = play(g, 'c', attack('Spades5'))
    expect([g.taking, g.bout, seenBy(g, 'b').canTake]).toEqual([undefined, 1, true])
    expect(endTake(g)).toEqual(g)
    // They can try a defence after all.
    expect(play(g, 'b', defend('Clubs9', 'Clubs5')).table[0]!.defence).toBe('Clubs9')
    g = play(play(g, 'b', take()), 'a', attack('Diamonds5'))
    expect(g.taking).toBeUndefined()
    g = endTake(play(g, 'b', take()))
    expect(g.last).toMatchObject({ kind: 'taken', defender: 'b', cards: ['Clubs5', 'Spades5', 'Diamonds5'] })
    expect(g.taking).toBeUndefined()
    expect(hand(g, 'b')).toHaveLength(7)
    expect([g.attacker, g.defender, g.bout]).toEqual(['c', 'a', 2])
  })

  it('cannot be taken back while no card is added, and leaves the defender nothing to do', () => {
    const g = play(start(), 'b', take())
    const { canTake, defences, bounces } = seenBy(g, 'b')
    expect([canTake, defences.size, bounces.size]).toEqual([false, 0, 0])
    for (const move of [take(), defend('Clubs9', 'Clubs5')]) expect(() => play(g, 'b', move)).toThrow('already taking')
    expect(() => play(g, 'c', attack('Spades6'))).toThrow('ranks already on the table')
    expect(waitingOn(viewFor(g, 'a'))).toEqual([])
  })

  it('ends as soon as everyone else is done', () => {
    let g = play(start(), 'b', take())
    g = play(g, 'a', done(g))
    expect([g.taking, seenBy(g, 'c').attacks]).toEqual([true, new Set(['Spades5', 'Hearts5'])])
    expect(play(g, 'c', done(g)).last!.kind).toBe('taken')
    // Nobody left to wait for when they had all said so before.
    const early = start()
    const passed = play(play(early, 'a', done(early)), 'c', done(early))
    expect(play(passed, 'b', take()).bout).toBe(2)
  })

  it('ends once the defender could not face any more cards', () => {
    const g = play(setup([['Clubs5', 'Diamonds5', 'Hearts5'], ['Clubs9', 'Clubs10'], ['Spades5', 'Spades6']]), 'a', attack('Clubs5'))
    const full = play(play(g, 'b', take()), 'c', attack('Spades5'))
    // Even the last card there is room for is theirs to answer.
    expect([full.taking, full.bout]).toEqual([undefined, 1])
    expect(play(full, 'b', take()).last!.cards).toEqual(['Clubs5', 'Spades5'])
    expect(play(play(g, 'c', attack('Spades5')), 'b', take()).bout).toBe(2)
  })

  it('does not end a round nobody is taking', () => {
    expect(endTake(start())).toEqual(start())
  })
})

describe('swapping the two of trumps', () => {
  const start = (deck: Card[] = ['Hearts13', 'Spades2']): Game => ({
    ...setup([['Clubs5', 'Clubs6'], ['Clubs9', 'Clubs10'], ['Hearts2', 'Hearts14', 'Spades6']], deck),
    trumpCard: 'Hearts13',
  })

  it('trades it for the trump card, which stays at the bottom of the deck', () => {
    const g = play(start(), 'c', { type: 'swap' })
    expect(hand(g, 'c')).toEqual(['Spades6', 'Hearts13', 'Hearts14'])
    expect([g.trumpCard, g.deck, g.swap]).toEqual(['Hearts2', ['Hearts2', 'Spades2'], { by: 'c', took: 'Hearts13' }])
    expect(viewFor(g, 'a').swap).toEqual({ by: 'c', took: 'Hearts13' })
    expect(seenBy(g, 'c').canSwap).toBe(false)
  })

  it('works at any time: before the attack, while defending and while taking', () => {
    const defending = { ...start(), attacker: 'b', defender: 'c' }
    const attacked = play(defending, 'b', attack('Clubs9', 1, 'c'))
    const taking = play(attacked, 'c', take())
    for (const g of [start(), defending, attacked, taking]) {
      expect(seenBy(g, 'c').canSwap).toBe(true)
      const after = play(g, 'c', { type: 'swap' })
      expect([after.trumpCard, after.taking, after.table, after.bout]).toEqual(['Hearts2', g.taking, g.table, g.bout])
    }
  })

  it('needs the two, and a trump card that nobody has drawn', () => {
    expect(seenBy(start(), 'a').canSwap).toBe(false)
    expect(() => play(start(), 'a', { type: 'swap' })).toThrow('do not have that card')
    expect(seenBy(start([]), 'c').canSwap).toBe(false)
    expect(() => play(start([]), 'c', { type: 'swap' })).toThrow('already been drawn')
    expect(seenBy(start(['Hearts13']), 'c').canSwap).toBe(true)
  })

  it('is something the computer always does', () => {
    expect(botMove(viewFor(start(), 'c'), 'c')).toEqual({ type: 'swap' })
    expect(botMove(viewFor(start(), 'b'), 'b')).toBeNull()
  })
})

describe('bouncing', () => {
  const four = () =>
    setup([
      ['Clubs5', 'Clubs6', 'Clubs7', 'Clubs8'],
      ['Diamonds5', 'Diamonds6', 'Diamonds7', 'Diamonds8'],
      ['Spades5', 'Spades6', 'Spades7', 'Spades8'],
      ['Hearts5', 'Hearts6', 'Hearts7', 'Hearts8'],
    ])
  const seen = (g: Game, id: string) => optionsFor(viewFor(g, id), id)

  it('pushes the whole attack to the left or the right', () => {
    const g = play(four(), 'a', attack('Clubs5'))
    expect(seen(g, 'b').bounces).toEqual(new Map([['Diamonds5', ['c', 'a']]]))
    for (const to of ['c', 'a']) {
      const g2 = play(g, 'b', bounce('Diamonds5', to))
      expect([g2.attacker, g2.defender, g2.bout]).toEqual(['b', to, 1])
      expect(g2.table.map((p) => p.attack)).toEqual(['Clubs5', 'Diamonds5'])
      expect(seen(g2, to).canTake).toBe(true)
      expect(seen(g2, 'b').role).toBe('attack')
    }
    expect(() => play(g, 'b', bounce('Diamonds5', 'd'))).toThrow(IllegalMove)
    expect(() => play(g, 'b', bounce('Diamonds5', 'b'))).toThrow(IllegalMove)
  })

  it('can be bounced on, even straight back', () => {
    const g = run(four(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'c')], ['c', bounce('Spades5', 'b')])
    expect([g.attacker, g.defender]).toEqual(['c', 'b'])
    expect(g.table).toHaveLength(3)
  })

  it('needs a matching card, an attack, and nothing beaten yet', () => {
    expect(() => play(four(), 'b', bounce('Diamonds5', 'c'))).toThrow(IllegalMove)
    const g = play(four(), 'a', attack('Clubs5'))
    expect(() => play(g, 'b', bounce('Diamonds6', 'c'))).toThrow(IllegalMove)
    expect(() => play(g, 'b', bounce('Spades5', 'c'))).toThrow(IllegalMove)
    expect(() => play(g, 'c', bounce('Spades5', 'd'))).toThrow(IllegalMove)
    const g2 = run(
      setup([['Clubs5', 'Clubs6'], ['Clubs9', 'Diamonds5', 'Diamonds9'], ['Spades5', 'Spades6', 'Spades7']]),
      ['a', attack('Clubs5')],
      ['b', defend('Clubs9', 'Clubs5')],
    )
    expect(() => play(g2, 'b', bounce('Diamonds5', 'c'))).toThrow('already started')
    expect(seen(g2, 'b').bounces.size).toBe(0)
  })

  it('needs a neighbour with enough cards, passing over anyone who has none', () => {
    const g = play(setup([['Clubs5'], ['Diamonds5', 'Clubs9'], ['Spades6'], ['Spades7', 'Spades8']]), 'a', attack('Clubs5'))
    // c has one card for two attacks, and a has none left, so right means d.
    expect(seen(g, 'b').bounces).toEqual(new Map([['Diamonds5', ['d']]]))
    expect(() => play(g, 'b', bounce('Diamonds5', 'c'))).toThrow(IllegalMove)
  })

  it('names the only opponent once when two play', () => {
    const g = play(setup([['Clubs5', 'Clubs6', 'Clubs7'], ['Diamonds5', 'Clubs9']]), 'a', attack('Clubs5'))
    expect(seen(g, 'b').bounces.get('Diamonds5')).toEqual(['a'])
  })

  it('rejects cards and passes that were meant for the previous defender', () => {
    const g = play(four(), 'a', attack('Clubs5'))
    const stale = done(g)
    const g2 = run(g, ['d', stale], ['b', bounce('Diamonds5', 'c')])
    expect(g2.players[3]!.done).toBe(false)
    expect(() => play(g2, 'd', stale)).toThrow('just bounced')
    expect(() => play(g2, 'd', attack('Hearts5'))).toThrow('just bounced')
    expect(play(g2, 'd', attack('Hearts5', 1, 'c')).table).toHaveLength(3)
  })

  it('costs the bouncer the very next attack, if it would have been theirs', () => {
    // b bounces right to a, who takes, so b would attack next.
    const g = run(four(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'a')], ['a', take()])
    expect(g.last!.skipped).toEqual(['b'])
    expect([g.attacker, g.defender]).toEqual(['c', 'd'])
  })

  it('moves the turn on past the bouncer when a bounce to the right is beaten', () => {
    // With three players, a attacks b, who bounces it back to a, who holds. c attacks next, not a.
    const g = run(
      setup([
        ['Clubs5', 'Clubs9', 'Diamonds9', 'Clubs10'],
        ['Diamonds5', 'Diamonds6', 'Diamonds7'],
        ['Spades6', 'Spades7', 'Spades8'],
      ]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'a')],
      ['a', defend('Clubs9', 'Clubs5')],
      ['a', defend('Diamonds9', 'Diamonds5')],
      ['b', done],
      ['c', done],
    )
    expect(g.last).toMatchObject({ kind: 'beaten', defender: 'a', skipped: ['b'] })
    expect([g.attacker, g.defender]).toEqual(['c', 'a'])
  })

  it('still lets a defender who beats a bounce to the left attack next', () => {
    const g = run(
      setup([
        ['Clubs5', 'Clubs6', 'Clubs7'],
        ['Diamonds5', 'Diamonds6', 'Diamonds7'],
        ['Clubs9', 'Diamonds9', 'Spades8'],
      ]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'c')],
      ['c', defend('Clubs9', 'Clubs5')],
      ['c', defend('Diamonds9', 'Diamonds5')],
      ['a', done],
      ['b', done],
    )
    expect(g.last!.skipped).toBeUndefined()
    expect([g.attacker, g.defender]).toEqual(['c', 'a'])
  })

  it('gives c the next attack however an attack on b is bounced among four', () => {
    // Trumps for whoever ends up defending, so any attack can be beaten.
    const table = () =>
      setup([
        ['Clubs5', 'Spades5', 'Hearts7', 'Hearts8', 'Hearts9'],
        ['Diamonds5', 'Diamonds6', 'Diamonds7', 'Diamonds8'],
        ['Hearts3', 'Hearts4', 'Spades7', 'Spades8'],
        ['Hearts10', 'Hearts11', 'Hearts12', 'Spades9'],
      ])
    const start = run(table(), ['a', attack('Clubs5')])
    const beaten = (g: Game, trumps: Card[]) => {
      const by = g.defender
      g.table.map((p) => p.attack).forEach((card, i) => (g = play(g, by, defend(trumps[i]!, card))))
      for (const p of g.players) if (p.id !== by) g = play(g, p.id, done(g))
      return g
    }
    const left = beaten(run(start, ['b', bounce('Diamonds5', 'c')]), ['Hearts3', 'Hearts4'])
    const right = beaten(run(start, ['b', bounce('Diamonds5', 'a')]), ['Hearts7', 'Hearts8'])
    const twice = beaten(
      run(start, ['b', bounce('Diamonds5', 'a')], ['a', bounce('Spades5', 'd')]),
      ['Hearts10', 'Hearts11', 'Hearts12'],
    )
    const taken = run(start, ['b', bounce('Diamonds5', 'a')], ['a', take()])
    expect([left, right, twice].map((g) => g.last!.kind)).toEqual(['beaten', 'beaten', 'beaten'])
    for (const g of [left, right, twice, taken]) expect([g.attacker, g.defender, g.bout]).toEqual(['c', 'd', 2])
    expect(twice.last!.skipped).toEqual(['a', 'b'])
  })

  it('lets the only opponent attack next after beating a bounce', () => {
    const g = run(
      setup([['Clubs5', 'Clubs9', 'Diamonds9', 'Clubs10'], ['Diamonds5', 'Diamonds6']]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'a')],
      ['a', defend('Clubs9', 'Clubs5')],
      ['a', defend('Diamonds9', 'Diamonds5')],
      ['b', done],
    )
    expect([g.attacker, g.defender]).toEqual(['a', 'b'])
  })

  it('lets the bouncer attack next when their only opponent takes', () => {
    const duel = () => setup([['Clubs5', 'Spades5', 'Clubs9'], ['Diamonds5', 'Hearts5', 'Diamonds6', 'Diamonds7']])
    const once = run(duel(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'a')], ['a', take()])
    expect([once.attacker, once.defender]).toEqual(['b', 'a'])
    expect(once.last!.skipped).toBeUndefined()
    // Sent back again: now a is the bouncer, and b, who bounced too, is the one who takes.
    const twice = run(duel(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'a')], ['a', bounce('Spades5', 'b')], ['b', take()])
    expect([twice.attacker, twice.defender]).toEqual(['a', 'b'])
    expect(twice.last!.skipped).toBeUndefined()
  })

  it('skips nobody when both of two players bounced and the attack is beaten', () => {
    const g = run(
      setup([['Clubs5', 'Spades5', 'Clubs9'], ['Diamonds5', 'Hearts3', 'Hearts4', 'Hearts6', 'Diamonds7']]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'a')],
      ['a', bounce('Spades5', 'b')],
      ['b', defend('Hearts3', 'Clubs5')],
      ['b', defend('Hearts4', 'Diamonds5')],
      ['b', defend('Hearts6', 'Spades5')],
      ['a', done],
    )
    expect([g.attacker, g.defender]).toEqual(['b', 'a'])
    expect(g.last).toMatchObject({ kind: 'beaten' })
    expect(g.last!.skipped).toBeUndefined()
  })

  it('never skips all the way round to whoever took', () => {
    // b and c both bounce it on, and a takes. Skipping both would let a attack, so b does.
    const g = run(
      setup([
        ['Clubs5', 'Clubs6', 'Clubs7', 'Clubs8'],
        ['Diamonds5', 'Diamonds6', 'Diamonds7'],
        ['Spades5', 'Spades6', 'Spades7'],
      ]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'c')],
      ['c', bounce('Spades5', 'a')],
      ['a', take()],
    )
    expect([g.attacker, g.defender]).toEqual(['b', 'c'])
    expect(g.last!.skipped).toBeUndefined()
  })

  it('costs nothing once the next attack has gone to someone else', () => {
    // b bounces left to c, who takes. d attacks a, who takes, and then b attacks as usual.
    let later = run(four(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'c')], ['c', take()])
    expect(later.last!.skipped).toBeUndefined()
    expect([later.attacker, later.defender]).toEqual(['d', 'a'])
    later = run(later, ['d', attack('Hearts8', 2, 'a')], ['a', take(2)])
    expect(later.last!.skipped).toBeUndefined()
    expect([later.attacker, later.defender]).toEqual(['b', 'c'])
  })

  it('costs a turn even after holding the attack yourself', () => {
    const g = run(
      setup([
        ['Clubs5', 'Clubs6', 'Clubs7'],
        ['Diamonds5', 'Clubs9', 'Diamonds9', 'Spades9', 'Spades10'],
        ['Spades5', 'Spades6', 'Spades7'],
      ]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'c')],
      ['c', bounce('Spades5', 'b')],
      ['b', defend('Clubs9', 'Clubs5')],
      ['b', defend('Diamonds9', 'Diamonds5')],
      ['b', defend('Spades9', 'Spades5')],
      ['a', done],
      ['c', done],
    )
    // Both b and c bounced, so it goes past them to a.
    expect(g.last).toMatchObject({ kind: 'beaten', defender: 'b', skipped: ['b', 'c'] })
    expect([g.attacker, g.defender]).toEqual(['a', 'b'])
  })

  it('costs one turn, not two, to bounce and then take', () => {
    const g = run(four(), ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'c')], ['c', bounce('Spades5', 'b')], ['b', take()])
    expect(g.last!.skipped).toEqual(['c'])
    expect(g.attacker).toBe('d')
  })

  it('lets a player go out by bouncing their last card', () => {
    const g = run(
      setup([['Clubs5', 'Clubs6'], ['Diamonds5'], ['Spades6', 'Spades7']]),
      ['a', attack('Clubs5')],
      ['b', bounce('Diamonds5', 'c')],
    )
    expect(g.finished).toEqual(['b'])
    expect(run(g, ['c', take()]).attacker).toBe('a')
  })

  it('still draws whoever opened the attack first, then clockwise', () => {
    const deck: Card[] = ['Hearts2', 'Clubs14', 'Clubs13', 'Clubs12', 'Clubs11', 'Clubs10', 'Clubs9']
    const from = (g: Game) => Object.fromEntries(g.players.map((p) => [p.id, deck.filter((c) => p.hand.includes(c)).length]))

    const onward = run({ ...four(), deck }, ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'c')], ['c', take()])
    expect(onward.last!.opener).toBe('a')
    expect(from(onward)).toEqual({ a: 3, b: 3, c: 0, d: 1 })

    // Bounced back to the opener, who beats it: they defended, but they still draw first.
    const g = run({ ...four(), deck }, ['a', attack('Clubs5')], ['b', bounce('Diamonds5', 'a')])
    g.players[0]!.hand = ['Clubs6', 'Diamonds6', 'Spades3']
    const back = run(g, ['a', defend('Clubs6', 'Clubs5')], ['a', defend('Diamonds6', 'Diamonds5')], ['b', done], ['c', done], ['d', done])
    expect(back.last).toMatchObject({ kind: 'beaten', defender: 'a', opener: 'a' })
    expect(from(back)).toEqual({ a: 5, b: 2, c: 0, d: 0 })
  })

  it('is used by the computer to save a trump or avoid taking', () => {
    const g = play(setup([['Clubs5', 'Clubs6'], ['Diamonds5', 'Hearts3'], ['Spades6', 'Spades7', 'Spades8']]), 'a', attack('Clubs5'))
    expect(botMove(viewFor(g, 'b'), 'b')).toEqual(bounce('Diamonds5', 'c'))
    const g2 = play(setup([['Clubs5', 'Clubs6'], ['Diamonds5', 'Clubs9'], ['Spades6', 'Spades7']]), 'a', attack('Clubs5'))
    expect(botMove(viewFor(g2, 'b'), 'b')).toEqual(defend('Clubs9', 'Clubs5'))
  })
})

describe('waiting', () => {
  it('names only the people the game cannot go on without', () => {
    let g = setup([['Clubs5', 'Clubs6'], ['Clubs9', 'Clubs10'], ['Spades6', 'Spades5']])
    expect(waitingOn(viewFor(g, 'c'))).toEqual(['a'])
    g = play(g, 'a', attack('Clubs5'))
    expect(waitingOn(viewFor(g, 'c'))).toEqual(['b'])
    g = play(g, 'b', defend('Clubs9', 'Clubs5'))
    expect(waitingOn(viewFor(g, 'c'))).toEqual(['a', 'c'])
    expect(waitingOn(viewFor(play(g, 'a', done(g)), 'c'))).toEqual(['c'])
  })
})

describe('the end', () => {
  it('names whoever has to take the final attack the durak', () => {
    const g = run(setup([['Clubs11'], ['Clubs9', 'Clubs10']]), ['a', attack('Clubs11')], ['b', take()])
    expect(g.over).toEqual({ durak: 'b' })
    expect(g.finished).toEqual(['a'])
  })
  it('has no loser if the final attack is beaten, even with cards left', () => {
    const g = run(setup([['Clubs5'], ['Clubs9', 'Clubs10']]), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(g.over).toEqual({ durak: null })
    expect(viewFor(g, 'a').story!.left).toEqual([])
  })
  it('needs every card of the final attack to be beaten', () => {
    const attacked = run(setup([['Clubs5', 'Spades5'], ['Clubs9', 'Clubs10', 'Spades9']]), ['a', attack('Clubs5')], ['a', attack('Spades5')])
    const half = play(attacked, 'b', defend('Clubs9', 'Clubs5'))
    expect(half.over).toBeUndefined()
    expect(play(half, 'b', take()).over).toEqual({ durak: 'b' })
    expect(play(half, 'b', defend('Spades9', 'Spades5')).over).toEqual({ durak: null })
  })
  it('does not save anyone but the defender', () => {
    const attacker = run(setup([['Clubs5', 'Clubs6'], ['Clubs9']]), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(attacker.over).toEqual({ durak: 'a' })
    const onlooker = run(setup([['Clubs5'], ['Clubs9'], ['Spades6']]), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(onlooker.over).toEqual({ durak: 'c' })
  })
  it('is a draw if the last defence empties both hands', () => {
    const g = run(setup([['Clubs5'], ['Clubs9']]), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(g.over).toEqual({ durak: null })
  })
  it('passes over players who are out', () => {
    const g = run(
      setup([['Clubs5'], ['Clubs9'], ['Diamonds3', 'Diamonds4'], ['Spades3', 'Spades4']]),
      ['a', attack('Clubs5')],
      ['b', defend('Clubs9', 'Clubs5')],
    )
    expect([g.attacker, g.defender]).toEqual(['c', 'd'])
    expect(() => play(g, 'c', attack('Diamonds3', 1))).toThrow(IllegalMove)
  })
})

/** Every legal action for every player, from their views alone. */
function everyMove(g: Game): [string, Action][] {
  return g.players.flatMap(({ id }) => {
    const view = viewFor(g, id)
    return legalMoves(view, optionsFor(view, id)).map((move): [string, Action] => [id, move])
  })
}

/** Plays a game out between computers, `level` in seat a and the strongest in the others. */
function botGame(n: number, level: Level, random: RandomInt): Game {
  let g = newGame([...'abcdef'].slice(0, n), random)
  for (let i = 0; i < 3000 && !g.over; i++) {
    const [id, move] = g.players
      .map((p) => [p.id, botMove(viewFor(g, p.id), p.id, p.id === 'a' ? level : 'hard', random)] as const)
      .find(([, m]) => m)!
    g = play(g, id, move!)
  }
  return g
}

describe('levels', () => {
  it('fall back to medium when missing or unknown', () => {
    expect(['easy', 'grandmaster', undefined].map(asLevel)).toEqual(['easy', 'medium', 'medium'])
  })

  it('lose more often the lower they are', () => {
    // Without its memory the Expert plays just like Hard. It has a test of its own below.
    const lost = LEVEL_IDS.filter((level) => level !== 'expert').map((level, i) => {
      const random = seeded(i + 1)
      return Array.from({ length: 300 }, () => botGame(2, level, random)).filter((g) => g.over!.durak === 'a').length
    })
    expect(lost).toEqual([...lost].sort((a, b) => b - a))
    expect(lost[0]! - lost.at(-1)!).toBeGreaterThan(75)
  })

  it('sometimes pick up an attack they could beat, but never at the top', () => {
    const g = play(setup([['Clubs5', 'Clubs6'], ['Clubs9', 'Clubs10', 'Clubs11'], ['Spades6']]), 'a', attack('Clubs5'))
    const taken = LEVEL_IDS.map((level, i) => {
      const random = seeded(i + 1)
      return Array.from({ length: 1000 }, () => botMove(viewFor(g, 'b'), 'b', level, random)!).filter((m) => m.type === 'take').length
    })
    expect(taken).toEqual([...taken].sort((a, b) => b - a))
    expect(taken[2]).toBeGreaterThan(0)
    expect(taken[3]).toBe(0)
  })

  it('let the Expert see further than one card', () => {
    // Opening with the six, as Hard does, loses. If a ten draws out the trump, the other ten can't be beaten.
    const hands: Card[][] = [['Clubs6', 'Spades10', 'Diamonds10'], ['Clubs9', 'Clubs14', 'Hearts3']]
    const g = { ...setup(hands), discard: fullDeck().filter((c) => !hands.flat().includes(c)) }
    expect(botMove(viewFor(g, 'a'), 'a')).toEqual(attack('Clubs6'))
    const move = botMove(viewFor(g, 'a'), 'a', 'expert', seeded(1), memoryOf(g))
    expect(['Spades10', 'Diamonds10']).toContain((move as { card: Card }).card)
  })

  it('leave the Expert the fool far less often than Hard, from the same cards', () => {
    /** Two players until the end, both like Hard until the deck runs out, and then `a` at this level. */
    const fool = (level: Level, seed: number) => {
      const random = seeded(seed)
      let g = newGame(['a', 'b'], random)
      for (let i = 0; i < 3000 && !g.over; i++) {
        const [id, move] = g.players.map((p) => {
          // Counted rather than timed, so that slow computers play the same.
          const effort = { positions: 200, time: Infinity }
          return [p.id, botMove(viewFor(g, p.id), p.id, p.id === 'a' && g.deck.length === 0 ? level : 'hard', random, memoryOf(g), effort)] as const
        }).find(([, m]) => m)!
        g = play(g, id, move!)
      }
      return g.over!.durak
    }
    const lost = (['hard', 'expert'] as const).map((level) => Array.from({ length: 300 }, (_, seed) => fool(level, seed)).filter((id) => id === 'a').length)
    expect(lost[1]).toBeLessThan(lost[0]! * 0.8)
  }, 30_000)

  it.each(LEVEL_IDS)('%s has nothing to do when it is not involved', (level) => {
    const g = setup([['Clubs5'], ['Clubs9'], ['Spades6']])
    for (let i = 0; i < 50; i++) expect(botMove(viewFor(g, 'c'), 'c', level)).toBeNull()
  })
})

describe('what the Expert remembers', () => {
  it('is what everyone saw: cards taken, traded for, and the last one drawn', () => {
    const took = run(setup([['Clubs5', 'Clubs6'], ['Clubs3', 'Clubs4']]), ['a', attack('Clubs5')], ['b', take()])
    expect(memoryOf(took).known.b).toEqual(['Clubs5'])
    // Until it is played again.
    const played = play({ ...took, attacker: 'b', defender: 'a' }, 'b', attack('Clubs5', 2, 'a'))
    expect(memoryOf(played).known.b).toEqual([])

    const traded = play({ ...setup([['Hearts2', 'Clubs6'], ['Clubs3']], ['Hearts9', 'Spades4']), trumpCard: 'Hearts9' }, 'a', { type: 'swap' })
    expect(memoryOf(traded).known.a).toEqual(['Hearts9'])

    const drew = run(setup([['Clubs5', 'Clubs6'], ['Clubs9', 'Clubs4']], ['Hearts2']), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')], ['a', done])
    expect(memoryOf(drew)).toEqual({ gone: ['Clubs5', 'Clubs9'], known: { a: ['Hearts2'] } })
  })

  it('deals the rest out in ways that fit, and has nothing left to guess in the final duel', () => {
    let duels = 0
    for (let seed = 0; seed < 60; seed++) {
      const random = seeded(seed)
      let g = newGame([...'abcd'].slice(0, 2 + (seed % 3)), random)
      for (let i = 0; i < 3000 && !g.over; i++) {
        for (const { id } of g.players) {
          const view = viewFor(g, id)
          const guess = imagine(view, id, memoryOf(g), random)
          checkInvariants(guess)
          expect(viewFor(guess, id)).toEqual({ ...view, last: undefined, swap: undefined })
          for (const p of g.players) for (const card of g.known?.[p.id] ?? []) expect(hand(g, p.id)).toContain(card)
          if (g.deck.length > 0 || g.players.filter((p) => p.hand.length > 0).length > 2 || !hand(g, id).length) continue
          duels++
          for (const p of g.players) expect([...hand(guess, p.id)].sort()).toEqual([...hand(g, p.id)].sort())
        }
        const [id, move] = g.players.map((p) => [p.id, botMove(viewFor(g, p.id), p.id, 'hard')] as const).find(([, m]) => m)!
        g = play(g, id, move!)
      }
    }
    expect(duels).toBeGreaterThan(100)
  })

  it('may be missing, in a game saved before it was kept', () => {
    const { known: _, tally: __, ...old } = run(setup([['Clubs5', 'Clubs6'], ['Clubs3', 'Clubs4'], ['Spades6']], ['Hearts2', 'Spades9']), ['a', attack('Clubs5')], ['b', take()])
    expect(expertMove(viewFor(old, 'c'), 'c', memoryOf(old), seeded(1))).not.toBeNull()
  })
})

function checkInvariants(g: Game): void {
  const all = [...g.deck, ...g.discard, ...g.players.flatMap((p) => p.hand)]
  for (const p of g.table) all.push(p.attack, ...(p.defence ? [p.defence] : []))
  expect(all.sort()).toEqual(fullDeck().sort())
}

describe('whole games', () => {
  it.each([2, 3, 4, 5, 6])('random legal play with %i players keeps every card and never gets stuck', (n) => {
    for (let seed = 0; seed < 25; seed++) {
      const random = seeded(seed * 10 + n)
      let g = newGame([...'abcdef'].slice(0, n), random)
      for (let i = 0; i < 3000 && !g.over; i++) {
        const moves = everyMove(g)
        expect(moves.length).toBeGreaterThan(0)
        g = play(g, ...moves[random(moves.length)]!)
        if (g.taking && random(4) === 0) g = endTake(g)
        checkInvariants(g)
      }
    }
  })

  it.each([2, 3, 4, 5, 6])('bots finish a game with %i players', (n) => {
    for (let seed = 0; seed < 60; seed++) {
      let g = newGame([...'abcdef'].slice(0, n), seeded(seed * 10 + n))
      for (let i = 0; i < 2000 && !g.over; i++) {
        const mover = g.players.map((p) => [p.id, botMove(viewFor(g, p.id), p.id)] as const).find(([, m]) => m)
        expect(mover, `stuck at seed ${seed}`).toBeDefined()
        g = play(g, mover![0], mover![1]!)
      }
      expect(g.over, `unfinished at seed ${seed}`).toBeDefined()
      const holding = g.players.filter((p) => p.hand.length > 0).map((p) => p.id)
      const saved = g.last!.kind === 'beaten' && holding[0] === g.last!.defender
      expect(g.over!.durak).toBe(saved ? null : holding[0] ?? null)
      expect(new Set([...g.finished, ...holding]).size).toBe(n)
    }
  })

  // With fixed habits, computers holding these hands pass the same cards round in circles forever.
  it.each<[Card[][], Suit]>([
    [[['Hearts3', 'Hearts13', 'Diamonds13', 'Clubs13', 'Spades3'], ['Diamonds11', 'Diamonds12', 'Spades6'], [], ['Clubs6', 'Diamonds14']], 'Spades'],
    [[['Spades11', 'Spades12', 'Hearts12', 'Spades13'], [], [], ['Hearts6', 'Spades10', 'Hearts10', 'Clubs10', 'Diamonds6', 'Diamonds10'], ['Clubs12'], []], 'Diamonds'],
  ])('bots find a way out of a stalemate', (hands, trump) => {
    for (const attacker of hands.flatMap((h, i) => (h.length > 0 ? ['abcdef'[i]!] : []))) {
      const start = setup(hands)
      const others = [...start.players, ...start.players].filter((p) => p.hand.length > 0).map((p) => p.id)
      let g: Game = { ...start, trumpCard: `${trump}2`, attacker, defender: others[others.indexOf(attacker) + 1]! }
      const random = seeded(7)
      for (let i = 0; i < 3000 && !g.over; i++) {
        const [id, move] = g.players.map((p) => [p.id, botMove(viewFor(g, p.id), p.id, 'hard', random)] as const).find(([, m]) => m)!
        g = play(g, id, move!)
      }
      expect(g.over, `${attacker} attacking`).toBeDefined()
    }
  })

  it('counts the bouts that only move cards around', () => {
    const g = run(setup([['Clubs5', 'Clubs6'], ['Clubs3', 'Clubs4'], ['Spades6', 'Spades7']]), ['a', attack('Clubs5')], ['b', take()])
    expect(viewFor(g, 'a').takes).toBe(1)
    const next = run(g, ['c', { type: 'attack', bout: 2, card: 'Spades6', defender: 'a' }], ['a', take(2)])
    expect(next.takes).toBe(2)
    // Drawing a card is progress.
    const drew = run(setup([['Clubs5'], ['Clubs3']], ['Hearts2', 'Spades9']), ['a', attack('Clubs5')], ['b', take()])
    expect(drew.takes).toBe(0)
  })

  it('never shows one player another hand', () => {
    const g = newGame([...'abc'], cryptoRandomInt)
    const seen = JSON.stringify(viewFor(g, 'a'))
    for (const c of [...hand(g, 'b'), ...hand(g, 'c')]) if (c !== g.trumpCard) expect(seen).not.toContain(`"${c}"`)
    expect(viewFor(g, 'stranger').hand).toEqual([])
  })
})
