import { asLevel, botMove } from '../engine/bot'
import type { Level } from '../engine/bot'
import { cryptoRandomInt } from '../engine/cards'
import { IllegalMove, MAX_PLAYERS, MIN_PLAYERS, newGame, play } from '../engine/game'
import type { Action, Game } from '../engine/game'
import { viewFor } from '../engine/view'
import { asTheme } from '../themes'
import type { ThemeId } from '../themes'
import type { Identity, RoomSecret, SavedIdentity } from './crypto'
import { Channel, cleanName, guestTopic, hostTopic } from './protocol'
import type { GuestMessage, HostMessage, Received, Room, RoomStatus, RoomView } from './protocol'
import type { Relay } from './relay'

interface Member {
  id: string
  name: string
  /** Missing for computer players. */
  pub?: string
  /** The computer is playing this seat. */
  bot: boolean
  /** Left for good; the seat goes when the game ends. */
  gone?: boolean
  losses: number
  /** Number of the last action handled, so a resent one isn't played twice. */
  acked: number
}

/** Enough to pick the room up again after the host reloads the page. */
export interface SavedRoom {
  code: string
  identity: SavedIdentity
  members: Member[]
  theme: ThemeId
  /** How well the computer players play. Missing in rooms saved before it could be chosen. */
  level?: Level
  game?: Game
  rev: number
}

const OFFLINE_AFTER = 14_000
const BOT_NAMES = ['Boris', 'Galina', 'Misha', 'Olga', 'Yuri']

export function newRoom(code: string, identity: SavedIdentity, name: string, theme: ThemeId = 'classic', level: Level = asLevel(null)): SavedRoom {
  const host = { id: identity.id, name: cleanName(name) || 'Host', pub: identity.pub, bot: false, losses: 0, acked: 0 }
  return { code, identity, members: [host], theme, level, rev: 0 }
}

/** The room's referee. Holds the only full copy of the game and tells each player their part. */
export class HostRoom implements Room {
  readonly isHost = true
  readonly me: string
  onChange = () => {}
  onError: (message: string) => void = () => {}
  private channel: Channel
  private lastSeen = new Map<string, number>()
  private online = new Set<string>()
  private closed = false

  constructor(
    private room: SavedRoom,
    private secret: RoomSecret,
    identity: Identity,
    private relay: Relay,
    private save: (room: SavedRoom | null) => void,
    private now: () => number = Date.now,
  ) {
    this.me = identity.id
    this.channel = new Channel(relay, secret, identity)
    this.channel.listen(hostTopic(secret), (m) => this.receive(m))
    relay.onStatus(() => this.onChange())
    this.commit()
  }

  get code(): string {
    return this.room.code
  }
  get view(): RoomView {
    return this.viewOf(this.me)
  }
  get status(): RoomStatus {
    if (this.closed) return 'closed'
    return this.relay.connected() ? 'joined' : 'offline'
  }

  get level(): Level {
    return asLevel(this.room.level)
  }
  get hasBots(): boolean {
    return this.room.members.some((m) => !m.pub)
  }

  private get playing(): boolean {
    return this.room.game !== undefined && !this.room.game.over
  }

  // --- What the host can do -------------------------------------------------------------------

  start(): void {
    if (this.playing) return
    this.room.members = this.room.members.filter((m) => !m.gone)
    const ids = this.room.members.map((m) => m.id)
    if (ids.length < MIN_PLAYERS) return this.onError('You need at least two players')
    this.room.game = newGame(ids, cryptoRandomInt)
    this.commit()
  }

  /** After a game, back to the lobby, where people and bots can be added or removed. */
  toLobby(): void {
    if (this.playing) return
    this.room.members = this.room.members.filter((m) => !m.gone)
    delete this.room.game
    this.commit()
  }

  setTheme(theme: ThemeId): void {
    if (theme === this.room.theme) return
    this.room.theme = theme
    this.commit()
  }

  /** Can change in the middle of a game, and counts from the next move. */
  setLevel(level: Level): void {
    if (level === this.level) return
    this.room.level = level
    this.commit()
  }

  addBot(): void {
    if (this.playing || this.room.members.length >= MAX_PLAYERS) return
    const name = BOT_NAMES.find((n) => !this.room.members.some((m) => m.name === n))!
    this.room.members.push({ id: `bot-${crypto.randomUUID()}`, name, bot: true, losses: 0, acked: 0 })
    this.commit()
  }

  /** Removes someone. In the middle of a game the computer plays their hand out. */
  remove(id: string): void {
    const member = this.member(id)
    if (!member || id === this.me) return
    if (member.pub) this.send(member, { t: 'removed' })
    this.drop(member)
  }

  /** Lets the computer play for someone who lost their connection, until they return. */
  coverFor(id: string): void {
    const member = this.member(id)
    if (!member || id === this.me || this.online.has(id)) return
    member.bot = true
    this.commit()
  }

  act(action: Action): void {
    const error = this.apply(this.me, action)
    if (error) this.onError(error)
  }

  leave(): void {
    for (const m of this.guests()) this.send(m, { t: 'closed' })
    this.closed = true
    this.save(null)
    void this.channel.flushed().then(() => this.relay.close())
  }

  tick(): void {
    if (this.closed) return
    const before = this.online.size
    for (const [id, at] of this.lastSeen) if (this.now() - at > OFFLINE_AFTER) this.online.delete(id)
    if (this.online.size !== before) this.commit()

    const { game } = this.room
    if (!game || game.over) return
    for (const m of this.room.members) {
      // Someone who dropped out gets the best stand-in there is, whatever the level.
      const move = m.bot && botMove(viewFor(game, m.id), m.id, m.pub ? 'hard' : this.level)
      if (move) {
        this.apply(m.id, move)
        return
      }
    }
  }

  // --- Guests ---------------------------------------------------------------------------------

  private receive({ from, pub, secure, body }: Received): void {
    if (this.closed) return
    const message = body as GuestMessage
    let member = this.member(from)

    if (message.t === 'hello') {
      if (!member || member.gone) {
        if (!member && this.room.members.length >= MAX_PLAYERS) {
          return this.channel.send(guestTopic(this.secret, from), { t: 'full' } satisfies HostMessage, pub)
        }
        if (!member) {
          member = { id: from, name: '', pub, bot: false, losses: 0, acked: 0 }
          this.room.members.push(member)
        }
        delete member.gone
      }
      member.name = this.uniqueName(cleanName(message.name) || 'Guest', from)
      this.markSeen(member)
      this.commit()
      return
    }

    if (!secure) return
    if (!member || member.gone) {
      // Someone the host removed, or a room rebuilt without them: they need to say hello again.
      return this.channel.send(guestTopic(this.secret, from), { t: 'removed' } satisfies HostMessage, pub)
    }
    switch (message.t) {
      case 'ping': {
        if (this.markSeen(member)) this.commit()
        else if (message.rev !== this.room.rev) this.sendState(member)
        else this.send(member, { t: 'pong' })
        break
      }
      case 'act': {
        const changed = this.markSeen(member)
        if (!(message.n > member.acked)) return this.sendState(member)
        member.acked = message.n
        const error = this.apply(from, message.action)
        if (error !== null) {
          if (changed) this.commit()
          this.sendState(member, error)
        }
        break
      }
      case 'leave':
        this.drop(member)
        break
    }
  }

  /** Returns true if this brought them back. */
  private markSeen(member: Member): boolean {
    this.lastSeen.set(member.id, this.now())
    const back = !this.online.has(member.id) || member.bot
    this.online.add(member.id)
    member.bot = false
    return back
  }

  private drop(member: Member): void {
    this.online.delete(member.id)
    this.lastSeen.delete(member.id)
    if (this.playing && this.room.game!.players.some((p) => p.id === member.id)) {
      member.bot = true
      member.gone = true
    } else {
      this.room.members = this.room.members.filter((m) => m !== member)
    }
    this.commit()
  }

  private uniqueName(name: string, id: string): string {
    const taken = new Set(this.room.members.filter((m) => m.id !== id).map((m) => m.name))
    let out = name
    for (let i = 2; taken.has(out); i++) out = `${name} ${i}`
    return out
  }

  // --- State ----------------------------------------------------------------------------------

  /** Returns null if the move was made, otherwise what to tell the player (perhaps nothing). */
  private apply(id: string, action: Action): string | null {
    if (!this.room.game) return 'The game has not started'
    try {
      this.room.game = play(this.room.game, id, action)
    } catch (err) {
      // Pressing "done" just as the round moves on needs no scolding; the new state says it all.
      if (err instanceof IllegalMove) return action.type === 'done' ? '' : err.message
      throw err
    }
    const durak = this.room.game.over?.durak
    if (durak) this.member(durak)!.losses++
    this.commit()
    return null
  }

  private commit(): void {
    this.room.rev++
    // Saved before it is sent, so after a reload the host is never behind its guests.
    this.save(this.room)
    for (const m of this.guests()) this.sendState(m)
    this.onChange()
  }

  private member(id: string): Member | undefined {
    return this.room.members.find((m) => m.id === id)
  }
  private guests(): Member[] {
    return this.room.members.filter((m) => m.pub && m.id !== this.me && !m.gone)
  }

  private viewOf(id: string): RoomView {
    const { members, game, rev } = this.room
    return {
      rev,
      theme: asTheme(this.room.theme),
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        host: m.id === this.me,
        online: m.id === this.me || m.bot || this.online.has(m.id),
        bot: m.bot,
        losses: m.losses,
      })),
      ...(game && { game: viewFor(game, id) }),
    }
  }

  private sendState(m: Member, error?: string): void {
    this.send(m, { t: 'state', view: this.viewOf(m.id), acked: m.acked, ...(error && { error }) })
  }
  private send(m: Member, message: HostMessage): void {
    this.channel.send(guestTopic(this.secret, m.id), message, m.pub)
  }
}
