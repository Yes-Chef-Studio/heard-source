import type { ReactNode } from "react"
import { HeardFeedbackTab } from "@/components/heard-feedback"

export default function SharedBugReportLayout({
  children,
}: {
  children: ReactNode
}) {
  return (
    <div className="min-h-screen bg-background">
      {children}
      <HeardFeedbackTab />
    </div>
  )
}
