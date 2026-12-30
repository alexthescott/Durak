import { Box2, Box3, Group, InstancedMesh, LessDepth, Mesh, MeshBasicMaterial, Raycaster, Scene, Vector2, Vector3 } from 'three'
import type { MeshPhysicalMaterial } from 'three'
import { suitOf } from '../engine/cards'
import type { Card } from '../engine/cards'
import type { GameView, Options } from '../engine/view'
import { THEME_IDS } from '../themes'
import type { DeckId, ThemeId } from '../themes'
import { spreadBeside } from './backdrop'
import { FOV, TableCamera } from './camera'
import { DESIGNS, backTexture, faceTexture } from './decks'
import type { BackId } from './decks'
import { Lights } from './furniture'
import type { Furniture } from './furniture'
import { FACE_UP, Layout, MAX_FAN, spin } from './layout'
import type { HandSlot, Screen, Spot } from './layout'
import { backMaterial, frontMaterial } from './materials'
import { CARD_H, CARD_T, CARD_W, cardBodyGeometry, cardFrontGeometry, foolsCap, outlineGeometry } from './models'
import { patchAround, sharedBy } from './patches'
import type { Outline, Patch } from './patches'
import { Picture } from './picture'
import { SETTINGS } from './settings'
import type { Setting } from './settings'
import { Showroom } from './showroom'
import type { Look } from './showroom'

interface CardMesh {
  /** The printed front, and the position of the whole card. Backs and sides are drawn all together. */
  mesh: Mesh
  front: MeshPhysicalMaterial | null
  /** What is printed on it, if that is known. */
  face: Card | null
  from: Spot
  to: Spot
  start: number
  duration: number
  arc: number
  /** Removed once it arrives. */
  leaving?: boolean
  /** In its final place, with nothing left to update. */
  settled: boolean
  /** Held up to the camera: no visible sides, and no shadow. */
  held: boolean
  /** Where its corners are now, and the box around them. */
  corners: Vector3[]
  box: Box3
}

/** A card being dragged out of your hand. */
interface Drag {
  card: Card
  /** From the pointer to the middle of the card, so it doesn't jump. */
  grip: Screen
  /** Where the middle of the card is. */
  at: Screen
  /** The attack it would beat if it were let go now. */
  over: Card | null
  /** Let go and played, but the game hasn't answered yet. It lies where it was dropped until then. */
  played: boolean
}

/** A press that moves further than this, in CSS pixels, drags the card. */
const DRAG_FROM = 6
/** How long a dropped card waits for the game to answer before it goes back to your hand. */
const ANSWER_WITHIN = 1500
/** Moving cards are redrawn once they have moved this many CSS pixels. Less can't be seen. */
const VISIBLE_STEP = 0.33
const MAX_CARDS = 64
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].map((y) => new Vector3((x * CARD_W) / 2, (y * CARD_H) / 2, 0)))
/** Anything lower than this, like cards in play, can be anywhere on the table. */
const LOW = 0.06
/** The same at the edge of the table, because of its rim. */
const RIM = 0.35

/** How far the horns of the fool's cap reach up, and away from the camera, at full size. */
const HORN_UP = 1.5
const HORN_BACK = 0.75

const cornersIn = ({ min, max }: Box3): Vector3[] =>
  [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new Vector3(x, y, z))))
const cornersOf = (card: Mesh): Vector3[] => CORNERS.map((c) => c.clone().applyMatrix4(card.matrixWorld))
const easeOut = (t: number) => 1 - (1 - t) ** 3

export class TableScene {
  onHand: (card: Card) => void = () => {}
  onTarget: (card: Card) => void = () => {}
  /** The pointer is over a card in your hand. */
  onPoint: () => void = () => {}
  /** A card from your hand was dropped on the table, maybe on an attack it beats. Returns whether that played it. */
  onDrop: (card: Card, onto: Card | null) => boolean = () => false
  /** Fires when what is on the table changed, so labels need rebuilding. */
  onLayout: () => void = () => {}
  /** Fires when only the view moved, so labels need to follow. */
  onView: () => void = () => {}
  /** Where the title of the front page begins, in pixels from the top. On upright screens it is below the cap and the cards. */
  titleTop: () => number = () => Infinity

  /** Where the cards on the front page lie if the form is beside them. */
  private spread = spreadBeside
  private picture: Picture
  private scene = new Scene()
  private layout = new Layout(FOV)
  private view: TableCamera
  private touch = matchMedia('(pointer: coarse)')
  /** All shadows must be redrawn, not only those of cards that moved. */
  private shadowsStale = true
  /** The parts of the lamp's view in which cards moved, from 0 to 1. */
  private shadowsMoved: Box2[] = []
  /** The view or the furniture has changed, so the whole picture must be redrawn. */
  private pictureStale = true
  /** Otherwise, the parts of the screen that must be. */
  private changed: Patch[] = []
  /** The view or the furniture changed. Cards passing the lamp may glint, but mustn't glow. */
  private glowStale = true
  /** Otherwise, the part of the screen in which anything changed since the glow was last worked out. */
  private glowMissed = new Box2()
  /** How many cards were held up in front of what glows when that was last worked out. */
  private glowBehind = 0
  private frontGeometry = cardFrontGeometry()
  /** The table that is wanted. Until it is ready, the one before it stays. */
  private theme: ThemeId = 'classic'
  /** The table that is there. */
  private shown: ThemeId = 'classic'
  private setting: Setting = SETTINGS.classic
  private back: BackId = this.setting.back
  /** The cards that are wanted, likewise. */
  private deck: BackId = this.back
  private bodies = new InstancedMesh(cardBodyGeometry(), backMaterial(this.back), MAX_CARDS)
  private cards = new Map<string, CardMesh>()
  private outlines: Mesh[] = []
  /** Table, floor and everything lying about; replaced whole when the theme changes. */
  private furniture = new Group()
  private furnishedFor = ''
  /** There is nothing to draw yet that belongs here: the first table is still on its way, or the one for another part of the game. */
  private waiting = true
  /** A picture of the front page takes the place of the canvas. */
  private resting = false
  /** Whatever it takes to draw cards is on the graphics card, or on its way there. */
  private cardsReady = false
  private fetching: Promise<void> | undefined
  /** The table that is wanted is ready, and is being brought in. */
  private entering = false
  /** How often the graphics card has been taken away. */
  private losses = 0
  /** A table that somebody is likely to sit down at next. */
  private likely: ThemeId | undefined
  private showroom: Showroom
  /** The room taken up by what stands on the table. */
  private standing: Box3[] = []
  /** Whether a place is on the table and clear of its rim. */
  private flatAt: Furniture['flat'] = () => false
  private lights = new Lights(this.scene)
  private cap: Group = foolsCap()
  /** The corners of the box around the cap, as it stands by itself. */
  private capCorners: Vector3[]
  private capDrop: { start: number } | null = null
  private frame = 0
  /** The cards that move in this frame, and what has them redrawn. */
  private moving = new Map<CardMesh, () => void>()
  private viewTurned = false
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

  private game: GameView | null = null
  private me = ''
  private options: Options | null = null
  private selected: Card | null = null
  /** Whether the player wants to see which cards can be played. */
  private highlight = true
  private hovered: Card | null = null
  private hoveredBy: 'pointer' | 'keys' = 'pointer'
  /** The attack that the keyboard is about to beat. Null marks none of them, and undefined all that can be beaten. */
  private aimed: Card | null | undefined
  private handSlots: HandSlot[] = []
  private drag: Drag | null = null

  /** `closeUp` says whether it begins with the front page, and `pictured` whether there is a picture of that, so that it needn't be drawn. */
  constructor(private canvas: HTMLCanvasElement, closeUp = false, private pictured: () => boolean = () => false) {
    this.capCorners = cornersIn(new Box3().setFromObject(this.cap))
    this.cap.visible = false
    this.bodies.frustumCulled = false
    this.bodies.castShadow = this.bodies.receiveShadow = true
    // Before the fronts. Where two of them touch, the one on top is drawn first and stays.
    this.bodies.renderOrder = -0.5
    ;(this.bodies.material as MeshPhysicalMaterial).depthFunc = LessDepth
    this.scene.add(this.furniture, this.cap, this.bodies)

    // Ours first: a press on a card must switch the controls off before they see it.
    this.listen()
    this.view = new TableCamera(canvas, this.layout)
    this.view.closeUp = closeUp
    this.view.controls.enableDamping = !this.reduceMotion.matches
    this.view.controls.addEventListener('change', () => {
      this.viewTurned = true
      this.wake()
    })

    this.picture = new Picture(canvas, this.scene, this.view.camera, this.lights.lamp, !this.touch.matches)
    this.showroom = new Showroom(this.picture)
    this.applyLight()
    canvas.addEventListener('webglcontextrestored', () => this.restore())
    document.addEventListener('visibilitychange', () => {
      this.repaint()
      this.prepareTables()
    })

    new ResizeObserver(() => {
      this.resize()
      // Resizing wipes the canvas. Drawing before the browser shows it avoids a flash of nothing.
      cancelAnimationFrame(this.frame)
      this.draw()
    }).observe(canvas.parentElement!)
    this.watchSharpness()
    this.resize()
  }

  /** Moving to another screen can change how fine its pixels are, without changing the size. */
  private watchSharpness(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
      this.resize()
      this.watchSharpness()
    }, { once: true })
  }

  private applyLight(): void {
    this.picture.renderer.toneMappingExposure = this.setting.exposure
    this.lights.apply(this.setting)
  }

  setTheme(theme: ThemeId, deck: DeckId = 'match'): void {
    this.deck = deck === 'match' ? SETTINGS[theme].back : deck
    const other = theme !== this.theme
    this.theme = theme
    // The cards change together with the table.
    if (theme === this.shown || this.waiting) this.setBack(this.deck)
    // Nobody sees it before they leave the front page.
    if (!other || this.resting) return
    if (this.showroom.has(this.look)) this.enter()
    else void this.fetchTable()
  }

  /** What should be there now. */
  private get look(): Look {
    return [this.theme, this.layout.portrait, this.view.closeUp]
  }

  /** Resolves once everything that is wanted can be drawn. */
  async ready(): Promise<void> {
    while (this.fetching) await this.fetching
  }

  /** Gets the table that is wanted without holding up the page, and then brings it in. */
  private fetchTable(): Promise<void> {
    return (this.fetching ??= (async () => {
      while (!this.resting) {
        const { look } = this
        const key = [...look, this.losses].join()
        const wanted = () => [...this.look, this.losses].join() === key
        if (!(await this.showroom.fetch(look, wanted))) continue
        this.enter()
        if (await this.unveil(wanted)) break
      }
      this.fetching = undefined
      this.wake()
      this.prepareTables()
    })().catch((err: unknown) => {
      this.fetching = undefined
      console.error(err)
    }))
  }

  /** Draws a table for the first time. Whatever changes meanwhile is drawn after it. */
  private async unveil(wanted: () => boolean): Promise<boolean> {
    this.waiting = true
    this.arrange()
    this.placeBodies()
    this.changed = []
    this.shadowsMoved = []
    this.shadowsStale = this.pictureStale = this.viewTurned = false
    const glow = this.glows ? 'fresh' : 'none'
    this.noteGlow(glow)
    const done = await this.picture.paintInTurns(glow, wanted)
    this.waiting = false
    if (done) this.onView()
    else this.pictureStale = this.shadowsStale = this.glowStale = true
    return done
  }

  /** The table that is wanted is ready. */
  private enter(): void {
    this.shown = this.theme
    this.setting = SETTINGS[this.theme]
    this.waiting = false
    this.setBack(this.deck)
    this.applyLight()
    this.entering = true
    this.resize()
    this.entering = false
    // The front page needs none of the others.
    if (this.view.closeUp) this.showroom.putAway(this.furniture.children)
  }

  private setBack(back: BackId): void {
    if (back === this.back) return
    this.back = back
    // A new material would have to be compiled.
    const material = this.bodies.material as MeshPhysicalMaterial
    material.map?.dispose()
    material.map = backTexture(back)
    // The cards of a finished game are still lying there.
    for (const { face, front } of this.cards.values()) if (face && front) front.map = faceTexture(face, back)
    this.repaint()
  }

  /** Brings in the table and its surroundings, unless they are already right. */
  private furnish(): void {
    const { portrait } = this.layout
    const { closeUp } = this.view
    const rested = this.resting
    this.resting = closeUp && this.pictured()
    if (this.resting) {
      this.canvas.style.visibility = 'hidden'
      this.waiting = false
      return
    }
    const look: Look = [this.shown, portrait, closeUp]
    const key = look.join()
    if (key === this.furnishedFor && !(rested && this.shown !== this.theme)) return
    // Turning a phone can't wait. Anything else can, with nothing changing until then.
    const turned = !this.waiting && !rested && this.furnishedFor === [this.shown, !portrait, closeUp].join()
    if (!turned && !this.entering) {
      this.waiting = true
      void this.fetchTable()
      return
    }
    this.waiting = false
    this.furnishedFor = key
    const { objects, standing, flat } = this.showroom.get(look)
    this.flatAt = flat
    this.furniture.clear()
    this.furniture.add(...objects)
    this.standing = standing
  }

  /** Between games the host may pick any of the tables, so they are all made ready, the likeliest first. */
  private prepareTables(): void {
    void this.showroom.prepare(() => {
      const { portrait } = this.layout
      if (this.layout.bare || document.hidden || this.waiting) return []
      if (this.view.closeUp) return this.likely ? [[this.likely, portrait, false]] : []
      return this.game && !this.game.over ? [] : THEME_IDS.map((theme) => [theme, portrait, false] as const)
    }).then(() => this.prepareCards())
  }

  /** Behind a picture of the front page nothing has been drawn yet, and the next table needs more than its furniture. */
  private async prepareCards(): Promise<void> {
    // After that table and not beside it, so that neither has to wait for what the other one has compiled.
    if (!this.resting || !this.likely || this.cardsReady || !this.showroom.has([this.likely, this.layout.portrait, false])) return
    this.cardsReady = true
    const [card] = this.cards.values()
    await this.picture.load([this.bodies, this.cap, ...(card ? [card.mesh] : [])], () => this.resting)
  }

  /** Says which table comes after the front page, if it isn't left for a room of someone else. */
  expect(theme: ThemeId): void {
    this.likely = theme
    this.prepareTables()
  }

  // --- What to show ---------------------------------------------------------------------------

  /** A decorative table behind the front page. */
  showHome(): void {
    this.clear()
    this.layout.setSeats([], '')
    this.view.closeUp = true
    this.view.controls.enabled = false
    this.resize()
    this.showroom.putAway(this.furniture.children)
    this.prepareTables()
  }

  /** Lays the front page again, after its form has moved. */
  fitHome(): void {
    if (!this.view.closeUp) return
    // On short phones, how much of the picture there is room for depends on the form.
    this.furnish()
    this.layHome()
    this.redraw()
  }

  private layHome(): void {
    const spread: Card[] = ['Spades12', 'Hearts13', 'Clubs11', 'Diamonds14']
    const { portrait, width, height, top } = this.layout
    let [side, size, down] = [0, 1, 0]
    if (!portrait) {
      ;({ side, size } = this.spread(width, height))
    } else if (top) {
      // Only as far down as keeps the top of the cap clear of the clock. Short phones have no room to spare above the form.
      const at = (z: number) => this.view.toScreen(new Vector3(0, 1, z)).y
      down = Math.max(0, (top + 16 - at(-5.5)) / (at(-4.5) - at(-5.5)))
    }
    // With next to no room, a plain cloth looks better than cards behind the form.
    const fits = size > 0.5
    spread.forEach((card, i) => {
      if (!fits) return this.drop(card)
      const a = (1.5 - i) * 0.24
      this.put(card, card, {
        pos: new Vector3(side + (i - 1.5) * 0.73 * size, CARD_T * (i + 1), (portrait ? -2.95 + down : 0.9) + Math.abs(i - 1.5) * 0.12),
        quat: spin(FACE_UP, a),
        scale: size,
      })
    })
    this.cap.position.set(side, 0, portrait ? -4.75 + down : 0.9 - 2 * size)
    this.cap.rotation.y = 0.4
    this.cap.scale.setScalar(portrait ? 0.85 : size / 1.3)
    this.cap.visible = fits
    this.capDrop = null
    if (!portrait) return
    // The form stands at the bottom, so on short screens its title comes up to the cards. The cap has room for longer.
    // Its letters begin a few pixels below the top of their box.
    const title = this.titleTop() + 4
    const reaches = (points: Vector3[]) => points.some((p) => this.view.toScreen(p).y > title)
    if (spread.some((card) => reaches(this.cards.get(card)!.corners))) for (const card of spread) this.drop(card)
    // Its lowest bell.
    this.cap.visible = !reaches([new Vector3(0.44, 0.35, this.cap.position.z + 1.1)])
  }

  /** People gathering around a closed deck. */
  showLobby(ids: string[], me: string): void {
    if (this.game || this.view.closeUp) this.clear()
    this.leaveCloseUp()
    this.layout.setSeats(ids, me)
    for (let i = 0; i < 40; i++) if (!this.cards.has(`deck:${i}`)) this.put(`deck:${i}`, null, this.layout.lobbyDeckSpot(i))
    this.redraw()
    this.prepareTables()
  }

  /** Takes everything off the table, to go to or from the lesson or between its positions. */
  reset(bare: boolean): void {
    this.clear()
    if (bare === this.layout.bare) return
    this.layout.bare = bare
    this.resize()
  }

  /** `deal` says whether a new game may begin with the cards being dealt, `highlight` whether to show what can be played. */
  update(game: GameView, me: string, options: Options, selected: Card | null, deal = true, highlight = true): void {
    const before = this.game
    // Someone who was away for a whole game goes straight from one ending to the next.
    const fresh = !before || game.bout < before.bout || (before.over !== undefined && before.over.durak !== game.over?.durak)
    if (fresh) this.clear()
    this.leaveCloseUp()
    this.me = me
    this.layout.setSeats(game.players.map((p) => p.id), me)
    this.game = game
    // Nobody can pick another table until this is over.
    if (game.over) this.prepareTables()
    else if (fresh) this.showroom.putAway(this.furniture.children)
    this.options = options
    this.selected = selected
    this.highlight = highlight
    if (this.hovered && !game.hand.includes(this.hovered)) this.hovered = null
    if (this.drag && (game.over || !game.hand.includes(this.drag.card))) this.drag = null

    const dealing = deal && fresh && game.bout === 1 && game.table.length === 0 && !game.over
    if (before && !fresh && game.bout > before.bout) this.sweep(game, before)
    if (before && !fresh && game.trumpCard !== before.trumpCard) this.handTrump(game, before)
    this.place(fresh && !dealing, dealing, before !== null && !fresh && game.bout > before.bout)

    if (game.over?.durak && !this.cap.visible) {
      this.cap.visible = true
      this.poseCap(-1)
      this.capDrop = { start: performance.now() + 700 }
    }
    this.onLayout()
    this.wake()
  }

  /** The card that is lifted, by whichever of the pointer and the keyboard was used last. */
  get lifted(): Card | null {
    return this.hovered
  }

  /** Lifts a card that is pointed at or has keyboard focus. Neither of the two puts down what the other lifted. */
  hover(card: Card | null, by: 'pointer' | 'keys' = 'pointer'): void {
    if (!card && this.hoveredBy !== by) return
    this.hoveredBy = by
    if (card === this.hovered) return
    this.hovered = card
    if (this.game) this.place(false, false, false)
    this.wake()
  }

  /** Marks only the attack that the keyboard has reached, out of those the chosen card can beat. */
  aim(target?: Card | null): void {
    if (target === this.aimed) return
    this.aimed = target
    if (this.game) this.shade()
    this.wake()
  }

  /** Where a player's name goes, in CSS pixels. */
  seatOnScreen(id: string): Screen | null {
    const spot = this.layout.nameSpot(id)
    return spot && this.view.toScreen(spot)
  }

  deckOnScreen(): Screen {
    return this.view.toScreen(this.layout.deckLabelSpot())
  }

  private leaveCloseUp(): void {
    if (!this.view.closeUp) return
    this.view.closeUp = false
    this.view.controls.enabled = true
    this.resize()
  }

  private resize(): void {
    const parent = this.canvas.parentElement!
    const box = parent.getBoundingClientRect()
    const { paddingTop, paddingBottom } = getComputedStyle(parent)
    this.layout.resize(box.width, box.height, parseFloat(paddingTop), parseFloat(paddingBottom))
    const { width, height } = this.layout
    this.picture.resize(width, height)
    this.glowStale = true
    this.view.reset()
    this.furnish()
    this.settle()
    this.redraw()
  }

  /** Puts everything straight where it belongs at this size. */
  private settle(): void {
    if (this.view.closeUp) return this.layHome()
    if (this.game) {
      this.place(true, false, false)
      if (this.cap.visible && !this.capDrop) this.poseCap(Infinity)
      return
    }
    for (let i = 0; this.cards.has(`deck:${i}`); i++) this.put(`deck:${i}`, null, this.layout.lobbyDeckSpot(i))
  }

  // --- Moving cards ---------------------------------------------------------------------------

  private clear(): void {
    for (const key of [...this.cards.keys()]) this.drop(key)
    for (const o of this.outlines) o.visible = false
    this.game = null
    this.cap.visible = false
    this.shadowsStale = this.pictureStale = this.glowStale = true
    this.capDrop = null
    this.hovered = null
    this.drag = null
    this.handSlots = []
  }

  private drop(key: string): void {
    const c = this.cards.get(key)
    if (!c) return
    this.touchUp(c)
    this.scene.remove(c.mesh)
    c.front?.dispose()
    this.cards.delete(key)
  }

  private rename(from: string, to: string): void {
    const c = this.cards.get(from)
    if (!c) return
    this.drop(to)
    this.cards.delete(from)
    this.cards.set(to, c)
  }

  /** Puts a card straight into place. */
  private put(key: string, face: Card | null, spot: Spot): CardMesh {
    this.drop(key)
    // Nobody can see the front of a card whose face isn't known, so it doesn't get one.
    const front = face && frontMaterial(face, this.back)
    const mesh = new Mesh(this.frontGeometry, front ?? undefined)
    mesh.visible = front !== null
    // It is only ever moved by `pose`.
    mesh.matrixAutoUpdate = false
    this.scene.add(mesh)
    const card: CardMesh = {
      mesh, front, face, from: spot, to: spot, start: 0, duration: 0, arc: 0, settled: false, held: false, corners: [], box: new Box3(),
    }
    this.cards.set(key, card)
    this.pose(card, 1)
    card.settled = false
    this.touchUp(card)
    return card
  }

  private send(card: CardMesh, spot: Spot, delay: number, duration = 420): void {
    const same =
      Boolean(card.to.inHand) === Boolean(spot.inHand) && card.to.pos.distanceTo(spot.pos) < 1e-4 && card.to.quat.angleTo(spot.quat) < 1e-3 && card.to.scale === spot.scale
    if (same) return
    const { mesh } = card
    const sliding = Boolean(card.to.inHand && spot.inHand)
    card.from = { pos: mesh.position.clone(), quat: mesh.quaternion.clone(), scale: mesh.scale.x, inHand: sliding }
    if (sliding) {
      this.view.camera.worldToLocal(card.from.pos)
      card.from.quat.premultiply(this.view.camera.quaternion.clone().invert())
    }
    card.to = spot
    card.settled = false
    card.start = performance.now() + delay
    card.duration = this.reduceMotion.matches ? 0 : sliding ? 160 : duration
    card.arc = sliding ? 0 : Math.min(1.1, card.from.pos.distanceTo(this.inWorld(spot).pos) * 0.16)
  }

  private inWorld(spot: Spot): Spot {
    if (!spot.inHand) return spot
    return {
      ...spot,
      pos: this.view.camera.localToWorld(spot.pos.clone()),
      quat: this.view.camera.quaternion.clone().multiply(spot.quat),
    }
  }

  private pose(card: CardMesh, t: number): void {
    const { mesh } = card
    const from = this.inWorld(card.from)
    const to = this.inWorld(card.to)
    const e = easeOut(t)
    mesh.position.lerpVectors(from.pos, to.pos, e)
    mesh.position.y += Math.sin(Math.PI * e) * card.arc
    mesh.quaternion.slerpQuaternions(from.quat, to.quat, e)
    mesh.scale.setScalar(from.scale + (to.scale - from.scale) * e)
    // Cards held up to the camera would throw giant shadows on the table.
    card.held = Boolean(to.inHand && (from.inHand || t > 0.5))
    mesh.receiveShadow = !card.held
    // Held cards overlap everything and shade cheaply, so they go first.
    mesh.renderOrder = card.held ? -1 : 0
    this.follow(card)
  }

  /** Works out where the corners of a card are, once it has moved. */
  private follow(card: CardMesh): void {
    const { mesh } = card
    mesh.updateMatrix()
    // It lies in nothing but the scene, which is never moved.
    mesh.matrixWorld.copy(mesh.matrix)
    card.corners = cornersOf(mesh)
    card.box.setFromPoints(card.corners)
  }

  /** Moves a card to where it is `t` of the way, unless nobody could see the difference to when it was last drawn. Returns whether it did. */
  private advance(card: CardMesh, t: number): boolean {
    const { mesh, held, corners } = card
    const { position, quaternion, scale } = mesh.clone(false)
    this.pose(card, t)
    const shows = held !== card.held || card.corners.some((c, i) => {
      const [a, b] = [this.view.toScreen(c), this.view.toScreen(corners[i]!)]
      return Math.hypot(a.x - b.x, a.y - b.y) >= VISIBLE_STEP
    })
    if (shows) return true
    mesh.position.copy(position)
    mesh.quaternion.copy(quaternion)
    mesh.scale.copy(scale)
    card.held = held
    this.follow(card)
    return false
  }

  /**
   * Copies every card's position into the one mesh that draws all the backs and sides. The nearest come first, because
   * otherwise every card in the deck would be painted only for the next one to cover it.
   */
  private placeBodies(): void {
    const ahead = this.view.camera.getWorldDirection(new Vector3())
    const lying = [...this.cards.values()].filter(({ held }) => !held).map(({ mesh }) => ({ mesh, away: mesh.position.dot(ahead) }))
    let n = 0
    for (const { mesh } of lying.sort((a, b) => a.away - b.away).slice(0, MAX_CARDS)) this.bodies.setMatrixAt(n++, mesh.matrixWorld)
    this.bodies.count = n
    this.bodies.instanceMatrix.needsUpdate = true
  }

  /** Has the next frame redraw a card and its shadow where they are now. */
  private touchUp(card: CardMesh): void {
    this.touchUpAt(card.corners, !card.held, card)
  }

  /** The same for the fool's cap. */
  private touchCap(): void {
    if (this.cap.visible) this.touchUpAt(this.capNow(), true)
  }

  private capNow(): Vector3[] {
    this.cap.updateMatrixWorld()
    return this.capCorners.map((c) => c.clone().applyMatrix4(this.cap.matrixWorld))
  }

  /** Has the next frame redraw what lies between `corners`, and maybe its shadow. The two are separate because a card in flight can be a long way from its shadow. */
  private touchUpAt(corners: Vector3[], shadow: boolean, card?: CardMesh, same: Outline | null = null): void {
    if (shadow && !this.shadowsStale) this.shadowsMoved.push(this.picture.underLamp(corners))
    // Everything will be redrawn anyway.
    if (this.pictureStale) return
    this.changed.push(this.patchOf(corners, 3))
    if (!shadow) return
    const { floor, top } = this.shadowOf(corners, card)
    const patch: Patch = this.patchOf([...floor, ...this.fall(corners, top)], this.softEdgeAt(corners))
    if (same) patch.same = same
    this.changed.push(patch)
  }

  /** Follows the lamplight past the corners, from the tallest thing below them down to the cloth. */
  private shadowOf(corners: Vector3[], card?: CardMesh): { floor: Vector3[]; top: number } {
    const floor = this.fall(corners, 0)
    return { floor, top: this.heightUnder(floor, new Box3().setFromPoints([...floor, ...corners]), card) }
  }

  private softEdgeAt([corner]: Vector3[]): number {
    return 2 + this.lights.softEdge * this.pixelsPerUnit(corner!)
  }

  /**
   * The part of the screen that a card on its way from `before` keeps in the dark. From one frame to the next, that is most
   * of its shadow, and there is no need to draw any of it again.
   */
  private stillShaded(before: Vector3[], card: CardMesh): Outline | null {
    const shapes: Vector2[][] = []
    for (const corners of [before, card.corners]) {
      const { floor, top } = this.shadowOf(corners, card)
      // Something might reach as high as the card itself, and then not all of it is in the shadow.
      if (corners.some(({ y }) => y <= top)) return null
      // What lies in the shadow at both heights does at any height in between as well.
      shapes.push(this.flat(floor), this.flat(this.fall(corners, top)))
    }
    return sharedBy(shapes, Math.max(this.softEdgeAt(before), this.softEdgeAt(card.corners)))
  }

  /**
   * How high the things reach that a shadow might fall on, between `card` and where its light ends up on the table.
   * Cards that move as well are redrawn anyway, with whatever falls on them.
   */
  private heightUnder(floor: Vector3[], shadow: Box3, card?: CardMesh): number {
    let top = floor.every(({ x, z }) => this.flatAt(x, z)) ? LOW : RIM
    const reach = (box: Box3) => {
      const beside = box.min.x > shadow.max.x || box.max.x < shadow.min.x || box.min.z > shadow.max.z || box.max.z < shadow.min.z
      if (!beside) top = Math.max(top, box.max.y)
    }
    this.standing.forEach(reach)
    if (card && this.cap.visible) reach(new Box3().setFromPoints(this.capNow()))
    for (const other of this.cards.values()) if (other !== card && !other.held && !this.moving.has(other) && other.box.max.y > top) reach(other.box)
    return top
  }

  /**
   * Where the lamplight that passes `corners` ends up at height `y`, or the corners themselves if they are lower. A card in
   * flight can be a long way from its shadow.
   */
  private fall(corners: Vector3[], y: number): Vector3[] {
    const { position: lamp } = this.lights.lamp
    return corners.map((c) => (c.y <= y ? c : c.clone().sub(lamp).multiplyScalar((lamp.y - y) / Math.max(1, lamp.y - c.y)).add(lamp)))
  }

  /** The part of the screen that `points` cover, and `margin` pixels more. */
  private patchOf(points: Vector3[], margin: number): Patch {
    return patchAround(this.flat(points), margin)
  }

  /** Where `points` are on the screen, from the bottom left. */
  private flat(points: Vector3[]): Vector2[] {
    return points.map((p) => {
      const { x, y } = this.view.toScreen(p)
      return new Vector2(x, this.layout.height - y)
    })
  }

  /** How many CSS pixels one table unit takes up at `place`. */
  private pixelsPerUnit(place: Vector3): number {
    return this.layout.height / (2 * Math.tan((FOV * Math.PI) / 360) * this.view.camera.position.distanceTo(place))
  }

  /** Hands the cards of a finished bout to the discard pile or to whoever took them. */
  private sweep(game: GameView, before: GameView): void {
    const { last } = game
    if (!last || (last.kind === 'taken' && last.defender === this.me)) return
    last.cards.forEach((card, i) => {
      if (!this.cards.has(card)) {
        // The deciding card can end the bout before anyone sees it on the table.
        const from = this.originFor(last.defender)
        this.put(card, card, from)
      }
      if (last.kind === 'beaten') this.rename(card, `discard:${before.discard + i}`)
      else {
        const slot = before.players.find((p) => p.id === last.defender)!.cards + i
        this.rename(card, slot < MAX_FAN ? `seat:${last.defender}:${slot}` : `gone:${card}`)
        const moved = this.cards.get(`gone:${card}`)
        if (moved) {
          this.send(moved, this.layout.seatSpot(last.defender, MAX_FAN - 1, MAX_FAN), 0)
          moved.leaving = true
        }
      }
    })
  }

  /** Someone traded for the trump card. It goes to their hand; `place` brings the two out of it. */
  private handTrump(game: GameView, before: GameView): void {
    const by = game.swap?.by
    if (!by || by === this.me) return
    const key = `gone:${before.trumpCard}`
    this.rename(before.trumpCard, key)
    const card = this.cards.get(key)
    if (!card) return
    this.send(card, this.originFor(by), 0)
    card.leaving = true
  }

  private originFor(id: string): Spot {
    if (id === this.me) return this.hand(['Spades2']).spots[0]!
    const count = this.game?.players.find((p) => p.id === id)?.cards ?? 1
    return this.layout.seatSpot(id, Math.floor(Math.min(count, MAX_FAN) / 2), count)
  }

  private hand(cards: readonly Card[]): ReturnType<Layout['hand']> {
    const lift = (card: Card) => (card === this.selected ? 0.24 : card === this.hovered ? 0.15 : 0)
    return this.layout.hand(cards, suitOf(this.game!.trumpCard), lift)
  }

  /** Works out where every card should be and sends each one there. */
  private place(instantly: boolean, dealing: boolean, newBout: boolean): void {
    const game = this.game!
    const want = new Map<string, { face: Card | null; spot: Spot; origin?: Spot; seat?: string }>()
    const deckTop = this.layout.deckSpot(Math.max(0, game.deck - 1))

    for (let i = 0; i < game.deck - 1; i++) want.set(`deck:${i}`, { face: null, spot: this.layout.deckSpot(i) })
    if (game.deck > 0) {
      // Only a card that was just traded in is ever missing here, and it comes from a hand.
      const origin = game.swap && this.originFor(game.swap.by)
      want.set(game.trumpCard, { face: game.trumpCard, spot: this.layout.trumpSpot(), ...(origin && { origin }) })
    }
    for (let i = 0; i < game.discard; i++) want.set(`discard:${i}`, { face: null, spot: this.layout.discardSpot(i) })

    game.table.forEach((pair, i) => {
      const { attack, defence } = this.layout.pairSpots(i, game.table.length)
      want.set(pair.attack, { face: pair.attack, spot: attack, origin: this.originFor(pair.by) })
      if (pair.defence) want.set(pair.defence, { face: pair.defence, spot: defence, origin: this.originFor(game.defender) })
    })
    // Round by round, the way a dealer would.
    for (let slot = 0; slot < MAX_FAN; slot++) {
      for (const p of game.players) {
        if (p.id === this.me || slot >= p.cards) continue
        want.set(`seat:${p.id}:${slot}`, { face: null, spot: this.layout.seatSpot(p.id, slot, p.cards), origin: deckTop, seat: p.id })
      }
    }
    // Once it's over the result covers your hand, so any leftover cards are put away.
    const held = game.over ? [] : game.hand
    const hand = this.hand(held)
    this.handSlots = hand.slots
    held.forEach((card, i) => {
      const spot = this.drag?.card === card ? this.layout.draggedSpot(this.drag.at) : hand.spots[i]!
      want.set(card, { face: card, spot, origin: deckTop, seat: this.me })
    })

    for (const [key, card] of this.cards) if (!want.has(key) && !card.leaving) this.drop(key)

    const dealOrder = [...want.keys()].filter((k) => !this.cards.has(k) && want.get(k)!.origin === deckTop)
    if (!dealing) {
      // Between rounds each player draws all they need before the next one, in the order of the rules.
      const seats = game.players.map((p) => p.id)
      const first = Math.max(0, seats.indexOf(game.last?.opener ?? ''))
      const turn = (key: string) => (seats.indexOf(want.get(key)!.seat!) - first + seats.length) % seats.length
      dealOrder.sort((a, b) => turn(a) - turn(b))
    }
    const step = dealing ? Math.min(60, 1500 / Math.max(1, dealOrder.length)) : 80
    for (const [key, { face, spot, origin }] of want) {
      const existing = this.cards.get(key)
      if (instantly || (!existing && !origin)) {
        this.put(key, face, spot)
      } else if (existing) {
        // Leave a finished bout on the table for a beat so the last card can be read.
        this.send(existing, spot, newBout && !spot.inHand ? 260 : 0)
      } else {
        const card = this.put(key, face, origin!)
        const isDraw = origin === deckTop
        this.send(card, spot, isDraw ? (newBout ? 320 : 150) + dealOrder.indexOf(key) * step : 0, isDraw ? 480 : 420)
      }
    }
    this.shade()
  }

  /** Colours the front of a card, and lights it from within. */
  private tint(key: Card, color: string | null, emissive: string): void {
    const card = this.cards.get(key)
    if (!card?.front) return
    const { front } = card
    const before = front.color.getHex() + front.emissive.getHex() * 2 ** 24
    if (color) front.color.set(color)
    front.emissive.set(emissive)
    // Its shadow stays the same.
    if (front.color.getHex() + front.emissive.getHex() * 2 ** 24 !== before && !this.pictureStale) this.changed.push(this.patchOf(card.corners, 3))
  }

  /** Dims cards that can't be played, unless the player switched that off, and marks the attacks the chosen card can beat. */
  private shade(): void {
    const { game, options } = this
    if (!game || !options) return
    // While others are being attacked your hand shows what you could add, even if that is nothing.
    const contributing = options.role === 'attack' && game.table.length > 0
    const dimming = this.highlight && (options.canTake || options.attacks.size > 0 || contributing)
    const { dark } = DESIGNS[this.back]
    for (const card of game.hand) {
      const playable = options.attacks.has(card) || options.defences.has(card) || options.bounces.has(card)
      // Your hand is outside the pool of lamplight, so it needs a little help to read as white.
      if (!dimming || playable) this.tint(card, '#ffffff', dark ? '#403e3a' : '#2e2d2a')
      else this.tint(card, dark ? '#73737c' : '#8d8d99', '#08080a')
    }
    for (const { attack, defence } of game.table) {
      for (const card of [attack, defence]) if (card) this.tint(card, null, '#000000')
    }
    // The two may have come straight from your hand, where it could have been dimmed.
    this.tint(game.trumpCard, '#ffffff', '#000000')
    // Pointing at a card would otherwise still give away whether it can be played.
    const pointed = this.drag?.card ?? this.selected ?? (this.highlight ? this.hovered : null)
    const beaten = (pointed && options.defences.get(pointed)) ?? []
    // Over one of them, only that one is marked: it is what letting go would beat. The same goes for the keyboard.
    const { drag } = this
    const only = drag ? (drag.over || !this.highlight ? drag.over : undefined) : this.selected ? this.aimed : undefined
    const targets = only === undefined ? beaten : beaten.filter((c) => c === only)
    targets.forEach((target, i) => {
      if (!this.outlines[i]) {
        const material = new MeshBasicMaterial({ toneMapped: false })
        this.scene.add((this.outlines[i] = new Mesh(outlineGeometry(), material)))
      }
      const o = this.outlines[i]!
      if (o.visible) this.touchOutline(o)
      ;(o.material as MeshBasicMaterial).color.set(this.setting.accent)
      const { pos, quat, scale } = this.cards.get(target)!.to
      o.position.copy(pos).setY(0.006)
      o.quaternion.copy(quat)
      o.scale.setScalar(scale)
    })
    this.outlines.forEach((o, i) => {
      if (o.visible || i < targets.length) this.touchOutline(o)
      o.visible = i < targets.length
    })
  }

  private touchOutline(outline: Mesh): void {
    outline.updateMatrixWorld()
    // The outline is a little larger than a card.
    this.changed.push(this.patchOf(cornersOf(outline), 3 + 0.12 * this.pixelsPerUnit(outline.position)))
  }

  // --- Pointer --------------------------------------------------------------------------------

  private listen(): void {
    const { canvas } = this
    let pressed: Card | null = null
    /** Where a press on a card in your hand began, if it can still turn into dragging it. */
    let grabbed: { id: number; at: Screen; strayed: boolean } | null = null
    const point = (e: PointerEvent): Screen => {
      const box = canvas.getBoundingClientRect()
      return { x: e.clientX - box.left, y: e.clientY - box.top }
    }
    canvas.addEventListener('pointermove', (e) => {
      const at = point(e)
      if (grabbed) {
        if (e.pointerId !== grabbed.id) return
        const { x, y } = grabbed.at
        if (!this.drag && Math.hypot(at.x - x, at.y - y) > DRAG_FROM) this.pickUp(pressed!, grabbed.at)
        if (this.drag) {
          if (this.handAt(at) !== pressed) grabbed.strayed = true
          canvas.style.cursor = 'grabbing'
          return this.dragTo(at)
        }
      }
      const card = this.handAt(at)
      this.point(card)
      canvas.style.cursor = card || this.targetAt(at) ? 'pointer' : this.view.closeUp ? '' : 'grab'
    })
    canvas.addEventListener('pointerleave', () => this.point(null))
    canvas.addEventListener('pointerdown', (e) => {
      // Another finger doesn't disturb the one that is dragging a card.
      if (grabbed && e.pointerId !== grabbed.id) return
      // The other mouse buttons don't play cards.
      if (e.button !== 0) return void (pressed = null)
      const at = point(e)
      const card = this.handAt(at)
      pressed = card ?? this.targetAt(at)
      this.view.controls.enabled = !pressed && !this.view.closeUp
      this.point(card)
      // A second finger is more likely part of a pinch.
      if (!card || !e.isPrimary) return
      grabbed = { id: e.pointerId, at, strayed: false }
      // Buttons and names in the way of the card would otherwise get the rest of the press.
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointerup', (e) => {
      if (grabbed && e.pointerId !== grabbed.id) return
      const strayed = grabbed?.strayed
      grabbed = null
      // A press on a card switched the controls off, and the wheel needs them.
      this.view.controls.enabled = !this.view.closeUp
      if (e.button !== 0) return
      const at = point(e)
      const card = this.handAt(at)
      const target = card ? null : this.targetAt(at)
      const dropped = this.drag !== null && !this.drag.played && this.letGo(at)
      // A tap that slipped a little is still a tap, but a card that was put back isn't played.
      if (!dropped && !strayed) {
        if (card && card === pressed) this.onHand(card)
        else if (target && target === pressed) this.onTarget(target)
      }
      pressed = null
      canvas.style.cursor = ''
      this.point(e.pointerType === 'mouse' ? this.handAt(at) : null)
    })
    // The phone took the gesture for itself, to zoom or to go back.
    canvas.addEventListener('pointercancel', (e) => {
      if (grabbed && e.pointerId !== grabbed.id) return
      grabbed = pressed = null
      this.view.controls.enabled = !this.view.closeUp
      this.point(null)
      if (this.drag && !this.drag.played) this.putBack()
    })
  }

  private point(card: Card | null): void {
    if (card) this.onPoint()
    this.hover(card)
  }

  // --- Dragging -------------------------------------------------------------------------------

  /** Takes a card out of your hand, to follow the pointer that pressed it at `from`. */
  private pickUp(card: Card, from: Screen): void {
    const mesh = this.cards.get(card)
    // It may have been played for you since the press.
    if (!mesh?.to.inHand || !this.game?.hand.includes(card)) return
    const middle = this.view.toScreen(this.inWorld(mesh.to).pos)
    this.drag = { card, grip: { x: middle.x - from.x, y: middle.y - from.y }, at: middle, over: null, played: false }
    this.place(false, false, false)
  }

  private dragTo(at: Screen): void {
    const drag = this.drag!
    if (drag.played) return
    drag.at = { x: at.x + drag.grip.x, y: at.y + drag.grip.y }
    const over = this.attackUnder(drag, at)
    if (over !== drag.over) {
      drag.over = over
      this.shade()
    }
    // It catches up with the pointer once, on its way out of the hand, and stays with it from then on.
    const card = this.cards.get(drag.card)!
    card.to = this.layout.draggedSpot(drag.at)
    card.settled = false
    this.wake()
  }

  /** Returns whether the card was dropped on the table, rather than back in your hand. */
  private letGo(at: Screen): boolean {
    this.dragTo(at)
    const drag = this.drag!
    const { card, over } = drag
    if (!over && !this.layout.clearOfHand(drag.at.y)) {
      this.putBack()
      return false
    }
    drag.played = true
    if (!this.onDrop(card, over)) {
      if (this.drag === drag) this.putBack()
    } else if (this.drag === drag) {
      // The host answers over the network. Going back to the hand meanwhile would look like a refusal.
      setTimeout(() => this.drag === drag && this.putBack(), ANSWER_WITHIN)
    }
    return true
  }

  private putBack(): void {
    this.drag = null
    if (this.game) this.place(false, false, false)
    this.wake()
  }

  /** The attack that a dragged card is on, if it beats it. Near enough counts: a finger hides what is below it. */
  private attackUnder({ card, at }: Drag, pointer: Screen): Card | null {
    let nearest: Card | null = null
    let least = Infinity
    for (const attack of this.options?.defences.get(card) ?? []) {
      const { mesh } = this.cards.get(attack)!
      const middle = this.view.toScreen(mesh.position)
      const away = Math.min(...[at, pointer].map(({ x, y }) => Math.hypot(x - middle.x, y - middle.y)))
      if (away > 0.65 * CARD_H * mesh.scale.x * this.pixelsPerUnit(mesh.position) || away >= least) continue
      nearest = attack
      least = away
    }
    return nearest
  }

  /** Uses fixed slots rather than the meshes, so a card lifting under the pointer doesn't flicker. */
  private handAt({ x, y }: Screen): Card | null {
    for (let i = this.handSlots.length - 1; i >= 0; i--) {
      const s = this.handSlots[i]!
      const lift = s.card === this.selected ? this.layout.handHeight() * 0.24 : 0
      if (x >= s.left && x <= s.right && y >= s.top - lift) return s.card
    }
    return null
  }

  private targetAt({ x, y }: Screen): Card | null {
    const targets = this.selected && this.options?.defences.get(this.selected)
    if (!targets) return null
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2((x / this.layout.width) * 2 - 1, 1 - (y / this.layout.height) * 2), this.view.camera)
    return targets.find((t) => ray.intersectObject(this.cards.get(t)!.mesh).length > 0) ?? null
  }

  // --- Drawing --------------------------------------------------------------------------------

  /** Something on the table changed. */
  private redraw(): void {
    this.shadowsStale = true
    this.onLayout()
    this.repaint()
  }

  private repaint(): void {
    this.pictureStale = true
    this.wake()
  }

  private wake(): void {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.draw())
  }

  /**
   * Nearly all the cost of a frame is shading pixels, so this shades as few as it can: none while
   * nothing visibly changes, only the area around moving cards while the camera holds still, and
   * everything when the view itself moves.
   */
  private draw(): void {
    this.frame = 0
    if (document.hidden || this.waiting || this.resting) return
    const now = performance.now()

    let [animating, capMoved] = [false, false]
    if (this.capDrop) {
      const t = this.reduceMotion.matches ? Infinity : (now - this.capDrop.start) / 1000
      animating = true
      // Until it is let go, it hangs out of sight.
      if (t >= 0) {
        this.touchCap()
        animating = this.poseCap(t)
        this.touchCap()
        capMoved = true
        if (!animating) this.capDrop = null
      }
    }
    const active = [...this.cards].filter(([, card]) => !card.settled)
    if (active.length > 0) animating = true

    // Moves the view a little further while it glides to a stop. Any turn is reported by its event.
    this.view.controls.update()
    const turned = this.viewTurned
    this.viewTurned = false
    const viewMoved = turned || this.pictureStale

    if (viewMoved) {
      if (turned) this.glowStale = true
      this.arrange()
    }
    for (const [key, card] of active) {
      if (now < card.start) continue
      const t = (now - card.start) / card.duration
      const { corners: from, held: wasHeld } = card
      if (t >= 1) this.pose(card, 1)
      else if (!this.advance(card, t)) continue
      this.moving.set(card, () => {
        const same = wasHeld || card.held || this.pictureStale ? null : this.stillShaded(from, card)
        this.touchUpAt(from, !wasHeld, card, same)
        this.touchUpAt(card.corners, !card.held, card, same)
        if (t < 1) return
        card.settled = true
        if (card.leaving) this.drop(key)
      })
    }
    for (const touch of this.moving.values()) touch()
    this.moving.clear()
    if (active.length > 0 || viewMoved) this.placeBodies()

    const held = [...this.cards.values()].filter((card) => card.held)
    const uncovered = this.glows && held.length !== this.glowBehind && held.every((card) => card.settled)
    // The bells on the cap glow wherever it goes.
    const glowMoved = this.picture.rich && (uncovered || capMoved)
    if (viewMoved) this.paint(null)
    else if (this.changed.length > 0 || glowMoved) this.paint(this.changed, glowMoved)
    this.changed = []

    if (animating || turned) this.wake()
  }

  /** Moves the camera to where the player looks from, and the cards in their hand with it. */
  private arrange(): void {
    this.view.move()
    const now = performance.now()
    for (const card of this.cards.values()) {
      // Those that have only just been put down lie still as well.
      const arrived = !card.settled && !card.leaving && now >= card.start + card.duration
      if (arrived || (card.settled && card.to.inHand)) this.pose(card, 1)
      card.settled ||= arrived
    }
  }

  /** Bells on the fool's cap catch the light too. */
  private get glows(): boolean {
    return this.setting.glow || this.cap.visible
  }

  /** Draws the whole picture, or only what lies inside `patches`. `glowMoved` says whether what changed also changes the glow. */
  private paint(patches: Patch[] | null, glowMoved = false): void {
    const shadows = this.shadowsStale ? 'all' : this.shadowsMoved.length === 0 ? 'none' : this.shadowsMoved
    if (patches) this.glowMissed.union(new Box2().setFromPoints(patches.flat()).expandByScalar(1))
    const glow = !this.glows ? 'none' : this.glowStale ? 'fresh' : glowMoved ? this.glowMissed : 'same'
    if (!this.picture.paint(patches, { shadows, glow })) return
    this.canvas.style.visibility = ''
    this.shadowsStale = this.pictureStale = false
    this.shadowsMoved = []
    if (glow !== 'same') this.noteGlow(glow === 'none' ? glow : 'fresh')
    if (!patches) this.onView()
  }

  private noteGlow(glow: 'none' | 'fresh'): void {
    if (glow === 'none') return
    this.glowStale = false
    this.glowMissed.makeEmpty()
    this.glowBehind = [...this.cards.values()].filter((card) => card.held).length
  }

  /** Phones take the graphics card away from pages in the background. Everything on it is gone. */
  private restore(): void {
    this.losses++
    this.cardsReady = false
    this.picture.restore()
    this.showroom.putAway([])
    this.furnishedFor = ''
    this.glowStale = this.shadowsStale = true
    this.furnish()
  }

  /** Puts the fool's cap where it is `t` seconds after being let go above the durak's seat. Returns false once it lies still. */
  private poseCap(t: number): boolean {
    const { x, y: floor, z: seat, size } = this.layout.capSpot(this.game?.over?.durak ?? '')
    // The far seats are close to the edge of the screen, so there it lands a little nearer, where all of it can be seen.
    let z = seat
    while (z < seat + 1.5 && this.view.toScreen(new Vector3(x, floor + HORN_UP * size, z - HORN_BACK * size)).y < this.layout.top + 6) z += 0.05
    if (t < 0) {
      this.cap.position.set(x, 30, z)
      return true
    }
    // Falls, squashes, and bounces twice.
    const fall = 0.5
    const bounces = [[0.42, size], [0.26, 0.32 * size]] as const
    let y = 0
    let left = t - fall
    if (left < 0) y = 9 * (1 - (t / fall) ** 2)
    else {
      for (const [length, height] of bounces) {
        if (left < length) {
          y = 4 * height * (left / length) * (1 - left / length)
          break
        }
        left -= length
      }
    }
    const done = t > fall + 0.68 + 0.2
    const squash = done || y > 0.05 || t < fall ? 0 : 0.12 * Math.exp(-(t - fall) * 5)
    this.cap.position.set(x, floor + y, z)
    this.cap.rotation.y = 0.4 + Math.max(0, fall - t) * 5
    this.cap.scale.set(size * (1 + squash), size * (1 - squash * 1.6), size * (1 + squash))
    return !done
  }
}
