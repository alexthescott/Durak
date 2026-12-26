import { rankShort } from '../engine/cards'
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

  if (options.role === 'defend') {
    if (view.table.length === 0) return `${attacker} is about to attack you.`
    if (selected && options.bounces.has(selected)) {
      return options.defences.has(selected) ? 'Bounce, or pick an attack to beat.' : 'Bounce the attack with it?'
    }
    if (selected) return 'Now pick the attack to beat with it.'
    if (open === 0) return 'All beaten. Someone may still add a card.'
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
  const seated = view.players.some((p) => p.id === me)
  return seated ? 'You are out, and not the fool. Sit back and watch.' : 'You will be dealt in next game.'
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

export const cardCount = (n: number): string => plural(n, 'card')
