import { expect, test } from 'vitest'
import { newGame, play } from '../src/engine/game'
import { hardMove } from '../src/engine/moves'
import { viewFor } from '../src/engine/view'
import { lengthen, pack, shorten, unpack } from '../src/net/pack'
import { seeded } from './table'

test('every state of a game comes out as it went in, in a fraction of the bytes', async () => {
  let [plain, packed] = [0, 0]
  const random = seeded(4)
  const names = ['Ann', 'Spades14', '"}},"acked":1', '\u0001\u001f \\u0001 ♠ 王']
  const ids = ['3f2a9c1b7d8e4f60', 'a91b7c3d5e2f4a68', 'bot-1', 'bot-2']
  let game = newGame(ids, random)
  for (let rev = 0; rev < 3000 && !game.over; rev++) {
    const members = ids.map((id, i) => ({ id, name: names[i], host: i === 0, online: true, bot: i > 1, losses: 0 }))
    const message = { t: 'state', view: { rev, theme: 'classic', deck: 'match', members, game: viewFor(game, ids[1]!) }, acked: rev }
    const bytes = await pack(message)
    expect(await unpack(bytes)).toEqual(message)
    plain += JSON.stringify(message).length
    packed += bytes.length
    // Whoever listens in mustn't be able to count the cards by the length of a message.
    expect(bytes.length % 64).toBe(0)
    const [id, move] = game.players.map((p) => [p.id, hardMove(viewFor(game, p.id), p.id)] as const).find(([, m]) => m)!
    game = play(game, id, move!)
  }
  expect(packed).toBeLessThan(plain / 3)
})

test('short messages, odd names and nonsense survive as well', async () => {
  for (const value of [{ t: 'pong' }, { t: 'hello', name: '\u0001\u0002' }, null, '', [], { t: 'state' }, 'x'.repeat(5000)]) {
    expect(await unpack(await pack(value))).toEqual(value)
  }
  const json = JSON.stringify({ name: Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join('') })
  expect(lengthen(shorten(json))).toBe(json)
})
