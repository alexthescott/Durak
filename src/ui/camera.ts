/** How the table is looked at: the framing, and the player leaning around. */
import { PerspectiveCamera, Spherical, Vector3 } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Layout, Screen } from './layout'

export const FOV = 30

export class TableCamera {
  readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 100)
  readonly controls: OrbitControls
  /** The front page moves in close, so the cloth fills the window. */
  closeUp = false
  /** Where the player has turned the view to. The camera follows it. */
  private orbit = new PerspectiveCamera()
  private viewCentre = 0

  constructor(canvas: HTMLCanvasElement, private layout: Layout) {
    this.controls = new OrbitControls(this.orbit, canvas)
    this.controls.dampingFactor = 0.05
    this.controls.enablePan = false
    this.controls.rotateSpeed = 0.35
    this.controls.zoomSpeed = 0.5
  }

  /** Frames the table afresh, for a new size or a different scene. */
  reset(): void {
    this.frame()
    this.anchor()
  }

  toScreen(p: Vector3): Screen {
    const v = p.clone().project(this.camera)
    return { x: ((v.x + 1) / 2) * this.layout.width, y: ((1 - v.y) / 2) * this.layout.height }
  }

  /** Follows the player's view. */
  move(): void {
    const { camera, orbit, controls } = this
    camera.position.copy(orbit.position)
    camera.lookAt(controls.target)
    camera.updateMatrixWorld()
  }

  /** Pulls the camera back until the playing area fits between the top bar and the hand. */
  private frame(): void {
    const cam = this.camera
    cam.aspect = this.layout.width / this.layout.height
    cam.updateProjectionMatrix()
    const [x, top, bottom] = this.layout.portrait ? [2.95, -4.5, 2.7] : [5.9, -3.7, 2.35]
    const room = this.layout.tableRoom()
    const topLimit = 1 - (2 * room.top) / this.layout.height
    const bottomLimit = 1 - (2 * room.bottom) / this.layout.height
    const tilt = this.layout.portrait ? 1.12 : 1.02
    if (this.closeUp) {
      const [d, z] = this.layout.portrait ? [16.5, -0.4] : [12.5, -0.35]
      this.viewCentre = z
      cam.position.set(0, Math.sin(0.9) * d, z + Math.cos(0.9) * d)
      cam.lookAt(0, 0, z)
      cam.updateMatrixWorld()
      return
    }
    const corner = new Vector3()
    for (let d = 8; d < 60; d += 0.25) {
      // Slide the view until the far edge touches the top limit, then see if the rest fits.
      let lo = -20
      let hi = 20
      for (let i = 0; i < 24; i++) {
        const z = (lo + hi) / 2
        cam.position.set(0, Math.sin(tilt) * d, z + Math.cos(tilt) * d)
        this.viewCentre = z
        cam.lookAt(0, 0, z)
        cam.updateMatrixWorld()
        if (corner.set(0, 0, top).project(cam).y > topLimit) hi = z
        else lo = z
      }
      const wide = Math.max(corner.set(x, 0, top).project(cam).x, corner.set(x, 0, bottom).project(cam).x)
      if (wide <= 1 && corner.set(0, 0, bottom).project(cam).y >= bottomLimit) break
    }
  }

  /** Lets the player lean and peer around from the framed view, but never lose the table. */
  private anchor(): void {
    const { camera, controls, orbit } = this
    controls.target.set(0, 0, this.viewCentre)
    orbit.position.copy(camera.position)
    orbit.quaternion.copy(camera.quaternion)
    const { phi, radius } = new Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    controls.minAzimuthAngle = -0.4
    controls.maxAzimuthAngle = 0.4
    controls.minPolarAngle = Math.max(0.05, phi - 0.35)
    controls.maxPolarAngle = phi + 0.22
    controls.minDistance = radius * 0.72
    controls.maxDistance = radius * 1.12
    controls.update()
  }
}
