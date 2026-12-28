/**
 * Takes the pictures that chat apps show with a link: npm run invites
 * Each is of the same game at another table. The room code is left out, because it would be the wrong one for everybody.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from '../e2e/broker.mjs'

const PORT = 9950
const themes = ['classic', 'bar', 'picnic', 'dining', 'mansion']
const folder = new URL('../public/', import.meta.url)
process.env.VITE_BROKERS = `ws://127.0.0.1:${PORT + 1}`
const outDir = `node_modules/.e2e/${PORT}`
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const site = await preview({ logLevel: 'error', build: { outDir }, preview: { port: PORT, strictPort: true } })
const broker = await startBroker(PORT + 1)
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = `http://localhost:${PORT}/`
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(60_000)
await page.goto(url)
await page.fill('#name', 'You')
await page.click('text=Host a game')
const code = await page.textContent('.roomcode')
for (let i = 0; i < 3; i++) await page.click('#bot')
await page.click('#start')
await page.waitForSelector('.controls')

const key = `durak:host:${code}`
const mine = ['Spades2', 'Diamonds4', 'Spades7', 'Clubs9', 'Clubs11', 'Diamonds13']
const all = ['Spades', 'Hearts', 'Diamonds', 'Clubs'].flatMap((s) => Array.from({ length: 13 }, (_, i) => `${s}${i + 2}`))
for (const theme of themes) {
  const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), key))
  const { members, game } = saved.value
  const rest = all.filter((c) => !mine.includes(c) && c !== 'Hearts8')
  ;['Boris', 'Galina', 'Misha'].forEach((name, i) => { members[i + 1].name = name })
  Object.assign(saved.value, { theme, deck: 'match' })
  for (const k of ['taking', 'over', 'last', 'swap', 'tally', 'known']) delete game[k]
  game.players.forEach((p, i) => Object.assign(p, { done: false, hand: i === 0 ? mine : rest.splice(0, 6) }))
  Object.assign(game, { trumpCard: 'Hearts8', deck: ['Hearts8', ...rest], discard: [], finished: [], table: [], bout: 2, attacker: members[0].id, defender: members[1].id })
  // A page of the same site that isn't the game, so nothing saves over this.
  await page.goto(`${url}sound-credits.txt`)
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(saved)])
  await page.goto(`${url}#${code}`)
  await page.waitForSelector('text=Attack Boris with any card')
  await page.addStyleTag({ content: '#invite, #toast { visibility: hidden !important }' })
  // The pictures and the glow come in after the first frame.
  await page.waitForTimeout(4000)
  const bytes = await page.screenshot({ type: 'jpeg', quality: 86 })
  mkdirSync(new URL(`invite/${theme}/`, folder), { recursive: true })
  writeFileSync(new URL(`invite/${theme}/picture.jpg`, folder), bytes)
  // Links to the game itself show the mansion.
  if (theme === 'mansion') writeFileSync(new URL('preview.jpg', folder), bytes)
  console.log(theme, `${(bytes.length / 1024).toFixed(0)} KB`)
}
await browser.close()
await broker.stop()
await site.close()
process.exit()
