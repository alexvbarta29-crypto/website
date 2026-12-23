// Budget samples for the crew routes (read by tests/crm/core/budget.test.mjs). Synthetic data only.
const store = await import("../../../netlify/lib/crm-store.mjs");
const scope = (fn) => store.withStoreScope({ requestId: "budget" }, fn);
let made = null;
const cid = (n) => `00000000-0000-4000-8000-${String(7000 + n).padStart(12, "0")}`;
async function setup(fx) {
  if (made) return made;
  const w = { by: fx.owner.id, origin: "api", actor_kind: "user", requestId: "budget" };
  made = await scope(async () => {
    const mk = async (type, data) => { const r = await store.createRecord(type, data, w); return store.getRecord(type, r.data.id); };
    const room = await mk("chat_room", { name: "Everyone", member_ids: [fx.owner.id] });
    const notes = [];
    for (let i = 0; i < 20; i++) notes.push(await mk("chat_note", { room_id: room.data.id, user_id: fx.owner.id, body: `Note ${i}` }));
    const ladder = { name: "Ladder", kind: "tool", have: 9, out: [{ uid: fx.owner.id, n: 2, at: "2026-11-17T15:00:00.000Z" }] };
    const race = { name: "Race", metric: "revenue", start_on: "2026-01-01", end_on: "2026-12-31", prizes: ["$50"] };
    return { room, note: notes[0], gear: await mk("gear", ladder), gone: await mk("gear", { name: "Old pole", kind: "tool", have: 1 }), race: await mk("contest", race), raceGone: await mk("contest", race) };
  });
  return made;
}
const at = (path, extra = {}) => async (fx) => { const m = await setup(fx); return { as: fx.owner, path: typeof path === "function" ? path(m) : path, ...(typeof extra === "function" ? extra(m) : extra) }; };
export default {
  "GET /chat/rooms": at("/chat/rooms"),
  "POST /chat/rooms": at("/chat/rooms", { body: { client_id: cid(1), name: "Leads" } }),
  "GET /chat/rooms/:id": at((m) => `/chat/rooms/${m.room.data.id}`),
  "PATCH /chat/rooms/:id": at((m) => `/chat/rooms/${m.room.data.id}`, { body: { about: "All of us" } }),
  "POST /chat/rooms/:id/notes": at((m) => `/chat/rooms/${m.room.data.id}/notes`, { body: { client_id: cid(2), body: "Morning @all" } }),
  "POST /chat/direct": async (fx) => ({ as: fx.owner, path: "/chat/direct", body: { uid: fx.tech.id } }),
  "POST /chat/rooms/:id/notes/:note/react": at((m) => `/chat/rooms/${m.room.data.id}/notes/${m.note.data.id}/react`, { body: { with: "yes" } }),
  "DELETE /chat/rooms/:id/notes/:note": at((m) => `/chat/rooms/${m.room.data.id}/notes/${m.note.data.id}`),
  "GET /gear": at("/gear"),
  "POST /gear": at("/gear", { body: { client_id: cid(3), name: "Bucket", kind: "tool", have: 4 } }),
  "GET /gear/:id": at((m) => `/gear/${m.gear.data.id}`),
  "PATCH /gear/:id": at((m) => `/gear/${m.gear.data.id}`, (m) => ({ ifMatch: m.gear.etag, body: { note: "On the van" } })),
  "DELETE /gear/:id": at((m) => `/gear/${m.gone.data.id}`),
  "POST /gear/:id/take": at((m) => `/gear/${m.gear.data.id}/take`, { body: { n: 1 } }),
  "POST /gear/:id/return": at((m) => `/gear/${m.gear.data.id}/return`, { body: { n: 1 } }),
  "POST /gear/:id/serviced": at((m) => `/gear/${m.gear.data.id}/serviced`, { body: { next_on: "2027-05-01" } }),
  "GET /contests": at("/contests"),
  "POST /contests": at("/contests", { body: { client_id: cid(4), name: "November", metric: "sales", start_on: "2026-11-01", end_on: "2026-11-30", prizes: [] } }),
  "GET /contests/:id": at((m) => `/contests/${m.race.data.id}`),
  "PATCH /contests/:id": at((m) => `/contests/${m.race.data.id}`, (m) => ({ ifMatch: m.race.etag, body: { note: "Go" } })),
  "DELETE /contests/:id": at((m) => `/contests/${m.raceGone.data.id}`),
  "GET /job-checks": at("/job-checks"),
  "POST /job-checks/:visit": async (fx) => { const m = await setup(fx); return { as: fx.owner, path: `/job-checks/${(await doneVisit(fx, m)).id}`, body: { verdict: "redo", note: "Streaks" } }; },
  "GET /first-days": at("/first-days"),
  "GET /first-days/team": at("/first-days/team"),
  "PUT /first-days/steps": at("/first-days/steps", { body: { steps: [{ key: "abcde", title: "Read this", kind: "read", for: "all", text: "Hi" }] } }),
  "POST /first-days/:key": async (fx) => { await scope(() => store.putSetting("first_days", { steps: [{ key: "abcde", title: "Read this", kind: "read", for: "all", text: "Hi" }] }, { by: fx.owner.id, origin: "worker" })); return { as: fx.owner, path: "/first-days/abcde", body: { done: true } }; },
  "GET /staff-files": at("/staff-files"),
  "POST /staff-files": at("/staff-files", { body: { client_id: cid(5), title: "License" } }),
  "PATCH /staff-files/:id": async (fx) => ({ as: fx.owner, path: `/staff-files/${(await staff(fx, 1)).id}`, body: { title: "Driver's license" } }),
  "DELETE /staff-files/:id": async (fx) => ({ as: fx.owner, path: `/staff-files/${(await staff(fx, 2)).id}` }),
  "GET /gear-used": at("/gear-used"),
  "GET /teams": at("/teams"),
  "PUT /teams": async (fx) => ({ as: fx.owner, path: "/teams", body: { teams: [{ name: "One", member_ids: [fx.tech.id] }] } }),
  "GET /week": at("/week"),
  "GET /week/team": at("/week/team"),
  "GET /voice-memos/of/:id": async (fx) => ({ as: fx.owner, path: `/voice-memos/of/${(await person(fx)).id}` }),
  "POST /voice-memos/of/:id": async (fx) => ({ as: fx.owner, path: `/voice-memos/of/${(await person(fx)).id}?client_id=${cid(6)}&seconds=3`, raw: SOUND, headers: { "content-type": "audio/webm" } }),
  "PATCH /voice-memos/:id": async (fx) => ({ as: fx.owner, path: `/voice-memos/${(await memo(fx)).id}`, body: { note: "Gate" } }),
  "GET /voice-memos/:id/audio": async (fx) => ({ as: fx.owner, path: `/voice-memos/${(await memo(fx)).id}/audio` }),
  "DELETE /voice-memos/:id": async (fx) => ({ as: fx.owner, path: `/voice-memos/${(await memo(fx)).id}` }),
};
const SOUND = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60)]);
const person = (fx) => scope(async () => (await store.createRecord("contact", { first_name: "Pat", last_name: "Memo", lifecycle: "customer" }, w(fx))).data);
const memo = async (fx) => { const c = await person(fx); return scope(async () => (await store.createRecord("voice_memo", { contact_id: c.id, user_id: fx.owner.id, file_id: "fl_0000000000000000000a", content_type: "audio/webm", bytes: 64, seconds: 3 }, w(fx))).data); };
const w = (fx) => ({ by: fx.owner.id, origin: "api", actor_kind: "user", requestId: "budget" });
const staff = (fx) => scope(async () => (await store.createRecord("staff_file", { user_id: fx.owner.id, title: "Card" }, w(fx))).data);
// a finished visit: from the type's own example, on this customer-less book
const doneVisit = (fx) => scope(async () => {
  const R = await import("../../../netlify/lib/crm/core/registry.mjs");
  const v = (await store.createRecord("visit", { ...R.getType("visit").example(), date: "2026-11-16" }, w(fx))).data;
  return (await store.updateRecord("visit", v.id, (x) => ({ ...x, status: "completed" }), w(fx))).data;
});
