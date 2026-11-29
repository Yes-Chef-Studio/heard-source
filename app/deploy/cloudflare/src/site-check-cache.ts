// Answers the widget's "may I show myself on this site?" from Cloudflare's edge.
//
// Every page view of every site the script is on asks this, including live sites where the answer
// is no. Sending each of those to the container would make visitors wait for Virginia (or for a
// sleeping container to wake). An answer is kept for ten minutes. Once it is a minute old it is
// still used, and refreshed in the background, so a change to a key's site list shows up from the
// next visit. This only decides whether the tab appears: every submission is checked by the API.
export const SITE_CHECK_PATH = "/api/embed/site-check"

const KEEP_SECONDS = 600
const FRESH_MS = 60_000
const STORED_AT = "x-heard-stored-at"
// A real key is far shorter; anything else isn't worth a cache entry.
const MAX_PART_LENGTH = 200

interface SiteCheckDeps {
  cache: Pick<Cache, "match" | "put">
  forward: () => Promise<Response>
  waitUntil: (work: Promise<unknown>) => void
  now?: () => number
}

// The answer depends on the key and the asking site, and nothing else. Requests that don't state
// their site in Origin (Heard's own pages) are left to the API, which has other ways to tell.
function cacheKeyFor(request: Request): string | null {
  if (request.method !== "GET") return null
  const key = new URL(request.url).searchParams.get("key")?.trim()
  const origin = request.headers.get("origin")
  if (!key || !origin || origin === "null") return null
  if (key.length > MAX_PART_LENGTH || origin.length > MAX_PART_LENGTH) {
    return null
  }
  const url = new URL(SITE_CHECK_PATH, request.url)
  url.searchParams.set("key", key)
  url.searchParams.set("origin", origin)
  return url.href
}

export async function answerSiteCheck(
  request: Request,
  deps: SiteCheckDeps
): Promise<Response> {
  const cacheKey = cacheKeyFor(request)
  if (!cacheKey) return deps.forward()
  const now = deps.now ?? Date.now

  const fetchAndStore = async (): Promise<Response> => {
    const response = await deps.forward()
    if (response.status !== 200) return response
    const stored = new Response(response.clone().body, response)
    stored.headers.set("cache-control", `public, max-age=${KEEP_SECONDS}`)
    stored.headers.set(STORED_AT, String(now()))
    stored.headers.delete("set-cookie")
    // The origin is part of the cache key, so the entry doesn't vary by it any further.
    stored.headers.delete("vary")
    deps.waitUntil(deps.cache.put(cacheKey, stored).catch(() => undefined))
    return response
  }

  const cached = await deps.cache.match(cacheKey).catch(() => undefined)
  if (!cached) return fetchAndStore()

  if (now() - Number(cached.headers.get(STORED_AT)) > FRESH_MS) {
    deps.waitUntil(fetchAndStore().catch(() => undefined))
  }
  const response = new Response(cached.body, cached)
  response.headers.set("cache-control", "private, max-age=60")
  response.headers.set("vary", "Origin")
  response.headers.delete(STORED_AT)
  return response
}
