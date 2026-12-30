/**
 * Measures everything a player waits for, in an older build and in this one, and grades the difference:
 * node bench/fronts.mjs <folder of the older build> [front...]
 *
 * SCREENS=desktop or SCREENS=phone measures only one of the two. BEFORE=<file> takes the times of the older build from
 * the results of an earlier run on the same computer, which OUT=<file> says where to put. Whatever is missing there is measured.
 *
 * docs/performance.md has the rubric, and says what each front is. As in run.mjs, times without a graphics card
 * only mean something next to those of another build. Takes about forty minutes, most of it for the older build.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build, createServer, preview } from 'vite'
import { chromium } from 'playwright'
import { startBroker } from '../e2e/broker.mjs'

const [, , older, ...only] = process.argv
assert.ok(older, 'Say where the older build is')
const THEMES = ['classic', 'bar', 'picnic', 'dining', 'mansion']
/** What the browser is like. A phone draws straight to the canvas, without the glow, and upright, with nothing on the table but cards. */
const SCREENS = {
  desktop: { viewport: { width: 1280, height: 720 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
}
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync']
const system = '/opt/pw-browsers/chromium'
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
let port = 9700 + Math.floor(Math.random() * 200)

/** Runs in the page before anything else. Notes when things were drawn on the canvas or a picture came on the screen, and when the page was held up. */
function watch() {
  const seen = (window.seen = { long: [], drawn: 0, form: 0, lobby: 0, clicked: 0 })
  new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) seen.long.push([startTime, duration])
  }).observe({ type: 'longtask', buffered: true })
  // Says when a picture that was loaded from a file is really on the screen.
  new PerformanceObserver((list) => {
    for (const { renderTime, loadTime } of list.getEntries()) seen.drawn = Math.max(seen.drawn, renderTime || loadTime)
  }).observe({ type: 'element', buffered: true })
  const GL = WebGL2RenderingContext.prototype
  const { bindFramebuffer } = GL
  const off = new WeakMap()
  GL.bindFramebuffer = function (target, buffer) {
    if (target !== this.READ_FRAMEBUFFER) off.set(this, buffer !== null)
    return bindFramebuffer.call(this, target, buffer)
  }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const draw = GL[name]
    GL[name] = function (...args) {
      draw.apply(this, args)
      if (off.get(this) || seen.fence) return
      // All that is drawn in one go ends with the same fence.
      seen.fence = true
      queueMicrotask(() => {
        const fence = this.fenceSync(this.SYNC_GPU_COMMANDS_COMPLETE, 0)
        this.flush()
        seen.fence = false
        const check = () => {
          if (this.getSyncParameter(fence, this.SYNC_STATUS) !== this.SIGNALED) return setTimeout(check, 2)
          // While the canvas is hidden, nobody sees what a phone does to it to get another table ready.
          if (this.canvas.style?.visibility !== 'hidden') seen.drawn = Math.max(seen.drawn, performance.now())
        }
        check()
      })
    }
  }
  const look = () => {
    if (!seen.form && document.querySelector('.home button')) seen.form = performance.now()
    if (seen.clicked && !seen.lobby && document.querySelector('#start')) seen.lobby = performance.now()
    if (!seen.form || !seen.lobby) setTimeout(look, 2)
  }
  look()
}

/** `floors` says whether to work out as well what drawing can't cost less than. */
async function measure(root, screen, floors, out) {
  const size = SCREENS[screen]
  const BROKER = port++
  const browser = await chromium.launch({ ...(existsSync(system) && { executablePath: system }), args: ARGS })
  const front = async (name, how) => {
    if (only.length > 0 && !only.includes(name)) return
    if (out[name] !== undefined) return
    out[name] = await how()
    save()
    console.log(`  ${name.padEnd(16)} ${JSON.stringify(out[name])}`)
  }

  // --- As players get it ----------------------------------------------------------------------
  const outDir = resolve(`node_modules/.fronts/${BROKER}`)
  process.env.VITE_BROKERS = `ws://127.0.0.1:${BROKER}`
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const broker = await startBroker(BROKER)
  const site = await preview({ root, logLevel: 'error', build: { outDir }, preview: { port: 0 } })
  const url = site.resolvedUrls.local[0]
  const visit = async (act, slow = false) => {
    const context = await browser.newContext(size)
    const page = await context.newPage()
    await page.addInitScript(watch)
    if (slow) {
      const session = await context.newCDPSession(page)
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await session.send('Network.enable')
      await session.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 })
    }
    try {
      await page.goto(url, { waitUntil: 'commit' })
      return await act(page)
    } finally {
      await context.close()
    }
  }
  const times = async (n, how) => {
    const all = []
    for (let i = 0; i < n; i++) all.push(await how())
    return all
  }
  const opened = async (page) => {
    await page.waitForSelector('.home button')
    // Long enough for the table to be there, whatever is behind it.
    await page.waitForTimeout(6000)
    return page.evaluate(() => window.seen)
  }
  let visits
  const visited = async () => (visits ??= await times(5, () => visit(opened)))
  await front('form', async () => Math.round(median((await visited()).map((v) => v.form))))
  await front('formSlow', async () => Math.round(median(await times(3, () => visit(async (page) => {
    await page.waitForSelector('.home button', { timeout: 90_000 })
    return page.evaluate(() => window.seen.form)
  }, true)))))
  await front('table', async () => Math.round(median((await visited()).map((v) => Math.max(v.drawn, ...v.long.map(([start, took]) => start + took))))))
  // Browsers only say so if it is longer than 50 ms.
  await front('freeze', async () => Math.round(median((await visited()).map((v) => Math.max(50, ...v.long.map(([, took]) => took))))))
  await front('hosting', async () => Math.round(median(await times(5, () => visit(async (page) => {
    await opened(page)
    await page.fill('#name', 'Ann')
    await page.evaluate(() => {
      window.seen.clicked = performance.now()
      ;[...document.querySelectorAll('button')].find((b) => b.textContent === 'Host a game').click()
    })
    await page.waitForSelector('#start')
    await page.waitForTimeout(1500)
    // On the screen once the first picture of it is.
    return page.evaluate(async () => {
      const { long, clicked, lobby } = window.seen
      return Math.max(lobby, ...long.filter(([start]) => start >= clicked - 5 && start < lobby + 100).map(([start, took]) => start + took)) - clicked
    })
  })))))
  let game
  const played = async () => (game ??= await playGame(browser, url, broker, size))
  await front('page', async () => +(await played()).script.toFixed(2))
  await front('data', async () => Math.round((await played()).bytes))
  // The least it could take, if everything that is drawn on the table cost the page nothing.
  if (floors) await front('pageUndrawn', async () => +(await playGame(browser, url, broker, size, true)).script.toFixed(2))
  await new Promise((r) => site.httpServer.close(r))
  await broker.stop()

  // --- Piece by piece -------------------------------------------------------------------------
  const server = await createServer({ root, logLevel: 'silent', server: { port: 0, hmr: false } })
  await server.listen()
  const bench = async (theme, act, arg) => {
    const page = await browser.newPage(size)
    page.on('pageerror', (e) => console.error(theme, e.message))
    await page.goto(`${server.resolvedUrls.local[0]}bench/index.html`)
    await page.waitForSelector('body[ready]')
    const result = await page.evaluate(act, { theme, themes: THEMES, ...arg })
    await page.close()
    return result
  }
  const everywhere = async (act, arg) => {
    const all = []
    for (const theme of THEMES) all.push(await bench(theme, act, arg))
    return all
  }

  await front('painting', async () => Math.round(median(await times(3, () => bench('', async ({ themes }) => {
    const [{ SETTINGS }, { buildFurniture }] = await Promise.all([import('/src/ui/settings.ts'), import('/src/ui/furniture.ts')])
    let busy = 0
    for (const theme of themes) {
      const work = buildFurniture(SETTINGS[theme], false, false)
      for (;;) {
        const start = performance.now()
        const { done, value } = work.next()
        busy += performance.now() - start
        if (done) break
        await value
      }
    }
    return busy
  })))))

  /** The longest the page is held up from picking a table until that is on the screen, for each table that isn't there yet. */
  await front('picking', async () => Math.round(mean(await bench('', async ({ themes }) => {
    const { bench } = window
    await bench.gather('classic')
    const { inner, scene } = bench
    // Only what is asked for, not what is made ready by the way.
    inner.showroom.prepare = async () => {}
    await new Promise((r) => setTimeout(r, 500))
    const held = []
    for (const theme of themes.slice(1)) {
      let [longest, last, there] = [0, performance.now(), false]
      scene.setTheme(theme)
      void (scene.ready ? scene.ready() : Promise.resolve()).then(() => requestAnimationFrame(() => requestAnimationFrame(() => (there = true))))
      while (!there) {
        await new Promise((r) => setTimeout(r))
        longest = Math.max(longest, performance.now() - last)
        last = performance.now()
      }
      held.push(longest)
      bench.finish()
    }
    return held
  }))))

  await front('allTables', async () => Math.round(await bench('', async () => {
    const { bench } = window
    const start = performance.now()
    await bench.gather('classic')
    await bench.prepared()
    return performance.now() - start
  })))

  const ready = `await bench.start(theme); bench.frame(true); await new Promise((r) => setTimeout(r, 900)); bench.halt()`
  const pointing = `
    const all = []
    for (let i = 0; i < 5; i++) { bench.scene.hover(null); bench.play(400); all.push(bench.hover().cost) }
    return all.sort((a, b) => a - b)[2]`
  const drawing = (act) => new Function('arg', `return (async ({ theme }) => { const { bench } = window; ${ready}; ${act} })(arg)`)
  const total = (all) => Math.round(mean(all))
  await front('turning', async () => total(await everywhere(drawing('const t = bench.time(false, 2500).sort((a, b) => a - b); return t[t.length >> 1]'))))
  await front('pointing', async () => total(await everywhere(drawing(pointing))))
  await front('playing', async () => total(await everywhere(drawing('bench.play(300); return bench.playCard().cost'))))
  const states = `
    const { optionsFor } = await import('/src/engine/view.ts')
    const seats = (counts) => counts.map((cards, i) => ({ id: ['me', 'b', 'c', 'd'][i], cards, done: false }))
    const go = (ms, game) => bench.play(ms, () => bench.scene.update(game, 'me', optionsFor(game, 'me'), null)).cost
    const dealt = { trumpCard: 'Hearts12', deck: 28, discard: 0, bout: 1, attacker: 'me', defender: 'b', finished: [], table: [],
      players: seats([6, 6, 6, 6]), hand: ['Clubs2', 'Spades4', 'Diamonds9', 'Spades11', 'Clubs13', 'Hearts3'] }
    const lost = { ...dealt, deck: 0, discard: 40, bout: 9, players: seats([0, 5, 0, 0]), finished: ['me', 'c', 'd'], hand: [], over: { durak: 'b' } }`
  await front('dealing', async () => total(await everywhere(drawing(`${states}; bench.scene.reset(false); return go(2600, dealt)`))))
  await front('cap', async () => total(await everywhere(drawing(`${states}; bench.scene.reset(false); go(2600, dealt); return go(2500, lost)`))))

  await front('expert', async () => bench('', async () => {
    const at = (file) => import(`/src/engine/${file}.ts`)
    const [{ newGame, play }, { viewFor }, { hardMove }, { expertMove, memoryOf }] = await Promise.all(['game', 'view', 'moves', 'expert'].map(at))
    const seeded = (seed) => {
      let state = seed + 1
      return (n) => ((state = (state * 48271) % 2147483647) % n)
    }
    let [spent, moves, longest] = [0, 0, 0]
    const made = []
    for (let seed = 0; seed < 6; seed++) {
      const random = seeded(seed)
      let game = newGame(['a', 'b', 'c', 'd'].slice(0, 2 + (seed % 3)), random)
      for (let i = 0; i < 400 && !game.over; i++) {
        const [id, move] = game.players.map((p) => [p.id, hardMove(viewFor(game, p.id), p.id)]).find(([, m]) => m)
        const start = performance.now()
        // Counted rather than timed, so that both builds think of the same things.
        made.push(expertMove(viewFor(game, id), id, memoryOf(game), seeded(i), { time: Infinity }))
        const took = performance.now() - start
        spent += took
        longest = Math.max(longest, took)
        moves++
        game = play(game, id, move)
      }
    }
    return { each: spent / moves, longest, made: JSON.stringify(made) }
  }).then(({ made, ...rest }) => ((out.expertMoves = made), { each: +rest.each.toFixed(2), longest: Math.round(rest.longest) })))

  if (floors && ['turning', 'pointing', 'playing', 'dealing'].some((f) => only.length === 0 || only.includes(f))) {
    // A frame can't be cheaper than looking up what is on every pixel. Moving something can't be cheaper than doing that
    // once for each pixel that ends up different, at the price it has in a whole frame, where fixed costs are spread the thinnest.
    const bare = (act) => new Function('arg', `return (async ({ theme }) => { const { bench } = window; ${act.look ? 'bench.onlyLookUp();' : ''} ${ready}; ${act.do} })(arg)`)
    const frame = await everywhere(bare({ look: true, do: 'const t = bench.time(false, 2500).sort((a, b) => a - b); return t[t.length >> 1]' }))
    const changed = await everywhere(bare({ do: `${states}
      const pointing = bench.countChanged(() => bench.hover()); bench.scene.hover(null); bench.play(400)
      const playing = bench.countChanged(() => bench.playCard())
      bench.scene.reset(false)
      return { pointing, playing, dealing: bench.countChanged(() => go(2600, dealt)), all: bench.pixels().length / 4 }` }))
    const least = (what) => Math.round(mean(changed.map((c, i) => (c[what] * frame[i]) / c.all)))
    out.floors = { turning: Math.round(mean(frame)), pointing: least('pointing'), playing: least('playing'), dealing: least('dealing') }
    // The same frames as they are really drawn, but with all the light worked out for free. What is left is what this way of drawing can't avoid.
    const each = async (how) => ({
      turning: await how('const t = bench.time(false, 2500).sort((a, b) => a - b); return t[t.length >> 1]'),
      pointing: await how(pointing), playing: await how('bench.play(300); return bench.playCard().cost'),
      dealing: await how(`${states}; bench.scene.reset(false); return go(2600, dealt)`),
    })
    out.limits = await each(async (act) => total(await everywhere(bare({ look: true, do: act }))))
    save()
    // And with nothing in them at all: only cleared, smoothed and shown.
    out.empty = await each(async (act) => total(await everywhere(drawing(`bench.drawNothing(); ${act}`))))
    save()
    console.log(`  floors           ${JSON.stringify(out.floors)}`)
    console.log(`  with free light  ${JSON.stringify(out.limits)}`)
    console.log(`  with nothing     ${JSON.stringify(out.empty)}`)
  }

  await server.close()
  await browser.close()
}

/**
 * Part of a game between a host, a guest and two computers. Returns what each change of the game took on average: the script
 * that ran in the page of the host, in milliseconds, and the bytes that were sent to the guest. If it is `undrawn`, the host's table stays as it is.
 */
async function playGame(browser, url, broker, size, undrawn = false) {
  const contexts = await Promise.all([1, 2].map(() => browser.newContext({ ...size, reducedMotion: 'reduce' })))
  const [host, guest] = await Promise.all(contexts.map((c) => c.newPage()))
  let bytes = 0
  broker.onMessage((topic, _, length) => (bytes += topic.endsWith('/host') ? 0 : length))
  await host.goto(url)
  await host.fill('#name', 'Ann')
  await host.click('text=Host a game')
  await host.waitForSelector('.roomcode')
  await guest.goto(host.url())
  await guest.fill('#name', 'Ben')
  await guest.click('text=Join the game')
  await host.waitForSelector('.people li:nth-child(2)')
  for (let i = 0; i < 2; i++) await host.click('#bot')
  await host.click('#speed-fast')
  // The other tables are made ready until then.
  await host.waitForTimeout(3000)
  await host.click('#start')
  await guest.waitForSelector('.controls')
  await host.waitForTimeout(3000)
  const session = await contexts[0].newCDPSession(host)
  await session.send('Performance.enable')
  const now = async () => {
    const { metrics } = await session.send('Performance.getMetrics')
    const of = (name) => metrics.find((m) => m.name === name).value * 1000
    const rev = await host.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('durak:host:')))).value.rev)
    return { rev, script: of('ScriptDuration'), bytes }
  }
  if (undrawn) await host.evaluate(() => (window.requestAnimationFrame = () => 1))
  const before = await now()
  // Whoever can does something, the same way in both builds.
  for (const page of [host, guest]) {
    await page.evaluate(() => {
      const find = (sel, test = () => true) => [...document.querySelectorAll(sel)].find(test)
      setInterval(() => {
        const el = find('.keys button[id^=target]') ?? find('[id^=bounce]') ?? find('.keys button', (b) => b.textContent.endsWith('playable')) ?? find('#take') ?? find('#done')
        el?.click()
      }, 150)
    })
  }
  await host.waitForTimeout(20_000)
  const after = await now()
  await Promise.all(contexts.map((c) => c.close()))
  const changes = after.rev - before.rev
  return { script: (after.script - before.script) / changes, bytes: (after.bytes - before.bytes) / changes }
}

const NAMES = {
  form: 'Form', formSlow: 'Form on a slow phone', table: 'Table behind the form', freeze: 'Longest freeze', hosting: 'Hosting',
  painting: 'Painting', picking: "Picking a table that isn't ready", allTables: 'Getting all tables ready',
  turning: 'Looking around', pointing: 'Pointing at a card', playing: 'Playing a card', dealing: 'Dealing', cap: "The fool's cap",
  expert: 'The Expert', page: 'The page', data: 'Data',
}
const value = (r, front) => (front === 'expert' ? r[front]?.each : r[front])
const screens = process.env.SCREENS?.split(',') ?? Object.keys(SCREENS)
const known = process.env.BEFORE ? JSON.parse(readFileSync(process.env.BEFORE)) : {}
const results = {}
const save = () => writeFileSync(process.env.OUT ?? 'node_modules/.fronts/results.json', JSON.stringify(results, null, 2))
for (const screen of screens) {
  results[screen] = { before: known[screen]?.before ?? {}, after: {} }
  for (const [when, root] of [['before', resolve(older)], ['after', resolve('.')]]) {
    console.log(`${screen}, ${when}`)
    // What is known already isn't measured again.
    await measure(root, screen, when === 'after', results[screen][when])
  }
}
for (const screen of screens) {
  const { before, after } = results[screen]
  console.log(`\n${screen}`)
  const best = { free: [], ideal: [] }
  // Each pixel that ends up different is drawn exactly once, for nothing but the price of looking up what is on it. Every frame still has to be shown.
  const { floors, empty } = after
  const ideal = floors && empty && Object.fromEntries(Object.keys(floors).map((f) => [f, Math.round(empty[f] + floors[f] * (1 - empty.turning / floors.turning))]))
  const scores = Object.keys(NAMES).filter((front) => value(after, front) !== undefined).map((front) => {
    const [was, is, floor] = [value(before, front), value(after, front), after.floors?.[front]]
    const scoreFor = (time) => Math.min(1, Math.max(was / time / 5, floor ? floor / time : 0))
    const score = scoreFor(is)
    // Nothing is known about the others, so they could all get full marks.
    const [free, least] = [after.limits, ideal].map((limits) => ({ ...limits, page: after.pageUndrawn }[front])).map((time) => (time ? Math.max(score, scoreFor(time)) : 1))
    best.free.push(free)
    best.ideal.push(least)
    console.log(`${NAMES[front].padEnd(34)} ${String(was).padStart(8)} ${String(is).padStart(8)} ${(was / is).toFixed(1).padStart(6)}x ${String(floor ?? '').padStart(7)} ${(score * 100).toFixed(0).padStart(4)}%${free < 1 ? `   with free light ${(free * 100).toFixed(0)}%, ideally ${(least * 100).toFixed(0)}%` : ''}`)
    return score
  })
  console.log(`${scores.length} of ${Object.keys(NAMES).length} fronts: ${(mean(scores) * 100).toFixed(1)}%, with free light at most ${(mean(best.free) * 100).toFixed(1)}%, ideally at most ${(mean(best.ideal) * 100).toFixed(1)}%`)
  if (after.expertMoves) console.log(`The Expert ${before.expertMoves === after.expertMoves ? 'makes the same moves' : 'MAKES OTHER MOVES'}`)
}
process.exit()
