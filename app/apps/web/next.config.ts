import "@crikket/env/web"
import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  typedRoutes: true,
  // Heard: images load straight from storage. Next's resizer would let anyone on the internet make
  // this small server download and process any image (hostname "**"), and screenshot links are
  // signed anew each time, so it could rarely reuse what it had resized.
  images: { unoptimized: true },
  async rewrites() {
    if (!process.env.NEXT_PUBLIC_POSTHOG_HOST) {
      return []
    }

    return [
      {
        source: "/ph/:path*",
        destination: `${process.env.NEXT_PUBLIC_POSTHOG_HOST}/:path*`,
      },
    ]
  },
}

export default nextConfig
