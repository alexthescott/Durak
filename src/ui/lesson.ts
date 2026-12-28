/** Shows the lesson on how to play: the table acts out each page of rules.ts beside its text. */
import { cardName, rankOf, rankShort, suitOf } from '../engine/cards'
import type { Card } from '../engine/cards'
import type { Game } from '../engine/game'
import { optionsFor, viewFor } from '../engine/view'
import type { GameView } from '../engine/view'
import { suitIcon } from './art'
import { h, render } from './dom'
import { deckTag, gameRole, seatTag, showLabels } from './labels'
import { NAMES, PAGES, pieces, positions, yourCard } from './rules'
import type { Who } from './rules'
import type { TableScene } from './table'

/** How long a new position can be looked at before the first card is played, and the time between cards. */
const PAUSE = 800
const PACE = 1200

interface Around {
  table: TableScene
  /** What the button to stop says. */
  leave: string
  toast: (message: string) => void
  speak: (...lines: string[]) => void
  openDialog: (...content: Node[]) => void
  /** The reader is finished with the lesson. */
  onLeave: () => void
}

const inWords = (text: string): string => pieces(text).map((p) => (typeof p === 'string' ? p : cardName(p.card))).join('')

const inline = (text: string): (Node | string)[] =>
  pieces(text).map((p) => {
    if (typeof p === 'string') return p
    return h('span', { class: 'card', role: 'img', 'aria-label': cardName(p.card) }, rankShort(rankOf(p.card)), suitIcon(suitOf(p.card)))
  })

export class Lesson {
  /** Something in the room that the reader should know about. */
  private notice = ''
  private view?: GameView
  private timer = 0

  constructor(public page: number, private around: Around) {
    const { table } = around
    document.getElementById('app')!.classList.add('teaching')
    table.onHand = (card) => this.press(card)
    table.onTarget = () => this.go(this.page + 1)
    table.onDrop = (card) => this.press(card)
    table.onLayout = () => this.placeLabels()
    table.reset(true)
    addEventListener('keydown', this.onKey)
    addEventListener('resize', this.markUnread)
    this.go(page)
    // Read from the top, like the title of a dialog.
    document.querySelector<HTMLElement>('.lesson h2')?.focus()
  }

  /** Clears the table again. What comes next is up to whoever opened the lesson. */
  close(): void {
    clearTimeout(this.timer)
    removeEventListener('keydown', this.onKey)
    removeEventListener('resize', this.markUnread)
    document.getElementById('app')!.classList.remove('teaching')
    document.getElementById('toast')!.classList.remove('show')
    this.around.table.reset(false)
  }

  notify(notice: string): void {
    if (notice === this.notice) return
    this.notice = notice
    this.write()
  }

  private go(page: number): void {
    if (page >= PAGES.length) return this.around.onLeave()
    const { start, deal } = PAGES[page]!
    // Turning to the next page carries on with the cards where they are, unless it needs a new position.
    const onward = page === this.page + 1 && !start
    clearTimeout(this.timer)
    this.page = page
    if (!onward) this.around.table.reset(true)
    this.act(positions(page), onward ? 0 : PAUSE, deal === true)
    this.write()
    const { title, text, steps = [] } = PAGES[page]!
    this.around.speak(title, ...text.map(inWords), ...steps)
  }

  /** Shows the first position, and then the others one at a time. */
  private act([now, ...later]: Game[], wait: number, deal: boolean): void {
    const view = (this.view = viewFor(now!, 'you'))
    const raised = later.length > 0 ? null : yourCard(this.page)
    this.around.table.update(view, 'you', optionsFor(view, 'you'), raised, deal)
    if (later.length === 0) return
    if (wait === 0) this.act(later, PACE, false)
    else this.timer = window.setTimeout(() => this.act(later, PACE, false), wait)
  }

  /** Returns whether it was the card to play. */
  private press(card: Card): boolean {
    const raised = yourCard(this.page)
    if (card === raised) this.go(this.page + 1)
    else this.around.toast(raised ? `Play the ${cardName(raised)} here, or press Next` : 'Press Next to go on')
    return card === raised
  }

  /** Whether there is text below what fits. */
  private unread(): boolean {
    const el = document.querySelector('.lesson-text')!
    return el.scrollHeight - el.clientHeight - el.scrollTop > 8
  }

  /** On small screens Next first shows the rest of the page, so that nobody misses a rule. */
  private next(): void {
    const el = document.querySelector('.lesson-text')!
    if (!this.unread()) return this.go(this.page + 1)
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ top: el.clientHeight - 48, behavior: smooth ? 'smooth' : 'auto' })
  }

  private markUnread = (): void => {
    const unread = this.unread()
    document.querySelector('.lesson-text')!.classList.toggle('unread', unread)
    document.getElementById('lesson-next')!.textContent = unread ? 'More' : this.page === PAGES.length - 1 ? 'Finish' : 'Next'
  }

  private onKey = (e: KeyboardEvent): void => {
    if (document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowRight' && (this.unread() || this.page < PAGES.length - 1)) this.next()
    else if (e.key === 'ArrowLeft' && this.page > 0) this.go(this.page - 1)
    else if (e.key === 'Escape') this.around.onLeave()
  }

  private placeLabels(): void {
    const { table } = this.around
    const { view } = this
    if (!view) return showLabels([])
    const tags = view.players.slice(1).map((p) =>
      seatTag(table, p.id, NAMES[p.id as Who], view.finished.includes(p.id) ? null : p.cards, gameRole(view, p)))
    showLabels(view.over ? tags : [...tags, deckTag(table, view)])
  }

  private write(): void {
    const { page, around } = this
    const { chapter, title, text, steps } = PAGES[page]!
    const old = document.querySelector('.lesson-text')
    const scrolled = old?.getAttribute('data-page') === String(page) ? old.scrollTop : 0
    render(document.getElementById('ui')!,
      h('section', { class: 'lesson', 'aria-label': 'How to play' },
        h('header', {},
          h('button', { id: 'lesson-list', class: 'quiet', 'aria-label': `Page ${page + 1} of ${PAGES.length}. Show all the rules`, onclick: () => this.showList() },
            `All rules, ${page + 1} of ${PAGES.length}`),
          h('button', { id: 'lesson-leave', class: 'quiet', onclick: around.onLeave }, around.leave)),
        this.notice && h('p', { class: 'notice', role: 'alert' }, this.notice),
        h('div', { class: 'lesson-text', 'data-page': page, onscroll: this.markUnread },
          h('p', { class: 'hint chapter' }, chapter),
          h('h2', { tabindex: -1 }, title),
          ...text.map((t) => h('p', {}, ...inline(t))),
          steps && h('ol', {}, ...steps.map((s) => h('li', {}, s))),
          yourCard(page) && h('p', { class: 'hint' }, 'Your turn: play the raised card, or press Next.')),
        h('footer', {},
          h('button', { id: 'lesson-back', disabled: page === 0, onclick: () => this.go(page - 1) }, 'Back'),
          h('button', { id: 'lesson-next', class: 'primary', onclick: () => this.next() }, 'Next'))))
    document.querySelector('.lesson-text')!.scrollTop = scrolled
    this.markUnread()
  }

  /** Every page by name, for looking up one rule. */
  private showList(): void {
    const chapters = [...new Set(PAGES.map((p) => p.chapter))]
    this.around.openDialog(
      h('h2', {}, 'All the rules'),
      ...chapters.map((chapter) =>
        h('div', { class: 'rules' }, h('h3', {}, chapter), h('ul', {},
          ...PAGES.map((p, i) => p.chapter === chapter &&
            h('li', {}, h('button', {
              id: `rule-${p.id}`, class: 'quiet', 'aria-current': i === this.page && 'page',
              onclick: () => {
                document.querySelector<HTMLDialogElement>('#dialog')!.close()
                this.go(i)
              },
            }, p.title)))))))
  }
}
