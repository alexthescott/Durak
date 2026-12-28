/** Limits drawing to the exact outlines of what changed, however many there are and whatever their shape. */
import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, GreaterDepth, Mesh, ShaderMaterial, Vector2 } from 'three'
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
  const all = points.flatMap((p) => AROUND.map((a) => new Vector2(p.x + a.x * margin, p.y + a.y * margin)))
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
  return [...half(all), ...half(all.reverse())]
}

/** Puts things that are close together into the same group. `apart` is the area that a group of its own is worth. */
export function grouped<T>(things: readonly T[], boxOf: (thing: T) => Box2, apart: number): { box: Box2; things: T[] }[] {
  const area = ({ min, max }: Box2) => (max.x - min.x) * (max.y - min.y)
  const groups: { box: Box2; things: T[] }[] = []
  for (const thing of things) {
    let group = { box: boxOf(thing).clone(), things: [thing] }
    // Growing can bring it close to a group that was too far away before.
    for (let i = 0; i < groups.length; i++) {
      const other = groups[i]!
      const both = other.box.clone().union(group.box)
      if (area(both) > area(other.box) + area(group.box) + apart) continue
      group = { box: both, things: [...other.things, ...group.things] }
      groups.splice(i, 1)
      i = -1
    }
    groups.push(group)
  }
  return groups
}

/** Enough for a whole deck in flight. */
const MAX_TRIANGLES = 16384

/**
 * Goes into the scene ahead of everything else. Before it is drawn, the depth buffer says that something right in front of
 * the viewer hides it all, so the graphics card skips those pixels, except where this opens holes onto the background.
 */
export class Mask extends Mesh<BufferGeometry, ShaderMaterial> {
  private corners = new BufferAttribute(new Float32Array(MAX_TRIANGLES * 9), 3).setUsage(DynamicDrawUsage)

  constructor() {
    super(new BufferGeometry(), new ShaderMaterial({
      uniforms: { color: { value: new Color() } },
      // As far away as can be.
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: 'uniform vec3 color;\nvoid main() {\n  gl_FragColor = vec4(color, 1.0);\n  #include <colorspace_fragment>\n}',
      // Where patches overlap, only the first one counts.
      depthFunc: GreaterDepth,
      side: 2,
    }))
    this.geometry.setAttribute('position', this.corners)
    this.frustumCulled = false
    this.renderOrder = -100
    this.visible = false
  }

  /** Hides everything. */
  close(): void {
    this.geometry.setDrawRange(0, 0)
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
    this.geometry.setDrawRange(0, n / 3)
    this.material.uniforms.color!.value = background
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
