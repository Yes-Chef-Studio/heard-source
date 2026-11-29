import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import type { FullWidget, FullWidgetSource } from "../src/runtime/full-widget"
import { LazyCaptureSdkRuntime } from "../src/runtime/lazy-capture-runtime"
import {
  afterPageLoad,
  createScriptWidgetSource,
  WIDGET_APP_GLOBAL,
} from "../src/runtime/script-widget"

const SCRIPT_URL = "https://heard.example/widget.js"
const widget = { marker: "widget" } as unknown as FullWidget

type FakeScript = {
  nonce?: string
  onerror: (() => void) | null
  onload: (() => void) | null
  remove: () => void
  src: string
}

let requested: FakeScript[] = []
// What each requested file does: null fails, otherwise it publishes this value.
let respond: (url: string) => unknown = () => widget
let pageLoad: (() => void) | null = null
let scope: Record<string, unknown> = {}
const originals = new Map<string, PropertyDescriptor | undefined>()

function setGlobal(name: string, value: unknown): void {
  if (!originals.has(name)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  }
  Object.defineProperty(globalThis, name, { configurable: true, value })
}

beforeEach(() => {
  requested = []
  respond = () => widget
  pageLoad = null
  scope = {
    addEventListener: (_type: string, listener: () => void) => {
      pageLoad = listener
    },
  }
  setGlobal("window", scope)
  setGlobal("document", {
    createElement: () => ({
      onerror: null,
      onload: null,
      remove: () => undefined,
      src: "",
    }),
    head: {
      append: (script: FakeScript) => {
        requested.push(script)
        queueMicrotask(() => {
          const result = respond(script.src)
          if (result === null) {
            script.onerror?.()
            return
          }
          if (result) scope[WIDGET_APP_GLOBAL] = result
          script.onload?.()
        })
      },
    },
    readyState: "loading",
  })
})

afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
  originals.clear()
})

describe("downloading the full widget", () => {
  it("downloads it once, from where the loader came from", async () => {
    const source = createScriptWidgetSource({ scriptUrl: SCRIPT_URL })
    expect(source.peek()).toBeNull()
    const [first, second] = await Promise.all([source.load(), source.load()])
    expect(first).toBe(widget)
    expect(second).toBe(widget)
    expect(requested).toHaveLength(1)
    expect(requested[0]?.src).toStartWith("https://heard.example/widget/")
    expect(source.peek()).toBe(widget)
  })

  it("falls back to the current version when its own is gone", async () => {
    respond = (url) => (url.endsWith("/app.js") ? widget : null)
    const source = createScriptWidgetSource({ scriptUrl: SCRIPT_URL })
    expect(await source.load()).toBe(widget)
    expect(requested.at(-1)?.src).toBe("https://heard.example/widget/app.js")
  })

  it("can be retried after a failure", async () => {
    respond = () => null
    const source = createScriptWidgetSource({ scriptUrl: SCRIPT_URL })
    await expect(source.load()).rejects.toThrow("can't load")
    respond = () => widget
    expect(await source.load()).toBe(widget)
  })

  it("treats a file that isn't the widget as a failure", async () => {
    respond = () => undefined
    const source = createScriptWidgetSource({ scriptUrl: SCRIPT_URL })
    await expect(source.load()).rejects.toThrow("didn't start")
  })

  it("passes the page's CSP nonce on", async () => {
    const source = createScriptWidgetSource({
      nonce: "abc",
      scriptUrl: SCRIPT_URL,
    })
    await source.load()
    expect(requested[0]?.nonce).toBe("abc")
  })
})

describe("waiting for the page", () => {
  it("starts only after the page has loaded", async () => {
    let started = false
    afterPageLoad(() => {
      started = true
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(started).toBe(false)
    pageLoad?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(started).toBe(true)
  })

  it("makes no request if destroyed before then", async () => {
    let fetched = 0
    setGlobal("fetch", () => {
      fetched += 1
      return Promise.resolve(Response.json({ allowed: true }))
    })
    let begin: () => void = () => undefined
    const source: FullWidgetSource = {
      load: () => Promise.resolve(widget),
      peek: () => null,
      whenReady: (start) => {
        begin = start
      },
    }
    const runtime = new LazyCaptureSdkRuntime(source)
    runtime.init({ key: "crk_wait", host: "https://api.example" })
    expect(fetched).toBe(0)
    runtime.destroy()
    begin()
    expect(fetched).toBe(0)
  })
})
