// Crew module: Crew Chat. Rooms for the team, never seen by a customer and
// never sent as a text. A room is open to everyone or to the people picked;
// "office only" rooms are for notices (the office writes, everyone reads).
//
//   GET   /chat/rooms                       crew:use      the rooms you're in, with what's unread
//   POST  /chat/rooms                       crew:manage   { client_id, name, about?, locked?, member_ids?, office_only? }
//   PATCH /chat/rooms/:id                   crew:manage   the same fields
//   GET   /chat/rooms/:id                   crew:use      the room, its latest notes; marks it read
//   POST  /chat/rooms/:id/notes             crew:use      { client_id, body }
//   DELETE /chat/rooms/:id/notes/:note      crew:use      your own, or any for the office
//   POST  /chat/direct                      crew:use      { uid }  the room for you two (made once)
//   POST  /chat/rooms/:id/notes/:note/react crew:use      { with }  on, or off again
//
// A direct room is for its two people only: the office doesn't see it in the
// CRM either (it is in the backups, like everything).
//
// Naming someone with @ (their first name, or @all) puts it in their
// notifications. Notes sit in one index shard per room and month, so a room
// opens with two reads however old it is.

import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, localDate, addLocalDays } from "../../core/clock.mjs";
import { InputError, NotFoundError, ExistsError, ForbiddenError } from "../../core/errors.mjs";
import { shape, str, bool, arr, isoTime, id as idOf } from "../../core/validate.mjs";
import { notify } from "../../core/notify.mjs";
import { W, view, R, clientId, live, team, isManager } from "./common.mjs";

const GONE = "That room isn't there.";
export const REACTIONS = Object.freeze(["yes", "love", "ha", "done", "eyes"]);
const monthOf = (iso) => localDate(new Date(iso)).slice(0, 7);
export const noteShard = (room, month) => `${room}--${month}`;

export const roomType = defineType({
  type: "chat_room", prefix: "ch", v: 1, rotorFields: [], readPerm: "crew:manage",
  techFields: ["id", "name", "about", "locked", "office_only", "member_ids", "direct", "last_at", "last_by", "last_text", "v", "wv", "created_by", "updated_by", "shadow"],
  validate: (d) => shape(d, {
    name: (v, f) => str(v, { field: f, max: 40, required: true }),
    about: (v, f) => str(v, { field: f, max: 160 }) || undefined,
    locked: (v, f) => bool(v, { field: f }) || undefined,
    office_only: (v, f) => bool(v, { field: f }) || undefined,
    direct: (v, f) => bool(v, { field: f }) || undefined,
    member_ids: (v, f) => arr(v, (x, ff) => idOf(x, "user", { field: ff, required: true }), { field: f, max: 50 }),
    last_at: (v, f) => isoTime(v, { field: f }),
    last_by: (v, f) => idOf(v, "user", { field: f }),
    last_text: (v, f) => str(v, { field: f, max: 120 }) || undefined,
  }),
  indexes: [{ name: "chat-rooms", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, ab: r.about || "", lk: r.locked ? 1 : 0, oo: r.office_only ? 1 : 0, ...(r.direct ? { dm: 1 } : {}), m: r.member_ids || [], la: r.last_at || null, lb: r.last_by || null, lt: r.last_text || "" }) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "Everyone", about: "Anything the whole crew should know" }),
});
export const noteType = defineType({
  type: "chat_note", prefix: "cp", v: 1, rotorFields: [], readPerm: "crew:manage", audit: false,
  techFields: ["id", "room_id", "user_id", "body", "said", "v", "wv", "created_by", "updated_by", "shadow"],
  validate: (d) => shape(d, {
    room_id: (v, f) => idOf(v, "chat_room", { field: f, required: true }),
    user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    body: (v, f) => str(v, { field: f, max: 2000, required: true }),
    said: (v, f) => {
      if (v === undefined || v === null) return undefined;
      if (typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the reactions.", f);
      const out = Object.fromEntries(Object.entries(v).filter(([k, list]) => REACTIONS.includes(k) && Array.isArray(list) && list.length).map(([k, list]) => [k, list.slice(0, 50).map((x) => idOf(x, "user", { field: f, required: true }))]));
      return Object.keys(out).length ? out : undefined;
    },
  }),
  indexes: [{ name: "chat-notes", shard: (r) => (r.deleted_at ? null : noteShard(r.room_id, monthOf(r.created_at))), row: (r) => ({ by: r.user_id, b: r.body, at: r.created_at, ...(r.said ? { re: r.said } : {}) }) }],
  summary: (r) => ({ id: r.id, room_id: r.room_id }),
  example: () => ({ room_id: "ch_0000000000000000000a", user_id: "us_0000000000000000000a", body: "Ladder rack is fixed" }),
});
// What one person has read: { room id: when }.
export const seenType = defineType({
  type: "chat_seen", prefix: "cs", v: 1, rotorFields: [], techFields: ["id"], readPerm: "crew:manage", audit: false,
  validate: (d) => shape(d, {
    user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    rooms: (v, f) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the rooms.", f);
      return Object.fromEntries(Object.entries(v).slice(-200).map(([k, at]) => [idOf(k, "chat_room", { field: f, required: true }), isoTime(at, { field: f })]));
    },
  }),
  example: () => ({ user_id: "us_0000000000000000000a", rooms: {} }),
});

// Who may open a room: everyone, or (locked) its people and the office.
export const mayOpen = (room, uid, manager) => (room.direct ? (room.member_ids || []).includes(uid) : !room.locked || manager || (room.member_ids || []).includes(uid));
export const mayWrite = (room, manager) => !room.office_only || manager;

// "@Theo" or "@all" → the people named (pure). A first name two people share names both.
export function namedIn(body, people) {
  const tags = new Set([...String(body).matchAll(/(?:^|[\s(])@([\p{L}][\p{L}'-]*)/gu)].map((m) => m[1].toLowerCase()));
  if (!tags.size) return [];
  return people.filter((p) => tags.has("all") || tags.has(String(p.first || "").toLowerCase())).map((p) => p.uid);
}

const seenId = (uid) => deriveId("chat_seen", `u:${uid}`, "crew.chat", 1);
async function markSeen(ctx, room, at) {
  const id = seenId(ctx.user.id);
  const put = (x) => (x.rooms[room] && x.rooms[room] >= at ? null : { ...x, rooms: { ...x.rooms, [room]: at } });
  const had = await getRecord("chat_seen", id);
  if (had) { if (put(had.data)) await updateRecord("chat_seen", id, put, W(ctx)); return; }
  try { await createRecord("chat_seen", { id, user_id: ctx.user.id, rooms: { [room]: at } }, W(ctx)); }
  catch (e) { if (!(e instanceof ExistsError)) throw e; await updateRecord("chat_seen", id, put, W(ctx)); }
}

const rooms = async (ctx) => {
  const [{ rows }, seen, people] = await Promise.all([readIndex("chat-rooms", ""), getRecord("chat_seen", seenId(ctx.user.id)), team()]);
  const read = seen ? seen.data.rooms : {};
  const name = new Map(people.map((p) => [p.uid, p.first])), full = new Map(people.map((p) => [p.uid, p.name]));
  const list = rows.filter((r) => mayOpen({ locked: r.lk, member_ids: r.m, direct: !!r.dm }, ctx.user.id, isManager(ctx)))
    .map((r) => ({ key: r.id, name: r.dm ? full.get(r.m.find((u) => u !== ctx.user.id)) || "Former teammate" : r.n, about: r.ab, direct: !!r.dm, locked: !!r.lk && !r.dm, office_only: !!r.oo, last_at: r.la, last_text: r.lt, last_name: name.get(r.lb) || "", unread: !!r.la && r.lb !== ctx.user.id && !(read[r.id] && read[r.id] >= r.la) }))
    .sort((a, b) => String(b.last_at || "").localeCompare(String(a.last_at || "")) || a.name.localeCompare(b.name));
  return { data: { rooms: list, team: people.map(({ uid, name: n }) => ({ uid, name: n })) } };
};

const fields = (b, partial) => {
  const out = {};
  for (const k of ["name", "about", "locked", "office_only", "member_ids"]) if (b[k] !== undefined) out[k] = b[k];
  if (!partial || out.name !== undefined) { if (!String(out.name || "").trim()) throw new InputError("Name the room.", "name"); }
  return out;
};
const makeRoom = async (ctx) => {
  const b = ctx.body || {};
  const id = deriveId("chat_room", `c:${clientId(b)}`, "crew.chat", 1);
  const had = await getRecord("chat_room", id);
  if (had) return { data: { room: view(had.data) }, etag: had.etag };
  const f = fields(b);
  const r = await createRecord("chat_room", { id, ...f, member_ids: [...new Set([ctx.user.id, ...(Array.isArray(f.member_ids) ? f.member_ids : [])])] }, W(ctx));
  return { status: 201, data: { room: view(r.data) }, etag: r.etag };
};
const editRoom = async (ctx) => {
  const g = await live("chat_room", ctx.params.id, GONE);
  if (g.data.direct) throw new NotFoundError(GONE);
  const f = fields(ctx.body || {}, true);
  const r = await updateRecord("chat_room", g.data.id, (x) => ({ ...x, ...f }), W(ctx));
  return { data: { room: view(r.data) }, etag: r.etag };
};
async function openRoom(ctx) {
  const g = await live("chat_room", ctx.params.id, GONE);
  if (!mayOpen(g.data, ctx.user.id, isManager(ctx))) throw new NotFoundError(GONE);
  return g;
}
const oneRoom = async (ctx) => {
  const g = await openRoom(ctx);
  const today = localDate(now());
  const month = today.slice(0, 7), before = addLocalDays(`${month}-01`, -1).slice(0, 7);
  const [a, b, people] = await Promise.all([readIndex("chat-notes", noteShard(g.data.id, before)), readIndex("chat-notes", noteShard(g.data.id, month)), team()]);
  const who = new Map(people.map((p) => [p.uid, p]));
  const manager = isManager(ctx);
  const notes = [...a.rows, ...b.rows].sort((x, y) => String(x.at).localeCompare(String(y.at)) || x.id.localeCompare(y.id)).slice(-200)
    .map((n) => ({ key: n.id, body: n.b, at: n.at, mine: n.by === ctx.user.id, said: REACTIONS.filter((k) => (n.re || {})[k]).map((k) => ({ with: k, n: n.re[k].length, mine: n.re[k].includes(ctx.user.id), who: n.re[k].map((u) => (who.get(u) || {}).first).filter(Boolean).join(", ") })), who: (who.get(n.by) || {}).name || "Former teammate", color: (who.get(n.by) || {}).color || null, can_remove: (manager && !g.data.direct) || n.by === ctx.user.id }));
  if (g.data.last_at) await markSeen(ctx, g.data.id, g.data.last_at);
  const other = g.data.direct ? who.get(g.data.member_ids.find((u) => u !== ctx.user.id)) : null;
  return { data: { room: g.data.direct ? { ...view(g.data), name: (other || {}).name || "Former teammate" } : view(g.data), notes, team: people.map(({ uid, name, first }) => ({ uid, name, first })), can_write: mayWrite(g.data, manager), can_manage: manager && !g.data.direct }, etag: g.etag };
};
const addNote = async (ctx) => {
  const b = ctx.body || {};
  const cid = clientId(b);
  const g = await openRoom(ctx);
  const manager = isManager(ctx);
  if (!mayWrite(g.data, manager)) throw new ForbiddenError("Only the office writes in this room.");
  const body = String(b.body || "").trim();
  if (!body) throw new InputError("Write something first.", "body");
  const id = deriveId("chat_note", `${ctx.user.id}:${cid}`, "crew.chat", 1);
  const had = await getRecord("chat_note", id);
  if (had) return { data: { note: view(had.data) } };
  const r = await createRecord("chat_note", { id, room_id: g.data.id, user_id: ctx.user.id, body }, W(ctx));
  const at = r.data.created_at;
  await updateRecord("chat_room", g.data.id, (x) => (x.last_at && x.last_at > at ? null : { ...x, last_at: at, last_by: ctx.user.id, last_text: body.replace(/\s+/g, " ").slice(0, 100) }), W(ctx));
  if (g.data.direct) {
    const to = g.data.member_ids.filter((u) => u !== ctx.user.id);
    await notify(to, { kind: "system", title: `${ctx.user.first_name || ctx.user.name || "Someone"} wrote to you`.slice(0, 80), body: body.slice(0, 200), link: `/chat/${g.data.id}` }, W(ctx));
  } else if (body.includes("@")) {
    const people = (await team()).filter((p) => mayOpen(g.data, p.uid, p.role !== "tech"));
    const to = namedIn(body, people).filter((u) => u !== ctx.user.id);
    if (to.length) await notify(to, { kind: "system", title: `${ctx.user.first_name || ctx.user.name || "Someone"} in ${g.data.name}`.slice(0, 80), body: body.slice(0, 200), link: `/chat/${g.data.id}` }, W(ctx));
  }
  return { status: 201, data: { note: view(r.data) } };
};
const dropNote = async (ctx) => {
  const g = await openRoom(ctx);
  const n = await live("chat_note", ctx.params.note, "That note isn't there.");
  if (n.data.room_id !== g.data.id) throw new NotFoundError("That note isn't there.");
  if (n.data.user_id !== ctx.user.id && (g.data.direct || !isManager(ctx))) throw new ForbiddenError("You can remove your own notes.");
  await softDelete("chat_note", n.data.id, W(ctx));
  // the room's list line never keeps words someone took back
  await updateRecord("chat_room", g.data.id, (x) => (x.last_at === n.data.created_at ? { ...x, last_text: "A note was removed" } : null), W(ctx));
  return { data: { removed: true } };
};

// The room for two people: its id comes from the pair, so both open the same one.
const direct = async (ctx) => {
  const uid = (ctx.body || {}).uid;
  const other = (await team()).find((p) => p.uid === uid);
  if (!other || uid === ctx.user.id) throw new InputError("Pick someone on the team.", "uid");
  const pair = [ctx.user.id, uid].sort(), id = deriveId("chat_room", `direct:${pair.join(":")}`, "crew.chat", 1);
  if (!(await getRecord("chat_room", id))) { try { await createRecord("chat_room", { id, name: "Direct", direct: true, locked: true, member_ids: pair }, W(ctx)); } catch (e) { if (!(e instanceof ExistsError)) throw e; } }
  return { data: { key: id } };
};
const react = async (ctx) => {
  const g = await openRoom(ctx), w = (ctx.body || {}).with;
  if (!REACTIONS.includes(w)) throw new InputError("Pick one of the reactions.", "with");
  const n = await live("chat_note", ctx.params.note, "That note isn't there.");
  if (n.data.room_id !== g.data.id) throw new NotFoundError("That note isn't there.");
  const me = ctx.user.id;
  await updateRecord("chat_note", n.data.id, (x) => { const had = (x.said || {})[w] || []; return { ...x, said: { ...(x.said || {}), [w]: had.includes(me) ? had.filter((u) => u !== me) : [...had, me] } }; }, W(ctx));
  return { data: { ok: true } };
};

export const chat = {
  types: [roomType, noteType, seenType],
  routes: [
    R("GET", "/chat/rooms", "crew:use", "none", rooms),
    R("POST", "/chat/rooms", "crew:manage", "none", makeRoom),
    R("GET", "/chat/rooms/:id", "crew:use", "required", oneRoom),
    R("PATCH", "/chat/rooms/:id", "crew:manage", "required", editRoom),
    R("POST", "/chat/rooms/:id/notes", "crew:use", "required", addNote, { maxCalls: 45 }),
    R("POST", "/chat/direct", "crew:use", "none", direct),
    R("POST", "/chat/rooms/:id/notes/:note/react", "crew:use", "required", react),
    R("DELETE", "/chat/rooms/:id/notes/:note", "crew:use", "required", dropNote, { maxCalls: 40 }),
  ],
  exportTypes: ["chat_room", "chat_note"],
};
