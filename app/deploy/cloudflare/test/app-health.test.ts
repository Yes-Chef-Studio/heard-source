import { beforeEach, describe, expect, it } from "bun:test"
import {
  checkHealth,
  describeHealth,
  type HealthDeps,
  type HealthState,
  INITIAL_HEALTH,
} from "../src/app-health"

const MINUTE = 60_000
let state: HealthState
let clock: number
let running: boolean
let probe: () => Promise<void>
let probes: number
let restarts: number
let restart: () => Promise<void>

const deps: HealthDeps = {
  isRunning: () => running,
  load: () => state,
  now: () => clock,
  pause: () => Promise.resolve(),
  probe: () => {
    probes += 1
    return probe()
  },
  restart: () => {
    restarts += 1
    return restart()
  },
  save: (next) => {
    state = next
  },
}
const answer = () => Promise.resolve()
const silence = () => Promise.reject(new Error("timeout"))

async function minutes(count: number) {
  const messages: (string | null)[] = []
  for (let i = 0; i < count; i += 1) {
    clock += MINUTE
    messages.push(await checkHealth(deps))
  }
  return messages
}

beforeEach(() => {
  state = { ...INITIAL_HEALTH }
  clock = 1_000_000_000
  running = true
  probe = answer
  probes = 0
  restarts = 0
  restart = answer
})

describe("the App container's health check", () => {
  it("restarts a frozen container on the second failed check, and says so", async () => {
    await minutes(3)
    probe = silence
    expect(await minutes(2)).toEqual([
      null,
      "Heard stopped responding. Restarting it now.",
    ])
    expect(restarts).toBe(1)
  })

  it("says when it is back, once", async () => {
    await minutes(1)
    probe = silence
    await minutes(2)
    probe = answer
    expect(await minutes(2)).toEqual(["Heard is answering again.", null])
  })

  it("doesn't restart over one slow moment", async () => {
    await minutes(1)
    probe = silence
    await minutes(1)
    probe = answer
    await minutes(1)
    probe = silence
    await minutes(1)
    expect(restarts).toBe(0)
  })

  it("tries three times before a check counts as failed", async () => {
    let left = 2
    probe = () => (left-- > 0 ? silence() : answer())
    await minutes(1)
    expect(probes).toBe(3)
    expect(state.status).toBe("ok")
  })

  it("leaves a sleeping container asleep", async () => {
    running = false
    await minutes(10)
    expect([probes, restarts]).toEqual([0, 0])
    expect(describeHealth(state, clock)).toEqual({
      healthy: true,
      status: "asleep",
    })
  })

  it("doesn't blame a container that goes to sleep during the check", async () => {
    await minutes(1)
    probe = () => {
      running = false
      return silence()
    }
    await minutes(1)
    expect(restarts).toBe(0)
    expect(state.status).toBe("asleep")
    expect(state.answered).toBe(false)
  })

  it("gives a container that hasn't answered yet time to start", async () => {
    probe = silence
    await minutes(5)
    expect(restarts).toBe(0)
    await minutes(1)
    expect(restarts).toBe(1)
  })

  it("gives the container that replaces it the same time", async () => {
    await minutes(1)
    probe = silence
    await minutes(2)
    expect(state.answered).toBe(false)
    // The onStop hook does this too, when the platform reports the stop.
    await minutes(5)
    expect(restarts).toBe(1)
  })

  it("doesn't keep killing a container that a restart can't help", async () => {
    await minutes(1)
    probe = silence
    await minutes(60)
    expect(restarts).toBeGreaterThan(2)
    expect(restarts).toBeLessThanOrEqual(6)
  })

  it("reports a failed restart, and doesn't repeat it at once", async () => {
    await minutes(1)
    probe = silence
    restart = () => Promise.reject(new Error("took too long"))
    const messages = await minutes(5)
    expect(messages[1]).toContain("automatic restart failed (took too long)")
    expect(restarts).toBe(1)
  })

  it("records the restart before doing it, so a hung one isn't repeated", async () => {
    await minutes(1)
    probe = silence
    let seen = 0
    restart = () => {
      seen = state.restartedAt
      return answer()
    }
    await minutes(2)
    expect(seen).toBe(clock)
  })

  it("reports an outage that a restart can't be tried for yet", async () => {
    probe = silence
    const messages = await minutes(5)
    expect(messages[4]).toContain("hasn't recovered by itself yet")
  })

  it("tells an outside monitor", async () => {
    await minutes(1)
    expect(describeHealth(state, clock).healthy).toBe(true)
    probe = silence
    await minutes(1)
    expect(describeHealth(state, clock)).toEqual({
      healthy: false,
      status: "failing",
    })
  })

  it("tells an outside monitor when the checks themselves stopped", async () => {
    await minutes(1)
    expect(describeHealth(state, clock + 6 * MINUTE)).toEqual({
      healthy: false,
      status: "not checked",
    })
  })
})
