/** Draws the icons for home screens from bench/icon.svg: npm run icons */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const svg = readFileSync(new URL('./icon.svg', import.meta.url), 'utf8')
const folder = new URL('../public/', import.meta.url)
// Android cuts "maskable" icons to a shape of its own, so everything has to fit in a circle in the middle.
const ICONS = [['apple-touch-icon', 180, 1], ['icon-192', 192, 1], ['icon-512', 512, 1], ['icon-maskable-512', 512, 0.82]]

const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({ ...(existsSync(system) && { executablePath: system }) })
for (const [name, size, scale] of ICONS) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>body { margin: 0 } svg { display: block; width: 100vw; height: 100vh }
    #art { transform-origin: 256px 256px; transform: scale(${scale}) }</style>${svg}`)
  const bytes = await page.screenshot({ type: 'png' })
  writeFileSync(new URL(`${name}.png`, folder), bytes)
  console.log(name, `${(bytes.length / 1024).toFixed(1)} KB`)
}
await browser.close()
