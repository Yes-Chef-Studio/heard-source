// Heard: what /widget.js serves. Small on purpose, because every visitor to every page it's on
// downloads it: it checks whether the widget belongs on this site, draws the tab, and downloads
// the rest (widget-app.ts) only when someone reaches for the tab.
//
// The API on window.Heard is the same as before the split, so existing embeds work unchanged.
// Nothing here may import React, the UI or the capture code (types are fine); scripts/build.ts
// fails if the file outgrows its limit.
import { LazyCaptureSdkRuntime } from "./runtime/lazy-capture-runtime"
import { createScriptWidgetSource } from "./runtime/script-widget"
import type { CaptureGlobalApi } from "./types"

function createLoader(): CaptureGlobalApi {
  const script = document.currentScript as HTMLScriptElement | null
  const source = createScriptWidgetSource({
    nonce: script?.nonce || undefined,
    scriptUrl: script?.src || location.href,
  })
  const runtime = new LazyCaptureSdkRuntime(source)

  return {
    close: () => runtime.close(),
    defaultSubmitTransport: async (request) => {
      const widget = await source.load()
      return widget.defaultSubmitTransport(request)
    },
    destroy: () => runtime.destroy(),
    getConfig: () => runtime.getConfig(),
    init: (options) => runtime.init(options),
    isInitialized: () => runtime.isInitialized(),
    mount: (target) => runtime.mount(target),
    open: () => runtime.open(),
    reset: () => runtime.reset(),
    startRecording: () => runtime.startRecording(),
    stopRecording: () => runtime.stopRecording(),
    submit: (draft) => runtime.submit(draft),
    takeScreenshot: () => runtime.takeScreenshot(),
    unmount: () => runtime.unmount(),
  }
}

// A page that includes the script twice (site-wide and on the page, say) gets one widget.
if (typeof window !== "undefined" && !window.Heard) {
  const capture = createLoader()
  window.Heard = capture
  // Kept for older embeds and the local test bookmarklet.
  window.CrikketCapture = capture
}
