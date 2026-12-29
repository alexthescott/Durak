import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { Box2, Vector2 } from 'three'
import { expect, test } from 'vitest'
import { grouped, patchAround } from '../src/ui/patches'
import { LEVELS, SIZE, unpack } from '../src/ui/reflections'

const box = (x: number, y: number, side = 10) => new Box2(new Vector2(x, y), new Vector2(x + side, y + side))

test('a patch goes around its points and keeps its distance', () => {
  const patch = patchAround([new Vector2(0, 0), new Vector2(10, 0), new Vector2(5, 2), new Vector2(0, 10)], 2)
  const around = new Box2().setFromPoints(patch)
  expect(around.min.x).toBeCloseTo(-2.165)
  expect(around.max.y).toBeCloseTo(12.165)
  // Corners inside the outline don't count.
  expect(patch.some(({ x, y }) => x > 2 && x < 8 && y > 0 && y < 8)).toBe(false)
})

test('things are drawn together if that costs less than drawing them apart', () => {
  const parts = (...boxes: Box2[]) => grouped(boxes, (b) => b, 50).map(({ things }) => things.length)
  expect(parts(box(0, 0), box(12, 0))).toEqual([2])
  expect(parts(box(0, 0), box(200, 0))).toEqual([1, 1])
  // The one in the middle brings the outer two together.
  expect(parts(box(0, 0), box(30, 0), box(12, 0, 16))).toEqual([3])
})

test('the reflections unpack into six sides, each half as wide with every step', () => {
  const bytes = inflateSync(readFileSync(new URL('../src/ui/room.bin', import.meta.url)))
  const sides = unpack(new Uint8Array(bytes)).image as unknown as { mipmaps: { width: number; data: Uint16Array }[] }[]
  expect(sides).toHaveLength(6)
  for (const { mipmaps } of sides) {
    expect(mipmaps.map(({ width }) => width)).toEqual(Array.from({ length: LEVELS }, (_, i) => SIZE >> i))
    // Infinity and anything that isn't a number start at 0x7c00. Reading one byte too few would soon lead there.
    for (const { data } of mipmaps) expect(Math.max(...data.subarray(0, 4096))).toBeLessThan(0x7c00)
  }
})
