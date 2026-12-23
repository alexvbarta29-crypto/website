// Crew module: First days (what a new teammate goes through) and Staff
// files (a license, a W-9, an insurance card, each with an end date).
//
//   GET   /first-days              crew:use      your steps and which are done
//   POST  /first-days/:key         crew:use      { done, name? }  tick or untick one of yours; a "sign" step takes your full name
//   GET   /first-days/team         crew:manage   everyone's progress, and the steps
//   PUT   /first-days/steps        crew:manage   { steps: [{ key?, title, kind, text?, url?, for }] }
//   GET   /staff-files             crew:use      yours; the office: everyone's
//   POST  /staff-files             crew:use      { client_id, title, user_id?, ends_on?, step? }  (others': the office)
//   PATCH /staff-files/:id         crew:use      { file_id?, title?, ends_on? }
//   DELETE /staff-files/:id        crew:manage
//
//   kind   read (text to read), link (a page to open), file (they add a file), do (something to get done),
//          sign (an agreement: they type their full name under its text. What is kept is the name, the time and a
//          fingerprint of the exact text, so a later edit shows as a new one to sign. It can't be unsigned)
//   for    all | tech | office
//
// The file itself belongs to its staff_file record (POST /files?owner_type=staff_file):
// its person and the office can open it, nobody else.

import { randomBytes, createHash } from "node:crypto";
import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete, getSetting, putSetting } from "../../../crm-store.mjs";
import { deriveId, isId } from "../../core/ids.mjs";
import { now, nowIso, localDate, addLocalDays } from "../../core/clock.mjs";
import { InputError, NotFoundError, ExistsError, ForbiddenError } from "../../core/errors.mjs";
import { shape, str, enumValue, arr, isoTime, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { defineFileOwner } from "../../core/files.mjs";
import { W, view, R, clientId, live, team, isManager } from "./common.mjs";

export const KINDS = Object.freeze(["read", "link", "file", "do", "sign"]);
export const FOR = Object.freeze(["all", "tech", "office"]);
const KEY = /^[a-z0-9]{4,20}$/;
const GONE = "That file isn't there.";
export const SOON_DAYS = 30;

const step = (x, f) => {
  const s = shape(x, {
    key: (v, ff) => { const k = str(v, { field: ff, max: 20 }); return k && KEY.test(k) ? k : randomBytes(5).toString("hex"); },
    title: (v, ff) => str(v, { field: ff, max: 120, required: true }),
    kind: (v, ff) => enumValue(v, KINDS, { field: ff, required: true }),
    for: (v, ff) => enumValue(v, FOR, { field: ff }) || "all",
    text: (v, ff) => str(v, { field: ff, max: 5000 }) || undefined,
    url: (v, ff) => { const u = str(v, { field: ff, max: 500 }); if (!u) return undefined; if (!/^https:\/\/[^\s]+$/i.test(u)) throw new InputError("A link starts with https://", ff); return u; },
  }, { field: f });
  if (s.kind === "link" && !s.url) throw new InputError(`Add the link for "${s.title}".`, `${f}.url`);
  if (["read", "sign"].includes(s.kind) && !s.text) throw new InputError(`Add the text for "${s.title}".`, `${f}.text`);
  return s;
};
export function validateSteps(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the steps.");
  const steps = arr(v.steps, step, { field: "steps", max: 30 });
  if (new Set(steps.map((s) => s.key)).size !== steps.length) throw new InputError("Two steps share a key. Refresh and try again.", "steps");
  return { steps };
}
export const printOf = (text) => createHash("sha256").update(String(text || "")).digest("hex");
// Signed: this exact text, by them.
export const signedOk = (s, signed) => !!(signed && signed[s.key] && signed[s.key].print === printOf(s.text));
export const stepsFor = (steps, role) => (steps || []).filter((s) => s.for === "all" || (s.for === "tech") === (role === "tech"));

export const progressType = defineType({
  type: "first_days", prefix: "fd", v: 1, rotorFields: [], techFields: ["id"], readPerm: "crew:manage", audit: false,
  validate: (d) => shape(d, {
    user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    done: (v, f) => Object.fromEntries(Object.entries(v && typeof v === "object" && !Array.isArray(v) ? v : {}).filter(([k]) => KEY.test(k)).slice(0, 100).map(([k, at]) => [k, isoTime(at, { field: f })])),
    signed: (v, f) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => KEY.test(k) && x && typeof x === "object").slice(0, 100)
      .map(([k, x]) => [k, { name: str(x.name, { field: f, max: 120, required: true }), at: isoTime(x.at, { field: f }), print: str(x.print, { field: f, max: 64, required: true }) }])) : undefined),
  }),
  indexes: [{ name: "first-days", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ u: r.user_id, d: Object.keys(r.done || {}), s: Object.fromEntries(Object.entries(r.signed || {}).map(([k, x]) => [k, { print: x.print }])) }) }],
  example: () => ({ user_id: "us_0000000000000000000a", done: {} }),
});
export const staffFileType = defineType({
  type: "staff_file", prefix: "sf", v: 1, rotorFields: [], readPerm: "crew:manage",
  techFields: ["id", "user_id", "title", "ends_on", "file_id", "step", "v", "wv", "created_by", "updated_by", "shadow"],
  validate: (d) => shape(d, {
    user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    title: (v, f) => str(v, { field: f, max: 120, required: true }),
    ends_on: (v, f) => dateOf(v, { field: f }),
    file_id: (v, f) => idOf(v, "file", { field: f }),
    step: (v, f) => str(v, { field: f, max: 20 }) || undefined,
  }),
  indexes: [{ name: "staff-files", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ u: r.user_id, t: r.title, e: r.ends_on || null, f: r.file_id || null, s: r.step || null, at: r.created_at }) }],
  summary: (r) => ({ id: r.id, title: r.title }),
  example: () => ({ user_id: "us_0000000000000000000a", title: "Driver's license", ends_on: "2028-04-01" }),
});
const theirs = (ctx, r) => isManager(ctx) || !!(ctx.user && r && r.user_id === ctx.user.id);
defineFileOwner("staff_file", { canRead: theirs, canEdit: theirs });

const pid = (uid) => deriveId("first_days", `u:${uid}`, "crew.first_days", 1);
const loadSteps = async () => (await getSetting("first_days")).steps || [];
const mine = async (ctx) => {
  const [steps, p, files] = await Promise.all([loadSteps(), getRecord("first_days", pid(ctx.user.id)), readIndex("staff-files", "")]);
  const done = p ? p.data.done : {}, signed = p ? p.data.signed || {} : {};
  const added = new Set(files.rows.filter((f) => f.u === ctx.user.id && f.f && f.s).map((f) => f.s));
  return { data: { steps: stepsFor(steps, ctx.user.role).map((s) => ({ ...s, done: s.kind === "sign" ? signedOk(s, signed) : !!done[s.key] || (s.kind === "file" && added.has(s.key)), ...(s.kind === "sign" && signedOk(s, signed) ? { signed_name: signed[s.key].name, signed_at: signed[s.key].at } : {}) })) } };
};
const tick = async (ctx) => {
  const key = String(ctx.params.key || "");
  const s = stepsFor(await loadSteps(), ctx.user.role).find((x) => x.key === key);
  if (!s) throw new NotFoundError("That step isn't on your list.");
  const on = (ctx.body || {}).done !== false;
  const name = String((ctx.body || {}).name || "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (s.kind === "sign") {
    if (!on) throw new InputError("A signed agreement stays signed. Ask the office.", "done");
    if (name.split(" ").length < 2) throw new InputError("Type your first and last name to sign.", "name");
  }
  const id = pid(ctx.user.id);
  const put = (x) => { if (s.kind === "sign") return signedOk(s, x.signed) ? null : { ...x, signed: { ...(x.signed || {}), [key]: { name, at: nowIso(), print: printOf(s.text) } } }; const d = { ...x.done }; if (on) d[key] = d[key] || nowIso(); else delete d[key]; return { ...x, done: d }; };
  if (await getRecord("first_days", id)) await updateRecord("first_days", id, put, W(ctx));
  else { try { await createRecord("first_days", put({ id, user_id: ctx.user.id, done: {} }), W(ctx)); } catch (e) { if (!(e instanceof ExistsError)) throw e; await updateRecord("first_days", id, put, W(ctx)); } }
  return { data: { key, done: on } };
};
const progress = async () => {
  const [steps, prog, files, people] = await Promise.all([loadSteps(), readIndex("first-days", ""), readIndex("staff-files", ""), team()]);
  const by = new Map(prog.rows.map((r) => [r.u, new Set(r.d)])), sig = new Map(prog.rows.map((r) => [r.u, r.s || {}]));
  return { data: { steps, people: people.map((p) => {
    const own = stepsFor(steps, p.role), got = by.get(p.uid) || new Set();
    const left = own.filter((s) => (s.kind === "sign" ? !signedOk(s, sig.get(p.uid)) : !got.has(s.key)) && !(s.kind === "file" && files.rows.some((f) => f.u === p.uid && f.s === s.key && f.f)));
    return { uid: p.uid, name: p.name, total: own.length, done: own.length - left.length, next: left.length ? left[0].title : null };
  }) } };
};
const saveSteps = async (ctx) => {
  const v = validateSteps(ctx.body || {});
  // the office's own screen: the last save wins (the list is short and one person edits it)
  const r = await putSetting("first_days", v, { ...W(ctx), origin: "worker" });
  return { data: { steps: r.data.steps } };
};
const files = async (ctx) => {
  const [{ rows }, people] = await Promise.all([readIndex("staff-files", ""), team()]);
  const today = localDate(now()), soon = addLocalDays(today, SOON_DAYS), office = isManager(ctx);
  const who = new Map(people.map((p) => [p.uid, p.name]));
  const data = rows.filter((r) => office || r.u === ctx.user.id).map((r) => ({ key: r.id, title: r.t, uid: r.u, who: who.get(r.u) || "Former teammate", ends_on: r.e, file_id: r.f, state: !r.e ? "ok" : r.e < today ? "ended" : r.e <= soon ? "soon" : "ok" }))
    .sort((a, b) => String(a.ends_on || "9999").localeCompare(String(b.ends_on || "9999")) || a.who.localeCompare(b.who));
  return { data, meta: { team: office ? people.map(({ uid, name }) => ({ uid, name })) : [], today } };
};
const addFile = async (ctx) => {
  const b = ctx.body || {};
  const uid = b.user_id || ctx.user.id;
  if (!isId(uid, "user") || !(await getRecord("user", uid))) throw new InputError("Pick whose it is.", "user_id");
  if (uid !== ctx.user.id && !isManager(ctx)) throw new ForbiddenError("You can add your own files.");
  const id = deriveId("staff_file", `${ctx.user.id}:${clientId(b)}`, "crew.staff_files", 1);
  const had = await getRecord("staff_file", id);
  if (had) return { data: { file: view(had.data) }, etag: had.etag };
  const r = await createRecord("staff_file", { id, user_id: uid, title: b.title, ...(b.ends_on ? { ends_on: b.ends_on } : {}), ...(KEY.test(b.step || "") ? { step: b.step } : {}) }, W(ctx));
  return { status: 201, data: { file: view(r.data) }, etag: r.etag };
};
const oneOfTheirs = async (ctx) => { const g = await live("staff_file", ctx.params.id, GONE); if (!theirs(ctx, g.data)) throw new NotFoundError(GONE); return g; };
const editFile = async (ctx) => {
  const g = await oneOfTheirs(ctx), b = ctx.body || {};
  if (b.file_id !== undefined) {
    const f = isId(b.file_id, "file") ? await getRecord("file", b.file_id) : null;
    if (!f || !f.data.owner || f.data.owner.id !== g.data.id) throw new InputError("Add the file again.", "file_id");
  }
  const r = await updateRecord("staff_file", g.data.id, (x) => { const n = { ...x }; for (const k of ["file_id", "title", "ends_on"]) if (b[k] !== undefined) { if (b[k] === null || b[k] === "") { if (k !== "title") delete n[k]; } else n[k] = b[k]; } return n; }, W(ctx));
  return { data: { file: view(r.data) }, etag: r.etag };
};
const dropFile = async (ctx) => { const g = await live("staff_file", ctx.params.id, GONE); await softDelete("staff_file", g.data.id, W(ctx)); return { data: { deleted: true } }; };

export const onboard = {
  types: [progressType, staffFileType],
  settings: { first_days: { defaults: { steps: [] }, validate: validateSteps, perm: "crew:manage" } },
  routes: [
    R("GET", "/first-days", "crew:use", "none", mine),
    R("GET", "/first-days/team", "crew:manage", "none", progress),
    R("PUT", "/first-days/steps", "crew:manage", "none", saveSteps),
    R("POST", "/first-days/:key", "crew:use", "none", tick),
    R("GET", "/staff-files", "crew:use", "none", files),
    R("POST", "/staff-files", "crew:use", "none", addFile),
    R("PATCH", "/staff-files/:id", "crew:use", "required", editFile),
    R("DELETE", "/staff-files/:id", "crew:manage", "required", dropFile),
  ],
  exportTypes: ["first_days", "staff_file"],
};
