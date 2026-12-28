/** What this phone or computer can do for a player besides showing the game. */

const PREFS = {
  /** A sound, and a buzz on phones, when it becomes your turn. */
  nudge: 'durak:nudge',
  /** Cards, reactions and the fool's cap can be heard. */
  sounds: 'durak:sounds',
  /** Say "nothing to add" by itself when there is nothing to add. */
  autopass: 'durak:autopass',
  /** Make the cards that can be played stand out from the rest of the hand. */
  highlight: 'durak:highlight',
} as const
export type Pref = keyof typeof PREFS

/** What is on until the player says otherwise. */
const ON_AT_FIRST: readonly Pref[] = ['sounds', 'autopass', 'highlight']

export const isOn = (pref: Pref): boolean => {
  const chosen = localStorage.getItem(PREFS[pref])
  return chosen === null ? ON_AT_FIRST.includes(pref) : chosen === 'on'
}
export const setPref = (pref: Pref, on: boolean): void => localStorage.setItem(PREFS[pref], on ? 'on' : 'off')

/** Phones have a share sheet people know. On computers, copying the link is quicker. */
export const canShare = (): boolean => 'share' in navigator && matchMedia('(pointer: coarse)').matches

export async function share(url: string): Promise<void> {
  try {
    await navigator.share({ title: 'Durak', text: 'Come and play Durak', url })
  } catch (err) {
    // Closing the sheet without choosing anyone is fine.
    if (!(err instanceof DOMException && err.name === 'AbortError')) throw err
  }
}

let audio: AudioContext | undefined

/** Browsers only allow sound after the player has touched the page. Call this when they do. */
export function allowSound(): void {
  if (!(isOn('nudge') || isOn('sounds')) || !('AudioContext' in window)) return
  audio ??= new AudioContext()
  // Not only 'suspended': on iPhones a call leaves it 'interrupted'.
  if (audio.state !== 'running') void audio.resume().catch(() => {})
}

/** Where sounds go, once the browser allows any. */
export const speaker = (): AudioContext | undefined => (audio?.state === 'running' ? audio : undefined)

/** Two soft knocks, like someone tapping the table. */
export function nudge(): void {
  if (!isOn('nudge')) return
  navigator.vibrate?.([60, 70, 60])
  if (audio?.state !== 'running') return
  for (const [delay, pitch] of [[0, 392], [0.13, 523]] as const) {
    const at = audio.currentTime + delay
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.type = 'triangle'
    tone.frequency.setValueAtTime(pitch, at)
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.18, at + 0.01)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.28)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.3)
  }
}

let wanted = false
let lock: WakeLockSentinel | null = null
let asking = false

/** Keeps the screen from switching itself off, or stops doing so. Safe to call on every update. */
export function keepAwake(on: boolean): void {
  wanted = on
  void settleLock()
}

async function settleLock(): Promise<void> {
  if (asking || !('wakeLock' in navigator)) return
  asking = true
  try {
    if (!wanted) {
      await lock?.release()
      lock = null
    } else if (!document.hidden && (!lock || lock.released)) {
      lock = await navigator.wakeLock.request('screen')
    }
  } catch {
    // Refused, for example to save battery. The game works without it.
  } finally {
    asking = false
  }
  if (!wanted && lock) void settleLock()
}

// The browser drops the lock whenever the page is hidden.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void settleLock())
