// Sends a real report through the real widget to a running Heard (docker-compose.heard.yml): the
// embed snippet, the loader, the screenshot renderer, the API, storage and the database. Used by CI.
//   node submit-e2e.mjs --api http://localhost:3000 --web http://localhost:3001 --storage http://localhost:9000 \
//     --key crk_... --site http://submit-site.test --title "unique title"
//   [--outage "<command>"]  run just before sending; it stops Heard and brings it back a while later
//   [--lose-answer]         the server saves the report, but its first answer never arrives
// The site and the server get made-up names in the browser and are fetched from here, because
// Chromium won't let a public site talk to localhost. The caller checks the database afterwards.
import { spawn } from "node:child_process";
import { request } from "node:http";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) throw new Error(`--${name} is required`);
  return args[i + 1];
};
const [API, WEB, STORAGE, KEY, SITE, TITLE] = ["api", "web", "storage", "key", "site", "title"].map(arg);

const outage = args.includes("--outage") ? arg("outage") : null;
let answersToLose = args.includes("--lose-answer") ? 1 : 0;

// Passes a browser request on, keeping its Host (storage URLs are signed for it).
function pass(to, route, host) {
  const req = route.request();
  const url = new URL(req.url());
  const target = new URL(to);
  return new Promise((resolve, reject) => {
    const out = request(
      { host: target.hostname, port: target.port, method: req.method(), path: url.pathname + url.search,
        headers: { ...req.headers(), ...(host ? { host } : { host: target.host }), "accept-encoding": "identity", "content-length": req.postDataBuffer()?.length ?? 0 } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      }
    );
    out.on("error", reject);
    out.end(req.postDataBuffer() ?? undefined);
  });
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const log = [];
page.on("console", (m) => log.push(`console: ${m.text()}`));
page.on("pageerror", (e) => log.push(`pageerror: ${e.message}`));
await page.route("**/*", async (route) => {
  // WebKit asks for the page's own in-memory files (the screenshot) this way too.
  if (route.request().url().startsWith("blob:")) return route.continue();
  const url = new URL(route.request().url());
  if (url.origin === SITE) {
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body><h1>Client site</h1><p>Some words.</p>
        <script src="http://heard-web.test/widget.js" defer></script>
        <script>window.addEventListener("load", function () { window.Heard.init({ key: "${KEY}", host: "http://heard-api.test" }) })</script></body>`,
    });
  }
  try {
    let answer;
    if (url.host === "heard-web.test") answer = await pass(WEB, route);
    else if (url.host === "heard-api.test") answer = await pass(API, route);
    else answer = await pass(STORAGE, route, url.host);
    log.push(`${route.request().method()} ${url.host}${url.pathname} ${answer.status}`);
    if (url.pathname.endsWith("/bug-report-finalize") && answer.status === 200 && answersToLose-- > 0) return route.abort();
    return route.fulfill(answer);
  } catch (e) {
    log.push(`${url.host}${url.pathname} ${e.message}`);
    return route.abort();
  }
});

try {
  await page.goto(SITE, { waitUntil: "load" });
  await page.getByRole("button", { name: "Report an issue" }).click();
  await page.getByRole("button", { name: /screenshot/i }).first().click();
  await page.getByLabel("Your name").fill("CI Reporter");
  // An address the form accepts and the server used to refuse.
  await page.getByLabel("Your email").fill("ci&co@example.com");
  await page.getByLabel("What's the issue?").fill(TITLE);
  await page.getByLabel(/^Details/).fill("Sent by submit-e2e.mjs");
  await page.getByLabel("Priority").selectOption("high");
  if (outage) {
    await page.getByLabel("Screenshot annotation editor").waitFor({ timeout: 60000 });
    const down = spawn("sh", ["-c", outage], { stdio: "inherit" });
    const back = new Promise((resolve) => down.on("exit", resolve));
    // Sending starts once Heard is really gone.
    for (;;) {
      const gone = await fetch(API).then(() => false, () => true);
      if (gone) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    await page.getByRole("button", { name: "Send report" }).click();
    await page.getByText("still trying to send your report").waitFor({ timeout: 10000 });
    console.log("PASS  the sender is told it is still trying");
    await back;
  } else {
    await page.getByRole("button", { name: "Send report" }).click();
    if (answersToLose) await page.getByText("still trying to send your report").waitFor({ timeout: 60000 });
  }
  await page.getByText("Thanks, it's sent").waitFor({ timeout: 90000 });
  console.log("PASS  a report sent from a client site is accepted");
} catch (e) {
  const alert = await page.getByRole("alert").allTextContents().catch(() => []);
  console.log(`FAIL  ${e.message.split("\n")[0]}\n${alert.join()}\n${log.join("\n")}`);
  await page.screenshot({ path: "smoke-submit-failure.png" }).catch(() => {});
  process.exitCode = 1;
}
await browser.close();
