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

/**
 * Swaps the contents of `parent`, keeping keyboard focus on the element with the same id. If that
 * one is gone, such as a card just played, focus moves to the nearest one still there.
 */
export function render(parent: HTMLElement, ...children: Child[]): void {
  const focused = parent.contains(document.activeElement) ? document.activeElement! : null
  // Only for people using the keyboard: after a click, focus jumping to a card would look like a glitch.
  const byKeyboard = focused?.matches(':focus-visible')
  const ids = [...parent.querySelectorAll('button[id], input[id]')].map((el) => el.id)
  parent.replaceChildren(...children.filter((c): c is Node | string => Boolean(c)))
  if (!focused?.id) return
  const at = ids.indexOf(focused.id)
  const order = byKeyboard && at >= 0 ? [focused.id, ...ids.slice(at + 1), ...ids.slice(0, at).reverse()] : [focused.id]
  for (const id of order) {
    const el = document.getElementById(id)
    if (!el || !parent.contains(el) || (el as HTMLButtonElement).disabled) continue
    return el.focus()
  }
}
