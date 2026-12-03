import { BUG_REPORT_VISIBILITY_OPTIONS } from "@crikket/shared/constants/bug-report"
import { DEFAULT_PRIORITY } from "@crikket/shared/constants/priorities"
import {
  defaultSubmitTransport,
  prepareSubmitToken,
} from "../transport/default-submit-transport"
import type {
  CapturedMedia,
  CaptureRuntimeConfig,
  CaptureSubmissionDraft,
  CaptureSubmitRequest,
  CaptureSubmitResult,
  CaptureSubmitTransport,
  ReviewSnapshot,
} from "../types"
import { getDeviceInfo, getPageTitle, getPageUrl } from "../utils"

// Heard: called when the review screen has its capture, so the first request of a submission is
// already answered by the time "Send report" is clicked. Only the built-in transport has one.
export function prepareSubmit(input: {
  config: CaptureRuntimeConfig
  submitTransport?: CaptureSubmitTransport
}): void {
  if (!input.submitTransport) prepareSubmitToken(input.config)
}

export function submitCapturedReport(input: {
  config: CaptureRuntimeConfig
  draft: CaptureSubmissionDraft
  media: CapturedMedia
  review: ReviewSnapshot
  attachments?: File[]
  submitTransport?: CaptureSubmitTransport
  onProgress?: CaptureSubmitRequest["onProgress"]
}): Promise<CaptureSubmitResult> {
  const submitTransport = input.submitTransport ?? defaultSubmitTransport

  return submitTransport({
    config: input.config,
    onProgress: input.onProgress,
    report: {
      captureType: input.media.captureType,
      title: input.draft.title.trim(),
      description: input.draft.description.trim(),
      // The form requires a priority, so the fallback only covers callers that skip it.
      priority: input.draft.priority || DEFAULT_PRIORITY,
      category: input.draft.category || null,
      visibility: BUG_REPORT_VISIBILITY_OPTIONS.private,
      reporter: input.draft.reporterName?.trim()
        ? {
            name: input.draft.reporterName.trim(),
            email: input.draft.reporterEmail?.trim() || undefined,
          }
        : undefined,
      pageUrl: getPageUrl(),
      pageTitle: getPageTitle(),
      durationMs: input.media.durationMs,
      deviceInfo: getDeviceInfo(),
      debuggerPayload: input.review.debuggerPayload,
      debuggerSummary: input.review.debuggerSummary,
      media: input.media.blob,
      // Unique to the capture, and kept when markup is drawn onto it.
      captureId: input.media.objectUrl,
      attachments: input.attachments?.length ? input.attachments : undefined,
    },
  })
}
