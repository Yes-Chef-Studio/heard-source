import type { CaptureSubmissionDraft } from "../types"

// Heard: keeps a report that hasn't been sent in the reviewer's browser, so that closing the widget,
// retaking the screenshot, reloading or a crash doesn't cost them what they wrote. Kept per page:
// text about one page must not turn up in a report about another. The screenshot isn't kept; it is
// taken again. Removed once sent, when the reviewer clears it, or after a week.
const STORAGE_PREFIX = "heard:drafts:"
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_PAGES = 10

interface StoredDraft {
  savedAt: number
  title: string
  description: string
  priority: CaptureSubmissionDraft["priority"]
  category: CaptureSubmissionDraft["category"]
  reporterName: string
  reporterEmail: string
}

export interface ReviewDraftStorage {
  // The page the draft belongs to: ask when the form opens, use it until the form is done.
  currentPage: () => string
  load: (page: string) => Partial<CaptureSubmissionDraft> | null
  save: (page: string, draft: CaptureSubmissionDraft) => void
  clear: (page: string) => void
}

export function createReviewDraftStorage(key: string): ReviewDraftStorage {
  const storageKey = `${STORAGE_PREFIX}${key}`

  // Read afresh each time: another tab may have changed it.
  const readAll = (): Record<string, StoredDraft> => {
    try {
      const parsed: unknown = JSON.parse(
        globalThis.localStorage?.getItem(storageKey) ?? "{}"
      )
      if (typeof parsed !== "object" || parsed === null) return {}
      const oldest = Date.now() - MAX_AGE_MS
      return Object.fromEntries(
        Object.entries(parsed as Record<string, Partial<StoredDraft>>).filter(
          (entry): entry is [string, StoredDraft] =>
            typeof entry[1]?.savedAt === "number" && entry[1].savedAt > oldest
        )
      )
    } catch {
      // Storage blocked, or not ours.
      return {}
    }
  }

  const writeAll = (drafts: Record<string, StoredDraft>): void => {
    try {
      const newest = Object.entries(drafts)
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, MAX_PAGES)
      if (newest.length === 0) {
        globalThis.localStorage?.removeItem(storageKey)
        return
      }
      globalThis.localStorage?.setItem(
        storageKey,
        JSON.stringify(Object.fromEntries(newest))
      )
    } catch {
      // Storage blocked or full: the form still works, it just isn't kept.
    }
  }

  const clear = (page: string): void => {
    const { [page]: removed, ...rest } = readAll()
    if (removed) writeAll(rest)
  }

  return {
    currentPage: () => {
      if (typeof location === "undefined") return ""
      // "#/about" is a page in some single-page apps; "#about" is only a place on one.
      const hash = location.hash?.startsWith("#/") ? location.hash : ""
      return `${location.pathname ?? ""}${location.search ?? ""}${hash}`
    },
    load: (page) => {
      const stored = readAll()[page]
      if (!stored) return null
      const text = (value: unknown) => (typeof value === "string" ? value : "")
      return {
        title: text(stored.title),
        description: text(stored.description),
        priority: text(stored.priority) as StoredDraft["priority"],
        category: text(stored.category) as StoredDraft["category"],
        reporterName: text(stored.reporterName),
        reporterEmail: text(stored.reporterEmail),
      }
    },
    save: (page, draft) => {
      if (!(draft.title.trim() || draft.description.trim())) {
        clear(page)
        return
      }
      writeAll({
        ...readAll(),
        [page]: {
          savedAt: Date.now(),
          title: draft.title,
          description: draft.description,
          priority: draft.priority,
          category: draft.category ?? "",
          reporterName: draft.reporterName ?? "",
          reporterEmail: draft.reporterEmail ?? "",
        },
      })
    },
    clear,
  }
}
