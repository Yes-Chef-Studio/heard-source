// Heard: keeps a report alive while Heard can't be reached. A deploy swaps the server out, a
// sleeping server or database takes a moment to wake, a connection drops: none of those should
// need the reporter to notice and press "Send report" again.
//
// Every step of sending can be repeated safely. An upload session that is never used expires, an
// upload replaces itself, and finalizing a saved report again just reports it as saved.

export type SendFailure =
  // Couldn't reach it, or it says to come back later.
  | "unavailable"
  // It answered, but broke. Often passes (a database waking up), sometimes doesn't.
  | "server-error"
  // The upload session or its upload can't be used any more. Start again from a new one.
  | "stale-session"
  // It understood and refused. Asking again won't change that.
  | "refused"

export class SendError extends Error {
  readonly failure: SendFailure

  constructor(message: string, failure: SendFailure, cause?: unknown) {
    super(message, { cause })
    this.failure = failure
  }
}

export const UNREACHABLE_MESSAGE =
  "Heard couldn't be reached, so the report hasn't been sent. Nothing you wrote is lost: check your connection and press Send report again."

const MAX_SERVER_ERRORS = 4
const UNAVAILABLE_STATUSES = new Set([
  408, 409, 425, 429, 502, 503, 504, 520, 521, 522, 523, 524, 530,
])

// Changed by tests only.
export const retryTiming = {
  delaysMs: [1000, 2000, 4000, 8000, 10_000],
  // How long to keep trying, from the first failure. Longer than a deploy takes to swap servers.
  windowMs: 3 * 60 * 1000,
  now: () => Date.now(),
  sleep: waitOrOnline,
}

export function failureForStatus(status: number): SendFailure {
  if (UNAVAILABLE_STATUSES.has(status)) return "unavailable"
  return status >= 500 ? "server-error" : "refused"
}

export type Retrier = <T>(step: () => Promise<T>) => Promise<T>

function isWorthRetrying(error: unknown, serverErrors: number): boolean {
  if (!(error instanceof SendError)) return false
  if (error.failure === "server-error") return serverErrors < MAX_SERVER_ERRORS
  return error.failure === "unavailable"
}

// One per submission: the time limit is shared by all of its steps.
export function createRetrier(
  onProgress: (state: "sending" | "retrying") => void
): Retrier {
  let firstFailureAt: number | null = null
  let retrying = false

  const setRetrying = (value: boolean) => {
    if (retrying !== value) onProgress(value ? "retrying" : "sending")
    retrying = value
  }

  // How long to wait before the next attempt, or null if there is no time for one.
  const nextDelay = (attempt: number): number | null => {
    const { delaysMs, now, windowMs } = retryTiming
    const delay = delaysMs[Math.min(attempt, delaysMs.length - 1)] ?? 0
    firstFailureAt ??= now()
    return now() + delay - firstFailureAt > windowMs ? null : delay
  }

  return async (step) => {
    let serverErrors = 0
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await step()
        setRetrying(false)
        return result
      } catch (error) {
        if (error instanceof SendError && error.failure === "server-error") {
          serverErrors += 1
        }
        const delay = isWorthRetrying(error, serverErrors)
          ? nextDelay(attempt)
          : null
        if (delay === null) throw error
        setRetrying(true)
        await retryTiming.sleep(delay)
      }
    }
  }
}

// fetch() that always ends, and says whether a failure is worth retrying. `timeoutMs` covers the
// answer only being started, so it is left out for uploads, which take as long as they take.
export async function sendRequest(
  url: string,
  init: RequestInit,
  timeoutMs?: number
): Promise<Response> {
  const controller = new AbortController()
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    throw new SendError(UNREACHABLE_MESSAGE, "unavailable", error)
  } finally {
    clearTimeout(timer)
  }
}

// Waits, but not past the moment the browser is back online.
function waitOrOnline(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      globalThis.removeEventListener?.("online", done)
      resolve()
    }
    const timer = setTimeout(done, delayMs)
    globalThis.addEventListener?.("online", done)
  })
}
