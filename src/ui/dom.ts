type Child = Node | string | false | null | undefined
type Props = { class?: string; onclick?: (e: MouseEvent) => void; onsubmit?: (e: SubmitEvent) => void } & Record<
  string,
  unknown
>

/** Builds an element. Text always goes in as text, so names typed by other people are safe. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue
    if (key === 'class') el.className = String(value)
    else if (key.startsWith('on')) (el as unknown as Record<string, unknown>)[key] = value
    else el.setAttribute(key, value === true ? '' : String(value))
  }
  el.append(...children.filter((c): c is Node | string => Boolean(c)))
  return el
}

/** The button being pressed right now, and what to draw around it once it is let go. */
let pressed: Element | null = null
const waiting = new Map<HTMLElement, Child[]>()

const press = (target: EventTarget | null) => {
  pressed = target instanceof Element ? target.closest('button[id]') : null
}
function release(): void {
  pressed = null
  // The click comes after this event, and has to find the button still there.
  setTimeout(() => {
    for (const [parent, children] of [...waiting]) render(parent, ...children)
  })
}
addEventListener('pointerdown', (e) => e.button === 0 && press(e.target), true)
addEventListener('keydown', (e) => e.key === ' ' && press(e.target), true)
// Opening a context menu can swallow the event for letting go.
for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'keyup']) addEventListener(type, release, true)
// Only the window's own: focus moving from one element to another says nothing about the press.
addEventListener('blur', (e) => e.target === window && release(), true)

/** Browsers drop a click if the button is replaced while it is held down, so that has to wait. */
function mustWait(parent: HTMLElement, fresh: (Node | string)[]): boolean {
  if (!pressed || !parent.contains(pressed)) return false
  const { id } = pressed
  // If the button is going away, there is nothing left to press.
  return fresh.some((c) => c instanceof Element && (c.id === id || c.querySelector(`button[id="${id}"]`)))
}

/**
 * Swaps the contents of `parent`, keeping keyboard focus on the element with the same id. If that
 * one is gone, such as a card just played, focus moves to the nearest one still there.
 */
export function render(parent: HTMLElement, ...children: Child[]): void {
  const fresh = children.filter((c): c is Node | string => Boolean(c))
  if (mustWait(parent, fresh)) return void waiting.set(parent, fresh)
  waiting.delete(parent)
  const focused = parent.contains(document.activeElement) ? document.activeElement! : null
  // Only for people using the keyboard: after a click, focus jumping to a card would look like a glitch.
  const byKeyboard = focused?.matches(':focus-visible')
  const ids = [...parent.querySelectorAll('button[id], input[id], select[id]')].map((el) => el.id)
  if (focused instanceof HTMLSelectElement && replaceAround(parent, fresh, focused)) return
  parent.replaceChildren(...fresh)
  if (!focused?.id) return
  const at = ids.indexOf(focused.id)
  const order = byKeyboard && at >= 0 ? [focused.id, ...ids.slice(at + 1), ...ids.slice(0, at).reverse()] : [focused.id]
  for (const id of order) {
    const el = document.getElementById(id)
    if (!el || !parent.contains(el) || (el as HTMLButtonElement).disabled) continue
    return el.focus()
  }
}

/**
 * Swaps the contents of `parent`, but leaves `list` where it is. A drop-down list closes when it is
 * taken out of the page even for a moment, and people joining shouldn't shut it on the host. Returns
 * false if the new contents have no such list.
 */
function replaceAround(parent: Element, fresh: (Node | string)[], list: HTMLSelectElement): boolean {
  const old = [...parent.children].find((c) => c.contains(list))
  const at = fresh.findIndex((c) => c instanceof Element && (c.id === list.id || c.querySelector(`select[id="${list.id}"]`)))
  if (!old || at < 0) return false
  for (const c of [...parent.childNodes]) if (c !== old) c.remove()
  old.before(...fresh.slice(0, at))
  old.after(...fresh.slice(at + 1))
  if (old === list) return true
  const next = fresh[at] as Element
  old.className = next.className
  return replaceAround(old, [...next.childNodes], list)
}
