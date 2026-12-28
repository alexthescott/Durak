/** The tray to react from, and the reactions that pop up over the table. */
import { REACTIONS, REACTION_IDS } from '../net/reactions'
import type { Reaction } from '../net/reactions'
import { h } from './dom'
import type { Screen } from './layout'

/** How long one stays, in milliseconds. The style sheet has the same length for the animation. */
const STAYS = 2_600
/** Room above and beside the middle of one, to keep all of it on screen. */
const HALF = 34

const root = () => document.getElementById('reactions') as HTMLElement
const heard = () => document.getElementById('heard') as HTMLElement
const showing = new Map<string, { el: HTMLElement; anchor: () => Screen | null; timer: number }>()

/** Shows a reaction where someone sits, in place of their last one. `who` is for telling people who can't see it. */
export function popUp(id: string, who: string | null, what: Reaction, anchor: () => Screen | null): void {
  remove(id)
  const { face, does } = REACTIONS[what]
  const el = h('div', { class: 'reaction', 'aria-hidden': 'true' }, h('span', { class: what }, face))
  root().append(el)
  showing.set(id, { el, anchor, timer: window.setTimeout(() => remove(id), STAYS) })
  followReactions()
  if (who) heard().textContent = `${who} ${does}.`
}

function remove(id: string): void {
  const old = showing.get(id)
  if (!old) return
  clearTimeout(old.timer)
  old.el.remove()
  showing.delete(id)
  // The same words again would go unnoticed.
  if (showing.size === 0) heard().textContent = ''
}

export const clearReactions = (): void => [...showing.keys()].forEach(remove)

/** Moves them along when the view moves. */
export function followReactions(): void {
  const { clientWidth: width } = root()
  for (const { el, anchor } of showing.values()) {
    const at = anchor()
    el.hidden = !at
    if (at) el.style.transform = `translate(${Math.min(width - HALF, Math.max(HALF, at.x)).toFixed(1)}px, ${Math.max(HALF * 2, at.y).toFixed(1)}px)`
  }
}

export const reactionTray = (choose: (what: Reaction) => void): HTMLElement =>
  h('div', { id: 'tray', role: 'group', 'aria-label': 'React' },
    ...REACTION_IDS.map((id) =>
      h('button', { id: `react-${id}`, 'aria-label': REACTIONS[id].name, title: REACTIONS[id].name, onclick: () => choose(id) }, REACTIONS[id].face)))
