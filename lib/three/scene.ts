import * as THREE from 'three'
import maplibregl from 'maplibre-gl'
import type { LatLng } from '@/types'
import { BUILDINGS_LAYER, notebook } from '@/lib/basemap'
import { LANDMARKS, type Landmark } from './landmarks'

/**
 * The three.js layer on Detour's maps. It draws into MapLibre's own WebGL
 * context and depth buffer, so its objects stand among the extruded buildings
 * and are hidden by them like anything else on the street:
 *
 *   - landmark models in place of a few of the basemap's plain blocks
 *   - the route as a tube along the streets
 *   - a walker that travels the route during the preview
 *
 * Everything is in metres around `origin` (x east, y up, z south). The tube
 * and the walker keep a steady size on screen instead of a size on the
 * ground, the way the map's own markers and lines do.
 */

export interface WalkerPose {
  lat: number
  lng: number
  /** Direction of travel, degrees clockwise from north */
  bearing: number
  /** Metres walked so far; drives the stride */
  distance: number
}

export interface DetourSceneOptions {
  origin: LatLng
  /** Told whenever the 3D scene starts or stops being what the visitor sees */
  onShownChange?: (shown: boolean) => void
}

export interface DetourScene {
  setShown(shown: boolean): void
  setRoute(coordinates: [number, number][] | null): void
  setWalker(pose: WalkerPose | null): void
  dispose(): void
}

const LAYER_ID = 'detour-3d'
/** Below this the map is a region, not streets; the scene steps aside */
const MIN_ZOOM = 12.5
const WALKER_HEIGHT_PX = 104
const ROUTE_RADIUS_PX = 2.6
const ROUTE_MIN_RADIUS_M = 0.7
const ROUTE_MAX_STEP_M = 12
const EARTH_CIRCUMFERENCE_M = 40075016.686

// The pin of the logo: a circle that runs down to a point, R = 1, tip on the ground
const PIN_CENTRE_Y = Math.SQRT2
const PIN_HEIGHT = 1 + Math.SQRT2
const LEG_LENGTH = 1.25

class PinOutline extends THREE.Curve<THREE.Vector3> {
  constructor() {
    super()
  }

  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const side = Math.SQRT2 // length of each straight side
    const arc = Math.PI * 1.5
    const d = t * (2 * side + arc)
    if (d < side) {
      const k = d / side
      return target.set(k * Math.SQRT1_2, k * (PIN_CENTRE_Y - Math.SQRT1_2), 0)
    }
    if (d < side + arc) {
      const angle = -Math.PI / 4 + (d - side)
      return target.set(Math.cos(angle), PIN_CENTRE_Y + Math.sin(angle), 0)
    }
    const k = 1 - (d - side - arc) / side
    return target.set(-k * Math.SQRT1_2, k * (PIN_CENTRE_Y - Math.SQRT1_2), 0)
  }
}

const ROUTE_VERTEX = /* glsl */ `
  uniform float uRadius;
  uniform float uLift;
  attribute float along;
  varying float vAlong;
  varying float vUp;
  void main() {
    vAlong = along;
    vUp = normal.y;
    vec3 p = position + normal * uRadius;
    p.y += uRadius + uLift;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

const ROUTE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uBright;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uPulse;
  varying float vAlong;
  varying float vUp;
  void main() {
    float lit = 0.82 + 0.18 * vUp;
    float wave = fract((vAlong - uTime * 46.0) / 150.0);
    float band = smoothstep(0.0, 0.1, wave) * (1.0 - smoothstep(0.1, 0.42, wave));
    vec3 color = mix(uColor * lit, uBright, band * uPulse);
    gl_FragColor = vec4(color, uOpacity);
    #include <colorspace_fragment>
  }
`

interface LandmarkEntry {
  landmark: Landmark
  object: THREE.Object3D
  hiddenIds: Set<number>
  resolved: boolean
}

export function createDetourScene(map: maplibregl.Map, options: DetourSceneOptions): DetourScene {
  const { origin } = options
  const originMercator = maplibregl.MercatorCoordinate.fromLngLat([origin.lng, origin.lat], 0)
  const mercatorPerMetre = originMercator.meterInMercatorCoordinateUnits()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const scene = new THREE.Scene()
  const camera = new THREE.Camera()
  let renderer: THREE.WebGLRenderer | null = null
  let shown = true
  let sceneShown = false
  let disposed = false

  scene.add(new THREE.HemisphereLight('#fff8ec', '#b9b1a4', 2.4))
  const sun = new THREE.DirectionalLight(notebook.light, 1.5)
  sun.position.set(-0.5, 1, 0.6)
  scene.add(sun)

  function toLocal(lng: number, lat: number, target = new THREE.Vector3()): THREE.Vector3 {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0)
    return target.set((m.x - originMercator.x) / mercatorPerMetre, 0, (m.y - originMercator.y) / mercatorPerMetre)
  }

  function groundAt(lng: number, lat: number): number {
    if (!map.getTerrain()) return 0
    return map.queryTerrainElevation([lng, lat]) ?? 0
  }

  function metresPerPixel(): number {
    const latitude = map.getCenter().lat * (Math.PI / 180)
    return (EARTH_CIRCUMFERENCE_M * Math.cos(latitude)) / (512 * Math.pow(2, map.getZoom()))
  }

  // ── Shared pin parts ───────────────────────────────────
  // Stops are often the middle of a building, so their pins are drawn over the model like the
  // flat markers were; `transparent` only puts them in the pass that honours renderOrder.
  const pinInk = new THREE.MeshPhongMaterial({
    color: '#171717',
    specular: '#8a8a8a',
    shininess: 70,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  const pinGeometry = new THREE.TubeGeometry(new PinOutline(), 72, 0.092, 10, false)
  const ballGeometry = new THREE.SphereGeometry(0.56, 28, 20)
  const shadowGeometry = new THREE.CircleGeometry(0.62, 24).rotateX(-Math.PI / 2)
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: '#171717', transparent: true, opacity: 0.16, depthWrite: false })
  const ownedMaterials: THREE.Material[] = [pinInk, shadowMaterial]

  function ballMaterial(color: string, onTop: boolean): THREE.MeshPhongMaterial {
    return new THREE.MeshPhongMaterial({
      color,
      // lit from within a little, so the numeral on it stays readable in shade
      emissive: color,
      emissiveIntensity: 0.45,
      specular: '#fff1e0',
      shininess: 90,
      ...(onTop ? { transparent: true, depthTest: false, depthWrite: false } : {}),
    })
  }

  // ── Route ──────────────────────────────────────────────
  const routeUniforms = {
    uRadius: { value: 1 },
    uLift: { value: 0.35 },
    uColor: { value: new THREE.Color(notebook.accent) },
    uBright: { value: new THREE.Color('#ffc59a') },
    uOpacity: { value: 1 },
    uTime: { value: 0 },
    uPulse: { value: 0 },
  }
  const routeMaterial = new THREE.ShaderMaterial({
    uniforms: routeUniforms,
    vertexShader: ROUTE_VERTEX,
    fragmentShader: ROUTE_FRAGMENT,
  })
  // A wider, faint sleeve around the tube reads as its glow on the pale map
  const haloUniforms = {
    ...routeUniforms,
    uRadius: { value: 1 },
    uLift: { value: 0.35 },
    uOpacity: { value: 0.2 },
    uPulse: { value: 0 },
  }
  const haloMaterial = new THREE.ShaderMaterial({
    uniforms: haloUniforms,
    vertexShader: ROUTE_VERTEX,
    fragmentShader: ROUTE_FRAGMENT,
    transparent: true,
    depthWrite: false,
  })
  // Walks go through stations, arcades and passages, and some stops are inside a building.
  // Where a building covers the tube it is drawn again, fainter, so the route is never lost.
  const coveredUniforms = { ...routeUniforms, uOpacity: { value: 0.42 } }
  const coveredMaterial = new THREE.ShaderMaterial({
    uniforms: coveredUniforms,
    vertexShader: ROUTE_VERTEX,
    fragmentShader: ROUTE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.GreaterDepth,
  })
  ownedMaterials.push(routeMaterial, haloMaterial, coveredMaterial)
  const routeGroup = new THREE.Group()
  scene.add(routeGroup)
  let routeGeometry: THREE.BufferGeometry | null = null
  /** Centre line samples as [lng, lat], one per ring of the tube */
  let routeSamples: [number, number][] = []
  const RING = 8

  function setRoute(coordinates: [number, number][] | null) {
    routeGroup.clear()
    routeGeometry?.dispose()
    routeGeometry = null
    routeSamples = []
    if (!coordinates || coordinates.length < 2) {
      map.triggerRepaint()
      return
    }

    // Densify so the tube can follow the ground between street corners
    const points: THREE.Vector3[] = []
    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    for (let i = 0; i < coordinates.length; i++) {
      toLocal(coordinates[i][0], coordinates[i][1], b)
      if (i > 0) {
        const gap = a.distanceTo(b)
        if (gap < 0.05) continue
        const steps = Math.ceil(gap / ROUTE_MAX_STEP_M)
        for (let s = 1; s < steps; s++) {
          const t = s / steps
          points.push(a.clone().lerp(b, t))
          routeSamples.push([
            coordinates[i - 1][0] + (coordinates[i][0] - coordinates[i - 1][0]) * t,
            coordinates[i - 1][1] + (coordinates[i][1] - coordinates[i - 1][1]) * t,
          ])
        }
      }
      points.push(b.clone())
      routeSamples.push(coordinates[i])
      a.copy(b)
    }
    if (points.length < 2) return

    const count = points.length
    const positions = new Float32Array(count * RING * 3)
    const normals = new Float32Array(count * RING * 3)
    const along = new Float32Array(count * RING)
    const indices: number[] = []
    const up = new THREE.Vector3(0, 1, 0)
    const tangent = new THREE.Vector3()
    const side = new THREE.Vector3()
    const lift = new THREE.Vector3()
    let walked = 0
    for (let i = 0; i < count; i++) {
      if (i > 0) walked += points[i].distanceTo(points[i - 1])
      tangent.copy(points[Math.min(i + 1, count - 1)]).sub(points[Math.max(i - 1, 0)]).normalize()
      side.crossVectors(up, tangent).normalize()
      lift.crossVectors(tangent, side).normalize()
      for (let r = 0; r < RING; r++) {
        const angle = (r / RING) * Math.PI * 2
        const o = (i * RING + r) * 3
        positions[o] = points[i].x
        positions[o + 1] = 0
        positions[o + 2] = points[i].z
        normals[o] = Math.cos(angle) * side.x + Math.sin(angle) * lift.x
        normals[o + 1] = Math.cos(angle) * side.y + Math.sin(angle) * lift.y
        normals[o + 2] = Math.cos(angle) * side.z + Math.sin(angle) * lift.z
        along[i * RING + r] = walked
        if (i < count - 1) {
          const here = i * RING + r
          const next = i * RING + ((r + 1) % RING)
          indices.push(here, here + RING, next, next, here + RING, next + RING)
        }
      }
    }
    routeGeometry = new THREE.BufferGeometry()
    routeGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    routeGeometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    routeGeometry.setAttribute('along', new THREE.BufferAttribute(along, 1))
    routeGeometry.setIndex(indices)
    const halo = new THREE.Mesh(routeGeometry, haloMaterial)
    const tube = new THREE.Mesh(routeGeometry, routeMaterial)
    // the vertices are moved in the shader, so three cannot cull by their stored bounds
    const covered = new THREE.Mesh(routeGeometry, coveredMaterial)
    halo.frustumCulled = false
    tube.frustumCulled = false
    covered.frustumCulled = false
    routeGroup.add(tube, halo, covered)
    settleOnGround()
    map.triggerRepaint()
  }

  // ── Walker ─────────────────────────────────────────────
  const walker = new THREE.Group()
  walker.visible = false
  scene.add(walker)
  const walkerBody = new THREE.Group()
  walker.add(walkerBody)
  const legs: THREE.Group[] = []
  {
    // The camera follows the walker, so it is drawn over the buildings it passes behind
    const head = new THREE.Mesh(pinGeometry, pinInk)
    head.position.y = LEG_LENGTH
    head.renderOrder = 1001
    const walkerDot = ballMaterial(notebook.accent, true)
    ownedMaterials.push(walkerDot)
    const dot = new THREE.Mesh(ballGeometry, walkerDot)
    dot.position.y = LEG_LENGTH + PIN_CENTRE_Y
    dot.renderOrder = 1002
    walkerBody.add(head, dot)

    const legGeometry = new THREE.CapsuleGeometry(0.105, LEG_LENGTH - 0.1, 4, 10).translate(0, -(LEG_LENGTH - 0.1) / 2, 0)
    const footGeometry = new THREE.CapsuleGeometry(0.15, 0.36, 4, 10).rotateX(Math.PI / 2).translate(0, -LEG_LENGTH + 0.13, -0.2)
    for (const sideSign of [-1, 1]) {
      // the two sides of the pin cross at the tip and carry on as legs
      const splay = new THREE.Group()
      splay.position.y = LEG_LENGTH
      splay.rotation.z = sideSign * 0.3
      const swing = new THREE.Group()
      const leg = new THREE.Mesh(legGeometry, pinInk)
      const foot = new THREE.Mesh(footGeometry, pinInk)
      leg.renderOrder = foot.renderOrder = 1000
      swing.add(leg, foot)
      splay.add(swing)
      walkerBody.add(splay)
      legs.push(swing)
    }
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial)
    shadow.position.y = 0.03
    shadow.scale.setScalar(1.25)
    walker.add(shadow)
  }
  let walkerPose: WalkerPose | null = null

  function setWalker(pose: WalkerPose | null) {
    walkerPose = pose
    walker.visible = !!pose
    const pulse = pose && !reducedMotion ? 1 : 0
    routeUniforms.uPulse.value = pulse
    map.triggerRepaint()
  }

  // ── Landmarks ──────────────────────────────────────────
  const landmarkEntries: LandmarkEntry[] = LANDMARKS.map((landmark) => {
    const object = landmark.build()
    toLocal(landmark.lng, landmark.lat, object.position)
    scene.add(object)
    return { landmark, object, hiddenIds: new Set<number>(), resolved: landmark.hideRadius === 0 }
  })
  let baseBuildingFilter: maplibregl.FilterSpecification | null | undefined

  /** Finds the basemap's own blocks under each landmark and filters them out of the extrusion layer. */
  function hideReplacedBuildings() {
    const layer = map.getLayer(BUILDINGS_LAYER)
    if (!layer || map.getZoom() < 14) return
    const pending = landmarkEntries.filter((entry) => {
      if (entry.resolved) return false
      return map.getBounds().contains([entry.landmark.lng, entry.landmark.lat])
    })
    if (pending.length === 0) return

    const features = map.querySourceFeatures(layer.source, { sourceLayer: 'building' })
    const probe = new THREE.Vector3()
    let changed = false
    for (const entry of pending) {
      const centre = toLocal(entry.landmark.lng, entry.landmark.lat)
      for (const feature of features) {
        if (typeof feature.id !== 'number' || entry.hiddenIds.has(feature.id)) continue
        const geometry = feature.geometry
        if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') continue
        const rings = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).flat()
        const inside = rings.every((ring) =>
          ring.every(([lng, lat]) => toLocal(lng, lat, probe).distanceTo(centre) <= entry.landmark.hideRadius)
        )
        if (inside) {
          entry.hiddenIds.add(feature.id)
          changed = true
        }
      }
      if (entry.hiddenIds.size > 0) entry.resolved = true
    }
    if (!changed) return

    if (baseBuildingFilter === undefined) baseBuildingFilter = map.getFilter(BUILDINGS_LAYER) ?? null
    const ids = landmarkEntries.flatMap((entry) => Array.from(entry.hiddenIds))
    const exclude: maplibregl.FilterSpecification = ['!', ['in', ['coalesce', ['id'], -1], ['literal', ids]]]
    map.setFilter(
      BUILDINGS_LAYER,
      baseBuildingFilter ? (['all', baseBuildingFilter, exclude] as maplibregl.FilterSpecification) : exclude
    )
  }

  function restoreBuildings() {
    if (baseBuildingFilter === undefined || !map.getLayer(BUILDINGS_LAYER)) return
    map.setFilter(BUILDINGS_LAYER, baseBuildingFilter)
  }

  // ── Ground ─────────────────────────────────────────────
  /**
   * Terrain tiles arrive after the objects do, so heights are re-read whenever the map settles.
   * Says whether anything moved, so a settled map is not redrawn for nothing.
   */
  function settleOnGround(): boolean {
    let moved = false
    for (const entry of landmarkEntries) {
      const y = groundAt(entry.landmark.lng, entry.landmark.lat)
      if (Math.abs(y - entry.object.position.y) > 0.01) moved = true
      entry.object.position.y = y
    }
    if (routeGeometry) {
      const position = routeGeometry.getAttribute('position') as THREE.BufferAttribute
      let routeMoved = false
      for (let i = 0; i < routeSamples.length; i++) {
        const y = groundAt(routeSamples[i][0], routeSamples[i][1])
        if (Math.abs(y - position.getY(i * RING)) > 0.01) routeMoved = true
        for (let r = 0; r < RING; r++) position.setY(i * RING + r, y)
      }
      if (routeMoved) {
        position.needsUpdate = true
        moved = true
      }
    }
    return moved
  }

  // Redrawing from "idle" raises the next "idle": only do it when the ground actually shifted,
  // or the map would repaint on every frame for as long as the 3D view is open
  const onIdle = () => {
    if (disposed || !shown) return
    const moved = settleOnGround()
    hideReplacedBuildings()
    if (moved) map.triggerRepaint()
  }
  map.on('idle', onIdle)

  // ── Frame ──────────────────────────────────────────────
  const mapMatrix = new THREE.Matrix4()
  const modelMatrix = new THREE.Matrix4()
  const viewProjection = new THREE.Matrix4()
  const cameraOffset = new THREE.Matrix4()
  const startedAt = performance.now()

  /** Where the viewer's eye is, in scene metres, worked out from the map's centre, pitch and bearing. */
  function placeCamera(mpp: number) {
    const centre = map.getCenter()
    const pitch = THREE.MathUtils.degToRad(map.getPitch())
    const bearing = THREE.MathUtils.degToRad(map.getBearing())
    const fov = THREE.MathUtils.degToRad(map.transform.fov)
    const distance = ((map.getCanvas().clientHeight / 2) / Math.tan(fov / 2)) * mpp
    const back = Math.sin(pitch) * distance
    toLocal(centre.lng, centre.lat, camera.position)
    camera.position.x -= Math.sin(bearing) * back
    camera.position.z += Math.cos(bearing) * back
    camera.position.y = groundAt(centre.lng, centre.lat) + Math.cos(pitch) * distance
  }

  function noteShown(next: boolean) {
    if (next === sceneShown) return
    sceneShown = next
    options.onShownChange?.(next)
  }

  const layer: maplibregl.CustomLayerInterface = {
    id: LAYER_ID,
    type: 'custom',
    renderingMode: '3d',
    onAdd(_map, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGLRenderingContext, antialias: true })
      renderer.autoClear = false
    },
    render(_gl, args) {
      if (!renderer || disposed) return
      const active = shown && map.getZoom() >= MIN_ZOOM
      noteShown(active)
      if (!active) return

      const mpp = metresPerPixel()

      const radius = Math.max(ROUTE_MIN_RADIUS_M, ROUTE_RADIUS_PX * mpp)
      routeUniforms.uRadius.value = radius
      haloUniforms.uRadius.value = radius * 2.7
      haloUniforms.uLift.value = routeUniforms.uLift.value - radius * 1.7
      routeUniforms.uTime.value = (performance.now() - startedAt) / 1000

      if (walkerPose) {
        const scale = (WALKER_HEIGHT_PX * mpp) / (PIN_HEIGHT + LEG_LENGTH)
        toLocal(walkerPose.lng, walkerPose.lat, walker.position)
        walker.position.y = groundAt(walkerPose.lng, walkerPose.lat)
        walker.scale.setScalar(scale)
        walker.rotation.y = -THREE.MathUtils.degToRad(walkerPose.bearing)
        const stride = (walkerPose.distance / (scale * 1.5)) * Math.PI
        legs[0].rotation.x = Math.sin(stride) * 0.62
        legs[1].rotation.x = -Math.sin(stride) * 0.62
        walkerBody.position.y = Math.abs(Math.cos(stride)) * 0.09
        walkerBody.rotation.z = Math.sin(stride) * 0.05
      }

      // MapLibre hands over one matrix from this scene's metres to the screen. The camera
      // is given its true position as well, so highlights fall where the viewer would see them.
      mapMatrix.fromArray(args.defaultProjectionData.mainMatrix)
      modelMatrix.fromArray(map.transform.getMatrixForModel([origin.lng, origin.lat], 0))
      viewProjection.multiplyMatrices(mapMatrix, modelMatrix)
      placeCamera(mpp)

      cameraOffset.makeTranslation(camera.position.x, camera.position.y, camera.position.z)
      camera.projectionMatrix.multiplyMatrices(viewProjection, cameraOffset)
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

      renderer.resetState()
      renderer.render(scene, camera)
      if (routeUniforms.uPulse.value > 0) map.triggerRepaint()
    },
  }

  // Straight after the extrusions: above every ground layer, sharing depth with the buildings, under the labels
  const styleLayers = map.getStyle().layers ?? []
  const buildingsAt = styleLayers.findIndex((l) => l.id === BUILDINGS_LAYER)
  const before =
    buildingsAt >= 0 ? styleLayers[buildingsAt + 1]?.id : styleLayers.find((l) => l.type === 'symbol' && l.layout?.['text-field'])?.id
  map.addLayer(layer, before)

  return {
    setShown(next) {
      shown = next
      if (!next) noteShown(false)
      map.triggerRepaint()
    },
    setRoute,
    setWalker,
    dispose() {
      disposed = true
      map.off('idle', onIdle)
      noteShown(false)
      try {
        restoreBuildings()
        if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID)
      } catch {
        // the map is already gone
      }
      routeGeometry?.dispose()
      pinGeometry.dispose()
      ballGeometry.dispose()
      shadowGeometry.dispose()
      ownedMaterials.forEach((material) => material.dispose())
      renderer?.dispose()
    },
  }
}
