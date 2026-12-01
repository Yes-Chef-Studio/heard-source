import { createRoot } from "react-dom/client"
import { CaptureWidgetRoot } from "./capture-widget/capture-widget-root"
import { applyLauncherColor } from "./launcher-color"
import { createReviewDraftStorage } from "./review-draft-storage"
import { createCaptureUiStore } from "./store/capture-ui-store"
import type { CaptureUiCallbacks, MountedCaptureUi } from "./types"

const CAPTURE_WIDGET_CSS_PLACEHOLDER = "__CRIKKET_CAPTURE_WIDGET_CSS__"

export function mountCaptureUi(
  target: HTMLElement,
  zIndex: number,
  callbacks: CaptureUiCallbacks,
  // The project's tab colour (#rrggbb), or null for the default.
  color: string | null = null,
  hideLauncher = false,
  // The capture key, which unsent reports are kept under.
  key = ""
): MountedCaptureUi {
  const hostElement = document.createElement("div")
  // Heard: excluded from DOM snapshots (see media/capture-snapshot.ts).
  hostElement.setAttribute("data-heard-widget", "")
  if (hideLauncher) {
    hostElement.setAttribute("data-heard-no-launcher", "")
  }
  applyLauncherColor(hostElement, color)
  const shadowRoot = hostElement.attachShadow({
    mode: "open",
  })
  const styleElement = document.createElement("style")
  styleElement.textContent = CAPTURE_WIDGET_CSS_PLACEHOLDER
  const container = document.createElement("div")
  shadowRoot.append(styleElement)
  shadowRoot.append(container)
  target.append(hostElement)

  const reactRoot = createRoot(container)
  const store = createCaptureUiStore(createReviewDraftStorage(key))
  reactRoot.render(
    <CaptureWidgetRoot callbacks={callbacks} store={store} zIndex={zIndex} />
  )

  return {
    setHidden: (hidden) => {
      hostElement.style.display = hidden ? "none" : ""
    },
    store,
    unmount: () => {
      reactRoot.unmount()
      hostElement.remove()
      store.destroy()
    },
  }
}
