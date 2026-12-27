/**
 * Plays from the home screen of a phone: checks that the site can be put there, and that people are
 * back in their room after the phone has closed the app. Run with `npm run test:app`.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from './broker.mjs'

const PORT = 9700 + Math.floor(Math.random() * 200)
const started = Date.now()
const log = (message) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${message}`)

process.env.VITE_BROKERS = `ws://127.0.0.1:${PORT + 2000}`
const outDir = `node_modules/.e2e/${PORT}`
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const site = await preview({ logLevel: 'error', build: { outDir }, preview: { port: PORT, strictPort: true } })
const broker = await startBroker(PORT + 2000)
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = `http://localhost:${PORT}/`
const errors = []

async function phone({ app }) {
  const context = await browser.newContext({ viewport: { width: 393, height: 700 }, reducedMotion: 'reduce', deviceScaleFactor: 0.5 })
  // How Safari tells a page that it was opened from the home screen.
  if (app) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  return context
}
/** Opens the game the way its icon does: always at the same address, and with no memory of a tab. */
async function launch(context) {
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  return page
}
const inGame = (page) => page.waitForSelector('.keys button[id^=card]', { state: 'attached' })
const cardsOf = (page) => page.locator('.keys button[id^=card]').evaluateAll((els) => els.map((e) => e.id).sort())

try {
  const [alexPhone, samPhone, tab] = await Promise.all([phone({ app: true }), phone({ app: true }), phone({ app: false })])

  let alex = await launch(alexPhone)
  const devtools = await alexPhone.newCDPSession(alex)
  const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors')
  // Chromium won't install anything in a private window, which is what tests run in.
  assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito'), [])
  const { data } = await devtools.send('Page.getAppManifest')
  const files = [...JSON.parse(data).icons.map((i) => i.src), await alex.getAttribute('link[rel=apple-touch-icon]', 'href')]
  for (const file of files) {
    const answer = await alex.request.get(new URL(file, url).href)
    assert.equal(answer.headers()['content-type'], 'image/png', file)
  }
  log('the site can be installed, and has all of its icons')

  await alex.fill('#name', 'Alex')
  await alex.click('text=Host a game')
  const code = await alex.textContent('.roomcode')
  let sam = await launch(samPhone)
  await sam.fill('#name', 'Sam')
  // Links open in the browser, not in the app, so this is how an invite gets there.
  await sam.fill('#code', `${url}#${code}`)
  await sam.click('.join button')
  await alex.waitForSelector('.people li:nth-child(2)')
  await alex.click('#start')
  await Promise.all([alex, sam].map(inGame))
  const [alexHad, samHad] = await Promise.all([alex, sam].map(cardsOf))
  log('joined by pasting the invite link')

  const second = await launch(alexPhone)
  await second.waitForSelector('text=Host a game')
  await second.close()
  log('a second window starts on the front page')

  await sam.close()
  sam = await launch(samPhone)
  await inGame(sam)
  assert.deepEqual(await cardsOf(sam), samHad)
  await alex.close()
  alex = await launch(alexPhone)
  await inGame(alex)
  assert.deepEqual(await cardsOf(alex), alexHad)
  await sam.waitForFunction(() => !document.querySelector('.banner, .seat.offline'))
  log('guest and host are back in their seats after the phone closed the app')

  await sam.click('#menu')
  await sam.click('#leave')
  await sam.waitForSelector('text=Host a game')
  await sam.close()
  sam = await launch(samPhone)
  await sam.waitForSelector('text=Host a game')
  await alex.close()
  alex = await alexPhone.newPage()
  await alex.goto(`${url}preview.jpg`)
  await alex.evaluate(() => {
    const last = JSON.parse(localStorage.getItem('durak:last'))
    localStorage.setItem('durak:last', JSON.stringify({ ...last, at: last.at - 13 * 60 * 60 * 1000 }))
  })
  await alex.goto(url)
  await alex.waitForSelector('text=Host a game')
  log('the app starts on the front page after leaving, and on the next day')

  let kim = await launch(tab)
  await kim.fill('#name', 'Kim')
  await kim.click('text=Host a game')
  await kim.waitForSelector('.roomcode')
  await kim.close()
  kim = await launch(tab)
  await kim.waitForSelector('text=Host a game')
  log('a new tab in a browser still starts on the front page')

  assert.deepEqual(errors, [])
  log('passed')
} catch (err) {
  console.error(err, errors)
  process.exitCode = 1
} finally {
  await browser.close()
  await broker.stop()
  await site.close()
  process.exit()
}
