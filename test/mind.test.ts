import { describe, expect, it } from 'vitest'
import type { RandomInt } from '../src/engine/cards'
import { expertMove, memoryOf } from '../src/engine/expert'
import { endTake, newGame, play } from '../src/engine/game'
import type { Game } from '../src/engine/game'
import { Mind, actionOf } from '../src/engine/mind'
import { hardMove, legalMoves } from '../src/engine/moves'
import { optionsFor, viewFor } from '../src/engine/view'
import { expertMove as patientMove } from './patient'
import { seeded } from './table'

/** Plays games out with random moves in between, so that bounces, trades and long tables all come up, and shows each position. */
function wander(seeds: number, show: (game: Game, seed: number, step: number) => void): void {
  for (let seed = 0; seed < seeds; seed++) {
    const random: RandomInt = seeded(seed)
    let game = newGame([...'abcdef'].slice(0, 2 + (seed % 5)), random)
    for (let step = 0; step < 400 && !game.over; step++) {
      show(game, seed, step)
      const moves = game.players.flatMap((p) => legalMoves(viewFor(game, p.id), optionsFor(viewFor(game, p.id), p.id)).map((m) => [p.id, m] as const))
      const habits = game.players.flatMap((p) => (p.hand.length > 0 ? [[p.id, hardMove(viewFor(game, p.id), p.id)] as const] : [])).filter(([, m]) => m)
      const from = random(3) === 0 || habits.length === 0 ? moves : habits.slice(0, 1)
      if (from.length === 0) game = endTake(game)
      else {
        const [id, move] = from[random(from.length)]!
        game = play(game, id, move!)
      }
    }
  }
}

describe('the game in the head of the Expert', () => {
  it('follows the same habits and rules as the one on the table', () => {
    let [positions, kinds] = [0, new Set<string>()]
    wander(150, (game) => {
      const mind = new Mind().read(game)
      game.players.forEach((p, seat) => {
        const habit = p.hand.length > 0 ? hardMove(viewFor(game, p.id), p.id) : null
        const move = mind.habit(seat)
        expect(move ? actionOf(move, game) : null).toEqual(habit)
        if (!habit) return
        positions++
        kinds.add(habit.type)
        // The same move leads to the same position, down to the order of the cards in a hand.
        const after = play(game, p.id, habit)
        const thought = new Mind().copy(mind)
        thought.play(seat, move)
        const read = new Mind().read(after)
        expect(position(thought)).toBe(position(read))
      })
    })
    expect(positions).toBeGreaterThan(8_000)
    expect([...kinds].sort()).toEqual(['attack', 'bounce', 'defend', 'done', 'swap', 'take'])
  }, 30_000)

  it('leads to the same moves as thinking in whole games', () => {
    let moves = 0
    wander(5, (game, seed, step) => {
      const { id } = game.players[step % game.players.length]!
      const think = (how: typeof expertMove) => how(viewFor(game, id), id, memoryOf(game), seeded(seed * 1000 + step), { games: 4, positions: 100, time: Infinity })
      const move = think(expertMove)
      expect(move).toEqual(think(patientMove))
      if (move) moves++
    })
    expect(moves).toBeGreaterThan(100)
  }, 60_000)
})

/** Everything about a position that matters for how it goes on. */
function position(mind: Mind): string {
  const { seats, left, held, hands, pairs, attack, defence, by, deck, ...rest } = mind as unknown as Record<string, number> & Record<'held' | 'hands' | 'attack' | 'defence' | 'by' | 'deck', Uint8Array>
  const { trump, done, out, attacker, defender, taking, open, ranks, bouncedRight, over, durak } = rest
  return JSON.stringify([
    trump, done, out, attacker, defender, taking, open, ranks, bouncedRight, over, durak, left, [...deck.slice(0, left)],
    Array.from({ length: seats! }, (_, i) => [...hands.slice(i * 52, i * 52 + held[i]!)]), ...[attack, defence, by].map((list) => [...list.slice(0, pairs)]),
  ])
}
