/** Keeps every table that was built, and gets the others ready before anyone asks for them. */
import type { Object3D } from 'three'
import type { ThemeId } from '../themes'
import { buildFurniture } from './furniture'
import type { Furniture } from './furniture'
import type { Picture } from './picture'
import { SETTINGS } from './settings'
import { inSpareTime, once, pause } from './work'
import type { Lazy } from './work'

/**
 * After each thing it gets ready ahead of time, the graphics card is left alone for this part of the time that took.
 * Everything else on the screen needs it too, other tabs included, and without a real one it is slow.
 */
const REST = 0.2

/** Which table, whether the screen is upright, and whether only the top is seen from close up. */
export type Look = readonly [theme: ThemeId, portrait: boolean, closeUp: boolean]

export class Showroom {
  private tables = new Map<string, Lazy<Furniture>>()
  /** Those on the graphics card. */
  private loaded = new Set<string>()
  private preparing = false

  constructor(private picture: Picture) {}

  private table(look: Look): Lazy<Furniture> {
    const key = look.join()
    let build = this.tables.get(key)
    if (!build) this.tables.set(key, (build = once(() => buildFurniture(SETTINGS[look[0]], look[1], look[2]))))
    return build
  }

  /** Whether it can be drawn without anything having to wait. */
  has(look: Look): boolean {
    return this.loaded.has(look.join())
  }

  /** A table to draw right away, whether it is ready or not. */
  get(look: Look): Furniture {
    this.loaded.add(look.join())
    return this.table(look)()
  }

  /** Has a table built without waiting for it. */
  async build(look: Look): Promise<void> {
    for (const step of this.table(look).ahead()) await (step ?? pause(0))
  }

  /** Gets a table ready that somebody is waiting for. Returns whether it got there before `wanted` said no. */
  async fetch(look: Look, wanted: () => boolean): Promise<boolean> {
    if (this.has(look)) return true
    const build = this.table(look)
    for (const step of build.ahead()) {
      await (step ?? pause(0))
      if (!wanted()) return false
    }
    if (!(await this.picture.load(build().objects, wanted))) return false
    this.loaded.add(look.join())
    return true
  }

  /** Gets tables ready while nothing else is going on: whatever `wanted` lists, for as long as it does. */
  async prepare(wanted: () => readonly Look[]): Promise<void> {
    if (this.preparing) return
    this.preparing = true
    try {
      const looks = wanted()
      // The worker can paint them all meanwhile, and the page can build one while the graphics card is busy with another.
      for (const look of looks) this.table(look).begin()
      void this.buildAhead(looks, wanted)
      for (;;) {
        const next = wanted().find((look) => !this.has(look))
        if (!next) return
        await this.prepareOne(next, () => !this.has(next) && wanted().some((look) => look.join() === next.join()))
      }
    } finally {
      this.preparing = false
    }
  }

  private async buildAhead(looks: readonly Look[], wanted: () => readonly Look[]): Promise<void> {
    for (const look of looks) await inSpareTime(this.table(look).ahead(), () => wanted().some((other) => other.join() === look.join()))
  }

  private async prepareOne(look: Look, wanted: () => boolean): Promise<void> {
    const build = this.table(look)
    if (!(await inSpareTime(build.ahead(), wanted))) return
    const { objects } = build()
    await this.picture.openGlow()
    if (await this.picture.load(objects, wanted, (busy) => pause(busy * REST))) this.loaded.add(look.join())
    else if (!this.has(look)) this.picture.unload(objects)
  }

  /** Frees the graphics card of every table but the one made of `inUse`. */
  putAway(inUse: readonly Object3D[]): void {
    for (const key of this.loaded) {
      const { objects } = this.tables.get(key)!()
      if (objects[0] === inUse[0]) continue
      this.picture.unload(objects)
      this.loaded.delete(key)
    }
  }
}
