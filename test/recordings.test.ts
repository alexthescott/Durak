import { describe, expect, it } from 'vitest'
import { FILES, KINDS, onset, vary } from '../src/ui/recordings'

describe('recordings', () => {
  it('exist for every kind of sound, and for nothing else', () => {
    const kinds = Object.keys(FILES).map((path) => path.match(/\/([a-z]+)-\d+\.mp3$/)?.[1])
    expect(new Set(kinds)).toEqual(new Set(KINDS))
  })
  it('never play the same take twice in a row', () => {
    let last: number | undefined
    const heard = new Set<number>()
    for (let i = 0; i < 300; i++) {
      const { take } = vary(4, last)
      expect(take).not.toBe(last)
      heard.add((last = take))
    }
    expect([...heard].sort()).toEqual([0, 1, 2, 3])
  })
  it('make do with a single take', () => {
    expect(vary(1, 0).take).toBe(0)
  })
  it('vary only slightly', () => {
    for (const random of [() => 0, () => 0.999999]) {
      const { rate, loud, bright } = vary(4, undefined, random)
      expect(Math.abs(rate - 1)).toBeLessThan(0.0701)
      expect(Math.abs(loud - 1)).toBeLessThan(0.1801)
      expect(Math.abs(bright)).toBeLessThanOrEqual(3.5)
    }
  })
  it('start where the sound does', () => {
    const samples = new Float32Array(1000)
    samples.fill(0.5, 500)
    expect(onset(samples, 1000)).toBeCloseTo(0.497)
    expect(onset(new Float32Array(10), 1000)).toBe(0)
  })
})
