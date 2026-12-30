import { IV, fingerprint, fromBase64, open, openBytes, seal, sealBytes, sharedKey, toBase64 } from './crypto'
import type { Identity, RoomSecret } from './crypto'
import { CAN_PACK, pack, unpack } from './pack'
import type { Relay } from './relay'
import type { Level, Speed } from '../engine/bot'
import type { Action, Game } from '../engine/game'
import type { GameView } from '../engine/view'
import type { DeckId, ThemeId } from '../themes'
import type { Reaction } from './reactions'

export interface MemberView {
  id: string
  name: string
  host: boolean
  online: boolean
  /** Played by the computer, either because it is a bot or because the person left. */
  bot: boolean
  /** The game has been waiting a while for them, though they are connected. */
  stalled?: boolean
  /** Left for good. They are only still listed because the computer is playing out their hand. */
  gone?: boolean
  /** Games lost since the room opened. */
  losses: number
}

/** Everything one person can see. Sent whole on every change, so a lost message never matters. */
export interface RoomView {
  /** Goes up with every change; anything older than what we have is ignored. */
  rev: number
  members: MemberView[]
  /** The host's choice of table, shared by everyone. */
  theme: ThemeId
  /** The host's choice of card backs. */
  deck: DeckId
  game?: GameView
  /**
   * Milliseconds left to add cards to a table that is being taken, when this was sent. Not a time of
   * day, because people's clocks don't agree.
   */
  takeLeft?: number
  /** Only computers are left in the game, so it can be fast-forwarded, or already is. */
  forward?: 'can' | 'on'
  /** Name of whoever lost the game just finished. They may have left since. */
  durak?: string
}

export type GuestMessage =
  /** Sent in the open to find the host, then again in private: only that one proves who it is from. */
  | { t: 'hello'; name: string }
  | { t: 'ping'; rev: number }
  | { t: 'act'; n: number; action: Action }
  /** Takes their seat back from the computer. */
  | { t: 'back' }
  | { t: 'react'; what: Reaction }
  /** Has the computers play the rest of the game quickly, once nobody else is left in it. */
  | { t: 'forward' }
  | { t: 'leave' }
  /** "I am here and can host": the answer to an offer. */
  | { t: 'accept' }
  /** "I have the room and am hosting it", to the host who handed it over. */
  | { t: 'hosting' }

export type HostMessage =
  | { t: 'state'; view: RoomView; acked: number; error?: string }
  | { t: 'pong' }
  /** Someone at the table laughed, groaned and so on. Sent once: if it gets lost, the moment has passed anyway. */
  | { t: 'reaction'; from: string; what: Reaction }
  | { t: 'full' }
  | { t: 'removed' }
  | { t: 'closed' }
  /** Asks whether this guest could take over as host. */
  | { t: 'offer' }
  /** The whole room, to the guest who hosts it from now on. */
  | { t: 'handover'; room: HandedRoom }
  /** Listen to this new host instead. Passed on by them, but sealed by the old one, so it can be trusted. */
  | { t: 'moved'; to: string }

/** Someone with a seat, as the host keeps track of them. */
export interface Member {
  id: string
  name: string
  /** Missing for computer players. */
  pub?: string
  /** The computer is playing this seat. */
  bot: boolean
  /** The host put the computer in though they are connected. They get the seat back by asking for it. */
  idle?: boolean
  /** Left for good; the seat goes when the game ends. */
  gone?: boolean
  losses: number
  /** Number of the last action handled, so a resent one isn't played twice. */
  acked: number
}

/** A 'moved' message for one guest, sealed by a former host for whoever hosts now to pass on. */
export interface Notice {
  /** The guest it is for. */
  id: string
  /** The former host who sealed it. */
  pub: string
  box: string
}

/** What the host chooses for the room. */
export interface RoomSettings {
  theme: ThemeId
  deck: DeckId
  /** How well the computer players play. */
  level: Level
  /** How long they take over each move. */
  speed: Speed
}

/** Everything a room is, apart from who hosts it. Settings are missing in rooms saved before they existed. */
export interface RoomState extends Partial<RoomSettings> {
  members: Member[]
  game?: Game
  /** Name of whoever lost the game just finished. */
  durak?: string
  /** People the host removed, who can't come back unless the host lets them. */
  removed?: { id: string; name: string }[]
  /** For guests who missed the room changing hands, oldest first. */
  notices?: Notice[]
  rev: number
}

export interface HandedRoom extends RoomState {
  /** Who was connected, so that nobody looks gone just because the host is new. */
  online: string[]
}

/** What the interface needs, whether this browser hosts the room or joined it. */
export interface Room {
  readonly code: string
  readonly me: string
  readonly isHost: boolean
  readonly view: RoomView | null
  readonly status: RoomStatus
  /** When the time to add cards to a table being taken runs out, by this browser's clock. */
  readonly takeEnds: number | undefined
  act(action: Action): void
  /** Takes your seat back from the computer. */
  back(): void
  /** Shows everyone else at the table a reaction. Returns whether it was sent: too many in a row are not. */
  react(what: Reaction): boolean
  /** Plays the rest of the game quickly for everyone, if only computers are left in it. */
  forward(): void
  leave(): void
  /** Called about once a second. */
  tick(): void
  onChange: () => void
  /** Someone else reacted. */
  onReaction: (from: string, what: Reaction) => void
  onError: (message: string) => void
}

export type RoomStatus =
  /** No relay reachable from this browser. */
  | 'offline'
  /** Relay reachable, host not heard from (yet, or any more). */
  | 'searching'
  | 'joined'
  | 'full'
  | 'removed'
  | 'closed'
  /** This browser was hosting, and someone else is now. */
  | 'handed'

/**
 * How messages were wrapped before they were packed: as text in text. Everyone can still read it, and it is how two people
 * begin, because a page that was opened before an update understands nothing else.
 */
interface Envelope {
  id: string
  pub: string
  /** Readable by the room, and could be from anyone in it. Only used for a guest's first hello. */
  body?: unknown
  /** Readable by one person. */
  box?: string
  /** Whoever sent this can read packed messages. */
  packs?: true
}

/**
 * A packed message is this byte, which text never starts with, and then sealed for the room: the key of the sender, whether
 * the rest is sealed again for one person, and the rest.
 */
const PACKED = 0
const PUB = 65

export interface Received {
  from: string
  pub: string
  /** False for a hello sent before the guest knew the host's key. The sender is only a claim. */
  secure: boolean
  body: unknown
}

export const hostTopic = (secret: RoomSecret): string => `${secret.topic}/host`
export const guestTopic = (secret: RoomSecret, id: string): string => `${secret.topic}/${id}`

const MISDIRECTED = Symbol('misdirected')

/** Encrypts, decrypts and drops duplicates. Handles messages strictly in arrival order. */
export class Channel {
  private seen = new Set<string>()
  private keys = new Map<string, Promise<CryptoKey>>()
  /** Everyone who is known to read packed messages, by public key. */
  private packs = new Set<string>()
  private inbox: Promise<void> = Promise.resolve()
  private outbox: Promise<void> = Promise.resolve()
  /** Someone sent a message sealed for a different host. The sender is only a claim. */
  onMisdirected: (from: string) => void = () => {}

  constructor(
    private relay: Relay,
    private secret: RoomSecret,
    private me: Identity,
  ) {}

  listen(topic: string, onMessage: (m: Received) => void): void {
    this.relay.subscribe(topic, (payload) => {
      this.inbox = this.inbox.then(async () => {
        try {
          const received = await this.receive(topic, payload)
          if (received) onMessage(received)
        } catch (err) {
          // Public topics can carry anything. Junk must not stop the room.
          console.warn('Ignored a message', err)
        }
      })
    })
  }

  send(topic: string, body: unknown, toPub?: string): void {
    this.post(topic, async () => {
      if (toPub && this.packs.has(toPub)) return this.wrap(topic, body, toPub)
      return this.envelope(topic, { pub: this.me.pub, ...(toPub ? { box: await this.box(topic, body, toPub) } : { body }) })
    })
  }

  /** Seals a message for one person, to be sent later or by someone else. */
  async box(topic: string, body: unknown, toPub: string): Promise<string> {
    return seal(await this.keyFor(toPub), body, topic)
  }

  /** Passes on a message that someone else sealed. */
  forward(topic: string, pub: string, box: string): void {
    this.post(topic, () => this.envelope(topic, { pub, box }))
  }

  private envelope(topic: string, rest: Omit<Envelope, 'id'>): Promise<string> {
    const envelope: Envelope = { id: crypto.randomUUID(), ...rest, ...(CAN_PACK && rest.pub === this.me.pub && { packs: true }) }
    return seal(this.secret.key, envelope, topic)
  }

  private async wrap(topic: string, body: unknown, toPub: string): Promise<Uint8Array> {
    const box = await sealBytes(await this.keyFor(toPub), await pack(body), topic)
    const inner = new Uint8Array(PUB + box.length)
    inner.set(fromBase64(this.me.pub))
    inner.set(box, PUB)
    const sealed = await sealBytes(this.secret.key, inner, topic)
    const out = new Uint8Array(1 + sealed.length)
    out[0] = PACKED
    out.set(sealed, 1)
    return out
  }

  private post(topic: string, make: () => Promise<string | Uint8Array>): void {
    // Chained so that messages leave in the order they were sent.
    this.outbox = this.outbox
      .then(async () => this.relay.publish(topic, await make()))
      .catch((err) => console.warn('Could not send', err))
  }

  /** Resolves once everything sent so far has been handed to the relay. */
  flushed(): Promise<void> {
    return this.outbox
  }

  private isNew(id: string): boolean {
    if (this.seen.has(id)) return false
    this.seen.add(id)
    if (this.seen.size > 1000) this.seen.delete(this.seen.values().next().value!)
    return true
  }

  private async receive(topic: string, payload: string | Uint8Array): Promise<Received | null> {
    if (typeof payload === 'string') return this.unfold(topic, payload)
    if (payload[0] !== PACKED) return this.unfold(topic, new TextDecoder().decode(payload))
    const sealed = Uint8Array.from(payload.subarray(1))
    // The same message comes through every relay, and its random start tells it from any other.
    const id = toBase64(sealed.subarray(0, IV))
    if (this.seen.has(id)) return null
    const inner = await openBytes(this.secret.key, sealed, topic)
    if (!this.isNew(id)) return null
    const pub = toBase64(inner.subarray(0, PUB))
    if (pub === this.me.pub) return null
    this.packs.add(pub)
    return this.unseal(pub, async (key) => unpack(await openBytes(key, inner.slice(PUB), topic)))
  }

  private async unfold(topic: string, payload: string): Promise<Received | null> {
    const envelope = (await open(this.secret.key, payload, topic)) as Envelope
    const { id, pub, box, body } = envelope
    if (pub === this.me.pub || !this.isNew(id)) return null
    if (CAN_PACK && envelope.packs) this.packs.add(pub)
    if (box === undefined) return { from: await fingerprint(pub), pub, secure: false, body }
    return this.unseal(pub, (key) => open(key, box, topic))
  }

  private async unseal(pub: string, how: (key: CryptoKey) => Promise<unknown>): Promise<Received | null> {
    const from = await fingerprint(pub)
    const body = await how(await this.keyFor(pub)).catch(() => MISDIRECTED)
    if (body !== MISDIRECTED) return { from, pub, secure: true, body }
    this.onMisdirected(from)
    return null
  }

  private keyFor(pub: string): Promise<CryptoKey> {
    let key = this.keys.get(pub)
    if (!key) this.keys.set(pub, (key = sharedKey(this.me, pub)))
    return key
  }
}

export const cleanName = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 16) : ''
