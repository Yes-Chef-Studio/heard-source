import { beforeEach, describe, expect, it } from "bun:test"
import { SiteAnswers, type StoredAnswer } from "../src/site-answers"

const HOUR = 3_600_000
const LIVE = "https://live.example"
const store = new Map<string, StoredAnswer>()
let clock = 0
let running = true
let asked = 0
let askedQuietly = 0
let allowed = false
let status = 200
let background: Promise<unknown>[] = []
let answers: SiteAnswers

const reply = () =>
  Response.json(
    { allowed, color: null },
    {
      headers: { "access-control-allow-origin": LIVE, "set-cookie": "a=b" },
      status,
    }
  )

beforeEach(() => {
  store.clear()
  clock = 1_000_000_000
  running = true
  asked = 0
  askedQuietly = 0
  allowed = false
  status = 200
  background = []
  answers = new SiteAnswers({
    ask: () => {
      asked += 1
      return Promise.resolve(reply())
    },
    askQuietly: () => {
      askedQuietly += 1
      return Promise.resolve(reply())
    },
    clear: () => store.clear(),
    get: (id) => store.get(id) ?? null,
    isRunning: () => running,
    now: () => clock,
    put: (id, answer) => {
      store.set(id, answer)
    },
    waitUntil: (work) => {
      background.push(work)
    },
  })
})

const request = (
  headers: Record<string, string> = { origin: LIVE },
  key = "crk_a",
  method = "GET"
) =>
  new Request(`https://heard.example/api/embed/site-check?key=${key}`, {
    headers,
    method,
  })

async function verdict(input = request()) {
  const response = await answers.answer(input)
  await Promise.all(background)
  return response ? (await response.json()).allowed : null
}

const post = (path: string) =>
  answers.noticeChange(
    new Request(`https://heard.example${path}`, { method: "POST" })
  )

describe("remembered site answers", () => {
  it("never bothers a sleeping container about a live site", async () => {
    await verdict()
    running = false
    for (let i = 0; i < 23; i += 1) {
      clock += HOUR
      expect(await verdict()).toBe(false)
    }
    expect([asked, askedQuietly]).toEqual([1, 0])
  })

  it("asks again after a day", async () => {
    await verdict()
    running = false
    clock += 25 * HOUR
    allowed = true
    expect(await verdict()).toBe(true)
    expect(asked).toBe(2)
  })

  it("keeps the old answer if the container can't be reached then", async () => {
    await verdict()
    running = false
    clock += 25 * HOUR
    status = 503
    const response = await answers.answer(request())
    expect(response?.status).toBe(200)
    expect((await response?.json()).allowed).toBe(false)
  })

  it("shows the tab on a staging site while the container sleeps", async () => {
    allowed = true
    await verdict()
    running = false
    clock += 48 * HOUR
    expect(await verdict()).toBe(true)
    expect(asked).toBe(1)
  })

  it("keeps answering while the container is frozen", async () => {
    allowed = true
    await verdict()
    status = 500
    for (let i = 0; i < 10; i += 1) {
      clock += 61_000
      expect(await verdict()).toBe(true)
    }
  })

  it("refreshes from a running container without keeping it awake", async () => {
    await verdict()
    clock += 61_000
    allowed = true
    expect(await verdict()).toBe(false)
    expect(await verdict()).toBe(true)
    expect([asked, askedQuietly]).toEqual([1, 1])
  })

  it("refreshes once at a time", async () => {
    await verdict()
    clock += 61_000
    await Promise.all(
      Array.from({ length: 20 }, () => answers.answer(request()))
    )
    await Promise.all(background)
    expect(askedQuietly).toBe(1)
  })

  it("forgets everything when a project's settings change", async () => {
    await verdict()
    for (const path of [
      "/rpc/captureKey/update",
      "/rpc/captureKey/updateOrigins",
      "/rpc/captureKey/revoke",
      "/rpc/captureKey/archive",
      "/rpc/captureKey/restore",
      "/rpc/project/setWidgetColor",
    ]) {
      store.set("x", { body: "{}", headers: [], storedAt: clock })
      post(path)
      expect(store.size).toBe(0)
    }
  })

  it("doesn't keep the API's own old answer right after a change", async () => {
    await verdict()
    post("/rpc/captureKey/update")
    clock += 10_000
    expect(await verdict()).toBe(false)
    expect(store.size).toBe(0)
    clock += 90_000
    allowed = true
    expect(await verdict()).toBe(true)
    expect(store.size).toBe(1)
  })

  it("ignores requests that change nothing", async () => {
    await verdict()
    for (const path of [
      "/rpc/captureKey/list",
      "/rpc/project/list",
      "/rpc/project/get",
      "/rpc/bugReport/update",
    ]) {
      post(path)
    }
    expect(store.size).toBe(1)
  })

  it("never shares an answer between sites or keys", async () => {
    await verdict()
    allowed = true
    expect(await verdict(request({ origin: "https://staging.example" }))).toBe(
      true
    )
    expect(await verdict(request({ origin: LIVE }, "crk_b"))).toBe(true)
    expect(await verdict()).toBe(false)
  })

  it("doesn't remember errors", async () => {
    status = 500
    expect((await answers.answer(request()))?.status).toBe(500)
    expect(store.size).toBe(0)
  })

  it("keeps the headers the browser needs, and no cookies", async () => {
    await verdict()
    const response = await answers.answer(request())
    expect(response?.headers.get("access-control-allow-origin")).toBe(LIVE)
    expect(response?.headers.get("set-cookie")).toBeNull()
    expect(response?.headers.get("content-type")).toContain("application/json")
  })

  it("leaves everything else to the container", async () => {
    expect(await answers.answer(request({}))).toBeNull()
    expect(await answers.answer(request({ origin: "null" }))).toBeNull()
    expect(
      await answers.answer(request({ origin: LIVE }, "k", "POST"))
    ).toBeNull()
    expect(
      await answers.answer(request({ origin: LIVE }, "k".repeat(201)))
    ).toBeNull()
    expect(
      await answers.answer(
        new Request("https://heard.example/login?key=k", {
          headers: { origin: LIVE },
        })
      )
    ).toBeNull()
  })
})
