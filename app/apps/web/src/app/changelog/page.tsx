import { siteConfig } from "@crikket/shared/config/site"
import { cn } from "@crikket/ui/lib/utils"
import type { Metadata } from "next"
import Link from "next/link"
import { HeardFeedbackTab } from "@/components/heard-feedback"
import { HeardLogo } from "@/components/heard-logo"
import { SourceNotice } from "@/components/source-notice"
import {
  CHANGE_KIND_LABELS,
  type ChangeKind,
  changelog,
} from "@/content/changelog"
import { BackToDashboard } from "./_components/back-to-dashboard"

// Public, no sign-in: what's changed in Heard, for clients and the team. The content lives in
// src/content/changelog.ts.
export const metadata: Metadata = {
  title: "Changelog",
  description: `What's new in ${siteConfig.name}.`,
}

const KIND_STYLES: Record<ChangeKind, string> = {
  added:
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  improved:
    "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200",
  fixed:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
}

const KIND_ORDER: ChangeKind[] = ["added", "improved", "fixed"]

function formatDate(date: string): string {
  // Noon UTC, so the day is the same in every time zone the team works in.
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

export default function ChangelogPage() {
  return (
    <div className="min-h-screen bg-muted/30">
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
        <header className="mb-8 flex flex-col gap-5 border-b pb-6">
          <div className="flex items-center justify-between gap-3">
            <Link className="w-fit text-foreground" href="/changelog">
              <HeardLogo markClassName="size-6" wordClassName="text-xl" />
            </Link>
            <BackToDashboard />
          </div>
          <div>
            <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">
              Changelog
            </h1>
            <p className="mt-1 text-muted-foreground text-sm">
              What's new and fixed in {siteConfig.name}, newest first.
            </p>
          </div>
        </header>

        <ol className="space-y-10">
          {changelog.map((release) => (
            <li
              className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-6"
              id={`v${release.version}`}
              key={release.version}
            >
              <div className="flex items-baseline gap-3 sm:flex-col sm:gap-1">
                <a
                  className="font-medium font-mono text-sm hover:underline"
                  href={`#v${release.version}`}
                >
                  v{release.version}
                </a>
                <time
                  className="text-muted-foreground text-xs"
                  dateTime={release.date}
                >
                  {formatDate(release.date)}
                </time>
              </div>
              <article className="rounded-lg border bg-background p-4 sm:p-5">
                <h2 className="font-semibold text-lg tracking-tight">
                  {release.title}
                </h2>
                {release.summary ? (
                  <p className="mt-1 text-muted-foreground text-sm">
                    {release.summary}
                  </p>
                ) : null}
                <ul className="mt-4 space-y-3">
                  {[...release.changes]
                    .sort(
                      (a, b) =>
                        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
                    )
                    .map((change) => (
                      <li className="flex items-start gap-3" key={change.text}>
                        <span
                          className={cn(
                            "mt-0.5 w-[72px] shrink-0 rounded border px-1.5 py-px text-center text-[10px] uppercase tracking-wide",
                            KIND_STYLES[change.kind]
                          )}
                        >
                          {CHANGE_KIND_LABELS[change.kind]}
                        </span>
                        <span className="text-sm leading-relaxed">
                          {change.text}
                        </span>
                      </li>
                    ))}
                </ul>
              </article>
            </li>
          ))}
        </ol>

        <footer className="mt-12 border-t pt-4">
          <SourceNotice />
        </footer>
      </div>
      <HeardFeedbackTab />
    </div>
  )
}
