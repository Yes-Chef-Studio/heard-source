// Freezes a real container behind the real Worker and checks that Heard recovers by itself.
// Needs Docker. Run from deploy/cloudflare: node test/freeze/freeze.mjs
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

const BASE = "http://127.0.0.1:8787"
const docker = (...args) => execFileSync("docker", args).toString().trim()
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${ok ? "" : ` (${detail})`}`)
  if (!ok) failures += 1
}
async function get(path, { headers, timeout = 8000 } = {}) {
  const started = Date.now()
  try {
    const response = await fetch(BASE + path, {
      headers,
      signal: AbortSignal.timeout(timeout),
    })
    return {
      ms: Date.now() - started,
      status: response.status,
      text: await response.text(),
    }
  } catch (error) {
    return { ms: Date.now() - started, status: 0, text: String(error) }
  }
}
const cron = () => get("/cdn-cgi/handler/scheduled", { timeout: 120_000 })
const siteCheck = (origin) =>
  get("/api/embed/site-check?key=crk_test", { headers: { origin } })
// The container answering on the dashboard's port. `docker ps` also lists the sidecars wrangler runs.
const appContainers = () =>
  docker("ps", "--format", "{{.ID}} {{.Image}} {{.Names}}")
    .split("\n")
    .filter((line) => /cloudflare-dev\/app:/i.test(line))
    .map((line) => line.split(" ")[0])

const alerts = []
const webhook = createServer((request, response) => {
  let body = ""
  request.on("data", (chunk) => {
    body += chunk
  })
  request.on("end", () => {
    alerts.push(JSON.parse(body).text)
    response.end("ok")
  })
}).listen(8799, "127.0.0.1")

const dev = spawn(
  "npx",
  [
    "wrangler", "dev", "--config", "test/freeze/wrangler.jsonc", "--port", "8787",
    "--ip", "127.0.0.1", "--persist-to", mkdtempSync(join(tmpdir(), "heard-freeze-")),
  ],
  { detached: true, env: { ...process.env, CI: "1" }, stdio: ["ignore", "inherit", "inherit"] }
)

try {
  let up = false
  for (let i = 0; i < 90 && !up; i += 1) {
    await pause(2000)
    up = (await get("/login")).status === 200
  }
  check("the stack starts", up)
  if (!up) throw new Error("not up")

  const before = await get("/login")
  check("a healthy check does nothing", (await cron()).status === 200)
  const healthy = await get("/api/health")
  check("health says ok", healthy.status === 200 && healthy.text.includes('"ok"'), healthy.text)
  check("it wasn't restarted", (await get("/login")).text === before.text)
  check("the live site gets a no", (await siteCheck("https://live.example")).text.includes('"allowed":false'))
  check("the staging site gets a yes", (await siteCheck("https://staging.example")).text.includes('"allowed":true'))

  console.log(docker("ps", "--format", "{{.ID}} {{.Image}} {{.Names}}"))
  const [id] = appContainers()
  check("the container was found", Boolean(id))
  docker("pause", id)
  const frozen = await get("/login")
  check("a frozen container hangs the dashboard, as on 2026-11-30", frozen.status !== 200, frozen.text)
  check("Docker still calls it running", docker("inspect", "-f", "{{.State.Running}}", id) === "true")

  const live = await siteCheck("https://live.example")
  check("visitors of the live site don't notice", live.status === 200 && live.ms < 2000, JSON.stringify(live))
  // Past the edge cache and the fresh minute, so this comes from the remembered answers.
  await pause(62_000)
  const staging = await siteCheck("https://staging.example")
  check("the tab still appears on the staging site", staging.text.includes('"allowed":true') && staging.ms < 2000, JSON.stringify(staging))

  const started = Date.now()
  await cron()
  check("one failed check doesn't restart it", docker("inspect", "-f", "{{.State.Running}}", id) === "true")
  check("health says failing", (await get("/api/health")).status === 503)
  await cron()
  let after = { status: 0, text: "" }
  for (let i = 0; i < 30 && after.status !== 200; i += 1) {
    after = await get("/login")
    if (after.status !== 200) await pause(1000)
  }
  check("Heard answers again by itself", after.status === 200, after.text)
  check("from a new container", after.status === 200 && after.text !== before.text, after.text)
  console.log(`      ${Math.round((Date.now() - started) / 1000)} s of checks`)
  await cron()
  const recovered = await get("/api/health")
  check("health says ok again", recovered.status === 200 && recovered.text.includes('"ok"'), recovered.text)
  check("people were told about both", alerts.length === 2 && alerts[0].includes("Restarting") && alerts[1].includes("answering again"), JSON.stringify(alerts))

  // Asleep: neither the check nor visitors may wake it.
  for (const running of appContainers()) docker("stop", "-t", "1", running)
  await pause(3000)
  await cron()
  check("a sleeping container is left asleep", appContainers().length === 0)
  check("health calls that fine", (await get("/api/health")).text.includes("asleep"))
  await pause(62_000)
  const asleep = await siteCheck("https://live.example")
  check("a live site is answered", asleep.text.includes('"allowed":false'), JSON.stringify(asleep))
  check("without waking it", appContainers().length === 0)
  check("a real visit wakes it", (await get("/login", { timeout: 60_000 })).status === 200)
} catch (error) {
  check("no unexpected error", false, error.stack)
} finally {
  webhook.close()
  try {
    process.kill(-dev.pid, "SIGTERM")
  } catch {}
}
console.log(failures ? `${failures} failed` : "All passed")
process.exit(failures ? 1 : 0)
