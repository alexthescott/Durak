/** What the table sounds like. Cards are recordings. Reactions and the fool's cap are made here from noise and tones. */
import type { GameView } from '../engine/view'
import type { Reaction } from '../net/reactions'
import { isOn, speaker } from './device'
import { playRecording } from './recordings'
import type { Kind } from './recordings'

export type Sound = 'deal' | 'draw' | 'attack' | 'defend' | 'bounce' | 'swap' | 'taking' | 'clear' | 'take' | 'fool'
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

/** What can be heard when the game goes from one view to the next. */
export function cuesFor(before: GameView | undefined, now: GameView): Cue[] {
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
  if (now.over?.durak && !before.over) add('fool', CAP_LANDS)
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

export function perform(audio: BaseAudioContext, { sound, at, cards = 1 }: Cue): void {
  SOUNDS[sound](new Kit(audio, audio.currentTime + at / 1000), cards)
}

export const voice = (audio: BaseAudioContext, what: Reaction): void => VOICES[what](new Kit(audio, audio.currentTime + 0.02))

const noises = new WeakMap<BaseAudioContext, AudioBuffer>()
function noise(audio: BaseAudioContext): AudioBuffer {
  let buffer = noises.get(audio)
  if (!buffer) {
    buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    noises.set(audio, buffer)
  }
  return buffer
}

/** What every sound is made of. Times are in seconds from the start of the sound. */
class Kit {
  constructor(private audio: BaseAudioContext, private start: number) {}

  /** Starts at once and dies away, or swells first if it has a `rise`. */
  private envelope(at: number, length: number, loud: number, rise: number): GainNode {
    const gain = this.audio.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.linearRampToValueAtTime(loud, at + rise)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
    gain.connect(this.audio.destination)
    return gain
  }

  /** Paper and air: noise around a pitch, which can slide. */
  rustle(at: number, length: number, loud: number, pitch: number, to = pitch, rise = 0.002): void {
    const begin = this.start + at
    const source = this.audio.createBufferSource()
    source.buffer = noise(this.audio)
    source.loop = true
    const filter = this.audio.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 0.8
    filter.frequency.setValueAtTime(pitch, begin)
    filter.frequency.exponentialRampToValueAtTime(to, begin + length)
    source.connect(filter).connect(this.envelope(begin, length, loud, rise))
    source.start(begin, Math.random() * 0.9)
    source.stop(begin + length)
  }

  tone(at: number, length: number, loud: number, pitch: number, to = pitch, type: OscillatorType = 'sine', rise = 0.005): void {
    const begin = this.start + at
    const source = this.audio.createOscillator()
    source.type = type
    source.frequency.setValueAtTime(pitch, begin)
    source.frequency.exponentialRampToValueAtTime(to, begin + length)
    source.connect(this.envelope(begin, length, loud, rise))
    source.start(begin)
    source.stop(begin + length)
  }

  /** Real cards, which vary by themselves. */
  cards(kind: Kind, at: number, loud: number, length?: number): void {
    playRecording(this.audio, kind, this.start + at, loud, length)
  }
  /** Cards coming off the deck, one after another. Hands are never perfectly even. */
  flicks(count: number, step: number): void {
    for (let i = 0; i < count; i++) this.cards('slide', (i + Math.random() * 0.3) * step, 0.2, 0.12)
  }
  bell(at: number, loud: number): void {
    const vary = 0.94 + Math.random() * 0.12
    for (const [pitch, part] of [[2090, 1], [3170, 0.6], [4720, 0.35]] as const) this.tone(at, 0.4, loud * part, pitch * vary, pitch * vary, 'sine', 0.002)
  }
}

const SOUNDS: Record<Sound, (kit: Kit, cards: number) => void> = {
  // The same pace as in table.ts.
  deal: (kit, cards) => kit.flicks(cards, Math.min(0.06, 1.5 / cards)),
  draw: (kit, cards) => kit.flicks(cards, 0.08),
  attack: (kit) => kit.cards('place', 0, 0.7),
  defend: (kit) => kit.cards('place', 0, 0.9),
  bounce: (kit) => {
    kit.cards('place', 0, 0.7)
    kit.cards('slide', 0.08, 0.6)
  },
  swap: (kit) => kit.flicks(2, 0.14),
  taking: (kit) => kit.cards('fan', 0, 0.5),
  clear: (kit) => kit.cards('shove', 0, 0.4),
  take: (kit) => {
    kit.cards('shove', 0, 0.55)
    kit.cards('place', 0.36, 0.5)
  },
  // The cap lands, bounces twice with its bells ringing, and then a tune for the fool.
  fool: (kit) => {
    kit.tone(0, 0.14, 0.35, 120, 60)
    for (const [at, loud] of [[0, 0.07], [0.05, 0.05], [0.42, 0.055], [0.46, 0.035], [0.68, 0.04], [0.73, 0.025]] as const) kit.bell(at, loud)
    const tune = [[1, 523], [1.14, 494], [1.28, 466], [1.42, 440]] as const
    for (const [at, pitch] of tune) kit.tone(at, 0.17, 0.14, pitch, pitch, 'triangle')
    kit.tone(1.62, 0.7, 0.16, 349, 330, 'triangle', 0.03)
    kit.bell(1.62, 0.04)
  },
}

const VOICES: Record<Reaction, (kit: Kit) => void> = {
  laugh: (kit) => [620, 560, 500, 450].forEach((pitch, i) => kit.tone(i * 0.11, 0.09, 0.13, pitch, pitch * 0.85, 'triangle')),
  groan: (kit) => kit.tone(0, 0.6, 0.15, 240, 120, 'triangle', 0.08),
  gasp: (kit) => kit.rustle(0, 0.32, 0.22, 900, 3200, 0.2),
  clap: (kit) => [0, 0.55, 1.1].forEach((at) => {
    kit.rustle(at, 0.08, 0.5, 1100)
    kit.rustle(at + 0.012, 0.06, 0.3, 1900)
  }),
  cheers: (kit) => {
    for (const [pitch, loud] of [[1760, 0.09], [2640, 0.06], [4100, 0.03]] as const) kit.tone(0, 0.5, loud, pitch, pitch, 'sine', 0.002)
  },
  hurry: (kit) => [0, 0.25, 0.5, 0.75].forEach((at, i) => kit.tone(at, 0.05, 0.14, i % 2 ? 900 : 1200, i % 2 ? 900 : 1200, 'triangle', 0.002)),
}
