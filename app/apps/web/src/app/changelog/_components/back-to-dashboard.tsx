"use client"

import { authClient } from "@crikket/auth/client"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"

// The page is public; only signed-in team members get a way back to the dashboard.
export function BackToDashboard() {
  const { data: session } = authClient.useSession()
  if (!session) return null
  return (
    <Link
      className="inline-flex items-center gap-1 text-muted-foreground text-sm hover:text-foreground"
      href="/"
    >
      <ArrowLeft className="size-4" />
      Dashboard
    </Link>
  )
}
