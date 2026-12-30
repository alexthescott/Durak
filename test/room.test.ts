import { beforeEach, describe, expect, it, vi } from 'vitest'
import { botMove } from '../src/engine/bot'
import { cleanCode, isCode, loadIdentity, newCode, newIdentity, open, openBytes, roomSecret, seal, typedCode } from '../src/net/crypto'
import type { RoomSecret } from '../src/net/crypto'
import { GuestRoom } from '../src/net/guest'
import { FORWARD_EVERY, HostRoom, STALLED_AFTER, TAKE_COUNTDOWN, TAKE_GRACE, newRoom } from '../src/net/host'
import type { SavedRoom } from '../src/net/host'
import { BOT_NAMES, botName } from '../src/net/names'
import { cleanName } from '../src/net/protocol'
import { REACT_EVERY } from '../src/net/reactions'
import type { Relay } from '../src/net/relay'

/** An in-memory relay that can lose, repeat and reorder messages like the real ones may. */
class Wire {
  subs: { relay: FakeRelay; topic: string; cb: (p: string | Uint8Array) => void }[] = []
  log: (string | Uint8Array)[] = []
  loss = 0
  messy = false
  inFlight = 0
  deliver(topic: string, payload: string | Uint8Array): void {
    this.log.push(payload)
    for (const s of this.subs) {
      if (s.topic !== topic || !s.relay.up || Math.random() < this.loss) continue
      for (let i = 0; i < (this.messy ? 2 : 1); i++) {
        this.inFlight++
        setTimeout(() => {
          this.inFlight--
          if (s.relay.up) s.cb(payload)
        }, this.messy ? Math.random() * 8 : 0)
      }
    }
  }
}
class FakeRelay implements Relay {
  up = true
  listeners: (() => void)[] = []
  constructor(private wire: Wire) {}
  subscribe(topic: string, cb: (p: string | Uint8Array) => void) {
    this.wire.subs.push({ relay: this, topic, cb })
  }
  publish(topic: string, payload: string | Uint8Array) {
    if (this.up) this.wire.deliver(topic, payload)
  }
  connected() {
    return this.up
  }
  onStatus(l: () => void) {
    this.listeners.push(l)
  }
  set(up: boolean) {
    this.up = up
    this.listeners.forEach((l) => l())
  }
  close() {
    this.up = false
  }
}

const code = 'K7QX2M'
let secret: RoomSecret
let wire: Wire
let clock: number
let saved: SavedRoom | null
const now = () => clock

// Encryption runs on other threads, so a room can be busy with nothing on the wire. Count it too,
// or a loaded machine makes `settle` return early.
let encrypting = 0
for (const name of ['encrypt', 'decrypt', 'digest', 'importKey', 'deriveKey'] as const) {
  const real = (crypto.subtle[name] as (...args: unknown[]) => Promise<unknown>).bind(crypto.subtle)
  Object.assign(crypto.subtle, {
    [name]: async (...args: unknown[]) => {
      encrypting++
      try {
        if (process.env.SLOW_CRYPTO) await new Promise((r) => setTimeout(r, Math.random() * 25))
        return await real(...args)
      } finally {
        encrypting--
      }
    },
  })
}
// So does compression.
const { arrayBuffer } = Response.prototype
Response.prototype.arrayBuffer = async function () {
  encrypting++
  try {
    return await arrayBuffer.call(this)
  } finally {
    encrypting--
  }
}
const settle = async () => {
  for (let quiet = 0; quiet < 3; ) {
    await new Promise((r) => setTimeout(r, 4))
    quiet = wire.inFlight + encrypting === 0 ? quiet + 1 : 0
  }
}

async function makeHost(from?: SavedRoom) {
  const room = from ?? newRoom(code, await newIdentity(), 'Alex')
  const relay = new FakeRelay(wire)
  const host = new HostRoom(room, secret, await loadIdentity(room.identity), relay, (r) => {
    saved = r && structuredClone(r)
  }, now)
  return { host, relay }
}
async function makeGuest(name: string, id = newIdentity()) {
  const relay = new FakeRelay(wire)
  const guest = new GuestRoom(code, name, secret, await loadIdentity(await id), relay, now)
  const errors: string[] = []
  guest.onError = (e) => errors.push(e)
  return { guest, relay, errors }
}

beforeEach(async () => {
  wire = new Wire()
  clock = 1_000_000
  secret ??= await roomSecret(code)
})

describe('codes', () => {
  it('are clean, typable and forgiving', () => {
    for (let i = 0; i < 100; i++) expect(isCode(newCode())).toBe(true)
    expect(cleanCode(' k7q-x2m ')).toBe(code)
    expect(isCode('K7QX2')).toBe(false)
  })
  it('can be typed, or pasted as an invite link', () => {
    expect(typedCode(' k7q-x2m ')).toBe(code)
    expect(typedCode(`https://example.com/Durak/#${code}`)).toBe(code)
    expect(typedCode(`Join Ann's game of Durak in room ${code}\nhttps://example.com/Durak/invite/mansion/#${code}`)).toBe(code)
    expect(typedCode(`Come and play Durak https://example.com/Durak/#${code} `)).toBe(code)
    // "https" and an "a" would do for a code.
    expect(typedCode('https://alexthescott.github.io/Durak/')).toBe('')
    expect(typedCode('K7QX2')).toBe('')
    expect(typedCode('')).toBe('')
  })
})

describe('computer names', () => {
  it('are plentiful, different, and short enough to show', () => {
    expect(BOT_NAMES.length).toBe(1000)
    expect(new Set(BOT_NAMES.map((n) => n.toLowerCase())).size).toBe(1000)
    for (const n of BOT_NAMES) expect(cleanName(n)).toBe(n)
  })
  it('are drawn at random from those nobody in the room has', () => {
    const [first, second, ...others] = BOT_NAMES
    expect(botName([], () => 1)).toBe(second)
    expect(botName([first!.toUpperCase()], () => 0)).toBe(second)
    expect(botName([first!, ...others], () => 0)).toBe(second)
  })
})

describe('rooms', () => {
  it('seats up to six and turns the seventh away', async () => {
    const { host } = await makeHost()
    const guests = []
    for (let i = 0; i < 6; i++) guests.push(await makeGuest('Sam'))
    await settle()
    expect(host.view.members).toHaveLength(6)
    expect(new Set(host.view.members.map((m) => m.name)).size).toBe(6)
    const states = guests.map((g) => g.guest.status)
    expect(states.filter((s) => s === 'joined')).toHaveLength(5)
    expect(states.filter((s) => s === 'full')).toHaveLength(1)
  })

  it('keeps hands secret from the wire and from other guests', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    const b = await makeGuest('Ben')
    await settle()
    host.start()
    await settle()
    expect(a.guest.view!.game!.hand).toHaveLength(6)
    expect(a.guest.view!.game!.hand).not.toEqual(b.guest.view!.game!.hand)
    // With its quotes: three letters alone do turn up in encrypted text by chance.
    const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
    expect(wire.log.map((p) => (typeof p === 'string' ? p : text(p))).join()).not.toMatch(/Hearts|Spades|"Ann"/)
    // Even with the room code, Ben can only open the outer layer of what Ann is sent.
    const topic = `${secret.topic}/${a.guest.me}`
    const opened = { text: 0, packed: 0 }
    for (const payload of wire.log) {
      const outer = typeof payload === 'string'
        ? JSON.stringify(await open(secret.key, payload, topic).catch(() => null))
        : text(await openBytes(secret.key, Uint8Array.from(payload.subarray(1)), topic).catch(() => new Uint8Array()))
      if (!outer || outer === 'null') continue
      expect(outer).not.toMatch(/Hearts|Spades/)
      if (typeof payload === 'string') expect(JSON.parse(outer)).toHaveProperty('box')
      else {
        // After the key of the host comes the box, which is as random as anything sealed.
        const { gzipSync } = await import('node:zlib')
        expect(gzipSync(Buffer.from(outer.slice(65), 'latin1')).length).toBeGreaterThan(outer.length - 65)
      }
      opened[typeof payload === 'string' ? 'text' : 'packed']++
    }
    expect(opened.packed).toBeGreaterThan(0)
  })

  it('talks to someone whose page is older the way they are used to', async () => {
    const { host } = await makeHost()
    const relay = new FakeRelay(wire)
    const sent: Promise<void>[] = []
    /** Older pages don't say that they can read packed messages, because they can't. */
    relay.publish = (topic, payload) => {
      sent.push((async () => {
        const { packs: _, ...old } = await open(secret.key, payload as string, topic) as { packs?: true }
        wire.deliver(topic, await seal(secret.key, old, topic))
      })())
    }
    const guest = new GuestRoom(code, 'Ann', secret, await loadIdentity(await newIdentity()), relay, now)
    // Nor do they notice that others can.
    Object.assign((guest as unknown as { channel: object }).channel, { packs: { has: () => false, add: () => {} } })
    const newer = await makeGuest('Ben')
    const heard = { [guest.me]: new Set<string>(), [newer.guest.me]: new Set<string>() }
    for (const id of Object.keys(heard)) wire.subs.push({ relay, topic: `${secret.topic}/${id}`, cb: (p) => heard[id]!.add(typeof p) })
    await settle()
    await Promise.all(sent)
    await settle()
    host.start()
    await settle()
    expect(guest.view!.game!.hand).toHaveLength(6)
    expect([...heard[guest.me]!]).toEqual(['string'])
    expect([...heard[newer.guest.me]!]).toContain('object')
  })

  it('reports illegal moves only to the person who made them', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    const b = await makeGuest('Ben')
    await settle()
    host.start()
    await settle()
    a.guest.act({ type: 'take', bout: 1 })
    await settle()
    expect(a.errors).toHaveLength(1)
    expect(b.errors).toHaveLength(0)
  })

  it('plays a whole game over a lossy, repeating, reordering relay', async () => {
    wire.messy = true
    wire.loss = 0.25
    const { host } = await makeHost()
    const guests = [await makeGuest('Ann'), await makeGuest('Ben')]
    const step = async () => {
      clock += 1000
      host.tick()
      guests.forEach((g) => g.guest.tick())
      await settle()
    }
    while (host.view.members.length < 3 || guests.some((g) => !g.guest.view)) await step()
    host.start()
    for (let i = 0; i < 2500 && !host.view.game!.over; i++) {
      for (const room of [host, ...guests.map((g) => g.guest)]) {
        const game = room.view?.game
        const move = game && botMove(game, room.me)
        if (move) room.act(move)
      }
      await step()
    }
    expect(host.view.game!.over).toBeDefined()
    for (let i = 0; i < 40; i++) await step()
    for (const g of guests) expect(g.guest.view!.game!.over).toEqual(host.view.game!.over)
  }, 60_000)

  it('shows everyone the table the host picked, and keeps it over a reload', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    expect(a.guest.view!.theme).toBe('classic')
    host.setTheme('picnic')
    await settle()
    expect(a.guest.view!.theme).toBe('picnic')
    expect((await makeHost(saved!)).host.view.theme).toBe('picnic')
    // A save from before themes existed.
    const old = { ...saved! } as Partial<SavedRoom>
    delete old.theme
    expect((await makeHost(old as SavedRoom)).host.view.theme).toBe('classic')
  })

  it('keeps the level of the computer players over a reload', async () => {
    const { host } = await makeHost()
    expect([host.level, host.hasBots]).toEqual(['medium', false])
    host.addBot()
    host.setLevel('beginner')
    const again = (await makeHost(saved!)).host
    expect([again.level, again.hasBots]).toEqual(['beginner', true])
    // A save from before levels existed.
    const old = { ...saved! }
    delete old.level
    expect((await makeHost(old)).host.level).toBe('medium')
  })

  it('shows everyone the card backs the host picked, and fixes the look and the level during a game', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    expect(a.guest.view!.deck).toBe('match')
    host.setDeck('crimson')
    host.start()
    host.setTheme('bar')
    host.setDeck('sky')
    host.setLevel('hard')
    host.setSpeed('slow')
    await settle()
    expect(a.guest.view).toMatchObject({ theme: 'classic', deck: 'crimson' })
    const again = (await makeHost(saved!)).host
    expect([again.level, again.speed, again.view.deck]).toEqual(['medium', 'slow', 'crimson'])
    const inner = again as unknown as { room: SavedRoom }
    inner.room.game!.over = { durak: null }
    again.setTheme('bar')
    expect(again.view.theme).toBe('bar')
  })

  it.each([['fast', 1], ['medium', 3], ['slow', 5]] as const)('has %s computers move after about %i seconds', async (speed, seconds) => {
    const { host } = await makeHost()
    host.addBot()
    host.setSpeed(speed)
    host.start()
    const { game } = (host as unknown as { room: SavedRoom }).room
    Object.assign(game!, { attacker: host.me, defender: host.view.members[1]!.id })
    host.act({ type: 'attack', bout: 1, card: host.view.game!.hand[0]!, defender: game!.players[1]!.id })
    const before = JSON.stringify(host.view.game)
    for (let i = 1; i < seconds; i++) {
      clock += 1000
      host.tick()
      expect(JSON.stringify(host.view.game)).toBe(before)
    }
    clock += 1000
    host.tick()
    expect(JSON.stringify(host.view.game)).not.toBe(before)
  })

  it('lets even slow computers add a card while someone is taking', async () => {
    const { host } = await makeHost()
    host.addBot()
    host.setLevel('hard')
    host.setSpeed('slow')
    host.start()
    const bot = host.view.members[1]!.id
    const inner = host as unknown as { room: SavedRoom }
    inner.room.game = {
      ...inner.room.game!, deck: [], trumpCard: 'Hearts2', attacker: bot, defender: host.me, table: [{ attack: 'Clubs9', by: bot }],
      players: [{ id: host.me, hand: ['Clubs3', 'Clubs4', 'Clubs10'], done: false }, { id: bot, hand: ['Spades9', 'Spades3'], done: false }],
    }
    host.act({ type: 'take', bout: 1 })
    for (let i = 0; i < 3; i++) {
      clock += 1000
      host.tick()
    }
    expect(host.view.game).toMatchObject({ bout: 1, table: [{ attack: 'Clubs9' }, { attack: 'Spades9' }] })
    expect([host.view.game!.taking, host.takeEnds]).toEqual([undefined, undefined])
  })

  it('lets a guest reload back into the same hand', async () => {
    const { host } = await makeHost()
    const id = await newIdentity()
    const first = await makeGuest('Ann', Promise.resolve(id))
    await settle()
    host.start()
    await settle()
    const before = first.guest.view!.game!.hand
    first.relay.close()
    const again = await makeGuest('Ann', Promise.resolve(id))
    await settle()
    expect(again.guest.view!.game!.hand).toEqual(before)
    expect(host.view.members).toHaveLength(2)
  })

  it('survives the host reloading', async () => {
    const { host, relay } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    const { hand } = a.guest.view!.game!
    relay.close()
    clock += 20_000
    a.guest.tick()
    expect(a.guest.status).toBe('searching')
    const again = await makeHost(saved!)
    clock += 5000
    a.guest.tick()
    await settle()
    expect(a.guest.status).toBe('joined')
    expect(a.guest.view!.game!.hand).toEqual(hand)
    expect(again.host.view.game!.trumpCard).toBe(a.guest.view!.game!.trumpCard)
    expect(again.host.view.members[1]).toMatchObject({ name: 'Ann', online: true })
  })

  it('lets a bot cover for a dropped player until they return', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    a.relay.set(false)
    clock += 20_000
    host.tick()
    expect(host.view.members[1]!.online).toBe(false)
    host.coverFor(a.guest.me)
    expect(host.view.members[1]!.bot).toBe(true)
    a.relay.set(true)
    await settle()
    expect(host.view.members[1]).toMatchObject({ bot: false, online: true })
  })

  it("hands a leaver's cards to the computer and frees the seat afterwards", async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    host.addBot()
    await settle()
    host.start()
    await settle()
    a.guest.leave()
    await settle()
    expect(host.view.members.find((m) => m.name === 'Ann')!.bot).toBe(true)
    for (let i = 0; i < 3000 && !host.view.game!.over; i++) {
      const move = botMove(host.view.game!, host.me)
      if (move) host.act(move)
      clock += 3000
      host.tick()
    }
    expect(host.view.game!.over).toBeDefined()
    host.toLobby()
    expect(host.view.game).toBeUndefined()
    expect(host.view.members).toHaveLength(2)
    host.start()
    expect(host.view.members.map((m) => m.name)).not.toContain('Ann')
  })

  it('does not deal, or change anything, when everyone else has left', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    a.guest.leave()
    await settle()
    expect(host.view.members[1]).toMatchObject({ name: 'Ann', gone: true })
    const { game } = (host as unknown as { room: SavedRoom }).room
    game!.over = { durak: host.me }
    const errors: string[] = []
    host.onError = (e) => errors.push(e)
    host.start()
    expect(errors).toEqual(['You need at least two players'])
    expect(host.view.members).toHaveLength(2)
    expect(host.view.game!.over).toBeDefined()
  })

  it('takes moves from a guest whose clock was set back', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    const { game } = (host as unknown as { room: SavedRoom }).room
    const [me, ann] = [host.me, a.guest.me]
    Object.assign(game!, { attacker: ann, defender: me })
    const attack = () => a.guest.act({
      type: 'attack', bout: 1, card: a.guest.view!.game!.hand.find((c) => c.endsWith('7'))!, defender: me,
    })
    game!.players.find((p) => p.id === ann)!.hand = ['Spades7', 'Hearts7', 'Clubs9']
    host.setSpeed('slow')
    await settle()
    attack()
    await settle()
    expect(host.view.game!.table).toHaveLength(1)
    clock -= 60_000
    attack()
    await settle()
    expect(host.view.game!.table).toHaveLength(2)
  })

  it('tells guests when they are removed or the room closes', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    const b = await makeGuest('Ben')
    await settle()
    host.remove(a.guest.me)
    await settle()
    expect(a.guest.status).toBe('removed')
    host.leave()
    await settle()
    expect(b.guest.status).toBe('closed')
    expect(saved).toBeNull()
  })

  it('keeps out someone who was removed, until the host lets them back in', async () => {
    const { host } = await makeHost()
    const id = Promise.resolve(await newIdentity())
    const a = await makeGuest('Ann', id)
    await settle()
    host.start()
    await settle()
    const { hand } = a.guest.view!.game!
    host.remove(a.guest.me)
    await settle()
    const again = await makeGuest('Ann', id)
    await settle()
    expect(again.guest.status).toBe('removed')
    expect(host.view.members[1]!.bot).toBe(true)
    // It outlasts a reload too.
    const reloaded = await makeHost(structuredClone(saved!))
    expect(reloaded.host.removed).toEqual([{ id: a.guest.me, name: 'Ann' }])
    reloaded.relay.set(false)

    host.forgive(a.guest.me)
    const back = await makeGuest('Ann', id)
    await settle()
    expect(back.guest.status).toBe('joined')
    expect(back.guest.view!.game!.hand).toEqual(hand)
    expect(host.view.members[1]!.bot).toBe(false)
  })

  it('does not let one guest speak for another', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await makeGuest('Eve')
    await settle()
    a.relay.set(false)
    clock += 20_000
    host.tick()
    // Anyone with the room code can seal this, and Ann's public key is no secret in the room.
    const { pub } = (a.guest as unknown as { channel: { me: { pub: string } } }).channel.me
    const { seal } = await import('../src/net/crypto')
    const topic = `${secret.topic}/host`
    wire.deliver(topic, await seal(secret.key, { id: 'forged', pub, body: { t: 'hello', name: 'Fool' } }, topic))
    await settle()
    expect(host.view.members[1]).toMatchObject({ name: 'Ann', online: false })
  })

  it('lets a returning guest change their name', async () => {
    const { host } = await makeHost()
    const id = Promise.resolve(await newIdentity())
    await makeGuest('Ann', id)
    await settle()
    await makeGuest('Anna', id)
    await settle()
    expect(host.view.members.map((m) => m.name)).toEqual(['Alex', 'Anna'])
  })

  it('lets a bot cover for someone idle until they ask for their seat back', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    // Alex plays until it is up to Ann.
    for (let move; (move = botMove(host.view.game!, host.me)); ) host.act(move)
    const wait = async (ms: number) => {
      for (let t = 0; t < ms; t += 5000) {
        clock += 5000
        a.guest.tick()
        await settle()
        host.tick()
      }
    }
    await wait(STALLED_AFTER - 5000)
    expect(host.view.members[1]!.stalled).toBeUndefined()
    await wait(5000)
    expect(host.view.members[1]).toMatchObject({ stalled: true, online: true, bot: false })
    host.coverFor(a.guest.me)
    expect(host.view.members[1]!.stalled).toBeUndefined()
    // Not every move puts down a card: it may swap the trump, or take.
    const before = structuredClone(host.view.game)
    await wait(5000)
    expect(host.view.game).not.toEqual(before)
    expect(host.view.members[1]).toMatchObject({ bot: true, online: true })
    a.guest.back()
    await settle()
    expect(host.view.members[1]!.bot).toBe(false)
  })

  it('passes reactions on to everyone else, once each and not too many', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    const b = await makeGuest('Bob')
    await settle()
    const heard: string[] = []
    const people = { host, ann: a.guest, bob: b.guest }
    for (const [who, room] of Object.entries(people)) {
      room.onReaction = (from, what) => heard.push(`${who} hears ${what} from ${from === host.me ? 'host' : from === a.guest.me ? 'ann' : 'bob'}`)
    }
    wire.messy = true
    expect(a.guest.react('laugh')).toBe(true)
    expect(a.guest.react('groan')).toBe(false)
    await settle()
    expect(heard.splice(0).sort()).toEqual(['bob hears laugh from ann', 'host hears laugh from ann'])
    expect(host.react('clap')).toBe(true)
    expect(host.react('clap')).toBe(false)
    await settle()
    expect(heard.splice(0).sort()).toEqual(['ann hears clap from host', 'bob hears clap from host'])
    clock += REACT_EVERY
    expect(a.guest.react('groan')).toBe(true)
    await settle()
    expect(heard.splice(0)).toHaveLength(2)

    // Someone whose own page doesn't hold them back, or sends something else, gets nowhere.
    clock += REACT_EVERY
    const { send } = a.guest as unknown as { send: (m: unknown) => void }
    for (const what of ['laugh', 'laugh', 'laugh']) send.call(a.guest, { t: 'react', what })
    await settle()
    expect(heard.splice(0)).toHaveLength(2)
    clock += REACT_EVERY
    send.call(a.guest, { t: 'react', what: '<b>rude</b>' })
    await settle()
    expect(heard).toEqual([])
  })

  it('does not take a seat back from the computer because of a reaction', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    host.coverFor(a.guest.me)
    await settle()
    a.guest.react('laugh')
    await settle()
    expect(host.view.members[1]!.bot).toBe(true)
  })

  it('plays a whole game between Experts', async () => {
    const { host } = await makeHost()
    host.setLevel('expert')
    for (let i = 0; i < 2; i++) host.addBot()
    host.start()
    for (let i = 0; i < 3000 && !host.view.game!.over; i++) {
      const move = botMove(host.view.game!, host.me)
      if (move) host.act(move)
      clock += 3000
      host.tick()
    }
    expect(host.view.game!.over).toBeDefined()
  }, 60_000)

  it('lets every computer pass at once', async () => {
    const { host } = await makeHost()
    for (let i = 0; i < 4; i++) host.addBot()
    host.start()
    const passes: number[] = []
    for (let i = 0; i < 3000 && !host.view.game!.over; i++) {
      const move = botMove(host.view.game!, host.me)
      if (move) host.act(move)
      const before = host.view.game!
      clock += 3000
      host.tick()
      const after = host.view.game!
      if (after.bout !== before.bout) continue
      passes.push(after.players.filter((p, n) => p.done && !before.players[n]!.done).length)
    }
    expect(host.view.game!.over).toBeDefined()
    expect(Math.max(...passes)).toBeGreaterThan(1)
  })

  describe('fast-forward', () => {
    /** Alex and Ann have got away, and three computers are left. */
    async function onlyComputersLeft() {
      const { host } = await makeHost()
      const a = await makeGuest('Ann')
      await settle()
      for (let i = 0; i < 3; i++) host.addBot()
      host.start()
      const inner = host as unknown as { room: SavedRoom }
      const { game } = inner.room
      const people = [host.me, a.guest.me]
      const bots = game!.players.filter((p) => !people.includes(p.id))
      inner.room.game = {
        ...game!, deck: [], trumpCard: 'Hearts2', attacker: bots[0]!.id, defender: bots[1]!.id, table: [], finished: people,
        discard: [...game!.deck, ...game!.players.filter((p) => people.includes(p.id)).flatMap((p) => p.hand)],
        players: game!.players.map((p) => (people.includes(p.id) ? { ...p, hand: [] } : p)),
      }
      return { host, a, inner }
    }
    const finished = async (host: HostRoom) => {
      for (let i = 0; i < 2000 && !host.view.game!.over; i++) await new Promise((r) => setTimeout(r, 5))
      await settle()
    }

    it('is not there while a person can still lose', async () => {
      const { host } = await makeHost()
      host.addBot()
      host.addBot()
      expect(host.view.forward).toBeUndefined()
      host.start()
      expect(host.view.forward).toBeUndefined()
      const before = host.view.rev
      host.forward()
      expect(host.view.rev).toBe(before)
    })

    it('plays to the end without waiting for the clock, whoever asks for it', async () => {
      const { host, a } = await onlyComputersLeft()
      // Never moves on, so nothing here is down to the pace of the computers or the countdown.
      const at = clock
      expect(host.view.forward).toBe('can')
      a.guest.forward()
      await settle()
      expect(host.view.forward).toBe('on')
      await settle()
      expect(a.guest.view!.forward).toBe('on')
      await finished(host)
      expect(clock).toBe(at)
      expect(host.view.game!.over).toBeDefined()
      expect(host.view.forward).toBeUndefined()
      expect(a.guest.view!.game!.over).toEqual(host.view.game!.over)
    }, 30_000)

    it('stops when someone takes their seat back', async () => {
      const { host, a, inner } = await onlyComputersLeft()
      // Ann is still in it, with the computer playing for them.
      const game = inner.room.game!
      const [card, ...rest] = game.discard
      inner.room.game = {
        ...game, finished: [host.me], discard: rest, players: game.players.map((p) => (p.id === a.guest.me ? { ...p, hand: [card!] } : p)),
      }
      expect(host.view.forward).toBeUndefined()
      host.coverFor(a.guest.me)
      expect(host.view.forward).toBe('can')
      host.forward()
      a.guest.back()
      await settle()
      await new Promise((r) => setTimeout(r, 2 * FORWARD_EVERY))
      expect(host.view.forward).toBeUndefined()
      const { rev } = host.view
      await new Promise((r) => setTimeout(r, 3 * FORWARD_EVERY))
      expect(host.view.rev).toBe(rev)
    })
  })

  it('remembers who lost after they have left', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    // One move from the end: Ann holds two cards and Alex plays their last.
    const inner = host as unknown as { room: SavedRoom }
    const { game } = inner.room
    inner.room.game = {
      ...game!, deck: [], trumpCard: 'Hearts2', attacker: host.me, defender: a.guest.me, table: [],
      players: [{ id: host.me, hand: ['Clubs9'], done: false }, { id: a.guest.me, hand: ['Clubs3', 'Clubs4'], done: false }],
    }
    host.act({ type: 'attack', bout: 1, card: 'Clubs9', defender: a.guest.me })
    await settle()
    a.guest.act({ type: 'take', bout: 1 })
    await settle()
    expect(host.view.game!.over).toEqual({ durak: a.guest.me })
    a.guest.leave()
    await settle()
    expect(host.view.members).toHaveLength(1)
    expect(host.view.durak).toBe('Ann')
    host.toLobby()
    expect(host.view.durak).toBeUndefined()
  })

  it('counts down for everyone when a defender takes, and starts over if a card is added', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    const b = await makeGuest('Bob')
    await settle()
    host.start()
    const inner = host as unknown as { room: SavedRoom }
    inner.room.game = {
      ...inner.room.game!, deck: [], trumpCard: 'Hearts2', attacker: host.me, defender: a.guest.me, table: [],
      players: [
        { id: host.me, hand: ['Clubs9', 'Clubs8'], done: false },
        { id: a.guest.me, hand: ['Clubs3', 'Clubs4', 'Clubs5', 'Clubs6'], done: false },
        { id: b.guest.me, hand: ['Spades9', 'Diamonds9', 'Spades2'], done: false },
      ],
    }
    host.act({ type: 'attack', bout: 1, card: 'Clubs9', defender: a.guest.me })
    await settle()
    const start = clock
    a.guest.act({ type: 'take', bout: 1 })
    await settle()
    for (const r of [host, a.guest, b.guest]) {
      expect(r.view!.game!.taking).toBe(true)
      expect(r.takeEnds).toBe(start + TAKE_COUNTDOWN)
    }

    // Another card stops the clock, however long the defender then thinks about it.
    clock = start + 2000
    b.guest.act({ type: 'attack', bout: 1, card: 'Spades9', defender: a.guest.me })
    await settle()
    expect(a.guest.view!.game!.table).toHaveLength(2)
    clock += 20_000
    host.tick()
    await settle()
    for (const r of [host, a.guest, b.guest]) expect([r.takeEnds, r.view!.game!.taking]).toEqual([undefined, undefined])

    // Taking again gives everyone the full time again. This card was played as it ran out, and was a moment on the way.
    const again = clock
    a.guest.act({ type: 'take', bout: 1 })
    await settle()
    expect(b.guest.takeEnds).toBe(again + TAKE_COUNTDOWN)
    clock = again + TAKE_COUNTDOWN + TAKE_GRACE - 1
    host.tick()
    b.guest.act({ type: 'attack', bout: 1, card: 'Diamonds9', defender: a.guest.me })
    await settle()
    expect(host.view.game!.table).toHaveLength(3)

    const last = clock
    a.guest.act({ type: 'take', bout: 1 })
    await settle()
    clock = last + TAKE_COUNTDOWN + TAKE_GRACE
    host.tick()
    await settle()
    expect(a.guest.view!.game!.last).toMatchObject({ kind: 'taken', cards: ['Clubs9', 'Spades9', 'Diamonds9'] })
    expect(a.guest.view!.game!.hand).toHaveLength(7)
    for (const r of [host, a.guest, b.guest]) expect(r.takeEnds).toBeUndefined()
  })

  it('starts the countdown again if the host reloads during it', async () => {
    const { host } = await makeHost()
    const a = await makeGuest('Ann')
    await settle()
    host.start()
    await settle()
    const { attacker, defender } = host.view.game!
    const seat = (id: string) => (id === host.me ? host : a.guest)
    seat(attacker).act({ type: 'attack', bout: 1, card: seat(attacker).view!.game!.hand[0]!, defender })
    await settle()
    seat(defender).act({ type: 'take', bout: 1 })
    await settle()
    clock += 60_000
    const again = await makeHost(saved!)
    expect(again.host.view.game!.taking).toBe(true)
    expect(again.host.takeEnds).toBe(clock + TAKE_COUNTDOWN)
    clock += TAKE_COUNTDOWN + TAKE_GRACE
    again.host.tick()
    expect(again.host.view.game!.bout).toBe(2)
  })

  it('ignores junk on the topic', async () => {
    const { host } = await makeHost()
    wire.deliver(`${secret.topic}/host`, 'not even base64 !!')
    wire.deliver(`${secret.topic}/host`, btoa('nonsense that is long enough to look sealed'))
    const a = await makeGuest('Ann')
    await settle()
    expect(a.guest.status).toBe('joined')
    expect(host.view.members).toHaveLength(2)
  })
})

describe('handing the room over', () => {
  /** Does what session.ts does in a browser: the guest's tab starts hosting. */
  async function makeHeir(name: string) {
    const identity = await newIdentity()
    const made = await makeGuest(name, Promise.resolve(identity))
    const heir: { guest: GuestRoom; host?: HostRoom; saved?: SavedRoom } = { guest: made.guest }
    made.guest.onHandover = (room, takenFrom) => {
      void loadIdentity(identity).then((id) => {
        heir.host = new HostRoom({ ...room, code, identity, takenFrom }, secret, id, made.relay, (r) => {
          if (r) heir.saved = structuredClone(r)
        }, now)
      })
    }
    return { ...made, heir, identity }
  }
  const step = async (...rooms: { tick(): void }[]) => {
    clock += 1000
    rooms.forEach((r) => r.tick())
    await settle()
  }

  it('moves the game, the seats and everyone listening to the new host', async () => {
    const { host } = await makeHost()
    const b = await makeHeir('Ben')
    const c = await makeGuest('Cat')
    await settle()
    host.addBot()
    const bot = host.view.members.at(-1)!.name
    host.setTheme('bar')
    host.setDeck('midnight')
    host.setSpeed('fast')
    host.start()
    await settle()
    const hands = [b, c].map((g) => g.guest.view!.game!.hand)
    expect(host.heirs.map((m) => m.name)).toEqual(['Ben', 'Cat'])
    host.handTo(b.guest.me)
    expect(host.handingTo).toBe('Ben')
    await settle()

    expect(host.status).toBe('handed')
    expect(saved).toBeNull()
    const next = b.heir.host!
    expect(next.view.game!.hand).toEqual(hands[0])
    expect(c.guest.status).toBe('joined')
    expect(c.guest.view!.game!.hand).toEqual(hands[1])
    expect([c.guest.view!.theme, c.guest.view!.deck, next.speed]).toEqual(['bar', 'midnight', 'fast'])
    expect(c.guest.view!.members.map((m) => [m.name, m.host, m.bot, m.online])).toEqual([
      ['Alex', false, true, true], ['Ben', true, false, true], ['Cat', false, false, true], [bot, false, true, true],
    ])

    for (let i = 0; i < 3000 && !next.view.game!.over; i++) {
      for (const room of [next, c.guest]) {
        const move = botMove(room.view!.game!, room.me)
        if (move) room.act(move)
      }
      await step(next, c.guest)
    }
    expect(next.view.game!.over).toBeDefined()
    next.toLobby()
    expect(next.view.members.map((m) => m.name)).toEqual(['Ben', 'Cat', bot])
  }, 60_000)

  it('gets there over a lossy, repeating, reordering relay', async () => {
    const { host } = await makeHost()
    const b = await makeHeir('Ben')
    const c = await makeGuest('Cat')
    await settle()
    host.start()
    await settle()
    const { hand } = c.guest.view!.game!
    wire.messy = true
    wire.loss = 0.5
    for (let i = 0; i < 300 && (host.status !== 'handed' || !c.guest.view!.members[1]!.host); i++) {
      if (!host.handingTo) host.handTo(b.guest.me)
      await step(host, b.heir.host ?? b.guest, c.guest)
    }
    expect(host.status).toBe('handed')
    expect(c.guest.view!.members.map((m) => m.host)).toEqual([false, true, false])
    expect(c.guest.view!.game!.hand).toEqual(hand)
  }, 60_000)

  it('changes nothing if the guest never answers', async () => {
    const { host } = await makeHost()
    const errors: string[] = []
    host.onError = (e) => errors.push(e)
    const b = await makeHeir('Ben')
    await settle()
    host.start()
    b.relay.set(false)
    host.handTo(b.guest.me)
    for (let i = 0; i < 9; i++) await step(host)
    expect(errors).toEqual(['Ben did not answer, so you are still the host'])
    expect([host.status, host.handingTo]).toEqual(['joined', undefined])
    expect(b.heir.host).toBeUndefined()
  })

  it('says so if the guest has just gone', async () => {
    const { host } = await makeHost()
    const b = await makeGuest('Ben')
    await settle()
    b.guest.leave()
    await settle()
    const errors: string[] = []
    host.onError = (e) => errors.push(e)
    host.handTo(b.guest.me)
    expect(errors).toHaveLength(1)
    expect(host.handingTo).toBeUndefined()
  })

  it('finishes after the old host reloads halfway, and never has two hosts', async () => {
    const { host, relay } = await makeHost()
    const b = await makeHeir('Ben')
    await settle()
    host.start()
    await settle()
    host.handTo(b.guest.me)
    // Ben agrees, but the room itself is lost on the way.
    await vi.waitFor(() => expect(saved!.handover).toBeDefined(), { interval: 0 })
    b.relay.set(false)
    await settle()
    relay.close()
    const { rev } = saved!
    const again = (await makeHost(structuredClone(saved!))).host
    expect(again.handingTo).toBe('Ben')
    again.act({ type: 'take', bout: 1 })
    expect(again.view.rev).toBe(rev)
    b.relay.set(true)
    await step(again)
    expect(again.status).toBe('handed')
    expect(b.heir.host!.view.members.find((m) => m.host)!.name).toBe('Ben')
  })

  it('finds a guest who was away while it changed hands twice', async () => {
    const { host } = await makeHost()
    const b = await makeHeir('Ben')
    const c = await makeHeir('Cat')
    const d = await makeGuest('Dan')
    await settle()
    host.start()
    await settle()
    const { hand } = d.guest.view!.game!
    d.relay.set(false)
    host.handTo(b.guest.me)
    await settle()
    b.heir.host!.handTo(c.guest.me)
    await settle()
    expect(b.heir.host!.status).toBe('handed')
    d.relay.set(true)
    await settle()
    expect(d.guest.status).toBe('joined')
    expect(d.guest.view!.members.find((m) => m.host)!.name).toBe('Cat')
    expect(d.guest.view!.game!.hand).toEqual(hand)
  })

  it('gives the old host their seat back if they return', async () => {
    const { host } = await makeHost()
    const { identity } = saved!
    const b = await makeHeir('Ben')
    await settle()
    host.start()
    const { hand } = host.view.game!
    host.handTo(b.guest.me)
    await settle()
    const back = await makeGuest('Alex', Promise.resolve(identity))
    await settle()
    expect(back.guest.view!.game!.hand).toEqual(hand)
    expect(b.heir.host!.view.members.map((m) => [m.name, m.bot])).toEqual([['Alex', false], ['Ben', false]])
  })
})
