/** What things on the table are made of: glass, liquids, glazes, and anything printed on them. */
import {
  AdditiveBlending, CanvasTexture, Color, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, RepeatWrapping,
  SRGBColorSpace, Vector3, Vector4,
} from 'three'
import type { MeshPhysicalMaterialParameters, MeshStandardMaterialParameters, Texture } from 'three'
import { CARD_FONT, SUIT_PATHS, foolsCap } from './art'
import type { Suit } from '../engine/cards'
import { NoiseRows, clouds, scatter, smooth } from './noise'

type Ctx = CanvasRenderingContext2D

const TURN = Math.PI * 2

/** Paints once, however many objects share it and however often the theme changes. */
function painting(w: number, h: number, paint: (ctx: Ctx, w: number, h: number) => void, plain = false): () => Texture {
  let made: Texture | undefined
  return () => {
    if (made) return made
    const el = document.createElement('canvas')
    el.width = w
    el.height = h
    paint(el.getContext('2d')!, w, h)
    made = new CanvasTexture(el)
    made.colorSpace = plain ? NoColorSpace : SRGBColorSpace
    made.wrapS = made.wrapT = RepeatWrapping
    made.anisotropy = 8
    return made
  }
}

function circle(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
}

/** Runs `draw` centred on (x, y), turned and scaled. */
function at(ctx: Ctx, x: number, y: number, turn: number, scale: number, draw: () => void): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.scale(scale, scale)
  draw()
  ctx.restore()
}

const suit = (ctx: Ctx, which: Suit, x: number, y: number, size: number, turn = 0) =>
  at(ctx, x, y, turn, size / 100, () => {
    ctx.translate(-50, -50)
    ctx.fill(new Path2D(SUIT_PATHS[which]))
  })

// --- Materials ----------------------------------------------------------------------------------

/**
 * Everything can have its corners painted in different colours, and `mergeStill` makes them white if they aren't. Things with
 * and without would otherwise each need their own shader, and compiling one takes longer than anything else about a table.
 */
const COLORED = { vertexColors: true }

/** `edge` is 0 where a surface faces the viewer and 1 where it curves out of sight. */
const EDGE = 'float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));\n'

/**
 * Glass you can see straight through, solid only at its edges and where it catches the light.
 * Real refraction would mean drawing the whole table a second time.
 */
export function glass({ clear = 0.04, edge = 0.5, shine = 2.6, color = '#8d9c9e', roughness = 0.06 } = {}): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ color, transparent: true, roughness, side: 2, depthWrite: false })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.glass = { value: new Vector3(clear, edge, shine) }
    shader.fragmentShader = `uniform vec3 glass;\n${shader.fragmentShader}`.replace(
      '#include <opaque_fragment>',
      `${EDGE}
      float cover = mix(glass.x, glass.y, pow(edge, 2.4));
      vec3 glint = totalSpecular * glass.z;
      // Blending multiplies by the cover, so what glints has to cover more to stay as bright.
      float lit = clamp(max(glint.r, max(glint.g, glint.b)), 0.0, 1.0);
      diffuseColor.a = cover + (1.0 - cover) * lit;
      outgoingLight = (totalDiffuse * cover + glint) / max(diffuseColor.a, 0.001);
      #include <opaque_fragment>`,
    )
  }
  // What differs is passed in, so that all glass shares what takes long: compiling it.
  m.customProgramCacheKey = () => 'glass'
  return m
}

/** A drink. Light comes through the middle; towards the sides there is more of it to look through. */
export function liquid(deep: string, glow: number, options: MeshPhysicalMaterialParameters): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ ...COLORED, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, ...options })
  const [r, g, b] = new Color(deep).toArray().map((v) => Number(v.toFixed(4)))
  m.onBeforeCompile = (shader) => {
    shader.uniforms.deep = { value: new Vector4(r, g, b, glow) }
    shader.fragmentShader = `uniform vec4 deep;\n${shader.fragmentShader}`.replace(
      '#include <lights_physical_fragment>',
      `${EDGE}
      diffuseColor.rgb = mix(diffuseColor.rgb, deep.rgb, smoothstep(0.15, 0.95, edge));
      totalEmissiveRadiance += diffuseColor.rgb * deep.a;
      #include <lights_physical_fragment>`,
    )
  }
  m.customProgramCacheKey = () => 'liquid'
  return m
}

export const glazed = (options: MeshPhysicalMaterialParameters): MeshPhysicalMaterial =>
  new MeshPhysicalMaterial({ ...COLORED, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.18, side: 2, ...options })
export const matte = (options: MeshStandardMaterialParameters): MeshStandardMaterial =>
  new MeshStandardMaterial({ ...COLORED, roughness: 0.9, side: 2, ...options })
export const metal = (color: string, roughness = 0.25): MeshStandardMaterial =>
  new MeshStandardMaterial({ ...COLORED, color, metalness: 1, roughness, side: 2 })

const softSpot = painting(128, 128, (ctx, w) => {
  const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2)
  for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, `rgba(255, 255, 255, ${smooth(1, 0, i / 8)})`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, w)
})
/** The dark patch where something stands and little light gets in. */
export const shadowSpot = (strength: number): MeshBasicMaterial =>
  new MeshBasicMaterial({ map: softSpot(), color: '#000000', transparent: true, opacity: strength, depthWrite: false })
/** A patch of light, from a candle or through a drink. */
export const lightSpot = (color: string, strength: number): MeshBasicMaterial =>
  new MeshBasicMaterial({ map: softSpot(), color, transparent: true, opacity: strength, depthWrite: false, blending: AdditiveBlending })

// --- Printed and natural patterns ---------------------------------------------------------------

/** Beer from the foot of the glass up: deep amber, then gold, with strings of rising bubbles. */
export const beerColors = painting(512, 256, (ctx, w, h) => {
  const g = ctx.createLinearGradient(0, h, 0, 0)
  g.addColorStop(0, '#8f4f00')
  g.addColorStop(0.35, '#c67a00')
  g.addColorStop(0.8, '#e89c00')
  g.addColorStop(1, '#ffc02a')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 26; i++) {
    const x = scatter(i, 1) * w
    for (let b = 0; b < 22; b++) {
      const y = h - (b / 22) * h - scatter(b, i) * 8
      ctx.fillStyle = `rgba(255, 236, 170, ${0.25 + 0.5 * (b / 22)})`
      circle(ctx, x + Math.sin(b * 0.8 + i) * 2.5, y, 0.7 + (b / 22) * 1.2)
      ctx.fill()
    }
  }
})

/** Packed bubbles: a few large, many small. Used for both colour and height. */
export const foamBubbles = painting(256, 256, (ctx, w, h) => {
  ctx.fillStyle = '#fff2d6'
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 900; i++) {
    const r = 1 + scatter(i, 3) ** 6 * 6
    const [x, y] = [scatter(i, 1) * w, scatter(i, 2) * h]
    ctx.fillStyle = 'rgba(214, 176, 118, 0.35)'
    circle(ctx, x, y, r)
    ctx.fill()
    ctx.fillStyle = 'rgba(255, 250, 238, 0.8)'
    circle(ctx, x - r * 0.2, y - r * 0.2, r * 0.72)
    ctx.fill()
  }
})

/** A beer mat, with the ring left by the last glass. */
export const beerMat = painting(512, 512, (ctx, w) => {
  const c = w / 2
  ctx.fillStyle = '#d9b98a'
  ctx.fillRect(0, 0, w, w)
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(${scatter(i, 4) < 0.5 ? '120, 80, 40' : '255, 240, 214'}, 0.16)`
    ctx.fillRect(scatter(i, 5) * w, scatter(i, 6) * w, 3, 1)
  }
  ctx.strokeStyle = ctx.fillStyle = '#7a1420'
  for (const [r, line] of [[244, 14], [176, 4]] as const) {
    ctx.lineWidth = line
    circle(ctx, c, c, r)
    ctx.stroke()
  }
  ctx.font = `700 50px ${CARD_FONT}`
  ctx.textAlign = 'center'
  const words = ['DURAK', 'DURAK', 'DURAK']
  words.forEach((word, i) => {
    const middle = (i / words.length) * TURN
    ;[...word].forEach((letter, j) => at(ctx, c, c, middle + (j - 2) * 0.225, 1, () => ctx.fillText(letter, 0, -190)))
    suit(ctx, (['Hearts', 'Clubs', 'Diamonds'] as const)[i]!, c + Math.sin(middle + TURN / 6) * 207, c - Math.cos(middle + TURN / 6) * 207, 38, middle + TURN / 6)
  })
  at(ctx, c, c + 14, 0, 1.15, () => foolsCap(ctx, '#7a1420', '#b06a2c', '#7a1420'))
  ctx.strokeStyle = 'rgba(70, 36, 10, 0.22)'
  ctx.lineWidth = 11
  circle(ctx, c + 26, c - 16, 168)
  ctx.stroke()
})

/** A round cut through a lemon. */
export const lemonCut = painting(256, 256, (ctx, w) => {
  const c = w / 2
  ctx.fillStyle = '#f0b90c'
  ctx.fillRect(0, 0, w, w)
  ctx.fillStyle = '#fbf3cf'
  circle(ctx, c, c, 116)
  ctx.fill()
  for (let i = 0; i < 9; i++) {
    at(ctx, c, c, (i / 9) * TURN, 1, () => {
      const g = ctx.createRadialGradient(0, 0, 8, 0, 0, 106)
      g.addColorStop(0, '#fbe982')
      g.addColorStop(1, '#eec21c')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(0, -12)
      ctx.quadraticCurveTo(-30, -70, -31, -92)
      ctx.quadraticCurveTo(0, -114, 31, -92)
      ctx.quadraticCurveTo(30, -70, 0, -12)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 250, 214, 0.55)'
      ctx.lineWidth = 1.5
      for (let k = -3; k <= 3; k++) {
        ctx.beginPath()
        ctx.moveTo(k * 1.5, -30 - Math.abs(k) * 6)
        ctx.lineTo(k * 7, -94 + Math.abs(k) * 2)
        ctx.stroke()
      }
    })
  }
})

/** Watermelon from the heart (left) to the rind (right), with the seeds in their ring. */
export const melonFlesh = painting(512, 512, (ctx, w, h) => {
  const image = ctx.createImageData(w, h)
  const stops: [number, number[]][] = [
    [0, [214, 32, 44]], [0.72, [205, 24, 38]], [0.83, [228, 84, 78]], [0.875, [240, 206, 170]], [0.93, [222, 232, 178]], [0.965, [120, 164, 74]], [1, [30, 74, 28]],
  ]
  const [bent, fibres, flesh] = [new NoiseRows(w, w / 40, 0, 256, 24), new NoiseRows(w, w / 5, 0, 256, 90), new NoiseRows(w, w / 34, 0, 256, 30)]
  for (let y = 0; y < h; y++) {
    const bend = bent.at((y / h) * 24)
    const fibre = fibres.at((y / h) * 90)
    const wet = flesh.at((y / h) * 30)
    for (let x = 0; x < w; x++) {
      const u = x / w + (bend[x]! - 0.5) * 0.02
      let i = 0
      while (i < stops.length - 2 && u > stops[i + 1]![0]) i++
      const [from, a] = stops[i]!
      const [to, b] = stops[i + 1]!
      const t = Math.min(1, Math.max(0, (u - from) / (to - from)))
      // Fibres run outwards; the flesh between them is wet and grainy.
      const grain = u < 0.85 ? 0.82 + fibre[x]! * 0.2 + wet[x]! * 0.18 : 1
      for (let c = 0; c < 3; c++) image.data[(y * w + x) * 4 + c] = (a[c]! + (b[c]! - a[c]!) * t) * grain
      image.data[(y * w + x) * 4 + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  for (let i = 0; i < 26; i++) {
    const [x, y] = [w * (0.5 + scatter(i, 2) * 0.24), ((i + 0.2 + scatter(i, 3) * 0.6) / 26) * h]
    at(ctx, x, y, 0, 1, () => {
      ctx.fillStyle = 'rgba(120, 8, 18, 0.55)'
      ctx.beginPath()
      ctx.ellipse(-2, 0, 17, 7, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#170d0a'
      ctx.beginPath()
      ctx.ellipse(0, 0, 12, 4.6, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = 'rgba(255, 240, 220, 0.5)'
      ctx.beginPath()
      ctx.ellipse(3, -1.5, 4, 1, 0, 0, 7)
      ctx.fill()
    })
  }
})

/**
 * Cobalt flowers on white, after the porcelain of Gzhel. Wraps around a dish: `u` runs around it
 * and `v` from the foot (bottom) to the lip (top).
 */
export const gzhel = painting(1024, 256, (ctx, w, h) => {
  ctx.fillStyle = '#f4f2ec'
  ctx.fillRect(0, 0, w, h)
  const blue = (a: number) => `rgba(28, 62, 158, ${a})`
  ctx.fillStyle = blue(1)
  ctx.fillRect(0, 10, w, 11)
  ctx.fillRect(0, 28, w, 3)
  ctx.fillRect(0, 128, w, 3)
  const petal = (long: number, wide: number, a: number) => {
    // One loaded brush stroke, dark along one side.
    const g = ctx.createLinearGradient(-wide, 0, wide, 0)
    g.addColorStop(0, blue(a))
    g.addColorStop(1, blue(a * 0.35))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(-wide * 1.5, -long * 0.4, -wide, -long, 0, -long)
    ctx.bezierCurveTo(wide, -long, wide * 1.5, -long * 0.4, 0, 0)
    ctx.fill()
  }
  for (let i = 0; i < 8; i++) {
    const x = ((i + 0.5) / 8) * w
    // Dishes are wide, so patterns are painted tall to come out round.
    for (let p = 0; p < 7; p++) at(ctx, x, 80, (p / 7) * TURN, 1, () => petal(25, 9, 0.95))
    ctx.fillStyle = '#f4f2ec'
    circle(ctx, x, 80, 6)
    ctx.fill()
    for (const side of [-1, 1]) {
      ctx.strokeStyle = blue(0.85)
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(x + side * 25, 84)
      ctx.quadraticCurveTo(x + side * 44, 112, x + side * 64, 80)
      ctx.stroke()
      for (const [dx, dy, turn] of [[40, 96, 0.4], [50, 96, 2.4]] as const) at(ctx, x + side * dx, dy, side * turn, 1, () => petal(21, 6, 0.8))
    }
  }
})

/** A poker chip from above: pale wedges around the edge and a suit in the middle. */
export function chipFace(color: string, which: Suit): () => Texture {
  return painting(256, 256, (ctx, w) => {
    const c = w / 2
    ctx.fillStyle = color
    ctx.fillRect(0, 0, w, w)
    ctx.fillStyle = '#efe9db'
    for (let i = 0; i < 8; i++) {
      ctx.beginPath()
      const a = (i / 8) * TURN
      ctx.arc(c, c, 200, a - 0.17, a + 0.17)
      ctx.arc(c, c, 94, a + 0.17, a - 0.17, true)
      ctx.fill()
    }
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)'
    circle(ctx, c, c, 91)
    ctx.stroke()
    ctx.fillStyle = '#efe9db'
    circle(ctx, c, c, 74)
    ctx.fill()
    ctx.fillStyle = color
    suit(ctx, which, c, c + 2, 84)
  })
}

/** A coin struck with the fool's cap: heights only, bright standing proud. */
export const coinRelief = painting(256, 256, (ctx, w) => {
  const c = w / 2
  ctx.fillStyle = '#9a9a9a'
  ctx.fillRect(0, 0, w, w)
  ctx.filter = 'blur(1.2px)'
  ctx.fillStyle = '#ffffff'
  for (let i = 0; i < 44; i++) {
    circle(ctx, c + Math.cos((i / 44) * TURN) * 98, c + Math.sin((i / 44) * TURN) * 98, 3.4)
    ctx.fill()
  }
  at(ctx, c, c + 16, 0, 0.62, () => foolsCap(ctx, '#e8e8e8', '#bcbcbc', '#ffffff'))
  ctx.filter = 'none'
}, true)

/** Crusty, pitted and uneven, for bread and nuts. */
export const crumb = painting(128, 128, (ctx, w, h) => {
  const image = ctx.createImageData(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = clouds(x / w, y / h, 16, 3)
      image.data.set([v * 255, v * 255, v * 255, 255], (y * w + x) * 4)
    }
  }
  ctx.putImageData(image, 0, 0)
}, true)
