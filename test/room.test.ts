import { beforeEach, describe, expect, it } from 'vitest'
import { botMove } from '../src/engine/bot'
import { cleanCode, isCode, loadIdentity, newCode, newIdentity, roomSecret } from '../src/net/crypto'
import type { RoomSecret } from '../src/net/crypto'
import { GuestRoom } from '../src/net/guest'
import { HostRoom, newRoom } from '../src/net/host'
import type { SavedRoom } from '../src/net/host'
import type { Relay } from '../src/net/relay'

/** An in-memory relay that can lose, repeat and reorder messages like the real ones may. */
class Wire {
  subs: { relay: FakeRelay; topic: string; cb: (p: string) => void }[] = []
  log: string[] = []
  loss = 0
  messy = false
  inFlight = 0
  deliver(topic: string, payload: string): void {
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
  subscribe(topic: string, cb: (p: string) => void) {
    this.wire.subs.push({ relay: this, topic, cb })
  }
  publish(topic: string, payload: string) {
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
    expect(wire.log.join()).not.toMatch(/Hearts|Spades|Ann/)
    // Even with the room code, Ben can only open the outer layer of what Ann is sent.
    const { open } = await import('../src/net/crypto')
    let opened = 0
    for (const payload of wire.log) {
      const outer = await open(secret.key, payload, `${secret.topic}/${a.guest.me}`).catch(() => null)
      if (!outer) continue
      opened++
      expect(JSON.stringify(outer)).not.toMatch(/Hearts|Spades/)
      expect(outer).toHaveProperty('box')
    }
    expect(opened).toBeGreaterThan(0)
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
    host.coverFor(a.guest.me)
    expect(host.view.members[1]!.bot).toBe(false) // still counted as online
    clock += 20_000
    host.tick()
    expect(host.view.members[1]!.online).toBe(false)
    host.coverFor(a.guest.me)
    expect(host.view.members[1]!.bot).toBe(true)
    a.relay.set(true)
    await settle()
    expect(host.view.members[1]).toMatchObject({ bot: false, online: true })
  })

  it('hands a leaver’s cards to the computer and frees the seat afterwards', async () => {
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
      host.tick()
    }
    expect(host.view.game!.over).toBeDefined()
    host.toLobby()
    expect(host.view.game).toBeUndefined()
    expect(host.view.members).toHaveLength(2)
    host.start()
    expect(host.view.members.map((m) => m.name)).not.toContain('Ann')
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
