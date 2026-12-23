// The reach module (Fill a Day, web forms, your own fields) and the crew's
// job checks, first days and staff files. Synthetic data; a pinned clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, store, customer, job, visit, notes, drain, AS } from "../work-office/fixtures.mjs";
import { BYTES } from "../../helpers/crm-fixtures.mjs";

const FILL = await import("../../../netlify/lib/crm/modules/reach/fill.mjs");
const FORMS = await import("../../../netlify/lib/crm/modules/reach/forms.mjs");
const FIELDS = await import("../../../netlify/lib/crm/modules/reach/fields.mjs");
const MT = await import("../../../netlify/lib/crm/modules/map/types.mjs");
const PJSON = { "x-crm-portal": "1", "content-type": "application/json" };
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("near (pure): the closest stop once, customers only, not booked, paused or without a phone", () => {
  const C = (over) => ({ n: "X", p: ["7635550100"], lc: "customer", ...over });
  const contacts = new Map([["a", C({ n: "Ann", ls: "2026-05-01" })], ["b", C({ n: "Bo" })], ["c", C({ lc: "lead" })], ["d", C({ p: [] })], ["e", C({ mu: 1 })], ["f", C({ nv: "2026-12-01" })], ["g", C({ n: "Far" })], ["h", C({ n: "Booked" })]]);
  const place = (c, la) => ({ c, la, ln: -93.79, a: "1 Example Ave" });
  const places = [place("a", 45.05), place("a", 45.044), place("b", 45.042), place("c", 45.042), place("d", 45.042), place("e", 45.042), place("f", 45.042), place("g", 45.9), place("h", 45.042)];
  const got = FILL.near([{ lat: 45.042, lng: -93.79, name: "Stop" }], places, contacts, { miles: 3, skip: new Set(["h"]) });
  assert.deepEqual(got.map((x) => [x.name, x.miles]), [["Bo", 0], ["Ann", 0.1]]);
});

test("Fill a Day: from a real visit; techs can't open it", async () => {
  const { t, owner, tech } = await setup();
  try {
    const a = await customer(owner, {}, { geo: [45.042, -93.79] });
    const b = await customer(owner, {}, { geo: [45.044, -93.79] });
    const stop = await customer(owner, { consent: { sms_service: { state: "revoked", source: "sms_stop" } } }, { geo: [45.043, -93.79] });
    await visit(owner, await job(owner, a), { date: "2026-11-19" });
    const r = await t.api("/fill-day?date=2026-11-19", { as: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.meta.visits, r.body.meta.mapped], [1, 1]);
    assert.deepEqual(r.body.data.map((x) => x.id), [b.id], "not the one booked, nor the one who said STOP");
    void stop;
    assert.equal((await t.api("/fill-day?date=2026-11-01", { as: owner })).status, 400, "not a past day");
    assert.equal((await t.api("/fill-day?date=2026-11-19&miles=99", { as: owner })).status, 400);
    assert.equal((await t.api("/fill-day?date=2026-11-19", { as: tech })).status, 403);
  } finally { t.done(); }
});

test("openDays and slugOf (pure)", () => {
  const cap = Object.fromEntries(["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"].map((d) => [d, 8]));
  assert.deepEqual(FORMS.openDays({ today: "2026-11-17", form: { notice_days: 3, per_day: 2 }, booked: new Map([["2026-11-23", 2], ["2026-11-24", 1]]), capacity: cap }), ["2026-11-20", "2026-11-24", "2026-11-25"]);
  assert.equal(FORMS.slugOf("Spring Windows & Gutters!"), "spring-windows-and-gutters");
  const h = FORMS.formHtml({ heading: "<b>Hi</b>", slug: "x-y", services: ['"><script>'] }, [], (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]));
  assert.ok(!h.includes("<script>") && !h.includes("<b>Hi"));
});

test("web forms: made, opened, closed, one link each; techs can't", async () => {
  const { t, owner, tech } = await setup();
  try {
    const mk = (as, body) => t.api("/forms", { method: "POST", as, body: { client_id: cid(1), name: "Spring windows", heading: "Get a price", services: ["Gutters"], live: true, ...body } });
    assert.equal((await mk(tech)).status, 403);
    const r = await mk(owner);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.form.slug, "spring-windows");
    assert.equal((await mk(owner, { client_id: cid(2) })).status, 400, "one link, one form");
    assert.equal((await mk(owner, { client_id: cid(3), name: "Fall", heading: "" })).status, 400);
    const id = r.body.data.form.id, g = await t.api(`/forms/${id}`, { as: owner });
    assert.equal((await t.api(`/forms/${id}`, { method: "PATCH", as: owner, body: { live: false } })).status, 400, "If-Match");
    assert.equal((await t.api(`/forms/${id}`, { method: "PATCH", as: owner, body: { live: false }, ifMatch: g.headers.get("etag") })).status, 200);
    assert.equal((await t.api("/forms", { as: owner })).body.data[0].live, false);
    assert.equal((await t.api(`/forms/${id}`, { method: "DELETE", as: owner })).status, 200);
    assert.equal((await mk(owner, { client_id: cid(4) })).status, 201, "its link is free again");
  } finally { t.done(); }
});

test("your own fields: answers by kind, kept beside the customer", async () => {
  const f = (kind, x = {}) => ({ key: "abcde", label: "F", kind, ...x });
  assert.equal(FIELDS.answer(f("number"), "4.5"), 4.5);
  assert.throws(() => FIELDS.answer(f("number"), "lots"), /enter a number/);
  assert.throws(() => FIELDS.answer(f("choice", { choices: ["A"] }), "B"), /pick one/);
  assert.equal(FIELDS.answer(f("yesno"), false), null);
  const { t, owner, tech } = await setup();
  try {
    const c = await customer(owner);
    const put = (fields, as = owner) => t.api("/own-fields", { method: "PUT", as, body: { fields } });
    assert.equal((await put([], tech)).status, 403);
    assert.equal((await put([{ label: "Ladder", kind: "choice", on: "contact" }])).status, 400, "a choice needs choices");
    const r = await put([{ label: "Ladder", kind: "choice", on: "contact", choices: ["24 ft", "32 ft"] }, { label: "Deposit", kind: "money", on: "job" }]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [a] = r.body.data.fields;
    const w = await t.api(`/own-fields/of/${c.id}`, { method: "PUT", as: owner, body: { values: { [a.key]: "32 ft", zzzzz: "no such field" } } });
    assert.deepEqual(w.body.data.values, { [a.key]: "32 ft" });
    assert.equal((await t.api(`/own-fields/of/${c.id}`, { method: "PUT", as: owner, body: { values: { [a.key]: "9 ft" } } })).status, 400);
    const g = (await t.api(`/own-fields/of/${c.id}`, { as: owner })).body.data;
    assert.deepEqual([g.on, g.fields.length], ["contact", 1], "a job's field isn't on a customer");
    assert.equal((await t.api(`/own-fields/of/${c.id}`, { as: tech })).status, 403);
    assert.equal((await t.api(`/own-fields/of/${owner.id}`, { as: owner })).status, 404);
  } finally { t.done(); }
});

test("first days: each role's steps, ticked by the person; staff files stay between them and the office", async () => {
  const { t, owner, tech, tech2 } = await setup();
  try {
    const put = (as, steps) => t.api("/first-days/steps", { method: "PUT", as, body: { steps } });
    assert.equal((await put(tech, [])).status, 403);
    assert.equal((await put(owner, [{ title: "Site", kind: "link", for: "all", url: "javascript:alert(1)" }])).status, 400);
    const steps = (await put(owner, [{ title: "How we greet people", kind: "read", for: "all", text: "Smile." }, { title: "License", kind: "file", for: "tech" }, { title: "Books", kind: "do", for: "office" }])).body.data.steps;
    const mine = async (as) => (await t.api("/first-days", { as })).body.data.steps.map((s) => [s.title, s.done]);
    assert.deepEqual(await mine(tech), [["How we greet people", false], ["License", false]]);
    assert.equal((await t.api(`/first-days/${steps[0].key}`, { method: "POST", as: tech, body: { done: true } })).status, 200);
    assert.equal((await t.api(`/first-days/${steps[2].key}`, { method: "POST", as: tech, body: { done: true } })).status, 404, "not on a tech's list");
    // the license: a file of theirs
    const sf = (await t.api("/staff-files", { method: "POST", as: tech, body: { client_id: cid(1), title: "License", ends_on: "2026-12-01", step: steps[1].key } })).body.data.file;
    const up = (as) => t.api(`/files?owner_type=staff_file&owner_id=${sf.id}&kind=document`, { method: "POST", as, raw: BYTES.jpeg(), headers: { "content-type": "image/jpeg" } });
    assert.equal((await up(tech2)).status, 403, "not on someone else's");
    const file = (await up(tech)).body.data.file;
    assert.equal((await t.api(`/staff-files/${sf.id}`, { method: "PATCH", as: tech, body: { file_id: file.id } })).status, 200);
    assert.equal((await t.api(`/files/${file.id}`, { as: tech2 })).status, 403);
    assert.equal((await t.api(`/files/${file.id}`, { as: owner })).status, 200);
    assert.deepEqual(await mine(tech), [["How we greet people", true], ["License", true]]);
    assert.equal((await t.api("/staff-files", { as: tech2 })).body.data.length, 0);
    assert.equal((await t.api("/staff-files", { as: owner })).body.data[0].state, "soon");
    assert.equal((await t.api("/staff-files", { method: "POST", as: tech2, body: { client_id: cid(2), title: "X", user_id: tech.id } })).status, 403);
    assert.equal((await t.api(`/staff-files/${sf.id}`, { method: "PATCH", as: tech2, body: { title: "Mine" } })).status, 404);
    const p = (await t.api("/first-days/team", { as: owner })).body.data.people.find((x) => x.uid === tech.id);
    assert.deepEqual([p.done, p.total], [2, 2]);
  } finally { t.done(); }
});

test("an agreement: signed with a full name, stays signed, and asks again when its words change", async () => {
  const { t, owner, tech } = await setup();
  try {
    const put = async (text, key) => (await t.api("/first-days/steps", { method: "PUT", as: owner, body: { steps: [{ ...(key ? { key } : {}), title: "Safety", kind: "sign", for: "tech", text }] } })).body.data.steps[0].key;
    const key = await put("Wear the harness."), sign = (body) => t.api(`/first-days/${key}`, { method: "POST", as: tech, body });
    assert.equal((await sign({ done: true })).status, 400, "a tick isn't a signature");
    assert.equal((await sign({ done: true, name: "Theo" })).status, 400);
    assert.equal((await sign({ done: true, name: "Theo Sample" })).status, 200);
    const mine = async () => (await t.api("/first-days", { as: tech })).body.data.steps[0];
    assert.deepEqual([(await mine()).done, (await mine()).signed_name], [true, "Theo Sample"]);
    assert.equal((await sign({ done: false })).status, 400);
    const left = async () => { const p = (await t.api("/first-days/team", { as: owner })).body.data.people.find((x) => x.uid === tech.id); return p.total - p.done; };
    assert.equal(await left(), 0);
    await put("Wear the harness. Always.", key);
    assert.equal((await mine()).done, false);
    assert.equal(await left(), 1);
  } finally { t.done(); }
});

test("what they said at the door: only words on the list, in its order", () => {
  assert.deepEqual(MT.cleanObjections(["Not now", "Price", "<script>"]), ["Price", "Not now"]);
  assert.deepEqual(MT.cleanObjections("Price"), []);
});

test("the public form: a lead and a request, once; a bot's answers go nowhere; a closed form is closed", async () => {
  const { t, owner } = await setup();
  try {
    const f = (await t.api("/forms", { method: "POST", as: owner, body: { client_id: cid(1), name: "Spring", heading: "Get a price", services: ["Gutters"], source: "Facebook", ask_day: true, live: true } })).body.data.form;
    const page = await t.portal("/p/form/spring");
    assert.equal(page.status, 200);
    assert.ok(page.text.includes("Get a price") && page.text.includes('<option value="2026-11-2'), "it offers days");
    const send = (body, headers = { "x-crm-portal": "1", "content-type": "application/json" }) => t.portal("/api/portal/form/spring", { method: "POST", headers: { ...PJSON, ...headers }, body: { client_id: cid(2), first_name: "Pat", last_name: "Formsample", phone: "(763) 555-0177", services: ["Gutters", "Free roof"], ...body } });
    assert.equal((await send({ phone: "555" })).status, 400);
    assert.equal((await send({ company_site: "spam" })).status, 200);
    assert.equal(t.stores.data.keys("rec/request/").length, 0, "a bot is thanked and dropped");
    const day = /<option value="(2026-11-\d\d)"/.exec(page.text)[1];
    const ok = await send({ day });
    assert.equal(ok.status, 200, ok.text);
    await send({ day });
    const rq = t.stores.data.keys("rec/request/").map((k) => t.stores.data.json(k));
    assert.equal(rq.length, 1, "a double tap is one");
    assert.deepEqual([rq[0].source, rq[0].services, rq[0].timing], ["website", ["Gutters"], `Asked for ${day}`]);
    const c = (await store.getRecord("contact", rq[0].contact_id)).data;
    assert.equal(c.source.source, "Facebook");
    assert.notEqual(((c.consent || {}).sms_service || {}).state, "granted", "no box ticked, no consent");
    assert.equal(t.stores.data.keys("rec/visit/").length, 0, "asking for a day books nothing");
    const g = await t.api(`/forms/${f.id}`, { as: owner });
    assert.equal(g.body.data.form.leads, 1);
    await t.api(`/forms/${f.id}`, { method: "PATCH", as: owner, body: { live: false }, ifMatch: g.headers.get("etag") });
    assert.equal((await t.portal("/p/form/spring")).status, 404);
    assert.equal((await send({ client_id: cid(3) })).status, 404);
  } finally { t.done(); }
});

test("job checks: only finished visits; a redo needs a note and tells the crew", async () => {
  const { t, owner, tech } = await setup();
  try {
    const c = await customer(owner), v = await visit(owner, await job(owner, c), { date: "2026-11-16", assignee_ids: [tech.id] });
    const say = (body, as = owner) => t.api(`/job-checks/${v.id}`, { method: "POST", as, body });
    assert.equal((await say({ verdict: "good" })).status, 409, "not finished");
    await store.updateRecord("visit", v.id, (x) => ({ ...x, status: "completed" }), AS(owner));
    assert.equal((await say({ verdict: "good" }, tech)).status, 403);
    assert.equal((await t.api("/job-checks", { as: owner })).body.meta.waiting, 1);
    assert.equal((await say({ verdict: "redo" })).status, 400);
    assert.equal((await say({ verdict: "redo", note: "Streaks on the back door" })).status, 200);
    await drain(t);
    assert.ok(notes(t).some((n) => n.user_id === tech.id && n.body.includes("Streaks")), "the crew is told");
    const l = (await t.api("/job-checks", { as: owner })).body;
    assert.deepEqual([l.meta.waiting, l.data[0].verdict], [0, "redo"]);
    assert.equal((await say({ verdict: "good" })).status, 200);
    assert.equal((await t.api("/job-checks", { as: owner })).body.data[0].note, "");
  } finally { t.done(); }
});
