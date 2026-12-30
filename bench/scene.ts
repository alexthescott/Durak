/**
 * A fixed mid-game position with no network or interface, for timing the renderer alone.
 * Exposes `window.bench`; see run.mjs.
 */
import '@fontsource-variable/podkova'
import { Mesh, MeshBasicMaterial, ShaderLib, Vector3, WebGLRenderer } from 'three'
import type { Color, Object3D, Scene } from 'three'
import type { Card } from '../src/engine/cards'
import type { GameView } from '../src/engine/view'
import { optionsFor } from '../src/engine/view'
import type { ThemeId } from '../src/themes'
import { LARGEST } from '../src/ui/backdrop'
import { Mask } from '../src/ui/patches'
import { LEVELS, SIZE, makeReflections } from '../src/ui/reflections'
import { TableScene } from '../src/ui/table'

// Textures use Math.random. Seeding it makes screenshots of two builds comparable.
let seed = 1
Math.random = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

const view: GameView = {
  trumpCard: 'Hearts12', deck: 20, discard: 6, bout: 5, attacker: 'me', defender: 'b', finished: [],
  players: [['me', 7], ['b', 6], ['c', 4], ['d', 3]].map(([id, cards]) => ({ id: id as string, cards: cards as number, done: false })),
  table: [
    { attack: 'Clubs5', by: 'me', defence: 'Clubs9' },
    { attack: 'Spades9', by: 'c', defence: 'Spades13' },
    { attack: 'Diamonds5', by: 'me' },
    { attack: 'Diamonds13', by: 'd' },
  ],
  hand: ['Clubs2', 'Spades4', 'Diamonds9', 'Spades11', 'Clubs13', 'Hearts3', 'Hearts10'],
}

type Internals = {
  picture: { renderer: WebGLRenderer }
  scene: Scene
  draw(): void
  unveil(wanted: () => boolean): Promise<boolean>
  frame: number
  shadowsStale: boolean
  /** Not in builds from before there was one. */
  showroom?: { preparing: boolean }
}

const bench = {
  scene: null as TableScene | null,
  get inner(): Internals {
    return this.scene as unknown as Internals
  },
  async start(theme: ThemeId): Promise<void> {
    this.scene = new TableScene(document.querySelector('canvas')!)
    seed = 99
    this.scene.setTheme(theme)
    this.scene.update(view, 'me', optionsFor(view, 'me'), null)
    await this.scene.ready()
  },
  /** What three.js makes for things to reflect, one text for each step from smooth to rough. The light is grey, so one colour is enough. */
  reflections(): string[] {
    const renderer = new WebGLRenderer({ canvas: document.createElement('canvas') })
    const room = makeReflections(renderer)
    const gl = renderer.getContext() as WebGL2RenderingContext
    const { __webglTexture: stored } = renderer.properties.get(room) as { __webglTexture: WebGLTexture }
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
    return Array.from({ length: LEVELS }, (_, level) => {
      const width = SIZE >> level
      const grey = new Uint16Array(width * width * 6)
      const pixels = new Uint16Array(width * width * 4)
      for (let side = 0; side < 6; side++) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + side, stored, level)
        gl.readPixels(0, 0, width, width, gl.RGBA, gl.HALF_FLOAT, pixels)
        for (let i = 0; i < width * width; i++) {
          if (pixels[i * 4] !== pixels[i * 4 + 1] || pixels[i * 4] !== pixels[i * 4 + 2]) throw new Error('The room is not grey')
          grey[side * width * width + i] = pixels[i * 4]!
        }
      }
      let text = ''
      for (const byte of new Uint8Array(grey.buffer)) text += String.fromCharCode(byte)
      return btoa(text)
    })
  },
  /** A small picture of a table nobody sits at yet. */
  async picture(theme: ThemeId, width: number, height: number): Promise<string> {
    this.scene = new TableScene(document.querySelector('canvas')!)
    this.scene.setTheme(theme)
    this.scene.showLobby(['me'], 'me')
    await this.scene.ready()
    this.frame(true)
    const small = document.createElement('canvas')
    Object.assign(small, { width, height })
    const ctx = small.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(document.querySelector('canvas')!, 0, 0, width, height)
    return small.toDataURL('image/webp', 0.82)
  },
  /**
   * The table behind the front page, as large as the window, with its cards `side` table units right of the middle on wide
   * screens. Upright, `showing` says how much there is room for. Says as well where the cards and the cap end, as a part of the height.
   */
  async home(side: number, showing: 'all' | 'cap' | 'none'): Promise<{ cards: number; cap: number }> {
    const ends = { cards: 0, cap: 0 }
    this.scene = new TableScene(document.querySelector('canvas')!, true)
    const inner = this.scene as unknown as { spread(): object; cards: Map<string, { corners: Vector3[] }>; cap: Object3D; view: { toScreen(p: Vector3): { y: number } } }
    inner.spread = () => ({ side, size: LARGEST })
    const lowest = (points: Vector3[]) => Math.max(...points.map((p) => inner.view.toScreen(p).y)) / innerHeight
    this.scene.showHome()
    ends.cards = lowest([...inner.cards.values()].flatMap(({ corners }) => corners))
    ends.cap = lowest([new Vector3(0.44, 0.35, inner.cap.position.z + 1.1)])
    if (showing !== 'all') this.scene.titleTop = () => (showing === 'cap' ? ends.cap * innerHeight : 0)
    this.scene.fitHome()
    await this.scene.ready()
    this.halt()
    this.inner.draw()
    this.halt()
    this.finish()
    return ends
  },
  /** People gathering around a table, with the host about to look at the others. */
  async gather(theme: ThemeId): Promise<void> {
    this.scene = new TableScene(document.querySelector('canvas')!)
    this.scene.setTheme(theme)
    this.scene.showLobby(['me'], 'me')
    await this.scene.ready()
    this.frame(true)
    this.finish()
  },
  /** Waits until the other tables are ready. Returns the longest the page was held up meanwhile, in milliseconds. */
  async prepared(): Promise<number> {
    let [longest, last] = [0, performance.now()]
    while (this.inner.showroom?.preparing) {
      await new Promise((r) => setTimeout(r))
      longest = Math.max(longest, performance.now() - last)
      last = performance.now()
    }
    // Whatever is timed next would have to wait for this.
    this.finish()
    return longest
  },
  /** Milliseconds that the page is held up at most after picking another table, and until that is on the screen. */
  async switchTo(theme: ThemeId): Promise<{ held: number; shown: number }> {
    const start = performance.now()
    let [held, last] = [0, start]
    const beat = () => {
      held = Math.max(held, performance.now() - last)
      last = performance.now()
    }
    this.scene!.setTheme(theme)
    let there = false
    void this.scene!.ready().then(() => (there = true))
    while (!there) {
      await new Promise((r) => setTimeout(r))
      beat()
    }
    this.halt()
    this.inner.draw()
    this.halt()
    beat()
    this.finish()
    return { held, shown: performance.now() - start }
  },
  /** Goes around all the tables and back. Says how many pixels are different from the first time, and whether getting them ready showed. */
  async compareSwitched(themes: ThemeId[]): Promise<{ theme: string; different: number }[]> {
    const count = (a: Uint8Array, b: Uint8Array) => {
      let n = 0
      for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((c) => a[i + c] !== b[i + c])) n++
      return n
    }
    await this.gather(themes[0]!)
    const before = this.pixels()
    await this.prepared()
    const out = [{ theme: 'while the others were made ready', different: count(before, this.pixels()) }]
    // The first picture of a table is drawn in strips, unlike the one from before. A gap between them would show what was there, so that has to go.
    this.inner.scene.visible = false
    this.frame(true)
    this.inner.scene.visible = true
    await this.inner.unveil(() => true)
    this.halt()
    out.push({ theme: 'drawn in strips', different: count(before, this.pixels()) })
    const first: Uint8Array[] = []
    for (const theme of themes) {
      await this.switchTo(theme)
      first.push(this.pixels())
    }
    // A game puts the other tables away, and its end brings them back.
    this.scene!.update(view, 'me', optionsFor(view, 'me'), null)
    const over: GameView = { ...view, over: { durak: 'b' } as GameView['over'] }
    this.scene!.update(over, 'me', optionsFor(over, 'me'), null)
    await this.prepared()
    this.scene!.showLobby(['me'], 'me')
    for (const [i, theme] of themes.entries()) {
      await this.switchTo(theme)
      out.push({ theme, different: count(first[i]!, this.pixels()) })
    }
    return out
  },
  /** Waits for the GPU: reading a pixel back can't finish before the drawing has. */
  finish(): void {
    const gl = this.inner.picture.renderer.getContext()
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  },
  halt(): void {
    cancelAnimationFrame(this.inner.frame)
    this.inner.frame = 0
  },
  /** One whole frame. */
  frame(shadows: boolean): void {
    this.halt()
    Object.assign(this.inner, { shadowsStale: shadows, pictureStale: true, lastDrawn: 0 })
    this.inner.draw()
    this.halt()
  },
  /** Milliseconds per frame, each one waited for. */
  time(shadows: boolean, budget: number): number[] {
    for (let i = 0; i < 2; i++) this.frame(shadows)
    this.finish()
    const out: number[] = []
    const end = performance.now() + budget
    while (out.length < 5 || performance.now() < end) {
      const t = performance.now()
      this.frame(shadows)
      this.finish()
      out.push(performance.now() - t)
    }
    return out
  },
  /** Draw calls and triangles for one whole frame, every pass included. */
  count(shadows: boolean): { calls: number; triangles: number } {
    const { info } = this.inner.picture.renderer
    info.autoReset = false
    info.reset()
    this.frame(shadows)
    const { calls, triangles } = info.render
    // Or whatever is timed next would have to wait for this first.
    this.finish()
    info.autoReset = true
    return { calls, triangles }
  },
  /**
   * Plays `ms` of a 60 Hz display on a pretend clock and waits for each frame, so the result does
   * not depend on how fast this machine is. Returns the frames drawn and the time they took.
   */
  play(ms: number, act?: () => void): { drawn: number; cost: number; worst: number } {
    this.halt()
    const { inner } = this
    const { info } = inner.picture.renderer
    const real = performance.now.bind(performance)
    let clock = real() + 1e5
    performance.now = () => clock
    // Settle first: the jump in time finishes anything in flight.
    for (let i = 0; i < 3; i++) (clock += 16.7), inner.draw(), this.halt()
    act?.()
    info.autoReset = false
    let [drawn, cost, worst] = [0, 0, 0]
    for (let t = 0; t < ms; t += 16.7) {
      clock += 16.7
      info.reset()
      const start = real()
      inner.draw()
      if (info.render.calls > 0) {
        this.finish()
        const spent = real() - start
        drawn++
        cost += spent
        worst = Math.max(worst, spent)
      }
      this.halt()
    }
    info.autoReset = true
    performance.now = real
    return { drawn, cost, worst }
  },
  hover(): { drawn: number; cost: number; worst: number } {
    return this.play(250, () => this.scene!.hover('Diamonds9'))
  },
  pixels(): Uint8Array {
    const gl = this.inner.picture.renderer.getContext()
    const out = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out)
    return out
  },
  /**
   * From here on, everything is drawn without working out any light. All that is left is what the same picture can't do without:
   * looking up, once for each pixel, the pictures on a surface, whether it is in the shadow, and what it reflects.
   */
  onlyLookUp(): void {
    const { physical } = ShaderLib
    const start = physical!.fragmentShader.indexOf('#include <lights_physical_fragment>')
    if (start < 0) throw new Error('three.js has changed')
    physical!.fragmentShader = `${physical!.fragmentShader.slice(0, start)}
      #include <lights_physical_fragment>
      vec3 found = vec3(material.diffuseColor * 0.0);
      vec3 totalDiffuse = vec3(0.0), totalSpecular = vec3(0.0);
      #if NUM_SPOT_LIGHT_SHADOWS > 0 && defined(USE_SHADOWMAP)
        vec4 at = vSpotLightCoord[0];
        found += texture(spotShadowMap[0], at.xyz / at.w);
      #endif
      #ifdef USE_ENVMAP
        found += textureLod(envMap, normal, ENVMAP_MAX_LOD).rgb + textureLod(envMap, reflect(normal, normal), roughnessFactor).rgb;
        #ifdef USE_CLEARCOAT
          found += textureLod(envMap, clearcoatNormal, clearcoatRoughness).rgb;
        #endif
      #endif
      found.rg += textureLod(dfgLUT, vec2(roughnessFactor, normal.z), 0.0).rg;
      vec3 outgoingLight = found * diffuseColor.rgb + totalEmissiveRadiance;
      #include <opaque_fragment>
    }`
  },
  /** From now on, frames contain nothing: they are only cleared, smoothed and shown, wherever something would have changed. */
  drawNothing(): void {
    const { scene, picture: { renderer } } = this.inner
    const { render } = renderer
    renderer.render = (what, camera) => {
      // The mask is what clears the parts that change.
      const things = what === (scene as Object3D) ? scene.children.filter((o) => o.visible && !(o instanceof Mask)) : []
      for (const o of things) o.visible = false
      render.call(renderer, what, camera)
      for (const o of things) o.visible = true
    }
  },
  /** Milliseconds for a whole frame with every surface in one plain colour: no light, no shadows, no texture. */
  timeFlat(budget: number): number[] {
    const swapped: [Mesh, Mesh['material']][] = []
    this.inner.scene.traverseVisible((o) => {
      if (!(o instanceof Mesh) || !o.material.color || o.material.transparent) return
      swapped.push([o, o.material])
      o.material = new MeshBasicMaterial({ color: o.material.color as Color, side: o.material.side })
    })
    const out = this.time(false, budget)
    for (const [mesh, material] of swapped) mesh.material = material
    return out
  },
  /** How many pixels end up different, added up over every frame of `play`. No renderer can shade fewer. */
  countChanged(play: () => void): number {
    const { finish } = this
    let before = this.pixels()
    let changed = 0
    this.finish = () => {
      const after = this.pixels()
      for (let i = 0; i < after.length; i += 4) {
        if (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2]) changed++
      }
      before = after
    }
    play()
    this.finish = finish
    return changed
  },
  /** At several points after each kind of change, compares what is on screen with a full redraw. */
  async compareParts(theme: ThemeId): Promise<{ at: string; visible: number; max: number; box: number[] }[]> {
    await this.start(theme)
    this.halt()
    const { inner } = this
    let clock = performance.now() + 1e5
    performance.now = () => clock
    for (let i = 0; i < 4; i++) (clock += 16.7), inner.draw(), this.halt()
    const next: GameView = {
      ...view,
      hand: view.hand.filter((c) => c !== 'Diamonds9'),
      players: view.players.map((p) => (p.id === 'me' ? { ...p, cards: 6 } : p.id === 'c' ? { ...p, cards: 3 } : p)),
      table: [...view.table, { attack: 'Diamonds9', by: 'me' }, { attack: 'Hearts9', by: 'c' }],
    }
    const defending: GameView = { ...next, defender: 'me', attacker: 'b', table: [{ attack: 'Diamonds5', by: 'b' }, { attack: 'Clubs9', by: 'c' }] }
    const over: GameView = {
      ...next, deck: 0, discard: 40, bout: 9, table: [], hand: [], finished: ['me', 'c', 'd'], over: { durak: 'b' },
      players: view.players.map((p) => ({ ...p, cards: p.id === 'b' ? 5 : 0 })),
    }
    const scene = this.scene!
    /** Everything that can change without the view moving, one after the other. */
    const steps: [string, () => void, number[]?][] = [
      ['played', () => scene.update(next, 'me', optionsFor(next, 'me'), null)],
      ['attacked', () => scene.update(defending, 'me', optionsFor(defending, 'me'), null)],
      ['pointed', () => scene.hover('Clubs13')],
      ['chosen', () => scene.update(defending, 'me', optionsFor(defending, 'me'), 'Clubs13')],
      ['swapped', () => {
        const swapped: GameView = { ...defending, trumpCard: 'Hearts2', swap: { by: 'c', took: 'Hearts12' } }
        scene.update(swapped, 'me', optionsFor(swapped, 'me'), null)
      }],
      ['beaten', () => {
        const cards: Card[] = ['Diamonds5', 'Clubs9']
        const beaten: GameView = {
          ...defending, trumpCard: 'Hearts2', bout: 6, table: [], deck: 17, discard: 8, attacker: 'me', defender: 'c',
          hand: [...defending.hand, 'Spades7'], last: { kind: 'beaten', defender: 'me', cards } as GameView['last'],
        }
        scene.update(beaten, 'me', optionsFor(beaten, 'me'), null)
      }],
      // The cap is let go after 700 ms, lands half a second later and bounces twice.
      ['lost', () => scene.update(over, 'me', optionsFor(over, 'me'), null), [400, 880, 1080, 1200, 1400, 1720, 2200]],
    ]
    const out: { at: string; visible: number; max: number; box: number[] }[] = []
    for (const [name, act, times = [120, 240, 400, 1000]] of steps) {
      act()
      for (let t = 40; t <= times.at(-1)!; t += 40) {
        clock += 40
        inner.draw()
        this.halt()
        if (!times.includes(t)) continue
        const part = this.pixels()
        // Same instant again, all of it. Nothing has moved, so only the method differs. The glow is worked out again
        // when your hand has got larger or smaller and lies still, and while the cap moves.
        const glows = ['played', 'beaten'].includes(name) ? t === times.at(-1) : name === 'lost' && t > 700
        Object.assign(inner, { shadowsStale: true, pictureStale: true, ...(glows && { glowStale: true }) })
        inner.draw()
        this.halt()
        const whole = this.pixels()
        let [visible, max] = [0, 0]
        const box = [1e9, 1e9, 0, 0]
        for (let i = 0; i < part.length; i++) {
          const d = Math.abs(part[i]! - whole[i]!)
          if (d > max) max = d
          if (d > 4) {
            visible++
            const x = (i >> 2) % 960
            const y = Math.floor((i >> 2) / 960)
            box[0] = Math.min(box[0]!, x), box[1] = Math.min(box[1]!, y), box[2] = Math.max(box[2]!, x), box[3] = Math.max(box[3]!, y)
          }
        }
        out.push({ at: `${t} ms after ${name}`, visible, max, box })
      }
    }
    return out
  },
  /**
   * Takes the graphics card away and gives it back, as phones do to pages in the background. Says
   * how many pixels are different afterwards.
   */
  async compareRestored(theme: ThemeId): Promise<number> {
    await this.start(theme)
    this.halt()
    const { inner } = this
    const real = performance.now.bind(performance)
    let clock = real() + 1e5
    performance.now = () => clock
    const settle = () => {
      for (let i = 0; i < 4; i++) (clock += 1000), inner.draw(), this.halt()
      Object.assign(inner, { pictureStale: true })
      inner.draw()
      this.halt()
      return this.pixels()
    }
    const before = settle()
    const canvas = document.querySelector('canvas')!
    const happens = (type: string) => new Promise((r) => canvas.addEventListener(type, r, { once: true }))
    const card = inner.picture.renderer.getContext().getExtension('WEBGL_lose_context')!
    const lost = happens('webglcontextlost')
    card.loseContext()
    await lost
    const restored = happens('webglcontextrestored')
    // The browser refuses until it has finished telling everyone about the loss.
    setTimeout(() => card.restoreContext(), 50)
    await restored
    performance.now = real
    await this.scene!.ready()
    performance.now = () => clock
    const after = settle()
    let different = 0
    for (let i = 0; i < before.length; i += 4) {
      if ([0, 1, 2].some((c) => Math.abs(before[i + c]! - after[i + c]!) > 4)) different++
    }
    return different
  },
  /** Plays a card from the hand to the table. */
  playCard(): { drawn: number; cost: number; worst: number } {
    const next: GameView = {
      ...view,
      hand: view.hand.filter((c) => c !== 'Diamonds9'),
      players: view.players.map((p) => (p.id === 'me' ? { ...p, cards: 6 } : p)),
      table: [...view.table, { attack: 'Diamonds9', by: 'me' }],
    }
    return this.play(500, () => this.scene!.update(next, 'me', optionsFor(next, 'me'), null))
  },
}
export type Bench = typeof bench
;(window as unknown as { bench: Bench }).bench = bench
void document.fonts.load('700 80px "Podkova Variable"').then(() => document.body.setAttribute('ready', ''))
