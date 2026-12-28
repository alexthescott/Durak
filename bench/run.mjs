/**
 * Times the renderer in Chromium: node bench/run.mjs [root] [theme,theme...]
 *
 * Without a GPU, Chromium rasterises on the CPU. Absolute times are then far slower than on real
 * hardware, but they still rank the cost of shading, so ratios between builds mean something.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const root = resolve(process.argv[2] ?? '.')
const themes = (process.argv[3] ?? 'classic,bar,picnic,dining,mansion').split(',')
const shots = process.env.SHOTS
const server = await createServer({ root, logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const url = `${server.resolvedUrls.local[0]}bench/index.html`
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
})
/** Milliseconds of a quiet table to play through. */
const IDLE = 2000
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
const results = {}
for (const theme of themes) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.error(theme, e.message))
  await page.goto(url)
  await page.waitForSelector('body[ready]')
  results[theme] = await page.evaluate(async ([theme, IDLE]) => {
    const { bench } = window
    const t = performance.now()
    await bench.start(theme)
    bench.frame(true)
    bench.finish()
    const start = performance.now() - t
    await new Promise((r) => setTimeout(r, 900))
    const still = bench.time(false, 900)
    const calls = [bench.count(false).calls, bench.count(true).calls]
    return { start, still, calls, idle: bench.play(IDLE), hover: bench.hover(), card: bench.playCard() }
  }, [theme, IDLE])
  const r = results[theme]
  r.still = median(r.still)
  const part = ({ drawn, cost }) => `${String(drawn).padStart(3)} frames ${(cost / 1000).toFixed(2).padStart(6)} s`
  console.log(
    `${theme.padEnd(8)} full frame ${r.still.toFixed(0).padStart(4)} ms, ${r.calls.join('/')} calls | ${IDLE / 1000} s idle ${part(r.idle)} | ` +
      `hover ${part(r.hover)} | play a card ${part(r.card)} | first frame ${r.start.toFixed(0)} ms`,
  )
  await page.close()
}
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results))
await browser.close()
await server.close()
process.exit()
