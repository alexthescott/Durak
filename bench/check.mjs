/**
 * Checks that redrawing only the changed part of the picture gives the same picture as redrawing
 * all of it, and that the picture survives losing the graphics card and switching between tables:
 * node bench/check.mjs [part...], where a part is a theme, `phone`, `switching` or `switching-phone`. All of
 * them if none is named.
 */
import { existsSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const themes = ['classic', 'bar', 'picnic', 'dining', 'mansion']
const parts = [...themes, 'phone', 'switching', 'switching-phone']
const chosen = process.argv.length > 2 ? process.argv.slice(2) : parts
const unknown = chosen.filter((part) => !parts.includes(part))
if (unknown.length > 0) throw new Error(`There is no ${unknown.join(' or ')}, only ${parts.join(', ')}`)
const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
let failed = false
// Phones take a different path: no bloom, drawn straight to the canvas.
const runs = [...themes.map((theme) => [theme, theme, false]), ['phone', themes[0], true]].filter(([part]) => chosen.includes(part))
await Promise.all(runs.map(async ([, theme, phone]) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, isMobile: phone, hasTouch: phone })
  page.on('pageerror', (e) => console.error(theme, e.message))
  await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
  await page.waitForSelector('body[ready]')
  const worst = await page.evaluate((theme) => window.bench.compareParts(theme), theme)
  const ok = worst.every((w) => w.visible === 0)
  failed ||= !ok
  const largest = Math.max(...worst.map((w) => w.max))
  console.log(`${theme}${phone ? ' on a phone' : ''}`.padEnd(20), ok ? 'same picture' : 'DIFFERENT', `(largest difference ${largest}/255)`)
  for (const w of worst) if (w.visible) console.log(`  ${w.at}: ${w.visible} pixels, within ${w.box}`)
  await page.reload()
  await page.waitForSelector('body[ready]')
  const lost = await page.evaluate((theme) => window.bench.compareRestored(theme), theme)
  failed ||= lost > 0
  console.log(''.padEnd(20), lost ? `DIFFERENT after losing the graphics card: ${lost} pixels` : 'same after losing the graphics card')
  await page.close()
}))
await Promise.all([false, true].filter((phone) => chosen.includes(phone ? 'switching-phone' : 'switching')).map(async (phone) => {
  // As on many laptops, a pixel of the page isn't a whole number of pixels on the screen.
  const page = await browser.newPage({ viewport: { width: 640, height: 375 }, deviceScaleFactor: 1.25, isMobile: phone, hasTouch: phone })
  page.on('pageerror', (e) => (console.error(e.message), (failed = true)))
  await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
  await page.waitForSelector('body[ready]')
  const switched = await page.evaluate((themes) => window.bench.compareSwitched(themes), themes)
  const wrong = switched.filter((s) => s.different)
  failed ||= wrong.length > 0
  console.log(`switching${phone ? ' on a phone' : ''}`.padEnd(20), wrong.length ? 'DIFFERENT' : 'same picture')
  for (const { theme, different } of wrong) console.log(`  ${theme}: ${different} pixels`)
  await page.close()
}))
await browser.close()
process.exit(failed ? 1 : 0)
