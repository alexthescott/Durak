/** Creates, joins and resumes rooms, remembering who this browser is in each. */
import { loadIdentity, newCode, newIdentity, roomSecret } from './crypto'
import type { SavedIdentity } from './crypto'
import type { Relay } from './relay'
import { GuestRoom } from './guest'
import { HostRoom, newRoom } from './host'
import type { SavedRoom } from './host'
import { MqttRelay } from './relay'
import type { Level } from '../engine/bot'
import type { ThemeId } from '../themes'

const KEEP_FOR = 2 * 24 * 60 * 60 * 1000
const hostKey = (code: string) => `durak:host:${code}`
const guestKey = (code: string) => `durak:guest:${code}`
const tabKey = (code: string) => `durak:tab:${code}`

interface Stored<T> {
  at: number
  value: T
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Stored<T>).value : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify({ at: Date.now(), value }))
  } catch (err) {
    console.warn('Could not save; a reload will lose this seat', err)
  }
}

/** Forgets rooms nobody has touched for a couple of days. */
export function forgetOldRooms(): void {
  for (const key of Object.keys(localStorage)) {
    if (!/^durak:(host|guest):/.test(key)) continue
    try {
      if (Date.now() - (JSON.parse(localStorage.getItem(key)!) as Stored<unknown>).at < KEEP_FOR) continue
    } catch {
      // Unreadable: drop it.
    }
    localStorage.removeItem(key)
  }
}

/**
 * Claims a seat for this tab until it closes, so two tabs never play as the same person. Pass
 * `mine` when this tab held it a moment ago: a reload can start before the old page lets go.
 *
 * Retries are counted, not timed. Drawing the first frame can block the page for seconds, and a
 * deadline would expire in that time even though the seat was free.
 */
async function claim(name: string, mine: boolean): Promise<boolean> {
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  const tries = !mine ? 1 : navigation?.type === 'reload' ? 60 : 10
  for (let i = 0; i < tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 100))
    if (await tryLock(name)) return true
  }
  return false
}

function tryLock(name: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        // Held until this promise settles, which is never: closing the tab releases it.
        return lock ? new Promise<void>(() => {}) : undefined
      })
      .catch(reject)
  })
}

async function openHost(saved: SavedRoom, relay?: Relay): Promise<HostRoom> {
  const { code } = saved
  sessionStorage.setItem(tabKey(code), 'host')
  const [secret, identity] = await Promise.all([roomSecret(code), loadIdentity(saved.identity)])
  const host: HostRoom = new HostRoom(saved, secret, identity, relay ?? new MqttRelay(), (room) => {
    write(hostKey(code), room)
    // Someone else hosts now. Coming back later as a guest should still lead to the same seat.
    if (!room && host.status === 'handed') write(guestKey(code), [...seatsIn(code), saved.identity])
  })
  return host
}

/** Everyone this browser has been as a guest in a room: one for each tab. */
const seatsIn = (code: string): SavedIdentity[] => read<SavedIdentity[]>(guestKey(code)) ?? []

export async function hostRoom(name: string, theme: ThemeId, level: Level): Promise<HostRoom> {
  const code = newCode()
  await claim(hostKey(code), false)
  return openHost(newRoom(code, await newIdentity(), name, theme, level))
}

/** Reopens a room this browser was hosting, unless another tab still is. */
export async function resumeHost(code: string): Promise<HostRoom | null> {
  const saved = read<SavedRoom>(hostKey(code))
  if (!saved || !(await claim(hostKey(code), sessionStorage.getItem(tabKey(code)) === 'host'))) return null
  return openHost(saved)
}

/** True when this tab was already sitting in the room, so a reload can go straight back in. */
export const wasSeated = (code: string): boolean => sessionStorage.getItem(tabKey(code)) !== null

/** `onPromoted` is called if the host leaves and hands the room to this browser. */
export async function joinRoom(
  code: string, name: string, onPromoted: (from: GuestRoom, to: HostRoom) => void,
): Promise<GuestRoom> {
  const known = seatsIn(code)
  const mine = sessionStorage.getItem(tabKey(code))
  known.sort((a, b) => Number(b.id === mine) - Number(a.id === mine))

  let found: SavedIdentity | undefined
  for (const candidate of known) {
    if (await claim(`durak:seat:${candidate.id}`, candidate.id === mine)) {
      found = candidate
      break
    }
  }
  const saved = found ?? (await newIdentity())
  if (!found) {
    await claim(`durak:seat:${saved.id}`, false)
    write(guestKey(code), [...known, saved])
  }
  sessionStorage.setItem(tabKey(code), saved.id)
  const [secret, identity] = await Promise.all([roomSecret(code), loadIdentity(saved)])
  const relay = new MqttRelay()
  const guest = new GuestRoom(code, name, secret, identity, relay)
  guest.onHandover = (room, takenFrom) => {
    void (async () => {
      await claim(hostKey(code), false)
      const host = await openHost({ ...room, code, identity: saved, takenFrom }, relay)
      // From here on this seat is the host's, and no other tab may sit in it as a guest.
      write(guestKey(code), seatsIn(code).filter((s) => s.id !== saved.id))
      onPromoted(guest, host)
    })()
  }
  return guest
}

export function forgetSeat(code: string): void {
  sessionStorage.removeItem(tabKey(code))
}

/**
 * Browsers slow timers in background tabs to as little as one a minute, which would make a host
 * who switched tabs look gone. Timers inside a worker keep their pace.
 */
export function everySecond(callback: () => void): void {
  const source = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)']))
  new Worker(source).onmessage = callback
}
