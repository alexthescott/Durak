import { describe, expect, it } from 'vitest'
import { optionsFor } from '../src/engine/view'
import type { GameView } from '../src/engine/view'
import { playLines, statusLine, stoppedLine, storyLines, swapLine, tableLines } from '../src/ui/text'

const nameOf = (id: string) => ({ a: 'Ann', b: 'Ben', c: 'Cat' })[id]!
const view = (table: GameView['table'], bout = 1): GameView => ({
  trumpCard: 'Hearts2', deck: 20, discard: 0, bout, attacker: 'a', defender: 'b', finished: [], table, hand: [],
  players: ['a', 'b', 'c'].map((id) => ({ id, cards: 6, done: false })),
})

describe('the status line', () => {
  it('tells an empty hand from being out of the game', () => {
    const line = (v: GameView, me: string) => statusLine(v, me, optionsFor(v, me), null, nameOf)
    const opened = view([{ attack: 'Clubs5', by: 'a' }])
    expect(line(opened, 'a')).toBe('You have played every card. You draw more when the round ends.')
    expect(line({ ...opened, deck: 0, finished: ['a'] }, 'a')).toMatch(/^You are out/)
    expect(line(opened, 'd')).toBe('You will be dealt in next game.')
  })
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
  it('says who stopped someone from taking the cards', () => {
    const taking: GameView = { ...opened, taking: true }
    const added = view([...opened.table, { attack: 'Hearts5', by: 'c' }])
    expect(stoppedLine(taking, added, 'b', nameOf)).toBe('Cat added a card, so you can defend after all')
    expect(stoppedLine(taking, added, 'c', nameOf)).toBe('You added a card, so Ben decides again')
    expect(stoppedLine(opened, added, 'a', nameOf)).toBeNull()
    expect(stoppedLine(taking, view([], 2), 'a', nameOf)).toBeNull()
  })
  it('says who swapped the two of trumps', () => {
    const before: GameView = { ...opened, trumpCard: 'Hearts13' }
    const after: GameView = { ...opened, swap: { by: 'c', took: 'Hearts13' } }
    expect(swapLine(before, after, 'a', nameOf)).toBe('Cat swapped the 2 of hearts for the king of hearts')
    expect(swapLine(before, after, 'c', nameOf)).toBeNull()
    expect(swapLine(after, after, 'a', nameOf)).toBeNull()
  })
})

describe('the story of a game', () => {
  const none = { most: 0, beaten: 0, bounces: 0 }
  const over = (story: GameView['story'], finished = ['c', 'a']): GameView => ({ ...view([]), deck: 0, over: { durak: 'b' }, finished, story })

  it('is only told once it is over', () => {
    expect(storyLines(view([]), 'a', nameOf)).toEqual([])
  })
  it('names the last cards, who got out first, and the biggest pile', () => {
    const tally = { a: { ...none, bounces: 4 }, b: { ...none, most: 9 } }
    expect(storyLines(over({ tally, left: ['Hearts7'] }), 'c', nameOf)).toEqual([
      'Left holding the 7 of hearts.', 'You got out first.', 'Ben took 9 cards in one go.',
    ])
  })
  it('finds something else to say when nobody took much', () => {
    const tell = (tally: NonNullable<GameView['story']>['tally']) => storyLines(over({ tally, left: ['Hearts7', 'Clubs9'] }), 'b', nameOf)
    expect(tell({ a: { ...none, bounces: 3 } })).toEqual(['Left holding the 7 of hearts and the 9 of clubs.', 'Cat got out first.', 'Ann bounced 3 attacks.'])
    expect(tell({ b: { ...none, beaten: 8 } }).at(-1)).toBe('You beat 8 cards, more than anyone.')
    expect(tell({})).toHaveLength(2)
  })
})
