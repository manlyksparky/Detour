import type { LatLng, UserLocation, WikiArticle, TourStop } from '@/types'
import { isPlaceArticle } from './tour'

export const TOUR_MAX_STOPS = 15
export const WALKING_SPEED_MPM = 80 // metres per minute ≈ 4.8 km/h

/** What the browser will do when Detour asks where the visitor is. */
export type LocationAccess = 'granted' | 'prompt' | 'denied' | 'unsupported'

export async function locationAccess(): Promise<LocationAccess> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported'
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' })
    return status.state
  } catch {
    // no Permissions API (older Safari): asking is the only way to find out
    return 'prompt'
  }
}

/**
 * Where the visitor is, anywhere in the world. The browser asks for permission
 * unless it already has it. Null when they decline or no fix arrives in time.
 */
export function getUserLocation(): Promise<LatLng | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null)
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 15000, maximumAge: 60000 }
    )
  })
}

/**
 * Follow the device as it moves, so the map can draw "you are here".
 * Returns a function that stops watching.
 */
export function watchUserLocation(onFix: (loc: UserLocation) => void): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return () => {}
  const id = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords
      onFix({ lat, lng, accuracy })
    },
    () => {
      // denied or unavailable: the map simply has no dot
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
  )
  return () => navigator.geolocation.clearWatch(id)
}

export function haversineDistance(a: LatLng, b: LatLng): number {
  const R = 6371000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const x =
    sinDLat * sinDLat +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      sinDLng *
      sinDLng
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
}

export function nearestNeighbourOrder(
  stops: WikiArticle[],
  start: LatLng
): WikiArticle[] {
  if (stops.length <= 1) return stops
  const remaining = [...stops]
  const ordered: WikiArticle[] = []
  let current = start
  while (remaining.length > 0) {
    let closestIdx = 0
    let closestDist = Infinity
    remaining.forEach((stop, i) => {
      const d = haversineDistance(current, { lat: stop.lat, lng: stop.lng })
      if (d < closestDist) {
        closestDist = d
        closestIdx = i
      }
    })
    const next = remaining.splice(closestIdx, 1)[0]
    ordered.push(next)
    current = { lat: next.lat, lng: next.lng }
  }
  return ordered
}

export function calculateWalkingTime(meters: number): number {
  return Math.max(0, Math.round(meters / WALKING_SPEED_MPM))
}

export function computeTourStops(
  articles: WikiArticle[],
  startLat: number,
  startLng: number,
  options: { curated?: boolean } = {}
): TourStop[] {
  if (articles.length === 0) return []

  // Hand-picked stops are trusted; otherwise keep places you can stand at.
  // Then take the closest TOUR_MAX_STOPS by distance from the centre.
  const pool = options.curated ? articles : articles.filter(isPlaceArticle)
  const selected = [...pool]
    .sort((a, b) => a.distance - b.distance)
    .slice(0, TOUR_MAX_STOPS)

  // Order with nearest-neighbour heuristic starting from center
  const ordered = nearestNeighbourOrder(selected, { lat: startLat, lng: startLng })

  // Annotate each stop with distance + time from the previous
  return ordered.map((article, i) => {
    const prev = i === 0
      ? { lat: startLat, lng: startLng }
      : { lat: ordered[i - 1].lat, lng: ordered[i - 1].lng }
    const distFromPrev = Math.round(haversineDistance(prev, { lat: article.lat, lng: article.lng }))
    return {
      ...article,
      order: i + 1,
      distFromPrev,
      timeFromPrev: calculateWalkingTime(distFromPrev),
    }
  })
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)}m`
  return `${(meters / 1000).toFixed(1)}km`
}
