import { beforeEach, describe, expect, it } from "bun:test"
import { answerSiteCheck } from "../src/site-check-cache"

const store = new Map<string, Response>()
let forwarded = 0
let clock = 0
let answer = () => Response.json({ allowed: true })
let background: Promise<unknown>[] = []

const cache = {
  match: (key: string) => Promise.resolve(store.get(key)?.clone()),
  put: (key: string, response: Response) => {
    store.set(key, response)
    return Promise.resolve()
  },
} as unknown as Pick<Cache, "match" | "put">

async function ask(
  headers: Record<string, string> = { origin: "https://staging.example" },
  key = "crk_a",
  method = "GET"
) {
  const response = await answerSiteCheck(
    new Request(`https://heard.example/api/embed/site-check?key=${key}`, {
      headers,
      method,
    }),
    {
      cache,
      forward: () => {
        forwarded += 1
        return Promise.resolve(answer())
      },
      now: () => clock,
      waitUntil: (work) => {
        background.push(work)
      },
    }
  )
  await Promise.all(background)
  return response
}

beforeEach(() => {
  store.clear()
  background = []
  forwarded = 0
  clock = 1_000_000
  answer = () =>
    Response.json(
      { allowed: true },
      {
        headers: {
          "access-control-allow-origin": "https://staging.example",
          "set-cookie": "a=b",
        },
      }
    )
})

describe("site check at the edge", () => {
  it("asks the API once, then answers by itself", async () => {
    await ask()
    const second = await ask()
    expect(forwarded).toBe(1)
    expect(await second.json()).toEqual({ allowed: true })
    expect(second.headers.get("access-control-allow-origin")).toBe(
      "https://staging.example"
    )
    expect(second.headers.get("cache-control")).toBe("private, max-age=60")
    expect(second.headers.get("set-cookie")).toBeNull()
    expect(second.headers.get("x-heard-stored-at")).toBeNull()
  })

  it("never shares an answer between sites or keys", async () => {
    await ask({ origin: "https://staging.example" })
    await ask({ origin: "https://live.example" })
    await ask({ origin: "https://staging.example" }, "crk_b")
    expect(forwarded).toBe(3)
  })

  it("uses a stale answer but refreshes it for the next visit", async () => {
    await ask()
    answer = () => Response.json({ allowed: false })
    clock += 61_000
    expect(await (await ask()).json()).toEqual({ allowed: true })
    expect(await (await ask()).json()).toEqual({ allowed: false })
    expect(forwarded).toBe(2)
  })

  it("keeps the stale answer if the refresh fails", async () => {
    await ask()
    clock += 61_000
    answer = () => new Response("down", { status: 503 })
    expect((await ask()).status).toBe(200)
    expect((await ask()).status).toBe(200)
  })

  it("doesn't keep errors", async () => {
    answer = () => new Response("down", { status: 503 })
    expect((await ask()).status).toBe(503)
    await ask()
    expect(forwarded).toBe(2)
  })

  it("leaves requests it can't place to the API", async () => {
    await ask({})
    await ask({})
    await ask({ origin: "null" })
    await ask({ origin: "https://staging.example" }, "crk_a", "OPTIONS")
    expect(forwarded).toBe(4)
    expect(store.size).toBe(0)
  })

  it("still works when the cache is broken", async () => {
    const broken = { match: () => Promise.reject(new Error("no")), put: () => Promise.reject(new Error("no")) }
    const response = await answerSiteCheck(
      new Request("https://heard.example/api/embed/site-check?key=k", {
        headers: { origin: "https://staging.example" },
      }),
      { cache: broken as never, forward: () => Promise.resolve(answer()), waitUntil: () => undefined }
    )
    expect(response.status).toBe(200)
  })
})
