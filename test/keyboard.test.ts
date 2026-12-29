import { describe, expect, it } from 'vitest'
import type { Card } from '../src/engine/cards'
import { keepPlace, letterOf, step } from '../src/ui/keyboard'

const hand = ['a', 'b', 'c']
const rows = { buttons: ['take', 'swap'], ways: [] as string[], hand }

describe('the arrow keys', () => {
  it('go along the hand and around its ends', () => {
    expect(step('ArrowRight', 'a', rows)).toBe('b')
    expect(step('ArrowRight', 'c', rows)).toBe('a')
    expect(step('ArrowLeft', 'a', rows)).toBe('c')
    expect(step('End', 'a', rows)).toBe('c')
    expect(step('Home', 'c', rows)).toBe('a')
  })
  it('begin at a card worth playing, from the side they come from', () => {
    expect(step('ArrowRight', null, rows, undefined, ['b', 'c'])).toBe('b')
    expect(step('ArrowLeft', null, rows, undefined, ['a', 'b'])).toBe('b')
    expect(step('ArrowRight', null, rows, undefined, [])).toBe('a')
  })
  it('come back to your place', () => {
    expect(step('ArrowRight', null, rows, 'c')).toBe('c')
    expect(step('ArrowDown', 'swap', rows, 'b')).toBe('b')
    expect(step('ArrowDown', 'swap', rows, 'gone')).toBe('a')
  })
  it('go up to the buttons and no further', () => {
    expect(step('ArrowUp', 'b', rows)).toBe('take')
    expect(step('ArrowUp', null, rows)).toBe('take')
    expect(step('ArrowUp', 'take', rows)).toBeNull()
    expect(step('ArrowDown', 'b', rows)).toBeNull()
    expect(step('ArrowRight', 'take', rows)).toBe('swap')
  })
  it('pass the ways to play a card between the two', () => {
    const choosing = { ...rows, ways: ['x', 'y'] }
    expect(step('ArrowUp', 'b', choosing)).toBe('x')
    expect(step('ArrowUp', 'y', choosing)).toBe('take')
    expect(step('ArrowDown', 'y', choosing, 'b')).toBe('b')
    expect(step('ArrowRight', null, choosing)).toBe('x')
  })
  it('have nowhere to go without cards or buttons', () => {
    const nothing = { buttons: [], ways: [], hand: [] }
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) expect(step(key, null, nothing)).toBeNull()
    expect(step('x', 'a', rows)).toBeNull()
  })
})

describe('your place in the hand', () => {
  const [a, b, c, d] = ['Clubs6', 'Clubs7', 'Clubs8', 'Clubs9'] as Card[] as [Card, Card, Card, Card]
  it('stays on a card, or moves to its neighbour once it is played', () => {
    expect(keepPlace(b, [a, b, c], [a, b, c, d])).toBe(b)
    expect(keepPlace(b, [a, b, c], [a, c])).toBe(c)
    expect(keepPlace(c, [a, b, c], [a, b])).toBe(b)
    expect(keepPlace(c, [c], [a])).toBeUndefined()
    expect(keepPlace(undefined, [a], [a])).toBeUndefined()
  })
})

describe('letters', () => {
  it('go by what is printed on the key, or by its place in other alphabets', () => {
    expect(letterOf({ key: 't', code: 'KeyT' })).toBe('T')
    // Dvorak
    expect(letterOf({ key: 't', code: 'KeyK' })).toBe('T')
    expect(letterOf({ key: 'е', code: 'KeyT' })).toBe('T')
    expect(letterOf({ key: 'Tab', code: 'Tab' })).toBe('')
    expect(letterOf({ key: '1', code: 'Digit1' })).toBe('')
  })
})
