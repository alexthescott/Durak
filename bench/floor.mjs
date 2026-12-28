/**
 * Works out how much faster drawing could possibly get with the same picture and the same motion:
 * node bench/floor.mjs [theme,theme...]
 *
 * A whole frame can't be cheaper than the same shapes in plain colours. Moving a card can't be
 * cheaper than shading each pixel that ends up different once, at the lowest price per pixel there
 * is: that of a whole frame, where the fixed costs are spread the thinnest.
 */
import { existsSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const themes = (process.argv[2] ?? 'classic,bar,picnic,dining,mansion').split(',')
const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
})
const SIZE = { width: 1280, height: 720 }
for (const theme of themes) {
  const page = await browser.newPage({ viewport: SIZE })
  page.on('pageerror', (e) => console.error(theme, e.message))
  await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
  await page.waitForSelector('body[ready]')
  const r = await page.evaluate(async (theme) => {
    const { bench } = window
    await bench.start(theme)
    bench.frame(true)
    const full = Math.min(...bench.time(false, 500))
    const flat = Math.min(...bench.timeFlat(500))
    let [hover, card] = [0, 0]
    const hoverChanged = bench.countChanged(() => (hover = bench.hover().drawn))
    bench.play(300)
    const cardChanged = bench.countChanged(() => (card = bench.playCard().drawn))
    return { full, flat, hover, hoverChanged, card, cardChanged }
  }, theme)
  const least = (pixels) => `${((pixels * r.full) / (SIZE.width * SIZE.height) / 1000).toFixed(2)} s`
  console.log(
    `${theme.padEnd(8)} full frame ${r.full.toFixed(0)} ms, at least ${r.flat.toFixed(0)} | ` +
      `hover at least ${least(r.hoverChanged)} (${r.hoverChanged} pixels in ${r.hover} frames) | ` +
      `play a card at least ${least(r.cardChanged)} (${r.cardChanged} pixels in ${r.card} frames)`,
  )
  await page.close()
}
await browser.close()
process.exit()
