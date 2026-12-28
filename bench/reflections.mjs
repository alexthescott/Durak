/**
 * Has three.js make the reflections, and packs them into src/ui/room.bin: npm run reflections
 * Needed again after an update of three.js that changes how it makes them.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage()
await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
await page.waitForSelector('body[ready]')
/** For each step, the six sides one after the other, as text. */
const levels = await page.evaluate(() => window.bench.reflections())
const [low, high] = [[], []]
levels.forEach((text, level) => {
  const all = Buffer.from(text, 'base64')
  const width = 256 >> level
  const grey = new Uint16Array(all.buffer, all.byteOffset, all.length / 2)
  for (let side = 0; side < 6; side++) {
    // three.js mirrors every room that isn't still on the graphics card, so this one is mirrored to begin with.
    const from = [1, 0, 2, 3, 4, 5][side] * width * width
    const at = (x, y) => grey[from + y * width + width - 1 - x]
    for (let y = 0; y < width; y++) {
      for (let x = 0; x < width; x++) {
        const left = x > 0 ? at(x - 1, y) : y > 0 ? at(x, y - 1) : 0
        const above = y > 0 ? at(x, y - 1) : left
        const corner = x > 0 && y > 0 ? at(x - 1, y - 1) : left
        const off = ((at(x, y) - (left + above - corner)) << 16) >> 16
        const zigzag = off >= 0 ? off * 2 : -off * 2 - 1
        low.push(zigzag & 255)
        high.push(zigzag >> 8)
      }
    }
  }
})
const packed = deflateSync(Buffer.from([...low, ...high]), { level: 9 })
writeFileSync(new URL('../src/ui/room.bin', import.meta.url), packed)
console.log(`${(packed.length / 1024).toFixed(1)} KB`)
await browser.close()
await server.close()
process.exit()
