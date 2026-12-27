/**
 * A drop-down list that shows a picture of everything on it. The list is a dialog of its own, so it
 * can open over the menu, and stays open while the room behind it is redrawn.
 */
import { h, render } from './dom'

interface Choice<T extends string> {
  id: T
  name: string
  picture: () => HTMLElement
}
interface Options<T extends string> {
  label: string
  /** Of the button that opens the list. */
  id: string
  choices: Choice<T>[]
  chosen: T
  choose: (id: T) => void
}

const GAP = 6
const EDGE = 8
const list = () => document.getElementById('chooser') as HTMLDialogElement
/** The id of the button whose list is open. The button itself may have been replaced since. */
let openFor = ''

export function chooser<T extends string>(options: Options<T>): HTMLElement {
  const { label, id, choices, chosen } = options
  const now = choices.find((c) => c.id === chosen)!
  return h('div', { class: 'field' }, h('span', { 'aria-hidden': 'true' }, label),
    h('button', {
      id, type: 'button', class: 'chooser', 'aria-haspopup': 'listbox', 'aria-expanded': String(openFor === id),
      'aria-label': `${label}: ${now.name}`, onclick: () => open(options),
    }, now.picture(), h('span', {}, now.name)))
}

function open<T extends string>({ label, id, choices, chosen, choose }: Options<T>): void {
  const box = list()
  const items = choices.map((c) =>
    h('button', {
      type: 'button', role: 'option', 'data-choice': c.id, 'aria-selected': String(c.id === chosen), tabindex: c.id === chosen ? 0 : -1,
      onclick: () => {
        box.close()
        if (c.id !== chosen) choose(c.id)
        document.getElementById(id)?.focus()
      },
    }, c.picture(), h('span', {}, c.name)))
  render(box, h('div', { role: 'listbox', 'aria-label': label }, ...items))

  box.onkeydown = (e) => {
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const columns = items.filter((el) => el.offsetTop === items[0]!.offsetTop).length
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: items.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    items[to]?.focus()
  }
  // Only what is beside the list counts as the dialog itself: the list fills it.
  box.onclick = (e) => { if (e.target === box) box.close() }
  box.onclose = () => {
    openFor = ''
    removeEventListener('resize', place)
    document.getElementById(id)?.setAttribute('aria-expanded', 'false')
  }
  openFor = id
  document.getElementById(id)?.setAttribute('aria-expanded', 'true')
  box.showModal()
  place()
  addEventListener('resize', place)
  items.find((el) => el.tabIndex === 0)?.focus()
}

/** Under its button, or above it where there is more room. */
function place(): void {
  const box = list()
  const button = document.getElementById(openFor)
  if (!button) return
  const b = button.getBoundingClientRect()
  const [width, height] = [document.documentElement.clientWidth, document.documentElement.clientHeight]
  box.style.maxHeight = ''
  // Clear of the clock and the bar at the bottom, on phones that show the game on the whole screen.
  const { paddingTop, paddingBottom } = getComputedStyle(document.getElementById('app')!)
  const [first, last] = [EDGE + parseFloat(paddingTop), height - EDGE - parseFloat(paddingBottom)]
  const { offsetWidth: w, offsetHeight: full } = box
  const [below, above] = [last - b.bottom - GAP, b.top - GAP - first]
  const top = full <= below || (full > above && below >= above) ? b.bottom + GAP : b.top - GAP - full
  box.style.left = `${Math.max(EDGE, Math.min(b.left, width - w - EDGE))}px`
  // With too little room on either side it covers the button, like the lists phones have. The button may
  // even be scrolled out of sight, after turning a phone.
  box.style.top = `${Math.max(first, Math.min(top, last - full))}px`
  box.style.maxHeight = `${last - first}px`
}

/** Closes the list if its button has gone. */
export function closeOrphan(): void {
  if (openFor && !document.getElementById(openFor)) list().close()
}
