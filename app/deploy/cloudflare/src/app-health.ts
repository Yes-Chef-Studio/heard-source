// Notices a frozen App container and restarts it.
//
// Cloudflare replaces a container whose process exits. One that stops answering without exiting
// counts as running, forever: on 2026-11-30 that took Heard down until someone restarted it by
// hand. Once a minute (the cron in wrangler.jsonc) the App object asks both programs in the container for
// an answer. Any answer counts, errors included: this only catches silence, so a database or
// storage outage never causes a restart. A sleeping container is left asleep.

// Failed checks in a row before a restart. A container that hasn't answered yet since it started
// gets longer, because a new one takes a while to come up.
const FAILED_CHECKS = 2
const FAILED_CHECKS_WHILE_STARTING = 6
// If a restart doesn't help, don't keep killing it: try again after this long.
const RESTART_COOLDOWN_MS = 10 * 60_000
// Reported as down without a restart having fixed it.
const ALERT_AFTER_CHECKS = 5
const PROBES = 3
const PROBE_PAUSE_MS = 5000
// The monitor itself counts as broken when no check has run for this long.
const CHECK_OVERDUE_MS = 5 * 60_000

export interface HealthState {
  // Has the container answered since it last started?
  answered: boolean
  checkedAt: number
  failedChecks: number
  // Was an outage reported, so that its end is too?
  reported: boolean
  restartedAt: number
  status: "ok" | "asleep" | "failing"
}

export const INITIAL_HEALTH: HealthState = {
  answered: false,
  checkedAt: 0,
  failedChecks: 0,
  reported: false,
  restartedAt: 0,
  status: "asleep",
}

export interface HealthDeps {
  isRunning: () => boolean
  // Resolves when the container answered, rejects when it didn't.
  probe: () => Promise<void>
  restart: () => Promise<void>
  load: () => HealthState
  save: (state: HealthState) => void
  now: () => number
  pause: (ms: number) => Promise<void>
}

async function answers(deps: HealthDeps): Promise<boolean> {
  for (let attempt = 1; attempt <= PROBES; attempt += 1) {
    try {
      await deps.probe()
      return true
    } catch {
      // It went to sleep or was replaced in the meantime: not a freeze.
      if (!deps.isRunning()) return true
      if (attempt < PROBES) await deps.pause(PROBE_PAUSE_MS)
    }
  }
  return false
}

// Runs one check. Returns what to tell a person, if anything.
export async function checkHealth(deps: HealthDeps): Promise<string | null> {
  const running = deps.isRunning()
  const answered = running && (await answers(deps))
  // Read after the probes: they take time, and the container may have started anew meanwhile.
  const before = deps.load()
  const checkedAt = deps.now()

  if (!deps.isRunning()) {
    deps.save({
      ...before,
      answered: false,
      checkedAt,
      failedChecks: 0,
      status: "asleep",
    })
    return null
  }

  if (answered) {
    deps.save({
      ...before,
      answered: true,
      checkedAt,
      failedChecks: 0,
      reported: false,
      status: "ok",
    })
    return before.reported ? "Heard is answering again." : null
  }

  const failedChecks = before.failedChecks + 1
  const limit = before.answered ? FAILED_CHECKS : FAILED_CHECKS_WHILE_STARTING
  const state: HealthState = {
    ...before,
    checkedAt,
    failedChecks,
    status: "failing",
  }

  if (
    failedChecks >= limit &&
    checkedAt - before.restartedAt >= RESTART_COOLDOWN_MS
  ) {
    // Saved first: if the restart hangs, the next check must not start another one.
    deps.save({
      ...state,
      answered: false,
      failedChecks: 0,
      reported: true,
      restartedAt: checkedAt,
    })
    try {
      await deps.restart()
      return "Heard stopped responding. Restarting it now."
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return `Heard stopped responding and the automatic restart failed (${detail}). It will be tried again in 10 minutes.`
    }
  }

  const report = failedChecks === ALERT_AFTER_CHECKS
  deps.save({ ...state, reported: before.reported || report })
  return report
    ? "Heard isn't responding and hasn't recovered by itself yet."
    : null
}

// For an outside uptime monitor (GET /api/health). Never wakes the container.
export function describeHealth(
  state: HealthState,
  now: number
): { healthy: boolean; status: string } {
  if (now - state.checkedAt > CHECK_OVERDUE_MS) {
    return { healthy: false, status: "not checked" }
  }
  return { healthy: state.status !== "failing", status: state.status }
}
