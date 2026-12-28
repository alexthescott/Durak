/** Something fun about how each person played, for when the game is over. */
import { cardName, rankOf } from '../engine/cards'
import type { Tally } from '../engine/game'
import type { GameView } from '../engine/view'

export interface Fact {
  id: string
  /** Goes after their name, or after "You". */
  text: string
}

type Kind = keyof Tally | 'fewest trumps' | 'fewest taken' | 'swap'
interface Candidate {
  kind: Kind
  text: string
  /** How much it stands out. */
  worth: number
}

type Counts = Record<keyof Tally, number>
const counted = (tally: Tally): Counts => ({ ...tally, trumps: tally.trumps.length })

const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** What there is to say about the most of each thing, and how many it takes to be worth saying. */
const MOST: Record<keyof Tally, { from: number; say: (n: number) => string }> = {
  taken: { from: 6, say: (n) => `picked up ${some(n, 'card')}` },
  most: { from: 6, say: (n) => `took ${some(n, 'card')} in one go` },
  trumps: { from: 3, say: (n) => `got ${n} of the 13 trumps` },
  beaten: { from: 3, say: (n) => `beat ${some(n, 'card')}` },
  bounces: { from: 2, say: (n) => `bounced ${some(n, 'attack')}` },
  added: { from: 3, say: (n) => `added ${some(n, 'card')} to attacks` },
}

/**
 * One fact for each of `people`, compared with everyone who played, computers too. Nobody's is of the
 * same kind as someone else's, as long as there is something else to say. Everyone at the table works
 * out the same ones, except that `me` is spoken to.
 */
export function factsFor(view: GameView, people: readonly string[], me: string, nameOf: (id: string) => string): Fact[] {
  const { story, players } = view
  // A game saved before all of this was counted has gaps, and comparing those would be unfair.
  if (!story || !players.every((p) => story.tally[p.id])) return []
  const counts = Object.fromEntries(players.map((p) => [p.id, counted(story.tally[p.id]!)]))
  const better = (a: Candidate, b: Candidate) => b.worth - a.worth
  const told = new Set<Kind>()
  const facts = new Map<string, string>()
  players.filter((p) => people.includes(p.id))
    .map(({ id }) => ({ id, all: candidates(view, counts, id, (other) => (other === me ? 'you' : nameOf(other))).sort(better) }))
    // Whoever has the best one chooses first, so that nobody loses it to someone with little to tell.
    .sort((a, b) => better(a.all[0]!, b.all[0]!))
    .forEach(({ id, all }) => {
      const best = all.find((c) => !told.has(c.kind)) ?? all[0]!
      told.add(best.kind)
      facts.set(id, `${best.text}.`)
    })
  return players.flatMap(({ id }) => (facts.has(id) ? [{ id, text: facts.get(id)! }] : []))
}

function candidates(view: GameView, tally: Record<string, Counts>, id: string, nameOf: (id: string) => string): Candidate[] {
  const mine = tally[id]!
  const others = view.players.filter((p) => p.id !== id).map((p) => p.id)
  const anyone = others.length === 1 ? nameOf(others[0]!) : 'anyone else'
  const lost = view.over?.durak === id
  const first = view.finished[0] === id && !lost
  const out: Candidate[] = []
  const add = (kind: Kind, worth: number, text: string) => out.push({ kind, worth, text })

  for (const kind of Object.keys(MOST) as (keyof Tally)[]) {
    const { from, say } = MOST[kind]
    const n = mine[kind]
    const next = Math.max(...others.map((o) => tally[o]![kind]))
    // Something to say about anyone, if all else fails.
    if (n > 0) add(kind, 0.1 + n / 100, say(n))
    if (n < from || n <= next) continue
    // The further ahead of the rest, the better.
    const worth = 2 + Math.min(1.5, (n - next) / (next + 1))
    if (kind === 'trumps' && lost && n >= 1.5 * next) add(kind, 5, `got ${n} of the 13 trumps, more than ${anyone}, and still lost`)
    else if (kind === 'most') add(kind, worth, `${say(n)}, the biggest pile of the game`)
    else add(kind, worth, `${say(n)}, more than ${anyone}`)
  }

  // Few enough to be worth a mention: no more than two thirds of what anyone else had.
  const fewest = (kind: 'trumps' | 'taken') => others.every((o) => mine[kind] <= (tally[o]![kind] * 2) / 3 && tally[o]![kind] > 0)
  const { trumps, taken } = mine
  if (fewest('trumps')) {
    const few = trumps === 0 ? 'never got a single trump' : `got only ${trumps} of the 13 trumps, fewer than ${anyone}`
    add('fewest trumps', first ? 5 : trumps === 0 ? 4 : 2.6, first ? `${few}, and still got out first` : few)
  }
  if (taken === 0) {
    const only = others.length > 1 && fewest('taken')
    add('fewest taken', only ? 4 : 1.8, only ? 'was the only one who never picked up' : 'never picked up')
  } else if (fewest('taken')) add('fewest taken', 2.5, `picked up only ${some(taken, 'card')}, fewer than ${anyone}`)
  const { swap } = view
  if (swap?.by === id && rankOf(swap.took) > 10) add('swap', 3, `swapped the 2 of trumps for the ${cardName(swap.took)}`)
  return out
}
