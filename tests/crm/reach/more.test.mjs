// Repeating jobs, other people on a customer, partners, job rules, blocked
// numbers, yard signs, data feeds; and the crew's supplies used, teams, my
// week and voice memos. Synthetic data; a pinned clock (Tue 2026-11-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { setup as setupAll, store, customer, job, visit, AS } from "../work-office/fixtures.mjs";

const REP = await import("../../../netlify/lib/crm/modules/reach/repeat.mjs");
const RULES = await import("../../../netlify/lib/crm/modules/reach/rules.mjs");
const FEEDS = await import("../../../netlify/lib/crm/modules/reach/feeds.mjs");
const SEND = await import("../../../netlify/lib/crm/adapters/feeds.mjs");
const CON = await import("../../../netlify/lib/crm/modules/crew/contests.mjs");
const WEEK = await import("../../../netlify/lib/crm/modules/crew/week.mjs");
const MEMO = await import("../../../netlify/lib/crm/modules/crew/memos.mjs");
const IN = await import("../../../netlify/lib/crm/modules/comms/inbound.mjs");
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// (a body means POST unless the test says otherwise)
async function setup() {
  const x = await setupAll(), api = x.t.api.bind(x.t);
  x.t.api = (path, o = {}) => api(path, { ...o, method: o.method || (o.body !== undefined ? "POST" : "GET") });
  return x;
}
const scoped = (fn) => store.withStoreScope({ requestId: "test" }, fn);
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body.data; };

test("repeatDays (pure): weeks, months, the 31st in short months, over a year end, closed days move on", () => {
  assert.deepEqual(REP.repeatDays({ from: "2026-11-19", every: 2, unit: "week", times: 3 }), ["2026-12-03", "2026-12-17", "2026-12-31"]);
  assert.deepEqual(REP.repeatDays({ from: "2026-10-31", every: 1, unit: "month", times: 5 }), ["2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.deepEqual(REP.repeatDays({ from: "2027-01-31", every: 12, unit: "month", times: 1 }), ["2028-01-31"]);
  assert.deepEqual(REP.repeatDays({ from: "2026-11-19", every: 1, unit: "week", times: 1, open: (d) => d !== "2026-11-26" && d !== "2026-11-27" }), ["2026-11-28"]);
});

test("Repeat a job: the days are kept, each books once with its own job, no text goes out, stop cancels what's to come", async () => {
  const { t, owner, tech } = await setup();
  try {
    const c = await customer(owner), j = await job(owner, c);
    assert.equal((await t.api(`/repeats/${j.id}`, { as: owner, body: { every: 1, unit: "month", times: 3 } })).status, 409, "the job's own visit comes first");
    await visit(owner, j, { assignee_ids: [tech.id] });
    const outbox = async () => (await store.listRel("contact-outbox", c.id, { limit: 100 })).rows?.length ?? (await store.listRel("contact-outbox", c.id, { limit: 100 })).length;
    const before = await outbox();
    const seen = ok(await t.api(`/repeats/${j.id}?every=1&unit=month&times=3`, { as: owner }));
    assert.equal(seen.days.length, 3);
    assert.equal(seen.repeat, null);
    assert.ok(seen.people.length >= 4, "who could go, for Change the rest");
    const { repeat } = ok(await t.api(`/repeats/${j.id}`, { as: owner, body: { every: 1, unit: "month", times: 3 } }), 201);
    assert.deepEqual(repeat.days.map((d) => d.date), seen.days);
    assert.equal((await t.api(`/repeats/${j.id}`, { as: owner, body: { every: 1, unit: "week", times: 1 } })).status, 409, "one repeat at a time");
    const made = [];
    for (const n of [1, 2, 3]) made.push(ok(await t.api(`/repeats/${j.id}/book`, { as: owner, body: { n } })).job_id);
    assert.equal(new Set([j.id, ...made]).size, 4, "each its own job");
    assert.equal(ok(await t.api(`/repeats/${j.id}/book`, { as: owner, body: { n: 1 } })).job_id, made[0], "again is harmless");
    const first = (await store.getRecord("job", made[0])).data, v = (await store.getRecord("visit", first.visit_ids[0])).data;
    assert.equal(first.visit_ids.length, 1);
    assert.deepEqual([v.date, v.start, v.end, v.assignee_ids], [seen.days[0], "08:00", "10:00", [tech.id]]);
    assert.equal(first.totals.total_cents, j.totals.total_cents, "the same price");
    assert.equal(await outbox(), before, "no confirmation text for the days booked this way");
    assert.equal((await t.api(`/repeats/${j.id}/book`, { as: owner, body: { n: 4 } })).status, 400);
    assert.deepEqual(ok(await t.api("/repeats", { as: owner })).map((r) => [r.job, r.times, r.booked]), [[j.id, 3, 3]]);
    assert.equal((await t.api("/repeats/" + j.id, { as: tech })).status, 403);
    // the rest move together, quietly
    const chg = (body) => t.api(`/repeats/${j.id}/change`, { as: owner, body });
    assert.equal((await chg({ start: "12:00", end: "11:00" })).status, 400);
    assert.equal((await chg({ days_later: -27 - 1 })).status, 400);
    const moved = ok(await chg({ start: "13:00", end: "15:00", days_later: 1, assignee_ids: [owner.id] })).repeat;
    assert.ok(moved.days.every((d) => d.redo), "each waits for its own step");
    for (const n of [1, 2, 3]) assert.equal(ok(await t.api(`/repeats/${j.id}/book`, { as: owner, body: { n } })).job_id, made[n - 1]);
    const v2 = (await store.getRecord("visit", first.visit_ids[0])).data;
    assert.deepEqual([v2.date, v2.start, v2.end, v2.assignee_ids], [moved.days[0].date, "13:00", "15:00", [owner.id]]);
    assert.notEqual(v2.date, v.date);
    assert.equal(await outbox(), before, "still no text");
    assert.deepEqual(ok(await t.api(`/repeats/${j.id}/stop`, { as: owner, body: {} })), { cancelled: 3, kept: 0 });
    assert.equal((await store.getRecord("job", made[2])).data.status, "cancelled");
    assert.notEqual((await store.getRecord("job", j.id)).data.status, "cancelled", "the first job stays");
    assert.deepEqual(ok(await t.api("/repeats", { as: owner })), []);
    // and it can repeat again, with new jobs
    ok(await t.api(`/repeats/${j.id}`, { as: owner, body: { every: 2, unit: "week", times: 1 } }), 201);
    const again = ok(await t.api(`/repeats/${j.id}/book`, { as: owner, body: { n: 1 } })).job_id;
    assert.ok(![j.id, ...made].includes(again));
  } finally { t.done(); }
});

test("People on a customer: added once, changed, removed; techs can't", async () => {
  const { t, owner, tech } = await setup();
  try {
    const c = await customer(owner);
    const body = { client_id: cid(1), name: "Sam Example", role: "Property manager", phone: "763-555-0142" };
    const { person } = ok(await t.api(`/people/of/${c.id}`, { as: owner, body }), 201);
    assert.equal(person.phone, "+17635550142");
    ok(await t.api(`/people/of/${c.id}`, { as: owner, body }));
    assert.equal((await t.api(`/people/of/${c.id}`, { as: owner, body: { client_id: cid(2), name: " " } })).status, 400);
    ok(await t.api(`/people/${person.id}`, { as: owner, method: "PATCH", body: { role: "", note: "Has the gate code" } }));
    const [p, ...rest] = ok(await t.api(`/people/of/${c.id}`, { as: owner }));
    assert.deepEqual([p.role, p.note, rest.length], [undefined, "Has the gate code", 0]);
    assert.equal((await t.api(`/people/of/${c.id}`, { as: tech })).status, 403);
    ok(await t.api(`/people/${person.id}`, { as: owner, method: "DELETE" }));
    assert.deepEqual(ok(await t.api(`/people/of/${c.id}`, { as: owner })), []);
  } finally { t.done(); }
});

test("Partners: who they sent, one partner per customer, owed then paid", async () => {
  const { t, owner } = await setup();
  try {
    const a = await customer(owner), b = await customer(owner);
    const { partner } = ok(await t.api("/partners", { as: owner, body: { client_id: cid(3), name: "Pat Partner", usual_cents: 5000 } }), 201);
    const { partner: other } = ok(await t.api("/partners", { as: owner, body: { client_id: cid(4), name: "Lee Other" } }), 201);
    const add = (p, c, n) => t.api(`/partners/${p.id}/referrals`, { as: owner, body: { client_id: cid(n), contact_id: c.id } });
    ok(await add(partner, a, 5));
    const got = ok(await add(partner, b, 6));
    assert.deepEqual(got.referrals.map((r) => r.owed_cents), [5000, 5000]);
    assert.equal((await add(other, a, 7)).status, 400, "already someone's");
    const ref = got.referrals.find((r) => r.contact === a.id);
    ok(await t.api(`/partners/${partner.id}/referrals/${ref.key}`, { as: owner, method: "PATCH", body: { paid: true } }));
    const row = ok(await t.api("/partners", { as: owner })).find((x) => x.key === partner.id);
    assert.deepEqual([row.sent, row.owed_cents, row.paid_cents], [2, 5000, 5000]);
    assert.equal((await t.api(`/partners/${other.id}/referrals/${ref.key}`, { as: owner, method: "PATCH", body: { paid: false } })).status, 400);
  } finally { t.done(); }
});

test("Job rules: your lead sources, the smallest job (touch-ups are free), blocked numbers and STOP", async () => {
  const { t, owner, admin } = await setup();
  try {
    const put = (body, as = owner) => t.api("/own-rules", { as, method: "PUT", body });
    const r = ok(await put({ sources: ["Home show", "Referral", "Home show"], hidden_sources: ["Email", "Nope", "Other"], min_job_cents: 15000 }));
    assert.deepEqual(r.sources, ["Home show"]);
    assert.deepEqual(r.hidden_sources, ["Email"]);
    assert.ok(r.all_sources.includes("Home show") && !r.all_sources.includes("Email") && r.all_sources.at(-1) === "Other");
    const c = await customer(owner);
    const mk = (cents, kind, n) => t.api("/jobs", { as: owner, body: { client_id: cid(n), contact_id: c.id, kind, lines: [{ title: "Windows", qty_milli: 1000, unit_cents: cents }] } });
    const low = await mk(9900, "standard", 20);
    assert.equal(low.status, 400);
    assert.match(low.body.error.message, /smallest job is \$150\.00/);
    ok(await mk(15000, "standard", 21), 201);
    ok(await mk(9900, "touch_up", 22), 201);
    ok(await put({ blocked: [{ phone: "(763) 555-0177", note: "Spam" }] }));
    const from = "+17635550177";
    const inbound = (Body, sid) => scoped(() => IN.handleInboundSms({ From: from, To: "+17635550100", Body, MessageSid: sid }, { ctx: AS(owner) }));
    assert.deepEqual(await inbound("Hello", "SM" + "a".repeat(32)), { status: "blocked" });
    assert.notEqual((await inbound("STOP", "SM" + "b".repeat(32))).status, "blocked", "a STOP always counts");
    assert.equal(RULES.isBlocked({ blocked: [{ phone: from }] }, from), true);
  } finally { t.done(); }
});

test("Yard signs: anyone places one and picks it up; the due ones first; only the office deletes", async () => {
  const { t, owner, tech } = await setup();
  try {
    const add = (n, body) => t.api("/yard-signs", { as: tech, body: { client_id: cid(n), ...body } });
    const { sign } = ok(await add(30, { place: "100 Example Ave", days: 30, lat: 45.04, lng: -93.79 }), 201);
    ok(await add(30, { place: "100 Example Ave", days: 30 }));
    assert.equal(sign.collect_on, "2026-12-17");
    ok(await add(31, { place: "2nd St", days: 1 }), 201);
    assert.equal((await add(32, { place: "", days: 3 })).status, 400);
    assert.deepEqual(ok(await t.api("/yard-signs", { as: owner })).map((s) => [s.place, s.who, s.due]), [["2nd St", "Theo", false], ["100 Example Ave", "Theo", false]]);
    ok(await t.api(`/yard-signs/${sign.id}/collected`, { as: tech, body: {} }));
    const left = ok(await t.api("/yard-signs", { as: tech }));
    assert.equal(left.length, 1);
    assert.equal((await t.api(`/yard-signs/${left[0].key}`, { as: tech, method: "DELETE" })).status, 403);
    ok(await t.api(`/yard-signs/${left[0].key}`, { as: owner, method: "DELETE" }));
  } finally { t.done(); }
});

test("Supplies used on a visit: off the shop's count once, only on your own visit, the cost for the office", async () => {
  const { t, owner, tech, tech2 } = await setup();
  try {
    const { gear: g } = await (async () => { const d = ok(await t.api("/gear", { as: owner, body: { client_id: cid(40), name: "Glass soap", kind: "supply", have: 3, cost_cents: 400 } }), 201); return { gear: d.item || d.gear || d }; })();
    const v = await visit(owner, await job(owner, await customer(owner)), { assignee_ids: [tech.id] });
    const use = (as, n, id) => t.api(`/gear/${g.id || g.key}/take`, { as, body: { n, visit_id: v.id, client_id: cid(id) } });
    ok(await use(tech, 1, 41));
    ok(await use(tech, 1, 41));
    assert.equal((await use(tech2, 1, 42)).status, 403, "not their visit");
    assert.equal((await use(tech, 5, 43)).status, 409);
    const r = await t.api("/gear-used?month=2026-11", { as: owner });
    assert.deepEqual([r.body.data, r.body.meta.total_cents], [[{ name: "Glass soap", n: 1, cost_cents: 400, jobs: 1 }], 400]);
    assert.equal(ok(await t.api("/gear", { as: owner })).find((x) => x.name === "Glass soap").left, 2);
    assert.equal((await t.api("/gear-used", { as: tech })).status, 403);
  } finally { t.done(); }
});

test("Teams: no one on two; a contest by team adds them up", async () => {
  const { t, owner, admin, tech, tech2 } = await setup();
  try {
    assert.deepEqual(CON.byTeam([{ id: "a", value: 2 }, { id: "b", value: 3 }, { id: "c", name: "Cy", value: 1 }], [{ key: "t1", name: "One", member_ids: ["a", "b"] }], "b").map((x) => [x.name, x.value, x.mine]), [["One", 5, true], ["Cy", 1, undefined]]);
    const put = (teams) => t.api("/teams", { as: owner, method: "PUT", body: { teams } });
    assert.equal((await put([{ name: "One", member_ids: [tech.id] }, { name: "Two", member_ids: [tech.id] }])).status, 400);
    const { teams } = ok(await put([{ name: "One", member_ids: [tech.id] }, { name: "Two", member_ids: [tech2.id] }]));
    assert.equal(teams[0].key.length > 3, true);
    const { contest } = ok(await t.api("/contests", { as: owner, body: { client_id: cid(50), name: "Race", metric: "sales", start_on: "2026-11-01", end_on: "2026-11-30", prizes: [], by_team: true } }), 201);
    const { standings } = ok(await t.api(`/contests/${contest.id}`, { as: tech }));
    assert.deepEqual(standings, [], "nobody has sold anything yet");
    const race = CON.places(CON.byTeam([{ id: tech.id, value: 2 }, { id: tech2.id, value: 5 }], teams, tech.id), { money: true, me: tech.id });
    assert.deepEqual(race.map((s) => [s.name, !!s.me]), [["Two", false], ["One", true]]);
    assert.equal((await t.api("/teams", { as: tech, method: "PUT", body: { teams: [] } })).status, 403);
  } finally { t.done(); }
});

test("My week: Monday to Sunday beside the week before; dollars and everyone's for the office", async () => {
  const x = WEEK.tally({ from: "2026-11-16", to: "2026-11-22", techs: [{ id: "a", visits: 3, jobs: 2, done_cents: 100 }], sheets: [{ uid: "a", d: "2026-11-17", min: 90 }, { uid: "a", d: "2026-11-15", min: 60 }], pins: [{ k: [["2026-11-16", "a", "no"], ["2026-11-10", "a", "no"]] }], ratings: [{ at: "2026-11-18T15:00:00Z", s: 5, t: ["a"] }, { at: "2026-11-18T15:00:00Z", s: 4, t: ["a"] }] });
  assert.deepEqual([x.a.visits, x.a.minutes, x.a.doors, x.a.avg_stars, x.a.ratings], [3, 90, 1, 4.5, 2]);
  const { t, owner, tech } = await setup();
  try {
    const w = ok(await t.api("/week?start=2026-11-18", { as: tech }));
    assert.deepEqual([w.from, w.to, w.this_week, w.now.done_cents], ["2026-11-16", "2026-11-22", true, undefined]);
    assert.equal(ok(await t.api("/week", { as: owner })).now.done_cents, 0);
    assert.equal((await t.api("/week?start=2026-11-30", { as: tech })).status, 400);
    assert.equal((await t.api("/week/team", { as: tech })).status, 403);
    assert.ok(ok(await t.api("/week/team", { as: owner })).length >= 4);
  } finally { t.done(); }
});

test("Voice memos: only sound is kept, played whole or in pieces, deleted; techs can't open the list", async () => {
  assert.deepEqual([MEMO.rangeOf("bytes=0-1", 10), MEMO.rangeOf("bytes=5-", 10), MEMO.rangeOf("bytes=-3", 10), MEMO.rangeOf("bytes=20-", 10), MEMO.rangeOf("", 10), MEMO.rangeOf("bytes=0-1,3-4", 10)], [[0, 1], [5, 9], [7, 9], null, null, null]);
  const { t, owner, tech } = await setup();
  try {
    const c = await customer(owner), sound = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(96, 7)]);
    const send = (raw, n, as = owner) => t.api(`/voice-memos/of/${c.id}?client_id=${cid(n)}&seconds=12&note=Gate`, { as, method: "POST", raw, headers: { "content-type": "audio/webm" } });
    const { memo } = ok(await send(sound, 60), 201);
    ok(await send(sound, 60));
    assert.equal((await send(Buffer.from("<html><script>"), 61)).status, 400);
    assert.equal((await send(sound, 62, tech)).status, 403);
    assert.deepEqual(ok(await t.api(`/voice-memos/of/${c.id}`, { as: owner })).map((m) => [m.who, m.seconds, m.note]), [["Olive", 12, "Gate"]]);
    const whole = await t.api(`/voice-memos/${memo.id}/audio`, { as: owner });
    assert.equal(whole.status, 200);
    const part = await t.api(`/voice-memos/${memo.id}/audio`, { as: owner, headers: { range: "bytes=0-3" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), "bytes 0-3/100");
    ok(await t.api(`/voice-memos/${memo.id}`, { as: owner, method: "DELETE" }));
    assert.equal((await t.api(`/voice-memos/${memo.id}/audio`, { as: owner })).status, 404);
  } finally { t.done(); }
});

test("Data feeds, the address (pure): https on a public name only; every address behind it public", async () => {
  for (const bad of ["http://a.example.org/x", "https://127.0.0.1/", "https://[::1]/", "https://localhost/x", "https://a.internal/", "https://2130706433/", "https://0x7f.1/", "https://user:pw@hooks.example.com/", "https://hooks.site.org:8443/", "ftp://x.org", "nope", "https://printer/"]) assert.equal(SEND.feedUrl(bad), null, bad);
  assert.equal(SEND.feedUrl("https://hooks.zapier.com/hooks/catch/1#x"), "https://hooks.zapier.com/hooks/catch/1");
  for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "::ffff:10.0.0.1", "fd00::1", "fe80::1", "64:ff9b::a00:1", "2002:a00:1::", "junk"]) assert.equal(SEND.isPublicAddress(ip), false, ip);
  for (const ip of ["93.184.216.34", "2606:4700::1111"]) assert.equal(SEND.isPublicAddress(ip), true, ip);
  const r = await SEND.feedsLive.send({ url: "https://hooks.site.org/x", body: "{}", resolve: (h, o, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]) });
  assert.deepEqual(r, { status: "failed", code: "private_address" });
});

test("Data feeds: the secret is shown once, owners only, nothing leaves in practice, signed once live", async () => {
  const { t, owner, admin } = await setup();
  const sent = [];
  FEEDS.__setFeedSenderForTests({ send: async (x) => { sent.push(x); return { status: "sent", code: "200" }; } });
  try {
    const body = { client_id: cid(70), name: "Sheet", url: "https://hooks.site.org/x", events: ["lead.created"], people: true };
    assert.equal((await t.api("/feeds", { as: admin, body })).status, 403);
    assert.equal((await t.api("/feeds", { as: owner, body: { ...body, client_id: cid(71), url: "https://10.0.0.1/" } })).status, 400);
    const { feed, secret } = ok(await t.api("/feeds", { as: owner, body }), 201);
    assert.match(secret, /^bws_[0-9a-f]{48}$/);
    assert.equal(feed.secret, undefined);
    const got = await t.api("/feeds", { as: owner });
    assert.ok(!JSON.stringify(got.body).includes(secret), "never again");
    assert.equal(got.body.data.sending, false);
    const event = { name: "lead.created", event_id: "ev_0000000000000000000a", payload: { id: "x", wv: 1, contact_id: "ct_0000000000000000000a", at: "2026-11-17T15:00:00Z", by: owner.id } };
    assert.equal(await scoped(() => FEEDS.feedEvent(event)), 0, "practice: nothing is queued");
    assert.deepEqual(sent, []);
    const h = FEEDS.signed("k", "{}", 5)["X-Barta-Signature"];
    assert.equal(h, `t=5,v1=${createHmac("sha256", "k").update("5.{}").digest("hex")}`);
    const { secret: next } = ok(await t.api(`/feeds/${feed.id}/secret`, { as: owner, body: {} }));
    assert.notEqual(next, secret);
    ok(await t.api(`/feeds/${feed.id}`, { as: owner, method: "PATCH", body: { on: false } }));
    ok(await t.api(`/feeds/${feed.id}`, { as: owner, method: "DELETE" }));
  } finally { FEEDS.__setFeedSenderForTests(null); t.done(); }
});

test("Data feeds, live: one signed send per feed and event, the customer only when asked, a failure retries, 20 in a row turn it off", async () => {
  const { t, owner } = await setup();
  const { deployContext } = await import("../../../netlify/lib/crm/core/context.mjs");
  const env = { CRM_PRODUCTION: "1", CONTEXT: "production" };
  const sent = [];
  let answer = { status: "sent", code: "200" };
  FEEDS.__setFeedSenderForTests({ send: async (x) => { sent.push(x); return answer; } });
  try {
    const c = await customer(owner);
    const make = async (n, people) => ok(await t.api("/feeds", { as: owner, body: { client_id: cid(n), name: `F${n}`, url: "https://hooks.site.org/" + n, events: ["job.completed"], people } }), 201);
    const plain = await make(90, false), full = await make(91, true);
    await store.settledWrite("sys/mode", { system_of_record: "crm", paused: false, cutover_n: 1, cutover_at: "2026-11-16T00:00:00Z" }, { onlyIfNew: true });
    const deploy = deployContext(new Request("https://www.bartawindowwashing.com/"), { deploy: { context: "production", published: true }, site: {} }, env);
    assert.equal(deploy.prod, true);
    const live = (fn) => store.withStoreScope({ requestId: "live", deploy }, fn);
    const event = { name: "job.completed", event_id: "ev_0000000000000000000b", payload: { id: "x", wv: 2, contact_id: c.id, job_id: "jb_0000000000000000000a", total_cents: 29500, at: "2026-11-17T15:00:00Z", by: owner.id } };
    assert.equal(await live(() => FEEDS.feedEvent(event)), 2);
    const run = (f) => live(() => FEEDS.sendOne({ item: { subject: { id: f.feed.id }, data: { name: event.name, event_id: event.event_id, payload: { id: "x", contact_id: c.id, total_cents: 29500, at: event.payload.at } } }, ctx: AS(owner) }));
    assert.deepEqual(await run(plain), { result: "sent" });
    assert.deepEqual(await run(full), { result: "sent" });
    const [a, b] = sent.map((x) => JSON.parse(x.body));
    assert.equal(a.customer, undefined);
    assert.equal(b.customer.phone, c.phones[0].e164);
    const [, ts, mac] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent[0].headers["X-Barta-Signature"]);
    assert.equal(mac, createHmac("sha256", plain.secret).update(`${ts}.${sent[0].body}`).digest("hex"));
    answer = { status: "failed", code: "500" };
    for (let i = 0; i < 20; i++) assert.deepEqual(await run(plain), { retry: true, code: "feed_500" });
    assert.deepEqual(await run(plain), { result: "skipped:off" });
  } finally { FEEDS.__setFeedSenderForTests(null); t.done(); }
});

test("Bringing in expenses (pure): the CSV, the dates and amounts, what is skipped, the same row twice", async () => {
  const X = await import("../../../crm-app/modules/expenses/import.js");
  const rows = X.parseCsv('\uFEFFTransaction Date,Description,Amount\r\n11/03/2026,"Menards, Buffalo",-45.99\r\n2026-11-04,"Say ""hi""",(1,200.50)\n11/05/26,Payment,500.00\n\nbad,x,1\n');
  assert.deepEqual(rows[1], ["11/03/2026", "Menards, Buffalo", "-45.99"]);
  const map = X.guess(rows[0]);
  assert.deepEqual([map.date, map.vendor, map.amount], [0, 1, 2]);
  const out = X.readRows([rows[1], ["11/03/2026", "Menards, Buffalo", "-45.99"], ["11/05/26", "Payment", "500.00"], ["bad", "x", "1"], ["2/30/2026", "x", "1"]], map, { spent: "minus" });
  assert.deepEqual(out.good.map((r) => [r.date, r.amount_cents, r.category]), [["2026-11-03", 4599, "supplies"], ["2026-11-03", 4599, "supplies"]]);
  assert.notEqual(out.good[0].k, out.good[1].k);
  assert.deepEqual(out.bad.map((b) => b.why), ["money in, not spent", "no date", "no date"]);
  assert.deepEqual(X.readAmount("(1,200.50)"), { cents: 120050, minus: true });
  assert.equal(X.readAmount("n/a"), null);
});

test("Crew Chat, one to one: the same room from both sides, no one else sees it; reactions go on and off", async () => {
  const { t, owner, admin, tech, tech2 } = await setup();
  try {
    const { key } = ok(await t.api("/chat/direct", { as: tech, body: { uid: owner.id } }));
    assert.equal(ok(await t.api("/chat/direct", { as: owner, body: { uid: tech.id } })).key, key);
    assert.equal((await t.api("/chat/direct", { as: tech, body: { uid: tech.id } })).status, 400);
    const { note } = ok(await t.api(`/chat/rooms/${key}/notes`, { as: tech, body: { client_id: cid(80), body: "Running late" } }), 201);
    for (const u of [admin, tech2]) {
      assert.equal((await t.api(`/chat/rooms/${key}`, { as: u })).status, 404);
      assert.ok(!ok(await t.api("/chat/rooms", { as: u })).rooms.some((r) => r.key === key));
      assert.equal((await t.api(`/chat/rooms/${key}/notes/${note.id}/react`, { as: u, body: { with: "yes" } })).status, 404);
    }
    assert.equal((await t.api(`/chat/rooms/${key}`, { as: admin, method: "PATCH", body: { name: "Mine" } })).status, 404);
    const mine = ok(await t.api("/chat/rooms", { as: owner })).rooms.find((r) => r.key === key);
    assert.deepEqual([mine.direct, mine.unread], [true, true]);
    const react = (w) => t.api(`/chat/rooms/${key}/notes/${note.id}/react`, { as: owner, body: { with: w } });
    ok(await react("yes"));
    assert.equal((await react("nope")).status, 400);
    const said = async () => ok(await t.api(`/chat/rooms/${key}`, { as: owner })).notes[0].said.map((s) => [s.with, s.n, s.mine]);
    assert.deepEqual(await said(), [["yes", 1, true]]);
    ok(await react("yes"));
    assert.deepEqual(await said(), []);
  } finally { t.done(); }
});

test("Measure (pure): a 100 ft by 50 ft lot in Delano, within one percent", async () => {
  const X = await import("../../../crm-app/modules/map/measure.js");
  const lat = 45.0419, lng = -93.7891, dy = 50 / 364567, dx = 100 / (364567 * Math.cos((lat * Math.PI) / 180));
  const ring = [[lng, lat], [lng + dx, lat], [lng + dx, lat + dy], [lng, lat + dy]];
  const near = (a, b) => assert.ok(Math.abs(a - b) / b < 0.01, `${a} is near ${b}`);
  near(X.squareFeet(ring), 5000);
  near(X.feetAlong(ring), 250);
  near(X.feetAlong(ring, true), 300);
  assert.equal(X.squareFeet(ring.slice(0, 2)), 0);
});

test("Door pins as a spreadsheet: the office only", async () => {
  const { t, owner, tech } = await setup();
  try {
    const r = await t.api("/map/export-pins?from=2026-11-01&to=2026-11-30", { as: owner });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition"), /door-pins-2026-11-01-to-2026-11-30\.csv/);
    assert.equal((await t.api("/map/export-pins", { as: tech })).status, 403);
  } finally { t.done(); }
});
