/**
 * Request guards shared by the API routes: per-client rate limiting, a
 * same-origin check for endpoints that spend money, and upstream fetches
 * that cannot hang.
 *
 * The rate limiter lives in process memory. On serverless hosts each instance
 * keeps its own counts, so it slows abuse down without being a hard quota;
 * put a shared store (or the host's firewall rules) in front for real traffic.
 */

const WINDOW_MS = 60_000
const MAX_TRACKED = 5000
const hits = new Map<string, { count: number; resetAt: number }>()

function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || request.headers.get('x-real-ip') || 'unknown'
}

function makeRoom(now: number) {
  hits.forEach((entry, key) => {
    if (entry.resetAt <= now) hits.delete(key)
  })
  while (hits.size >= MAX_TRACKED) {
    const oldest = hits.keys().next().value
    if (oldest === undefined) break
    hits.delete(oldest)
  }
}

/** A 429 response when this client is over `limit` requests a minute for `bucket`, otherwise null. */
export function rateLimit(request: Request, bucket: string, limit: number): Response | null {
  const now = Date.now()
  const key = `${bucket}:${clientKey(request)}`
  let entry = hits.get(key)
  if (!entry || entry.resetAt <= now) {
    if (hits.size >= MAX_TRACKED) makeRoom(now)
    entry = { count: 0, resetAt: now + WINDOW_MS }
    hits.set(key, entry)
  }
  entry.count += 1
  if (entry.count <= limit) return null
  return Response.json(
    { error: 'Too many requests' },
    { status: 429, headers: { 'Retry-After': Math.ceil((entry.resetAt - now) / 1000).toString() } }
  )
}

/** True when a browser request comes from this site's own pages. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (origin) {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }
  return request.headers.get('sec-fetch-site') === 'same-origin'
}

export function fetchWithTimeout(url: string | URL, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}
