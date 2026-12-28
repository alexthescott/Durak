/** Long jobs in small steps, so that they can be done ahead of time without holding anything up. */

/** Pauses at every `yield`. If it yields a promise, there is no point in going on before that, unless it can't wait. */
export type Work<T> = Generator<Promise<void> | void, T, void>

/** Does all that is left, right now. */
export function complete<T>(work: Work<T>): T {
  for (;;) {
    const { done, value } = work.next()
    if (done) return value
  }
}

/** Something that takes a while to make, and is made once. */
export interface Lazy<T> {
  /** Makes whatever part of it isn't there yet. */
  (): T
  /** Takes only the first step, such as asking a worker for something. */
  begin(): void
  /** Makes it step by step, from wherever it got to. */
  ahead(): Work<void>
}

export function once<T>(make: () => Work<T>): Lazy<T> {
  let work: Work<T> | undefined
  let made: { value: T } | undefined
  /** What the last step is waiting for. */
  let awaited: Promise<void> | void
  const step = () => {
    // Several can be waiting for the same thing.
    if (made) return
    try {
      const { done, value } = (work ??= make()).next()
      awaited = undefined
      if (done) return void (made = { value })
      const promise = (awaited = value)
      void promise?.then(() => void (awaited === promise && (awaited = undefined)))
    } catch (e) {
      // What failed can't be carried on with, so the next attempt starts over.
      work = undefined
      throw e
    }
  }
  const get = () => {
    while (!made) step()
    return made.value
  }
  return Object.assign(get, {
    begin: () => void (work || step()),
    *ahead() {
      while (!made) {
        // Whoever goes on although this isn't there yet can't wait for it.
        if (awaited) yield awaited
        step()
        if (!made && !awaited) yield
      }
    },
  })
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Milliseconds that go into a job before the browser gets a turn, if it can't say how long it can wait. */
const SLICE = 6

/** Waits until the browser has nothing better to do, and returns a way to ask whether that is still so. Safari can't tell, so there it only leaves gaps. */
export const spare = () => new Promise<() => boolean>((resolve) => {
  if (typeof requestIdleCallback === 'function') return void requestIdleCallback((idle) => resolve(() => idle.timeRemaining() > 1), { timeout: 500 })
  setTimeout(() => {
    const end = performance.now() + SLICE
    resolve(() => performance.now() < end)
  }, 24)
})

/** Works on something while nothing else is going on. Gives up as soon as `wanted` says no, and returns whether it got to the end. */
export async function inSpareTime(work: Work<void>, wanted: () => boolean): Promise<boolean> {
  for (;;) {
    const more = await spare()
    if (!wanted()) return false
    do {
      const { done, value } = work.next()
      if (done) return true
      if (!value) continue
      await value
      break
    } while (more())
  }
}
