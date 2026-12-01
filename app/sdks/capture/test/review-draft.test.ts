import { afterEach, beforeEach, describe, expect, it } from "bun:test"

import { createReviewDraftStorage } from "../src/ui/review-draft-storage"
import { createCaptureUiStore } from "../src/ui/store/capture-ui-store"

const original = {
  localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
  location: Object.getOwnPropertyDescriptor(globalThis, "location"),
  now: Date.now,
}
let stored: Map<string, string>
let page: { pathname: string; search: string; hash: string }

const define = (name: string, get: () => unknown) =>
  Object.defineProperty(globalThis, name, { configurable: true, get })

beforeEach(() => {
  stored = new Map()
  page = { pathname: "/pricing", search: "", hash: "" }
  define("localStorage", () => ({
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => stored.delete(key),
    setItem: (key: string, value: string) => stored.set(key, value),
  }))
  define("location", () => page)
})

afterEach(() => {
  Date.now = original.now
  for (const name of ["localStorage", "location"] as const) {
    const descriptor = original[name]
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const written = {
  title: "Button overlaps",
  description: "Only on mobile.",
  priority: "high",
  category: "copy",
  reporterName: "Jane",
  reporterEmail: "jane@example.com",
} as const

// A fresh page load: nothing survives but what is in the browser's storage.
const loadPage = (key = "crk_a") =>
  createCaptureUiStore(createReviewDraftStorage(key))
const openForm = (store = loadPage()) => {
  store.showScreenshotPending({ aspectRatio: 1 })
  return store
}

describe("unsent reports", () => {
  it("come back after a reload", () => {
    openForm().saveDraft(written)
    const state = openForm().getSnapshot()
    expect(state.reviewDraft).toMatchObject(written)
    expect(state.draftRestored).toBe(true)
  })

  it("come back after closing the widget, or retaking the screenshot", () => {
    const store = openForm()
    store.saveDraft(written)
    store.close()
    store.openChooser()
    expect(openForm(store).getSnapshot().reviewDraft.title).toBe(written.title)
  })

  it("come back in the form for a recording too", () => {
    openForm().saveDraft(written)
    const store = loadPage()
    store.showReview({
      media: {
        blob: new Blob(["video"]),
        captureType: "video",
        durationMs: 1,
        objectUrl: "blob:v",
      },
      summary: { actions: 0, logs: 0, networkRequests: 0 },
      warnings: [],
    })
    expect(store.getSnapshot().reviewDraft.description).toBe(
      written.description
    )
  })

  it("are gone once sent", () => {
    const store = openForm()
    store.saveDraft(written)
    store.showSuccess()
    expect(openForm().getSnapshot()).toMatchObject({
      draftRestored: false,
      reviewDraft: { title: "", description: "", priority: "" },
    })
    expect(stored.size).toBe(0)
  })

  it("are kept when sending fails", () => {
    const store = openForm()
    store.saveDraft(written)
    store.showError("Heard couldn't be reached.")
    expect(openForm().getSnapshot().reviewDraft.title).toBe(written.title)
  })

  it("can be cleared", () => {
    const store = openForm()
    store.saveDraft(written)
    const reopened = openForm()
    reopened.discardDraft()
    expect(reopened.getSnapshot().draftRestored).toBe(false)
    expect(stored.size).toBe(0)
  })

  it("stay with their page", () => {
    openForm().saveDraft(written)
    page.pathname = "/about"
    expect(openForm().getSnapshot().reviewDraft.title).toBe("")
    page.pathname = "/pricing"
    page.hash = "#faq"
    expect(openForm().getSnapshot().reviewDraft.title).toBe(written.title)
    page.hash = "#/other-app-page"
    expect(openForm().getSnapshot().reviewDraft.title).toBe("")
  })

  it("sending one leaves the ones on other pages alone", () => {
    openForm().saveDraft(written)
    page.pathname = "/about"
    const about = openForm()
    about.saveDraft({ ...written, title: "About" })
    about.showSuccess()
    page.pathname = "/pricing"
    expect(openForm().getSnapshot().reviewDraft.title).toBe(written.title)
  })

  it("belong to the page the form was opened on, even if the address changes", () => {
    const store = openForm()
    page.pathname = "/moved-on"
    store.saveDraft(written)
    page.pathname = "/pricing"
    expect(openForm().getSnapshot().reviewDraft.title).toBe(written.title)
  })

  it("stay with their project", () => {
    openForm().saveDraft(written)
    expect(openForm(loadPage("crk_b")).getSnapshot().draftRestored).toBe(false)
  })

  it("are not kept for longer than a week", () => {
    openForm().saveDraft(written)
    Date.now = () => original.now() + 8 * 24 * 60 * 60 * 1000
    expect(openForm().getSnapshot().reviewDraft.title).toBe("")
  })

  it("are not kept if nothing was written", () => {
    openForm().saveDraft({ ...written, title: "  ", description: "" })
    expect(stored.size).toBe(0)
  })

  it("are limited in number, newest first", () => {
    for (let i = 0; i < 15; i += 1) {
      page.pathname = `/page-${i}`
      Date.now = () => original.now() + i
      openForm().saveDraft(written)
    }
    expect(openForm().getSnapshot().draftRestored).toBe(true)
    page.pathname = "/page-0"
    expect(openForm().getSnapshot().draftRestored).toBe(false)
  })

  it("that can't be read don't get in the way", () => {
    for (const junk of [
      "{",
      "null",
      "[]",
      '{"/pricing":5}',
      '{"/pricing":{"savedAt":9e15,"title":7}}',
    ]) {
      stored.set("heard:drafts:crk_a", junk)
      expect(openForm().getSnapshot().reviewDraft.title).toBe("")
    }
  })

  it("the form works where storage is blocked or full", () => {
    define("localStorage", () => {
      throw new Error("SecurityError")
    })
    const store = openForm()
    store.saveDraft(written)
    store.showSuccess()
    expect(store.getSnapshot().view).toBe("success")
  })
})
