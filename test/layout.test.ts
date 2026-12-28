import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { FOV, TableCamera } from '../src/ui/camera'
import { Layout } from '../src/ui/layout'
import { CARD_H, CARD_W } from '../src/ui/models'

/** The camera only needs something to listen to. */
const canvas = () => {
  const target = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() })
  return Object.assign(target, { getRootNode: () => target }) as unknown as HTMLCanvasElement
}
function frame(width: number, height: number) {
  const layout = new Layout(FOV)
  layout.resize(width, height)
  const view = new TableCamera(canvas(), layout)
  view.reset()
  return { layout, view }
}

const NARROW = [[390, 844], [360, 640], [320, 568], [280, 653], [412, 915], [320, 460], [360, 539], [360, 540], [450, 500], [539, 500], [540, 501], [600, 667]] as const

describe('narrow screens', () => {
  it.each(NARROW)('keep the cards on the table clear of the buttons at %i by %i', (width, height) => {
    const { layout, view } = frame(width, height)
    // Two rows of controls start this far above the bottom of the screen.
    const controls = height - layout.handHeight() - 30 - 46 - 8 - 34
    for (const count of [1, 2, 4]) {
      for (let i = 0; i < count; i++) {
        const { attack, defence } = layout.pairSpots(i, count)
        for (const { pos, quat, scale } of [attack, defence]) {
          for (const x of [-0.5, 0.5]) {
            for (const y of [-0.5, 0.5]) {
              const corner = new Vector3(x * CARD_W, y * CARD_H, 0).multiplyScalar(scale).applyQuaternion(quat).add(pos)
              expect(view.toScreen(corner).y).toBeLessThan(controls)
            }
          }
        }
      }
    }
  })
  it.each(NARROW)('keep the label of the deck clear of the buttons at %i by %i', (width, height) => {
    const { layout, view } = frame(width, height)
    expect(view.toScreen(layout.deckLabelSpot()).y + 30).toBeLessThan(height - layout.handHeight() - 30 - 46 - 8 - 34)
  })
})

describe('upright and on its side', () => {
  it('changes over in the same place as the style sheet', async () => {
    const { readFile } = await import('node:fs/promises')
    const css = await readFile(new URL('../src/ui/style.css', import.meta.url), 'utf8')
    const limits = [...css.matchAll(/max-aspect-ratio: (\d+)\/(\d+)/g)].map(([, a, b]) => Number(a) / Number(b))
    expect(limits.length).toBeGreaterThan(0)
    expect(limits.length).toBeGreaterThan(0)
    for (const [width, height] of [[400, 500], [399, 500], [600, 667], [800, 1000], [799, 1000], [768, 1024]] as const) {
      const { layout } = frame(width, height)
      for (const limit of limits) expect(width / height <= limit, `${width} by ${height}`).toBe(layout.portrait)
    }
  })
})

describe('a card dragged out of the hand', () => {
  it.each([[390, 844], [844, 390], [1280, 720]] as const)('stays under the pointer at %i by %i', (width, height) => {
    const { layout, view } = frame(width, height)
    for (const at of [{ x: 20, y: 30 }, { x: width / 2, y: height / 2 }, { x: width - 10, y: height - 40 }]) {
      const { pos, scale } = layout.draggedSpot(at)
      const onScreen = (dy: number) => view.toScreen(view.camera.localToWorld(pos.clone().add(new Vector3(0, dy * CARD_H * scale, 0))))
      expect(onScreen(0).x).toBeCloseTo(at.x)
      expect(onScreen(0).y).toBeCloseTo(at.y)
      expect(onScreen(-0.5).y - onScreen(0.5).y).toBeCloseTo(layout.handHeight())
    }
  })
  it.each(NARROW)('is out of the hand above it, but not where it belongs, at %i by %i', (width, height) => {
    const { layout, view } = frame(width, height)
    const { spots } = layout.hand(['Spades6', 'Hearts7', 'Clubs8'], 'Clubs', () => 0.24)
    for (const { pos } of spots) expect(layout.clearOfHand(view.toScreen(view.camera.localToWorld(pos.clone())).y)).toBe(false)
    expect(layout.clearOfHand(layout.tableRoom().bottom)).toBe(true)
  })
})
