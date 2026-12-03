"use client"

import { env } from "@crikket/env/web"
import { useEffect } from "react"

// Heard reports on itself: the same right-edge "Report issue" tab clients have on their sites,
// with the key of the internal "Heard" project (NEXT_PUBLIC_CRIKKET_KEY), so bugs and ideas land
// in the dashboard like any other ticket. Always on screen, so whatever is wrong can be captured
// where it is (the ticket view included) instead of scrolling away to a footer button.
//
// Rendered by every layout that should have it. The widget is set up once per page load and
// stays when the app navigates; the loader is small and the full widget loads on first use.
export function HeardFeedbackTab() {
  useEffect(() => {
    const key = env.NEXT_PUBLIC_CRIKKET_KEY
    if (!key) return
    let cancelled = false
    import("@crikket-io/capture")
      .then((capture) => {
        if (cancelled || capture.isInitialized()) return
        capture.init({ key, host: env.NEXT_PUBLIC_SERVER_URL })
      })
      .catch(() => {
        // No tab rather than a broken page (for example a blocked script).
      })
    return () => {
      cancelled = true
    }
  }, [])

  return null
}
