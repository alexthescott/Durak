/**
 * Times switching between tables while people gather: node bench/switch.mjs [root]
 *
 * As in run.mjs, times without a GPU only mean something next to those of another build.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const themes = ['bar', 'picnic', 'dining', 'mansion', 'classic']
const server = await createServer({ root: resolve(process.argv[2] ?? '.'), logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
})
const ms = (x) => `${x.toFixed(0).padStart(5)} ms`
/** Goes around all the tables twice. */
async function run(name, wait) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
  await page.waitForSelector('body[ready]')
  const { ready, longest, rounds } = await page.evaluate(async ([themes, wait]) => {
    const { bench } = window
    await bench.gather('classic')
    const t = performance.now()
    const longest = wait ? await bench.prepared() : 0
    const ready = performance.now() - t
    const rounds = [[], []]
    for (const round of rounds) for (const theme of themes) round.push(await bench.switchTo(theme))
    return { ready, longest, rounds }
  }, [themes, wait])
  console.log(name + (wait ? `, ready after ${ms(ready).trim()}, never held up for more than ${ms(longest).trim()}` : ''))
  themes.forEach((theme, i) => {
    const [first, again] = rounds.map((r) => `page held up${ms(r[i].held)}, shown after${ms(r[i].shown)}`)
    console.log(`  ${theme.padEnd(8)} first time: ${first} | again: ${again}`)
  })
  await page.close()
}
await run('Picked right away', false)
await run('Picked once the tables are ready', true)
await browser.close()
await server.close()
process.exit()
