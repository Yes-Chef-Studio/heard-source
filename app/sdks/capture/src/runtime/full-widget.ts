// Heard: everything the widget needs once someone reaches for the tab. Kept behind one interface
// so the script-tag loader (../loader.ts) can download it on demand instead of shipping React, the
// page copier and the review form to every visitor. The npm build just imports it.
import type { CaptureSubmitTransport } from "../types"
import type { CaptureSdkRuntime } from "./capture-runtime"
import type { primeSiteCheck } from "./site-check"
import type { SpeculativeCapture } from "./speculative-capture"

export interface FullWidget {
  CaptureSdkRuntime: typeof CaptureSdkRuntime
  SpeculativeCapture: typeof SpeculativeCapture
  afterPressReleased: (check: () => void) => void
  prefetchCaptureCode: () => void
  defaultSubmitTransport: CaptureSubmitTransport
  // Hands over the loader's site verdict, so opening the widget doesn't ask again.
  primeSiteCheck: typeof primeSiteCheck
}

export interface FullWidgetSource {
  // The widget, if it's already here.
  peek: () => FullWidget | null
  load: () => Promise<FullWidget>
  // When init() may start its own network work. The loader holds it until the page has finished
  // loading; the npm build starts straight away.
  whenReady?: (start: () => void) => void
}
