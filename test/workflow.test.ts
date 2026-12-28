import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { THEME_IDS } from '../src/themes'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const workflow = readdirSync(new URL('../.github/workflows/', import.meta.url)).map((file) => read(`../.github/workflows/${file}`)).join('\n')

describe('the checks before publishing', () => {
  it('share out all of bench:check', () => {
    const shared = [...workflow.matchAll(/- bench:check -- (.+)/g)].flatMap(([, parts]) => parts!.trim().split(' '))
    expect(shared.sort()).toEqual([...THEME_IDS, 'phone', 'switching', 'switching-phone'].sort())
  })
  it('include every browser test there is', () => {
    const { scripts } = JSON.parse(read('../package.json')) as { scripts: Record<string, string> }
    for (const name of Object.keys(scripts).filter((s) => s.startsWith('test:'))) expect(workflow).toContain(`- ${name}\n`)
  })
})
