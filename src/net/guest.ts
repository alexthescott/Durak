import type { Action } from '../engine/game'
import type { Identity, RoomSecret } from './crypto'
import { Channel, guestTopic, hostTopic } from './protocol'
import type { GuestMessage, HostMessage, Received, Room, RoomStatus, RoomView } from './protocol'
import type { Relay } from './relay'

const PING_EVERY = 4_000
const RESEND_AFTER = 2_000
const HOST_LOST_AFTER = 14_000

/** A seat in someone else's room. Shows what the host sends and asks the host to make moves. */
export class GuestRoom implements Room {
  readonly isHost = false
  readonly me: string
  view: RoomView | null = null
  onChange = () => {}
  onError: (message: string) => void = () => {}
  private channel: Channel
  private hostPub: string | undefined
  private ended: 'full' | 'removed' | 'closed' | undefined
  private pending: { n: number; action: Action; sentAt: number } | undefined
  private lastHeard = -Infinity
  private lastPing = -Infinity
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
    this.pending = { n: this.now(), action, sentAt: this.now() }
    this.sendPending()
  }

  leave(): void {
    if (!this.ended) this.send({ t: 'leave' })
    this.ended ??= 'closed'
    void this.channel.flushed().then(() => this.relay.close())
  }

  tick(): void {
    if (this.ended) return
    const now = this.now()
    if (this.pending && now - this.pending.sentAt >= RESEND_AFTER) {
      this.pending.sentAt = now
      this.sendPending()
    }
    if (now - this.lastPing >= PING_EVERY) this.greet()
    this.refresh()
  }

  /** Says hello until the host answers, then checks in with the version we have. */
  greet(): void {
    if (this.ended) return
    this.lastPing = this.now()
    if (this.view) this.send({ t: 'ping', rev: this.view.rev })
    else this.send({ t: 'hello', name: this.name })
  }

  private receive({ pub, secure, body }: Received): void {
    // The first to answer is the host for good; nobody else can take over with a different key.
    if (!secure || this.ended || (this.hostPub && pub !== this.hostPub)) return
    this.hostPub = pub
    this.lastHeard = this.now()
    const message = body as HostMessage
    switch (message.t) {
      case 'state':
        if (this.pending && message.acked >= this.pending.n) this.pending = undefined
        if (!this.view || message.view.rev >= this.view.rev) this.view = message.view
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
    this.channel.send(hostTopic(this.secret), message, message.t === 'hello' ? undefined : this.hostPub)
  }
}
