import type { AppRouterClient } from "@crikket/api/routers/index"

import { createORPCClient } from "@orpc/client"
import { RPCLink } from "@orpc/client/fetch"
import { createTanstackQueryUtils } from "@orpc/tanstack-query"
import { QueryCache, QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { rpcURL } from "@/lib/api-url"

function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // Pages that show their own error state (e.g. client share links) opt out.
        if (query.meta?.silent) {
          return
        }
        toast.error(`Error: ${error.message}`, {
          action: {
            label: "retry",
            onClick: query.invalidate,
          },
        })
      },
    }),
  })
}

export const queryClient = createQueryClient()

// On the server, one client per page request: a shared one would show one request's data in another.
export function getQueryClient(): QueryClient {
  return typeof window === "undefined" ? createQueryClient() : queryClient
}

export const link = new RPCLink({
  url: rpcURL,
  fetch(url, options) {
    return fetch(url, {
      ...options,
      credentials: "include",
    })
  },
  headers: async () => {
    if (typeof window !== "undefined") {
      return {}
    }

    const { headers } = await import("next/headers")
    return Object.fromEntries(await headers())
  },
})

export const client: AppRouterClient = createORPCClient(link)

export const orpc = createTanstackQueryUtils(client)
