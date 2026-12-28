import { cardName, rankShort } from '../engine/cards'
import type { Card } from '../engine/cards'
import { tableRanks, unbeaten } from '../engine/game'
import type { TablePair } from '../engine/game'
import type { GameView, Options } from '../engine/view'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function rankList(view: GameView): string {
  const names = [...tableRanks(view.table)].sort((a, b) => a - b).map(rankShort)
  return names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
}

/** One line telling you what is happening and what you can do about it. */
export function statusLine(
  view: GameView,
  me: string,
  options: Options,
  selected: Card | null,
  nameOf: (id: string) => string,
): string {
  const attacker = nameOf(view.attacker)
  const defender = nameOf(view.defender)
  const open = unbeaten(view.table).length

  if (view.taking) {
    if (options.role === 'defend') return 'You are taking the cards, unless someone adds another.'
    if (options.attacks.size > 0) return `${defender} is taking the cards. You can still add a ${rankList(view)}.`
    return `${defender} is taking the cards.`
  }
  if (options.role === 'defend') {
    if (view.table.length === 0) return `${attacker} is about to attack you.`
    if (selected && options.bounces.has(selected)) {
      return options.defences.has(selected) ? 'Bounce, or pick an attack to beat.' : 'Bounce the attack with it?'
    }
    if (selected) return 'Now pick the attack to beat with it.'
    if (open === 0) return 'All beaten, but someone can still add a card.'
    if (options.bounces.size > 0) {
      const them = open === 1 ? 'it' : 'them all'
      if (options.defences.size === 0) return `Bounce with a ${rankList(view)}, or take ${them}.`
      return `Beat ${open === 1 ? 'the card' : `${open} cards`}, bounce with a ${rankList(view)}, or take ${them}.`
    }
    if (options.defences.size === 0) return 'You have nothing that beats this.'
    return open === 1 ? 'Beat the card, or take it.' : `Beat ${open} cards, or take them all.`
  }
  if (options.role === 'attack') {
    if (view.table.length === 0) {
      return me === view.attacker ? `Attack ${defender} with any card.` : `${attacker} is about to attack ${defender}.`
    }
    if (!options.canDone) return `Waiting for ${open > 0 ? defender : 'the others'}.`
    if (options.attacks.size > 0) return `You can add a ${rankList(view)} against ${defender}.`
    return `Nothing to add against ${defender}.`
  }
  if (view.finished.includes(me)) return "You are out, so you can't be the fool."
  const seated = view.players.some((p) => p.id === me)
  return seated ? 'You have played every card. You draw more when the round ends.' : 'You will be dealt in next game.'
}

export function boutLine(view: GameView, me: string, nameOf: (id: string) => string): string {
  const { kind, defender, cards, skipped = [] } = view.last!
  const who = defender === me ? 'You' : nameOf(defender)
  const line = kind === 'taken' ? `${who} took ${plural(cards.length, 'card')}` : `${who} held the attack off`
  if (skipped.length === 0) return line
  const names = skipped.map((id) => (id === me ? 'You' : nameOf(id)))
  const miss = names.length > 1 || skipped[0] === me ? 'miss' : 'misses'
  return `${line}. ${names.join(' and ')} ${miss} an attack for bouncing`
}

/** Tells people about the latest bounce, unless it was their own. */
export function bounceLine(pair: TablePair, me: string, nameOf: (id: string) => string): string | null {
  if (!pair.bouncedTo || pair.by === me) return null
  return `${nameOf(pair.by)} bounced the attack to ${pair.bouncedTo === me ? 'you' : nameOf(pair.bouncedTo)}`
}

/** Tells people that a card was added in time to stop someone from taking the table. */
export function stoppedLine(before: GameView | undefined, view: GameView, me: string, nameOf: (id: string) => string): string | null {
  if (!before?.taking || view.taking || view.over || view.bout !== before.bout) return null
  const { by } = view.table.at(-1)!
  const who = by === me ? 'You' : nameOf(by)
  return `${who} added a card, so ${view.defender === me ? 'you can defend after all' : `${nameOf(view.defender)} decides again`}`
}

/** Tells people that someone else traded the two of trumps for the trump card. */
export function swapLine(before: GameView | undefined, view: GameView, me: string, nameOf: (id: string) => string): string | null {
  const { swap, trumpCard } = view
  if (!before || !swap || swap.by === me || trumpCard === before.trumpCard) return null
  return `${nameOf(swap.by)} swapped the ${cardName(trumpCard)} for the ${cardName(swap.took)}`
}

/**
 * What was played since `before`, for people who can't see the table. Leaves out their own cards,
 * and bounces, which `bounceLine` covers.
 */
export function playLines(before: GameView | undefined, view: GameView, me: string, nameOf: (id: string) => string): string[] {
  const old = before?.bout === view.bout ? before.table : []
  const known = new Map(old.map((p) => [p.attack, p]))
  const out: string[] = []
  const { defender } = view
  for (const p of view.table) {
    if (!known.has(p.attack) && p.by !== me && !p.bouncedTo) out.push(`${nameOf(p.by)} played the ${cardName(p.attack)}`)
    if (p.defence && !known.get(p.attack)?.defence && defender !== me) {
      out.push(`${nameOf(defender)} beat the ${cardName(p.attack)} with the ${cardName(p.defence)}`)
    }
  }
  return out
}

/** Every attack on the table in words. */
export const tableLines = (view: GameView): string[] =>
  view.table.map((p) => (p.defence ? `${cardName(p.attack)}, beaten by the ${cardName(p.defence)}` : `${cardName(p.attack)}, not beaten`))

const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join() : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** Fewer cards than this in one go is nothing to talk about. */
const PILE = 6

/** The story of a finished game: what the durak was left with, who got out first, and whatever else stood out. */
export function storyLines(view: GameView, me: string, nameOf: (id: string) => string): string[] {
  const { story, finished, players } = view
  if (!story) return []
  const who = (id: string) => (id === me ? 'You' : nameOf(id))
  const { left } = story
  const out: string[] = []
  if (left.length > 0) out.push(`Left holding ${left.length > 2 ? cardCount(left.length) : listed(left.map((c) => `the ${cardName(c)}`))}.`)
  // With two players that is just the other one.
  if (players.length > 2 && finished.length > 0) out.push(`${who(finished[0]!)} got out first.`)

  const top = (of: 'most' | 'bounces' | 'beaten') =>
    players.map(({ id }) => ({ id, n: story.tally[id]?.[of] ?? 0 })).reduce((a, b) => (b.n > a.n ? b : a))
  const [pile, bounces, beaten] = [top('most'), top('bounces'), top('beaten')]
  if (pile.n >= PILE) out.push(`${who(pile.id)} took ${pile.n} cards in one go.`)
  else if (bounces.n >= 3) out.push(`${who(bounces.id)} bounced ${bounces.n} attacks.`)
  else if (beaten.n >= 3) out.push(`${who(beaten.id)} beat ${beaten.n} cards, more than anyone.`)
  return out
}

export const cardCount = (n: number): string => plural(n, 'card')
