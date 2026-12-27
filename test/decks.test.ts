import { describe, expect, it } from 'vitest'
import { Color } from 'three'
import { DESIGNS } from '../src/ui/decks'
import { SETTINGS } from '../src/ui/settings'

/** WCAG contrast, from 1 to 21. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const { r, g, b } = new Color(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const [x, y] = [light(a), light(b)]
  return Math.max(x, y) / Math.min(x, y)
}

describe.each(Object.entries(DESIGNS))('the %s deck', (_, { stock, tone, inks }) => {
  it.each(Object.entries(inks))('can be read in %s', (_, ink) => {
    expect(contrast(ink, stock)).toBeGreaterThan(5)
    expect(contrast(ink, tone)).toBeGreaterThan(5)
  })
  it('tells red suits from black ones', () => {
    for (const red of [inks.Hearts, inks.Diamonds]) for (const black of [inks.Spades, inks.Clubs]) expect(red).not.toBe(black)
  })
})

it('every table comes with a different deck', () => {
  const backs = Object.values(SETTINGS).map((s) => s.back)
  expect(new Set(backs).size).toBe(backs.length)
})
