/**
 * Plays a whole game between three real browsers: hosting, joining by link and by code, losing a
 * relay, turning a phone on its side, reloading both a guest and the host halfway through, and
 * handing the room to a guest. Run with `npm run test:e2e`.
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
  const context = await browser.newContext({ viewport: { width: 560, height: 400 }, reducedMotion: 'reduce', deviceScaleFactor: 0.5 })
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

/**
 * Waits until nothing changes unless someone plays. Players with nothing to add pass by themselves
 * after up to three seconds, which can end a round and give everyone new cards.
 */
async function settled(pages) {
  const state = async () => JSON.stringify(await Promise.all(pages.map(async (p) => [await cardsOf(p), await p.locator('.status').allTextContents()])))
  let last
  for (let since = Date.now(); Date.now() - since < 3500; await pages[0].waitForTimeout(100)) {
    const now = await state()
    if (now !== last) [last, since] = [now, Date.now()]
  }
}

try {
  const [alex, sam, kim] = await Promise.all(['Alex', 'Sam', 'Kim'].map(person))

  await alex.goto(url)
  await alex.fill('#name', 'Alex')
  await alex.click('text=Host a game')
  const code = await alex.textContent('.roomcode')
  assert.match(code, /^[2-9A-Z]{6}$/)
  assert.equal(await alex.locator('#start').isDisabled(), true)

  assert.equal(alex.url(), `${url}invite/classic/#${code}`)
  for (const theme of ['classic', 'bar', 'picnic', 'dining', 'mansion']) {
    const invite = await (await fetch(`${url}invite/${theme}/`)).text()
    assert.match(invite, /og:title" content="You're invited to play Durak"/)
    assert.ok(invite.includes(`/Durak/invite/${theme}/picture.jpg"`), `the invite to ${theme} shows another table`)
    assert.match((await fetch(`${url}invite/${theme}/picture.jpg`)).headers.get('content-type'), /jpeg/)
  }
  await sam.goto(alex.url())
  await sam.fill('#name', 'Sam')
  await sam.click('text=Join the game')
  await kim.goto(url)
  await kim.fill('#name', 'Kim')
  await kim.fill('#code', code.toLowerCase())
  await kim.click('.join button')
  await alex.waitForSelector('.people li:nth-child(3)')
  log(`room ${code}: joined by link and by typed code`)

  for (const [list, choice] of [['theme', 'picnic'], ['deck', 'crimson']]) {
    await alex.click(`#${list}`)
    await alex.click(`#chooser [data-choice=${choice}]`)
  }
  assert.equal(await alex.getAttribute('#deck', 'aria-label'), 'Cards: Sunburst')
  for (const p of [sam, kim]) {
    await p.waitForFunction(() => document.documentElement.style.getPropertyValue('--accent') === '#ffe07a')
  }
  for (const p of [alex, sam, kim]) {
    assert.equal(p.url(), `${url}invite/picnic/#${code}`)
    assert.equal(await p.evaluate(() => document.querySelector('link[rel=manifest]').href), `${url}manifest.webmanifest`)
  }
  log('the host set the table and the guests see it')

  // Someone joining redraws the lobby, which mustn't disturb a list the host has open.
  await alex.focus('#theme')
  await alex.keyboard.press('Enter')
  // Not the bar or the mansion: without a graphics card, their glow takes four browsers most of the time limit.
  await alex.keyboard.press('Home')
  const lee = await person('Lee')
  // As links to a room used to look.
  await lee.goto(`${url}#${code}`)
  await lee.fill('#name', 'Lee')
  await lee.click('text=Join the game')
  await alex.waitForSelector('.people li:nth-child(4)')
  assert.equal(await alex.evaluate(() => document.activeElement.dataset.choice), 'classic', 'the list lost its place')
  await alex.keyboard.press('Enter')
  await alex.waitForFunction(() => document.activeElement.id === 'theme' && document.activeElement.ariaLabel === 'Table: Classic')
  await alex.click('.people li:nth-child(4) button')
  await lee.waitForSelector('text=The host removed you')
  await alex.waitForSelector('.people li.away')
  log('the list of tables works with the keyboard, and stays open while others come and go')

  await alex.click('#start')
  const everyone = [alex, sam, kim]
  for (const p of everyone) await p.waitForSelector('.keys button:nth-of-type(6)', { state: 'attached' })
  const hands = await Promise.all(everyone.map(cardsOf))
  assert.equal(new Set(hands.flat()).size, 18, 'hands overlap')
  log('dealt six different cards to each')

  await alex.click('#menu')
  assert.equal(await alex.locator('dialog .chooser, [id^=menu-level]').count(), 0, 'the look or the level can change during a game')
  // On unless switched off, and that is remembered.
  assert.equal(await alex.isChecked('#pref-autopass'), true, 'passing by itself is off to begin with')
  await alex.click('#pref-autopass')
  await alex.click('dialog > button')
  await alex.click('#menu')
  assert.equal(await alex.isChecked('#pref-autopass'), false, 'switching off passing by itself is forgotten')
  await alex.click('#pref-autopass')
  await alex.click('dialog > button')

  // Whoever opens does it by dragging the 3D card.
  let opener
  for (const p of everyone) if ((await p.locator('.keys button', { hasText: 'playable' }).count()) === 6) opener = p
  assert.ok(opener, 'nobody can open')
  const playable = opener.locator('.keys button', { hasText: 'playable' })
  for (const [on, count] of [[false, 0], [true, 6]]) {
    await opener.click('#menu')
    await opener.click('#pref-highlight')
    assert.equal(await opener.isChecked('#pref-highlight'), on)
    await opener.click('dialog > button')
    assert.equal(await playable.count(), count, `highlighting is ${on ? 'on' : 'off'}, but ${await playable.count()} cards are called playable`)
  }
  log('highlighting the playable cards can be switched off and on again')

  const drag = async (page, ...stops) => {
    await page.mouse.move(280, 350)
    await page.mouse.down()
    for (const [x, y] of stops) await page.mouse.move(x, y, { steps: 4 })
    await page.mouse.up()
  }
  const waiting = everyone.find((p) => p !== opener)
  // The page works before the table is there, but nobody can drag a card they can't see.
  for (const p of [waiting, opener]) await p.waitForFunction(() => document.querySelector('#table').style.visibility === '')
  await drag(waiting, [280, 170])
  await waiting.waitForSelector('#toast.show')
  await drag(opener, [280, 170], [280, 350])
  // The phone can take a gesture for itself halfway.
  const touch = await opener.context().newCDPSession(opener)
  const finger = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints })
  await finger('touchStart', { x: 280, y: 350 })
  for (const y of [320, 250, 170]) await finger('touchMove', { x: 280, y })
  await finger('touchCancel')
  await opener.waitForTimeout(500)
  for (const p of [waiting, opener]) assert.equal((await cardsOf(p)).length, 6, 'a card that was put back, or could not be played, has gone')
  // Let go over the table, on top of nothing in particular.
  await finger('touchStart', { x: 280, y: 350 })
  for (const y of [320, 250, 170]) await finger('touchMove', { x: 280, y })
  await finger('touchEnd')
  await opener.waitForFunction(() => document.querySelectorAll('.keys button[id^=card]').length === 5)
  log('played a card by dragging it onto the table, but not by putting it back')

  await sam.click('#react')
  await sam.keyboard.press('Escape')
  await sam.waitForSelector('#tray', { state: 'detached' })
  await sam.click('#react')
  await sam.click('#react-clap')
  await sam.waitForSelector('.reaction .clap')
  assert.equal(await sam.locator('#tray').count(), 0)
  for (const p of [alex, kim]) {
    await p.waitForSelector('.reaction .clap')
    assert.equal(await p.textContent('#heard'), 'Sam claps slowly.')
  }
  await Promise.all(everyone.map((p) => p.waitForSelector('.reaction', { state: 'detached' })))
  log('a reaction pops up for everyone, and goes away again')

  for (const [width, height] of [[844, 390], [390, 844], [568, 320], [560, 400]]) {
    await kim.setViewportSize({ width, height })
    // Everything is laid out again in the next frame or two.
    await kim.waitForFunction(() => {
      const boxes = [...document.querySelectorAll('.seat, .deck, .controls .status, .controls button, .top button')].map((el) => el.getBoundingClientRect())
      const inside = (b) => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight
      const canvas = document.querySelector('#table').getBoundingClientRect()
      return boxes.length > 3 && boxes.every(inside) && canvas.width === innerWidth && canvas.height === innerHeight
    })
  }
  log('everything stays on screen when the window changes size or a phone is turned')

  await playUntil(everyone, (i) => i >= 6)
  await brokerA.stop()
  log('first relay is down')
  await playUntil(everyone, (i) => i >= 6)

  await settled(everyone)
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
  for (const p of everyone) assert.match(await p.textContent('.story'), /got out first\./)
  const facts = await Promise.all(everyone.map((p) => p.locator('.facts li').allTextContents()))
  for (const list of facts) assert.ok(list.length === 3 && list[0].startsWith('You '), list.join(' / '))
  // Everyone reads the same about Alex, who comes first or right after the reader.
  assert.equal(facts[1].find((f) => f.startsWith('Alex ')), facts[2].find((f) => f.startsWith('Alex ')))
  log(`fun facts: ${facts[0].join(' ')}`)
  const fools = results.filter((r) => r === 'You are the durak').length
  assert.ok(fools === 1 || results.every((r) => r.startsWith('A draw')), results.join(' / '))
  log(`finished: ${results.join(' / ')}`)

  await press(alex.locator('#lobby'))
  await sam.waitForSelector('.lobby')
  await press(alex.locator('#start'))
  for (const p of everyone) await p.waitForFunction(() => document.querySelectorAll('.keys button[id^=card]').length === 6)
  log('dealt a second game')
  // From here on nobody passes by themselves: once everyone has, taking doesn't wait for anyone.
  for (const p of everyone) await p.evaluate(() => localStorage.setItem('durak:autopass', 'off'))

  // Whoever opens plays with the keyboard alone, and keeps their place in the hand.
  let first
  for (const p of everyone) if ((await p.locator('.keys button', { hasText: 'playable' }).count()) === 6) first = p
  await first.keyboard.press('Tab')
  for (let i = 0; i < 12 && !(await first.evaluate(() => document.activeElement.id.startsWith('card-'))); i++) await first.keyboard.press('Tab')
  const played = await first.evaluate(() => document.activeElement.id)
  await first.keyboard.press('Enter')
  await first.waitForFunction((id) => !document.getElementById(id), played)
  assert.match(await first.evaluate(() => document.activeElement.id), /^card-/)
  // The relay that is down is tried again every three seconds, which redraws the screen.
  await first.waitForTimeout(4000)
  const [name] = played.replace('card-', '').toLowerCase().match(/^[a-z]+/)
  for (const p of everyone) {
    await p.waitForSelector('.keys li', { state: 'attached' })
    assert.match(await p.textContent('.keys li'), new RegExp(`of ${name}, not beaten`))
    if (p !== first) assert.match(await p.textContent('#spoken'), new RegExp(`played the .* of ${name}\\.`))
  }
  log('played a card with the keyboard, and it is put into words for everyone')

  let taker
  for (const p of everyone) if (await p.locator('#take').count()) taker = p
  const [startedTaking] = await Promise.all([Date.now(), press(taker.locator('#take')), ...everyone.map((p) => p.waitForSelector('#clock'))])
  for (const p of everyone) assert.match(await p.textContent('#clock'), /^[1-3]$/)
  assert.equal(await taker.locator('#take').count(), 0)
  await Promise.all(everyone.map((p) => p.waitForSelector('#clock', { state: 'detached' })))
  assert.ok(Date.now() - startedTaking >= 3000, 'the others got less than three seconds')
  log('taking the cards counts down for everyone first')

  await kim.click('#menu')
  await kim.click('#leave')
  await kim.waitForSelector('.home')
  assert.equal(kim.url(), url)
  await alex.waitForFunction(() => document.querySelector('#labels').textContent.includes('Kim'))

  const theirs = await cardsOf(alex)
  await alex.click('#menu')
  await alex.click('#handover')
  await alex.click('[id^=heir]')
  await alex.waitForSelector('text=Sam hosts room')
  await sam.click('#menu')
  await sam.waitForSelector('dialog >> text=Close the room')
  await sam.click('dialog > button')
  log('the host left and a guest took over')

  await sam.reload()
  await sam.waitForSelector('.keys', { state: 'attached' })
  // Only the part after the # changes, so the page notices and reloads itself.
  await alex.goto(`${url}#${code}`)
  await alex.click('text=Join the game')
  await alex.waitForSelector('.keys', { state: 'attached' })
  // The computer kept playing for them, so the hand can have changed, but only by a few cards.
  const kept = (await cardsOf(alex)).filter((c) => theirs.includes(c))
  assert.ok(kept.length > 0, 'the old host came back to a different hand')
  await alex.waitForFunction(() => !document.querySelector('.banner'))
  await playUntil([alex, sam], (i) => i >= 6)
  log('the new host reloaded, and the old one came back to their seat as a guest')

  await sam.click('#menu')
  await sam.click('#handover')
  await sam.click('#leave')
  await alex.waitForSelector('text=The host closed the room.')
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
