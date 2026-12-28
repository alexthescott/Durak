import { fingerprint, open, seal, sharedKey } from './crypto'
import type { Identity, RoomSecret } from './crypto'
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

interface Envelope {
  id: string
  pub: string
  /** Readable by the room, and could be from anyone in it. Only used for a guest's first hello. */
  body?: unknown
  /** Readable by one person. */
  box?: string
}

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
    this.post(topic, async () => ({ pub: this.me.pub, ...(toPub ? { box: await this.box(topic, body, toPub) } : { body }) }))
  }

  /** Seals a message for one person, to be sent later or by someone else. */
  async box(topic: string, body: unknown, toPub: string): Promise<string> {
    return seal(await this.keyFor(toPub), body, topic)
  }

  /** Passes on a message that someone else sealed. */
  forward(topic: string, pub: string, box: string): void {
    this.post(topic, async () => ({ pub, box }))
  }

  private post(topic: string, make: () => Promise<Omit<Envelope, 'id'>>): void {
    // Chained so that messages leave in the order they were sent.
    this.outbox = this.outbox
      .then(async () => {
        const envelope: Envelope = { id: crypto.randomUUID(), ...(await make()) }
        this.relay.publish(topic, await seal(this.secret.key, envelope, topic))
      })
      .catch((err) => console.warn('Could not send', err))
  }

  /** Resolves once everything sent so far has been handed to the relay. */
  flushed(): Promise<void> {
    return this.outbox
  }

  private async receive(topic: string, payload: string): Promise<Received | null> {
    const envelope = (await open(this.secret.key, payload, topic)) as Envelope
    if (envelope.pub === this.me.pub || this.seen.has(envelope.id)) return null
    this.seen.add(envelope.id)
    if (this.seen.size > 1000) this.seen.delete(this.seen.values().next().value!)
    const from = await fingerprint(envelope.pub)
    if (envelope.box === undefined) return { from, pub: envelope.pub, secure: false, body: envelope.body }
    const key = await this.keyFor(envelope.pub)
    const body = await open(key, envelope.box, topic).catch(() => MISDIRECTED)
    if (body !== MISDIRECTED) return { from, pub: envelope.pub, secure: true, body }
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
