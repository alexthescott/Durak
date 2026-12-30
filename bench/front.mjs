/** Takes the pictures of the table behind the front page: npm run front [-- name...] */
import { existsSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const only = process.argv.slice(2)
const folder = new URL('../src/ui/front/', import.meta.url)
const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const { SHOTS, ENDS } = await server.ssrLoadModule('/src/ui/front/shots.ts')
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
for (const { name, upright, side, showing, aspect, heights } of SHOTS) {
  if (only.length > 0 && !only.includes(name)) continue
  for (const height of heights) {
    // Upright screens are nearly all phones and tablets, which draw without the glow.
    const touch = upright ? { isMobile: true, hasTouch: true } : {}
    const page = await browser.newPage({ viewport: { width: Math.round((height / 2) * aspect), height: height / 2 }, deviceScaleFactor: 2, ...touch })
    page.on('pageerror', (e) => console.error(name, e.message))
    await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
    await page.waitForSelector('body[ready]')
    const { ends, picture } = await page.evaluate(async ([side, showing]) => {
      const ends = await window.bench.home(side, showing)
      return { ends, picture: document.querySelector('canvas').toDataURL('image/webp', 0.9) }
    }, [side, showing])
    const bytes = Buffer.from(picture.split(',')[1], 'base64')
    writeFileSync(new URL(`${name}-${height}.webp`, folder), bytes)
    console.log(name.padEnd(12), String(height).padStart(4), `${(bytes.length / 1024).toFixed(0)} KB`)
    if (name === 'phone') for (const what of ['cards', 'cap']) if (Math.abs(ends[what] - ENDS[what]) > 1e-4) console.log(`  ENDS.${what} in shots.ts should be ${ends[what].toFixed(4)}`)
    await page.close()
  }
}
await browser.close()
await server.close()
process.exit()
