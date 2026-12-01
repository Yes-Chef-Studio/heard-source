import { BUG_REPORT_VISIBILITY_OPTIONS } from "@crikket/shared/constants/bug-report"
import type {
  CaptureDebuggerSummary,
  CapturedMedia,
  CaptureSubmissionDraft,
} from "../../types"
import { loadReporterIdentity } from "../reporter-identity"
import type { ReviewDraftStorage } from "../review-draft-storage"
import type { CaptureUiState, CaptureUiStore } from "../types"

// No priority is preselected: the reporter has to choose one.
const DEFAULT_PRIORITY: CaptureSubmissionDraft["priority"] = ""
const DEFAULT_SUMMARY: CaptureDebuggerSummary = {
  actions: 0,
  logs: 0,
  networkRequests: 0,
}

export function createCaptureUiStore(
  drafts: ReviewDraftStorage | null = null
): CaptureUiStore {
  let state = createInitialState()
  // The page the review form was opened on.
  let draftPage = ""
  const listeners = new Set<() => void>()
  let pendingReviewCount = 0

  const notify = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  const patchState = (patch: Partial<CaptureUiState>) => {
    state = {
      ...state,
      ...patch,
    }
    notify()
  }

  // What a new review form starts with: what was left unsent on this page, or nothing.
  const startDraft = (): Pick<
    CaptureUiState,
    "draftRestored" | "reviewDraft" | "sendRetrying"
  > => {
    draftPage = drafts?.currentPage() ?? ""
    const restored = drafts?.load(draftPage) ?? null
    const reporter = loadReporterIdentity()
    return {
      draftRestored: restored !== null,
      reviewDraft: {
        title: restored?.title ?? "",
        description: restored?.description ?? "",
        priority: restored?.priority ?? DEFAULT_PRIORITY,
        category: restored?.category ?? "",
        visibility: BUG_REPORT_VISIBILITY_OPTIONS.private,
        reporterName: restored?.reporterName || reporter.name,
        reporterEmail: restored?.reporterEmail || reporter.email,
      },
      sendRetrying: false,
    }
  }

  const showReview = (input: {
    media: CapturedMedia
    warnings: string[]
    summary: CaptureDebuggerSummary
  }) => {
    patchState({
      overlayOpen: true,
      recordingDockOpen: false,
      recordingStartedAt: null,
      view: "review",
      errorMessage: null,
      busy: false,
      screenshotStatus: "idle",
      screenshotAspectRatio: null,
      media: input.media,
      warnings: [...input.warnings],
      summary: input.summary,
      shareUrl: "",
      copyLabel: "Copy Link",
      ...startDraft(),
      reviewFormKey: input.media.objectUrl,
    })
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    patchState,
    openChooser: () => {
      patchState({
        overlayOpen: true,
        recordingDockOpen: false,
        recordingStartedAt: null,
        view: "chooser",
        errorMessage: null,
        busy: false,
        screenshotStatus: "idle",
      })
    },
    close: () => {
      patchState({
        overlayOpen: false,
        recordingDockOpen: false,
        recordingStartedAt: null,
        busy: false,
        screenshotStatus: "idle",
        errorMessage: null,
      })
    },
    showRecording: (startedAt) => {
      patchState({
        overlayOpen: false,
        recordingDockOpen: true,
        recordingStartedAt: startedAt,
        view: "recording",
        errorMessage: null,
        busy: false,
        screenshotStatus: "idle",
      })
    },
    showReview,
    showSuccess: (shareUrl) => {
      drafts?.clear(draftPage)
      patchState({
        overlayOpen: true,
        recordingDockOpen: false,
        recordingStartedAt: null,
        view: "success",
        errorMessage: null,
        busy: false,
        screenshotStatus: "idle",
        shareUrl: shareUrl ?? "",
        copyLabel: "Copy Link",
      })
    },
    showError: (message) => {
      patchState({
        errorMessage: message,
      })
    },
    showScreenshotPending: (input) => {
      const retrying =
        state.overlayOpen &&
        state.view === "review" &&
        state.media === null &&
        state.screenshotStatus !== "idle"
      if (retrying) {
        // Same review screen, so whatever has been typed into the form stays.
        patchState({
          errorMessage: null,
          screenshotStatus: "pending",
          screenshotAspectRatio: input.aspectRatio,
        })
        return
      }

      pendingReviewCount += 1
      patchState({
        overlayOpen: true,
        recordingDockOpen: false,
        recordingStartedAt: null,
        view: "review",
        errorMessage: null,
        busy: false,
        screenshotStatus: "pending",
        screenshotAspectRatio: input.aspectRatio,
        media: null,
        warnings: [],
        summary: { ...DEFAULT_SUMMARY },
        shareUrl: "",
        copyLabel: "Copy Link",
        ...startDraft(),
        reviewFormKey: `screenshot-${pendingReviewCount}`,
      })
    },
    showScreenshotFallback: () => {
      patchState({ screenshotStatus: "fallback" })
    },
    showScreenshotFailed: () => {
      patchState({ screenshotStatus: "failed" })
    },
    showScreenshotReady: (input) => {
      const waiting =
        state.view === "review" &&
        state.media === null &&
        state.screenshotStatus !== "idle"
      if (!waiting) {
        showReview(input)
        return
      }

      // The form (and its key) is left alone: the reviewer may already be typing in it.
      patchState({
        overlayOpen: true,
        screenshotStatus: "idle",
        media: input.media,
        warnings: [...input.warnings],
        summary: input.summary,
      })
    },
    setTitleIfEmpty: (value) => {
      if (state.reviewDraft.title.trim().length > 0) {
        return
      }

      patchState({
        reviewDraft: {
          ...state.reviewDraft,
          title: value.slice(0, 200),
        },
      })
    },
    saveDraft: (draft) => {
      drafts?.save(draftPage, draft)
    },
    discardDraft: () => {
      drafts?.clear(draftPage)
      patchState({ draftRestored: false })
    },
    destroy: () => {
      state = createInitialState()
      listeners.clear()
    },
  }
}

function createInitialState(): CaptureUiState {
  return {
    view: "chooser",
    overlayOpen: false,
    recordingDockOpen: false,
    busy: false,
    screenshotStatus: "idle",
    screenshotAspectRatio: null,
    errorMessage: null,
    sendRetrying: false,
    draftRestored: false,
    recordingStartedAt: null,
    warnings: [],
    summary: { ...DEFAULT_SUMMARY },
    media: null,
    shareUrl: "",
    copyLabel: "Copy Link",
    reviewDraft: {
      title: "",
      description: "",
      priority: DEFAULT_PRIORITY,
      category: "",
      visibility: BUG_REPORT_VISIBILITY_OPTIONS.private,
      reporterName: "",
      reporterEmail: "",
    },
    reviewFormKey: "",
  }
}
