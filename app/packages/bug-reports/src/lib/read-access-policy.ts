import { BUG_REPORT_SUBMISSION_STATUS_OPTIONS } from "@crikket/shared/constants/bug-report"

export function shouldExposeBugReportToViewer(input: {
  // Team members also see archived tickets and ones that are not ready yet.
  canAccessUnready: boolean
  archived: boolean
  submissionStatus: string
}): boolean {
  return (
    input.canAccessUnready ||
    (!input.archived &&
      input.submissionStatus === BUG_REPORT_SUBMISSION_STATUS_OPTIONS.ready)
  )
}
