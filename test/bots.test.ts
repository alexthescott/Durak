import { describe, expect, it } from 'vitest'
import { fullDeck, rankOf } from '../src/engine/cards'
import type { Card, RandomInt } from '../src/engine/cards'
import { endTake, newGame, play } from '../src/engine/game'
import type { Game } from '../src/engine/game'
import { viewFor } from '../src/engine/view'
import { LEVEL_IDS, asLevel, botMove } from '../src/engine/bot'
import type { Level } from '../src/engine/bot'
import { expertMove, imagine, memoryOf } from '../src/engine/expert'
import { attack, checkInvariants, defend, done, hand, run, seeded, setup, take } from './table'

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

  it('take a table they cannot beat all of before spending any cards on it', () => {
    // The king and the six can be beaten, but nothing is left for the queen.
    const g = setup([['Clubs2', 'Clubs3'], ['Clubs14', 'Clubs7', 'Spades3', 'Spades4'], ['Spades6']])
    const table = (['Clubs13', 'Diamonds12', 'Clubs6'] as const).map((card) => ({ attack: card, by: 'a' }))
    expect(botMove(viewFor({ ...g, table }, 'b'), 'b')).toEqual(take())
  })

  it('take a card early on rather than spend a high trump on it, but not once the deck is gone', () => {
    const hands: Card[][] = [['Clubs5', 'Clubs6'], ['Hearts13', 'Spades9', 'Spades10', 'Diamonds9', 'Diamonds11', 'Diamonds12']]
    const early = play(setup(hands, fullDeck().filter((c) => !hands.flat().includes(c)).slice(0, 30)), 'a', attack('Clubs5'))
    expect(botMove(viewFor(early, 'b'), 'b')).toEqual(take())
    expect(botMove(viewFor(play(setup(hands), 'a', attack('Clubs5')), 'b'), 'b')).toEqual(defend('Hearts13', 'Clubs5'))
  })

  it('fish for high cards early on, when they are going to take anyway', () => {
    const hands: Card[][] = [['Spades8'], ['Clubs13', 'Clubs7', 'Spades3', 'Spades4', 'Spades5', 'Diamonds4'], ['Spades6']]
    const deck = fullDeck().filter((c) => !hands.flat().includes(c) && !['Clubs5', 'Diamonds12'].includes(c)).slice(0, 30)
    const g = { ...setup(hands, deck), table: (['Clubs5', 'Diamonds12'] as const).map((card) => ({ attack: card, by: 'a' })) }
    // The queen can't be beaten, so the king comes back to them, with any other kings it draws out.
    const next = play(g, 'b', botMove(viewFor(g, 'b'), 'b')!)
    expect(next.table[0]!.defence).toBe('Clubs13')
    expect(botMove(viewFor(next, 'b'), 'b')).toEqual(take())
  })

  it('only give up halfway because of a card added since', () => {
    for (const level of ['medium', 'hard'] as const) {
      const random = seeded(7)
      let [begun, gaveUp] = [0, 0]
      for (let seed = 0; seed < 300; seed++) {
        let g = newGame([...'abcd'].slice(0, 2 + (seed % 3)), random)
        /** The last thing that happened to the table was that the defender beat a card, and not to fish. */
        let beaten = false
        for (let i = 0; i < 3000 && !g.over; i++) {
          const found = g.players.map((p) => [p.id, botMove(viewFor(g, p.id), p.id, level, random)] as const).find(([, m]) => m)
          if (!found) {
            g = endTake(g)
            continue
          }
          const [id, move] = found
          if (beaten && id === g.defender) {
            begun++
            if (move!.type === 'take') gaveUp++
          }
          beaten = move!.type === 'defend' && (rankOf(move!.card) < 13 || g.deck.length <= 12)
          g = play(g, id, move!)
        }
      }
      expect(begun).toBeGreaterThan(200)
      expect(gaveUp / begun).toBeLessThan(0.005)
    }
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
    const next = (g: Game, level: Level, random: RandomInt) => {
      const [id, move] = g.players.map((p) => {
        // Counted rather than timed, so that slow computers play the same.
        const effort = { positions: 200, time: Infinity }
        return [p.id, botMove(viewFor(g, p.id), p.id, p.id === 'a' ? level : 'hard', random, memoryOf(g), effort)] as const
      }).find(([, m]) => m)!
      return play(g, id, move!)
    }
    const lost = { hard: 0, expert: 0 }
    for (let seed = 0; seed < 300; seed++) {
      let used = 0
      const random = seeded(seed)
      const counted: RandomInt = (n) => (used++, random(n))
      let opening = newGame(['a', 'b'], counted)
      while (opening.deck.length > 0 && !opening.over) opening = next(opening, 'hard', counted)
      for (const level of ['hard', 'expert'] as const) {
        // From here on both get the same luck too.
        const luck = seeded(seed)
        for (let i = 0; i < used; i++) luck(2)
        let g = opening
        for (let i = 0; i < 3000 && !g.over; i++) g = next(g, level, luck)
        if (g.over!.durak === 'a') lost[level]++
      }
    }
    expect(lost.expert).toBeLessThan(lost.hard * 0.8)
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
          expect(g.players.flatMap((p) => (g.known?.[p.id] ?? []).filter((card) => !hand(g, p.id).includes(card)))).toEqual([])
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
