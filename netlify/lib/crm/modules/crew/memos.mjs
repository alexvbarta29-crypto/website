// Crew module: voice memos on a customer. Say it instead of typing it: up
// to five minutes, played back from the customer's page. The recording
// stays in the CRM's own file store and is never sent to anyone.
//
//   GET    /voice-memos/of/:id          contacts:read_all   a customer's memos, newest first
//   POST   /voice-memos/of/:id?client_id=&seconds=&note=    raw audio (webm or m4a), 4 MB at most
//   GET    /voice-memos/:id/audio       contacts:read_all   the sound (whole or a range: iPhones ask in pieces)
//   PATCH  /voice-memos/:id { note }    · DELETE /voice-memos/:id

import { createHash } from "node:crypto";
import { defineType } from "../../core/registry.mjs";
import { getRecord, getRecords, createRecord, updateRecord, softDelete, listRel, putFileBytes, getFileStream } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { InputError, NotFoundError } from "../../core/errors.mjs";
import { shape, str, int, enumValue, id as idOf } from "../../core/validate.mjs";
import { W, view, R, live, team } from "./common.mjs";

export const MAX_AUDIO = 4000000;
export const AUDIO = Object.freeze(["audio/webm", "audio/mp4", "audio/ogg"]);
const GONE = "That memo isn't there.", NO_CONTACT = "That customer isn't there.";
// What a recording really is, from its first bytes; null when it isn't sound we keep.
export function sniffAudio(b) {
  const at = (sig, i = 0) => sig.every((x, k) => b[i + k] === x);
  if (b.length > 4 && at([0x1a, 0x45, 0xdf, 0xa3])) return "audio/webm";
  if (b.length > 12 && at([0x66, 0x74, 0x79, 0x70], 4)) return "audio/mp4";
  if (b.length > 4 && at([0x4f, 0x67, 0x67, 0x53])) return "audio/ogg";
  return null;
}
export const memoType = defineType({
  type: "voice_memo", prefix: "vm", v: 1, rotorFields: [], techFields: ["id"], readPerm: "contacts:read_all",
  validate: (d) => shape(d, {
    contact_id: (v, f) => idOf(v, "contact", { field: f, required: true }), user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    file_id: (v, f) => idOf(v, "file", { field: f, required: true }), content_type: (v, f) => enumValue(v, AUDIO, { field: f, required: true }),
    bytes: (v, f) => int(v, { field: f, min: 1, max: MAX_AUDIO, required: true }), seconds: (v, f) => int(v, { field: f, min: 0, max: 600 }) || 0, note: (v, f) => str(v, { field: f, max: 300 }) || undefined,
  }),
  rels: [{ rel: "contact-memos", parent: (r) => (r.deleted_at ? null : r.contact_id), sort: (r) => String(r.created_at || "").replace(/\D/g, "").slice(0, 17).padEnd(17, "0") }],
  summary: (r) => ({ id: r.id, seconds: r.seconds }),
  example: () => ({ contact_id: "ct_0000000000000000000a", user_id: "us_0000000000000000000a", file_id: "fl_0000000000000000000a", content_type: "audio/webm", bytes: 1000, seconds: 12 }),
});
const list = async (ctx) => {
  await live("contact", ctx.params.id, NO_CONTACT);
  const [ids, people] = await Promise.all([listRel("contact-memos", ctx.params.id, { limit: 20 }), team()]);
  const who = new Map(people.map((p) => [p.uid, p.first]));
  const got = await getRecords("voice_memo", (ids.rows || ids.items || ids).map((x) => x.id || x).slice(0, 20));
  return { data: got.filter((g) => g && !g.data.deleted_at).map((g) => ({ key: g.data.id, who: who.get(g.data.user_id) || "", at: g.data.created_at, seconds: g.data.seconds, note: g.data.note || "", mine: g.data.user_id === ctx.user.id })) };
};
const add = async (ctx) => {
  const { data: c } = await live("contact", ctx.params.id, NO_CONTACT);
  const cid = String(ctx.query.get("client_id") || "");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(cid)) throw new InputError("The request needs its id.", "client_id");
  const id = deriveId("voice_memo", `c:${cid}`, "crew.memos", 1), had = await getRecord("voice_memo", id);
  if (had) return { data: { memo: view(had.data) } };
  const raw = ctx.raw instanceof Uint8Array ? ctx.raw : new Uint8Array(ctx.raw || []);
  if (!raw.length) throw new InputError("Nothing was recorded.", "file");
  if (raw.length > MAX_AUDIO) throw new InputError("That's too long. Keep it under five minutes.", "file");
  const type = sniffAudio(raw);
  if (!type) throw new InputError("That isn't a recording this can play.", "file");
  const file_id = deriveId("file", `memo:${cid}`, "crew.memos", 1);
  await putFileBytes(file_id, raw, { ct: type, bytes: raw.length, sha256: createHash("sha256").update(raw).digest("hex") });
  const seconds = Math.max(0, Math.min(600, Math.round(Number(ctx.query.get("seconds")) || 0)));
  const r = await createRecord("voice_memo", { id, contact_id: c.id, user_id: ctx.user.id, file_id, content_type: type, bytes: raw.length, seconds, ...(ctx.query.get("note") ? { note: ctx.query.get("note") } : {}) }, W(ctx));
  return { status: 201, data: { memo: view(r.data) } };
};
// "bytes=0-1" → [0, 1]; null when it isn't one plain range inside the file (pure).
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || ""));
  if (!m || (!m[1] && !m[2])) return null;
  const a = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), b = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return a <= b && a < size ? [a, b] : null;
}
const audio = async (ctx) => {
  const { data: m } = await live("voice_memo", ctx.params.id, GONE);
  const got = await getFileStream(m.file_id);
  if (!got || !got.stream) throw new NotFoundError(GONE);
  const buf = new Uint8Array(await new Response(got.stream).arrayBuffer());
  const range = rangeOf(ctx.req.headers.get("range"), buf.length);
  const headers = { "Content-Type": m.content_type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Content-Disposition": "inline", "Cache-Control": "private, max-age=86400", "Accept-Ranges": "bytes", "X-Robots-Tag": "noindex, nofollow" };
  if (!range) return new Response(buf, { status: 200, headers: { ...headers, "Content-Length": String(buf.length) } });
  const part = buf.subarray(range[0], range[1] + 1);
  return new Response(part, { status: 206, headers: { ...headers, "Content-Length": String(part.length), "Content-Range": `bytes ${range[0]}-${range[1]}/${buf.length}` } });
};
const edit = async (ctx) => { const g = await live("voice_memo", ctx.params.id, GONE); const note = String((ctx.body || {}).note || ""); return { data: { memo: view((await updateRecord("voice_memo", g.data.id, (x) => { const n = { ...x }; if (note) n.note = note; else delete n.note; return n; }, W(ctx))).data) } }; };
const drop = async (ctx) => { const g = await live("voice_memo", ctx.params.id, GONE); await softDelete("voice_memo", g.data.id, W(ctx)); return { data: { deleted: true } }; };
export const memos = {
  types: [memoType],
  routes: [
    R("GET", "/voice-memos/of/:id", "contacts:read_all", "required", list, { maxCalls: 30 }),
    R("POST", "/voice-memos/of/:id", "contacts:read_all", "required", add, { body: "raw", maxBody: MAX_AUDIO }),
    R("GET", "/voice-memos/:id/audio", "contacts:read_all", "required", audio),
    R("PATCH", "/voice-memos/:id", "contacts:read_all", "required", edit), R("DELETE", "/voice-memos/:id", "contacts:read_all", "required", drop),
  ],
  exportTypes: ["voice_memo"],
};
