import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test"

import {
  defaultSubmitTransport,
  prepareSubmitToken,
  resetSubmitTransportState,
} from "../src/transport/default-submit-transport"
import { retryTiming } from "../src/transport/retry"
import type { CaptureSubmitRequest } from "../src/types"

const originalFetch = globalThis.fetch

const request = {
  config: {
    host: "https://api.crikket.io",
    key: "crk_transport",
    submitPath: "/api/embed/bug-reports",
    zIndex: 2_147_483_640,
  },
  report: {
    captureType: "screenshot",
    title: "Checkout issue",
    description: "Button is disabled",
    priority: "high",
    visibility: "public",
    pageUrl: "https://example.com/checkout",
    pageTitle: "Checkout",
    durationMs: null,
    deviceInfo: {
      browser: "bun-test",
    },
    debuggerSummary: {
      actions: 1,
      logs: 2,
      networkRequests: 3,
    },
    debuggerPayload: {
      actions: [],
      logs: [],
      networkRequests: [],
    },
    media: new Blob(["capture"], { type: "image/png" }),
  },
} satisfies CaptureSubmitRequest

// Waiting between attempts takes no time here, but the clock moves on by as much.
const realTiming = { ...retryTiming }
let waited = 0

beforeEach(() => {
  waited = 0
  retryTiming.now = () => waited
  retryTiming.sleep = (delayMs) => {
    waited += delayMs
    return Promise.resolve()
  }
})

afterEach(() => {
  Object.assign(retryTiming, realTiming)
  resetSubmitTransportState()
  mock.restore()
  globalThis.fetch = originalFetch
})

function installFetchMock(
  responseFactory: (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ) => Promise<Response>
) {
  const fetchMock = mock(responseFactory)

  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      fetchMock(input, init),
    {
      preconnect: originalFetch.preconnect,
    }
  )

  return fetchMock
}

describe("default submit transport regression", () => {
  it("mints a submit token, creates an upload session, uploads artifacts, and finalizes the report", async () => {
    const fetchMock = installFetchMock(
      (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1]
      ) => {
        if (String(input).endsWith("/capture-token")) {
          return Promise.resolve(
            new Response(JSON.stringify({ token: "tok_123" }), {
              status: 200,
              headers: {
                "content-type": "application/json",
              },
            })
          )
        }

        if (String(input).endsWith("/bug-report-upload-session")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                bugReportId: "br_123",
                captureUpload: {
                  headers: {
                    "content-type": "image/png",
                  },
                  method: "PUT",
                  url: "https://storage.example.com/capture-upload",
                },
                debuggerUpload: {
                  headers: {
                    "content-type": "application/json",
                  },
                  method: "PUT",
                  url: "https://storage.example.com/debugger-upload",
                },
                finalizeToken: "fin_123",
              }),
              {
                status: 200,
                headers: {
                  "content-type": "application/json",
                },
              }
            )
          )
        }

        if (
          String(input).startsWith("https://storage.example.com/") &&
          init?.method === "PUT"
        ) {
          return Promise.resolve(new Response(null, { status: 200 }))
        }

        return Promise.resolve(
          new Response(
            JSON.stringify({ report: { id: "br_123", url: "/s/br_123" } }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
              },
            }
          )
        )
      }
    )

    const result = await defaultSubmitTransport(request)

    expect(result).toEqual({
      reportId: "br_123",
      shareUrl: "https://api.crikket.io/s/br_123",
      raw: {
        report: {
          id: "br_123",
          url: "/s/br_123",
        },
      },
    })
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.crikket.io/api/embed/capture-token"
    )
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        "x-crikket-public-key": "crk_transport",
      },
      method: "POST",
      mode: "cors",
    })
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "https://api.crikket.io/api/embed/bug-report-upload-session"
    )
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        "x-crikket-capture-token": "tok_123",
        "x-crikket-public-key": "crk_transport",
      },
      method: "POST",
      mode: "cors",
    })
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "https://storage.example.com/capture-upload"
    )
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: {
        "content-type": "image/png",
      },
      method: "PUT",
    })
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "https://storage.example.com/debugger-upload"
    )
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({
      headers: {
        "content-type": "application/json",
      },
      method: "PUT",
    })
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "https://api.crikket.io/api/embed/bug-report-finalize"
    )
    expect(fetchMock.mock.calls[4]?.[1]).toMatchObject({
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        "x-crikket-capture-finalize-token": "fin_123",
        "x-crikket-public-key": "crk_transport",
      },
      method: "POST",
      mode: "cors",
    })
  })

  it("surfaces json error payloads and falls back when the response is not json", async () => {
    installFetchMock(
      (
        input: Parameters<typeof fetch>[0],
        _init?: Parameters<typeof fetch>[1]
      ) =>
        Promise.resolve(
          String(input).endsWith("/capture-token")
            ? new Response(JSON.stringify({ token: "tok_123" }), {
                status: 200,
                headers: {
                  "content-type": "application/json",
                },
              })
            : new Response(JSON.stringify({ message: "Origin not allowed." }), {
                status: 403,
                headers: {
                  "content-type": "application/json",
                },
              })
        )
    )

    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Origin not allowed."
    )

    installFetchMock(
      (
        input: Parameters<typeof fetch>[0],
        _init?: Parameters<typeof fetch>[1]
      ) =>
        Promise.resolve(
          String(input).endsWith("/capture-token")
            ? new Response(JSON.stringify({ token: "tok_123" }), {
                status: 200,
                headers: {
                  "content-type": "application/json",
                },
              })
            : new Response("upstream exploded", {
                status: 502,
                headers: {
                  "content-type": "text/plain",
                },
              })
        )
    )

    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Heard couldn't be reached, so the report hasn't been sent."
    )
  })

  it("fails before making network requests when the upload is too large", async () => {
    const fetchMock = installFetchMock(() => {
      return Promise.resolve(new Response(null, { status: 204 }))
    })
    const oversizedRequest = {
      ...request,
      report: {
        ...request.report,
        captureType: "video",
        media: {
          size: 96 * 1024 * 1024,
          type: "video/webm",
        } as Blob,
      },
    } satisfies CaptureSubmitRequest

    await expect(defaultSubmitTransport(oversizedRequest)).rejects.toThrow(
      "This recording is too large to upload reliably. Retry with a shorter recording or a screenshot."
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  })
}

const uploadSessionPayload = {
  bugReportId: "br_123",
  captureUpload: {
    headers: { "content-type": "image/png" },
    method: "PUT",
    url: "https://storage.example.com/capture-upload",
  },
  debuggerUpload: {
    headers: { "content-type": "application/json" },
    method: "PUT",
    url: "https://storage.example.com/debugger-upload",
  },
  finalizeToken: "fin_123",
}

// A server that answers every step of a submission. `overrides` replaces the answer for URLs
// ending in the given suffix; returning undefined from one falls through to the default.
function installSubmitServer(
  overrides: Record<
    string,
    (init?: Parameters<typeof fetch>[1]) => Promise<Response> | undefined
  > = {}
) {
  let tokens = 0
  return installFetchMock((input, init) => {
    const url = String(input)
    for (const [suffix, respond] of Object.entries(overrides)) {
      const response = url.endsWith(suffix) ? respond(init) : undefined
      if (response) return response
    }
    if (url.endsWith("/capture-token")) {
      tokens += 1
      return Promise.resolve(json({ token: `tok_${tokens}` }))
    }
    if (url.endsWith("/bug-report-upload-session")) {
      return Promise.resolve(json(uploadSessionPayload))
    }
    if (url.startsWith("https://storage.example.com/")) {
      return Promise.resolve(new Response(null, { status: 200 }))
    }
    return Promise.resolve(json({ id: "br_123", shareUrl: "/s/br_123" }))
  })
}

function calledUrls(fetchMock: ReturnType<typeof installFetchMock>): string[] {
  return fetchMock.mock.calls.map((call) => String(call[0]).split("/").at(-1))
}

function sessionToken(
  fetchMock: ReturnType<typeof installFetchMock>,
  index: number
): string | undefined {
  const headers = fetchMock.mock.calls[index]?.[1]?.headers as
    | Record<string, string>
    | undefined
  return headers?.["x-crikket-capture-token"]
}

describe("default submit transport speed", () => {
  it("uploads the capture and the debugger payload at the same time", async () => {
    const started: string[] = []
    const release: Array<() => void> = []
    const hold = (name: string) => () => {
      started.push(name)
      return new Promise<Response>((resolve) => {
        release.push(() => resolve(new Response(null, { status: 200 })))
      })
    }
    installSubmitServer({
      "/capture-upload": hold("capture"),
      "/debugger-upload": hold("debugger"),
    })

    const submitted = defaultSubmitTransport(request)
    while (started.length < 2) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    // Both are in flight before either has been answered.
    expect(started).toEqual(["capture", "debugger"])
    for (const finish of release) finish()
    expect((await submitted).reportId).toBe("br_123")
  })

  it("fails the submission when either upload fails", async () => {
    installSubmitServer({
      "/debugger-upload": () =>
        Promise.resolve(new Response(null, { status: 403 })),
    })

    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Artifact upload failed with status 403."
    )
  })

  it("uses a submit token fetched ahead of time instead of asking again", async () => {
    const fetchMock = installSubmitServer()

    prepareSubmitToken(request.config)
    expect(calledUrls(fetchMock)).toEqual(["capture-token"])

    await defaultSubmitTransport(request)

    expect(calledUrls(fetchMock)).toEqual([
      "capture-token",
      "bug-report-upload-session",
      "capture-upload",
      "debugger-upload",
      "bug-report-finalize",
    ])
    expect(sessionToken(fetchMock, 1)).toBe("tok_1")
  })

  it("asks for a new token for each report: a token is used once", async () => {
    const fetchMock = installSubmitServer()

    prepareSubmitToken(request.config)
    await defaultSubmitTransport(request)
    await defaultSubmitTransport(request)

    expect(
      calledUrls(fetchMock).filter((name) => name === "capture-token")
    ).toHaveLength(2)
    expect(sessionToken(fetchMock, 6)).toBe("tok_2")
  })

  it("keeps a token that is still fresh rather than fetching another", async () => {
    const fetchMock = installSubmitServer()

    prepareSubmitToken(request.config)
    prepareSubmitToken(request.config)
    prepareSubmitToken(request.config)

    expect(calledUrls(fetchMock)).toEqual(["capture-token"])
    await defaultSubmitTransport(request)
    expect(sessionToken(fetchMock, 1)).toBe("tok_1")
  })

  it("does not use a token prepared for another key", async () => {
    const fetchMock = installSubmitServer()

    prepareSubmitToken({ ...request.config, key: "crk_other" })
    await defaultSubmitTransport(request)

    expect(
      calledUrls(fetchMock).filter((name) => name === "capture-token")
    ).toHaveLength(2)
    expect(sessionToken(fetchMock, 2)).toBe("tok_2")
  })

  it("does not use a token that has gone stale", async () => {
    const fetchMock = installSubmitServer()
    const realNow = Date.now
    try {
      prepareSubmitToken(request.config)
      // Five minutes on: past the token's life on the server.
      Date.now = () => realNow() + 5 * 60 * 1000
      await defaultSubmitTransport(request)
    } finally {
      Date.now = realNow
    }

    expect(sessionToken(fetchMock, 2)).toBe("tok_2")
  })

  it("gets a new token when the one fetched ahead of time is turned down", async () => {
    let sessions = 0
    const fetchMock = installSubmitServer({
      "/bug-report-upload-session": () => {
        sessions += 1
        return sessions === 1
          ? Promise.resolve(
              json({ message: "Capture submit token is invalid." }, 401)
            )
          : undefined
      },
    })

    prepareSubmitToken(request.config)
    const result = await defaultSubmitTransport(request)

    expect(result.reportId).toBe("br_123")
    expect(calledUrls(fetchMock).slice(0, 4)).toEqual([
      "capture-token",
      "bug-report-upload-session",
      "capture-token",
      "bug-report-upload-session",
    ])
    expect(sessionToken(fetchMock, 3)).toBe("tok_2")
  })

  it("reports a refused token as before when none was fetched ahead of time", async () => {
    const fetchMock = installSubmitServer({
      "/bug-report-upload-session": () =>
        Promise.resolve(
          json({ message: "Capture submit token is invalid." }, 401)
        ),
    })

    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Capture submit token is invalid."
    )
    expect(calledUrls(fetchMock)).toEqual([
      "capture-token",
      "bug-report-upload-session",
    ])
  })

  it("falls back to asking at submit time when the early request fails", async () => {
    let tokenRequests = 0
    const fetchMock = installSubmitServer({
      "/capture-token": () => {
        tokenRequests += 1
        return tokenRequests === 1
          ? Promise.resolve(json({ message: "Too many attempts." }, 429))
          : undefined
      },
    })

    prepareSubmitToken(request.config)
    const result = await defaultSubmitTransport(request)

    expect(result.reportId).toBe("br_123")
    expect(tokenRequests).toBe(2)
    expect(sessionToken(fetchMock, 2)).toBe("tok_1")
  })
})

describe("default submit transport: Heard can't be reached for a while", () => {
  const steps = [
    "/capture-token",
    "/bug-report-upload-session",
    "/capture-upload",
    "/debugger-upload",
    "/bug-report-finalize",
  ]
  const failures: [string, () => Promise<Response>][] = [
    [
      "503 (no container)",
      () => Promise.resolve(new Response("no container", { status: 503 })),
    ],
    ["no connection", () => Promise.reject(new TypeError("Load failed"))],
    [
      "429 (too many requests)",
      () => Promise.resolve(json({ message: "Slow down." }, 429)),
    ],
    ["500", () => Promise.resolve(json({ message: "db" }, 500))],
  ]

  // Answers with `failure` the first `times` times, then as usual.
  const failing = (failure: () => Promise<Response>, times: number) => {
    let left = times
    return () => {
      left -= 1
      return left >= 0 ? failure() : undefined
    }
  }

  for (const step of steps) {
    for (const [name, failure] of failures) {
      it(`sends it all the same after ${name} at ${step}`, async () => {
        const fetchMock = installSubmitServer({ [step]: failing(failure, 3) })
        const progress: string[] = []

        const result = await defaultSubmitTransport({
          ...request,
          onProgress: (state) => progress.push(state),
        })

        expect(result.reportId).toBe("br_123")
        expect(progress[0]).toBe("retrying")
        expect(progress.at(-1)).toBe("sending")
        // Only the step that failed is repeated (and a new token for each upload session).
        const urls = calledUrls(fetchMock)
        for (const other of steps) {
          const expected =
            other === step ||
            (step === "/bug-report-upload-session" &&
              other === "/capture-token")
              ? 4
              : 1
          expect(urls.filter((url) => `/${url}` === other)).toHaveLength(
            expected
          )
        }
      })
    }
  }

  for (const [name, failure] of failures.slice(0, 3)) {
    it(`rides out two and a half minutes of ${name}`, async () => {
      installSubmitServer({
        "/bug-report-upload-session": () =>
          waited < 150_000 ? failure() : undefined,
      })
      expect((await defaultSubmitTransport(request)).reportId).toBe("br_123")
    })
  }

  it("gives up in the end, and says what happened in plain words", async () => {
    installSubmitServer({
      "/bug-report-finalize": () =>
        Promise.reject(new TypeError("NetworkError when attempting to fetch")),
    })
    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Heard couldn't be reached, so the report hasn't been sent."
    )
    expect(waited).toBeGreaterThan(160_000)
    expect(waited).toBeLessThanOrEqual(180_000)
  })

  it("does not keep the reporter waiting on a server that answers but is broken", async () => {
    installSubmitServer({
      "/bug-report-upload-session": () =>
        Promise.resolve(json({ message: "Something broke." }, 500)),
    })
    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Something broke."
    )
    expect(waited).toBeLessThan(10_000)
  })

  it("does not retry a refusal", async () => {
    const fetchMock = installSubmitServer({
      "/capture-token": () =>
        Promise.resolve(json({ message: "Origin is not allowed." }, 403)),
    })
    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Origin is not allowed."
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("waits while the server is still saving the report", async () => {
    installSubmitServer({
      "/bug-report-finalize": failing(
        () => Promise.resolve(json({ message: "Still processing." }, 409)),
        2
      ),
    })
    expect((await defaultSubmitTransport(request)).reportId).toBe("br_123")
  })

  it("does not take just any 200 as sent", async () => {
    installSubmitServer({
      "/bug-report-finalize": () =>
        Promise.resolve(
          new Response("<html>Sign in to the wifi</html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          })
        ),
    })
    await expect(defaultSubmitTransport(request)).rejects.toThrow(
      "Heard couldn't be reached"
    )
  })

  it("gets another upload session when the first can't be used any more", async () => {
    for (const [step, status] of [
      ["/bug-report-finalize", 401],
      ["/bug-report-finalize", 404],
      ["/bug-report-finalize", 400],
      ["/capture-upload", 403],
    ] as const) {
      const fetchMock = installSubmitServer({
        [step]: failing(
          () => Promise.resolve(json({ message: "Expired." }, status)),
          1
        ),
      })
      expect((await defaultSubmitTransport(request)).reportId).toBe("br_123")
      expect(
        calledUrls(fetchMock).filter(
          (url) => url === "bug-report-upload-session"
        )
      ).toHaveLength(2)
    }
  })
})

describe("default submit transport: sending the same report again", () => {
  const capture = (
    overrides: Partial<CaptureSubmitRequest["report"]> = {}
  ) => ({
    ...request,
    report: { ...request.report, captureId: "blob:1", ...overrides },
  })

  // Numbers the sessions, and counts the tickets: one per finalized session, as on the server.
  // The first finalize saves the report, but its answer never arrives.
  function installServerThatLosesTheAnswer() {
    let sessions = 0
    let reachable = true
    const tickets = new Set<string>()
    const fetchMock = installSubmitServer({
      "/bug-report-upload-session": () => {
        sessions += 1
        return Promise.resolve(
          json({ ...uploadSessionPayload, bugReportId: `br_${sessions}` })
        )
      },
      "/bug-report-finalize": (init) => {
        const { id } = JSON.parse(String(init?.body)) as { id: string }
        tickets.add(id)
        return reachable
          ? Promise.resolve(json({ id }))
          : Promise.reject(new TypeError("Failed to fetch"))
      },
    })
    return {
      fetchMock,
      tickets,
      setReachable: (value: boolean) => {
        reachable = value
      },
    }
  }

  const failThenSend = async (
    again: CaptureSubmitRequest
  ): Promise<{ tickets: string[]; reportId: string | undefined }> => {
    const server = installServerThatLosesTheAnswer()
    server.setReachable(false)
    const failed = await defaultSubmitTransport(capture()).then(
      () => false,
      () => true
    )
    server.setReachable(true)
    if (!failed) throw new Error("The first attempt should have failed.")
    const { reportId } = await defaultSubmitTransport(again)
    return { tickets: [...server.tickets], reportId }
  }

  it("makes one ticket, not two, when the first attempt was saved after all", async () => {
    expect(await failThenSend(capture())).toEqual({
      tickets: ["br_1"],
      reportId: "br_1",
    })
  })

  it("also when the markup was exported again", async () => {
    const media = new Blob(["marked up"], { type: "image/png" })
    expect((await failThenSend(capture({ media }))).tickets).toEqual(["br_1"])
  })

  it("sends changed words as their own report rather than dropping them", async () => {
    const changed = await failThenSend(capture({ description: "And this" }))
    expect(changed.reportId).toBe("br_2")
  })

  it("never mixes up two captures, even with the same words", async () => {
    const other = await failThenSend(capture({ captureId: "blob:2" }))
    expect(other.reportId).toBe("br_2")
  })

  it("starts afresh once the first session is too old to finish", async () => {
    const realNow = Date.now
    const server = installServerThatLosesTheAnswer()
    server.setReachable(false)
    await expect(defaultSubmitTransport(capture())).rejects.toThrow()
    server.setReachable(true)
    try {
      Date.now = () => realNow() + 15 * 60 * 1000
      expect((await defaultSubmitTransport(capture())).reportId).toBe("br_2")
    } finally {
      Date.now = realNow
    }
  })

  it("starts afresh after a report that was sent", async () => {
    const server = installServerThatLosesTheAnswer()
    await defaultSubmitTransport(capture())
    expect((await defaultSubmitTransport(capture())).reportId).toBe("br_2")
    expect(server.tickets.size).toBe(2)
  })
})

describe("attachments", () => {
  it("uploads attached files and still finalizes with the activity log's encoding and size", async () => {
    const puts: string[] = []
    let finalizeBody: Record<string, unknown> | null = null
    let sessionBody: Record<string, unknown> | null = null
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    const target = (name: string) => ({
      headers: {},
      method: "PUT",
      url: `https://storage.example.com/${name}`,
    })

    installFetchMock(async (input, init) => {
      const url = String(input)
      if (url.endsWith("/capture-token")) return json({ token: "tok" })
      if (url.endsWith("/bug-report-upload-session")) {
        sessionBody = JSON.parse(String(init?.body))
        return json({
          bugReportId: "br_att",
          captureUpload: target("capture"),
          debuggerUpload: target("debugger"),
          attachmentUploads: [target("att-1"), target("att-2")],
          finalizeToken: "fin",
        })
      }
      if (url.startsWith("https://storage.example.com/")) {
        puts.push(url.slice("https://storage.example.com/".length))
        return new Response(null, { status: 200 })
      }
      if (url.endsWith("/bug-report-finalize")) {
        finalizeBody = JSON.parse(String(init?.body))
        return json({ id: "br_att", shareUrl: "/s/br_att" })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await defaultSubmitTransport({
      ...request,
      report: {
        ...request.report,
        attachments: [
          new File(["png"], "mockup.png", { type: "image/png" }),
          new File(["%PDF"], "brief.pdf", { type: "application/pdf" }),
        ],
      },
    })

    expect(result.reportId).toBe("br_att")
    expect(sessionBody?.attachments).toEqual([
      { name: "mockup.png", contentType: "image/png", size: 3 },
      { name: "brief.pdf", contentType: "application/pdf", size: 4 },
    ])
    expect(puts.sort()).toEqual(["att-1", "att-2", "capture", "debugger"])
    // Regression: with files attached, the log's encoding was lost and the server read gzip as JSON.
    expect(finalizeBody?.debuggerContentEncoding).toBe("gzip")
    expect(Number(finalizeBody?.debuggerSizeBytes)).toBeGreaterThan(0)
  })
})
