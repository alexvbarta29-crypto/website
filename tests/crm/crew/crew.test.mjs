// The crew module: Crew Chat (who may open, write and remove; unread; @names),
// Truck & Shop (take and return never go past what's there; costs hidden from
// techs) and Contests (places, ties, no dollar amounts for techs). Synthetic
// data only; a pinned clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, store, AS, pin } from "../work-office/fixtures.mjs";

const CH = await import("../../../netlify/lib/crm/modules/crew/chat.mjs");
const CT = await import("../../../netlify/lib/crm/modules/crew/contests.mjs");
const services = await import("../../../netlify/lib/crm/core/services.mjs");
const { notesHtml } = await import("../../../crm-app/modules/crew/room.js");
const { whenText } = await import("../../../crm-app/modules/crew/contest.js");
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("namedIn (pure): first names and @all, never inside an email address", () => {
  const p = [{ uid: "a", first: "Theo" }, { uid: "b", first: "Tess" }, { uid: "c", first: "Theo" }];
  assert.deepEqual(CH.namedIn("hey @theo, bring the pole", p), ["a", "c"]);
  assert.deepEqual(CH.namedIn("(@Tess)", p), ["b"]);
  assert.deepEqual(CH.namedIn("@all rain day", p), ["a", "b", "c"]);
  assert.deepEqual(CH.namedIn("mail pat@theo.example", p), []);
});

test("Crew Chat: rooms, unread, notices, picked people, removing notes", async () => {
  const { t, owner, admin, tech, tech2 } = await setup();
  try {
    const post = (path, as, body) => t.api(path, { method: "POST", as, body });
    assert.equal((await post("/chat/rooms", tech, { client_id: cid(1), name: "Mine" })).status, 403, "the office makes rooms");
    const made = await post("/chat/rooms", owner, { client_id: cid(1), name: "Everyone" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const room = made.body.data.room.id;
    assert.equal((await post("/chat/rooms", owner, { client_id: cid(1), name: "Everyone" })).body.data.room.id, room, "a double tap is one room");
    const note = await post(`/chat/rooms/${room}/notes`, tech, { client_id: cid(2), body: "Rack is <b>fixed</b> @Olive" });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    await post(`/chat/rooms/${room}/notes`, tech, { client_id: cid(2), body: "Rack is <b>fixed</b> @Olive" });
    const list = async (as) => (await t.api("/chat/rooms", { as })).body.data.rooms;
    assert.equal((await list(owner))[0].unread, true);
    assert.equal((await list(tech))[0].unread, false, "your own note isn't news to you");
    const open = await t.api(`/chat/rooms/${room}`, { as: owner });
    assert.equal(open.body.data.notes.length, 1, "a resend is one note");
    assert.ok(String(notesHtml(open.body.data.notes)).includes("&lt;b&gt;fixed"), "drawn as text");
    assert.equal((await list(owner))[0].unread, false, "opening it reads it");
    assert.equal((await post(`/chat/rooms/${room}/notes`, tech, { client_id: cid(3), body: "  " })).status, 400);
    const key = note.body.data.note.id;
    assert.equal((await t.api(`/chat/rooms/${room}/notes/${key}`, { method: "DELETE", as: tech2 })).status, 403, "not someone else's");
    assert.equal((await t.api(`/chat/rooms/${room}/notes/${key}`, { method: "DELETE", as: tech })).status, 200);
    assert.equal((await t.api(`/chat/rooms/${room}`, { as: owner })).body.data.notes.length, 0);
    assert.ok(!JSON.stringify(await list(owner)).includes("fixed"), "the list drops the words too");
    // only the office writes in a notices room
    const notices = (await post("/chat/rooms", admin, { client_id: cid(4), name: "Notices", office_only: true })).body.data.room.id;
    assert.equal((await post(`/chat/rooms/${notices}/notes`, tech, { client_id: cid(5), body: "hi" })).status, 403);
    assert.equal((await post(`/chat/rooms/${notices}/notes`, admin, { client_id: cid(6), body: "Closed Thursday" })).status, 201);
    // a room for picked people isn't there for anyone else
    const locked = (await post("/chat/rooms", owner, { client_id: cid(7), name: "Leads", locked: true, member_ids: [tech.id] })).body.data.room.id;
    assert.equal((await t.api(`/chat/rooms/${locked}`, { as: tech })).status, 200);
    assert.equal((await t.api(`/chat/rooms/${locked}`, { as: tech2 })).status, 404);
    assert.equal((await post(`/chat/rooms/${locked}/notes`, tech2, { client_id: cid(8), body: "let me in" })).status, 404);
    assert.ok(!(await list(tech2)).some((r) => r.key === locked));
    // last month's notes still show
    pin("2026-12-02T15:00:00Z");
    await post(`/chat/rooms/${notices}/notes`, admin, { client_id: cid(9), body: "December" });
    assert.deepEqual((await t.api(`/chat/rooms/${notices}`, { as: admin })).body.data.notes.map((n) => n.body), ["Closed Thursday", "December"]);
  } finally { t.done(); }
});

test("Truck & Shop: tools come back, supplies run down, nobody takes more than there is", async () => {
  const { t, owner, tech, tech2 } = await setup();
  try {
    const post = (path, as, body = {}) => t.api(path, { method: "POST", as, body });
    assert.equal((await post("/gear", tech, { client_id: cid(1), name: "Pole", kind: "tool", have: 1 })).status, 403);
    const a = await post("/gear", owner, { client_id: cid(1), name: "Ladder", kind: "tool", have: 3, low_at: 1, cost_cents: 32000, service_on: "2026-11-10" });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const id = a.body.data.item.id;
    for (const bad of [{ name: " " }, { have: -1 }, { have: 1.5 }, { kind: "boat" }]) assert.equal((await post("/gear", owner, { client_id: cid(9), name: "X", kind: "tool", have: 1, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await post(`/gear/${id}/take`, tech, { n: 2, note: "Van" })).body.data.item.left, 1);
    assert.equal((await post(`/gear/${id}/take`, tech2, { n: 2 })).status, 409, "only one left");
    assert.equal((await post(`/gear/${id}/take`, tech2, { n: 0 })).status, 400);
    const seen = await t.api(`/gear/${id}`, { as: tech });
    assert.equal(seen.body.data.item.cost_cents, undefined, "a tech doesn't see what it cost");
    assert.equal((await t.api(`/gear/${id}`, { as: owner })).body.data.item.cost_cents, 32000);
    const row = (await t.api("/gear", { as: tech })).body.data[0];
    assert.deepEqual([row.left, row.low, row.due, row.mine], [1, true, true, 2]);
    assert.equal((await post(`/gear/${id}/return`, tech2, { n: 1, uid: tech.id })).status, 403, "a tech returns their own");
    assert.equal((await post(`/gear/${id}/return`, tech, { n: 3 })).status, 409);
    assert.equal((await t.api(`/gear/${id}`, { method: "DELETE", as: owner })).status, 409, "not while some are out");
    const e = await t.api(`/gear/${id}`, { as: owner });
    assert.equal((await t.api(`/gear/${id}`, { method: "PATCH", as: owner, body: { have: 1 }, ifMatch: e.headers.get("etag") })).status, 400, "two are out");
    assert.equal((await post(`/gear/${id}/return`, tech, { n: 1 })).body.data.item.left, 2);
    assert.equal((await post(`/gear/${id}/return`, owner, { n: 1, uid: tech.id })).body.data.item.left, 3);
    assert.equal((await post(`/gear/${id}/serviced`, owner, { next_on: "2026-11-01" })).status, 400);
    const s = (await post(`/gear/${id}/serviced`, owner, {})).body.data.item;
    assert.equal(s.serviced_on, "2026-11-17");
    assert.equal(s.service_on, undefined);
    assert.equal((await t.api(`/gear/${id}`, { method: "DELETE", as: owner })).status, 200);
    const soap = (await post("/gear", owner, { client_id: cid(2), name: "Soap", kind: "supply", have: 5, low_at: 2 })).body.data.item.id;
    const used = (await post(`/gear/${soap}/take`, tech, { n: 4 })).body.data;
    assert.equal(used.item.have, 1);
    assert.deepEqual(used.holders, [], "a supply is used, not borrowed");
  } finally { t.done(); }
});

test("Contests: places share ties; techs get the places without the dollars", async () => {
  const people = [{ id: "a", name: "Ann", value: 500 }, { id: "b", name: "Bo", value: 900 }, { id: "c", name: "Cy", value: 500 }, { id: "d", name: "Di", value: 0 }, { id: null, name: "Unassigned", value: 9999 }, { id: "e", name: "Ed", value: 100 }];
  assert.deepEqual(CT.places(people).map((p) => [p.name, p.place]), [["Bo", 1], ["Ann", 2], ["Cy", 2], ["Ed", 4]]);
  assert.equal(whenText({ end_on: "2026-11-18" }, "on", "2026-11-17"), "1 day left");
  assert.equal(whenText({ end_on: "2026-11-17" }, "on", "2026-11-17"), "Last day");
  const { t, owner, tech } = await setup();
  let asked = null;
  const back = services.__swapServiceForTests("reports.leaderboard", async (q) => { asked = q; return { people: [{ id: owner.id, name: "Olive", value: 123400 }, { id: tech.id, name: "Theo", value: 50000 }] }; });
  try {
    const mk = (as, body) => t.api("/contests", { method: "POST", as, body: { client_id: cid(1), name: "Push", metric: "revenue", start_on: "2026-11-10", end_on: "2026-11-30", prizes: ["$100"], ...body } });
    assert.equal((await mk(tech)).status, 403);
    assert.equal((await mk(owner, { client_id: cid(2), end_on: "2026-11-01" })).status, 400);
    const r = await mk(owner);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.data.contest.id;
    const o = (await t.api(`/contests/${id}`, { as: owner })).body.data;
    assert.deepEqual(o.standings.map((p) => [p.place, p.value]), [[1, 123400], [2, 50000]]);
    assert.deepEqual(asked, { metric: "revenue", from: "2026-11-10", to: "2026-11-17" }, "only the days so far");
    const seen = await t.api(`/contests/${id}`, { as: tech });
    assert.deepEqual(seen.body.data.standings.map((p) => [p.place, p.me]), [[1, false], [2, true]]);
    assert.ok(!JSON.stringify(seen.body).includes("123400"));
    const soon = (await mk(owner, { client_id: cid(3), start_on: "2026-12-01", end_on: "2026-12-31" })).body.data.contest.id;
    assert.deepEqual((await t.api(`/contests/${soon}`, { as: owner })).body.data.standings, []);
    assert.deepEqual((await t.api("/contests", { as: tech })).body.data.map((c) => c.state), ["on", "soon"]);
  } finally { if (typeof back === "function") back(); t.done(); }
  void store; void AS;
});
