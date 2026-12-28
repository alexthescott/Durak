/** Everything that can be heard is a recording. Most kinds have several takes, and no take is played the same way twice. */

/** Files are named after their kind and numbered: `place-1.mp3`, `place-2.mp3` and so on. */
export const KINDS = [
  'place', 'slide', 'shove', 'fan',
  'laugh', 'groan', 'gasp', 'clap', 'clink', 'tick',
  'thud', 'jingle', 'trombone', 'trumpet', 'knock',
] as const
export type Kind = typeof KINDS[number]

export const FILES = import.meta.glob<string>('./recordings/*.mp3', { eager: true, query: '?url', import: 'default' })

/** How far a sound can stray from its recording: enough to hear, not enough to notice. */
const PITCH = 0.07
const LOUD = 0.18
/** In decibels, above `BRIGHT_FROM` hertz. */
const BRIGHT = 3.5
const BRIGHT_FROM = 2800

export interface Variation {
  take: number
  /** Speed, which is also pitch. */
  rate: number
  loud: number
  bright: number
}

/** Picks any take but the last one played, and a slightly different pitch, loudness and tone. */
export function vary(takes: number, last: number | undefined, random: () => number = Math.random): Variation {
  const stray = (by: number) => (random() * 2 - 1) * by
  const others = Array.from({ length: takes }, (_, i) => i).filter((i) => takes === 1 || i !== last)
  return {
    take: others[Math.floor(random() * others.length)] ?? 0,
    rate: 1 + stray(PITCH),
    loud: 1 + stray(LOUD),
    bright: stray(BRIGHT),
  }
}

/** Where the sound begins. MP3 puts a little silence in front, which would make every sound late. */
export function onset(samples: Float32Array, rate: number): number {
  const peak = samples.reduce((most, s) => Math.max(most, Math.abs(s)), 0)
  const first = samples.findIndex((s) => Math.abs(s) > peak * 0.05)
  return Math.max(0, first / rate - 0.003)
}

interface Take {
  buffer: AudioBuffer
  from: number
}
const takes = new Map<Kind, Take[]>()
const last = new Map<Kind, number>()
let loading: Promise<void> | undefined

/** Fetches every recording, once. If that fails it stays quiet, and the next sound tries again. */
export function loadRecordings(): Promise<void> {
  if (!('OfflineAudioContext' in window)) return Promise.resolve()
  return (loading ??= load().catch((err: unknown) => {
    console.warn('No sounds:', err)
    loading = undefined
  }))
}

async function load(): Promise<void> {
  // Unlike a real one, this can decode before the player has touched the page.
  const decoder = new OfflineAudioContext(1, 1, 44_100)
  const decoded = await Promise.all(Object.entries(FILES).map(async ([path, url]) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${response.status} for ${url}`)
    const buffer = await decoder.decodeAudioData(await response.arrayBuffer())
    const kind = path.split('/').at(-1)!.split('-')[0] as Kind
    return { kind, buffer, from: onset(buffer.getChannelData(0), buffer.sampleRate) }
  }))
  takes.clear()
  for (const { kind, ...take } of decoded) takes.set(kind, [...(takes.get(kind) ?? []), take])
}

/** Plays a kind of sound at a time on the audio clock. With a `length` in seconds, the rest fades out. */
export function playRecording(audio: BaseAudioContext, kind: Kind, at: number, loud: number, length?: number): void {
  const choices = takes.get(kind)
  if (!choices) return void loadRecordings()
  const how = vary(choices.length, last.get(kind))
  last.set(kind, how.take)
  const { buffer, from } = choices[how.take]!
  const source = audio.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = how.rate
  const tone = audio.createBiquadFilter()
  tone.type = 'highshelf'
  tone.frequency.value = BRIGHT_FROM
  tone.gain.value = how.bright
  const volume = audio.createGain()
  volume.gain.setValueAtTime(loud * how.loud, at)
  source.connect(tone).connect(volume).connect(audio.destination)
  source.start(at, from)
  if (length) {
    volume.gain.setTargetAtTime(0, at + length, 0.03)
    source.stop(at + length + 0.2)
  }
}
