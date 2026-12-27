/** Takes the pictures of the tables that the host chooses from: npm run previews */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const themes = ['classic', 'bar', 'picnic', 'dining', 'mansion']
const folder = new URL('../src/ui/previews/', import.meta.url)
mkdirSync(folder, { recursive: true })
const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false } })
await server.listen()
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
await Promise.all(themes.map(async (theme) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } })
  await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
  await page.waitForSelector('body[ready]')
  const picture = await page.evaluate((theme) => window.bench.picture(theme, 320, 200), theme)
  const bytes = Buffer.from(picture.split(',')[1], 'base64')
  writeFileSync(new URL(`${theme}.webp`, folder), bytes)
  console.log(theme, `${(bytes.length / 1024).toFixed(1)} KB`)
}))
await browser.close()
await server.close()
process.exit()
