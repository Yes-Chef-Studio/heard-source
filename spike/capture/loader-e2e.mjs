// End-to-end test of the script-tag widget: the small loader (/widget.js), the part it downloads on
// demand (/widget/app.*.js), and the embed snippets on client sites. The site and the API are faked
// in the browser, so it only needs something serving the two files.
//   node loader-e2e.mjs --web http://localhost:3001           a running dashboard
//   node loader-e2e.mjs --dist ../../app/sdks/capture/dist    the SDK build, no server needed
//   [--browsers chromium,webkit,firefox]
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as playwright from "playwright";

const args = process.argv.slice(2);
const arg = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const dist = arg("dist");
let WEB = arg("web");
let server;
if (dist) {
  server = createServer((req, res) => {
    try {
      const body = readFileSync(join(dist, new URL(req.url, "http://x").pathname));
      res.writeHead(200, { "content-type": "text/javascript" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, r));
  WEB = `http://localhost:${server.address().port}`;
}
if (!WEB) throw new Error("--web or --dist is required");

// Pages load the files from here; the test fetches them from WEB. (Chromium won't let a public
// site load from localhost.)
const WIDGET_HOST = "https://heard.test";
const SITE = "https://staging-site.test/";
const API = "https://heard-api.test";
const STORAGE = "https://storage.test";
const INIT = `window.Heard.init({ key: "crk_e2e", host: "${API}" })`;
// What client sites already have. Must keep working as it is.
const OLD = `<script src="${WIDGET_HOST}/widget.js" defer></script>
<script>window.addEventListener("load", function () { ${INIT} })</script>`;
// What the dashboard hands out now (public-key-row-actions.tsx).
const NEW = `<script>(function () {
  function addHeard() {
    var s = document.createElement("script")
    s.src = "${WIDGET_HOST}/widget.js"
    s.onload = function () { ${INIT} }
    document.head.appendChild(s)
  }
  if (document.readyState === "complete") addHeard()
  else window.addEventListener("load", addHeard)
})()</script>`;

let failures = 0;
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${!ok && detail !== "" ? `  (${detail})` : ""}`);
  if (!ok) failures++;
};
const SHOT = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#dde"/></svg>`;

async function open(browser, snippet, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, ...options.context });
  const page = await context.newPage();
  const seen = [];
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = { allowed: true, blockHashed: false, blockApp: false, blockLoader: false, ...options.state };
  Object.assign(state, { sessions: [], tickets: [], uploads: 0 });
  // Fails one step of sending, as an error answer or a dropped connection, until cleared.
  const shouldFail = (step) => state.failStep === step;
  const fail = (route, headers) =>
    state.failHow === "offline" ? route.abort() : route.fulfill({ status: 503, json: { message: "Heard is restarting." }, headers });
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("**/*", async (route) => {
    // WebKit asks for the page's own in-memory files (the screenshot) this way too.
    if (route.request().url().startsWith("blob:")) return route.continue();
    const url = new URL(route.request().url());
    if (url.href === SITE) {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><head>${options.head ?? ""}<script>
          addEventListener("DOMContentLoaded", () => { window.dcl = performance.now() });
          addEventListener("load", () => { window.loaded = performance.now() })</script></head>
          <body><h1>Client site</h1><p>Some words.</p>${snippet}</body>`,
      });
    }
    if (url.origin === WIDGET_HOST) {
      seen.push(url.pathname);
      if (url.pathname === "/widget.js") {
        if (state.blockLoader) return route.abort();
        if (state.loaderDelay) await new Promise((r) => setTimeout(r, state.loaderDelay));
      } else if (state.blockApp || (state.blockHashed && url.pathname !== "/widget/app.js")) {
        return state.blockHashed ? route.fulfill({ status: 404, body: "Not found" }) : route.abort();
      }
      const file = await fetch(WEB + url.pathname);
      return route.fulfill({
        status: file.status,
        contentType: file.headers.get("content-type") ?? "text/plain",
        body: Buffer.from(await file.arrayBuffer()),
      });
    }
    if (url.origin === API) {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "*" } });
      seen.push(url.pathname);
      if (url.pathname.endsWith("/site-check")) {
        state.siteCheckAt = await page.evaluate(() => window.loaded ?? null).catch(() => null);
        return route.fulfill({ json: { allowed: state.allowed, color: "#ea580c" }, headers: cors });
      }
      if (url.pathname.endsWith("/render-snapshot")) return route.fulfill({ body: SHOT, contentType: "image/svg+xml", headers: cors });
      if (url.pathname.endsWith("/capture-token") && shouldFail("token")) return fail(route, cors);
      if (url.pathname.endsWith("/capture-token")) return route.fulfill({ json: { token: "t", expiresAt: Date.now() + 60000 }, headers: cors });
      if (url.pathname.endsWith("/bug-report-upload-session")) {
        if (shouldFail("session")) return fail(route, cors);
        state.sessions.push(JSON.parse(route.request().postData()));
        return route.fulfill({
          json: { bugReportId: `r${state.sessions.length}`, captureUpload: { method: "PUT", url: `${STORAGE}/shot`, headers: {} } },
          headers: cors,
        });
      }
      if (url.pathname.endsWith("/bug-report-finalize")) {
        if (shouldFail("finalize")) return fail(route, cors);
        state.tickets.push(JSON.parse(route.request().postData()));
        return route.fulfill({ json: { id: "r", reportId: "r", shareUrl: `${API}/s/r` }, headers: cors });
      }
      return route.fulfill({ status: 500, json: { message: "stub" }, headers: cors });
    }
    if (url.origin === STORAGE) {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "*" } });
      if (shouldFail("upload")) return fail(route, cors);
      state.uploads += 1;
      return route.fulfill({ status: 200, headers: cors });
    }
    return route.abort();
  });
  await page.goto(SITE, { waitUntil: "load" });
  const tab = page.getByRole("button", { name: "Report an issue" });
  const apps = () => seen.filter((p) => p.startsWith("/widget/"));
  const count = (suffix) => seen.filter((p) => p.endsWith(suffix)).length;
  return { context, page, tab, seen, apps, count, errors, state };
}
const visible = (locator, timeout = 5000) => locator.waitFor({ state: "visible", timeout }).then(() => true, () => false);
const REPORT = { name: "Jane Smith", email: "jane&co@example.com", title: "Button overlaps the text", details: "Only on mobile, after scrolling." };
async function writeReport(s) {
  await visible(s.tab);
  await s.tab.click();
  await chooser(s.page).click();
  await s.page.getByLabel("Your name").fill(REPORT.name);
  await s.page.getByLabel("Your email").fill(REPORT.email);
  await s.page.getByLabel("What's the issue?").fill(REPORT.title);
  await s.page.getByLabel(/^Details/).fill(REPORT.details);
  await s.page.getByLabel("Priority").selectOption("high");
}
const send = (s) => s.page.getByRole("button", { name: "Send report" }).click();
const sent = (s) => visible(s.page.getByText("Thanks, it's sent"), 8000);
const chooser = (page) => page.getByRole("button", { name: /screenshot/i }).first();

async function suite(name, browser) {
  const run = async (what, fn) => {
    console.log(`\n[${name}] ${what}`);
    let session;
    try {
      await fn(async (...a) => (session = await open(browser, ...a)));
    } catch (e) {
      check(false, `${what}: threw`, e.message.split("\n")[0]);
    } finally {
      await session?.context.close();
    }
  };

  for (const [label, snippet] of [["old snippet", OLD], ["new snippet", NEW]]) {
    await run(`${label}, allowed site`, async (start) => {
      const s = await start(snippet);
      check(await visible(s.tab), "the tab appears");
      check(typeof s.state.siteCheckAt === "number", "the site check waits for the page to load");
      await s.page.waitForTimeout(400);
      check(s.apps().length === 0, "the full widget is not downloaded yet", s.apps().join());
      await s.tab.hover();
      await s.page.waitForTimeout(700);
      check(s.apps().length === 1, "hovering the tab downloads it once", s.apps().join());
      await s.tab.click();
      check(await visible(chooser(s.page)), "clicking opens the widget");
      check(s.count("/site-check") === 1, "the site is only checked once", s.count("/site-check"));
      for (let i = 0; i < 20 && s.count("/render-snapshot") === 0; i++) await s.page.waitForTimeout(100);
      check(s.count("/render-snapshot") >= 1, "the screenshot is started ahead of time");
      await chooser(s.page).click();
      check(await visible(s.page.getByPlaceholder(/./).first()), "the review form opens with the screenshot");
      check(s.errors.length === 0, "no errors on the page", s.errors.join("; "));
    });
    await run(`${label}, live site`, async (start) => {
      const s = await start(snippet, { state: { allowed: false } });
      await s.page.waitForTimeout(1500);
      check(s.count("/site-check") === 1, "the site check was made");
      check((await s.page.locator("[data-heard-widget]").count()) === 0, "nothing is shown");
      check(s.apps().length === 0 && s.count("/renderer-warmup") === 0, "nothing else is downloaded or woken");
      check(s.errors.length === 0, "no errors on the page", s.errors.join("; "));
    });
  }

  await run("new snippet, Heard slow", async (start) => {
    const s = await start(NEW, { state: { loaderDelay: 2500 } });
    const t = await s.page.evaluate(() => [window.dcl, window.loaded]);
    check(t[0] < 2000 && t[1] < 2000, "the page doesn't wait", t.map(Math.round).join());
    check(await visible(s.tab, 8000), "the tab appears when it can");
  });
  await run("new snippet, Heard down", async (start) => {
    const s = await start(NEW, { state: { blockLoader: true } });
    await s.page.waitForTimeout(800);
    check(s.errors.length === 0, "no errors on the page", s.errors.join("; "));
  });
  await run("outdated loader (its app file is gone)", async (start) => {
    const s = await start(OLD, { state: { blockHashed: true } });
    await s.tab.click();
    check(await visible(chooser(s.page)), "falls back to the current version");
    check(s.apps().at(-1) === "/widget/app.js", "from /widget/app.js", s.apps().join());
  });
  await run("download fails, then works", async (start) => {
    const s = await start(OLD, { state: { blockApp: true } });
    await s.tab.click();
    check(await visible(s.page.getByText("Try again")), "the tab says to try again");
    s.state.blockApp = false;
    await s.tab.click();
    check(await visible(chooser(s.page)), "and the next click works");
  });
  await run("click without hovering (touch)", async (start) => {
    const s = await start(OLD, { context: name === "firefox" ? {} : { hasTouch: true } });
    await visible(s.tab);
    if (name === "firefox") await s.tab.dispatchEvent("click");
    else await s.tab.tap();
    check(await visible(chooser(s.page)), "opens");
  });
  await run("script included twice", async (start) => {
    const s = await start(OLD + OLD);
    await visible(s.tab.first());
    await s.page.waitForTimeout(500);
    check((await s.tab.count()) === 1, "one tab", await s.tab.count());
  });
  await run("opened from the page's own button", async (start) => {
    const s = await start(OLD.replace(INIT, `window.Heard.init({ key: "crk_e2e", host: "${API}", hideLauncher: true })`));
    await s.page.waitForTimeout(800);
    check(!(await s.tab.isVisible()), "hideLauncher shows no tab");
    await s.page.evaluate(() => window.Heard.open());
    check(await visible(chooser(s.page)), "Heard.open() opens it");
    check(!(await s.tab.isVisible()), "still no tab");
  });
  await run("sending a report", async (start) => {
    const s = await start(OLD);
    await writeReport(s);
    await send(s);
    check(await sent(s), "the sender is told it was sent");
    const got = s.state.sessions[0] ?? {};
    check(s.state.tickets.length === 1 && s.state.uploads === 1, "exactly one ticket, with its screenshot", `${s.state.tickets.length}/${s.state.uploads}`);
    check(
      got.title === REPORT.title && got.description === REPORT.details && got.priority === "high" &&
        got.reporter?.name === REPORT.name && got.reporter?.email === REPORT.email && got.url === SITE,
      "with everything that was typed", JSON.stringify(got)
    );
    check(s.state.tickets[0]?.captureSizeBytes > 0, "and a picture that isn't empty");
  });
  for (const step of ["token", "session", "upload", "finalize"]) {
    for (const how of ["error", "offline"]) {
      await run(`sending fails at: ${step} (${how})`, async (start) => {
        const s = await start(OLD, { state: { failStep: step, failHow: how } });
        await writeReport(s);
        await send(s);
        check(await visible(s.page.getByRole("alert")), "the sender sees an error");
        check(s.state.tickets.length === 0 && !(await s.page.getByText("Thanks, it's sent").isVisible()), "and isn't told it was sent");
        check((await s.page.getByLabel("What's the issue?").inputValue()) === REPORT.title &&
          (await s.page.getByLabel(/^Details/).inputValue()) === REPORT.details, "nothing they typed is lost");
        s.state.failStep = null;
        await send(s);
        check((await sent(s)) && s.state.tickets.length === 1, "sending again works, once", s.state.tickets.length);
      });
    }
  }
  await run("marking up the screenshot fails", async (start) => {
    const s = await start(OLD);
    await writeReport(s);
    const canvas = s.page.getByLabel("Screenshot annotation editor");
    await canvas.waitFor();
    const box = await canvas.boundingBox();
    await s.page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 5 });
    await s.page.mouse.up();
    check(await s.page.getByLabel("Undo").isEnabled(), "something was drawn");
    await s.page.evaluate(() => { window.realToBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = (done) => done(null); });
    await send(s);
    check(await visible(s.page.getByRole("alert")), "the sender sees an error rather than nothing");
    check((await s.page.getByLabel("What's the issue?").inputValue()) === REPORT.title, "nothing they typed is lost");
    await s.page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.realToBlob; });
    await send(s);
    check((await sent(s)) && s.state.tickets.length === 1, "sending again works, once");
  });
  await run("API", async (start) => {
    const s = await start(OLD);
    const api = await s.page.evaluate(() => [Object.keys(window.Heard).sort().join(), window.Heard === window.CrikketCapture]);
    check(
      api[0] === "close,defaultSubmitTransport,destroy,getConfig,init,isInitialized,mount,open,reset,startRecording,stopRecording,submit,takeScreenshot,unmount",
      "window.Heard has everything it had", api[0]
    );
    check(api[1], "window.CrikketCapture still points at it");
    const threw = await s.page.evaluate(() => { try { window.Heard.init({ key: " " }); return false } catch { return true } });
    check(threw, "init() without a key still throws");
    await visible(s.tab);
    await s.page.evaluate(() => window.Heard.destroy());
    check((await s.tab.count()) === 0, "destroy() removes the tab");
  });
  await run("strict content security policy with a nonce", async (start) => {
    const csp = `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-abc'">`;
    const s = await start(OLD.replaceAll("<script", '<script nonce="abc"'), { head: csp });
    await visible(s.tab);
    await s.tab.click();
    check(await visible(chooser(s.page)), "the full widget is allowed in");
  });
}

for (const name of (arg("browsers") ?? "chromium").split(",")) {
  const browser = await playwright[name].launch();
  await suite(name, browser);
  await browser.close();
}
server?.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
