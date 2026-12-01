import { describe, expect, it } from "bun:test"
import { shouldExposeBugReportToViewer } from "../src/lib/read-access-policy"

describe("shouldExposeBugReportToViewer", () => {
  it("allows ready reports for external viewers", () => {
    expect(
      shouldExposeBugReportToViewer({
        canAccessUnready: false,
        archived: false,
        submissionStatus: "ready",
      })
    ).toBeTrue()
  })

  it("hides non-ready reports from external viewers", () => {
    expect(
      shouldExposeBugReportToViewer({
        canAccessUnready: false,
        archived: false,
        submissionStatus: "failed",
      })
    ).toBeFalse()
  })

  it("allows internal viewers to inspect non-ready reports", () => {
    expect(
      shouldExposeBugReportToViewer({
        canAccessUnready: true,
        archived: false,
        submissionStatus: "failed",
      })
    ).toBeTrue()
  })

  it("hides archived reports from external viewers, not from the team", () => {
    const archived = { archived: true, submissionStatus: "ready" }
    expect(
      shouldExposeBugReportToViewer({ ...archived, canAccessUnready: false })
    ).toBeFalse()
    expect(
      shouldExposeBugReportToViewer({ ...archived, canAccessUnready: true })
    ).toBeTrue()
  })
})
