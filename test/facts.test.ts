import { describe, expect, it } from 'vitest'
import { botMove } from '../src/engine/bot'
import { suitOf } from '../src/engine/cards'
import type { Card, RandomInt } from '../src/engine/cards'
import { newGame, play } from '../src/engine/game'
import type { Game, Tally } from '../src/engine/game'
import { viewFor } from '../src/engine/view'
import type { GameView } from '../src/engine/view'
import { factsFor } from '../src/ui/facts'

const nameOf = (id: string) => ({ a: 'Ann', b: 'Ben', c: 'Cat' })[id]!
const even = { most: 4, taken: 5, trumps: 3, beaten: 5, bounces: 1, added: 2 }
/** Ben is the fool, and Cat got out first. Everyone did the same, apart from what is given. */
function ended(tally: Record<string, Partial<typeof even>>, ids = ['a', 'b', 'c']): GameView {
  return {
    trumpCard: 'Hearts2', deck: 0, discard: 40, bout: 20, attacker: 'a', defender: 'b', table: [], hand: [],
    players: ids.map((id) => ({ id, cards: id === 'b' ? 1 : 0, done: false })),
    finished: ids.filter((id) => id !== 'b').reverse(),
    over: { durak: 'b' },
    story: { left: ['Clubs9'], tally: Object.fromEntries(ids.map((id): [string, Tally] => {
      const counts = { ...even, ...tally[id] }
      return [id, { ...counts, trumps: Array.from({ length: counts.trumps }, (_, i): Card => `Hearts${i + 2}`) }]
    })) },
  }
}
const about = (view: GameView, id: string, me = '') => factsFor(view, [id], me, nameOf)[0]!.text

describe('fun facts', () => {
  it('pick what stands out most', () => {
    expect(about(ended({ a: { taken: 14 } }), 'a')).toBe('picked up 14 cards, more than anyone else.')
    expect(about(ended({ a: { trumps: 1 } }), 'a')).toBe('got only 1 of the 13 trumps, fewer than anyone else.')
    expect(about(ended({ a: { taken: 2 } }), 'a')).toBe('picked up only 2 cards, fewer than anyone else.')
    expect(about(ended({ a: { trumps: 0 } }), 'a')).toBe('never got a single trump.')
    expect(about(ended({ c: { trumps: 1 } }), 'c')).toBe('got only 1 of the 13 trumps, fewer than anyone else, and still got out first.')
    expect(about(ended({ b: { trumps: 7 } }), 'b')).toBe('got 7 of the 13 trumps, more than anyone else, and still lost.')
    expect(about(ended({ a: { taken: 0, most: 0 } }), 'a')).toBe('was the only one who never picked up.')
    expect(about(ended({ a: { most: 9 } }), 'a')).toBe('took 9 cards in one go, the biggest pile of the game.')
    expect(about(ended({ a: { bounces: 4 } }), 'a')).toBe('bounced 4 attacks, more than anyone else.')
    expect(about({ ...ended({}), swap: { by: 'a', took: 'Hearts13' } }, 'a')).toBe('swapped the 2 of trumps for the king of hearts.')
  })
  it('never call a tie the most or the fewest, but always have something to say', () => {
    const tied = ended({ a: { taken: 14, trumps: 1 }, b: { taken: 14, trumps: 1 } })
    for (const id of ['a', 'b', 'c']) expect(about(tied, id)).not.toMatch(/14.*(more|fewer)|only/)
    expect(about(ended({}), 'a')).toMatch(/^[a-z ]+ \d+ [a-z\d ]+\.$/)
  })
  it('do not make much of a small difference', () => {
    const close = ended({ a: { trumps: 7 }, b: { trumps: 9 }, c: { trumps: 8 } })
    expect(about(close, 'a')).not.toContain('only')
    expect(about(close, 'b')).not.toContain('still lost')
  })
  it('compare two players with each other', () => {
    const view = ended({ a: { taken: 14 } }, ['a', 'b'])
    expect(about(view, 'a')).toBe('picked up 14 cards, more than Ben.')
    expect(about(view, 'a', 'b')).toBe('picked up 14 cards, more than you.')
  })
  it('are only for people, but computers count in the comparison', () => {
    const view = ended({ a: { taken: 14 }, c: { taken: 20 } })
    const facts = factsFor(view, ['a', 'gone long ago'], 'a', nameOf)
    expect(facts.map((f) => f.id)).toEqual(['a'])
    expect(facts[0]!.text).not.toContain('more than')
  })
  it('are of a different kind for everyone', () => {
    const facts = factsFor(ended({}), ['a', 'b', 'c'], 'a', nameOf)
    expect(new Set(facts.map((f) => f.text)).size).toBe(3)
    // Ann has little to tell, and must not take what is special about Cat.
    const special = factsFor(ended({ c: { taken: 14 } }), ['a', 'b', 'c'], 'a', nameOf)
    expect(special.map((f) => f.id)).toEqual(['a', 'b', 'c'])
    expect(special[2]!.text).toBe('picked up 14 cards, more than anyone else.')
  })
  it('wait for the end, and need a game that was counted from the start', () => {
    const { over: _, story: __, ...going } = ended({})
    expect(factsFor(going, ['a'], 'a', nameOf)).toEqual([])
    const old = ended({})
    delete old.story!.tally.c
    expect(factsFor(old, ['a'], 'a', nameOf)).toEqual([])
  })
})

describe('what is counted', () => {
  it('adds up over whole games', () => {
    for (let seed = 1; seed < 40; seed++) {
      let s = seed
      const random: RandomInt = (n) => ((s = (s * 48271) % 2147483647), s % n)
      let g: Game = newGame([...'abcd'].slice(0, 2 + (seed % 3)), random)
      const trump = suitOf(g.trumpCard)
      const want = structuredClone(g.tally!)
      for (const p of g.players) want[p.id]!.trumps = p.hand.filter((c) => suitOf(c) === trump)
      for (let i = 0; i < 3000 && !g.over; i++) {
        const [id, move] = g.players.map((p) => [p.id, botMove(viewFor(g, p.id), p.id, 'easy', random)] as const).find(([, m]) => m)!
        const next = play(g, id, move!)
        const mine = want[id]!
        if (move!.type === 'attack' && g.table.length > 0) mine.added++
        if (move!.type === 'defend') mine.beaten++
        if (move!.type === 'bounce') mine.bounces++
        if (next.bout > g.bout) {
          const { kind, defender, cards } = next.last!
          if (kind === 'taken') {
            want[defender]!.taken += cards.length
            want[defender]!.most = Math.max(want[defender]!.most, cards.length)
          }
        }
        g = next
        // The hand after every move shows every trump there has ever been in it.
        for (const p of g.players) for (const c of p.hand) if (suitOf(c) === trump) want[p.id]!.trumps = [...new Set([...want[p.id]!.trumps, c])]
      }
      const sorted = (tally: Record<string, Tally>) => Object.entries(tally).map(([id, t]) => [id, { ...t, trumps: [...t.trumps].sort() }])
      expect(sorted(g.tally!), `seed ${seed}`).toEqual(sorted(want))
    }
  })
  it('does not start halfway through a game saved before', () => {
    const { tally: _, ...old } = newGame(['a', 'b'], () => 0)
    const move = botMove(viewFor(old, old.attacker), old.attacker)!
    expect(play(old, old.attacker, move).tally).toBeUndefined()
  })
})
