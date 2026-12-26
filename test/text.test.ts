import { describe, expect, it } from 'vitest'
import type { GameView } from '../src/engine/view'
import { playLines, tableLines } from '../src/ui/text'

const nameOf = (id: string) => ({ a: 'Ann', b: 'Ben', c: 'Cat' })[id]!
const view = (table: GameView['table'], bout = 1): GameView => ({
  trumpCard: 'Hearts2', deck: 20, discard: 0, bout, attacker: 'a', defender: 'b', finished: [], table, hand: [],
  players: ['a', 'b', 'c'].map((id) => ({ id, cards: 6, done: false })),
})

describe('the table in words', () => {
  const opened = view([{ attack: 'Clubs5', by: 'a' }])
  const beaten = view([{ attack: 'Clubs5', by: 'a', defence: 'Clubs11' }, { attack: 'Spades11', by: 'c' }])

  it('lists every attack', () => {
    expect(tableLines(beaten)).toEqual(['5 of clubs, beaten by the jack of clubs', 'jack of spades, not beaten'])
  })
  it('says only what is new', () => {
    expect(playLines(undefined, opened, 'c', nameOf)).toEqual(['Ann played the 5 of clubs'])
    expect(playLines(opened, opened, 'c', nameOf)).toEqual([])
    expect(playLines(opened, beaten, 'a', nameOf)).toEqual([
      'Ben beat the 5 of clubs with the jack of clubs', 'Cat played the jack of spades',
    ])
    // The same card can come back in a later round.
    expect(playLines(beaten, view(opened.table, 2), 'c', nameOf)).toEqual(['Ann played the 5 of clubs'])
  })
  it('leaves out your own cards, and bounces, which are announced separately', () => {
    expect(playLines(undefined, opened, 'a', nameOf)).toEqual([])
    expect(playLines(opened, beaten, 'b', nameOf)).toEqual(['Cat played the jack of spades'])
    expect(playLines(opened, view([...opened.table, { attack: 'Hearts5', by: 'b', bouncedTo: 'c' }]), 'a', nameOf)).toEqual([])
  })
})
