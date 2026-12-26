/** What each theme looks like: the table, the floor, the light, and what's lying around. */
import { Color, MeshPhysicalMaterial, MeshStandardMaterial, Vector2 } from 'three'
import type { Material, Object3D } from 'three'
import type { ThemeId } from '../themes'
import type { BackColors } from './art'
import { CLASSIC_BACK } from './art'
import * as props from './props'
import { carpet, gingham, grass, marble, normalMap, planks } from './surfaces'

export interface Setting {
  shape: 'oval' | 'rect'
  /** Half width and half depth when the screen is wide. */
  size: [number, number]
  /** How far the top stands above the floor. A blanket hardly does. */
  height: number
  thickness: number
  top: () => Material
  rim?: { material: () => Material; radius: number; lift: number }
  floor?: () => Material
  background: string
  lamp: { color: string; intensity: number; angle: number; softness: number; at: [number, number, number] }
  fill: [string, number]
  ambient: [string, number]
  /** Strength of the reflected surroundings. */
  reflections: number
  back: BackColors
  /** Placed beside the deck and beside the discard pile, where nothing is ever dealt. */
  props: () => Object3D[]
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


const wood = (base: [number, number, number], count: number, span: number, gloss: number, contrast = 1) =>
  new MeshPhysicalMaterial({
    map: planks(base, count, span, contrast),
    roughness: 0.62 - gloss * 0.25,
    clearcoat: gloss,
    clearcoatRoughness: 0.22,
  })

export const SETTINGS: Record<ThemeId, Setting> = {
  classic: {
    shape: 'oval',
    size: [7.2, 4.9],
    height: 7,
    thickness: 0.3,
    top: () => {
      const nap = normalMap(256, () => Math.random() * 0.9)
      nap.repeat.set(1, 1)
      return new MeshPhysicalMaterial({
        color: '#07521f',
        roughness: 0.95,
        normalMap: nap,
        normalScale: new Vector2(0.55, 0.55),
        // Cloth catches light at grazing angles; this is most of what makes it read as felt.
        sheen: 0.5,
        sheenRoughness: 0.5,
        sheenColor: new Color('#1f7a41'),
      })
    },
    rim: { material: () => wood([18, 52, 15], 3, 2, 0.6), radius: 0.32, lift: 0 },
    background: '#06130b',
    lamp: { color: '#fff0d8', intensity: 330, angle: 0.52, softness: 1, at: LAMP_AT },
    fill: ['#f4f4ff', 0.95],
    ambient: ['#cfe0ff', 0.22],
    reflections: 0.22,
    back: CLASSIC_BACK,
    props: () => [],
    accent: '#d8d6ff',
    shade: '#06180d',
  },

  bar: {
    shape: 'oval',
    size: [7.4, 5],
    height: 6,
    thickness: 0.35,
    top: () => wood([20, 48, 15], 7, 7, 0.85, 0.7),
    rim: { material: () => new MeshStandardMaterial({ color: '#c08a3a', metalness: 1, roughness: 0.3 }), radius: 0.16, lift: -0.08 },
    floor: () => wood([22, 30, 5], 6, 8, 0.2, 0.4),
    background: '#0c0607',
    lamp: { color: '#ffc27a', intensity: 380, angle: 0.5, softness: 1, at: LOW_GLARE },
    fill: ['#ffd3c4', 0.95],
    ambient: ['#ff5a7a', 0.28],
    reflections: 0.34,
    back: { ground: '#7a1420', pattern: '#931e2b', line: '#f0b95c', medal: '#7a1420', cap: '#f6d08c', side: '#e0a040' },
    props: () => [placed(props.beer(), -5.6, 1.2, 0.95, 2.5), placed(props.peanuts(), 5.75, 1.6, 1), placed(props.beer(), 5.95, 0, 0.85, 0.4)],
    accent: '#ffc873',
    shade: '#1c0d0a',
  },

  picnic: {
    shape: 'rect',
    size: [7.3, 4.8],
    height: 0.05,
    thickness: 0.05,
    top: () => new MeshStandardMaterial({ map: gingham(), roughness: 1 }),
    floor: () => new MeshStandardMaterial({ map: grass(), roughness: 1 }),
    background: '#4d7d2c',
    // The sun: far enough to light everything evenly, with crisp shadows.
    lamp: { color: '#fff3d6', intensity: 780, angle: 0.85, softness: 0.4, at: [-7, 15, -5] },
    fill: ['#dcebff', 0.75],
    ambient: ['#cfe6ff', 0.75],
    reflections: 0.3,
    back: { ground: '#1f77b8', pattern: '#2f8acb', line: '#fdf6dc', medal: '#1f77b8', cap: '#ffe58a', side: '#f7c93e' },
    props: () => [
      placed(props.watermelon(), 5.75, 1.75, 0.72, -0.4),
      placed(props.lemonade(), -5.6, 1.3, 1),
      placed(props.apple(), -6.2, 0.05, 0.8, 1),
      placed(props.apple(), 6.3, 0.1, 0.8, 4),
    ],
    accent: '#ffe07a',
    shade: '#16260d',
  },

  dining: {
    shape: 'rect',
    size: [7.4, 4.7],
    height: 6,
    thickness: 0.35,
    top: () => wood([30, 46, 45], 6, 7, 0.35, 0.8),
    floor: () => wood([24, 38, 19], 8, 9, 0.25, 0.7),
    background: '#1f140d',
    lamp: { color: '#ffe6bd', intensity: 300, angle: 0.62, softness: 1, at: LOW_GLARE },
    fill: ['#fff4e6', 0.95],
    ambient: ['#ffe9cf', 0.35],
    reflections: 0.26,
    back: { ground: '#f4f2ec', pattern: '#dfe6f5', line: '#2448a8', medal: '#f4f2ec', cap: '#2448a8', side: '#6d8ad6' },
    props: () => [placed(props.tea(), -5.55, 1.3, 0.88, 2.6), placed(props.sushki(), 5.75, 1.6, 0.95), placed(props.tea(), 6.1, -0.05, 0.8, 0.5)],
    accent: '#cfe0ff',
    shade: '#24150b',
  },

  mansion: {
    shape: 'oval',
    size: [7.2, 4.9],
    height: 6,
    thickness: 0.4,
    top: () => new MeshPhysicalMaterial({ map: marble(), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }),
    rim: { material: () => new MeshStandardMaterial({ color: '#dba545', metalness: 1, roughness: 0.24 }), radius: 0.3, lift: 0 },
    floor: () => new MeshStandardMaterial({ map: carpet(), roughness: 1 }),
    background: '#1a0509',
    lamp: { color: '#ffe0ae', intensity: 340, angle: 0.66, softness: 1, at: LOW_GLARE },
    fill: ['#fff0dc', 1],
    ambient: ['#ffdcb8', 0.3],
    reflections: 0.4,
    back: { ground: '#15131a', pattern: '#221e2b', line: '#dba545', medal: '#15131a', cap: '#e7bd66', side: '#b07f2c' },
    props: () => [placed(props.candelabra(), -5.65, 1.25, 1.05, 0.5), placed(props.wine(), 6, 0.35, 1), placed(props.coins(), 5.6, 1.85, 0.9, 1)],
    accent: '#f0cd85',
    shade: '#1c080c',
  },
}
