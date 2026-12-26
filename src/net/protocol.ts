import { fingerprint, open, seal, sharedKey } from './crypto'
import type { Identity, RoomSecret } from './crypto'
import type { Relay } from './relay'
import type { Action } from '../engine/game'
import type { GameView } from '../engine/view'
import type { ThemeId } from '../themes'

export interface MemberView {
  id: string
  name: string
  host: boolean
  online: boolean
  /** Played by the computer, either because it is a bot or because the person left. */
  bot: boolean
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
  game?: GameView
}

export type GuestMessage =
  | { t: 'hello'; name: string }
  | { t: 'ping'; rev: number }
  | { t: 'act'; n: number; action: Action }
  | { t: 'leave' }

export type HostMessage =
  | { t: 'state'; view: RoomView; acked: number; error?: string }
  | { t: 'pong' }
  | { t: 'full' }
  | { t: 'removed' }
  | { t: 'closed' }

/** What the interface needs, whether this browser hosts the room or joined it. */
export interface Room {
  readonly code: string
  readonly me: string
  readonly isHost: boolean
  readonly view: RoomView | null
  readonly status: RoomStatus
  act(action: Action): void
  leave(): void
  /** Called about once a second. */
  tick(): void
  onChange: () => void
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

interface Envelope {
  id: string
  pub: string
  /** Readable by the room; only used for a guest's first hello. */
  body?: unknown
  /** Readable by one person. */
  box?: string
}

export interface Received {
  from: string
  pub: string
  /** False for a hello sent before the guest knew the host's key. */
  secure: boolean
  body: unknown
}

export const hostTopic = (secret: RoomSecret): string => `${secret.topic}/host`
export const guestTopic = (secret: RoomSecret, id: string): string => `${secret.topic}/${id}`

/** Encrypts, decrypts and drops duplicates. Handles messages strictly in arrival order. */
export class Channel {
  private seen = new Set<string>()
  private keys = new Map<string, Promise<CryptoKey>>()
  private inbox: Promise<void> = Promise.resolve()
  private outbox: Promise<void> = Promise.resolve()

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
    // Chained so that messages leave in the order they were sent.
    this.outbox = this.outbox
      .then(async () => {
        const id = crypto.randomUUID()
        const envelope: Envelope = toPub
          ? { id, pub: this.me.pub, box: await seal(await this.keyFor(toPub), body, topic) }
          : { id, pub: this.me.pub, body }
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
    const secure = envelope.box !== undefined
    const body = secure ? await open(await this.keyFor(envelope.pub), envelope.box!, topic) : envelope.body
    return { from: await fingerprint(envelope.pub), pub: envelope.pub, secure, body }
  }

  private keyFor(pub: string): Promise<CryptoKey> {
    let key = this.keys.get(pub)
    if (!key) this.keys.set(pub, (key = sharedKey(this.me, pub)))
    return key
  }
}

export const cleanName = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 16) : ''
