/**
 * The table behind the front page. Nothing on it moves, so for nearly every screen there is a picture of it, taken
 * beforehand by `npm run front`, and it is there as soon as that has loaded. Nobody has to wait for three.js, for the cloth
 * to be painted or for a shader to be compiled. For screens that none of them fits, table.ts draws it as it always did.
 */
import { ENDS, SHOTS, fileOf } from './front/shots'
import type { Shot } from './front/shots'

/** Width of the four cards, in table units, before scaling. */
const SPREAD = 3.7
/** The most they are enlarged. */
export const LARGEST = 1.3
/** How many heights of the picture one table unit takes up where the cards lie. It follows from where camera.ts puts the camera. */
const UNIT = 1 / (2 * Math.tan(Math.PI / 12) * (12.5 - (0.9 + 0.35) * Math.cos(0.9)))
/** Upright is anything narrower than this, as in layout.ts. */
const UPRIGHT = 0.8

/** On wide screens, how far to the right of the middle the cards lie, in table units, and how large they are. */
export function spreadBeside(width: number, height: number): { side: number; size: number } {
  // In the middle of what the form leaves free, and no wider. The form is measured in the style sheet.
  const free = Math.max(0, width - Math.min(120, Math.max(28, width * 0.07)) - 400)
  const unit = UNIT * height
  return { side: (width / 2 - free / 2) / unit, size: Math.min(LARGEST, (free - 30) / unit / SPREAD) }
}

/** What decides about the picture, in CSS pixels. `top` is what a phone keeps for its clock, and `title` where the title of the form begins. */
export interface Room { width: number; height: number; top: number; title: number }

/** A picture and where its left edge goes. It is always as high as the screen. */
export interface Placed { shot: Shot; left: number }

/** The picture that shows what would have been drawn, or null if there is none. */
export function pictureFor({ width, height, top, title }: Room, shots: readonly Shot[] = SHOTS): Placed | null {
  const upright = width / height < UPRIGHT
  let [side, showing] = [0, 'all']
  if (upright) {
    // Behind the clock of a phone, everything moves down.
    if (top > 0) return null
    const reach = (title + 4) / height
    showing = ENDS.cards <= reach ? 'all' : ENDS.cap <= reach ? 'cap' : 'none'
  } else {
    const spread = spreadBeside(width, height)
    if (spread.size < LARGEST) return null
    side = spread.side
  }
  const fitting = shots.filter((s) => s.upright === upright && s.showing === showing).map((shot) => {
    const across = shot.aspect * height
    return { shot, off: Math.abs(side - shot.side), left: width / 2 - across / 2 + (side - shot.side) * UNIT * height, across }
  }).filter(({ shot, off, left, across }) => off <= shot.within && left <= 0 && left + across >= width)
  // The one that has to move the least, and of those the one that leaves the least out of sight.
  const [best] = fitting.sort((a, b) => a.off - b.off || a.across - b.across)
  return best ? { shot: best.shot, left: best.left } : null
}

const stage = typeof document === 'undefined' ? null : document.getElementById('stage')
const picture = typeof document === 'undefined' ? null : document.getElementById('front') as HTMLImageElement | null

/**
 * Puts the right picture behind the form, if there is one, and returns whether there is. With `?live` in the address the
 * table is drawn anyway, for comparing the two.
 */
export function layBackdrop(): boolean {
  if (!stage || !picture || new URLSearchParams(location.search).has('live')) return false
  const title = document.querySelector('.home h1')?.getBoundingClientRect().top
  // Without the form it stays as it is, for as long as the next table takes.
  if (title === undefined) return false
  const { width, height } = stage.getBoundingClientRect()
  const placed = pictureFor({ width, height, top: parseFloat(getComputedStyle(stage).paddingTop), title })
  // The table was never drawn any sharper than two pixels to a point either.
  const needed = height * Math.min(devicePixelRatio, 2)
  const url = placed && fileOf(placed.shot, placed.shot.heights.find((h) => h >= needed * 0.9) ?? placed.shot.heights.at(-1)!)
  picture.hidden = !url
  if (!url) return false
  if (picture.getAttribute('src') !== url) picture.src = url
  Object.assign(picture.style, { left: `${placed.left}px`, width: `${placed.shot.aspect * height}px` })
  return true
}

if (stage && picture) {
  // For as long as the rest of the game isn't there. After that, table.ts asks whenever it matters.
  new ResizeObserver(() => void layBackdrop()).observe(stage)
  void document.fonts.ready.then(() => layBackdrop())
}
