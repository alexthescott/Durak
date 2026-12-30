import type { Action } from '../engine/game'
import type { Identity, RoomSecret } from './crypto'
import { Channel, guestTopic, hostTopic } from './protocol'
import type { GuestMessage, HandedRoom, HostMessage, Received, Room, RoomStatus, RoomView } from './protocol'
import { REACT_EVERY, asReaction } from './reactions'
import type { Reaction } from './reactions'
import type { Relay } from './relay'

const PING_EVERY = 4_000
const RESEND_AFTER = 2_000
const HOST_LOST_AFTER = 14_000

/** A seat in someone else's room. Shows what the host sends and asks the host to make moves. */
export class GuestRoom implements Room {
  readonly isHost = false
  readonly me: string
  view: RoomView | null = null
  takeEnds: number | undefined
  onChange = () => {}
  onReaction: Room['onReaction'] = () => {}
  onError: (message: string) => void = () => {}
  /** The host left and this browser hosts the room from now on. `from` is their public key. */
  onHandover: (room: HandedRoom, from: string) => void = () => {}
  private channel: Channel
  private hostPub: string | undefined
  /** The host knows who we are for certain, and that we are here. */
  private introduced = false
  private promoted = false
  private ended: 'full' | 'removed' | 'closed' | undefined
  private pending: { n: number; action: Action; sentAt: number } | undefined
  /** The last move the host has dealt with. */
  private acked = 0
  private lastHeard = -Infinity
  private lastPing = -Infinity
  private lastReaction = -Infinity
  private shown: RoomStatus = 'offline'

  constructor(
    readonly code: string,
    private name: string,
    private secret: RoomSecret,
    identity: Identity,
    private relay: Relay,
    private now: () => number = Date.now,
  ) {
    this.me = identity.id
    this.channel = new Channel(relay, secret, identity)
    this.channel.listen(guestTopic(secret, identity.id), (m) => this.receive(m))
    relay.onStatus(() => {
      if (relay.connected()) this.greet()
      this.refresh()
    })
    if (relay.connected()) this.greet()
  }

  get status(): RoomStatus {
    if (this.ended) return this.ended
    if (!this.relay.connected()) return 'offline'
    return this.now() - this.lastHeard < HOST_LOST_AFTER ? 'joined' : 'searching'
  }

  act(action: Action): void {
    // One move at a time: the next one depends on how the host answers this one.
    if (this.pending || !this.hostPub) return
    // Counts on from the last move even if this computer's clock was set back, or the host would take
    // every new move for an old one.
    this.pending = { n: Math.max(this.now(), this.acked + 1), action, sentAt: this.now() }
    this.sendPending()
  }

  back(): void {
    this.send({ t: 'back' })
  }

  react(what: Reaction): boolean {
    if (this.status !== 'joined' || this.now() - this.lastReaction < REACT_EVERY) return false
    this.lastReaction = this.now()
    this.send({ t: 'react', what })
    return true
  }

  forward(): void {
    this.send({ t: 'forward' })
  }

  leave(): void {
    if (!this.ended) this.send({ t: 'leave' })
    this.ended ??= 'closed'
    void this.channel.flushed().then(() => this.relay.close())
  }

  tick(): void {
    if (this.ended || this.promoted) return
    const now = this.now()
    if (this.pending && now - this.pending.sentAt >= RESEND_AFTER) {
      this.pending.sentAt = now
      this.sendPending()
    }
    if (now - this.lastPing >= PING_EVERY) this.greet()
    this.refresh()
  }

  /** Says hello until the host has let us in, then checks in with the version we have. */
  greet(): void {
    if (this.ended || this.promoted) return
    this.lastPing = this.now()
    if (this.introduced && this.view) this.send({ t: 'ping', rev: this.view.rev })
    else this.send({ t: 'hello', name: this.name })
  }

  private receive({ pub, secure, body }: Received): void {
    // The first to answer is the host for good; nobody else can take over with a different key.
    if (!secure || this.ended || this.promoted || (this.hostPub && pub !== this.hostPub)) return
    const first = !this.hostPub
    this.hostPub = pub
    this.lastHeard = this.now()
    const message = body as HostMessage
    switch (message.t) {
      case 'state':
        this.acked = Math.max(this.acked, message.acked)
        if (this.pending && message.acked >= this.pending.n) this.pending = undefined
        // A repeat of what we already have may be late, so it can't tell us how much time is left.
        if (!this.view || message.view.rev > this.view.rev) {
          const { takeLeft } = message.view
          this.takeEnds = takeLeft === undefined ? undefined : this.now() + takeLeft
        }
        if (!this.view || message.view.rev >= this.view.rev) this.view = message.view
        this.introduced ||= !first && message.view.members.some((m) => m.id === this.me && m.online && !m.bot)
        // Now that we know the host's key, say hello again in a way that proves who we are.
        if (first) this.greet()
        this.shown = this.status
        this.onChange()
        if (message.error) this.onError(message.error)
        return
      case 'full':
      case 'removed':
      case 'closed':
        this.ended = message.t
        break
      case 'pong':
        break
      case 'reaction': {
        const what = asReaction(message.what)
        if (what && this.view) this.onReaction(message.from, what)
        break
      }
      case 'offer':
        this.send({ t: 'accept' })
        break
      case 'handover':
        this.promoted = true
        return this.onHandover(message.room, pub)
      case 'moved':
        this.hostPub = message.to
        this.greet()
        this.sendPending()
        break
    }
    this.refresh()
  }

  private refresh(): void {
    if (this.status === this.shown) return
    this.shown = this.status
    this.onChange()
  }

  private sendPending(): void {
    if (this.pending) this.send({ t: 'act', n: this.pending.n, action: this.pending.action })
  }
  private send(message: GuestMessage): void {
    // Only the first hello can go out before the host's key is known.
    if (!this.hostPub && message.t !== 'hello') return
    this.channel.send(hostTopic(this.secret), message, this.hostPub)
  }
}
