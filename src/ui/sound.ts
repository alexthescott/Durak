/** What the table sounds like, and when. */
import type { GameView } from '../engine/view'
import type { Reaction } from '../net/reactions'
import { isOn, speaker } from './device'
import { playRecording } from './recordings'
import type { Kind } from './recordings'

export type Sound = 'deal' | 'draw' | 'attack' | 'defend' | 'bounce' | 'swap' | 'taking' | 'clear' | 'take' | 'cap' | 'fool' | 'win'
export interface Cue {
  sound: Sound
  /** Milliseconds from now, to match how long the cards take to get there. */
  at: number
  /** How many cards, for dealing and drawing. */
  cards?: number
}

/** A card is nearly there well before it stops moving. */
const LANDS = 230
/** When table.ts starts moving the cards of a finished bout, and then those that are drawn. */
const SWEPT = 260
const DRAWN = 460
/** When the fool's cap hits the table. */
const CAP_LANDS = 1200
/** Once the cap has stopped bouncing. */
const TUNE = CAP_LANDS + 1000
/** In a draw there is no cap to wait for, only the last cards. */
const DRAW_TUNE = 700

/** What `me` hears when the game goes from one view to the next. */
export function cuesFor(before: GameView | undefined, now: GameView, me: string): Cue[] {
  if (!before || (before.over && !now.over)) {
    const dealt = now.bout === 1 && now.table.length === 0 && !now.over
    return dealt ? [{ sound: 'deal', at: 150, cards: now.players.reduce((n, p) => n + p.cards, 0) }] : []
  }
  const cues: Cue[] = []
  const add = (sound: Sound, at: number, cards?: number) => cues.push({ sound, at, ...(cards && { cards }) })
  const newBout = now.bout > before.bout
  const old = new Map(newBout ? [] : before.table.map((p) => [p.attack, p]))
  // Several cards can arrive in one go after a bad connection. They shouldn't sound like one.
  const next = () => LANDS + cues.length * 90
  for (const p of now.table) {
    if (!old.has(p.attack)) add(p.bouncedTo ? 'bounce' : 'attack', next())
    if (p.defence && !old.get(p.attack)?.defence) add('defend', next())
  }
  if (now.trumpCard !== before.trumpCard) add('swap', 0)
  if (now.taking && !before.taking && !newBout) add('taking', 0)
  if (newBout && now.last) {
    add(now.last.kind === 'taken' ? 'take' : 'clear', SWEPT)
    const drawn = before.deck - now.deck
    if (drawn > 0) add('draw', DRAWN, drawn)
  }
  if (now.over && !before.over) {
    const { durak } = now.over
    if (durak) add('cap', CAP_LANDS)
    // A sad trombone for the fool, and a fanfare for everyone who got away. Whoever only watched did neither.
    if (now.players.some((p) => p.id === me)) add(durak === me ? 'fool' : 'win', durak ? TUNE : DRAW_TUNE)
  }
  return cues
}

export function playCues(cues: readonly Cue[]): void {
  const audio = isOn('sounds') && !document.hidden && speaker()
  if (audio) for (const cue of cues) perform(audio, cue)
}
export function playReaction(what: Reaction): void {
  const audio = isOn('sounds') && !document.hidden && speaker()
  if (audio) voice(audio, what)
}

/** Plays a recording some seconds from the start of the sound. With a `length`, the rest of it fades out. */
type Play = (kind: Kind, at: number, loud: number, length?: number) => void
const from = (audio: BaseAudioContext, start: number): Play =>
  (kind, at, loud, length) => playRecording(audio, kind, start + at, loud, length)

export function perform(audio: BaseAudioContext, { sound, at, cards = 1 }: Cue): void {
  SOUNDS[sound](from(audio, audio.currentTime + at / 1000), cards)
}

export const voice = (audio: BaseAudioContext, what: Reaction): void => VOICES[what](from(audio, audio.currentTime + 0.02))

/** Cards coming off the deck, one after another. Hands are never perfectly even. */
function flicks(play: Play, count: number, step: number): void {
  for (let i = 0; i < count; i++) play('slide', (i + Math.random() * 0.3) * step, 0.2, 0.12)
}

const SOUNDS: Record<Sound, (play: Play, cards: number) => void> = {
  // The same pace as in table.ts.
  deal: (play, cards) => flicks(play, cards, Math.min(0.06, 1.5 / cards)),
  draw: (play, cards) => flicks(play, cards, 0.08),
  attack: (play) => play('place', 0, 0.7),
  defend: (play) => play('place', 0, 0.9),
  bounce: (play) => {
    play('place', 0, 0.7)
    play('slide', 0.08, 0.6)
  },
  swap: (play) => flicks(play, 2, 0.14),
  taking: (play) => play('fan', 0, 0.5),
  clear: (play) => play('shove', 0, 0.4),
  take: (play) => {
    play('shove', 0, 0.55)
    play('place', 0.36, 0.5)
  },
  // The cap lands and bounces twice with its bells ringing.
  cap: (play) => {
    play('thud', 0, 0.8)
    for (const [at, loud] of [[0, 0.45], [0.42, 0.3], [0.68, 0.2]] as const) play('jingle', at, loud)
  },
  fool: (play) => play('trombone', 0, 0.9),
  win: (play) => play('trumpet', 0, 0.65),
}

const VOICES: Record<Reaction, (play: Play) => void> = {
  laugh: (play) => play('laugh', 0, 0.55),
  groan: (play) => play('groan', 0, 0.6),
  gasp: (play) => play('gasp', 0, 0.5),
  // Nobody claps in perfect time, least of all like this.
  clap: (play) => [0, 0.55, 1.1].forEach((at) => play('clap', at + Math.random() * 0.05, 0.5)),
  cheers: (play) => play('clink', 0, 0.6),
  hurry: (play) => [0, 0.25, 0.5, 0.75].forEach((at) => play('tick', at, 0.45)),
}
