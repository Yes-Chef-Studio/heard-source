// The full widget, as part of the same bundle.
import { defaultSubmitTransport } from "../transport/default-submit-transport"
import { CaptureSdkRuntime } from "./capture-runtime"
import type { FullWidget } from "./full-widget"
import { prefetchCaptureCode } from "./prefetch-capture-code"
import { primeSiteCheck } from "./site-check"
import { afterPressReleased, SpeculativeCapture } from "./speculative-capture"

export const bundledWidget: FullWidget = {
  afterPressReleased,
  CaptureSdkRuntime,
  defaultSubmitTransport,
  prefetchCaptureCode,
  primeSiteCheck,
  SpeculativeCapture,
}
