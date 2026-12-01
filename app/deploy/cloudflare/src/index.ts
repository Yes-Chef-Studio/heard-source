// Routes heard.yeschef-dev.fyi to the containers.
//   /api/*, /rpc/*, /api-reference/*  -> App container, port 3000 (API)
//   /widget.js, /widget/*              -> static assets, at the edge (see wrangler.jsonc)
//   /api/embed/site-check              -> the edge cache (site-check-cache.ts), then the remembered
//                                         answers (site-answers.ts), then the API
//   /api/health                        -> answered here from the last check (app-health.ts)
//   everything else                    -> App container, port 3001 (dashboard, share pages)
// The renderer has no public route: the API reaches it at http://renderer.internal, which the App
// container's outbound handler sends straight to the Renderer container.
import { Container, getContainer, switchPort } from "@cloudflare/containers"
import {
  checkHealth,
  describeHealth,
  type HealthState,
  INITIAL_HEALTH,
} from "./app-health"
import {
  SITE_CHECK_PATH,
  SiteAnswers,
  type StoredAnswer,
} from "./site-answers"
import { answerSiteCheck } from "./site-check-cache"

// Needed for the outbound handler that routes renderer.internal to the Renderer container.
export { ContainerProxy } from "@cloudflare/containers"

interface Env {
  APP: DurableObjectNamespace<App>
  RENDERER: DurableObjectNamespace<Renderer>
  HEARD_URL: string
  STORAGE_BUCKET: string
  ALLOWED_SIGNUP_DOMAINS: string
  // Secrets (set by the deploy workflow from GitHub secrets)
  DATABASE_URL: string
  BETTER_AUTH_SECRET: string
  CAPTURE_SUBMIT_TOKEN_SECRET: string
  RENDERER_SECRET: string
  STORAGE_ENDPOINT: string
  STORAGE_ACCESS_KEY_ID: string
  STORAGE_SECRET_ACCESS_KEY: string
  // Optional. A Slack-style incoming webhook told when Heard goes down, restarts or comes back.
  ALERT_WEBHOOK_URL?: string
}

type ContainerContext = ConstructorParameters<typeof Container>[0]

const API_PORT = 3000
const WEB_PORT = 3001
const API_PATH = /^\/(api|rpc|api-reference)(\/|$)/
const RENDERER_HOST = "renderer.internal"
const HEALTH_PATH = "/api/health"
const HEALTH_KEY = "heard:health"
const PROBE_TIMEOUT_MS = 10_000
const RESTART_TIMEOUT_MS = 20_000

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: number | null = null
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("took too long")), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

export class App extends Container<Env> {
  defaultPort = WEB_PORT
  requiredPorts = [API_PORT, WEB_PORT]
  // Sleeps after 30 quiet minutes; the next request wakes it (a few seconds).
  sleepAfter = "30m"
  private readonly siteAnswers: SiteAnswers

  constructor(ctx: ContainerContext, env: Env) {
    super(ctx, env)
    const { sql } = ctx.storage
    sql.exec(
      "create table if not exists heard_site_answer (id text primary key, answer text not null, stored_at integer not null)"
    )
    this.siteAnswers = new SiteAnswers({
      get: (id) => {
        const [row] = sql
          .exec<{ answer: string }>(
            "select answer from heard_site_answer where id = ?",
            id
          )
          .toArray()
        return row ? (JSON.parse(row.answer) as StoredAnswer) : null
      },
      put: (id, answer, limit) => {
        sql.exec(
          "insert or replace into heard_site_answer (id, answer, stored_at) values (?, ?, ?)",
          id,
          JSON.stringify(answer),
          answer.storedAt
        )
        sql.exec(
          "delete from heard_site_answer where id in (select id from heard_site_answer order by stored_at desc limit -1 offset ?)",
          limit
        )
      },
      clear: () => {
        sql.exec("delete from heard_site_answer")
      },
      isRunning: () => this.isRunning(),
      ask: (request) => super.fetch(request),
      askQuietly: (request) =>
        this.portFetch(
          API_PORT,
          request.url,
          PROBE_TIMEOUT_MS,
          request.headers
        ),
      waitUntil: (work) => ctx.waitUntil(work),
      now: Date.now,
    })
    const url = env.HEARD_URL
    this.envVars = {
      NODE_ENV: "production",
      PORT: String(API_PORT),
      DATABASE_URL: env.DATABASE_URL,
      BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: url,
      CORS_ORIGINS: url,
      ALLOWED_SIGNUP_DOMAINS: env.ALLOWED_SIGNUP_DOMAINS,
      // Accounts are added by an admin (apps/server/scripts/users.ts); Heard sends no email.
      DISABLE_SIGNUP: "true",
      ENABLE_PAYMENTS: "false",
      CAPTURE_SUBMIT_TOKEN_SECRET: env.CAPTURE_SUBMIT_TOKEN_SECRET,
      RENDERER_URL: `http://${RENDERER_HOST}`,
      RENDERER_SECRET: env.RENDERER_SECRET,
      STORAGE_BUCKET: env.STORAGE_BUCKET,
      STORAGE_REGION: "auto",
      STORAGE_ENDPOINT: env.STORAGE_ENDPOINT,
      STORAGE_ACCESS_KEY_ID: env.STORAGE_ACCESS_KEY_ID,
      STORAGE_SECRET_ACCESS_KEY: env.STORAGE_SECRET_ACCESS_KEY,
      NEXT_PUBLIC_SITE_URL: url,
      NEXT_PUBLIC_APP_URL: url,
      NEXT_PUBLIC_SERVER_URL: url,
      NEXT_PUBLIC_GOOGLE_AUTH_ENABLED: "false",
      // The dashboard's server-side calls go to the API inside this container.
      HEARD_INTERNAL_SERVER_URL: `http://127.0.0.1:${API_PORT}`,
    }
  }

  override async fetch(request: Request): Promise<Response> {
    const answer = await this.siteAnswers.answer(request)
    if (answer) return answer
    const response = await super.fetch(request)
    this.siteAnswers.noticeChange(request)
    return response
  }

  // A stopped container has to answer again before it counts as up (see app-health.ts).
  override onStop(): void {
    this.saveHealth({ ...this.loadHealth(), answered: false, failedChecks: 0 })
  }

  // Called every minute by the cron. Returns what to tell a person, if anything.
  checkHealth(): Promise<string | null> {
    return checkHealth({
      isRunning: () => this.isRunning(),
      probe: async () => {
        // Cheap pages that need neither the database nor the other program.
        await Promise.all([
          this.portFetch(API_PORT, "http://app/", PROBE_TIMEOUT_MS),
          this.portFetch(
            WEB_PORT,
            "http://app/manifest.webmanifest",
            PROBE_TIMEOUT_MS
          ),
        ])
      },
      // SIGKILL: a frozen container doesn't react to anything gentler. It starts again with the
      // next request.
      restart: () => withTimeout(this.destroy(), RESTART_TIMEOUT_MS),
      load: () => this.loadHealth(),
      save: (state) => this.saveHealth(state),
      now: Date.now,
      pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
  }

  health(): { healthy: boolean; status: string } {
    return describeHealth(this.loadHealth(), Date.now())
  }

  private isRunning(): boolean {
    return this.ctx.container?.running === true
  }

  // Straight to a port, past the library: doesn't start the container or keep it awake.
  private async portFetch(
    port: number,
    url: string,
    timeoutMs: number,
    headers?: Headers
  ): Promise<Response> {
    const container = this.ctx.container
    if (!container) throw new Error("no container")
    const work = container
      .getTcpPort(port)
      .fetch(url.replace("https:", "http:"), {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      })
      .then(async (response) => {
        // Read here, so that a body that never finishes counts as no answer.
        const body = await response.arrayBuffer()
        const empty = [204, 304].includes(response.status)
        return new Response(empty ? null : body, response)
      })
    return await withTimeout(work, timeoutMs + 1000)
  }

  private loadHealth(): HealthState {
    return (
      this.ctx.storage.kv.get<HealthState>(HEALTH_KEY) ?? INITIAL_HEALTH
    )
  }

  private saveHealth(state: HealthState): void {
    this.ctx.storage.kv.put(HEALTH_KEY, state)
  }
}

// Assigned outside the class body on purpose: the library registers handlers through a static
// setter, and a `static outboundByHost = ...` field would shadow it, so nothing gets registered.
App.outboundByHost = {
  [RENDERER_HOST]: (request: Request, env: Env) =>
    getContainer(env.RENDERER).fetch(request),
}

export class Renderer extends Container<Env> {
  defaultPort = 3102
  // Stays up 30 quiet minutes so a run of reports doesn't keep paying the wake-up. Cost stays
  // capped by max_instances 1 in wrangler.jsonc.
  sleepAfter = "30m"

  constructor(ctx: ContainerContext, env: Env) {
    super(ctx, env)
    this.envVars = {
      NODE_ENV: "production",
      RENDERER_HOST: "0.0.0.0",
      RENDERER_PORT: "3102",
      RENDERER_SECRET: env.RENDERER_SECRET,
    }
  }
}

// A single App instance, created in Eastern North America next to the database.
const getApp = (env: Env) =>
  env.APP.get(env.APP.idFromName("main"), { locationHint: "enam" })

async function alertPeople(env: Env, message: string): Promise<void> {
  console.error(`[heard] ${message}`)
  if (!env.ALERT_WEBHOOK_URL) return
  const response = await fetch(env.ALERT_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: `${message} ${env.HEARD_URL}` }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) console.error(`[heard] alert refused: ${response.status}`)
}

async function answerHealth(app: DurableObjectStub<App>): Promise<Response> {
  const { healthy, status } = await app.health()
  return Response.json(
    { status },
    {
      headers: { "cache-control": "no-store" },
      status: healthy ? 200 : 503,
    }
  )
}

export default {
  async scheduled(
    _event: ScheduledController,
    env: Env
  ): Promise<void> {
    const message = await getApp(env).checkHealth()
    if (message) await alertPeople(env, message)
  },

  fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> | Response {
    const { pathname } = new URL(request.url)
    // Files that exist were served before the Worker ran. Don't wake the container for one that
    // doesn't: an outdated loader asking for its old version, which it knows how to handle.
    if (pathname.startsWith("/widget/")) {
      return new Response("Not found", {
        headers: { "cache-control": "no-store" },
        status: 404,
      })
    }
    const app = getApp(env)
    if (pathname === HEALTH_PATH) return answerHealth(app)
    const port = API_PATH.test(pathname) ? API_PORT : WEB_PORT
    const forward = () => app.fetch(switchPort(request, port))
    if (pathname === SITE_CHECK_PATH) {
      return answerSiteCheck(request, {
        cache: caches.default,
        forward,
        waitUntil: (work) => ctx.waitUntil(work),
      })
    }
    return forward()
  },
} satisfies ExportedHandler<Env>
