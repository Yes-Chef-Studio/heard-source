// Check for archiving tickets: API, database and dashboard.
// Creates a throwaway user, org, project and tickets, then deletes them.
// Usage: node e2e-archive.mjs [--api http://localhost:3100] [--web http://localhost:3101] [--shots dir]
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const API = arg("--api", "http://localhost:3100");
const WEB = arg("--web", "http://localhost:3101");
const SHOTS = arg("--shots", "");
const require = createRequire(process.env.PG_FROM || "/Users/user/heard-devtools/package.json");
const pg = require("pg");
const db = new pg.Client(process.env.DATABASE_URL || "postgres://heard:heard@localhost:5433/heard");
await db.connect();

let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const tag = randomBytes(4).toString("hex");
const orgs = [];
const users = [];
const browser = await chromium.launch();
const token = `tok_${tag}_0123456789abcdef`;
const headers = { origin: WEB, "content-type": "application/json" };

async function anon(path, json) {
  const res = await fetch(`${API}/rpc/${path}`, { method: "POST", headers, body: JSON.stringify({ json }) });
  return { status: res.status, data: (await res.json().catch(() => null))?.json };
}
async function member(name) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  let res = await page.request.post(`${API}/api/auth/sign-up/email`, {
    headers,
    data: { email: `${name.toLowerCase()}-${tag}@example.test`, password: randomBytes(12).toString("hex"), name },
  });
  users.push((await res.json()).user?.id);
  res = await page.request.post(`${API}/api/auth/organization/create`, { headers, data: { name: `${name} ${tag}`, slug: `${name.toLowerCase()}-${tag}` } });
  const orgId = (await res.json()).id;
  orgs.push(orgId);
  await page.request.post(`${API}/api/auth/organization/set-active`, { headers, data: { organizationId: orgId } });
  const call = async (path, json) => {
    const r = await page.request.post(`${API}/rpc/${path}`, { headers, data: { json } });
    return { status: r.status(), data: (await r.json().catch(() => null))?.json };
  };
  return { page, orgId, call };
}
const ids = (r) => (r.data?.items ?? r.data ?? []).map((t) => t.id.split("_")[0]).sort().join(",");

try {
  const { page, orgId, call } = await member("Robin");
  const other = await member("Stranger");
  await db.query(
    `insert into capture_public_key (id, organization_id, key, label, allowed_origins, share_token)
     values ($1, $2, $3, 'Acme', ARRAY['https://acme.test'], $4)`,
    [`p_${tag}`, orgId, `crk_${tag}`, token]
  );
  const add = (id, over = {}) => {
    const t = { project: `p_${tag}`, status: "to_do", visibility: "private", person: "Clarisa", page: "/", ...over };
    return db.query(
      `insert into bug_report (id, organization_id, capture_public_key_id, title, url, attachment_type, capture_key, submission_status, status, visibility, reporter_name, reporter_email)
       values ($1, $2, $3, $4, $5, 'screenshot', $6, 'ready', $7, $8, $9, $10)`,
      [`${id}_${tag}`, orgId, t.project, `Ticket ${id}`, `https://acme.test${t.page}`, `keep/${id}.jpg`, t.status, t.visibility, t.person, `${t.person.toLowerCase()}@acme.test`]
    );
  };
  await add("a", { visibility: "public", page: "/only-a", person: "Ada" });
  await add("b");
  await add("c", { status: "closed" });
  await add("d", { project: null });
  for (const [i, type] of [["a", "report_created"], ["b", "report_created"]]) {
    await db.query(`insert into notification (id, organization_id, type, bug_report_id, capture_public_key_id, actor_name) values ($1,$2,$3,$4,$5,'x')`, [`n${i}_${tag}`, orgId, type, `${i}_${tag}`, `p_${tag}`]);
  }
  await call("bugReport/addComment", { bugReportId: `a_${tag}`, body: "Keep me" });
  const A = [`a_${tag}`];
  const snapshot = async (id) =>
    (await db.query(`select to_jsonb(r) - 'archived_at' - 'archived_by_id' - 'updated_at' as row,
       (select jsonb_agg(c.body) from bug_report_comment c where c.bug_report_id = r.id) as comments from bug_report r where id = $1`, [id])).rows[0];
  const before = JSON.stringify(await snapshot(A[0]));

  // Before
  check("list shows all", ids(await call("bugReport/list", {})) === "a,b,c,d");
  check("public link opens", (await anon("bugReport/getById", { id: A[0] })).status === 200);

  // Who may archive
  check("signed out: refused", (await anon("bugReport/archive", { ids: A })).status === 401);
  check("another org: archives nothing", (await other.call("bugReport/archive", { ids: A })).data?.ids?.length === 0);
  check("still in the list", ids(await call("bugReport/list", {})) === "a,b,c,d");

  // Archive
  let r = await call("bugReport/archive", { ids: [...A, ...A] });
  check("archived", r.data?.ids?.join() === A[0], JSON.stringify(r));
  const first = (await db.query("select archived_at, archived_by_id from bug_report where id = $1", A)).rows[0];
  check("records who and when", first.archived_by_id === users[0] && Boolean(first.archived_at));
  check("archiving again changes nothing", (await call("bugReport/archive", { ids: A })).data?.ids?.length === 0);
  check("every field and comment kept", JSON.stringify(await snapshot(A[0])) === before);
  check("off the list", ids(await call("bugReport/list", {})) === "b,c,d");
  check("off a search", ids(await call("bugReport/list", { search: "Ticket a" })) === "");
  check("in the archive", ids(await call("bugReport/list", { archived: true })) === "a");
  check("archive search works", ids(await call("bugReport/list", { archived: true, search: "Ticket a" })) === "a");
  const stats = (await call("bugReport/getDashboardStats")).data;
  check("stats leave it out", stats.total === 3 && stats.open === 2 && stats.publicCount === 0, JSON.stringify(stats));
  const pages = async (archived) => ((await call("bugReport/listSites", { archived })).data ?? []).flatMap((s) => s.pages.map((p) => p.page)).sort().join();
  check("page filter follows the view", (await pages(undefined)) === "/" && (await pages(true)) === "/only-a");
  const people = async (archived) => ((await call("bugReport/listReporters", { archived })).data ?? []).map((p) => p.name).join();
  check("person filter follows the view", (await people(undefined)) === "Clarisa" && (await people(true)) === "Ada");
  const project = async () => (await call("project/list")).data.projects[0];
  check("folder count leaves it out", (await project()).reportCount === 2);
  const notes = async () => (await call("notification/list", {})).data.items.map((n) => n.reportTitle).join();
  check("notifications leave it out", (await notes()) === "Ticket b" && (await call("notification/unreadCount")).data.count === 1);

  // What other people see
  check("public link stops", (await anon("bugReport/getById", { id: A[0] })).status === 404);
  for (const p of ["getDebuggerEvents", "getNetworkRequests"])
    check(`public ${p} stops`, (await anon(`bugReport/${p}`, { id: A[0] })).status === 404);
  check("another org can't open it", (await other.call("bugReport/getById", { id: A[0] })).status === 404);
  check("client link list", ids(await anon("share/listReports", { token })) === "b,c");
  check("client link page stops", (await anon("share/getReport", { token, reportId: A[0] })).status === 404);
  check("client can't comment on it", (await anon("share/addComment", { token, reportId: A[0], name: "C", email: "c@acme.test", body: "x" })).status === 404);
  const counts = (await anon("share/getProject", { token })).data.counts;
  check("client counts leave it out", Object.values(counts).reduce((x, y) => x + y, 0) === 2, JSON.stringify(counts));
  r = await call("bugReport/getById", { id: A[0] });
  check("team can open it", r.status === 200 && r.data.archived?.by === "Robin" && r.data.canEdit === true);
  check("comments still readable", (await call("bugReport/listComments", { bugReportId: A[0] })).data?.[0]?.body === "Keep me");

  // Only ticket in "No project"
  await call("bugReport/archive", { ids: [`d_${tag}`] });
  const list = (await call("project/list")).data;
  check("No project folder stays reachable", list.unassignedCount === 0 && list.hasUnassigned === true);
  check("its archive lists it", ids(await call("bugReport/list", { projectId: "none", archived: true })) === "d");

  // Closed tickets are in the archive too
  await call("bugReport/archive", { ids: [`c_${tag}`] });
  check("archived closed ticket listed", ids(await call("bugReport/list", { archived: true })) === "a,c,d");

  // Restore
  check("another org can't restore", (await other.call("bugReport/restore", { ids: A })).data?.ids?.length === 0);
  check("signed out can't restore", (await anon("bugReport/restore", { ids: A })).status === 401);
  check("restored", (await call("bugReport/restore", { ids: [...A, `c_${tag}`, `d_${tag}`] })).data?.ids?.length === 3);
  check("back on the list", ids(await call("bugReport/list", {})) === "a,b,c,d");
  check("archive empty", ids(await call("bugReport/list", { archived: true })) === "");
  check("back on the client link", ids(await anon("share/listReports", { token })) === "a,b,c");
  check("public link works again", (await anon("bugReport/getById", { id: A[0] })).status === 200);
  check("notification back", (await notes()).includes("Ticket a"));
  check("exactly as it was", JSON.stringify(await snapshot(A[0])) === before);

  // Nothing deletes
  for (const [path, json] of [["bugReport/delete", { id: A[0] }], ["bugReport/deleteBulk", { ids: A }]])
    check(`${path} is gone`, (await call(path, json)).status === 404);
  const del = await page.request.post(`${API}/api/auth/organization/delete`, { headers, data: { organizationId: orgId } });
  check("organization can't be deleted", del.status() === 404 && /disabled/i.test(await del.text()), `${del.status()} ${await del.text()}`);
  check("and keeps its members", (await db.query("select count(*)::int n from member where organization_id = $1", [orgId])).rows[0].n === 1);
  const refused = async (sql, params) => db.query(sql, params).then(() => false, (e) => /archived, not deleted/.test(e.message));
  check("database refuses a ticket delete", await refused("delete from bug_report where id = $1", A));
  check("database refuses an organization delete", await refused("delete from organization where id = $1", [orgId]));
  check("deleting the project keeps its tickets", await db.query("delete from capture_public_key where id = $1", [`p_${tag}`]).then(() => true));
  check("all four still there", (await db.query("select count(*)::int n from bug_report where organization_id = $1", [orgId])).rows[0].n === 4);

  // Dashboard
  if (SHOTS) {
    await db.query(`insert into capture_public_key (id, organization_id, key, label, allowed_origins, share_token) values ($1, $2, $3, 'Acme', ARRAY['https://acme.test'], $4)`, [`p_${tag}`, orgId, `crk_${tag}`, token]);
    await db.query("update bug_report set capture_public_key_id = $1 where organization_id = $2", [`p_${tag}`, orgId]);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (x) => x.url().includes("/rpc/") && x.status() >= 400 && errors.push(`${x.status()} ${x.url()}`));
    const card = (id) => page.getByRole("link", { name: `Open Ticket ${id}` });
    const has = (locator) => locator.waitFor({ timeout: 15000 }).then(() => true, () => false);
    const gone = (locator) => locator.waitFor({ state: "detached", timeout: 15000 }).then(() => true, () => false);
    const menu = async (id) => {
      await card(id).locator("..").hover();
      await card(id).locator("..").getByRole("button", { name: "Report actions" }).click();
    };
    const pick = async (option) => {
      await page.getByRole("combobox", { name: "Status" }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
    await page.goto(`${WEB}/projects/p_${tag}`);
    check("ui: tickets listed", (await has(card("a"))) && (await has(card("b"))));
    await menu("a");
    check("ui: menu has Archive, no Delete", (await has(page.getByRole("menuitem", { name: "Archive" }))) && (await page.getByRole("menuitem", { name: /delete/i }).count()) === 0);
    await page.waitForTimeout(400);
    await shot("1-menu");
    await page.getByRole("menuitem", { name: "Archive" }).click();
    check("ui: leaves the list", await gone(card("a")));
    check("ui: Undo offered", await has(page.getByRole("button", { name: "Undo" })));
    await shot("2-undo");
    await page.getByRole("button", { name: "Undo" }).click();
    check("ui: Undo brings it back", await has(card("a")));
    await card("a").locator("..").hover();
    await card("a").locator("..").getByRole("checkbox").click();
    await card("b").locator("..").hover();
    await card("b").locator("..").getByRole("checkbox").click();
    check("ui: no Delete selected", (await page.getByRole("button", { name: /delete/i }).count()) === 0);
    await page.getByRole("button", { name: "Archive selected" }).click();
    check("ui: both leave the list", (await gone(card("a"))) && (await gone(card("b"))));
    await pick("Archived");
    check("ui: Archived view lists them", (await has(card("a"))) && (await has(card("b"))) && (await card("d").count()) === 0);
    check("ui: address keeps the view", page.url().includes("archived=true"));
    await page.waitForTimeout(400);
    await shot("3-archived");
    await page.reload();
    check("ui: survives a reload", await has(card("a")));
    await menu("a");
    check("ui: menu has Restore", await has(page.getByRole("menuitem", { name: "Restore" })));
    await page.reload(); // closes the menu
    await card("a").click();
    check("ui: banner says who", await has(page.getByText("Archived by Robin on")));
    check("ui: arrows follow the archive", await has(page.getByText("2 of 2").or(page.getByText("1 of 2"))));
    await shot("4-ticket");
    await page.getByRole("button", { name: "Restore" }).click();
    check("ui: banner leaves after Restore", await gone(page.getByText("Archived by Robin on")));
    await page.goto(`${WEB}/projects/p_${tag}?archived=true`);
    check("ui: only the other is archived", (await has(card("b"))) && (await card("a").count()) === 0);
    await card("b").locator("..").hover();
    await card("b").locator("..").getByRole("checkbox").click();
    await page.getByRole("button", { name: "Restore selected" }).click();
    check("ui: restored from the selection", await gone(card("b")));
    await pick("Open");
    check("ui: Open view has both", (await has(card("a"))) && (await has(card("b"))) && !page.url().includes("archived"));
    await pick("Archived");
    await page.getByRole("button", { name: "Clear filters" }).click();
    check("ui: Clear filters leaves the archive", await has(card("a")));
    await page.goto(`${WEB}/settings/organization`);
    await page.getByText("Organization Profile").waitFor();
    check("ui: no Delete organization", (await page.getByText(/delete organization/i).count()) === 0);
    const client = await (await browser.newContext()).newPage();
    await call("bugReport/archive", { ids: A });
    await client.goto(`${WEB}/p/${token}`);
    check("ui: client link hides it", (await has(client.getByText("Ticket b").first())) && (await client.getByText("Ticket a").count()) === 0);
    const status = await client.goto(`${WEB}/s/${A[0]}`).then(() => has(client.getByRole("heading", { name: "Bug report not found" })));
    check("ui: public link says not found", status);
    await client.screenshot({ path: `${SHOTS}/5-public.png` });
    check("ui: no page or API errors", errors.length === 0, errors.join(" | "));
  }
} finally {
  await browser.close();
  await db.query("set heard.allow_ticket_delete = 'on'").catch(() => undefined);
  for (const id of orgs) await db.query("delete from organization where id = $1", [id]);
  for (const id of users) await db.query(`delete from "user" where id = $1`, [id]);
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
