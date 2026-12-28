import { expect, test } from 'vitest'
import { inSpareTime, once } from '../src/ui/work'

/** Something made in three steps, which writes down each one. */
const counted = () => {
  const steps: number[] = []
  const lazy = once(function* () {
    for (let i = 0; i < 3; i++) {
      steps.push(i)
      yield
    }
    return steps
  })
  return { steps, lazy }
}

test('something made ahead is not made again', () => {
  const { steps, lazy } = counted()
  for (const _ of lazy.ahead());
  expect(steps).toEqual([0, 1, 2])
  expect(lazy()).toBe(steps)
  expect(lazy()).toEqual([0, 1, 2])
})

test('asking for it early makes only what is missing', () => {
  const { steps, lazy } = counted()
  const work = lazy.ahead()
  work.next()
  expect(steps).toEqual([0])
  expect(lazy()).toEqual([0, 1, 2])
  expect(work.next().done).toBe(true)
})

test('work in spare time stops once nobody wants it, and carries on from there later', async () => {
  const { steps, lazy } = counted()
  expect(await inSpareTime(lazy.ahead(), () => false)).toBe(false)
  expect(steps).toEqual([])
  expect(await inSpareTime(lazy.ahead(), () => true)).toBe(true)
  expect(steps).toEqual([0, 1, 2])
})

test('something that failed can be tried again', () => {
  let attempts = 0
  const lazy = once(function* () {
    yield
    if (++attempts === 1) throw new Error('no memory')
    return 'made'
  })
  expect(lazy).toThrow('no memory')
  expect(lazy()).toBe('made')
})

test('what waits for something else goes on once that is there, for everyone who wants it', async () => {
  let arrive = () => {}
  let made = 0
  const lazy = once<number>(function* () {
    yield new Promise<void>((resolve) => (arrive = resolve))
    yield
    return ++made
  })
  lazy.begin()
  const all = [inSpareTime(lazy.ahead(), () => true), inSpareTime(lazy.ahead(), () => true)]
  arrive()
  expect(await Promise.all(all)).toEqual([true, true])
  expect(lazy()).toBe(1)
  expect(made).toBe(1)
})

test('whoever cannot wait gets it right away', () => {
  const lazy = once<string>(function* () {
    yield new Promise<void>(() => {})
    return 'made here'
  })
  lazy.begin()
  expect(lazy()).toBe('made here')
})
