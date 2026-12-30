/** Makes every kind of move with the keyboard, and then gets the mouse involved. Run with `npm run test:keys`. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from './broker.mjs'

const PORT = 9950 + Math.floor(Math.random() * 40)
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
const errors = []
const context = await browser.newContext({ viewport: { width: 720, height: 520 }, reducedMotion: 'reduce', deviceScaleFactor: 0.5 })
const page = await context.newPage()
page.setDefaultTimeout(30_000)
page.on('pageerror', (e) => errors.push(e.message))

const press = (key) => page.keyboard.press(key)
const at = () => page.evaluate(() => document.activeElement.id)
const ids = (selector) => page.locator(selector).evaluateAll((els) => els.map((el) => el.id))
const hand = () => ids('.keys [id^=card-]')
const gone = (id) => page.waitForFunction((it) => !document.getElementById(it), id)

/** Puts other cards on the table, by changing the game that is kept for when the host reloads. */
async function deal(position) {
  await page.evaluate((game) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('durak:host:'))
    const saved = JSON.parse(localStorage.getItem(key))
    const seats = saved.value.game.players.map((p) => p.id)
    const by = (i) => seats[i]
    saved.value.game = {
      trumpCard: 'Spades14', deck: ['Spades14', 'Hearts3', 'Hearts4', 'Hearts5'], discard: [], bout: 5, finished: [],
      attacker: by(game.attacker), defender: by(game.defender),
      players: seats.map((id, i) => ({ id, hand: game.hands[i], done: false })),
      table: game.table.map((pair) => ({ ...pair, by: by(game.attacker) })),
      ...(game.out && { deck: [], finished: [seats[0]] }),
    }
    localStorage.setItem(key, JSON.stringify(saved))
    location.reload()
  }, position)
  await page.waitForFunction((n) => document.querySelectorAll('.keys [id^=card-]').length === n, position.hands[0].length)
  await page.waitForFunction(() => document.querySelector('#table').style.visibility === '')
}
/** The computers hold nothing they could add to any of this. */
const others = [['Hearts10', 'Hearts11', 'Hearts12', 'Hearts13'], ['Diamonds10', 'Diamonds11', 'Diamonds12', 'Diamonds13']]
/** Two attacks, and cards that beat one of them, both, or bounce them to either side. */
const defending = {
  attacker: 2, defender: 0, table: [{ attack: 'Clubs6' }, { attack: 'Diamonds6' }],
  hands: [['Clubs3', 'Hearts6', 'Clubs8', 'Spades2', 'Spades9'], ...others],
}
const adding = {
  attacker: 0, defender: 1, table: [{ attack: 'Clubs6', defence: 'Clubs7' }],
  hands: [['Hearts6', 'Hearts7', 'Clubs9'], ...others],
}
const opening = { attacker: 0, defender: 1, table: [], hands: [['Clubs7', 'Hearts7', 'Clubs8', 'Clubs9', 'Diamonds9'], ...others] }

try {
  await page.goto(`http://localhost:${PORT}/`)
  await page.fill('#name', 'Alex')
  await page.click('text=Host a game')
  await page.click('#bot')
  await page.click('#bot')
  await page.click('#start')
  await page.waitForSelector('.keys [id^=card-]', { state: 'attached' })

  await deal(defending)
  assert.equal(await page.locator('.controls kbd').count(), 0, 'letters show before anyone touched the keyboard')
  await press('ArrowRight')
  assert.equal(await at(), 'card-Hearts6', 'the first arrow does not go to a card that can be played')
  assert.match(await page.textContent('#toast.show'), /Space plays it/)
  assert.deepEqual(await page.locator('.controls kbd').allTextContents(), ['T', 'S'])
  for (const [key, id] of [
    ['ArrowLeft', 'card-Clubs3'], ['ArrowLeft', 'card-Spades9'], ['ArrowRight', 'card-Clubs3'], ['End', 'card-Spades9'], ['ArrowUp', 'take'],
    ['ArrowRight', 'swap'], ['ArrowUp', 'swap'], ['ArrowDown', 'card-Spades9'], ['ArrowDown', 'card-Spades9'],
  ]) {
    await press(key)
    assert.equal(await at(), id, `${key} goes to the wrong place`)
  }
  log('the arrows go along the hand and to the buttons, and the first one explains the keys')

  await press('Space')
  assert.equal(await at(), 'target-Clubs6', 'choosing a card does not go on to what it can beat')
  await press('ArrowRight')
  assert.equal(await at(), 'target-Diamonds6')
  await press('Escape')
  assert.equal(await at(), 'card-Spades9', 'Escape does not go back to the card')
  assert.deepEqual(await ids('.keys [id^=target-]'), [])
  await press('Space')
  await press('ArrowRight')
  await press('Space')
  await gone('card-Spades9')
  assert.equal(await at(), 'card-Spades2', 'the keyboard lost its place in the hand')
  assert.match((await page.locator('.keys li').allTextContents()).join(), /6 of clubs, not beaten.*6 of diamonds, beaten/)
  log('chose which of two attacks to beat, after going back once')

  await press('s')
  await page.waitForSelector('#card-Spades14', { state: 'attached' })
  assert.deepEqual(await ids('#swap'), [])
  await press('ArrowUp')
  assert.equal(await at(), 'take')
  await press('Space')
  await gone('take')
  assert.ok((await hand()).includes(await at()), 'after taking, the keyboard is nowhere in the hand')
  log('swapped with a letter, and took the cards with Space')

  await deal(defending)
  await press('b')
  assert.deepEqual(await ids('[id^=bounce-]'), [], 'bounced without a card')
  await press('ArrowRight')
  await press('b')
  const ways = await ids('.controls [id^=bounce-]')
  assert.equal(ways.length, 2)
  assert.equal(await at(), ways[0])
  await press('b')
  assert.equal(await at(), ways[1], 'the letter does not go on to the other neighbour')
  await press('Space')
  await gone('card-Hearts6')
  await deal(defending)
  await press('t')
  await gone('take')
  log('bounced and took the cards with letters')

  for (const keys of [['ArrowUp', 'Space'], ['d']]) {
    await deal(adding)
    for (const key of keys) await press(key)
    await gone('done')
  }
  log('finished adding with Space and with a letter')

  // Held down, Enter would press the next card as well, and the one after it.
  await deal(opening)
  await press('ArrowRight')
  await press('ArrowRight')
  assert.equal(await at(), 'card-Hearts7')
  await page.mouse.move(360, 200)
  assert.equal(await at(), 'card-Hearts7', 'moving the mouse over the table puts the card down')
  // The mouse lifts another card, and takes over from the keyboard.
  await page.mouse.move(360, 480, { steps: 3 })
  assert.equal(await at(), '', 'the mouse and the keyboard lift a card each')
  await press('ArrowRight')
  assert.equal(await at(), 'card-Clubs9', 'the keyboard does not go on from the card the mouse lifted')
  log('the mouse and the keyboard take over from each other')
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await gone('card-Clubs9')
  await page.waitForTimeout(300)
  // The Diamonds9 could have followed.
  assert.equal((await hand()).length, 4, 'holding Enter played more than one card')
  log('holding Enter plays one card')

  await deal({ attacker: 1, defender: 2, table: [], hands: [[], ...others], out: true })
  assert.deepEqual(await ids('.controls button'), ['forward'])
  // Moving takes each computer about three seconds, so this would last most of a minute by itself.
  await press('f')
  await page.waitForSelector('.result', { timeout: 15_000 })
  assert.match(await page.textContent('.result h2'), /is the durak|a draw/i)
  log('fast-forwarded a game that only computers were left in')
  await page.click('#again')
  await page.waitForSelector('.keys [id^=card-]', { state: 'attached' })

  await deal(defending)
  await press('ArrowRight')
  await page.waitForSelector('.controls kbd')
  await page.click('#menu')
  await press('t')
  await page.click('#pref-letters')
  await page.click('dialog > button')
  assert.equal(await page.locator('.controls kbd').count(), 0, 'letters still show when they are off')
  await press('t')
  await page.waitForTimeout(300)
  assert.deepEqual(await ids('#take'), ['take'], 'a letter worked in the menu, or after they were switched off')
  log('the letters can be switched off')

  assert.deepEqual(errors, [])
  log('passed')
} catch (err) {
  console.error(err, errors, await at().catch(() => ''))
  await page.screenshot({ path: `${outDir}/keys.png` }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await broker.stop()
  await site.close()
  process.exit()
}
