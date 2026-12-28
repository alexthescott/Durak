import { describe, expect, it } from 'vitest'
import { fullDeck } from '../src/engine/cards'
import type { Card } from '../src/engine/cards'
import { play, roomForAttacks } from '../src/engine/game'
import type { Game } from '../src/engine/game'
import { optionsFor, viewFor } from '../src/engine/view'
import { PAGES, pieces, positions, yourCard } from '../src/ui/rules'

const at = (id: string) => {
  const i = PAGES.findIndex((p) => p.id === id)
  if (i < 0) throw new Error(`No page ${id}`)
  return i
}
const end = (id: string): Game => positions(at(id)).at(-1)!
const hand = (g: Game, id: string) => g.players.find((p) => p.id === id)!.hand
const you = (g: Game) => optionsFor(viewFor(g, 'you'), 'you')

describe('the lesson', () => {
  // The first page shows a picture rather than a game.
  it.each(PAGES.slice(1).map((p) => p.id))('plays by the rules with one whole pack: %s', (id) => {
    for (const g of positions(at(id))) {
      const cards = [...g.deck, ...g.discard, ...g.players.flatMap((p) => p.hand), ...g.table.flatMap((p) => (p.defence ? [p.attack, p.defence] : [p.attack]))]
      expect(cards.sort()).toEqual(fullDeck().sort())
      expect(hand(g, g.defender).length + g.table.length).toBeGreaterThan(0)
    }
  })

  it('names real cards, and every card played on a page', () => {
    for (const { text, steps = [], moves = [] } of PAGES) {
      const named = [...text, ...steps].flatMap(pieces).flatMap((p) => (typeof p === 'string' ? [] : [p.card]))
      for (const card of named) expect(fullDeck()).toContain(card)
      expect([...text, ...steps].join('').replace(/\{\w+\}/g, '')).not.toMatch(/[{}]/)
      if (moves.filter((m) => m.card).length === 1) expect(named).toContain(moves.find((m) => m.card)!.card)
    }
  })

  it('only raises cards you can play', () => {
    const raised = PAGES.flatMap((_, i) => {
      const card = yourCard(i)
      if (!card) return []
      const g = positions(i).at(-1)!
      const options = you(g)
      const playable = options.attacks.has(card) || options.defences.has(card) || options.bounces.has(card) || (options.canSwap && card === 'Hearts2')
      expect(playable, `${PAGES[i]!.id}: ${card}`).toBe(true)
      return [card]
    })
    expect(raised.length).toBeGreaterThan(3)
  })
})

describe('what the pages claim', () => {
  it('deals six each, and the lowest plain card starts', () => {
    const g = end('first')
    expect(g.players.map((p) => p.hand.length)).toEqual([6, 6, 6, 6])
    expect(g.attacker).toBe('vera')
    const twos = g.players.flatMap((p) => p.hand).filter((c) => c.endsWith('s2'))
    expect(twos).toEqual(['Hearts2'])
    expect(g.players.flatMap((p) => p.hand).filter((c) => /\D3$/.test(c))).toEqual(['Spades3'])
  })
  it('lets you beat as described', () => {
    expect([...you(end('attack')).defences.keys()].sort()).toEqual(['Clubs10', 'Hearts11', 'Hearts2', 'Hearts5'])
    expect([...you(end('add')).defences.keys()].every((c) => c.startsWith('Hearts'))).toBe(true)
    expect([...you(positions(at('trumping'))[2]!).defences.keys()]).toEqual(['Hearts11'])
  })
  it('hands you the attack, with the draws in the order it says', () => {
    const g = end('held')
    expect(g).toMatchObject({ attacker: 'you', defender: 'anna', last: { kind: 'beaten' } })
    expect(hand(g, 'vera')).toContain('Spades5')
    for (const card of ['Diamonds6', 'Diamonds8', 'Spades12']) expect(hand(g, 'you')).toContain(card)
    expect(hand(g, 'anna')).toContain('Spades14')
    expect(hand(g, 'boris')).toContain('Diamonds10')
  })
  it('stops you at the number of cards Anna holds', () => {
    const g = end('limit')
    expect(roomForAttacks(g.table, hand(g, 'anna').length)).toBe(0)
    expect(hand(g, 'you')).toContain('Diamonds8' === g.table[1]!.attack ? 'Spades8' : 'Diamonds8')
    expect(you(g).attacks.size).toBe(0)
  })
  it('makes Anna take everything and miss a turn', () => {
    const before = end('take')
    expect(before.taking).toBe(true)
    expect(optionsFor(viewFor(positions(at('take'))[3]!, 'anna'), 'anna').defences.size).toBe(0)
    expect(end('countdown').taking).toBeUndefined()
    expect(end('taken')).toMatchObject({ attacker: 'boris', defender: 'vera', last: { kind: 'taken', defender: 'anna' } })
    expect(end('taken').last!.cards).toHaveLength(4)
  })
  it('swaps the 2 of trumps', () => {
    const g = end('swap')
    expect(g.trumpCard).toBe('Hearts2')
    expect(hand(g, 'you')).toContain('Hearts12')
  })
  it('still draws from whoever opened the attack after a bounce, then to the left', () => {
    let g = end('bounced')
    const boris: [Card, Card][] = [['Spades12', 'Spades9'], ['Diamonds13', 'Diamonds9'], ['Clubs11', 'Clubs9']]
    for (const [card, target] of boris) g = play(g, 'boris', { type: 'defend', bout: g.bout, card, target })
    for (const id of ['you', 'anna', 'vera']) g = play(g, id, { type: 'done', bout: g.bout, ranks: 4, defender: 'boris' })
    expect(g).toMatchObject({ attacker: 'boris', defender: 'vera' })
    const drawn: [string, Card][] = [['vera', 'Spades6'], ['you', 'Diamonds8'], ['anna', 'Spades4'], ['boris', 'Diamonds5']]
    for (const [id, card] of drawn) expect(hand(g, id)).toContain(card)
  })
  it('only lets you bounce to someone with enough cards', () => {
    expect(you(positions(at('enough'))[1]!).bounces.get('Spades11')).toEqual(['anna'])
  })
  it('carries the turn on after a bounce to the right, and skips you', () => {
    expect(end('right').table.at(-1)).toMatchObject({ bouncedTo: 'vera', bouncedRight: true, defence: 'Diamonds11' })
    expect(end('skipped')).toMatchObject({ attacker: 'anna', defender: 'boris', last: { skipped: ['you'] } })
  })
  it('has Anna attack again with two players if she beats the bounce, and you if she takes it', () => {
    expect(end('pair').attacker).toBe('anna')
    const bounced = positions(at('pair'))[2]!
    const taken = play(play(bounced, 'anna', { type: 'take', bout: 2 }), 'you', { type: 'done', bout: 2, ranks: 1, defender: 'anna' })
    expect(taken).toMatchObject({ attacker: 'you', defender: 'anna', last: { kind: 'taken' } })
    expect(taken.last!.skipped).toBeUndefined()
  })
  it('gets you out, and makes Vera the fool', () => {
    expect(end('out').finished).toContain('you')
    expect(end('durak').over).toEqual({ durak: 'vera' })
  })
})
