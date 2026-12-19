import type { WikiArticle } from '@/types'
import { NextRequest } from 'next/server'
import { fetchWithTimeout, rateLimit } from '@/lib/server/guard'

const WIKI_API = 'https://en.wikipedia.org/w/api.php'
const HEADERS = { 'User-Agent': 'LondonDetour/1.0 (personal project)' }
const RATE_LIMIT_PER_MINUTE = 120
/** MediaWiki accepts at most 50 page ids per query */
const MAX_PAGE_IDS = 50
const RADIUS_MIN = 10
const RADIUS_MAX = 10000
const MAX_SECTIONS = 5
const MAX_SECTION_CHARS = 3000

interface GeoSearchPage {
  pageid: number
  title: string
  lat: number
  lon: number
  dist: number
}

interface QueryPage {
  pageid?: number
  title?: string
  missing?: boolean
  extract?: string
  description?: string
  fullurl?: string
  thumbnail?: { source?: string }
  coordinates?: { lat: number; lon: number }[]
}

// Bounded in-memory caches: a long-lived server must not grow without limit
const SUMMARY_CACHE_MAX = 200
const summaryCache = new Map<number, Partial<WikiArticle>>()

// Nearby searches repeat whenever the visitor zooms back to a spot; keep them a few minutes
const NEARBY_CACHE_MAX = 100
const NEARBY_TTL_MS = 5 * 60 * 1000
const nearbyCache = new Map<string, { at: number; articles: WikiArticle[] }>()
function rememberNearby(key: string, articles: WikiArticle[]) {
  if (nearbyCache.size >= NEARBY_CACHE_MAX) {
    const oldest = nearbyCache.keys().next().value
    if (oldest !== undefined) nearbyCache.delete(oldest)
  }
  nearbyCache.set(key, { at: Date.now(), articles })
}
function rememberSummary(pageid: number, summary: Partial<WikiArticle>) {
  if (summaryCache.size >= SUMMARY_CACHE_MAX) {
    const oldest = summaryCache.keys().next().value
    if (oldest !== undefined) summaryCache.delete(oldest)
  }
  summaryCache.set(pageid, summary)
}

function parsePageId(value: string): number | null {
  if (!/^\d{1,12}$/.test(value)) return null
  const id = Number(value)
  return id > 0 ? id : null
}

function parseCoordinate(value: string | null, limit: number): number | null {
  if (value === null || value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null
}

/** Only links and images that really point at Wikimedia are passed on to the browser. */
function wikimediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    const trusted = url.hostname.endsWith('.wikipedia.org') || url.hostname.endsWith('.wikimedia.org')
    return url.protocol === 'https:' && trusted ? url.toString() : undefined
  } catch {
    return undefined
  }
}

function wikiQuery(params: Record<string, string>): Promise<Response> {
  const url = new URL(WIKI_API)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  url.searchParams.set('action', 'query')
  url.searchParams.set('format', 'json')
  url.searchParams.set('formatversion', '2')
  return fetchWithTimeout(url, { headers: HEADERS })
}

function trimToParagraphs(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const kept: string[] = []
  let used = 0
  for (const paragraph of text.split('\n')) {
    if (used + paragraph.length > maxChars && kept.length > 0) break
    kept.push(paragraph)
    used += paragraph.length + 1
  }
  return kept.join('\n')
}

const SKIPPED_SECTIONS = new Set([
  'See also', 'References', 'External links', 'Notes',
  'Further reading', 'Bibliography', 'Citations', 'Footnotes', 'Sources', 'Gallery',
])

/**
 * Splits a plain-text extract (headings marked wiki-style, "== Title ==") into
 * the lead and its top-level sections. Everything stays plain text, so the
 * browser never has to trust upstream markup.
 */
function splitExtract(extract: string): { lead: string; sections: { title: string; text: string }[] } {
  const tidy = (text: string) =>
    text
      .replace(/^={3,}\s*(.+?)\s*={3,}$/gm, '$1')
      .replace(/\n{2,}/g, '\n')
      .trim()

  const parts = extract.split(/^==(?!=)\s*(.+?)\s*==\s*$/m)
  const sections: { title: string; text: string }[] = []
  for (let i = 1; i + 1 < parts.length && sections.length < MAX_SECTIONS; i += 2) {
    const title = parts[i].trim()
    const text = trimToParagraphs(tidy(parts[i + 1]), MAX_SECTION_CHARS)
    if (text && !SKIPPED_SECTIONS.has(title)) sections.push({ title, text })
  }
  return { lead: tidy(parts[0] ?? ''), sections }
}

async function summaries(ids: number[]): Promise<Response> {
  try {
    const res = await wikiQuery({
      pageids: ids.join('|'),
      prop: 'extracts|pageimages|info',
      exintro: 'true',
      explaintext: 'true',
      exsentences: '3',
      // list thumbnails are drawn at 64px; Wikimedia serves the next standard width up (250px)
      pithumbsize: '200',
      inprop: 'url',
    })
    if (!res.ok) return Response.json([])

    const data = await res.json()
    const pages: QueryPage[] = Array.isArray(data?.query?.pages) ? data.query.pages : []
    const results: Partial<WikiArticle>[] = pages
      .filter((page) => !page.missing && typeof page.pageid === 'number')
      .map((page) => {
        const result: Partial<WikiArticle> = {
          pageid: page.pageid,
          title: String(page.title ?? ''),
          extract: typeof page.extract === 'string' ? page.extract : '',
          url: wikimediaUrl(page.fullurl),
        }
        const thumbnail = wikimediaUrl(page.thumbnail?.source)
        if (thumbnail) result.thumbnail = thumbnail
        return result
      })
    return Response.json(results)
  } catch {
    return Response.json([])
  }
}

/** The page is looked up by its id alone, so a caller cannot file one article's text under another's id. */
async function article(pageid: number): Promise<Response> {
  const cached = summaryCache.get(pageid)
  if (cached) return Response.json(cached)

  try {
    const res = await wikiQuery({
      pageids: pageid.toString(),
      prop: 'extracts|pageimages|info|description|coordinates',
      explaintext: 'true',
      exsectionformat: 'wiki',
      piprop: 'thumbnail',
      pithumbsize: '800',
      inprop: 'url',
    })
    if (!res.ok) return Response.json({})

    const data = await res.json()
    const page: QueryPage | undefined = data?.query?.pages?.[0]
    if (!page || page.missing || page.pageid !== pageid || typeof page.title !== 'string') {
      return Response.json({})
    }

    const { lead, sections } = splitExtract(typeof page.extract === 'string' ? page.extract : '')
    const summary: Partial<WikiArticle> = {
      pageid,
      title: page.title,
      extract: lead.split('\n')[0] || undefined,
      url: wikimediaUrl(page.fullurl) ?? `https://en.wikipedia.org/?curid=${pageid}`,
    }
    if (lead) summary.leadText = lead
    if (sections.length > 0) summary.sections = sections
    if (typeof page.description === 'string') summary.description = page.description
    const hero = wikimediaUrl(page.thumbnail?.source)
    if (hero) summary.heroImage = hero
    const point = page.coordinates?.[0]
    if (point && Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
      summary.lat = point.lat
      summary.lng = point.lon
    }

    rememberSummary(pageid, summary)
    return Response.json(summary)
  } catch {
    return Response.json({})
  }
}

async function nearby(lat: number, lng: number, radius: number): Promise<Response> {
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)},${radius}`
  const cached = nearbyCache.get(cacheKey)
  if (cached && Date.now() - cached.at < NEARBY_TTL_MS) return Response.json(cached.articles)

  try {
    const res = await wikiQuery({
      list: 'geosearch',
      gscoord: `${lat}|${lng}`,
      gsradius: radius.toString(),
      gslimit: '50',
    })
    if (!res.ok) return Response.json({ error: 'Wikipedia unavailable' }, { status: 502 })

    const data = await res.json()
    const pages: GeoSearchPage[] = Array.isArray(data?.query?.geosearch) ? data.query.geosearch : []
    if (pages.length === 0) {
      rememberNearby(cacheKey, [])
      return Response.json([])
    }

    // Batch-enrich with thumbnails + short extracts in one follow-up call
    const enriched = new Map<number, QueryPage>()
    try {
      const enrichRes = await wikiQuery({
        pageids: pages.map((p) => p.pageid).join('|'),
        prop: 'pageimages|extracts|description',
        exintro: 'true',
        explaintext: 'true',
        exsentences: '2',
        pithumbsize: '200',
      })
      if (enrichRes.ok) {
        const enrichData = await enrichRes.json()
        const enrichPages: QueryPage[] = Array.isArray(enrichData?.query?.pages) ? enrichData.query.pages : []
        for (const page of enrichPages) {
          if (typeof page.pageid === 'number') enriched.set(page.pageid, page)
        }
      }
    } catch {
      // thumbnails are best-effort; continue with geo data only
    }

    const articles: WikiArticle[] = pages.map((p) => {
      const extra = enriched.get(p.pageid)
      return {
        pageid: p.pageid,
        title: p.title,
        lat: p.lat,
        lng: p.lon,
        distance: p.dist,
        thumbnail: wikimediaUrl(extra?.thumbnail?.source),
        extract: typeof extra?.extract === 'string' ? extra.extract : '',
        description: typeof extra?.description === 'string' ? extra.description : undefined,
      }
    })

    rememberNearby(cacheKey, articles)
    return Response.json(articles)
  } catch {
    return Response.json({ error: 'Wikipedia unavailable' }, { status: 502 })
  }
}

export async function GET(request: NextRequest) {
  const limited = rateLimit(request, 'wikipedia', RATE_LIMIT_PER_MINUTE)
  if (limited) return limited

  const { searchParams } = request.nextUrl

  // Batch mode: short summaries for several pages at once
  const pageIdsParam = searchParams.get('pageids')
  if (pageIdsParam !== null) {
    const ids = Array.from(new Set(pageIdsParam.split(',').map(parsePageId)))
    if (ids.length === 0 || ids.length > MAX_PAGE_IDS || ids.includes(null)) {
      return Response.json({ error: 'Invalid pageids' }, { status: 400 })
    }
    return summaries(ids as number[])
  }

  const pageIdParam = searchParams.get('pageid')
  if (pageIdParam !== null) {
    const pageid = parsePageId(pageIdParam)
    if (pageid === null) return Response.json({ error: 'Invalid pageid' }, { status: 400 })
    return article(pageid)
  }

  const lat = parseCoordinate(searchParams.get('lat'), 90)
  const lng = parseCoordinate(searchParams.get('lng'), 180)
  const radiusParam = parseCoordinate(searchParams.get('radius'), Number.MAX_SAFE_INTEGER)
  if (lat === null || lng === null || radiusParam === null) {
    return Response.json({ error: 'Invalid or missing params: lat, lng, radius' }, { status: 400 })
  }
  const radius = Math.min(Math.max(Math.round(radiusParam), RADIUS_MIN), RADIUS_MAX)
  return nearby(lat, lng, radius)
}
