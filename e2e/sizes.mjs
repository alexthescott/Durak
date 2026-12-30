/**
 * Opens every screen of a six-player game at many sizes, turning it back and forth, and checks that
 * nothing is cut off, covered, or on top of something else. Run with `npm run test:sizes`, or add
 * `-- front`, `lesson`, `lobby`, `defending` or `attacking` to only look at those screens.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from './broker.mjs'

const PORT = 9100 + Math.floor(Math.random() * 150)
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

// The first two are an iPhone with the game on its home screen, where the clock and the bar at the bottom lie over it.
const SIZES = [
  [393, 852, { top: 59, bottom: 34 }], [852, 393, { left: 59, right: 59, bottom: 21 }],
  [390, 844], [844, 390], [360, 640], [640, 360], [320, 568], [568, 320], [280, 653], [653, 280],
  [320, 460], [360, 539], [400, 540], [450, 500], [539, 500], [540, 501], [600, 667], [768, 1024], [1024, 768], [1280, 720],
]
const problems = []
const errors = []

/** Everything wrong with what is on screen now. Runs in the page. */
function inspect() {
  const out = []
  const [W, H] = [innerWidth, innerHeight]
  const padding = getComputedStyle(document.querySelector('#app'))
  const [first, last] = [parseFloat(padding.paddingTop), H - parseFloat(padding.paddingBottom)]
  const name = (el) => `${el.className || el.id || el.tagName} "${el.innerText.replace(/\n/g, ' ').slice(0, 40)}"`
  // The list of tables or cards can be open over the menu.
  const modal = [...document.querySelectorAll('dialog[open]')].at(-1)
  const shown = (selector) => [...document.querySelectorAll(selector)].filter((el) => !el.closest('.keys') && el.getBoundingClientRect().width > 2)
  const scroller = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p
  }
  for (const el of shown(modal ? ['button', 'input', 'h2'].map((el) => `#${modal.id} ${el}`).join() : '#ui button, #ui input, #labels button, .status, .seat, .deck, .home h1, .panel h2, .lesson h2')) {
    const pane = scroller(el)
    if (pane) {
      const p = pane.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      if (b.left < p.left - 1 || b.right > p.right + 1) out.push(`${name(el)} is wider than its panel`)
      el.scrollIntoView({ block: 'center' })
    }
    const b = el.getBoundingClientRect()
    if (b.left < -1 || b.top < first - 1 || b.right > W + 1 || b.bottom > last + 1) out.push(`${name(el)} is cut off`)
    else if (el.matches('button, input') && !el.disabled) {
      const top = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)
      if (!el.contains(top)) out.push(`${name(el)} is covered by ${name(top)}`)
    }
    if (el.matches('.controls button') && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} is cut short`)
    if (el.matches('h1') && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} is cut short`)
    if (el.matches('.status') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) out.push(`${name(el)} spills over`)
    // On a phone on its side the text goes beside the hand, which has all but --side of the width in layout.ts.
    const side = Math.max(0, W / 2 - 450) + Math.min(205, W * 0.27)
    if (el.matches('.status') && W >= 540 && H <= 500 && b.right > side + 1) out.push(`${name(el)} covers the hand`)
    if (el.matches('.seat') && [...el.children].some((c) => c.getBoundingClientRect().right > b.right + 1)) out.push(`${name(el)} spills over`)
  }
  for (const el of shown('#labels > *')) if (!el.style.transform) out.push(`${name(el)} has no place on the table`)
  if (!modal) {
    // The panel of the lobby and of the result may cover names. Buttons to press come first there.
    // The reactions to choose from may cover names for as long as they are open.
    const boxes = shown('.controls button, .status, .top .chip, .seat, .deck, .lesson').map((el) => [el, el.getBoundingClientRect()])
    boxes.forEach(([a, p], i) => {
      for (const [b, q] of boxes.slice(i + 1)) {
        if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) out.push(`${name(a)} overlaps ${name(b)}`)
      }
    })
  }
  return out
}

/** Whether the table shows a card or the cap behind the title of the front page. Only the cloth belongs there, and it is green. */
async function behindTitle(page) {
  const title = await page.evaluate(() => {
    const h1 = document.querySelector('.home h1')
    // The other checks scroll the form where it is taller than the screen.
    h1.parentElement.scrollTop = 0
    const letters = document.createRange()
    letters.selectNodeContents(h1)
    const { x, y, height } = h1.getBoundingClientRect()
    return { x, y, width: letters.getBoundingClientRect().width, height }
  })
  const picture = await page.screenshot({ clip: title, style: '#ui { visibility: hidden }' })
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const paper = new OffscreenCanvas(image.width, image.height).getContext('2d')
    paper.drawImage(image, 0, 0)
    const { data: rgba } = paper.getImageData(0, 0, image.width, image.height)
    let other = 0
    for (let i = 0; i < rgba.length; i += 4) if (Math.max(rgba[i], rgba[i + 2]) > rgba[i + 1]) other++
    return other / (rgba.length / 4) > 0.01
  }, picture.toString('base64'))
}

/** With `blank`, the table is worked out as always but never drawn, which takes far longer than everything that is checked. */
async function person(blank) {
  // Only the layout matters here, and fewer pixels are quicker to draw.
  const context = await browser.newContext({ viewport: { width: 560, height: 400 }, reducedMotion: 'reduce', deviceScaleFactor: 0.5 })
  if (blank) {
    await context.addInitScript(() => {
      for (const draw of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[draw] = () => {}
    })
  }
  const page = await context.newPage()
  // Several pages at once share a processor that also has to do the work of a graphics card.
  page.setDefaultTimeout(60_000)
  page.on('pageerror', (e) => errors.push(e.message))
  return page
}

async function everySize(page, screen, sizes = SIZES) {
  const phone = await page.context().newCDPSession(page)
  for (const [width, height, insets = {}] of sizes) {
    await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0, ...insets } })
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))))
    for (const p of await page.evaluate(inspect)) problems.push(`${screen}, ${width} by ${height}: ${p}`)
    if (await page.locator('.home h1').count() && await behindTitle(page)) problems.push(`${screen}, ${width} by ${height}: the title is over the cards`)
  }
  await phone.detach()
  log(screen)
}

/** A room with a host and five computers. */
async function host(page) {
  await page.goto(url)
  await page.fill('#name', 'WWWWWWWWWWWWWWWW')
  await page.click('text=Host a game')
  const code = await page.textContent('.roomcode')
  for (let i = 0; i < 5; i++) await page.click('#bot')
  return code
}
async function deal(page) {
  await page.click('#start')
  await page.waitForSelector('.controls')
}

const NAMES = ['Alexandria', 'Bob', 'Christopher M', 'Dee', 'Evangeline']
/** Puts the saved room in a certain position while the page is away, and opens it again. */
async function arrange(page, code, change) {
  const key = `durak:host:${code}`
  const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), key))
  const { members, game } = saved.value
  const [me, left, , , , right] = members.map((m) => m.id)
  members.slice(1).forEach((m, i) => { m.name = NAMES[i] })
  saved.value.speed = 'slow'
  for (const k of ['taking', 'over', 'last', 'swap', 'tally', 'known']) delete game[k]
  const mine = ['Hearts9', 'Spades12', 'Hearts14', 'Clubs2', 'Clubs9', 'Clubs11']
  const all = ['Spades', 'Hearts', 'Diamonds', 'Clubs'].flatMap((s) => Array.from({ length: 13 }, (_, i) => `${s}${i + 2}`))
  const played = ['Diamonds9', 'Diamonds10', 'Spades9', 'Spades10', 'Hearts10', 'Hearts12']
  const rest = all.filter((c) => ![...mine, ...played, 'Clubs14'].includes(c))
  for (const p of game.players) Object.assign(p, { done: p.id !== me, hand: p.id === me ? mine : rest.splice(0, 6) })
  Object.assign(game, { trumpCard: 'Clubs14', deck: ['Clubs14', ...rest], discard: [], finished: [], bout: 5, attacker: right, defender: me })
  game.table = [{ attack: 'Diamonds9', by: right }]
  change({ room: saved.value, game, members, me, left, right })
  // A page of the same site that isn't the game, so nothing saves over this.
  await page.goto(`${url}preview.jpg`)
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(saved)])
  await page.goto(`${url}#${code}`)
  await page.waitForSelector('.status, .result')
}

try {
  // Independent of each other, so they run side by side.
  const parts = {
    lesson: async (page) => {
      await page.goto(url)
      await page.fill('#name', 'Half typed')
      await page.click('#rules')
      const title = () => page.textContent('.lesson h2')
      // On a small phone, so that some pages need scrolling. Nobody should get past text they haven't seen.
      await page.setViewportSize({ width: 360, height: 640 })
      const seen = []
      for (let i = 0; i < 200 && (await page.locator('.lesson').count()); i++) {
        const now = await page.evaluate(() => {
          const el = document.querySelector('.lesson-text')
          return { title: el.querySelector('h2').textContent, left: el.scrollHeight - el.clientHeight - el.scrollTop, next: document.querySelector('#lesson-next').textContent }
        })
        assert.equal(now.next === 'More', now.left > 8, `${now.title}: ${now.next} with ${now.left} pixels to go`)
        if (seen.at(-1) !== now.title) {
          seen.push(now.title)
          for (const p of await page.evaluate(inspect)) problems.push(`lesson, ${now.title}: ${p}`)
          await page.evaluate(() => { document.querySelector('.lesson-text').scrollTop = 0 })
        }
        await page.click('#lesson-next')
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      }
      assert.ok(seen.length > 20 && seen.at(-1) === 'One round, start to finish', `the lesson stopped at ${seen.at(-1)}`)
      assert.equal(await page.inputValue('#name'), 'Half typed', 'the lesson lost what was typed')
      log(`${seen.length} pages of the lesson, by pressing Next`)

      const open = async (id) => {
        await page.click('#lesson-list')
        await page.click(`#rule-${id}`)
      }
      await page.click('#rules')
      for (const [i, id] of ['attack', 'bounced'].entries()) {
        await open(id)
        await everySize(page, `lesson, ${id}`, SIZES.filter((_, n) => n < 2 || n % 2 === i))
      }
      await page.click('#lesson-list')
      await everySize(page, 'list of rules', [...SIZES.slice(0, 2), ...SIZES.slice(6, 10)])
      await page.click('#rule-attack')
      // The card that is raised can be played instead of pressing Next: the third of six.
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.waitForFunction(() => document.querySelector('.lesson').textContent.includes('Vera'))
      await page.waitForTimeout(1500)
      const box = await page.locator('#table').boundingBox()
      await page.mouse.click(box.x + box.width * 0.42, box.y + box.height - 60)
      assert.equal(await title(), 'Beating a card')
      await page.keyboard.press('ArrowLeft')
      assert.equal(await title(), 'Attacking')

      // The lesson can be opened from a room too, and says when the game needs you.
      await page.keyboard.press('Escape')
      const code = await host(page)
      await deal(page)
      await arrange(page, code, () => {})
      await page.click('#menu')
      await page.click('#rules')
      await page.waitForSelector('.lesson >> text=It is your move')
      await everySize(page, 'lesson during a game', SIZES.slice(0, 6))
      await page.click('#lesson-leave')
      await page.waitForSelector('#take')
      assert.equal(await page.locator('#app.teaching, .lesson').count(), 0)
      await everySize(page, 'back in the game', SIZES.slice(0, 4))
    },
    front: async (page) => {
      await page.goto(url)
      await everySize(page, 'front page', [
        ...SIZES.filter((_, i) => i < 2 || i % 2),
        // A small iPhone, from its home screen and in Safari. The cards only just fit on the first.
        [375, 667, { top: 20 }], [375, 553],
      ])
    },
    lobby: async (page) => {
      await page.goto(`${url}#ABC234`)
      await page.waitForSelector('text=You are invited to room')
      await everySize(page, 'invitation')
      const code = await host(page)
      await everySize(page, 'lobby')
      for (const list of ['theme', 'deck']) {
        await page.click(`#${list}`)
        await everySize(page, `choosing a ${list}`)
        await page.keyboard.press('Escape')
      }
      await deal(page)
      // Someone who lost their connection has a button in their tag.
      await arrange(page, code, ({ members }) => Object.assign(members[3], { bot: false, pub: members[3].id }))
      await page.waitForSelector('[id^=cover]')
      await everySize(page, 'someone offline', SIZES.filter((_, i) => i < 2 || i % 2 === 0))
      await arrange(page, code, ({ members }) => {
        Object.assign(members[3], { bot: true, pub: undefined })
        Object.assign(members[1], { bot: false, pub: members[1].id })
      })
      await page.click('#react')
      await page.waitForSelector('#tray')
      await everySize(page, 'choosing a reaction')
    },
    defending: async (page) => {
      const code = await host(page)
      await deal(page)
      await arrange(page, code, () => {})
      await everySize(page, 'defending')
      await page.evaluate(() => document.querySelector('#card-Hearts9').click())
      await page.waitForSelector('[id^=bounce]')
      // The computers take their time, but the position must not change while it is being looked at.
      await everySize(page, 'choosing where to bounce')
      await page.click('#menu')
      await everySize(page, 'menu', SIZES.slice(0, 8))
    },
    attacking: async (page) => {
      const code = await host(page)
      await deal(page)
      await arrange(page, code, ({ game, members, right }) => {
        for (const i of [1, 5]) members[i].name = 'WWWWWWWWWWWWWWWW'
        game.table = [['Diamonds9', 'Diamonds10'], ['Spades9', 'Spades10'], ['Hearts10']].map(([attack, defence]) => ({ attack, by: right, ...(defence && { defence }) }))
      })
      await everySize(page, 'long names and a full table')

      await arrange(page, code, ({ game, me, left }) => {
        Object.assign(game, { attacker: me, defender: left })
        game.table = [{ attack: 'Diamonds9', by: me, defence: 'Diamonds10' }]
        // Nothing goes on until the host passes.
        game.players[0].done = false
      })
      await everySize(page, 'attacking')

      await arrange(page, code, ({ game, me, left }) => {
        Object.assign(game, { attacker: me, defender: left })
        game.table = [{ attack: 'Diamonds9', by: me, defence: 'Diamonds10' }]
        // Without the two of trumps there is nothing to swap, which leaves a single button.
        const [{ hand }] = game.players
        const two = hand.indexOf('Clubs2')
        ;[hand[two], game.deck[1]] = [game.deck[1], hand[two]]
        game.players[0].done = false
      })
      assert.equal(await page.locator('.controls button').count(), 1)
      await everySize(page, 'attacking with nothing to swap')

      await arrange(page, code, ({ game, members, me, left }) => {
        members[1].name = 'WWWWWWWWWWWWWWWW'
        Object.assign(game, { attacker: me, defender: left })
        game.table = [['Diamonds9', 'Diamonds10'], ['Spades9', 'Spades11'], ['Hearts10', 'Hearts12'], ['Spades10', 'Spades13']].map(([attack, defence]) => ({ attack, by: me, defence }))
        game.players[0].done = false
      })
      assert.match(await page.textContent('.status'), /9, 10, J, Q or K against W/)
      await everySize(page, 'as much to read as there can be')

      await arrange(page, code, ({ game, me, left, right }) => {
        const [{ hand }] = game.players
        Object.assign(game, { attacker: left, defender: right, finished: [me], discard: [...game.deck, ...hand], deck: [], table: [] })
        game.players[0].hand = []
      })
      assert.equal(await page.textContent('.controls button'), 'Fast forward')
      await everySize(page, 'only computers left')

      await arrange(page, code, ({ room, game, members, me }) => {
        const [gone] = members.splice(2, 1)
        // Joined after the deal, in the place of someone who left.
        members.push({ ...gone, id: 'newcomer', name: 'Late' })
        game.table = []
        game.over = { durak: me }
        // As long a story as there can be, and a fact for each of six people. The first five each did something the most.
        game.players[0].hand = ['Diamonds12', 'Diamonds13']
        game.finished = [members[2].id]
        for (const m of members) m.bot = false
        const kinds = ['trumps', 'taken', 'most', 'beaten', 'added', 'bounces']
        game.tally = Object.fromEntries(game.players.map((p, i) => [p.id, { ...Object.fromEntries(kinds.map((k) => [k, 5])), [kinds[i]]: 12 }]))
        const trumps = Array.from({ length: 13 }, (_, i) => `Clubs${i + 2}`)
        for (const t of Object.values(game.tally)) t.trumps = trumps.slice(0, t.trumps)
        room.durak = members[0].name
        members.forEach((m, i) => { m.losses = i + 3 })
      })
      assert.match(await page.textContent('.story'), /queen of diamonds and the king of diamonds.* got out first/)
      // The one who left before the end has no fact, and neither does whoever came after the deal.
      assert.equal(await page.locator('.facts li').count(), 5)
      // The widest code there can be, so that what fits doesn't depend on chance.
      await page.evaluate(() => { document.querySelector('#invite strong').textContent = 'WWWWWW' })
      await everySize(page, 'result')

      await arrange(page, code, ({ game, members, me }) => {
        game.table = []
        game.over = { durak: me }
        for (const m of members.slice(1)) m.gone = true
      })
      if (!(await page.isDisabled('#again'))) problems.push('result: can deal again with nobody left to play')
    },
  }
  const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(parts)
  for (const part of chosen) assert.ok(part in parts, `There is no ${part}, only ${Object.keys(parts).join(', ')}`)
  await Promise.all(chosen.map(async (part) => parts[part](await person(part !== 'front'))))

  assert.deepEqual(errors, [])
  assert.equal(problems.length, 0, `\n${problems.join('\n')}`)
  log('passed')
} catch (err) {
  console.error(err.message, errors)
  process.exitCode = 1
} finally {
  await browser.close()
  await broker.stop()
  await site.close()
  process.exit()
}
