/**
 * Does what people do rather than what they should: pastes the wrong thing, clicks the wrong button,
 * holds on while the screen changes, and turns the phone. Run with `npm run test:messy`.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from './broker.mjs'

const PORT = 9700 + Math.floor(Math.random() * 200)
const started = Date.now()
const log = (message) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${message}`)

process.env.VITE_BROKERS = `ws://127.0.0.1:${PORT + 1000}`
const outDir = `node_modules/.e2e/${PORT}`
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const site = await preview({ logLevel: 'error', build: { outDir }, preview: { port: PORT, strictPort: true } })
const broker = await startBroker(PORT + 1000)
const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = `http://localhost:${PORT}/`
const errors = []

async function person(name) {
  // Fewer pixels are quicker to draw, and nothing here depends on how sharp it is.
  const context = await browser.newContext({ viewport: { width: 560, height: 400 }, reducedMotion: 'reduce', deviceScaleFactor: 0.5 })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  return page
}
async function join(page, code, name) {
  await page.goto('about:blank')
  await page.goto(`${url}#${code}`)
  await page.fill('#name', name)
  await page.click('text=Join the game')
}
const middle = async (locator) => {
  // Every update of the lobby replaces its buttons, and one that was replaced between finding and measuring it is nowhere.
  for (let i = 0; i < 20; i++) {
    const box = await locator.boundingBox()
    if (box) return [box.x + box.width / 2, box.y + box.height / 2]
  }
  throw new Error(`${locator} is not on the screen`)
}
/** The page works before the table is there, but nobody can press a card they can't see. */
const drawn = (page) => page.waitForFunction(() => document.querySelector('#table').style.visibility === '')
const people = (page) => page.locator('.lobby .people li').count()
const seated = (page, n) => page.waitForFunction((want) => document.querySelectorAll('.lobby .people li').length === want, n)

try {
  const [alex, sam, kim] = await Promise.all(['Alex', 'Sam', 'Kim'].map(person))

  await alex.goto(`${url}#%E0%A4%A`)
  await alex.fill('#name', '   ')
  await alex.click('text=Host a game')
  assert.equal(await alex.evaluate(() => document.querySelector('#name').validity.valueMissing), true, 'spaces pass for a name')
  await alex.fill('#name', 'Alex')
  await alex.click('text=Host a game')
  const code = await alex.textContent('.roomcode')
  log('a broken link still opens the front page, and a name needs letters')

  await sam.goto(url)
  await sam.fill('#name', 'Sam')
  await sam.fill('#code', `${url}invite/classic/#${code}`)
  await sam.click('.join button')
  await seated(alex, 2)
  log('the whole invite link works as a room code')

  await alex.click('#menu')
  // An iPad opens a list as soon as it gets focus.
  assert.equal(await alex.evaluate(() => document.activeElement.tagName), 'H2', 'opening the menu goes straight to one of its controls')
  const { x, y } = await alex.locator('#dialog').boundingBox()
  await alex.mouse.click(x + 8, y + 60)
  assert.ok(await alex.locator('#dialog').isVisible(), 'the edge of the menu closes it')
  await alex.mouse.click(3, 200)
  await alex.waitForSelector('#dialog', { state: 'hidden' })
  log('the menu closes from outside, not from its own edge')

  // Someone leaves, which redraws the lobby, while the host holds a button down.
  for (const how of ['mouse', 'keyboard']) {
    const before = await people(alex)
    if (how === 'mouse') {
      await alex.mouse.move(...(await middle(alex.locator('#bot'))))
      await alex.mouse.down()
    } else {
      await alex.focus('#bot')
      await alex.keyboard.down('Space')
    }
    await sam.click('#menu')
    await sam.click('#leave')
    await alex.waitForTimeout(500)
    if (how === 'mouse') await alex.mouse.up()
    else await alex.keyboard.up('Space')
    // One left and one computer came.
    await alex.waitForSelector(`.lobby .people li:nth-child(${before}) .hint:text("computer")`)
    assert.equal(await people(alex), before, `a press with the ${how} was lost`)
    await join(sam, code, 'Sam')
    await seated(alex, before + 1)
  }
  log('a press survives the screen changing under it')

  await alex.click('.lobby .people li:has(.hint:text("computer")) button')
  await alex.click('.lobby .people li:has(.hint:text("computer")) button')
  await seated(alex, 2)
  await alex.click('#start')
  for (const p of [alex, sam]) await p.waitForSelector('.keys button:nth-of-type(6)', { state: 'attached' })
  const opener = (await alex.locator('.keys button', { hasText: 'playable' }).count()) === 6 ? alex : sam
  const cards = () => opener.locator('.keys button[id^=card]').count()
  await drawn(opener)
  await opener.mouse.click(280, 350, { button: 'right' })
  await opener.waitForTimeout(500)
  assert.equal(await cards(), 6, 'a right click played a card')

  // Turned while a card is on its way, there and back, and the cards are still where they look to be.
  for (const [width, height] of [[390, 844], [844, 390], [320, 568], [844, 390]]) await opener.setViewportSize({ width, height })
  // The one opponent sits in the middle, so their name says when the table has caught up. That can take a while.
  await opener.waitForFunction(() => document.querySelector('.seat').style.transform.startsWith('translate(422px'))
  await drawn(opener)
  await opener.mouse.click(422, 350)
  await opener.waitForFunction(() => document.querySelectorAll('.keys button[id^=card]').length === 5)
  const tag = () => opener.locator('.seat').first().evaluate((el) => el.style.transform)
  const near = await tag()
  await opener.mouse.move(422, 150)
  await opener.mouse.wheel(0, -400)
  await opener.waitForFunction((was) => document.querySelector('.seat').style.transform !== was, near)
  log('only the main button plays a card, also after turning the phone, and the wheel still zooms after that')

  await join(kim, code, 'Kim')
  await kim.waitForSelector('text=You will be dealt in next game')
  // The menu of a guest is open at the moment they become the host.
  await sam.click('#menu')
  await alex.click('#menu')
  await alex.click('#handover')
  await alex.click('[id^=heir]:text("Sam")')
  await alex.waitForSelector('text=Sam hosts room')
  await sam.waitForSelector('#dialog', { state: 'hidden' })
  await sam.click('#menu')
  // Kim could take over, so leaving asks who should host instead of just going.
  await sam.waitForSelector('dialog #handover')
  assert.doesNotMatch(await sam.innerText('dialog .people'), /Alex/, 'the menu lists someone who left')
  await sam.keyboard.press('Escape')
  log('a guest who becomes the host is not left with the menu of a guest')

  // The front page has the most to fit, and an invitation has the most on it.
  // Drawing it takes a slow computer seconds, so the other two stop drawing theirs.
  await Promise.all([sam.close(), kim.close()])
  await alex.goto('about:blank')
  await alex.goto(`${url}#ABC234`)
  for (const [width, height] of [[844, 390], [390, 844], [667, 375], [375, 667], [450, 500], [653, 280]]) {
    await alex.setViewportSize({ width, height })
    await alex.waitForFunction(() => {
      const home = document.querySelector('.home')
      home.scrollTop = 0
      const first = home.querySelector('h1').getBoundingClientRect()
      home.scrollTop = 9999
      const last = [...home.querySelectorAll('button')].at(-1).getBoundingClientRect()
      window.measured = { top: first.top, bottom: last.bottom, width: innerWidth, height: innerHeight }
      return first.top >= 0 && last.bottom <= innerHeight
    }).catch(async (err) => {
      throw new Error(`the front page does not fit ${width} by ${height}: ${JSON.stringify(await alex.evaluate(() => window.measured))}`, { cause: err })
    })
  }
  log('all of the front page can be reached, whichever way the phone is held')

  const gestures = () => alex.evaluate(() => ['#table', '.home button'].map((el) => getComputedStyle(document.querySelector(el)).touchAction))
  assert.deepEqual(await gestures(), ['none', 'manipulation'], 'tapping twice zooms in')
  const devtools = await alex.context().newCDPSession(alex)
  await devtools.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
  await alex.waitForSelector('.zoomed')
  assert.deepEqual(await gestures(), ['manipulation', 'manipulation'], 'a page that is zoomed in is stuck like that')
  await devtools.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await alex.waitForSelector('html:not(.zoomed)')
  log('tapping twice does not zoom in, and pinching can always zoom out')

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
