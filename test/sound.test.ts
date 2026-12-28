import { describe, expect, it } from 'vitest'
import { endTake, play } from '../src/engine/game'
import type { Action, Game } from '../src/engine/game'
import { viewFor } from '../src/engine/view'
import { cuesFor } from '../src/ui/sound'

const start: Game = {
  trumpCard: 'Hearts9', deck: ['Hearts9', 'Spades4', 'Spades5'], discard: [], bout: 1, attacker: 'a', defender: 'b', table: [], finished: [],
  players: [
    { id: 'a', hand: ['Clubs5', 'Clubs6', 'Hearts2', 'Diamonds6', 'Diamonds7', 'Diamonds8'], done: false },
    { id: 'b', hand: ['Clubs9', 'Diamonds5', 'Spades7', 'Spades8', 'Spades9', 'Spades10'], done: false },
    { id: 'c', hand: ['Clubs10', 'Clubs11', 'Clubs12', 'Clubs13', 'Clubs14', 'Spades11'], done: false },
  ],
}
const heard = (before: Game | undefined, now: Game, me = 'c') =>
  cuesFor(before && viewFor(before, me), viewFor(now, me), me).map((c) => c.sound)
const opened = play(start, 'a', { type: 'attack', bout: 1, card: 'Clubs5', defender: 'b' })
const after = (action: Action, id = 'b') => play(opened, id, action)

describe('the sounds of the table', () => {
  it('follow the cards', () => {
    expect(heard(start, opened)).toEqual(['attack'])
    expect(heard(opened, after({ type: 'defend', bout: 1, card: 'Clubs9', target: 'Clubs5' }))).toEqual(['defend'])
    expect(heard(opened, after({ type: 'bounce', bout: 1, card: 'Diamonds5', to: 'c' }))).toEqual(['bounce'])
    expect(heard(opened, after({ type: 'swap' }, 'a'))).toEqual(['swap'])
    const taking = after({ type: 'take', bout: 1 })
    expect(heard(opened, taking)).toEqual(['taking'])
    expect(heard(taking, endTake(taking))).toEqual(['take', 'draw'])
  })
  it('stay away when nothing was played', () => {
    expect(heard(opened, opened)).toEqual([])
    expect(heard(opened, after({ type: 'done', bout: 1, ranks: 1, defender: 'b' }, 'a'))).toEqual([])
  })
  it('do not repeat what happened before anyone was looking', () => {
    expect(heard(undefined, opened)).toEqual([])
  })
  it('begin with the deal, also after another game', () => {
    expect(cuesFor(undefined, viewFor(start, 'c'), 'c')).toEqual([{ sound: 'deal', at: 150, cards: 18 }])
    const over: Game = { ...start, bout: 9, over: { durak: 'a' } }
    expect(heard(over, start)).toEqual(['deal'])
  })
  it('end with a sad trombone for the fool, and a fanfare for everyone who got away', () => {
    const playing: Game = { ...start, bout: 9 }
    const lost: Game = { ...playing, over: { durak: 'a' } }
    expect(heard(playing, lost, 'a')).toEqual(['cap', 'fool'])
    expect(heard(playing, lost, 'b')).toEqual(['cap', 'win'])
    expect(heard(playing, lost, 'someone watching')).toEqual(['cap'])
    for (const id of ['a', 'b']) expect(heard(lost, lost, id)).toEqual([])
  })
  it('end with a fanfare for all the players in a draw', () => {
    const playing: Game = { ...start, bout: 9 }
    const draw: Game = { ...playing, over: { durak: null } }
    for (const id of ['a', 'b', 'c']) expect(heard(playing, draw, id)).toEqual(['win'])
    expect(heard(playing, draw, 'someone watching')).toEqual([])
  })
})
