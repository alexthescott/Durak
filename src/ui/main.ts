import '@fontsource-variable/podkova'
import './style.css'
import { LEVELS, SPEEDS, asLevel, asSpeed } from '../engine/bot'
import { cardName, rankShort, rankOf, suitOf } from '../engine/cards'
import type { Card } from '../engine/cards'
import { MAX_PLAYERS, MIN_PLAYERS, swapCard, tableRanks, unbeaten } from '../engine/game'
import { optionsFor } from '../engine/view'
import type { TablePair } from '../engine/game'
import type { GameView, Options } from '../engine/view'
import { CODE_LENGTH, cleanCode, isCode, typedCode } from '../net/crypto'
import { HostRoom } from '../net/host'
import type { GuestRoom } from '../net/guest'
import type { MemberView, Room } from '../net/protocol'
import { DECKS, DECK_IDS, THEMES, THEME_IDS, asDeck, asTheme } from '../themes'
import type { DeckId, ThemeId } from '../themes'
import { everySecond, forgetOldRooms, forgetSeat, hostRoom, joinRoom, lastRoom, resumeHost, wasSeated } from '../net/session'
import { CARD_FONT, SUIT_PATHS } from './art'
import { chooser, closeOrphan } from './chooser'
import { deckPicture } from './decks'
import { allowSound, canShare, isOn, keepAwake, nudge, setPref, share } from './device'
import type { Pref } from './device'
import { h, render } from './dom'
import { tablePicture } from './previews'
import { SETTINGS } from './settings'
import { TableScene } from './table'
import { bounceLine, boutLine, cardCount, playLines, statusLine, stoppedLine, swapLine, tableLines } from './text'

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
/** What was played last, in words. */
let lastPlays: string[] = []
let wasMyMove = false
let wasTaking = false

// --- Small pieces -------------------------------------------------------------------------------

let toastTimer = 0
function toast(message: string): void {
  const el = $('toast')
  el.textContent = message
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600)
}

/** Tells screen readers what happened. The element stays put, because they only notice changes to it. */
function speak(...lines: (string | false)[]): void {
  const said = lines.filter(Boolean).map((l) => (/[.?!]$/.test(l as string) ? l : `${l}.`)).join(' ')
  const el = $('spoken')
  if (el.textContent !== said) el.textContent = said
}

function suitIcon(card: Card): Element {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', suitOf(card).toLowerCase())
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', SUIT_PATHS[suitOf(card)])
  svg.append(path)
  svg.classList.add('suit', suitOf(card).toLowerCase())
  return svg
}

const savedName = (): string => localStorage.getItem('durak:name') ?? ''
const codeInUrl = (): string => {
  // Spaces and the like arrive escaped. They aren't part of a code, and a broken link must not stop the page.
  const code = cleanCode(location.hash.slice(1).replace(/%[0-9a-f]{0,2}/gi, ''))
  return isCode(code) ? code : ''
}
const inviteLink = (code: string): string => `${location.origin}${location.pathname}#${code}`

async function copyInvite(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(inviteLink(code))
    toast('Link copied')
  } catch {
    window.prompt('Copy this link', inviteLink(code))
  }
}

/** One button to invite people: the share sheet on phones, the clipboard elsewhere. */
async function invite(code: string): Promise<void> {
  if (!canShare()) return copyInvite(code)
  try {
    await share(inviteLink(code))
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
        if (pref === 'nudge') {
          allowSound()
          setTimeout(nudge, 100)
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
  applyTheme('classic')
  table.showHome()
  const invited = codeInUrl()

  const name = h('input', {
    id: 'name', maxlength: 16, required: true, autocomplete: 'nickname', value: savedName(), placeholder: 'What should we call you?',
  })
  const code = h('input', {
    id: 'code', class: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
    placeholder: 'Room code', 'aria-label': 'Room code',
  })
  const named = (): string | null => {
    if (!name.value.trim()) {
      // Browsers count spaces as a name, and would say nothing.
      name.value = ''
      name.reportValidity()
      name.focus()
      return null
    }
    localStorage.setItem('durak:name', name.value.trim())
    return name.value.trim()
  }
  const join = (to: string) => {
    const who = named()
    if (who) void enter(() => joinRoom(to, who, promoted), to)
  }
  const host = () => {
    const who = named()
    const last = (what: string) => localStorage.getItem(`durak:${what}`)
    if (who) {
      void enter(() => hostRoom(who, {
        theme: asTheme(last('theme')), deck: asDeck(last('deck')), level: asLevel(last('level')), speed: asSpeed(last('speed')),
      }))
    }
  }

  const nameField = h('label', { class: 'field' }, h('span', {}, 'Your name'), name)
  const actions = invited
    ? h('form', { onsubmit: (e) => { e.preventDefault(); join(invited) } },
        h('p', { class: 'invite' }, 'You have a seat waiting in room ', h('strong', {}, invited), '.'),
        nameField,
        h('button', { class: 'primary', type: 'submit' }, 'Join the game'),
        h('button', { class: 'quiet', type: 'button', onclick: () => { history.replaceState(null, '', location.pathname); showHome() } },
          'Host or join another room'),
      )
    : h('div', {},
        h('form', { onsubmit: (e) => { e.preventDefault(); host() } },
          nameField,
          h('button', { class: 'primary', type: 'submit' }, 'Host a game'),
        ),
        h('form', {
          class: 'join',
          onsubmit: (e) => {
            e.preventDefault()
            const typed = typedCode(code.value)
            if (typed) join(typed)
            else toast(`Room codes have ${CODE_LENGTH} letters and numbers`)
          },
        }, code, h('button', { type: 'submit' }, 'Join')),
      )

  render(ui,
    h('section', { class: 'home' },
      h('h1', {}, 'Durak'),
      h('p', { class: 'lede' }, 'A card game for two to six people. Nobody wins. One of you ends up the fool.'),
      message && h('p', { class: 'notice', role: 'alert' }, message),
      actions,
      h('button', { class: 'quiet', type: 'button', onclick: showRules }, 'How to play'),
    ),
  )
}

// --- Rooms --------------------------------------------------------------------------------------

async function enter(open: () => Promise<Room | null>, code = ''): Promise<void> {
  render(labels)
  render(ui, h('section', { class: 'panel' }, h('p', { class: 'big' }, code ? `Joining room ${code}` : 'Opening a room')))
  let opened: Room | null
  try {
    opened = await open()
  } catch (err) {
    console.error(err)
    return showHome('That did not work. Check your connection and try again.')
  }
  if (!opened) return showHome()
  selected = null
  lastGame = undefined
  wasMyMove = false
  lastBout = opened.view?.game?.bout ?? 0
  lastBounce = latestBounce(opened.view?.game)?.attack
  searchingSince = Date.now()
  history.replaceState(null, '', `#${opened.code}`)
  sitIn(opened)
}

function sitIn(next: Room): void {
  room = next
  room.onChange = update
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
  history.replaceState(null, '', location.pathname)
  showHome()
}

const member = (id: string): MemberView | undefined => room?.view?.members.find((m) => m.id === id)
const nameOf = (id: string): string => member(id)?.name ?? 'Someone'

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
    forgetSeat(room.code)
    room.onChange = () => {}
    room.leave()
    history.replaceState(null, '', location.pathname)
    return showHome(reason)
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
      ? ['Connecting', slow && 'This is taking a while. A firewall or VPN may be blocking the connection.']
      : [`Looking for room ${code}`, slow && 'Nobody is answering. Check the code, and ask the host to keep their tab open.']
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
    status === 'offline' ? 'You are offline. Reconnecting.' : 'Lost the host. The game continues when they are back.')
}

function topBar(withCode = true): HTMLElement {
  return h('header', { class: 'top' },
    withCode && h('button', { id: 'invite', class: 'chip', title: 'Copy the invite link', onclick: () => void copyInvite(room!.code) },
      'Room ', h('strong', {}, room!.code)),
    h('button', { id: 'menu', class: 'chip', onclick: showMenu }, 'Menu'),
  )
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
  } else toast(game.taking && options.role === 'defend' ? 'You are already taking the cards' : 'Not yet')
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

function showGame(game: GameView): void {
  const { me } = room!
  const options = optionsFor(game, me)
  if (selected && !options.defences.has(selected) && !options.bounces.has(selected)) selected = null
  table.update(game, me, options, selected)

  if (game.over) $('toast').classList.remove('show')
  else if (game.bout > lastBout && lastBout > 0 && game.last) toast(boutLine(game, me, nameOf))
  lastBout = game.bout
  const bounce = latestBounce(game)
  const news = bounce && bounce.attack !== lastBounce && bounceLine(bounce, me, nameOf)
  if (news) toast(news)
  for (const line of [swapLine(lastGame, game, me, nameOf), stoppedLine(lastGame, game, me, nameOf)]) if (line) toast(line)
  lastBounce = bounce?.attack

  const opening = options.attacks.size > 0 && game.table.length === 0
  const rushed = game.taking === true && options.attacks.size > 0
  const myMove = options.canTake || opening || rushed || (options.canDone && options.attacks.size > 0)
  document.title = game.over ? 'Game over · Durak' : myMove ? 'Your move · Durak' : 'Durak'
  // Nobody needs calling to a table where the computer is playing for them.
  const called = myMove && !member(me)?.bot
  // There are only seconds to add to a table being taken, so that is worth another call.
  if (called && (!wasMyMove || (rushed && !wasTaking)) && !game.over) nudge()
  wasMyMove = called
  wasTaking = game.taking === true
  passByItself(options)

  // The toast announces bounces, trades, cards that stop someone taking, and finished rounds.
  // The screen is also redrawn when nothing was played, which must not cut the last play short.
  if (lastGame?.bout !== game.bout || JSON.stringify(lastGame.table) !== JSON.stringify(game.table)) {
    lastPlays = playLines(lastGame, game, me, nameOf)
  }
  if (game.over) speak(resultTitle(game))
  else speak(...lastPlays, statusLine(game, me, options, selected, nameOf))
  lastGame = game

  render(ui, topBar(), connectionNotice(), game.over ? result(game) : controls(game, options, myMove), handKeys(game, options))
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

function controls(game: GameView, options: Options, myMove: boolean): HTMLElement {
  const { bout } = game
  // Choosing a way to bounce takes the place of taking. Pressing the card again goes back.
  const ways = (selected && options.bounces.get(selected)) || []
  const canSwap = options.canSwap && ways.length === 0
  return h('section', { class: ways.length > 0 || canSwap ? 'controls many' : 'controls' },
    h('p', { class: myMove ? 'status mine' : 'status' },
      game.taking && h('span', { id: 'clock', 'aria-hidden': 'true' }, takeSeconds()),
      statusLine(game, room!.me, options, selected, nameOf)),
    ...ways.map((id) =>
      h('button', { id: `bounce-${id}`, class: 'primary', onclick: () => bounceTo(id) }, `Bounce to ${nameOf(id)}`)),
    options.canTake && ways.length === 0 &&
      h('button', { id: 'take', class: options.defences.size + options.bounces.size === 0 ? 'primary' : '', onclick: () => room!.act({ type: 'take', bout }) },
        `Take ${cardCount(game.table.length + game.table.length - unbeaten(game.table).length)}`),
    options.canDone &&
      h('button', {
        id: 'done',
        class: options.attacks.size === 0 ? 'primary' : '',
        onclick: () => room!.act({ type: 'done', bout, ranks: tableRanks(game.table).size, defender: game.defender }),
      }, 'Done adding'),
    canSwap &&
      h('button', { id: 'swap', class: 'power', onclick: swapTrump, 'aria-label': `Swap your 2 for the ${cardName(game.trumpCard)}` },
        `Swap 2 for ${rankShort(rankOf(game.trumpCard))}`),
  )
}

/** The table and hand again as text and real buttons, for keyboards and screen readers. The 3D cards are aria-hidden. */
function handKeys(game: GameView, options: Options): HTMLElement {
  const targets = (selected && options.defences.get(selected)) || []
  const key = (card: Card, id: string, label: string, act: () => void, lift: boolean) =>
    h('button', {
      id, onclick: act, onfocus: () => lift && table.hover(card), onblur: () => lift && table.hover(null),
    }, label)
  const lines = tableLines(game)
  return h('div', { class: 'keys' },
    lines.length > 0 && h('ul', { 'aria-label': 'On the table' }, ...lines.map((line) => h('li', {}, line))),
    h('div', { role: 'group', 'aria-label': 'Your hand' },
      ...targets.map((c) => key(c, `target-${c}`, `Beat the ${cardName(c)}`, () => playOnto(c), false)),
      ...game.hand.map((c) => {
        const playable = options.attacks.has(c) || options.defences.has(c) || options.bounces.has(c)
        return key(c, `card-${c}`, `${cardName(c)}${playable ? ', playable' : ''}`, () => playCard(c), true)
      }),
    ),
  )
}

function resultTitle(game: GameView): string {
  const { durak } = game.over!
  if (durak === null) return 'A draw. No fool this time.'
  // They may have left since, so the room remembers their name.
  return durak === room!.me ? 'You are the durak' : `${room!.view!.durak ?? nameOf(durak)} is the durak`
}

function result(game: GameView): HTMLElement {
  const { view } = room!
  const losers = view!.members.filter((m) => m.losses > 0).sort((a, b) => b.losses - a.losses)
  const host = room instanceof HostRoom ? room : null
  return h('section', { class: 'panel result' },
    h('h2', {}, resultTitle(game)),
    losers.length > 0 && h('p', { class: 'tally' }, 'Times the fool: ', losers.map((m) => `${m.name} ${m.losses}`).join(', ')),
    host
      ? h('div', { class: 'row' },
          h('button', { id: 'lobby', onclick: () => host.toLobby() }, 'Change players'),
          h('button', { id: 'again', class: 'primary', disabled: view!.members.filter((m) => !m.gone).length < MIN_PLAYERS, onclick: () => host.start() }, 'Deal again'),
        )
      : h('p', {}, `Waiting for ${nameOf(view!.members.find((m) => m.host)!.id)} to deal again.`),
  )
}

/** Something that floats over the 3D table, placed from the scene's own layout. */
interface Label {
  el: HTMLElement
  anchor: () => { x: number; y: number } | null
  /** Half its width, to keep all of it on screen. */
  half: number
  /** How far it is moved down to clear the others. */
  drop: number
}
let following: Label[] = []

function followView(): void {
  // Not innerWidth: on an iPad that shrinks when the page is zoomed in.
  const width = labels.clientWidth
  for (const { el, anchor, half, drop } of following) {
    const at = anchor()
    if (!at) continue
    const x = Math.min(width - half, Math.max(half, at.x))
    el.style.transform = `translate(${x.toFixed(1)}px, ${(at.y + drop).toFixed(1)}px) translate(-50%, 0)`
  }
}

/** Names are not cut shorter than this. It has to fit "defending". */
const NARROWEST_TAG = 80

/** Keeps labels off each other where the table is small: first by cutting names short, then by moving labels down. */
function spaceLabels(): void {
  const measure = () => {
    for (const label of following) label.half = label.el.offsetWidth / 2 + 4
    followView()
    return following.map(({ el }) => el.getBoundingClientRect())
  }
  const level = (a: DOMRect, b: DOMRect) => a.top < b.bottom && b.top < a.bottom
  const boxes = measure()
  following.forEach(({ el }, i) => {
    const box = boxes[i]!
    if (!el.classList.contains('seat')) return
    // Each is centred on its seat, so two tags no wider than the distance between them can't touch.
    const gaps = boxes.filter((b) => b !== box && level(b, box)).map((b) => Math.abs(b.left + b.right - box.left - box.right) / 2)
    if (gaps.length > 0) el.style.setProperty('--room', `${Math.max(NARROWEST_TAG, Math.min(...gaps) - 2).toFixed(0)}px`)
  })
  const placed: DOMRect[] = []
  const cut = measure()
  for (const i of [...cut.keys()].sort((a, b) => cut[a]!.top - cut[b]!.top)) {
    const box = cut[i]!
    const { top } = box
    for (const other of placed.sort((a, b) => a.top - b.top)) {
      if (level(box, other) && box.left < other.right && other.left < box.right) box.y = other.bottom + 2
    }
    following[i]!.drop = box.top - top
    placed.push(box)
  }
  followView()
}

function placeLabels(): void {
  const view = room?.view
  following = []
  if (!view) return render(labels)
  const { game } = view
  const host = room instanceof HostRoom ? room : null
  const place = (el: HTMLElement, anchor: () => { x: number; y: number } | null) => {
    following.push({ el, anchor, half: 0, drop: 0 })
    return el
  }
  // Someone who joined since the deal has no seat to put a name at yet.
  const ids = (game ? game.players : view.members).map((p) => p.id).filter((id) => id !== room!.me)
  const tags = ids.map((id) => {
    const m = member(id)
    if (!m) return null
    const p = game?.players.find((x) => x.id === id)
    const out = game?.finished.includes(id)
    const role = !m.online ? 'offline'
      : !game || !p ? (m.bot ? 'computer' : '')
      : out ? 'out'
      : game.over ? ''
      : id === game.defender ? (game.taking ? 'taking' : 'defending')
      : id === game.attacker && game.table.length === 0 ? 'attacking'
      : p.done ? 'done'
      : m.stalled ? 'thinking'
      : ''
    return place(
      h('div', { class: `seat ${role}` },
        h('span', { class: 'name' }, h('span', {}, m.name), p && !out ? h('b', { 'aria-label': cardCount(p.cards) }, String(p.cards)) : null),
        role && h('span', { class: 'role' }, role),
        host && (!m.online || m.stalled) && !m.bot && game && !game.over &&
          h('button', { id: `cover-${id}`, 'aria-label': `Let the computer play for ${m.name}`, onclick: () => host.coverFor(id) },
            // One line is all a small table has room for. The style sheet picks.
            h('span', { class: 'long' }, 'Let the computer play'), h('span', { class: 'short' }, 'Autoplay')),
      ),
      () => table.seatOnScreen(id),
    )
  })
  const deck = game && !game.over &&
    place(
      h('div', { class: 'deck' },
        suitIcon(game.trumpCard),
        h('span', {}, h('i', {}, 'trump, '), game.deck > 0 ? `${game.deck} left` : 'deck empty')),
      () => table.deckOnScreen(),
    )
  render(labels, ...tags, deck)
  spaceLabels()
}

// --- Dialogs ------------------------------------------------------------------------------------

function openDialog(...content: (Node | string | false | null | undefined)[]): void {
  render(dialog, ...content, h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'))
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
    host?.playing && h('p', { class: 'hint' }, `The table${host.hasBots ? ', cards and computer level' : ' and cards'} can be changed between games.`),
    host && others.length + host.removed.length > 0 && h('h3', {}, 'Players'),
    host && others.length + host.removed.length > 0 && h('ul', { class: 'people' },
      ...others.map((m) => h('li', {}, h('span', {}, m.name),
        h('div', { class: 'row' },
          !m.bot && inGame(m.id) &&
            h('button', { class: 'quiet', onclick: () => { host.coverFor(m.id); dialog.close() } }, 'Let the computer play'),
          h('button', { class: 'quiet', onclick: () => { host.remove(m.id); dialog.close() } }, 'Remove')))),
      ...removedPeople(host)),
    h('h3', {}, 'For you'),
    h('div', {},
      toggle('nudge', 'vibrate' in navigator && canShare() ? 'Sound and buzz when it is your turn' : 'Play a sound when it is your turn'),
      toggle('autopass', 'Pass for me when I have nothing to add')),
    h('div', { class: 'row' },
      h('button', { onclick: () => void invite(room!.code) }, inviteLabel()),
      h('button', { onclick: () => { dialog.close(); showRules() } }, 'How to play'),
      host && host.heirs.length > 0
        ? h('button', { class: 'danger', id: 'handover', onclick: () => showLeaving(host) }, 'Leave the room')
        : h('button', { class: 'danger', id: 'leave', onclick: leave }, host ? 'Close the room' : 'Leave the room'),
    ),
    host !== null && h('p', { class: 'hint' }, 'The game runs in your browser. Someone else has to take over if you leave.'),
  )
}

/** The host is going. Someone else can carry on hosting, or the room closes. */
function showLeaving(host: HostRoom): void {
  const { game } = host.view
  dialog.close()
  openDialog(
    h('h2', {}, 'Who hosts when you leave?'),
    h('p', {}, 'The room carries on in their browser, and the invite link stays the same.',
      game && !game.over ? ' The computer plays your cards.' : ''),
    h('div', { class: 'row' },
      ...host.heirs.map(({ id, name }) =>
        h('button', { id: `heir-${id}`, onclick: () => { dialog.close(); host.handTo(id) } }, name)),
      h('button', { class: 'danger', id: 'leave', onclick: leave }, 'Nobody, close the room')),
  )
}

function showRules(): void {
  const rule = (title: string, text: string) => h('div', {}, h('h3', {}, title), h('p', {}, text))
  openDialog(
    h('h2', {}, 'How to play'),
    rule('The aim', 'Get rid of your cards. The last player holding any is the durak, the fool.'),
    rule('The deal', 'Everyone gets six cards from a full deck, twos low and aces high. The face-up card under the deck sets the trump suit. Whoever holds the lowest card attacks first.'),
    rule('Attack', 'The attacker plays a card against the player on their left. After that, anyone but the defender can add cards of any rank already on the table, up to the number of cards the defender holds.'),
    rule('Defend', 'Beat each card with a higher one of the same suit, or with any trump. A trump can only be beaten by a higher trump.'),
    rule('Bounce', 'If you haven’t beaten anything yet, you can add a card of the same rank to push the whole attack to the player on your left or right. They need enough cards to answer all of it, and they can bounce it on again. It counts as your attack, so if you would attack next, you are skipped. That only applies to the very next attack. Beating an attack that was bounced to the right doesn’t earn you the next one: the turn carries on to your left.'),
    rule('End of the round', 'Beat everything and the cards are out of the game, and you attack next. If you can’t or won’t, take every card on the table and miss your turn to attack. When you take, the others get three seconds to add another card of a rank on the table, unless they have all said they are done. If someone does, the countdown stops and you choose again: defend after all, or take.'),
    rule('Power up', 'If you hold the two of trumps, you can swap it for the face-up trump card under the deck. You can do this at any time, even when it isn’t your turn, until that card is drawn.'),
    rule('Drawing', 'Everyone then draws back up to six, attacker first and defender last. If the attack was bounced, the last to bounce it counts as the attacker. Once the deck is gone, play on until one player is left.'),
  )
}

// --- Start --------------------------------------------------------------------------------------

async function start(): Promise<void> {
  // Card faces are painted once, so the typeface has to be there first.
  await document.fonts.load(`700 80px ${CARD_FONT}`, rankShort(12)).catch(() => {})
  try {
    table = new TableScene($<HTMLCanvasElement>('table'))
  } catch (err) {
    console.error(err)
    render(ui, h('section', { class: 'home' }, h('h1', {}, 'Durak'),
      h('p', { class: 'lede' }, 'This game needs WebGL, which this browser has turned off. Try another browser, or turn on hardware acceleration.')))
    return
  }
  table.onHand = playCard
  table.onTarget = playOnto
  table.onLayout = placeLabels
  table.onView = followView
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selected && !dialog.open) {
      selected = null
      update()
    }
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
  const invited = codeInUrl()
  const code = invited || (await lastRoom())
  if (code && (!invited || wasSeated(code))) {
    await enter(async () => (await resumeHost(code)) ?? (await joinRoom(code, savedName(), promoted)), code)
  } else if (code) {
    const resumed = await resumeHost(code)
    if (resumed) await enter(async () => resumed)
    else showHome()
  } else showHome()
}

void start()
