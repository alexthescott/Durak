/** The worker that paints for easel.ts. */
import { paint } from './paint'
import type { Recipe } from './paint'
import { complete } from './work'

self.onmessage = ({ data: { id, recipe } }: MessageEvent<{ id: number; recipe: Recipe }>) => {
  let picture: ImageBitmap | undefined
  try {
    const canvas = complete(paint(recipe))
    const { width, height } = canvas
    const flipped = new OffscreenCanvas(width, height)
    const ctx = flipped.getContext('2d')!
    ctx.scale(1, -1)
    ctx.drawImage(canvas, 0, -height)
    picture = flipped.transferToImageBitmap()
  } catch (err) {
    // The page paints it by itself then.
    console.warn(err)
  }
  postMessage({ id, picture }, { transfer: picture ? [picture] : [] })
}
