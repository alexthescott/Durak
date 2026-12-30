import { asLevel, asSpeed, botMove } from '../engine/bot'
import type { Level, Speed } from '../engine/bot'
import { cryptoRandomInt } from '../engine/cards'
import { memoryOf } from '../engine/expert'
import { IllegalMove, MAX_PLAYERS, MIN_PLAYERS, endTake, newGame, play } from '../engine/game'
import type { Action } from '../engine/game'
import { viewFor, waitingOn } from '../engine/view'
import { asDeck, asTheme } from '../themes'
import type { DeckId, ThemeId } from '../themes'
import type { Identity, RoomSecret, SavedIdentity } from './crypto'
import { botName } from './names'
import { Channel, cleanName, guestTopic, hostTopic } from './protocol'
import type { GuestMessage, HandedRoom, HostMessage, Member, Received, Room, RoomSettings, RoomState, RoomStatus, RoomView } from './protocol'
import { REACT_EVERY, asReaction } from './reactions'
import type { Reaction } from './reactions'
import type { Relay } from './relay'

/** Enough to pick the room up again after the host reloads the page. */
export interface SavedRoom extends RoomState {
  code: string
  identity: SavedIdentity
  /** Who was connected when this browser was handed the room. */
  online?: string[]
  /** The former host who handed this browser the room, by public key. */
  takenFrom?: string
  /** The room is this guest's now. Nothing changes here any more; they only need to hear about it. */
  handover?: { id: string; name: string }
}

const OFFLINE_AFTER = 14_000
/** How long the game waits for someone who is connected before the host is offered a stand-in. */
export const STALLED_AFTER = 30_000
/** How long everyone gets to add a card once a defender decides to take the table. */
export const TAKE_COUNTDOWN = 3_000
/** A card played as the countdown ends still has to travel here, and a tie goes to the attacker. */
export const TAKE_GRACE = 500
/**
 * How long the game has to stand still before a computer moves. They move on the tick, once a
 * second, so with people it comes to about 1, 3 and 5 seconds.
 */
const THINKING: Record<Speed, number> = { fast: 500, medium: 2_500, slow: 4_500 }
/** While someone takes the table, everyone has to be quick, or slow computers could never add a card. */
const THINKING_QUICKLY = 1_500
/** Time between moves while the rest of a game is fast-forwarded: quick, but the cards can still be followed. */
export const FORWARD_EVERY = 120
/** How long the Experts at the table may think in one go, in milliseconds. The page stands still meanwhile, and there can be several. */
const EXPERTS_SHARE = 120
/** Reactions sent right on time can arrive a little closer together than that. */
const REACT_GRACE = 300
/** How long a guest gets to say they can take the room over. */
const OFFER_LASTS = 8_000

export function newRoom(code: string, identity: SavedIdentity, name: string, settings: Partial<RoomSettings> = {}): SavedRoom {
  const host = { id: identity.id, name: cleanName(name) || 'Host', pub: identity.pub, bot: false, losses: 0, acked: 0 }
  return { code, identity, members: [host], ...settings, rev: 0 }
}

/** The room's referee. Holds the only full copy of the game and tells each player their part. */
export class HostRoom implements Room {
  readonly isHost = true
  readonly me: string
  /** Not saved: after a reload, or a change of host, the countdown starts again. */
  takeEnds: number | undefined
  onChange = () => {}
  onReaction: Room['onReaction'] = () => {}
  onError: (message: string) => void = () => {}
  private channel: Channel
  private lastSeen = new Map<string, number>()
  private online = new Set<string>()
  private stalled = new Set<string>()
  private lastReactions = new Map<string, number>()
  private lastMove: number
  /** When the computers last saw something new, or last had a think. */
  private thinkingSince: number
  /** Someone has been asked to take the room over, but hasn't answered yet. */
  private offer: { id: string; at: number } | undefined
  private handed: Promise<HandedRoom> | undefined
  private ended: 'closed' | 'handed' | undefined
  /** The rest of the game is being played quickly. Not saved: after a reload, or a change of host, someone has to ask again. */
  private forwarding = false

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
    this.channel.onMisdirected = (from) => this.forwardNotices(from)
    relay.onStatus(() => this.onChange())
    this.lastMove = this.thinkingSince = now()
    for (const id of room.online ?? []) {
      this.online.add(id)
      this.lastSeen.set(id, now())
    }
    delete room.online
    this.timeTake()
    this.commit()
    if (room.takenFrom) {
      // The former host repeats itself until it hears that we have the room.
      this.channel.listen(guestTopic(secret, this.me), ({ pub, secure, body }) => {
        if (secure && pub === room.takenFrom && (body as HostMessage).t === 'handover') this.confirmTaken()
      })
      this.confirmTaken()
      for (const m of this.guests()) this.forwardNotices(m.id)
    }
  }

  get code(): string {
    return this.room.code
  }
  get view(): RoomView {
    return this.viewOf(this.me)
  }
  get status(): RoomStatus {
    if (this.ended) return this.ended
    return this.relay.connected() ? 'joined' : 'offline'
  }

  get level(): Level {
    return asLevel(this.room.level)
  }
  get speed(): Speed {
    return asSpeed(this.room.speed)
  }
  get hasBots(): boolean {
    return this.room.members.some((m) => !m.pub)
  }

  /** Name of the guest the room is on its way to, if any. */
  get handingTo(): string | undefined {
    return this.room.handover?.name ?? (this.offer && this.member(this.offer.id)?.name)
  }
  /** Guests who could take the room over. */
  get heirs(): { id: string; name: string }[] {
    return this.guests().filter((m) => !m.bot && this.online.has(m.id)).map(({ id, name }) => ({ id, name }))
  }
  get removed(): readonly { id: string; name: string }[] {
    return this.room.removed ?? []
  }

  /** Cards are on the table. The table, the deck and the level of the computers are fixed until it is over. */
  get playing(): boolean {
    return this.room.game !== undefined && !this.room.game.over
  }

  /** Everyone who can still lose is played by the computer. */
  private get onlyBots(): boolean {
    const { game } = this.room
    return this.playing && game!.players.every((p) => game!.finished.includes(p.id) || this.member(p.id)?.bot)
  }

  // --- What the host can do -------------------------------------------------------------------

  start(): void {
    if (this.playing) return
    const members = this.room.members.filter((m) => !m.gone)
    const ids = members.map((m) => m.id)
    if (ids.length < MIN_PLAYERS) return this.onError('You need at least two players')
    this.room.members = members
    this.room.game = newGame(ids, cryptoRandomInt)
    this.thinkingSince = this.now()
    delete this.room.durak
    this.restartWait()
    this.commit()
  }

  /** After a game, back to the lobby, where people and bots can be added or removed. */
  toLobby(): void {
    if (this.playing) return
    this.room.members = this.room.members.filter((m) => !m.gone)
    delete this.room.game
    delete this.room.durak
    this.commit()
  }

  setTheme(theme: ThemeId): void {
    if (this.playing || theme === this.room.theme) return
    this.room.theme = theme
    this.commit()
  }

  setDeck(deck: DeckId): void {
    if (this.playing || deck === this.room.deck) return
    this.room.deck = deck
    this.commit()
  }

  setLevel(level: Level): void {
    if (this.playing || level === this.level) return
    this.room.level = level
    this.commit()
  }

  /** Can change in the middle of a game, and counts from the next move. */
  setSpeed(speed: Speed): void {
    if (speed === this.speed) return
    this.room.speed = speed
    this.commit()
  }

  addBot(): void {
    if (this.playing || this.room.members.length >= MAX_PLAYERS) return
    const name = botName(this.room.members.map((m) => m.name), cryptoRandomInt)
    this.room.members.push({ id: `bot-${crypto.randomUUID()}`, name, bot: true, losses: 0, acked: 0 })
    this.commit()
  }

  /** Removes someone for good. In the middle of a game the computer plays their hand out. */
  remove(id: string): void {
    const member = this.member(id)
    if (!member || id === this.me) return
    if (member.pub) {
      this.send(member, { t: 'removed' })
      this.room.removed = [...this.removed.filter((r) => r.id !== id), { id, name: member.name }]
    }
    this.drop(member)
  }

  /** Lets someone who was removed come back, if they open the link again. */
  forgive(id: string): void {
    this.room.removed = this.removed.filter((r) => r.id !== id)
    this.commit()
  }

  /**
   * Lets the computer play for someone. If they lost their connection, until they return. If they
   * are connected but not playing, until they ask for their seat back.
   */
  coverFor(id: string): void {
    const member = this.member(id)
    if (!member?.pub || id === this.me || member.bot) return
    member.bot = true
    if (this.online.has(id)) member.idle = true
    this.stalled.delete(id)
    this.commit()
  }

  /**
   * Hands the room to a guest and leaves. This happens in two steps, so that there are never two
   * hosts: the guest is asked first, and until they answer, nothing has changed. Once they have,
   * this browser can't go back to hosting. It repeats itself until they confirm.
   */
  handTo(id: string): void {
    if (this.ended || this.room.handover) return
    // They were there when the host was asked to choose, but may have gone since.
    if (!this.heirs.some((m) => m.id === id)) {
      return this.onError(`${this.member(id)?.name ?? 'They'} can't take over right now, so you are still the host`)
    }
    this.offer = { id, at: this.now() }
    this.send(this.member(id)!, { t: 'offer' })
    this.onChange()
  }

  back(): void {}

  react(what: Reaction): boolean {
    if (this.ended || this.room.handover || this.tooSoon(this.me, REACT_EVERY)) return false
    this.passOn(this.me, what)
    return true
  }

  forward(): void {
    if (this.ended || this.room.handover || this.forwarding || !this.onlyBots) return
    this.forwarding = true
    this.commit()
    this.playForward()
  }

  /** One move, and then the next, until the game is over or someone takes their seat back. */
  private playForward(): void {
    if (this.ended || this.room.handover || !this.onlyBots) {
      this.forwarding = false
      // The move that ended the game has already told everyone.
      if (this.playing && !this.ended) this.commit()
      return
    }
    // Nobody needs the countdown when everyone left has had their say.
    if (!this.moveBots() && this.room.game!.taking) this.finishTake()
    setTimeout(() => this.playForward(), FORWARD_EVERY)
  }

  private tooSoon(id: string, gap: number): boolean {
    if (this.now() - (this.lastReactions.get(id) ?? -Infinity) < gap) return true
    this.lastReactions.set(id, this.now())
    return false
  }

  /** Whoever reacted has already seen it themselves. */
  private passOn(from: string, what: Reaction): void {
    for (const m of this.guests()) if (m.id !== from) this.send(m, { t: 'reaction', from, what })
  }

  act(action: Action): void {
    if (this.room.handover) return
    const error = this.apply(this.me, action)
    if (error) this.onError(error)
  }

  leave(): void {
    if (this.ended) return
    for (const m of this.guests()) this.send(m, { t: 'closed' })
    this.end('closed')
  }

  private end(how: 'closed' | 'handed'): void {
    this.ended = how
    this.save(null)
    void this.channel.flushed().then(() => this.relay.close())
  }

  tick(): void {
    if (this.ended) return
    if (this.room.handover) return this.sendRoom()
    this.repeatOffer()
    // In case the timer is running slow, as it does when this tab is in the background.
    this.closeTake()
    const before = this.online.size
    for (const [id, at] of this.lastSeen) {
      if (this.now() - at <= OFFLINE_AFTER || !this.online.delete(id)) continue
      // Not idle after all, but gone, so coming back is enough to get the seat back.
      delete this.member(id)?.idle
    }
    const stalledChanged = this.findStalled()
    if (this.online.size !== before || stalledChanged) this.commit()
    // In a tab in the background, this also keeps a fast-forward going.
    if (this.rested()) this.moveBots()
  }

  /** Whether the game has stood still for long enough for a computer to move. */
  private rested(): boolean {
    const pause = THINKING[this.speed]
    return this.now() - this.thinkingSince >= (this.room.game?.taking ? Math.min(pause, THINKING_QUICKLY) : pause)
  }

  /**
   * One card at a time, with a pause before each, so people can follow. Passing shows nothing new,
   * so every computer with nothing to add says so at once. Returns whether anyone did anything.
   */
  private moveBots(): boolean {
    this.thinkingSince = this.now()
    let moved = false
    const effort = { time: EXPERTS_SHARE / Math.max(1, this.room.members.filter((m) => !m.pub).length) }
    for (const m of this.room.members) {
      const { game } = this.room
      if (!game || game.over) break
      // Someone who dropped out gets a good stand-in, whatever the level, but not one that plays better than they could.
      const move = m.bot && botMove(viewFor(game, m.id), m.id, m.pub ? 'hard' : this.level, cryptoRandomInt, memoryOf(game), effort)
      if (!move) continue
      this.move(m.id, move)
      moved = true
      if (move.type !== 'done' || this.room.game!.bout !== game.bout) break
    }
    if (moved) this.commit()
    return moved
  }

  private restartWait(): void {
    this.lastMove = this.now()
    this.stalled.clear()
  }

  /** Notes who has kept the game waiting. Returns true if that changed. */
  private findStalled(): boolean {
    const { game } = this.room
    const slow = game && this.now() - this.lastMove >= STALLED_AFTER ? waitingOn(viewFor(game, this.me)) : []
    const stalled = slow.filter((id) => id !== this.me && !this.member(id)?.bot && this.online.has(id))
    const changed = stalled.length !== this.stalled.size || stalled.some((id) => !this.stalled.has(id))
    this.stalled = new Set(stalled)
    return changed
  }

  // --- Handing the room over ------------------------------------------------------------------

  private repeatOffer(): void {
    if (!this.offer) return
    const heir = this.member(this.offer.id)
    if (heir && !heir.gone && this.now() - this.offer.at < OFFER_LASTS) return this.send(heir, { t: 'offer' })
    this.offer = undefined
    this.onError(`${heir?.name ?? 'They'} did not answer, so you are still the host`)
  }

  private handOver(heir: Member): void {
    this.offer = undefined
    this.room.handover = { id: heir.id, name: heir.name }
    this.save(this.room)
    this.sendRoom()
    this.onChange()
  }

  private sendRoom(): void {
    const heir = this.member(this.room.handover!.id)!
    this.handed ??= this.packRoom(heir)
    void this.handed.then((room) => {
      if (!this.ended) this.send(heir, { t: 'handover', room })
    })
  }

  /** The room as the next host gets it: this player gone, and a sealed notice for everyone else. */
  private async packRoom(heir: Member): Promise<HandedRoom> {
    const { theme, deck, level, speed, game, durak, removed, rev } = this.room
    const seated = this.playing && game!.players.some((p) => p.id === this.me)
    const members = this.room.members.flatMap((m): Member[] =>
      m.id !== this.me ? [m] : seated ? [{ ...m, bot: true, gone: true }] : [])
    const others = members.filter((m) => m.pub && m.id !== this.me && m.id !== heir.id)
    const fresh = others.map(async ({ id, pub }) => ({
      id,
      pub: this.member(this.me)!.pub!,
      box: await this.channel.box(guestTopic(this.secret, id), { t: 'moved', to: heir.pub! } satisfies HostMessage, pub!),
    }))
    const known = (this.room.notices ?? []).filter((n) => others.some((m) => m.id === n.id))
    return {
      members, rev,
      ...(theme && { theme }), ...(deck && { deck }), ...(level && { level }), ...(speed && { speed }),
      ...(game && { game }), ...(durak && { durak }), ...(removed && { removed }),
      notices: [...known, ...(await Promise.all(fresh))],
      online: [...this.online].filter((id) => others.some((m) => m.id === id)),
    }
  }

  private confirmTaken(): void {
    this.channel.send(hostTopic(this.secret), { t: 'hosting' } satisfies GuestMessage, this.room.takenFrom)
  }

  /** Tells a guest who still listens to a former host where the room went. */
  private forwardNotices(id: string): void {
    for (const n of this.room.notices ?? []) {
      if (n.id === id) this.channel.forward(guestTopic(this.secret, id), n.pub, n.box)
    }
  }

  // --- Guests ---------------------------------------------------------------------------------

  private receive({ from, pub, secure, body }: Received): void {
    if (this.ended) return
    const message = body as GuestMessage
    const member = this.member(from)
    if (this.room.handover) {
      if (secure && message.t === 'hosting' && from === this.room.handover.id) {
        this.end('handed')
        this.onChange()
      }
      return
    }
    const reply = (m: HostMessage) => this.channel.send(guestTopic(this.secret, from), m, pub)

    if (message.t === 'hello') {
      if (this.removed.some((r) => r.id === from)) return reply({ t: 'removed' })
      if (!member) {
        if (this.room.members.length >= MAX_PLAYERS) return reply({ t: 'full' })
        return this.welcome({ id: from, name: '', pub, bot: false, losses: 0, acked: 0 }, message.name)
      }
      // Anyone in the room could have sent this one. The answer lets the real person say it in private.
      if (!secure) return this.sendState(member)
      return this.welcome(member, message.name)
    }

    if (!secure) return
    if (!member || member.gone) {
      // Someone the host removed, or a room rebuilt without them: they need to say hello again.
      return reply({ t: 'removed' })
    }
    switch (message.t) {
      case 'ping': {
        if (this.markSeen(member)) this.commit()
        else if (message.rev !== this.room.rev) this.sendState(member)
        else this.send(member, { t: 'pong' })
        break
      }
      case 'act': {
        const changed = this.markSeen(member, true)
        if (!(message.n > member.acked)) return this.sendState(member)
        member.acked = message.n
        const error = this.apply(from, message.action)
        if (error !== null) {
          if (changed) this.commit()
          this.sendState(member, error)
        }
        break
      }
      case 'back':
        if (this.markSeen(member, true)) this.commit()
        break
      case 'react': {
        // Being here to laugh is not the same as wanting to play: someone the computer covers for has to ask for their seat.
        if (this.markSeen(member)) this.commit()
        const what = asReaction(message.what)
        if (!what || this.tooSoon(from, REACT_EVERY - REACT_GRACE)) break
        this.passOn(from, what)
        this.onReaction(from, what)
        break
      }
      case 'forward':
        this.forward()
        break
      case 'leave':
        this.drop(member)
        break
      case 'accept':
        if (this.offer?.id === from) this.handOver(member)
        break
    }
  }

  private welcome(member: Member, name: unknown): void {
    if (!this.room.members.includes(member)) this.room.members.push(member)
    delete member.gone
    member.name = this.uniqueName(cleanName(name) || 'Guest', member.id)
    this.markSeen(member, true)
    this.commit()
  }

  /**
   * Returns true if this brought them back. Being connected is enough for someone who had dropped
   * out, but someone who was only idle has to do something themselves (`active`).
   */
  private markSeen(member: Member, active = false): boolean {
    this.lastSeen.set(member.id, this.now())
    let back = !this.online.has(member.id)
    this.online.add(member.id)
    if (member.bot && (active || !member.idle)) {
      member.bot = false
      delete member.idle
      this.restartWait()
      back = true
    }
    return back
  }

  private drop(member: Member): void {
    this.online.delete(member.id)
    this.lastSeen.delete(member.id)
    if (this.playing && this.room.game!.players.some((p) => p.id === member.id)) {
      member.bot = true
      member.gone = true
      delete member.idle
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
    const error = this.move(id, action)
    if (error === null) this.commit()
    return error
  }

  /** The same, but leaves it to the caller to tell everyone. */
  private move(id: string, action: Action): string | null {
    if (!this.room.game) return 'The game has not started'
    try {
      this.room.game = play(this.room.game, id, action)
    } catch (err) {
      // Pressing "done" just as the round moves on is not an error worth showing. The player sees the new state.
      if (err instanceof IllegalMove) return action.type === 'done' ? '' : err.message
      throw err
    }
    this.afterPlay()
    // Someone passing gives the computers nothing new to think about.
    if (action.type !== 'done' || !this.room.game.table.length) this.thinkingSince = this.now()
    return null
  }

  private afterPlay(): void {
    this.restartWait()
    this.timeTake()
    const durak = this.room.game!.over?.durak
    if (durak) {
      const loser = this.member(durak)!
      loser.losses++
      this.room.durak = loser.name
    }
  }

  /** Starts the countdown when someone begins taking the table, and drops it if a card is added. */
  private timeTake(): void {
    if (!this.room.game?.taking) {
      this.takeEnds = undefined
    } else if (this.takeEnds === undefined) {
      this.takeEnds = this.now() + TAKE_COUNTDOWN
      // A little over, because timers can fire a touch early.
      setTimeout(() => this.closeTake(), TAKE_COUNTDOWN + TAKE_GRACE + 10)
    }
  }

  /** Ends the round if the countdown has run out. */
  private closeTake(): void {
    if (this.ended || this.room.handover || this.takeEnds === undefined) return
    if (this.now() >= this.takeEnds + TAKE_GRACE) this.finishTake()
  }

  private finishTake(): void {
    this.room.game = endTake(this.room.game!)
    this.thinkingSince = this.now()
    this.afterPlay()
    this.commit()
  }

  private commit(): void {
    if (this.room.handover) return this.onChange()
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
    const { members, game, rev, durak } = this.room
    return {
      rev,
      theme: asTheme(this.room.theme),
      deck: asDeck(this.room.deck),
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        host: m.id === this.me,
        online: m.id === this.me || m.bot || this.online.has(m.id),
        bot: m.bot,
        ...(this.stalled.has(m.id) && { stalled: true }),
        ...(m.gone && { gone: true }),
        losses: m.losses,
      })),
      ...(game && { game: viewFor(game, id) }),
      ...(this.takeEnds !== undefined && { takeLeft: Math.max(0, this.takeEnds - this.now()) }),
      ...(this.onlyBots && { forward: this.forwarding ? 'on' : 'can' }),
      ...(durak && { durak }),
    }
  }

  private sendState(m: Member, error?: string): void {
    this.send(m, { t: 'state', view: this.viewOf(m.id), acked: m.acked, ...(error && { error }) })
  }
  private send(m: Member, message: HostMessage): void {
    this.channel.send(guestTopic(this.secret, m.id), message, m.pub)
  }
}
