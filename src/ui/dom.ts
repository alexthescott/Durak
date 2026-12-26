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

/** Swaps the contents of `parent`, keeping keyboard focus on the element with the same id. */
export function render(parent: HTMLElement, ...children: Child[]): void {
  const focused = parent.contains(document.activeElement) ? document.activeElement!.id : ''
  parent.replaceChildren(...children.filter((c): c is Node | string => Boolean(c)))
  if (focused) document.getElementById(focused)?.focus()
}
