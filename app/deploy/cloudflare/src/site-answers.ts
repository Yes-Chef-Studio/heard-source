// Remembers the API's answers to the widget's "may I show myself on this site?", so that answering
// doesn't need the App container.
//
// The script is usually on a client's live site too, where the answer is always no. Without this,
// those visitors keep the container awake all day and wait on it when it is slow or frozen. The
// answers live in the App object's own storage, which works while the container sleeps. (In front of
// it is the edge cache, site-check-cache.ts.)
export const SITE_CHECK_PATH = "/api/embed/site-check"

const FRESH_MS = 60_000
// While the container sleeps, a "no" is trusted for a day: that is how long a change made directly
// in the database can go unnoticed. Changes made in the dashboard clear the answers (below).
const KEEP_NO_MS = 24 * 3_600_000
// A "yes" can be trusted for longer: showing the tab wakes the container, which then corrects it.
const KEEP_YES_MS = 7 * 24 * 3_600_000
const MAX_ANSWERS = 5000
// A real key or origin is far shorter; anything else isn't worth keeping.
const MAX_PART_LENGTH = 200
// The API itself remembers answers for a minute, so don't keep what it says right after a change.
const SETTLE_MS = 90_000
const SITE_SETTINGS_CHANGE = /^\/rpc\/(captureKey|project)\/(?!list$|get$)/

export interface StoredAnswer {
  body: string
  headers: [string, string][]
  storedAt: number
}

export interface SiteAnswersDeps {
  get: (id: string) => StoredAnswer | null
  put: (id: string, answer: StoredAnswer, limit: number) => void
  clear: () => void
  isRunning: () => boolean
  // Through the library: wakes the container and keeps it awake.
  ask: (request: Request) => Promise<Response>
  // Straight to a running container, without keeping it awake.
  askQuietly: (request: Request) => Promise<Response>
  waitUntil: (work: Promise<unknown>) => void
  now: () => number
}

function idFor(request: Request): string | null {
  if (request.method !== "GET") return null
  const url = new URL(request.url)
  if (url.pathname !== SITE_CHECK_PATH) return null
  const key = url.searchParams.get("key")?.trim()
  const origin = request.headers.get("origin")
  if (!key || !origin || origin === "null") return null
  if (key.length > MAX_PART_LENGTH || origin.length > MAX_PART_LENGTH) {
    return null
  }
  return `${key}\n${origin}`
}

function isAllowed(answer: StoredAnswer): boolean {
  try {
    return (JSON.parse(answer.body) as { allowed?: unknown }).allowed === true
  } catch {
    return false
  }
}

const toResponse = (answer: StoredAnswer) =>
  new Response(answer.body, { headers: answer.headers, status: 200 })

export class SiteAnswers {
  private changedAt = Number.NEGATIVE_INFINITY
  private readonly refreshing = new Set<string>()
  private readonly deps: SiteAnswersDeps

  constructor(deps: SiteAnswersDeps) {
    this.deps = deps
  }

  // Null when the request isn't a site check this can answer: forward it as usual.
  async answer(request: Request): Promise<Response | null> {
    const id = idFor(request)
    if (!id) return null
    const { deps } = this
    const stored = deps.get(id)
    if (!stored) return this.keep(id, await deps.ask(request))

    const age = deps.now() - stored.storedAt
    if (age < FRESH_MS) return toResponse(stored)
    if (deps.isRunning()) {
      this.refresh(id, request)
      return toResponse(stored)
    }
    const keepFor = isAllowed(stored) ? KEEP_YES_MS : KEEP_NO_MS
    if (age < keepFor) return toResponse(stored)
    const fresh = await deps.ask(request)
    return fresh.ok ? this.keep(id, fresh) : toResponse(stored)
  }

  // Call after every other request: a change to a project's sites or colour drops the answers.
  noticeChange(request: Request): void {
    const { pathname } = new URL(request.url)
    if (request.method !== "POST" || !SITE_SETTINGS_CHANGE.test(pathname)) {
      return
    }
    this.changedAt = this.deps.now()
    this.deps.clear()
  }

  private refresh(id: string, request: Request): void {
    if (this.refreshing.has(id)) return
    this.refreshing.add(id)
    const work = this.deps
      .askQuietly(request)
      .then((response) => this.keep(id, response))
      .catch(() => undefined)
      .finally(() => this.refreshing.delete(id))
    this.deps.waitUntil(work)
  }

  private async keep(id: string, response: Response): Promise<Response> {
    if (response.status !== 200) return response
    const now = this.deps.now()
    const body = await response.text()
    const headers = [...response.headers].filter(
      ([name]) =>
        !["set-cookie", "content-length", "content-encoding", "date"].includes(
          name
        )
    ) as [string, string][]
    const answer = { body, headers, storedAt: now }
    if (now - this.changedAt >= SETTLE_MS) {
      this.deps.put(id, answer, MAX_ANSWERS)
    }
    return toResponse(answer)
  }
}
