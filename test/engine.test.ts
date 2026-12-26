import { describe, expect, it } from 'vitest'
import { beats, cryptoRandomInt, fullDeck, rankOf, suitOf } from '../src/engine/cards'
import type { Card, RandomInt } from '../src/engine/cards'
import { IllegalMove, newGame, play, tableRanks } from '../src/engine/game'
import type { Action, Game } from '../src/engine/game'
import { optionsFor, viewFor } from '../src/engine/view'
import { botMove } from '../src/engine/bot'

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
const attack = (card: Card, bout = 1): Action => ({ type: 'attack', bout, card })
const defend = (card: Card, target: Card, bout = 1): Action => ({ type: 'defend', bout, card, target })
const take = (bout = 1): Action => ({ type: 'take', bout })
const done = (g: Game): Action => ({ type: 'done', bout: g.bout, ranks: tableRanks(g.table).size })
const run = (g: Game, ...moves: [string, Action | ((g: Game) => Action)][]): Game =>
  moves.reduce((s, [id, a]) => play(s, id, typeof a === 'function' ? a(s) : a), g)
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
    const g3 = play(g, 'b', take())
    expect(g3.attacker).toBe('c')
    expect(() => play(g3, 'c', attack('Diamonds5', 1))).toThrow('round just ended')
  })

  it('draws attacker first, then counterclockwise, defender last', () => {
    const g = setup(
      [['Clubs5', 'Spades9'], ['Clubs9', 'Clubs10'], ['Diamonds2', 'Diamonds3', 'Diamonds4', 'Diamonds6', 'Diamonds7']],
      ['Hearts2', 'Spades2', 'Spades4', 'Spades5', 'Spades6', 'Spades7', 'Spades8'],
    )
    const g2 = run(g, ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')], ['a', done], ['c', done])
    expect(hand(g2, 'a')).toEqual(expect.arrayContaining(['Spades8', 'Spades7', 'Spades6', 'Spades5', 'Spades4']))
    expect(hand(g2, 'c')).toContain('Spades2')
    expect(hand(g2, 'b')).toEqual(['Clubs10', 'Hearts2'])
  })
})

describe('the end', () => {
  it('names the last player holding cards the durak', () => {
    const g = run(setup([['Clubs5'], ['Clubs9', 'Clubs10']]), ['a', attack('Clubs5')], ['b', defend('Clubs9', 'Clubs5')])
    expect(g.over).toEqual({ durak: 'b' })
    expect(g.finished).toEqual(['a'])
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
function legalMoves(g: Game): [string, Action][] {
  return g.players.flatMap(({ id }) => {
    const o = optionsFor(viewFor(g, id), id)
    const out: [string, Action][] = [...o.attacks].map((c) => [id, attack(c, g.bout)])
    for (const [c, targets] of o.defences) for (const t of targets) out.push([id, defend(c, t, g.bout)])
    if (o.canTake) out.push([id, take(g.bout)])
    if (o.canDone) out.push([id, done(g)])
    return out
  })
}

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
        const moves = legalMoves(g)
        expect(moves.length).toBeGreaterThan(0)
        g = play(g, ...moves[random(moves.length)]!)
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
      expect(holding).toEqual(g.over!.durak ? [g.over!.durak] : [])
      expect(new Set([...g.finished, ...holding]).size).toBe(n)
    }
  })

  it('never shows one player another hand', () => {
    const g = newGame([...'abc'], cryptoRandomInt)
    const seen = JSON.stringify(viewFor(g, 'a'))
    for (const c of [...hand(g, 'b'), ...hand(g, 'c')]) if (c !== g.trumpCard) expect(seen).not.toContain(`"${c}"`)
    expect(viewFor(g, 'stranger').hand).toEqual([])
  })
})
