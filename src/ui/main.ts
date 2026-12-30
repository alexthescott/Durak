import { LEVELS, SPEEDS, asLevel, asSpeed } from '../engine/bot'
import { cardName, rankShort, rankOf } from '../engine/cards'
import type { Card } from '../engine/cards'
import { MAX_PLAYERS, MIN_PLAYERS, swapCard, tableRanks, unbeaten } from '../engine/game'
import { optionsFor } from '../engine/view'
import type { TablePair } from '../engine/game'
import type { GameView, Options } from '../engine/view'
import { HostRoom } from '../net/host'
import type { GuestRoom } from '../net/guest'
import type { MemberView, Room } from '../net/protocol'
import { REACTIONS } from '../net/reactions'
import type { Reaction } from '../net/reactions'
import { DECKS, DECK_IDS, THEMES, THEME_IDS, asDeck, asTheme } from '../themes'
import type { DeckId, ThemeId } from '../themes'
import { wasSeated } from '../net/keys'
import { loadRelay } from '../net/relay'
import { everySecond, forgetOldRooms, forgetSeat, hostRoom, joinRoom, lastRoom, prepareRoom, resumeHost } from '../net/session'
import { CARD_FONT } from './art'
import { chooser, closeOrphan } from './chooser'
import { deckPicture } from './decks'
import { allowSound, canShare, isOn, keepAwake, nudge, setPref, share } from './device'
import type { Pref } from './device'
import { h, render } from './dom'
import { HOME, codeInUrl, openHome, savedName, showOpening, toast, whenHomeOpens } from './home'
import type { Door } from './home'
import { factsFor } from './facts'
import { BOUNCE, LETTERS, keepPlace, letterOf, step } from './keyboard'
import type { Rows } from './keyboard'
import { deckTag, followView, gameRole, seatTag, showLabels } from './labels'
import type { Screen } from './layout'
import { Lesson } from './lesson'
import { clearReactions, followReactions, popUp, reactionTray } from './reactions'
import { PAGES } from './rules'
import { tablePicture } from './previews'
import { layBackdrop } from './backdrop'
import { SETTINGS } from './settings'
import { loadRecordings } from './recordings'
import { cuesFor, playCues, playReaction } from './sound'
import { TableScene } from './table'
import { bounceLine, boutLine, cardCount, inviteLine, playLines, statusLine, stoppedLine, storyLines, swapLine, tableLines } from './text'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const ui = $('ui')
const labels = $('labels')
const dialog = $<HTMLDialogElement>('dialog')

let table: TableScene
let room: Room | null = null
let selected: Card | null = null
let lastBout = 0
let lastBounce: Card | undefined
let searchingSince = 0
let lastGame: GameView | undefined
/** The people who were playing when the game ended. They keep their fun fact if they leave after it. */
let finishers: string[] | undefined
/** What was played last, in words. */
let lastPlays: string[] = []
let wasMyMove = false
let wasTaking = false
/** The reactions to choose from are showing. */
let reacting = false
/** The card where the keyboard is in your hand, or was last. */
let place: Card | undefined
/** The player has used the keyboard, so the buttons say which letters press them. */
let keyed = false
/** Everyone who has been in the room, for talking about them once they have left. */
const names = new Map<string, string>()
/** The lesson on how to play, while it is open. It has the table to itself, even during a game. */
let lesson: Lesson | null = null
/** Where someone who stops halfway picks the lesson up again. */
let lessonPage = 0
/** The cards were already dealt when the lesson was opened. */
let dealtBefore = false

// --- Small pieces -------------------------------------------------------------------------------

/** Tells screen readers what happened. The element stays put, because they only notice changes to it. */
function speak(...lines: (string | false)[]): void {
  const said = lines.filter(Boolean).map((l) => (/[.?!]$/.test(l as string) ? l : `${l}.`)).join(' ')
  const el = $('spoken')
  if (el.textContent !== said) el.textContent = said
}

const invitePath = (code: string): string => `${HOME}${room?.view ? `invite/${room.view.theme}/` : ''}#${code}`
const inviteLink = (code: string): string => location.origin + invitePath(code)
/** Keeps the address an invite to this room at this table, for people who copy it from there. */
function showAddress(code: string): void {
  if (location.pathname + location.hash !== invitePath(code)) history.replaceState(null, '', invitePath(code))
}

const inviteText = (code: string): string => inviteLine(room!.view!.members.find((m) => m.host)!.name, code)

async function copyInvite(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${inviteText(code)}\n${inviteLink(code)}`)
    toast('Invite copied')
  } catch {
    // This has room for one line only.
    window.prompt('Copy this link', inviteLink(code))
  }
}

/** One button to invite people: the share sheet on phones, the clipboard elsewhere. */
async function invite(code: string): Promise<void> {
  if (!canShare()) return copyInvite(code)
  try {
    await share(inviteText(code), inviteLink(code))
  } catch {
    await copyInvite(code)
  }
}
const inviteLabel = (): string => (canShare() ? 'Share invite link' : 'Copy invite link')

function applyTheme(theme: ThemeId, deck?: DeckId): void {
  document.documentElement.style.setProperty('--accent', SETTINGS[theme].accent)
  document.documentElement.style.setProperty('--shade', SETTINGS[theme].shade)
  table.setTheme(theme, deck)
}

/** A row of buttons, one of which is chosen. */
function picker<T extends string>(
  label: string, prefix: string, names: Record<T, string>, chosen: T, choose: (id: T) => void,
): HTMLElement {
  const ids = Object.keys(names) as T[]
  return h('div', { class: 'picker', role: 'group', 'aria-label': label },
    ...ids.map((id) =>
      h('button', {
        id: `${prefix}-${id}`,
        type: 'button',
        'aria-pressed': String(id === chosen),
        onclick: () => {
          choose(id)
          // The dialog isn't redrawn with the room, so move its marker by hand.
          for (const other of ids) {
            document.getElementById(`${prefix}-${other}`)?.setAttribute('aria-pressed', String(other === id))
          }
        },
      }, names[id]),
    ),
  )
}

/** The host's choice of table and of deck. Everyone in the room sees them change. */
const lookPickers = (host: HostRoom, prefix = ''): HTMLElement =>
  h('div', { class: 'looks' },
    chooser({
      label: 'Table', id: `${prefix}theme`, chosen: host.view.theme,
      choices: THEME_IDS.map((id) => ({ id, name: THEMES[id], picture: () => tablePicture(id) })),
      choose: (id) => {
        localStorage.setItem('durak:theme', id)
        host.setTheme(id)
        redrawLooks(host, prefix)
      },
    }),
    chooser({
      label: 'Cards', id: `${prefix}deck`, chosen: host.view.deck,
      choices: DECK_IDS.map((id) => ({
        id, name: DECKS[id], picture: () => deckPicture(id === 'match' ? SETTINGS[host.view.theme].back : id),
      })),
      choose: (id) => {
        localStorage.setItem('durak:deck', id)
        host.setDeck(id)
        redrawLooks(host, prefix)
      },
    }))

/** The dialog isn't redrawn with the room. A new table can also mean new cards, so both are redrawn. */
function redrawLooks(host: HostRoom, prefix: string): void {
  document.getElementById(`${prefix}theme`)?.closest('.looks')?.replaceWith(lookPickers(host, prefix))
}

/** How well all the computer players play. */
const levelPicker = (host: HostRoom, prefix = ''): HTMLElement =>
  h('div', { class: 'levels' }, h('span', { class: 'hint' }, 'Computer level'),
    picker('Computer level', `${prefix}level`, LEVELS, host.level, (id) => {
      localStorage.setItem('durak:level', id)
      host.setLevel(id)
    }))

/** How long all the computer players take over a move. */
const speedPicker = (host: HostRoom, prefix = ''): HTMLElement =>
  h('div', { class: 'levels' }, h('span', { class: 'hint' }, 'Computer speed'),
    picker('Computer speed', `${prefix}speed`, SPEEDS, host.speed, (id) => {
      localStorage.setItem('durak:speed', id)
      host.setSpeed(id)
    }))

function toggle(pref: Pref, label: string): HTMLElement {
  return h('label', { class: 'switch' },
    h('input', {
      id: `pref-${pref}`, type: 'checkbox', checked: isOn(pref),
      onchange: (e: Event) => {
        setPref(pref, (e.target as HTMLInputElement).checked)
        // So that turning the sound on also shows what it sounds like.
        allowSound()
        if ((pref === 'nudge' || pref === 'sounds') && isOn(pref)) {
          const example = pref === 'nudge' ? nudge : () => playCues([{ sound: 'attack', at: 0 }, { sound: 'defend', at: 250 }])
          void loadRecordings().then(() => setTimeout(example, 100))
        }
        update()
      },
    }),
    h('span', {}, label))
}

// --- Front page ---------------------------------------------------------------------------------

function showHome(message = ''): void {
  room = null
  selected = null
  keepAwake(false)
  speak()
  document.title = 'Durak'
  render(labels)
  clearReactions()
  applyTheme('classic')
  openHome(door, message)
}

/** Comes after the form, which decides what there is room for above it. */
function layTableBehindHome(): void {
  table.showHome()
  table.expect(asTheme(localStorage.getItem('durak:theme')))
  fitHome.disconnect()
  // Someone in a hurry may have left it by now.
  const home = document.querySelector('.home')
  if (home) fitHome.observe(home)
}

/** The form can still change height, like when its typeface arrives. */
const fitHome = new ResizeObserver(() => table.fitHome())

/** What the front page leads to. */
const door: Door = {
  join: (code, name) => void enter(() => joinRoom(code, name, promoted), code),
  host: (name) => {
    const last = (what: string) => localStorage.getItem(`durak:${what}`)
    void enter(() => hostRoom(name, {
      theme: asTheme(last('theme')), deck: asDeck(last('deck')), level: asLevel(last('level')), speed: asSpeed(last('speed')),
    }))
  },
  learn: () => showLesson(),
}

// --- Rooms --------------------------------------------------------------------------------------

async function enter(open: () => Promise<Room | null>, code = ''): Promise<void> {
  // The form is going, which says nothing about where the table belongs.
  fitHome.disconnect()
  render(labels)
  showOpening(code)
  let opened: Room | null
  try {
    opened = await open()
  } catch (err) {
    console.error(err)
    return showHome('Could not open the room. Check your connection and try again.')
  }
  if (!opened) return showHome()
  selected = null
  place = undefined
  wasMyMove = reacting = false
  names.clear()
  catchUp(opened.view?.game)
  searchingSince = Date.now()
  sitIn(opened)
}

/** What happened while nobody was looking at the table is not announced. */
function catchUp(game: GameView | undefined): void {
  lastGame = finishers = undefined
  lastBout = game?.bout ?? 0
  lastBounce = latestBounce(game)?.attack
}

function sitIn(next: Room): void {
  room = next
  room.onChange = update
  room.onReaction = showReaction
  room.onError = (message) => {
    toast(message)
    update()
  }
  update()
}

/** The host left and gave us the room. The game carries on where it was. */
function promoted(from: GuestRoom, to: HostRoom): void {
  if (room !== from) return to.leave()
  from.onChange = () => {}
  // The menu was a guest's: its button for leaving would now close the room for everyone.
  if (dialog.open && dialog.querySelector('#leave')) dialog.close()
  sitIn(to)
  toast('You are the host now. Keep this tab open.')
}

function leave(): void {
  dialog.close()
  if (!room) return
  forgetSeat(room.code)
  room.onChange = () => {}
  room.leave()
  history.replaceState(null, '', HOME)
  showHome()
}

const member = (id: string): MemberView | undefined => room?.view?.members.find((m) => m.id === id)
const nameOf = (id: string): string => member(id)?.name ?? names.get(id) ?? 'Someone'

function update(): void {
  show()
  // The game may have started, or the room closed, while the host was choosing a table.
  closeOrphan()
}

function show(): void {
  if (!room) return
  const { status, view } = room
  if (status === 'full' || status === 'removed' || status === 'closed' || status === 'handed') {
    const reason = {
      full: `Room ${room.code} already has ${MAX_PLAYERS} players.`,
      removed: 'The host removed you from the room.',
      closed: 'The host closed the room.',
      handed: `${room instanceof HostRoom ? room.handingTo : 'Someone else'} hosts room ${room.code} now. Your seat is there if you come back.`,
    }[status]
    if (dialog.open) dialog.close()
    endLesson()
    forgetSeat(room.code)
    room.onChange = () => {}
    room.leave()
    history.replaceState(null, '', HOME)
    return showHome(reason)
  }
  showAddress(room.code)
  for (const m of view?.members ?? []) names.set(m.id, m.name)
  if (lesson) {
    keepAwake(room.isHost)
    if (view) applyTheme(asTheme(view.theme), asDeck(view.deck))
    return playBehindLesson(view?.game)
  }
  if (!view) return showSearching()
  // The game runs in the host's browser, and a phone that locks itself would stop it for everyone.
  keepAwake(room.isHost)
  applyTheme(asTheme(view.theme), asDeck(view.deck))
  if (room instanceof HostRoom && room.handingTo) return showHandingOver(room.handingTo)
  if (view.game) showGame(view.game)
  else showLobby()
}

function showSearching(): void {
  const { code, status } = room!
  const slow = Date.now() - searchingSince > 10_000
  const [title, detail] =
    status === 'offline'
      ? ['Connecting', slow && 'Still trying. A firewall or VPN might be blocking the connection.']
      : [`Looking for room ${code}`, slow && 'The host is not answering. Check the code, and ask them to keep their tab open.']
  table.showLobby([room!.me], room!.me)
  render(ui,
    h('section', { class: 'panel' },
      h('p', { class: 'big' }, title),
      detail && h('p', {}, detail),
      h('button', { id: 'back', onclick: leave }, 'Back'),
    ),
  )
}

function showHandingOver(name: string): void {
  render(labels)
  speak(`Handing the room to ${name}`)
  render(ui,
    h('section', { class: 'panel' },
      h('p', { class: 'big' }, `Handing the room to ${name}`),
      h('p', {}, `Keep this tab open until ${name} has it. It usually takes a second.`),
      h('button', { id: 'close', class: 'danger', onclick: leave }, 'Close the room instead'),
    ),
  )
}

/** Shown on top of whatever else is on screen while the connection is down. */
function connectionNotice(): HTMLElement | false {
  const { status, me } = room!
  if (status === 'joined') {
    return member(me)?.bot === true && h('p', { class: 'banner', role: 'alert' }, 'The computer is playing for you. ',
      h('button', { id: 'back', onclick: () => room!.back() }, 'Take over'))
  }
  return h('p', { class: 'banner', role: 'alert' },
    status === 'offline' ? 'You are offline. Reconnecting.' : 'The host is offline. The game continues when they are back.')
}

function topBar(withCode = true): HTMLElement {
  return h('header', { class: 'top' },
    withCode && h('button', { id: 'invite', class: 'chip', title: 'Copy the invite link', onclick: () => void copyInvite(room!.code) },
      'Room ', h('strong', {}, room!.code)),
    h('div', { class: 'chips' },
      canReact() && h('button', {
        id: 'react', class: 'chip', 'aria-label': 'React', title: 'React', 'aria-expanded': String(reacting),
        onclick: () => { reacting = !reacting; update() },
      }, REACTIONS.laugh.face),
      h('button', { id: 'menu', class: 'chip', onclick: showMenu }, 'Menu')),
    reacting && canReact() && reactionTray(react),
  )
}

/** Computers don't laugh back, so this is only for when there are other people. */
const canReact = (): boolean =>
  room!.status === 'joined' && Boolean(room!.view?.game) && room!.view!.members.some((m) => m.id !== room!.me && !m.bot)

function react(what: Reaction): void {
  reacting = false
  if (room!.react(what)) showReaction(room!.me, what)
  update()
}

function showReaction(from: string, what: Reaction): void {
  const game = room?.view?.game
  if (lesson || document.hidden || !game) return
  const mine = from === room!.me
  // Someone who joined since the deal has no seat yet.
  if (!mine && !game.players.some((p) => p.id === from)) return void toast(`${nameOf(from)} ${REACTIONS[what].does}`)
  popUp(from, mine ? null : nameOf(from), what, mine ? myPlace : () => table.seatOnScreen(from))
  playReaction(what)
}

/** Just above your buttons, or whatever else is there. */
function myPlace(): Screen {
  const stage = $('stage').getBoundingClientRect()
  const top = ui.querySelector('.controls, .result')?.getBoundingClientRect().top ?? stage.bottom - 200
  return { x: stage.width / 2, y: top - stage.top - 8 }
}

/** People the host sent away, in case that was a mistake. */
const removedPeople = (host: HostRoom): HTMLElement[] =>
  host.removed.map(({ id, name }) =>
    h('li', { class: 'away' },
      h('span', {}, name),
      h('span', { class: 'hint' }, 'removed'),
      h('button', { id: `forgive-${id}`, class: 'quiet', onclick: (e) => {
        host.forgive(id)
        // The menu isn't redrawn with the room.
        ;(e.target as HTMLElement).closest('li')?.remove()
        toast(`${name} can use the invite link again`)
      } }, 'Let back in')))

function showLobby(): void {
  const { view, me, code } = room!
  speak()
  lastGame = undefined
  wasMyMove = false
  const members = view!.members
  const host = room instanceof HostRoom ? room : null
  document.title = 'Durak'
  table.showLobby(members.map((m) => m.id), me)
  render(ui,
    topBar(false),
    connectionNotice(),
    h('section', { class: 'panel lobby' },
      h('div', { class: 'share' },
        h('div', {}, h('span', { class: 'hint' }, 'Room code'), h('p', { class: 'roomcode' }, code)),
        h('button', { id: 'copy', class: members.length < 2 ? 'primary' : '', onclick: () => void invite(code) }, inviteLabel()),
      ),
      h('ul', { class: 'people' },
        ...members.map((m) =>
          h('li', { class: m.online ? '' : 'away' },
            h('span', {}, m.name),
            h('span', { class: 'hint' }, [m.id === me && 'you', m.host && 'host', m.bot && 'computer', !m.online && 'offline'].filter(Boolean).join(', ')),
            host && m.id !== me && h('button', { id: `remove-${m.id}`, class: 'quiet', onclick: () => host.remove(m.id) }, 'Remove'),
          )),
        ...(host ? removedPeople(host) : []),
      ),
      host?.hasBots && levelPicker(host),
      host?.hasBots && speedPicker(host),
      host && lookPickers(host),
      host
        ? h('div', { class: 'row' },
            members.length < MAX_PLAYERS && h('button', { id: 'bot', onclick: () => host.addBot() }, 'Add a computer player'),
            h('button', { id: 'start', class: members.length >= MIN_PLAYERS ? 'primary' : '', disabled: members.length < MIN_PLAYERS, onclick: () => host.start() }, 'Deal'),
          )
        : h('p', {}, `${nameOf(members.find((m) => m.host)!.id)} deals when everyone is here.`),
    ),
  )
}

// --- The game -----------------------------------------------------------------------------------

function currentOptions(): { game: GameView; options: Options } | null {
  const game = room?.view?.game
  return game ? { game, options: optionsFor(game, room!.me) } : null
}

const latestBounce = (game?: GameView): TablePair | undefined => game?.table.filter((p) => p.bouncedTo).at(-1)

function playCard(card: Card): void {
  const now = currentOptions()
  if (!now || now.game.over) return
  const { game, options } = now
  const { bout } = game
  if (options.attacks.has(card)) return room!.act({ type: 'attack', bout, card, defender: game.defender })

  const targets = options.defences.get(card)
  const canBounce = options.bounces.has(card)
  if (targets?.length === 1 && !canBounce) {
    selected = null
    return room!.act({ type: 'defend', bout, card, target: targets[0]! })
  }
  if (targets || canBounce) {
    selected = selected === card ? null : card
    return update()
  }
  if (options.role === 'defend' && options.canTake) toast(`The ${cardName(card)} does not beat that`)
  else if (options.role === 'attack' && game.table.length > 0) {
    const fits = tableRanks(game.table).has(rankOf(card))
    toast(fits ? `${nameOf(game.defender)} has no cards left to answer with` : 'You can only add ranks already on the table')
  } else toast(game.taking && options.role === 'defend' ? 'You are already taking the cards' : "You can't play a card yet")
}

/**
 * A card was dragged onto the table, `onto` an attack it beats or beside them. With only one way to
 * play it, that plays it. Otherwise it asks, or says why not, like pressing the card does.
 */
function dropCard(card: Card, onto: Card | null): boolean {
  const now = currentOptions()
  if (!now || now.game.over) return false
  const { attacks, defences, bounces } = now.options
  const targets = defences.get(card) ?? []
  const seats = bounces.get(card) ?? []
  const target = onto ?? (targets.length === 1 && seats.length === 0 ? targets[0]! : null)
  if (attacks.has(card)) playCard(card)
  else if (target) {
    selected = card
    playOnto(target)
  } else if (targets.length === 0 && seats.length === 1) {
    selected = card
    bounceTo(seats[0]!)
  } else {
    if (selected !== card) playCard(card)
    return false
  }
  return true
}

function playOnto(target: Card): void {
  const now = currentOptions()
  if (!selected || !now?.options.defences.get(selected)?.includes(target)) return
  const card = selected
  selected = null
  room!.act({ type: 'defend', bout: now.game.bout, card, target })
}

function bounceTo(to: string): void {
  const now = currentOptions()
  if (!selected || !now?.options.bounces.get(selected)?.includes(to)) return
  const card = selected
  selected = null
  room!.act({ type: 'bounce', bout: now.game.bout, card, to })
}

/** Trades the two of trumps for the trump card under the deck. */
function swapTrump(): void {
  if (!currentOptions()?.options.canSwap) return
  if (selected === swapCard(room!.view!.game!)) selected = null
  room!.act({ type: 'swap' })
}

/** Tells the player when it is their move, passes for them if they want that, and returns whether it is. */
function callPlayer(game: GameView, options: Options): boolean {
  const opening = options.attacks.size > 0 && game.table.length === 0
  const rushed = game.taking === true && options.attacks.size > 0
  const myMove = options.canTake || opening || rushed || (options.canDone && options.attacks.size > 0)
  document.title = game.over ? 'Game over · Durak' : myMove ? 'Your move · Durak' : 'Durak'
  // Nobody needs calling to a table where the computer is playing for them.
  const called = myMove && !member(room!.me)?.bot
  // There are only seconds to add to a table being taken, so that is worth another call.
  if (called && (!wasMyMove || (rushed && !wasTaking)) && !game.over) nudge()
  wasMyMove = called
  wasTaking = game.taking === true
  passByItself(options)
  return myMove
}

function showGame(game: GameView): void {
  const { me, view } = room!
  const options = optionsFor(game, me)
  if (selected && !options.defences.has(selected) && !options.bounces.has(selected)) selected = null
  table.update(game, me, options, selected, true, isOn('highlight'))

  if (game.over) $('toast').classList.remove('show')
  else if (game.bout > lastBout && lastBout > 0 && game.last) toast(boutLine(game, me, nameOf))
  lastBout = game.bout
  const bounce = latestBounce(game)
  const news = bounce && bounce.attack !== lastBounce && bounceLine(bounce, me, nameOf)
  if (news) toast(news)
  for (const line of [swapLine(lastGame, game, me, nameOf), stoppedLine(lastGame, game, me, nameOf)]) if (line) toast(line)
  lastBounce = bounce?.attack
  playCues(cuesFor(lastGame, game, me))

  finishers = game.over ? finishers ?? view!.members.filter((m) => !m.bot).map((m) => m.id) : undefined

  const myMove = callPlayer(game, options)
  // The toast announces bounces, trades, cards that stop someone taking, and finished rounds.
  // The screen is also redrawn when nothing was played, which must not cut the last play short.
  if (lastGame?.bout !== game.bout || JSON.stringify(lastGame.table) !== JSON.stringify(game.table)) {
    lastPlays = playLines(lastGame, game, me, nameOf)
  }
  if (game.over) speak(resultTitle(game), ...storyLines(game, me, nameOf), ...facts(game).map(({ who, text }) => `${who} ${text}`))
  else speak(...lastPlays, statusLine(game, me, options, selected, nameOf))
  place = keepPlace(place, lastGame?.hand ?? [], game.hand)
  lastGame = game

  // Drawing the screen again moves the focus, and the place in the hand with it.
  const at = keyFocus()
  const back = place
  render(ui, topBar(), connectionNotice(), game.over ? result(game) : controls(game, options, myMove), handKeys(game, options))
  // Once a button has done its work, the keyboard goes back to where it was in the hand.
  if (at && back && !document.getElementById(at)) focusOn(`card-${back}`)
  followFocus()
}

/** Whole seconds left to add cards to a table being taken. */
const takeSeconds = (): string => String(Math.ceil(Math.max(0, (room?.takeEnds ?? 0) - Date.now()) / 1000))

setInterval(() => {
  const clock = document.getElementById('clock')
  const left = takeSeconds()
  if (clock && clock.textContent !== left) clock.textContent = left
}, 100)

let passing = ''
const passKey = (game: GameView) => [game.bout, game.defender, tableRanks(game.table).size].join()

/**
 * Passes for players who have nothing to add, unless they switched that off. It waits a moment that
 * varies, like someone checking their cards, or the speed would give away what they hold.
 */
function passByItself({ canDone, attacks }: Options): void {
  const wanted = () => isOn('autopass') && !member(room!.me)?.bot
  if (!canDone || attacks.size > 0 || !wanted()) return
  const key = passKey(room!.view!.game!)
  if (key === passing) return
  passing = key
  setTimeout(() => {
    if (passing === key) passing = ''
    const now = currentOptions()
    if (!now || passKey(now.game) !== key || !now.options.canDone || !wanted()) return
    room!.act({ type: 'done', bout: now.game.bout, ranks: tableRanks(now.game.table).size, defender: now.game.defender })
  }, 1000 + Math.random() * 2000)
}

/**
 * On a phone on its side the style sheet limits how tall the line of text can be, so a long one
 * gets smaller letters. Everywhere else it can be as tall as it needs, and nothing happens here.
 */
const fitText = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const text = target.querySelector<HTMLElement>('.status')
    if (!text) continue
    text.style.fontSize = ''
    for (let size = 15; size >= 11 && text.scrollHeight > text.clientHeight; size--) text.style.fontSize = `${size}px`
  }
})

function controls(game: GameView, options: Options, myMove: boolean): HTMLElement {
  const { bout } = game
  const { forward } = room!.view!
  // Choosing a way to bounce takes the place of taking. Pressing the card again goes back.
  const ways = (selected && options.bounces.get(selected)) || []
  const canSwap = options.canSwap && ways.length === 0
  const letters = isOn('letters')
  const cap = (letter: string) => keyed && letters && h('kbd', { 'aria-hidden': 'true' }, letter)
  const shortcut = (letter: string) => ({ 'aria-keyshortcuts': letters && letter })
  const section = h('section', { class: 'controls' },
    h('p', { class: myMove ? 'status mine' : 'status' },
      game.taking && h('span', { id: 'clock', 'aria-hidden': 'true' }, takeSeconds()),
      forward === 'on' ? 'Fast-forwarding to see who the durak is.' : statusLine(game, room!.me, options, selected, nameOf)),
    forward === 'can' &&
      h('button', { id: 'forward', class: 'primary', ...shortcut(LETTERS.forward), onclick: () => room!.forward() }, 'Fast forward', cap(LETTERS.forward)),
    ...ways.map((id) =>
      h('button', { id: `bounce-${id}`, class: 'primary', ...shortcut(BOUNCE), onclick: () => bounceTo(id) }, `Bounce to ${nameOf(id)}`, cap(BOUNCE))),
    options.canTake && ways.length === 0 &&
      h('button', { id: 'take', class: options.defences.size + options.bounces.size === 0 ? 'primary' : '', ...shortcut(LETTERS.take), onclick: () => room!.act({ type: 'take', bout }) },
        `Take ${cardCount(game.table.length + game.table.length - unbeaten(game.table).length)}`, cap(LETTERS.take)),
    options.canDone &&
      h('button', {
        id: 'done',
        class: options.attacks.size === 0 ? 'primary' : '',
        ...shortcut(LETTERS.done),
        onclick: () => room!.act({ type: 'done', bout, ranks: tableRanks(game.table).size, defender: game.defender }),
      }, 'Done adding', cap(LETTERS.done)),
    canSwap &&
      h('button', { id: 'swap', class: 'power', ...shortcut(LETTERS.swap), onclick: swapTrump, 'aria-label': `Swap your 2 for the ${cardName(game.trumpCard)}` },
        `Swap 2 for ${rankShort(rankOf(game.trumpCard))}`, cap(LETTERS.swap)),
  )
  // The section keeps its size whatever the letters do, so this doesn't set itself off.
  fitText.observe(section)
  return section
}

/** The table and hand again as text and real buttons, for keyboards and screen readers. The 3D cards are aria-hidden. */
function handKeys(game: GameView, options: Options): HTMLElement {
  const targets = (selected && options.defences.get(selected)) || []
  const lines = tableLines(game)
  return h('div', { class: 'keys' },
    lines.length > 0 && h('ul', { 'aria-label': 'On the table' }, ...lines.map((line) => h('li', {}, line))),
    h('div', { role: 'group', 'aria-label': 'Your hand' },
      ...targets.map((c) => h('button', { id: `target-${c}`, onclick: () => playOnto(c) }, `Beat the ${cardName(c)}`)),
      ...game.hand.map((c) => {
        const playable = isOn('highlight') && (options.attacks.has(c) || options.defences.has(c) || options.bounces.has(c))
        const press = () => {
          playCard(c)
          // There is more than one way to play it, so go on to those.
          if (selected === c && keyFocus() === `card-${c}`) focusOn(rows().ways[0])
        }
        return h('button', { id: `card-${c}`, onclick: press }, `${cardName(c)}${playable ? ', playable' : ''}`)
      }),
    ),
  )
}

// --- Keyboard -----------------------------------------------------------------------------------

/** Everything the arrow keys can reach, as it is on screen now. */
function rows(): Rows {
  const ids = (selector: string) => [...ui.querySelectorAll(selector)].map((el) => el.id)
  return {
    buttons: ids(Object.keys(LETTERS).map((id) => `.controls #${id}`).join()),
    ways: ids('.keys [id^=target-], .controls [id^=bounce-]'),
    hand: ids('.keys [id^=card-]'),
  }
}

const focusOn = (id: string | null | undefined): void => void (id && document.getElementById(id)?.focus())

/** The card or button of the game that the keyboard is on. A button that was clicked has focus too, but doesn't count. */
function keyFocus(): string | null {
  const el = document.activeElement
  return el?.closest('.keys') || (el?.closest('.controls') && el.matches(':focus-visible')) ? el.id : null
}

/** Shows on the table where the keyboard is. The buttons for the cards themselves can't be seen. */
function followFocus(): void {
  if (lesson) return
  const at = keyFocus()
  const card = at?.startsWith('card-') ? at.slice('card-'.length) as Card : null
  if (card) place = card
  table.hover(card, 'keys')
  // On a button for bouncing, no attack is about to be beaten.
  table.aim(at?.startsWith('target-') ? at.slice('target-'.length) as Card : at?.startsWith('bounce-') ? null : undefined)
}

/** Bounces the card that is chosen or lifted. With two neighbours to choose from, it goes to one and then the other. */
function bounceKey(options: Options): void {
  const card = selected ?? table.lifted
  const seats = card && options.bounces.get(card)
  if (!seats) return
  const next = seats[(seats.findIndex((id) => keyFocus() === `bounce-${id}`) + 1) % seats.length]!
  selected = card
  if (seats.length === 1) return bounceTo(next)
  update()
  focusOn(`bounce-${next}`)
}

/** Whoever reaches for the keyboard is told once what it does. */
function explainKeys(): void {
  if (localStorage.getItem('durak:keys')) return
  localStorage.setItem('durak:keys', 'seen')
  toast('← → pick a card, Space plays it, ↑ goes to the buttons')
}

function onKey(e: KeyboardEvent): void {
  const now = currentOptions()
  if (!now || now.game.over || lesson || document.querySelector('dialog[open]')) return
  if (e.altKey || e.ctrlKey || e.metaKey || ['Alt', 'Control', 'Meta', 'Shift', 'Escape'].includes(e.key)) return
  explainKeys()
  if (!keyed) {
    keyed = true
    update()
  }
  // The card that the pointer lifted counts as the one the keyboard is on, unless it is on something else.
  const at = keyFocus() ?? (table.lifted && `card-${table.lifted}`)
  if (e.key === 'Enter' || e.key === ' ') {
    // Holding Enter presses again and again, and by then the next card is where the last one was.
    if (e.repeat && e.key === 'Enter') return e.preventDefault()
    if (e.repeat || !at || document.activeElement !== document.body) return
    e.preventDefault()
    focusOn(at)
    return document.getElementById(at)?.click()
  }
  const { options, game } = now
  const letter = e.repeat || !isOn('letters') ? '' : letterOf(e)
  if (letter === BOUNCE) return bounceKey(options)
  for (const [id, its] of Object.entries(LETTERS)) if (letter === its) return document.getElementById(id)?.click()

  const canPlay = (c: Card) => options.attacks.has(c) || options.defences.has(c) || options.bounces.has(c)
  // Starting at a card that can be played would give it away to someone who doesn't want to be told.
  const fresh = isOn('highlight') ? game.hand.filter(canPlay) : []
  const to = step(e.key, at, rows(), place && `card-${place}`, (fresh.length > 0 ? fresh : game.hand).map((c) => `card-${c}`))
  if (!to) return
  e.preventDefault()
  focusOn(to)
}

// --- After the game -----------------------------------------------------------------------------

function resultTitle(game: GameView): string {
  const { durak } = game.over!
  if (durak === null) return 'A draw, so nobody is the fool'
  // They may have left since, so the room remembers their name.
  return durak === room!.me ? 'You are the durak' : `${room!.view!.durak ?? nameOf(durak)} is the durak`
}

/** Something fun about how each person played, your own first. */
const facts = (game: GameView): { who: string; text: string; mine: boolean }[] =>
  factsFor(game, finishers ?? [], room!.me, nameOf)
    .map(({ id, text }) => ({ who: id === room!.me ? 'You' : nameOf(id), text, mine: id === room!.me }))
    .sort((a, b) => Number(b.mine) - Number(a.mine))

function result(game: GameView): HTMLElement {
  const { view } = room!
  const losers = view!.members.filter((m) => m.losses > 0).sort((a, b) => b.losses - a.losses)
  const host = room instanceof HostRoom ? room : null
  return h('section', { class: 'panel result' },
    h('h2', {}, resultTitle(game)),
    h('p', { class: 'story' }, storyLines(game, room!.me, nameOf).join(' ')),
    h('ul', { class: 'facts', 'aria-label': 'Fun facts' }, ...facts(game).map(({ who, text, mine }) =>
      h('li', { class: mine ? 'mine' : '' }, h('b', {}, who), ` ${text}`))),
    losers.length > 0 && h('p', { class: 'tally' }, 'Times the fool: ', losers.map((m) => `${m.name} ${m.losses}`).join(', ')),
    host
      ? h('div', { class: 'row' },
          h('button', { id: 'lobby', onclick: () => host.toLobby() }, 'Change players'),
          h('button', { id: 'again', class: 'primary', disabled: view!.members.filter((m) => !m.gone).length < MIN_PLAYERS, onclick: () => host.start() }, 'Deal again'),
        )
      : h('p', {}, `Waiting for ${nameOf(view!.members.find((m) => m.host)!.id)} to deal again.`),
  )
}

function placeLabels(): void {
  const view = room?.view
  if (!view) return showLabels([])
  const { game } = view
  const host = room instanceof HostRoom ? room : null
  // Someone who joined since the deal has no seat to put a name at yet.
  const ids = (game ? game.players : view.members).map((p) => p.id).filter((id) => id !== room!.me)
  const tags = ids.flatMap((id) => {
    const m = member(id)
    if (!m) return []
    const p = game?.players.find((x) => x.id === id)
    const role = !m.online ? 'offline'
      : !game || !p ? (m.bot ? 'computer' : '')
      : gameRole(game, p) || (m.stalled && !game.over ? 'thinking' : '')
    return seatTag(table, id, m.name, p && !game!.finished.includes(id) ? p.cards : null, role,
      host && (!m.online || m.stalled) && !m.bot && game && !game.over &&
        h('button', { id: `cover-${id}`, 'aria-label': `Let the computer play for ${m.name}`, onclick: () => host.coverFor(id) },
          // One line is all a small table has room for. The style sheet picks.
          h('span', { class: 'long' }, 'Let the computer play'), h('span', { class: 'short' }, 'Autoplay')))
  })
  if (game && !game.over) tags.push(deckTag(table, game))
  showLabels(tags)
}

// --- Dialogs ------------------------------------------------------------------------------------

function openDialog(...content: (Node | string | false | null | undefined)[]): void {
  render(dialog, ...content, h('button', { onclick: () => dialog.close() }, 'Back'))
  // Opening a dialog focuses the first thing in it that can be. That should be its title, not a control.
  const title = dialog.querySelector('h2')
  title?.setAttribute('tabindex', '-1')
  dialog.showModal()
  title?.focus()
}

function showMenu(): void {
  const host = room instanceof HostRoom ? room : null
  const others = host ? room!.view!.members.filter((m) => m.id !== room!.me && !m.gone) : []
  const inGame = (id: string) => {
    const game = room!.view!.game
    return game && !game.over && game.players.some((p) => p.id === id && p.cards > 0)
  }
  openDialog(
    h('h2', {}, `Room ${room!.code}`),
    host && !host.playing && lookPickers(host, 'menu-'),
    host?.hasBots && !host.playing && levelPicker(host, 'menu-'),
    host?.hasBots && speedPicker(host, 'menu-'),
    host?.playing && h('p', { class: 'hint' }, `You can change the table${host.hasBots ? ', cards and computer level' : ' and cards'} between games.`),
    host && others.length + host.removed.length > 0 && h('h3', {}, 'Players'),
    host && others.length + host.removed.length > 0 && h('ul', { class: 'people' },
      ...others.map((m) => h('li', {}, h('span', {}, m.name),
        h('div', { class: 'row' },
          !m.bot && inGame(m.id) &&
            h('button', { class: 'quiet', onclick: () => { host.coverFor(m.id); dialog.close() } }, 'Let the computer play'),
          h('button', { class: 'quiet', onclick: () => { host.remove(m.id); dialog.close() } }, 'Remove')))),
      ...removedPeople(host)),
    h('h3', {}, 'Your settings'),
    h('div', {},
      toggle('sounds', 'Sounds of the table'),
      toggle('nudge', 'vibrate' in navigator && canShare() ? 'Sound and buzz when it is your turn' : 'Play a sound when it is your turn'),
      toggle('autopass', 'Pass when you have nothing to add'),
      toggle('highlight', 'Highlight the cards you can play'),
      // Phones have no use for it.
      matchMedia('(any-pointer: fine)').matches && toggle('letters', 'Letter keys, such as T to take and D when done')),
    h('div', { class: 'row' },
      h('button', { onclick: () => void invite(room!.code) }, inviteLabel()),
      h('button', { id: 'rules', onclick: () => { dialog.close(); showLesson() } }, 'How to play'),
      host && host.heirs.length > 0
        ? h('button', { class: 'danger', id: 'handover', onclick: () => showLeaving(host) }, 'Leave the room')
        : h('button', { class: 'danger', id: 'leave', onclick: leave }, host ? 'Close the room' : 'Leave the room'),
    ),
    host !== null && h('p', { class: 'hint' }, 'The game runs in your browser, so someone else has to take over if you leave.'),
  )
}

/** The host is going. Someone else can carry on hosting, or the room closes. */
function showLeaving(host: HostRoom): void {
  const { game } = host.view
  dialog.close()
  openDialog(
    h('h2', {}, 'Who hosts when you leave?'),
    h('p', {}, 'The room moves to their browser, and the invite link stays the same.',
      game && !game.over ? ' The computer plays your cards.' : ''),
    h('div', { class: 'row' },
      ...host.heirs.map(({ id, name }) =>
        h('button', { id: `heir-${id}`, onclick: () => { dialog.close(); host.handTo(id) } }, name)),
      h('button', { class: 'danger', id: 'leave', onclick: leave }, 'Nobody, close the room')),
  )
}

// --- How to play --------------------------------------------------------------------------------

/** Has the table answer to the game, rather than to the lesson. */
function playAtTable(): void {
  table.onHand = playCard
  table.onTarget = playOnto
  // Or Space would play another card than the one that is lifted.
  table.onPoint = () => { if (keyFocus()?.startsWith('card-')) (document.activeElement as HTMLElement).blur() }
  table.onDrop = dropCard
  table.onLayout = placeLabels
}

function showLesson(): void {
  // What has been typed on the front page should still be there afterwards.
  const home = room ? null : [...ui.childNodes] as (Element | Text)[]
  const { title } = document
  dealtBefore = Boolean(room?.view?.game)
  selected = null
  reacting = false
  clearReactions()
  lesson = new Lesson(lessonPage, {
    table, toast, speak, openDialog,
    leave: room ? 'Back to the table' : 'Close',
    onLeave: () => {
      endLesson()
      if (room) return update()
      render(ui, ...home!)
      speak()
      document.title = title
      table.showHome()
      document.getElementById('rules')?.focus()
    },
  })
  document.title = 'How to play · Durak'
  if (room) update()
}

function endLesson(): void {
  if (!lesson) return
  // From the start again for whoever got to the end.
  lessonPage = lesson.page === PAGES.length - 1 ? 0 : lesson.page
  lesson.close()
  lesson = null
  playAtTable()
  catchUp(room?.view?.game)
}

/** The game goes on without waiting for the lesson, so say when it needs the reader. */
function playBehindLesson(game: GameView | undefined): void {
  if (!game || game.over) {
    wasMyMove = false
    document.title = 'How to play · Durak'
    return lesson!.notify('')
  }
  callPlayer(game, optionsFor(game, room!.me))
  if (!wasMyMove) document.title = 'How to play · Durak'
  lesson!.notify(wasMyMove ? 'It is your move in the game.' : dealtBefore ? '' : 'The cards have been dealt.')
}

// --- Start --------------------------------------------------------------------------------------

/** `waiting` says that the front page is there already, with a table yet to come behind it. */
export async function start(waiting: boolean): Promise<Door | null> {
  // Card faces are painted once, so the typeface has to be there first.
  await document.fonts.load(`700 80px ${CARD_FONT}`, rankShort(12)).catch(() => {})
  try {
    table = new TableScene($<HTMLCanvasElement>('table'), waiting, layBackdrop)
  } catch (err) {
    console.error(err)
    render(ui, h('section', { class: 'home' }, h('h1', {}, 'Durak'),
      h('p', { class: 'lede' }, 'This game needs WebGL, which this browser has turned off. Try another browser, or turn on hardware acceleration.')))
    return null
  }
  playAtTable()
  whenHomeOpens(layTableBehindHome)
  table.onView = () => {
    followView()
    followReactions()
  }
  table.titleTop = () => document.querySelector('.home h1')?.getBoundingClientRect().top ?? Infinity
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (selected || reacting) && !dialog.open) {
      // One thing at a time, the last one opened first.
      if (reacting) reacting = false
      else selected = null
      update()
    }
  })
  addEventListener('keydown', onKey)
  addEventListener('focusin', followFocus)
  addEventListener('focusout', (e) => e.relatedTarget || followFocus())
  // Pressing anywhere else puts the reactions away.
  addEventListener('pointerdown', (e) => {
    if (!reacting || (e.target as Element).closest?.('#tray, #react')) return
    reacting = false
    if (room) update()
  })
  // A page that has been zoomed in, by accident or not, can be zoomed out again anywhere. Normally the
  // table keeps pinches to itself.
  const zoomed = () => document.documentElement.classList.toggle('zoomed', (visualViewport?.scale ?? 1) > 1.01)
  visualViewport?.addEventListener('resize', zoomed)
  zoomed()
  // Pressing beside the dialog closes it. Its own margins count as the dialog too, so go by position,
  // and by where the press began, or selecting text and letting go outside would close it.
  const beside = (e: MouseEvent) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    return e.target === dialog && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)
  }
  let pressedBeside = false
  dialog.addEventListener('pointerdown', (e) => { pressedBeside = beside(e) })
  dialog.addEventListener('click', (e) => { if (pressedBeside && beside(e)) dialog.close() })
  // Browsers stay silent until the player has touched the page.
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, allowSound)
  // Nobody needs these before the table is there, so they don't compete with it.
  void table.ready().then(() => {
    void loadRelay()
    if (waiting) prepareRoom()
    if (isOn('sounds') || isOn('nudge')) void loadRecordings()
  })
  everySecond(() => {
    room?.tick()
    if (room && !room.view) update()
  })
  // A phone freezes hidden pages, so check in as soon as we are back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && room && 'greet' in room) (room.greet as () => void)()
  })
  addEventListener('hashchange', () => {
    if (codeInUrl() && codeInUrl() !== room?.code) location.reload()
  })

  forgetOldRooms()
  if (waiting) {
    layTableBehindHome()
    return door
  }
  const invited = codeInUrl()
  const code = invited || (await lastRoom())
  if (code && (!invited || wasSeated(code))) {
    await enter(async () => (await resumeHost(code)) ?? (await joinRoom(code, savedName(), promoted)), code)
  } else if (code) {
    const resumed = await resumeHost(code)
    if (resumed) await enter(async () => resumed)
    else showHome()
  } else showHome()
  return door
}
