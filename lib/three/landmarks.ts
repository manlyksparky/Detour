import * as THREE from 'three'

/**
 * Hand-built models of a few London landmarks, in metres with y up, x east
 * and z south. Each replaces the plain extruded blocks the basemap draws at
 * the same spot (see `hideRadius`).
 */
export interface Landmark {
  id: string
  lng: number
  lat: number
  /** Basemap building parts that lie wholly inside this radius (metres) are hidden; 0 keeps them all */
  hideRadius: number
  build: () => THREE.Object3D
}

const stone = new THREE.MeshLambertMaterial({ color: '#ddd5c6' })
const stoneDark = new THREE.MeshLambertMaterial({ color: '#c3baa9' })
const slate = new THREE.MeshLambertMaterial({ color: '#6b655f' })
const bronze = new THREE.MeshLambertMaterial({ color: '#57534e' })
const white = new THREE.MeshLambertMaterial({ color: '#ffffff' })
const steel = new THREE.MeshLambertMaterial({ color: '#8f8a85' })
const glass = new THREE.MeshLambertMaterial({ color: '#7fa3b8' })
const ink = new THREE.MeshLambertMaterial({ color: '#1c1917' })
const gilt = new THREE.MeshLambertMaterial({ color: '#d9b25f' })

function box(w: number, h: number, d: number, y: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  mesh.position.y = y + h / 2
  return mesh
}

/** A square frustum whose sides (not corners) measure `bottom` and `top` across. */
function pyramid(bottom: number, top: number, h: number, y: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top / Math.SQRT2, bottom / Math.SQRT2, h, 4), material)
  mesh.rotation.y = Math.PI / 4
  mesh.position.y = y + h / 2
  return mesh
}

function cylinder(rTop: number, rBottom: number, h: number, y: number, material: THREE.Material, sides = 20): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, sides), material)
  mesh.position.y = y + h / 2
  return mesh
}

/** A rod between two points. */
function rod(from: THREE.Vector3, to: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const length = from.distanceTo(to)
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), material)
  mesh.position.copy(from).add(to).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize())
  return mesh
}

function elizabethTower(): THREE.Object3D {
  const tower = new THREE.Group()
  const width = 12.4

  tower.add(box(width, 54, width, 0, stone))
  // corner buttresses and the vertical ribs that give the shaft its grain
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const buttress = box(1.5, 55, 1.5, 0, stoneDark)
      buttress.position.x = sx * (width / 2 - 0.3)
      buttress.position.z = sz * (width / 2 - 0.3)
      tower.add(buttress)
    }
  }
  for (let side = 0; side < 4; side++) {
    const face = new THREE.Group()
    for (const offset of [-2.6, 0, 2.6]) {
      const rib = box(0.5, 50, 0.3, 3, stoneDark)
      rib.position.x = offset
      rib.position.z = width / 2 + 0.08
      face.add(rib)
    }

    // the clock: an opal dial in an ink ring, hands at ten to two
    const dial = new THREE.Mesh(new THREE.CircleGeometry(3.5, 40), white)
    dial.position.set(0, 58.6, 7.02)
    const rim = new THREE.Mesh(new THREE.RingGeometry(3.45, 3.95, 40), ink)
    rim.position.set(0, 58.6, 7.05)
    const hour = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 2.1), ink)
    hour.position.set(-0.85, 59.25, 7.08)
    hour.rotation.z = Math.PI / 3.2
    const minute = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 3.1), ink)
    minute.position.set(1.1, 59.5, 7.08)
    minute.rotation.z = -Math.PI / 3.6
    face.add(dial, rim, hour, minute)

    // belfry openings
    for (const offset of [-3, 0, 3]) {
      const opening = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 4.2), bronze)
      opening.position.set(offset, 67.2, 6.02)
      face.add(opening)
    }
    face.rotation.y = (side * Math.PI) / 2
    tower.add(face)
  }

  tower.add(box(14, 9.4, 14, 54, stone)) // clock stage
  tower.add(box(14.8, 0.8, 14.8, 53.4, stoneDark))
  tower.add(box(14.8, 0.8, 14.8, 63.2, stoneDark))
  tower.add(box(12, 6.6, 12, 64, stone)) // belfry
  tower.add(pyramid(13, 7.4, 9.5, 70.6, slate))
  tower.add(box(6.6, 4.6, 6.6, 80.1, gilt)) // lantern
  tower.add(pyramid(7.4, 0.5, 10.5, 84.7, slate))
  tower.add(cylinder(0.18, 0.18, 2.6, 95, gilt, 8))
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pinnacle = pyramid(1.5, 0.1, 5.5, 64, stoneDark)
      pinnacle.position.x = sx * 6.4
      pinnacle.position.z = sz * 6.4
      tower.add(pinnacle)
    }
  }

  tower.rotation.y = THREE.MathUtils.degToRad(-6.2)
  return tower
}

function nelsonsColumn(): THREE.Object3D {
  const column = new THREE.Group()
  column.add(box(11.6, 1.3, 11.6, 0, stoneDark))
  column.add(box(10, 1.3, 10, 1.3, stone))
  column.add(box(8.4, 1.3, 8.4, 2.6, stoneDark))
  column.add(box(5.4, 9.6, 5.4, 3.9, stone))
  for (let side = 0; side < 4; side++) {
    // the bronze relief on each face of the pedestal
    const relief = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 5.4), bronze)
    relief.position.set(0, 8.8, 2.72)
    const face = new THREE.Group()
    face.add(relief)
    face.rotation.y = (side * Math.PI) / 2
    column.add(face)
  }
  column.add(box(6.4, 0.9, 6.4, 13.5, stoneDark))
  column.add(cylinder(1.75, 1.75, 0.9, 14.4, stoneDark, 24))
  column.add(cylinder(1.3, 1.6, 28.4, 15.3, stone, 24))
  column.add(cylinder(2.5, 1.35, 2.2, 43.7, stoneDark, 16)) // capital
  column.add(box(4.6, 0.7, 4.6, 45.9, stoneDark))
  column.add(cylinder(1, 1.2, 1.2, 46.6, stone, 16))

  // the Admiral, looking south down Whitehall
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 2.5, 4, 12), bronze)
  body.position.y = 49.8
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 10), bronze)
  head.position.y = 52.1
  const hat = box(1.5, 0.28, 0.6, 52.45, bronze)
  column.add(body, head, hat)

  column.rotation.y = THREE.MathUtils.degToRad(16)
  return column
}

function londonEye(): THREE.Object3D {
  const eye = new THREE.Group()
  const hubHeight = 70
  const radius = 60
  const wheel = new THREE.Group()
  wheel.position.y = hubHeight

  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 1.7, 8, 96), white)
  const innerRim = new THREE.Mesh(new THREE.TorusGeometry(radius - 3.4, 0.9, 6, 96), white)
  wheel.add(rim, innerRim)

  const capsuleShape = new THREE.SphereGeometry(2.7, 14, 10)
  const count = 32
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2
    const direction = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0)
    wheel.add(rod(new THREE.Vector3(0, 0, -2.6), direction.clone().multiplyScalar(radius - 3.4), 0.3, steel))
    wheel.add(rod(new THREE.Vector3(0, 0, 2.6), direction.clone().multiplyScalar(radius - 3.4), 0.3, steel))
    wheel.add(rod(direction.clone().multiplyScalar(radius - 3.4), direction.clone().multiplyScalar(radius), 0.3, steel))

    const capsule = new THREE.Mesh(capsuleShape, glass)
    capsule.position.copy(direction).multiplyScalar(radius + 4.2)
    capsule.scale.set(1.85, 1, 1)
    const mount = new THREE.Mesh(new THREE.TorusGeometry(2.9, 0.3, 6, 20), white)
    mount.position.copy(capsule.position)
    mount.rotation.y = Math.PI / 2
    wheel.add(capsule, mount)
  }

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 9, 20), white)
  hub.rotation.x = Math.PI / 2
  wheel.add(hub)
  eye.add(wheel)

  // the spindle is held from the landward side by an A-frame
  const spindleEnd = new THREE.Vector3(0, hubHeight, 14)
  eye.add(rod(new THREE.Vector3(0, hubHeight, 0), spindleEnd, 1.9, white))
  eye.add(rod(spindleEnd, new THREE.Vector3(-21, 0, 34), 1.7, white))
  eye.add(rod(spindleEnd, new THREE.Vector3(21, 0, 34), 1.7, white))
  eye.add(rod(spindleEnd, new THREE.Vector3(0, 0, 58), 0.35, steel))

  // wheel face along the river bank (bearing 7°), frame on the east side
  eye.rotation.y = THREE.MathUtils.degToRad(83)
  return eye
}

export const LANDMARKS: Landmark[] = [
  { id: 'elizabeth-tower', lng: -0.124573, lat: 51.5007, hideRadius: 11, build: elizabethTower },
  { id: 'nelsons-column', lng: -0.12793, lat: 51.507757, hideRadius: 9.5, build: nelsonsColumn },
  { id: 'london-eye', lng: -0.11958, lat: 51.50333, hideRadius: 0, build: londonEye },
]
