/** What each theme looks like: the table, the floor, the light, and what's lying around. */
import { Color, MeshPhysicalMaterial, MeshStandardMaterial, Vector2 } from 'three'
import type { Material, Object3D, Texture } from 'three'
import type { ThemeId } from '../themes'
import type { BackId } from './decks'
import { BULBOUS, COLUMN, PALACE } from './legs'
import type { Legs } from './legs'
import * as props from './props'
import { blanketEdge } from './meadow'
import { carpet, felt, gingham, grass, marble, normalMap, planks, smudges, weave } from './surfaces'
import { once } from './work'
import type { Lazy, Work } from './work'

/** Makes a new material each time. What takes long about it can be done ahead. */
export interface Finish<M extends Material> {
  (): M
  ahead?: () => Work<void>
}

export interface Setting {
  shape: 'oval' | 'rect'
  /** Half width and half depth when the screen is wide. */
  size: [number, number]
  /** How far the top stands above the floor. A blanket hardly does. */
  height: number
  thickness: number
  top: Finish<Material>
  rim?: { material: Finish<MeshStandardMaterial>; radius: number; lift: number }
  /** Bands set into the top, each `inset` from the edge. */
  trim?: { material: Finish<MeshStandardMaterial>; inset: number; width: number }[]
  /** What it stands on. A blanket lies on the ground. */
  legs?: Legs
  floor?: Finish<Material>
  /** What meets the edge of the top, given its half width and half depth. */
  border?: (rx: number, rz: number) => Object3D
  background: string
  lamp: { color: string; intensity: number; angle: number; softness: number; at: [number, number, number] }
  fill: [string, number]
  /** Cool light from across the table that picks out far edges. */
  rimLight: [string, number]
  /** Sky colour, bounce colour from below, strength. */
  sky: [string, string, number]
  exposure: number
  /** Fog density. It fades towards `background`. */
  haze: number
  /** Strength of the reflected surroundings. */
  reflections: number
  /** The deck that goes with it, unless the host picks another. */
  back: BackId
  /** Whether anything here is bright enough to bloom. */
  glow: boolean
  /** Placed beside the deck and beside the discard pile, where nothing is ever dealt. */
  props: (() => Object3D)[]
  /** Interface colours: main accent, and the dark tint behind text. */
  accent: string
  shade: string
}

const LAMP_AT: [number, number, number] = [-1.2, 12, -2.4]
/** For polished tables: from here the lamp's reflection falls behind your hand, not in the middle of play. */
const LOW_GLARE: [number, number, number] = [-1.8, 12, 3.4]

function placed(object: Object3D, x: number, z: number, scale = 1, turn = 0): Object3D {
  object.position.set(x, 0, z)
  object.scale.setScalar(scale)
  object.rotation.y = turn
  return object
}

/** Gold leaf or thread, laid flat. */
const inlay = (color: string) => new MeshStandardMaterial({ color, metalness: 1, roughness: 0.34, roughnessMap: smudges(1) })
const print = (color: string) => new MeshStandardMaterial({ color, roughness: 0.95 })

/**
 * A material with a painted texture on it. The texture is painted once, so turning a phone doesn't
 * paint it again.
 */
const coated = <T extends Texture, M extends Material>(texture: Lazy<T>, material: (map: T) => M): Finish<M> =>
  Object.assign(() => material(texture()), { ahead: texture.ahead })

const wood = (
  base: [number, number, number], count: number, span: number, gloss: number, contrast = 1, { size = 1024, floor = false } = {},
) =>
  coated(once(() => planks(base, count, span, contrast, size, floor)), (map) => new MeshPhysicalMaterial({
    map,
    // The grain is also felt: dark lines sit a little lower and the polish is worn in patches.
    bumpMap: map,
    bumpScale: 1.2,
    roughness: 0.85 - gloss * 0.3,
    roughnessMap: smudges(5, floor ? 0.12 : 0.4),
    clearcoat: gloss,
    clearcoatRoughness: 0.24,
  }))

export const SETTINGS: Record<ThemeId, Setting> = {
  classic: {
    shape: 'oval',
    size: [7.2, 4.9],
    height: 7,
    thickness: 0.3,
    top: coated(once(() => felt([143, 84, 17])), (map) => {
      const nap = normalMap(256, () => Math.random() * 0.9)
      nap.repeat.set(1, 1)
      return new MeshPhysicalMaterial({
        map,
        roughness: 0.95,
        normalMap: nap,
        normalScale: new Vector2(0.55, 0.55),
        // Cloth catches light at grazing angles; this is most of what makes it read as felt.
        sheen: 0.5,
        sheenRoughness: 0.5,
        sheenColor: new Color('#1f7a41'),
      })
    }),
    rim: { material: wood([18, 58, 22], 3, 2, 0.7, 0.8, { size: 512 }), radius: 0.32, lift: 0 },
    trim: [
      { material: () => print('#b9a566'), inset: 0.62, width: 0.045 },
      { material: () => print('#b9a566'), inset: 0.72, width: 0.015 },
    ],
    legs: { shape: BULBOUS, material: wood([18, 58, 22], 3, 2, 0.7, 0.8, { size: 256 }), at: [0.8, 0.5] },
    floor: () => new MeshStandardMaterial({ color: '#0a1c11', roughness: 0.95, roughnessMap: smudges(9) }),
    background: '#06130b',
    lamp: { color: '#fff0d8', intensity: 171.6, angle: 0.52, softness: 1, at: LAMP_AT },
    fill: ['#f4f4ff', 0.57],
    rimLight: ['#b9d2ff', 0.315],
    sky: ['#c4d8ff', '#0b2a16', 0.27],
    exposure: 1.25,
    haze: 0.012,
    reflections: 0.22,
    back: 'violet',
    glow: false,
    props: [
      () => placed(props.chips([[0, 9, 0, 0], [1, 6, -0.42, 0.52], [2, 4, 0.3, 0.62]]), -5.65, 0.95),
      () => placed(props.chips([[2, 7, 0, 0], [0, 5, 0.44, 0.5], [1, 3, -0.2, 0.68], [0, 1, 0.12, 1.24]]), 5.55, 0.7),
    ],
    accent: '#d8d6ff',
    shade: '#06180d',
  },

  bar: {
    shape: 'oval',
    size: [7.4, 5],
    height: 6,
    thickness: 0.35,
    top: wood([20, 48, 15], 7, 7, 0.85, 0.7),
    trim: [{ material: () => inlay('#b9823a'), inset: 0.62, width: 0.03 }],
    rim: { material: () => new MeshStandardMaterial({ color: '#c08a3a', metalness: 1, roughness: 0.42, roughnessMap: smudges(1) }), radius: 0.16, lift: -0.08 },
    legs: { shape: COLUMN, material: () => new MeshStandardMaterial({ color: '#c08a3a', metalness: 1, roughness: 0.42, roughnessMap: smudges(1) }), at: [0.8, 0.5] },
    floor: wood([22, 30, 6], 7, 8, 0.2, 0.4, { size: 512, floor: true }),
    background: '#0c0607',
    lamp: { color: '#ffc27a', intensity: 197.6, angle: 0.5, softness: 1, at: LOW_GLARE },
    fill: ['#ffd3c4', 0.57],
    rimLight: ['#ff4f78', 0.495],
    sky: ['#b98f9f', '#4a160c', 0.3],
    exposure: 1.3,
    haze: 0.018,
    reflections: 0.34,
    back: 'crimson',
    glow: true,
    props: [() => placed(props.beer(), -5.6, 1.2, 0.95, 2.5), () => placed(props.pretzels(), -5.1, 2.65, 0.95), () => placed(props.peanuts(), 5.75, 1.6, 1), () => placed(props.beer(), 5.95, 0, 0.88, 0.4)],
    accent: '#ffc873',
    shade: '#1c0d0a',
  },

  picnic: {
    shape: 'rect',
    size: [7.3, 4.8],
    height: 0.05,
    thickness: 0.05,
    top: coated(once(gingham), (map) => new MeshStandardMaterial({ map, roughness: 1, normalMap: weave(), normalScale: new Vector2(0.5, 0.5) })),
    floor: coated(once(grass), (map) => new MeshStandardMaterial({ map, bumpMap: map, bumpScale: 4, roughness: 0.95 })),
    border: blanketEdge,
    background: '#4d7d2c',
    // The sun: far enough to light everything evenly, with crisp shadows.
    lamp: { color: '#fff3d6', intensity: 405.6, angle: 0.85, softness: 0.4, at: [-7, 15, -5] },
    fill: ['#dcebff', 0.45],
    rimLight: ['#ffffff', 0.18],
    sky: ['#bfe0ff', '#5d8a35', 0.66],
    exposure: 1,
    haze: 0.012,
    reflections: 0.3,
    back: 'sky',
    glow: false,
    props: [
      () => placed(props.watermelon(), 5.75, 1.35, 0.78, -0.25),
      () => placed(props.lemonade(), -5.6, 1.3, 1),
      () => placed(props.apple(), -6.2, 0.05, 0.8, 1),
      () => placed(props.apple(), 6.3, 0.1, 0.8, 4),
    ],
    accent: '#ffe07a',
    shade: '#16260d',
  },

  dining: {
    shape: 'rect',
    size: [7.4, 4.7],
    height: 6,
    thickness: 0.35,
    top: wood([30, 46, 45], 6, 7, 0.35, 0.8),
    trim: [{ material: wood([18, 50, 20], 1, 1, 0.35, 0.8, { size: 256 }), inset: 0.45, width: 0.09 }],
    legs: { shape: 'square', material: wood([30, 46, 45], 1, 1, 0.35, 0.8, { size: 256 }), at: [0.92, 0.9] },
    floor: wood([24, 38, 17], 8, 9, 0.2, 0.6, { size: 512, floor: true }),
    background: '#1f140d',
    lamp: { color: '#ffe6bd', intensity: 156.0, angle: 0.62, softness: 1, at: LOW_GLARE },
    fill: ['#fff4e6', 0.57],
    rimLight: ['#bcd0ff', 0.36],
    sky: ['#d3e0ff', '#5a3417', 0.36],
    exposure: 1,
    haze: 0.014,
    reflections: 0.26,
    back: 'porcelain',
    glow: false,
    props: [() => placed(props.tea(), -5.55, 1.3, 0.88, 2.6), () => placed(props.sushki(), 5.75, 1.6, 0.95), () => placed(props.tea(), 6.1, -0.05, 0.8, 0.5)],
    accent: '#cfe0ff',
    shade: '#24150b',
  },

  mansion: {
    shape: 'oval',
    size: [7.2, 4.9],
    height: 6,
    thickness: 0.4,
    top: coated(once(marble), (map) => new MeshPhysicalMaterial({ map, roughness: 0.34, roughnessMap: smudges(6), clearcoat: 1, clearcoatRoughness: 0.08 })),
    trim: [
      { material: () => inlay('#c8933c'), inset: 0.55, width: 0.05 },
      { material: () => inlay('#c8933c'), inset: 0.67, width: 0.015 },
    ],
    rim: { material: () => new MeshStandardMaterial({ color: '#dba545', metalness: 1, roughness: 0.36, roughnessMap: smudges(1) }), radius: 0.3, lift: 0 },
    legs: { shape: PALACE, material: () => new MeshStandardMaterial({ color: '#dba545', metalness: 1, roughness: 0.36, roughnessMap: smudges(1) }), at: [0.8, 0.5] },
    floor: coated(once(carpet), (map) => new MeshStandardMaterial({ map, roughness: 1 })),
    background: '#1a0509',
    lamp: { color: '#ffe0ae', intensity: 176.8, angle: 0.66, softness: 1, at: LOW_GLARE },
    fill: ['#fff0dc', 0.6],
    rimLight: ['#a9b8ff', 0.45],
    sky: ['#c3ccff', '#5c0f1b', 0.3],
    exposure: 1.1,
    haze: 0.016,
    reflections: 0.4,
    back: 'midnight',
    glow: true,
    props: [() => placed(props.candelabra(), -5.65, 1.25, 1.05, 0.5), () => placed(props.wine(), 6, 0.35, 1), () => placed(props.coins(), 5.3, 2.05, 0.85, 1.9)],
    accent: '#f0cd85',
    shade: '#1c080c',
  },
}
