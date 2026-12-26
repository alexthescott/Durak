/**
 * Plays a whole game between three real browsers: hosting, joining by link and by code, losing a
 * relay, and reloading both a guest and the host halfway through. Run with `npm run test:e2e`.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from './broker.mjs'

const PORT = 9300 + Math.floor(Math.random() * 300)
const [PORT_A, PORT_B] = [PORT + 1000, PORT + 1001]
const started = Date.now()
const log = (message) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${message}`)

process.env.VITE_BROKERS = `ws://127.0.0.1:${PORT_A},ws://127.0.0.1:${PORT_B}`
const outDir = `node_modules/.e2e/${PORT}`
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const site = await preview({ logLevel: 'error', build: { outDir }, preview: { port: PORT, strictPort: true } })
const brokerA = await startBroker(PORT_A)
const brokerB = await startBroker(PORT_B)
const wire = []
for (const b of [brokerA, brokerB]) b.onMessage((topic, payload) => wire.push({ topic, payload }))

const system = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({
  ...(existsSync(system) && { executablePath: system }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = `http://localhost:${PORT}/`
const errors = []
const pages = {}

async function person(name) {
  const context = await browser.newContext({ viewport: { width: 560, height: 400 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  pages[name] = page
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  return page
}
const press = (locator) => locator.evaluate((el) => el.click())

/** Makes one move if there is one, using the same buttons a keyboard player would. */
async function move(page) {
  return page.evaluate(() => {
    const find = (sel, test = () => true) => [...document.querySelectorAll(sel)].find(test)
    const card = find('.keys button[id^=target]') ?? find('[id^=bounce]') ?? find('.keys button', (b) => b.textContent.endsWith('playable'))
    const done = find('#done')
    // Pile on only now and then, or the defender keeps picking up and the game drags on.
    const el = done && Math.random() < 0.8 ? done : (card ?? find('#take') ?? done)
    el?.click()
  })
}
const isOver = (page) => page.locator('.result').isVisible()

async function playUntil(pages, stop) {
  for (let i = 0; i < 900; i++) {
    if (await stop(i)) return
    for (const page of pages) await move(page)
    await pages[0].waitForTimeout(40)
  }
  throw new Error('The game did not get there')
}
const cardsOf = (page) => page.locator('.keys button[id^=card]').evaluateAll((els) => els.map((e) => e.id).sort())

try {
  const [alex, sam, kim] = await Promise.all(['Alex', 'Sam', 'Kim'].map(person))

  await alex.goto(url)
  await alex.fill('#name', 'Alex')
  await alex.click('text=Host a game')
  const code = await alex.textContent('.roomcode')
  assert.match(code, /^[2-9A-Z]{6}$/)
  assert.equal(await alex.locator('#start').isDisabled(), true)

  await sam.goto(`${url}#${code}`)
  await sam.fill('#name', 'Sam')
  await sam.click('text=Join the game')
  await kim.goto(url)
  await kim.fill('#name', 'Kim')
  await kim.fill('#code', code.toLowerCase())
  await kim.click('.join button')
  await alex.waitForSelector('.people li:nth-child(3)')
  log(`room ${code}: joined by link and by typed code`)

  await alex.click('#theme-picnic')
  for (const p of [sam, kim]) {
    await p.waitForFunction(() => document.documentElement.style.getPropertyValue('--accent') === '#ffe07a')
  }
  log('the host set the table and the guests see it')

  await alex.click('#start')
  const everyone = [alex, sam, kim]
  for (const p of everyone) await p.waitForSelector('.keys button:nth-of-type(6)', { state: 'attached' })
  const hands = await Promise.all(everyone.map(cardsOf))
  assert.equal(new Set(hands.flat()).size, 18, 'hands overlap')
  log('dealt six different cards to each')

  // Whoever opens does it with a real pointer on the 3D card.
  let opener
  for (const p of everyone) if ((await p.locator('.keys button', { hasText: 'playable' }).count()) === 6) opener = p
  assert.ok(opener, 'nobody can open')
  await opener.mouse.move(280, 350)
  await opener.mouse.down()
  await opener.mouse.up()
  await opener.waitForFunction(() => document.querySelectorAll('.keys button[id^=card]').length === 5)
  log('played a card by clicking it on the table')

  await playUntil(everyone, (i) => i >= 6)
  await brokerA.stop()
  log('first relay is down')
  await playUntil(everyone, (i) => i >= 6)

  // Settle, so a move still in flight isn't mistaken for a changed hand.
  await sam.waitForTimeout(600)
  const before = await cardsOf(sam)
  await sam.reload()
  await sam.waitForSelector('.keys', { state: 'attached' })
  assert.deepEqual(await cardsOf(sam), before)
  log('guest reloaded and got the same hand back')

  const hostBefore = await cardsOf(alex)
  await alex.reload()
  await alex.waitForSelector('.keys', { state: 'attached' })
  assert.deepEqual(await cardsOf(alex), hostBefore)
  await alex.waitForFunction(() => !document.querySelector('.seat.offline'))
  log('host reloaded and the room carried on')

  await playUntil(everyone, async () => (await Promise.all(everyone.map(isOver))).every(Boolean))
  const results = await Promise.all(everyone.map((p) => p.textContent('.result h2')))
  const fools = results.filter((r) => r === 'You are the durak').length
  assert.ok(fools === 1 || results.every((r) => r.startsWith('A draw')), results.join(' / '))
  log(`finished: ${results.join(' / ')}`)

  await press(alex.locator('#lobby'))
  await sam.waitForSelector('.lobby')
  await press(alex.locator('#start'))
  for (const p of everyone) await p.waitForFunction(() => document.querySelectorAll('.keys button[id^=card]').length === 6)
  log('dealt a second game')

  await kim.click('#menu')
  await kim.click('#leave')
  await kim.waitForSelector('.home')
  await alex.waitForFunction(() => document.querySelector('#labels').textContent.includes('Kim'))
  await alex.click('#menu')
  await alex.click('#leave')
  await sam.waitForSelector('text=The host closed the room.')
  log('leaving and closing the room work')

  assert.ok(wire.length > 50)
  // Words long enough not to turn up in random bytes by chance.
  const readable = new RegExp(`Hearts|Spades|Diamonds|members|trumpCard|${code}`)
  for (const { topic, payload } of wire) {
    assert.doesNotMatch(topic + payload, readable)
    assert.doesNotMatch(Buffer.from(payload, 'base64').toString('latin1'), readable)
  }
  log(`${wire.length} relayed messages, none readable`)
  assert.deepEqual(errors, [])
  log('passed')
} catch (err) {
  console.error(err, errors)
  for (const [name, page] of Object.entries(pages)) {
    const path = `${outDir}/${name}.png`
    await page.screenshot({ path }).catch(() => {})
    console.error(path, await page.innerText('#app').catch(() => ''))
  }
  process.exitCode = 1
} finally {
  await browser.close()
  await brokerB.stop()
  await site.close()
  process.exit()
}
