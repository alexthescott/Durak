/** Keeps every table that was built, and gets the others ready before anyone asks for them. */
import type { Object3D } from 'three'
import { THEME_IDS } from '../themes'
import type { ThemeId } from '../themes'
import { buildFurniture } from './furniture'
import type { Furniture } from './furniture'
import type { Picture } from './picture'
import { SETTINGS } from './settings'
import { inSpareTime, once, pause, spare } from './work'
import type { Lazy } from './work'

/**
 * After each thing it gets ready, the graphics card is left alone for this many times as long as that took.
 * Everything else on the screen needs it too, other tabs included, and without a real one it is slow.
 */
const REST = 3

export class Showroom {
  private tables = new Map<string, Lazy<Furniture>>()
  /** Those on the graphics card. */
  private loaded = new Set<string>()
  private preparing = false

  constructor(private picture: Picture) {}

  private table(theme: ThemeId, portrait: boolean, closeUp: boolean): { key: string; build: Lazy<Furniture> } {
    const key = [theme, portrait, closeUp].join()
    let build = this.tables.get(key)
    if (!build) this.tables.set(key, (build = once(() => buildFurniture(SETTINGS[theme], portrait, closeUp))))
    return { key, build }
  }

  /** A table to draw right away, whether it is ready or not. */
  get(theme: ThemeId, portrait: boolean, closeUp: boolean): Furniture {
    const { key, build } = this.table(theme, portrait, closeUp)
    this.loaded.add(key)
    return build()
  }

  /**
   * Gets every table ready while nothing else is going on. `portrait` says how the screen is held, or
   * null once nobody is choosing a table any more.
   */
  async prepare(portrait: () => boolean | null): Promise<void> {
    if (this.preparing) return
    this.preparing = true
    try {
      for (;;) {
        const upright = portrait()
        if (upright === null) return
        const next = THEME_IDS.map((theme) => this.table(theme, upright, false)).find(({ key }) => !this.loaded.has(key))
        if (!next) return
        await this.prepareOne(next.key, next.build, () => portrait() === upright && !this.loaded.has(next.key))
      }
    } finally {
      this.preparing = false
    }
  }

  private async prepareOne(key: string, build: Lazy<Furniture>, wanted: () => boolean): Promise<void> {
    if (!(await inSpareTime(build.ahead(), wanted))) return
    const { objects } = build()
    for (const object of objects) {
      await spare()
      if (!wanted()) break
      const start = performance.now()
      await this.picture.load(object)
      await pause((performance.now() - start) * REST)
    }
    if (wanted()) this.loaded.add(key)
    else if (!this.loaded.has(key)) this.picture.unload(objects)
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
