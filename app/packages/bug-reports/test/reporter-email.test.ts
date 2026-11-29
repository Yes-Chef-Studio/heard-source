import { describe, expect, it } from "bun:test"
import { reporterEmailSchema } from "../src/lib/reporter-email"

describe("reporter email", () => {
  it("keeps every ordinary address the widget's form accepts", () => {
    for (const email of [
      "jane@x.com",
      "jane+site@x.co.uk",
      "o'neil@x.com",
      "jane&co@x.com",
      "a/b@x.com",
      "josé@example.com",
      "a@exämple.com",
    ]) {
      expect(reporterEmailSchema.parse(email)).toBe(email)
    }
    expect(reporterEmailSchema.parse(" jane@x.com ")).toBe("jane@x.com")
    expect(reporterEmailSchema.parse(undefined)).toBeUndefined()
  })

  it("drops an address it can't use instead of refusing the report", () => {
    for (const email of [
      "not-an-email",
      "a?bcc=other@x.com",
      "a%0Abcc@x.com",
      "<a@x.com>",
      `${"a".repeat(200)}@x.com`,
      42,
    ]) {
      expect(reporterEmailSchema.parse(email)).toBeUndefined()
    }
  })
})
