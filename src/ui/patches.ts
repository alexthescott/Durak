/** Limits drawing to the exact outlines of what changed, however many there are and whatever their shape. */
import { AlwaysDepth, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, ShaderMaterial, Vector2 } from 'three'
import type { Box2 } from 'three'

/** The corners of a convex part of the screen, in order around it, in CSS pixels from the bottom left. */
export type Patch = Vector2[]

const AROUND = Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * Math.PI * 2
  // A little further out than 1, so that the flat sides of the octagon are far enough away too.
  return new Vector2(Math.cos(a), Math.sin(a)).multiplyScalar(1 / Math.cos(Math.PI / 8))
})

/** The tightest convex outline around `points` that keeps `margin` away from them. */
export function patchAround(points: Vector2[], margin: number): Patch {
  const all = points.flatMap((p) => AROUND.map((a) => p.clone().addScaledVector(a, margin)))
  all.sort((a, b) => a.x - b.x || a.y - b.y)
  const half = (sorted: Vector2[]) => {
    const out: Vector2[] = []
    for (const p of sorted) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2]!, out[out.length - 1]!]
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break
        out.pop()
      }
      out.push(p)
    }
    // The last one starts the other half.
    return out.slice(0, -1)
  }
  return [...half(all), ...half([...all].reverse())]
}

/** Enough for a whole deck in flight. */
const MAX_TRIANGLES = 16384

/** `depth` is -1 for right in front of the viewer, and 1 for as far away as can be. */
const flat = (depth: number, colored: boolean) =>
  new ShaderMaterial({
    uniforms: { color: { value: new Color() } },
    vertexShader: `void main() { gl_Position = vec4(position.xy, ${depth.toFixed(1)}, 1.0); }`,
    fragmentShader: 'uniform vec3 color;\nvoid main() {\n  gl_FragColor = vec4(color, 1.0);\n  #include <colorspace_fragment>\n}',
    depthFunc: AlwaysDepth,
    colorWrite: colored,
    side: 2,
  })

/**
 * Goes into the scene ahead of everything else. A sheet right in front of the camera hides it all,
 * so the graphics card skips those pixels, except where holes open onto the background.
 */
export class Mask extends Group {
  private holes = new BufferGeometry()
  private corners = new BufferAttribute(new Float32Array(MAX_TRIANGLES * 9), 3).setUsage(DynamicDrawUsage)
  private paint = flat(1, true)

  constructor() {
    super()
    const sheet = new BufferGeometry()
    sheet.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.holes.setAttribute('position', this.corners)
    ;[new Mesh(sheet, flat(-1, false)), new Mesh(this.holes, this.paint)].forEach((mesh, i) => {
      mesh.frustumCulled = false
      mesh.renderOrder = -100 + i
      this.add(mesh)
    })
    this.visible = false
  }

  /** Hides everything. */
  close(): void {
    this.holes.setDrawRange(0, 0)
  }

  /** Opens a hole for each patch in a picture of `size`. Returns false if there are too many. */
  open(patches: Patch[], size: Vector2, background: Color): boolean {
    const { array } = this.corners
    let n = 0
    for (const patch of patches) {
      if (n + patch.length * 9 > array.length) return false
      for (let i = 2; i < patch.length; i++) {
        for (const { x, y } of [patch[0]!, patch[i - 1]!, patch[i]!]) {
          array[n++] = (x / size.x) * 2 - 1
          array[n++] = (y / size.y) * 2 - 1
          array[n++] = 0
        }
      }
    }
    this.corners.clearUpdateRanges()
    this.corners.addUpdateRange(0, n)
    this.corners.needsUpdate = true
    this.holes.setDrawRange(0, n / 3)
    this.paint.uniforms.color!.value = background
    return true
  }
}

/** Whole pixels around all of them, within a picture of `size`. */
export function boxAround(patches: Patch[], box: Box2, size: Vector2): Box2 {
  box.setFromPoints(patches.flat())
  box.min.floor().clampScalar(0, Infinity)
  box.max.ceil().min(size)
  return box
}
