/** Has a worker do the painting, so that the page has its hands free, even while the rest of the game is still on its way. */
import type { Recipe } from './paint'

export interface Order {
  recipe: Recipe
  /** Resolves once it is painted, or once it is clear that the worker can't. */
  promise: Promise<void>
  /** The picture, upside down, which is the way graphics cards want them. */
  done?: ImageBitmap
}

/** The first thing anyone gets to see. Asked for before anything else has loaded. */
export const FRONT_CLOTH: ['felt', [number, number, number]] = ['felt', [143, 84, 17]]

const orders = new Map<number, Order>()
const waiting = new Map<number, () => void>()
let worker: Worker | null | undefined
let early: Order | undefined

/** Older browsers can't paint in a worker. */
function hire(): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const hired = new Worker(new URL('./painter.ts', import.meta.url), { type: 'module' })
  const settle = (id: number) => {
    waiting.get(id)?.()
    waiting.delete(id)
    orders.delete(id)
  }
  hired.onmessage = ({ data: { id, picture } }: MessageEvent<{ id: number; picture?: ImageBitmap }>) => {
    if (picture) orders.get(id)!.done = picture
    settle(id)
  }
  hired.onerror = () => {
    worker = null
    for (const id of [...waiting.keys()]) settle(id)
  }
  return hired
}

let last = 0
export function order(recipe: Recipe): Order {
  const [kind, , ...how] = recipe
  if (early && JSON.stringify([kind, ...how]) === JSON.stringify(FRONT_CLOTH)) {
    const made = early
    early = undefined
    return made
  }
  worker = worker === undefined ? hire() : worker
  if (!worker) return { recipe, promise: Promise.resolve() }
  const id = ++last
  const made: Order = { recipe, promise: new Promise((resolve) => waiting.set(id, resolve)) }
  orders.set(id, made)
  worker.postMessage({ id, recipe })
  return made
}

export function orderEarly(): void {
  const [kind, base] = FRONT_CLOTH
  early = order([kind, Math.floor(1 + Math.random() * 2147483645), base])
}
