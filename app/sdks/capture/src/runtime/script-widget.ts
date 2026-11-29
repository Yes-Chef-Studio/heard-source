// Heard: downloads the full widget with a script tag, next to wherever the loader came from.
import type { FullWidget, FullWidgetSource } from "./full-widget"

export const WIDGET_APP_GLOBAL = "__heardWidgetApp"
export type WidgetAppScope = Window & { [WIDGET_APP_GLOBAL]?: FullWidget }

// Replaced at build time with the content-hashed file name (scripts/build.ts).
const WIDGET_APP_FILE = "__HEARD_WIDGET_APP_FILE__"
// Always the current version. A browser can hold a loader from before the last deploy, whose
// hashed file is no longer there.
const WIDGET_APP_FALLBACK_FILE = "app.js"
const LOAD_TIMEOUT_MS = 20_000
const IDLE_TIMEOUT_MS = 2000

export interface ScriptWidgetOptions {
  // Where the loader itself was served from.
  scriptUrl: string
  nonce?: string
}

function appendScript(url: string, nonce?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    const finish = (error?: Error) => {
      clearTimeout(timer)
      script.onload = null
      script.onerror = null
      script.remove()
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(
      () => finish(new Error("Heard widget: timed out loading.")),
      LOAD_TIMEOUT_MS
    )
    script.src = url
    if (nonce) script.nonce = nonce
    script.onload = () => finish()
    script.onerror = () => finish(new Error(`Heard widget: can't load ${url}`))
    document.head.append(script)
  })
}

// Runs `start` once the page has finished loading and the browser has nothing better to do, so
// the widget never competes with the page itself.
export function afterPageLoad(start: () => void): void {
  const whenIdle = () => {
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => start(), { timeout: IDLE_TIMEOUT_MS })
    } else {
      setTimeout(start, 1)
    }
  }
  if (document.readyState === "complete") whenIdle()
  else window.addEventListener("load", whenIdle, { once: true })
}

export function createScriptWidgetSource(
  options: ScriptWidgetOptions
): FullWidgetSource {
  let pending: Promise<FullWidget> | null = null
  const peek = () => (window as WidgetAppScope)[WIDGET_APP_GLOBAL] ?? null

  const fetchFile = async (file: string): Promise<FullWidget> => {
    const url = new URL(`widget/${file}`, options.scriptUrl).href
    await appendScript(url, options.nonce)
    const widget = peek()
    if (!widget) throw new Error("Heard widget: loaded, but didn't start.")
    return widget
  }

  return {
    peek,
    load: () => {
      const loaded = peek()
      if (loaded) return Promise.resolve(loaded)
      pending ??= fetchFile(WIDGET_APP_FILE)
        .catch(() => fetchFile(WIDGET_APP_FALLBACK_FILE))
        .catch((error: unknown) => {
          // Let the next click try again.
          pending = null
          throw error
        })
      return pending
    },
    whenReady: afterPageLoad,
  }
}
