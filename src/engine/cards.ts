export const SUITS = ['Spades', 'Hearts', 'Diamonds', 'Clubs'] as const
export type Suit = (typeof SUITS)[number]

/** A card is its image name: suit followed by rank, 2 to 14 (ace), e.g. "Spades14". */
export type Card = `${Suit}${number}`

const RANK_NAMES: Record<number, string> = { 11: 'jack', 12: 'queen', 13: 'king', 14: 'ace' }
const RANK_SHORT: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }

const readSuit = (card: Card): Suit => card.replace(/\d+$/, '') as Suit
const readRank = (card: Card): number => Number(/\d+$/.exec(card)![0])
/** Every real card, already read. The Expert asks millions of times. */
const PARTS = new Map(fullDeck().map((card) => [card, { suit: readSuit(card), rank: readRank(card) }]))

export const suitOf = (card: Card): Suit => PARTS.get(card)?.suit ?? readSuit(card)
export const rankOf = (card: Card): number => PARTS.get(card)?.rank ?? readRank(card)

export const rankShort = (rank: number): string => RANK_SHORT[rank] ?? String(rank)
export const cardName = (card: Card): string =>
  `${RANK_NAMES[rankOf(card)] ?? rankOf(card)} of ${suitOf(card).toLowerCase()}`

export function fullDeck(): Card[] {
  return SUITS.flatMap((suit) => Array.from({ length: 13 }, (_, i): Card => `${suit}${i + 2}`))
}

/** Uniform integer in [0, n). */
export type RandomInt = (n: number) => number

export const cryptoRandomInt: RandomInt = (n) => {
  const limit = Math.floor(2 ** 32 / n) * n
  const buf = new Uint32Array(1)
  do crypto.getRandomValues(buf)
  while (buf[0]! >= limit)
  return buf[0]! % n
}

export function shuffle<T>(items: readonly T[], random: RandomInt): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Orders by strength: every trump sits above every plain card, then by rank. */
export const strength = (card: Card, trump: Suit): number =>
  rankOf(card) + (suitOf(card) === trump ? 100 : 0)

export const sortHand = (hand: readonly Card[], trump: Suit): Card[] =>
  [...hand].sort(
    (a, b) => strength(a, trump) - strength(b, trump) || SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)),
  )

export function beats(defence: Card, attack: Card, trump: Suit): boolean {
  if (suitOf(defence) === suitOf(attack)) return rankOf(defence) > rankOf(attack)
  return suitOf(defence) === trump
}
