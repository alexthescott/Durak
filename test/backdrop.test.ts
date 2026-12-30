import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { pictureFor, spreadBeside } from '../src/ui/backdrop'
import { FOV, TableCamera } from '../src/ui/camera'
import { ENDS, SHOTS, fileOf } from '../src/ui/front/shots'
import { Layout } from '../src/ui/layout'

/** The front page the way it is drawn. The camera only needs something to listen to. */
function closeUp(width: number, height: number): TableCamera {
  const target = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() })
  const layout = new Layout(FOV)
  layout.resize(width, height)
  const view = new TableCamera(Object.assign(target, { getRootNode: () => target }) as unknown as HTMLCanvasElement, layout)
  view.closeUp = true
  view.reset()
  return view
}

const WIDE = [[1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440], [932, 430]] as const
const UPRIGHT = [[390, 844], [360, 640], [412, 915], [430, 932], [320, 568], [768, 1024]] as const

describe('the picture of the front page', () => {
  it('exists in every size', () => {
    for (const shot of SHOTS) for (const height of shot.heights) expect(fileOf(shot, height)).toBeTruthy()
  })

  it('is taken on a screen of the same kind', () => {
    // An upright one that isn't narrow enough would show the cards where the form goes.
    for (const { upright, aspect } of SHOTS) {
      const layout = new Layout(FOV)
      layout.resize(1000 * aspect, 1000)
      expect(layout.portrait).toBe(upright)
    }
  })

  it.each(WIDE)('has the cards less than 4 pixels from where they would be drawn at %i by %i', (width, height) => {
    const placed = pictureFor({ width, height, top: 0, title: 200 })!
    expect(placed).not.toBeNull()
    const { shot, left } = placed
    const { side } = spreadBeside(width, height)
    const across = Math.round(shot.aspect * height)
    const [drawn, taken] = [closeUp(width, height), closeUp(across, height)]
    // The cards, and the highest and furthest the cap reaches.
    for (const [x, y, z] of [[-1.4, 0, 0.9], [1.4, 0, 0.9], [0, 0, 0], [0, 0, 1.9], [0, 1.2, -2.5]] as const) {
      const [a, b] = [drawn.toScreen(new Vector3(side + x, y, z)), taken.toScreen(new Vector3(shot.side + x, y, z))]
      expect(Math.abs(b.x + left - a.x)).toBeLessThan(4)
      expect(Math.abs(b.y - a.y)).toBeLessThan(1)
    }
  })

  it.each([...WIDE, ...UPRIGHT])('covers the whole screen at %i by %i', (width, height) => {
    const { shot, left } = pictureFor({ width, height, top: 0, title: height * 0.45 })!
    expect(left).toBeLessThanOrEqual(0)
    expect(left + shot.aspect * height).toBeGreaterThanOrEqual(width)
  })

  it('leaves out what the form would cover', () => {
    const showing = (title: number) => pictureFor({ width: 390, height: 844, top: 0, title })?.shot.showing
    expect(showing(844 * ENDS.cards)).toBe('all')
    expect(showing(844 * ENDS.cards - 5)).toBe('cap')
    expect(showing(844 * ENDS.cap - 5)).toBe('none')
  })

  it('is left out where none would fit', () => {
    // The cards would have to be smaller, closer to the middle, or further down.
    expect(pictureFor({ width: 1024, height: 768, top: 0, title: 200 })).toBeNull()
    expect(pictureFor({ width: 3840, height: 2160, top: 0, title: 200 })).toBeNull()
    expect(pictureFor({ width: 390, height: 844, top: 47, title: 400 })).toBeNull()
  })
})
