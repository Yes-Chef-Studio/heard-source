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
     values ($1, $2, $3, 'Acme', ARRAY['https://acme.test', 'https://two.test', 'https://three.test'], $4)`,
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
  check("database refuses a project delete", await refused("delete from capture_public_key where id = $1", [`p_${tag}`]));
  check("database refuses a comment delete", await refused("delete from bug_report_comment where bug_report_id = $1", A));
  check("captureKey/delete is gone", (await call("captureKey/delete", { keyId: `p_${tag}` })).status === 404);
  check("bugReport/deleteComment is gone", (await call("bugReport/deleteComment", { id: "x" })).status === 404);

  // Comments: their author archives and restores them
  const [comment] = (await call("bugReport/listComments", { bugReportId: A[0] })).data;
  const clientSees = async () => (await anon("share/getReport", { token, reportId: A[0] })).data.comments.map((c) => c.body).join();
  const clientCount = async () => (await anon("share/listReports", { token })).data.find((t) => t.id === A[0]).commentCount;
  const teamSees = async () => (await call("bugReport/listComments", { bugReportId: A[0] })).data[0];
  check("client sees the comment", (await clientSees()) === "Keep me" && (await clientCount()) === 1);
  check("another org can't archive it", (await other.call("bugReport/archiveComment", { id: comment.id })).status === 404);
  check("signed out can't archive it", (await anon("bugReport/archiveComment", { id: comment.id })).status === 401);
  await db.query("insert into member (id, organization_id, user_id, role, created_at) values ($1, $2, $3, 'member', now())", [`m_${tag}`, orgId, users[1]]);
  await other.page.request.post(`${API}/api/auth/organization/set-active`, { headers, data: { organizationId: orgId } });
  check("a teammate can't archive someone else's", (await other.call("bugReport/listComments", { bugReportId: A[0] })).status === 200 && (await other.call("bugReport/archiveComment", { id: comment.id })).status === 404);
  check("the client still sees it", (await clientSees()) === "Keep me");
  await db.query("insert into member (id, organization_id, user_id, role, created_at) values ($1, $2, $3, 'member', now())", [`r_${tag}`, orgs[1], users[0]]);
  const active = (organizationId) => page.request.post(`${API}/api/auth/organization/set-active`, { headers, data: { organizationId } });
  await active(orgs[1]);
  check("its author can't archive it from another org", (await call("bugReport/archiveComment", { id: comment.id })).status === 404);
  await active(orgId);
  check("author archives it", (await call("bugReport/archiveComment", { id: comment.id })).status === 200);
  const when = (await teamSees()).archivedAt;
  check("client no longer sees it", (await clientSees()) === "" && (await clientCount()) === 0);
  check("team still reads it, marked archived", (await teamSees()).body === "Keep me" && Boolean(when));
  await call("bugReport/archiveComment", { id: comment.id });
  check("archiving again keeps the first time", (await teamSees()).archivedAt === when);
  check("a teammate can't restore it", (await other.call("bugReport/restoreComment", { id: comment.id })).status === 404);
  check("author restores it", (await call("bugReport/restoreComment", { id: comment.id })).status === 200 && (await clientSees()) === "Keep me" && (await teamSees()).archivedAt === null);

  // Projects
  const P = { keyId: `p_${tag}` };
  // The API remembers its answer for a minute per site, so each check asks as a different one.
  const siteCheck = async (origin) => {
    const x = await fetch(`${API}/api/embed/site-check?key=crk_${tag}`, { headers: { origin, "x-crikket-public-key": `crk_${tag}` } });
    return JSON.stringify(await x.json().catch(() => x.status));
  };
  const tokenStatus = async () => (await fetch(`${API}/api/embed/capture-token`, { method: "POST", headers: { origin: "https://acme.test", "content-type": "application/json", "x-crikket-public-key": `crk_${tag}` }, body: "{}" })).status;
  const proj = async () => (await call("project/list")).data.projects.find((p) => p.id === P.keyId);
  check("widget allowed on the site", (await siteCheck("https://acme.test")).includes('"allowed":true') && (await tokenStatus()) === 200);
  check("a plain member can't archive a project", (await other.call("captureKey/archive", P)).status === 403 && (await proj()).archivedAt === null);
  check("signed out can't archive a project", (await anon("captureKey/archive", P)).status === 401);
  await other.page.request.post(`${API}/api/auth/organization/set-active`, { headers, data: { organizationId: orgs[1] } });
  check("another org can't archive it", (await other.call("captureKey/archive", P)).data === false && (await proj()).archivedAt === null);
  check("project archived", (await call("captureKey/archive", P)).data === true && Boolean((await proj()).archivedAt));
  const projectWhen = (await proj()).archivedAt;
  await call("captureKey/archive", P);
  check("archiving it again keeps the first time", (await proj()).archivedAt === projectWhen);
  check("widget off, reports refused", (await siteCheck("https://two.test")).includes('"allowed":false') && (await tokenStatus()) === 401);
  check("client link off", (await anon("share/getProject", { token })).status === 404 && (await anon("share/getReport", { token, reportId: A[0] })).status === 404);
  check("its tickets stay in it", ids(await call("bugReport/list", { projectId: P.keyId })) === "a,b,c" && (await proj()).reportCount === 3);
  check("listed last in settings", (await call("captureKey/list")).data.at(-1).archivedAt !== null);
  check("another org can't restore the project", (await other.call("captureKey/restore", P)).data === false && Boolean((await proj()).archivedAt));
  check("restored: same key, widget and client link work", (await call("captureKey/restore", P)).data === true && (await siteCheck("https://three.test")).includes('"allowed":true') && (await tokenStatus()) === 200 && (await anon("share/getProject", { token })).status === 200 && (await proj()).archivedAt === null);
  check("all four still there", (await db.query("select count(*)::int n from bug_report where organization_id = $1", [orgId])).rows[0].n === 4);

  // Dashboard
  if (SHOTS) {
    await db.query("update bug_report set capture_public_key_id = $1 where organization_id = $2", [`p_${tag}`, orgId]);
    const errors = [];
    page.on("pageerror", (e) => errors.push(`${page.url()} ${e.message}`));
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
    // Comments
    await page.goto(`${WEB}/s/${A[0]}?tab=comments`);
    await page.getByText("Keep me").first().hover();
    check("ui: no Delete comment", (await page.getByRole("button", { name: /delete/i }).count()) === 0);
    await page.getByRole("button", { name: "Archive comment" }).first().click();
    check("ui: comment marked archived", await has(page.getByText("Archived. Clients can't see it.").first()));
    await page.waitForTimeout(400);
    await shot("6-comment");
    await page.getByRole("button", { name: "Restore comment" }).first().click();
    check("ui: comment restored", await gone(page.getByText("Archived. Clients can't see it.").first()));
    // Projects
    await page.goto(`${WEB}/settings/keys`);
    await page.getByRole("button", { name: "Public key actions" }).click();
    check("ui: key menu has Archive project", await has(page.getByRole("menuitem", { name: "Archive project" })));
    check("ui: key menu has no Delete", (await page.getByRole("menuitem", { name: /delete/i }).count()) === 0);
    await page.getByRole("menuitem", { name: "Archive project" }).click();
    await has(page.getByRole("heading", { name: "Archive Acme?" }));
    await page.waitForTimeout(400);
    await shot("7-archive-project");
    await page.getByRole("dialog").getByRole("button", { name: "Archive project" }).click();
    check("ui: Restore offered in settings", await has(page.getByRole("button", { name: "Restore" })));
    await page.waitForTimeout(400);
    await shot("8-settings");
    await page.goto(`${WEB}/`);
    const summary = page.getByText("Archived projects (1)");
    check("ui: archived project listed apart", (await has(summary)) && (await page.getByRole("link", { name: /Acme/ }).filter({ visible: true }).count()) === 0);
    await summary.click();
    await page.waitForTimeout(400);
    await shot("9-projects");
    await page.getByRole("link", { name: /Acme/ }).click();
    check("ui: archived project opens with its tickets", (await has(page.getByText("Archived: the widget and client link are off."))) && (await has(card("a"))));
    await page.waitForTimeout(400);
    await shot("10-project");
    await page.goto(`${WEB}/settings/keys`);
    await page.getByRole("button", { name: "Restore" }).click();
    check("ui: project restored", await has(page.getByRole("button", { name: "Public key actions" })));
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
