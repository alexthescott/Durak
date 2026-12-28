/** The front page. It is there before the rest of the game, so it can't need any of it. */
import { CODE_LENGTH, cleanCode, isCode, typedCode } from '../net/crypto'
import { h, render } from './dom'

/** What people can do from here. */
export interface Door {
  host(name: string): void
  join(code: string, name: string): void
  learn(): void
}

/** Where the game is. Invites have addresses of their own below it, one for each table, so chat apps can show the right picture. */
export const HOME = location.pathname.replace(/(invite\/\w+\/)?(index\.html)?$/, '')

export const savedName = (): string => localStorage.getItem('durak:name') ?? ''
export const codeInUrl = (): string => {
  // Spaces and the like arrive escaped. They aren't part of a code, and a broken link must not stop the page.
  const code = cleanCode(location.hash.slice(1).replace(/%[0-9a-f]{0,2}/gi, ''))
  return isCode(code) ? code : ''
}

const ui = document.getElementById('ui') as HTMLElement

let toastTimer = 0
export function toast(message: string): void {
  const el = document.getElementById('toast')!
  el.textContent = message
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600)
}

/** What there is to see while a room opens. */
export const showOpening = (code = ''): void =>
  render(ui, h('section', { class: 'panel' }, h('p', { class: 'big' }, code ? `Joining room ${code}` : 'Opening a room')))

let opened = () => {}
/** Has something done every time the front page opens again, once the rest of the game is there. */
export const whenHomeOpens = (then: () => void): void => void (opened = then)

export function openHome(door: Door, message = ''): void {
  const invited = codeInUrl()

  const name = h('input', {
    id: 'name', maxlength: 16, required: true, autocomplete: 'nickname', value: savedName(),
  })
  const code = h('input', {
    id: 'code', class: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
    placeholder: 'Room code', 'aria-label': 'Room code',
  })
  const named = (): string | null => {
    if (!name.value.trim()) {
      // Browsers accept spaces as a name, and would not show a message.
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
    if (who) door.join(to, who)
  }
  const host = () => {
    const who = named()
    if (who) door.host(who)
  }

  const nameField = h('label', { class: 'field' }, h('span', {}, 'Your name'), name)
  const actions = invited
    ? h('form', { onsubmit: (e) => { e.preventDefault(); join(invited) } },
        h('p', { class: 'invite' }, 'You are invited to room ', h('strong', {}, invited), '.'),
        nameField,
        h('button', { class: 'primary', type: 'submit' }, 'Join the game'),
        h('button', { class: 'quiet', type: 'button', onclick: () => { history.replaceState(null, '', HOME); openHome(door) } },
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

  const home = h('section', { class: 'home' },
    h('h1', {}, 'Durak'),
    h('p', { class: 'lede' }, 'A card game for two to six people. The last one holding cards is the fool.'),
    message && h('p', { class: 'notice', role: 'alert' }, message),
    actions,
    h('button', { id: 'rules', class: 'quiet', type: 'button', onclick: door.learn }, 'How to play'),
  )
  render(ui, home)
  opened()
}
