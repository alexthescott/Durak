import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { Box2, Vector2 } from 'three'
import { expect, test } from 'vitest'
import { grouped, patchAround, piecesOf, sharedBy } from '../src/ui/patches'
import type { Outline, Patch } from '../src/ui/patches'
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

/** Twice the area of a convex outline, which is positive if it goes around the way it should. */
const area = (outline: Outline) => outline.reduce((sum, a, i) => {
  const b = outline[(i + 1) % outline.length]!
  return sum + a.x * b.y - a.y * b.x
}, 0)
const square = (x: number, y: number, side: number) => [[0, 0], [side, 0], [side, side], [0, side]].map(([dx, dy]) => new Vector2(x + dx!, y + dy!))

test('what two shapes share keeps its distance from the edges of both', () => {
  const shared = sharedBy([square(0, 0, 10), square(4, 0, 10)], 1)!
  const { min, max } = new Box2().setFromPoints(shared)
  expect([min.x, min.y, max.x, max.y].map((n) => +n.toFixed(6))).toEqual([5, 1, 9, 9])
  expect(sharedBy([square(0, 0, 10), square(9, 0, 10)], 1)).toBe(null)
  expect(sharedBy([square(0, 0, 10), [new Vector2(0, 0), new Vector2(5, 5)]], 1)).toBe(null)
})

test('a patch leaves out what is the same in it, and nothing else', () => {
  const patch: Patch = patchAround(square(0, 0, 10), 2)
  expect(piecesOf(patch)).toEqual([patch])
  patch.same = square(3, 4, 5)
  const pieces = piecesOf(patch)
  expect(pieces.every((piece) => area(piece) > 0)).toBe(true)
  // They reach into each other by up to half a pixel along the four cuts, but what is the same is still left out.
  const drawn = pieces.reduce((sum, piece) => sum + area(piece), 0)
  expect(drawn).toBeGreaterThan(area(patch) - 50)
  expect(drawn).toBeLessThan(area(patch) - 50 + 4 * 2 * 0.5 * 15)
  expect(pieces.some((piece) => new Box2().setFromPoints(piece).containsPoint(new Vector2(5.5, 6.5)))).toBe(false)
  // Even if part of it is outside.
  patch.same = square(5, 5, 100)
  expect(piecesOf(patch).some((piece) => new Box2().setFromPoints(piece).containsPoint(new Vector2(8, 8)))).toBe(false)
})

test('things are drawn together if that costs less than drawing them apart', () => {
  const parts = (...boxes: Box2[]) => grouped(boxes, (b) => b, 50).map(({ things }) => things.length)
  expect(parts(box(0, 0), box(12, 0))).toEqual([2])
  expect(parts(box(0, 0), box(200, 0))).toEqual([1, 1])
  // The one in the middle brings the outer two together.
  expect(parts(box(0, 0), box(24, 0), box(12, 0))).toEqual([3])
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
