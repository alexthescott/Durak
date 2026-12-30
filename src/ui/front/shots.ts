/** The pictures of the front page. `npm run front` takes them again after a change to anything that can be seen on it. */

export interface Shot {
  name: string
  /** For screens higher than wide, where the cards lie above the form rather than beside it. */
  upright: boolean
  /** How far right of the middle the cards lie, in table units. */
  side: number
  /** How far from there they may belong. It moves by less than 4 pixels against the cloth then, even at the tip of the cap. */
  within: number
  /** Short phones have no room for the cards, or not even for the cap. */
  showing: 'all' | 'cap' | 'none'
  /** Width divided by height. What doesn't fit on the screen is cut off on both sides. */
  aspect: number
  /** How high it is, in pixels. */
  heights: number[]
}

const beside = (side: number, within: number, aspect: number, ...heights: number[]): Shot =>
  ({ name: `beside-${side}`, upright: false, side, within, showing: 'all', aspect, heights })
const above = (name: string, showing: Shot['showing'], aspect: number, ...heights: number[]): Shot =>
  ({ name, upright: true, side: 0, within: 0, showing, aspect, heights })

export const SHOTS: readonly Shot[] = [
  // The higher the window, the closer to the middle.
  beside(1.2, 0.15, 2.7, 1440, 2160),
  beside(1.5, 0.17, 2.5, 1100, 2160),
  beside(1.85, 0.2, 2.75, 900, 1800),
  beside(2.3, 0.26, 2.4, 750, 1500),
  beside(2.85, 0.3, 2.4, 600, 1200),
  // Phones on their side.
  beside(3.7, 0.5, 2.6, 800),
  above('phone', 'all', 0.7, 1800),
  above('short-phone', 'cap', 0.7, 1300),
  above('tiny-phone', 'none', 0.7, 1300),
  // From 0.8 on, the form has room beside the cards.
  above('tablet', 'all', 0.79, 2200),
]

/** Where the lowest card and the cap end on upright screens, as a part of their height. */
export const ENDS = { cards: 0.37, cap: 0.2174 }

const files = import.meta.glob<string>('./*.webp', { eager: true, import: 'default', query: '?url' })
export const fileOf = (shot: Shot, height: number): string | undefined => files[`./${shot.name}-${height}.webp`]
