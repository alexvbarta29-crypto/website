// Crew module: Truck & Shop. What the business owns and who has it.
//
//   tool     comes back (a ladder, a pole): people take some and return them
//   supply   gets used up (soap, rubber): taking some lowers the count
//
//   GET   /gear                crew:use      everything, with what's out, running low or due for service
//   POST  /gear                crew:manage   { client_id, name, kind, have, low_at?, cost_cents?, service_on?, note? }
//   GET   /gear/:id            crew:use
//   PATCH /gear/:id            crew:manage   (If-Match)
//   DELETE /gear/:id           crew:manage
//   POST  /gear/:id/take       crew:use      { n, note? }   for yourself
//                                            a supply may name the visit it was used on ({ visit_id })
//   GET   /gear-used           crew:manage   ?month= or ?visit=   what jobs used, and what it cost
//   POST  /gear/:id/return     crew:use      { n, uid? }    yours; the office can return anyone's
//   POST  /gear/:id/serviced   crew:manage   { next_on? }
//
// What it cost is for the office: a tech's answer leaves it out.

import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete } from "../../../crm-store.mjs";
import { deriveId, isId } from "../../core/ids.mjs";
import { now, nowIso, localDate } from "../../core/clock.mjs";
import { InputError, ConflictError, ForbiddenError } from "../../core/errors.mjs";
import { shape, str, int, enumValue, arr, isoTime, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { W, view, R, clientId, live, team, isManager } from "./common.mjs";

const GONE = "That item isn't there.";
const MAX = 100000;
export const KINDS = Object.freeze(["tool", "supply"]);
export const outOf = (g) => (g.out || []).reduce((s, x) => s + x.n, 0);
export const leftOf = (g) => (g.kind === "supply" ? g.have : Math.max(0, g.have - outOf(g)));

export const gearType = defineType({
  type: "gear", prefix: "ge", v: 1, rotorFields: [], readPerm: "crew:manage",
  techFields: ["id", "name", "kind", "have", "low_at", "service_on", "serviced_on", "note", "out", "left", "v", "wv", "created_by", "updated_by", "shadow"],
  validate: (d, { op } = {}) => shape(d, {
    name: (v, f) => str(v, { field: f, max: 80, required: true }),
    kind: (v, f) => enumValue(v, KINDS, { field: f, stored: op === "update" }) || "tool",
    have: (v, f) => int(v, { field: f, min: 0, max: MAX, required: true }),
    low_at: (v, f) => int(v, { field: f, min: 0, max: MAX }),
    cost_cents: (v, f) => int(v, { field: f, min: 0, max: 100000000 }),
    service_on: (v, f) => dateOf(v, { field: f }),
    serviced_on: (v, f) => dateOf(v, { field: f }),
    note: (v, f) => str(v, { field: f, max: 1000 }) || undefined,
    out: (v, f) => arr(v, (x, ff) => shape(x, {
      uid: (y, g) => idOf(y, "user", { field: g, required: true }),
      n: (y, g) => int(y, { field: g, min: 1, max: MAX, required: true }),
      at: (y, g) => isoTime(y, { field: g }),
      note: (y, g) => str(y, { field: g, max: 200 }) || undefined,
    }, { field: ff }), { field: f, max: 50 }),
  }),
  indexes: [{ name: "gear", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, k: r.kind, h: r.have, l: leftOf(r), lo: r.low_at ?? null, so: r.service_on || null, o: (r.out || []).map((x) => [x.uid, x.n]) }) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "24 ft extension ladder", kind: "tool", have: 2 }),
});

// A supply used on a visit: what, how many, and what one cost that day.
export const usedType = defineType({
  type: "gear_used", prefix: "gu", v: 1, rotorFields: [], techFields: ["id"], readPerm: "crew:manage", audit: false,
  validate: (d) => shape(d, {
    gear_id: (v, f) => idOf(v, "gear", { field: f, required: true }), visit_id: (v, f) => idOf(v, "visit", { field: f, required: true }), user_id: (v, f) => idOf(v, "user", { field: f, required: true }),
    name: (v, f) => str(v, { field: f, max: 80, required: true }), n: (v, f) => int(v, { field: f, min: 1, max: MAX, required: true }), cost_cents: (v, f) => int(v, { field: f, min: 0, max: 100000000 }), date: (v, f) => dateOf(v, { field: f, required: true }),
  }),
  indexes: [{ name: "gear-used", shard: (r) => (r.deleted_at ? null : r.date.slice(0, 7)), row: (r) => ({ g: r.name, n: r.n, c: r.cost_cents || 0, vs: r.visit_id, u: r.user_id, d: r.date }) }],
  example: () => ({ gear_id: "ge_0000000000000000000a", visit_id: "vs_0000000000000000000a", user_id: "us_0000000000000000000a", name: "Glass soap", n: 1, date: "2026-11-17" }),
});
const used = async (ctx) => {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(ctx.query.get("month") || "") ? ctx.query.get("month") : localDate(now()).slice(0, 7);
  const visit = ctx.query.get("visit");
  const rows = (await readIndex("gear-used", month)).rows.filter((r) => !visit || r.vs === visit);
  const by = new Map();
  for (const r of rows) { const x = by.get(r.g) || { name: r.g, n: 0, cost_cents: 0, jobs: new Set() }; x.n += r.n; x.cost_cents += r.n * r.c; x.jobs.add(r.vs); by.set(r.g, x); }
  return { data: [...by.values()].map((x) => ({ ...x, jobs: x.jobs.size })).sort((a, b) => b.cost_cents - a.cost_cents || a.name.localeCompare(b.name)), meta: { month, total_cents: rows.reduce((s, r) => s + r.n * r.c, 0) } };
};

export const isLow = (r) => r.lo !== null && r.lo !== undefined && r.l <= r.lo;
export const isDue = (r, today) => !!r.so && r.so <= today;

const shown = (rec, ctx) => { const r = { ...view(rec), left: leftOf(rec) }; if (!isManager(ctx)) delete r.cost_cents; return r; };
const list = async (ctx) => {
  const [{ rows }, people] = await Promise.all([readIndex("gear", ""), team()]);
  const who = new Map(people.map((p) => [p.uid, p.first]));
  const today = localDate(now());
  const data = rows.map((r) => ({ key: r.id, name: r.n, kind: r.k, have: r.h, left: r.l, low: isLow(r), due: isDue(r, today), service_on: r.so, mine: r.o.filter(([u]) => u === ctx.user.id).reduce((s, [, n]) => s + n, 0), out: r.o.map(([u, n]) => ({ who: who.get(u) || "Former teammate", n })) }))
    .sort((a, b) => Number(b.low || b.due) - Number(a.low || a.due) || a.name.localeCompare(b.name));
  return { data, meta: { today } };
};
const answer = async (ctx, g, extra = {}) => {
  const people = await team();
  const who = new Map(people.map((p) => [p.uid, p.name]));
  return { data: { item: shown(g.data, ctx), holders: (g.data.out || []).map((x) => ({ uid: x.uid, who: who.get(x.uid) || "Former teammate", n: x.n, at: x.at, note: x.note || "", mine: x.uid === ctx.user.id })), today: localDate(now()) }, etag: g.etag, ...extra };
};
const FIELDS = ["name", "kind", "have", "low_at", "cost_cents", "service_on", "note"];
function input(b, partial) {
  const out = {};
  for (const k of FIELDS) if (b[k] !== undefined) out[k] = b[k] === "" ? null : b[k];
  if (!partial || out.name !== undefined) if (!String(out.name || "").trim()) throw new InputError("Name the item.", "name");
  if (!partial || out.have !== undefined) if (!(Number.isSafeInteger(out.have) && out.have >= 0 && out.have <= MAX)) throw new InputError("How many do you have? Use a whole number.", "have");
  return out;
}
const merge = (x, p) => { const n = { ...x }; for (const [k, v] of Object.entries(p)) { if (v === null) delete n[k]; else n[k] = v; } return n; };
const add = async (ctx) => {
  const id = deriveId("gear", `c:${clientId(ctx.body)}`, "crew.gear", 1);
  const had = await getRecord("gear", id);
  if (had) return answer(ctx, had);
  return answer(ctx, await createRecord("gear", merge({ id }, input(ctx.body)), W(ctx)), { status: 201 });
};
const one = async (ctx) => answer(ctx, await live("gear", ctx.params.id, GONE));
const edit = async (ctx) => {
  if (!ctx.ifMatch) throw new InputError("This change needs the version you edited (If-Match).", "if-match");
  const g = await live("gear", ctx.params.id, GONE);
  const p = input(ctx.body || {}, true);
  return answer(ctx, await updateRecord("gear", g.data.id, (x) => {
    const n = merge(x, p);
    if (outOf(n) && n.kind === "supply") throw new ConflictError("Some are still out. Return them before making it a supply.");
    if (n.kind === "tool" && n.have < outOf(n)) throw new InputError(`${outOf(n)} are out right now, so you have at least that many.`, "have");
    return n;
  }, { ...W(ctx), ifMatch: ctx.ifMatch }));
};
const remove = async (ctx) => {
  const g = await live("gear", ctx.params.id, GONE);
  if (outOf(g.data)) throw new ConflictError("Some are still out. Return them first.");
  await softDelete("gear", g.data.id, W(ctx));
  return { data: { deleted: true } };
};
const count = (v) => { if (!(Number.isSafeInteger(v) && v > 0 && v <= MAX)) throw new InputError("Enter how many.", "n"); return v; };
const take = async (ctx) => {
  const b = ctx.body || {};
  const n = count(b.n);
  const g = await live("gear", ctx.params.id, GONE);
  // used on a job: once per press (the client's id), and only on a visit this person may work
  let on = null;
  if (b.visit_id) {
    const v = await live("visit", b.visit_id, "That visit isn't there.");
    if (g.data.kind !== "supply") throw new InputError("Only supplies are used up on a job.", "visit_id");
    if (!isManager(ctx) && !(v.data.assignee_ids || []).includes(ctx.user.id)) throw new ForbiddenError("That visit isn't yours.");
    on = deriveId("gear_used", `${g.data.id}:${clientId(b)}`, "crew.gear", 1);
    if (await getRecord("gear_used", on)) return answer(ctx, g);
    if (n > leftOf(g.data)) throw new ConflictError(leftOf(g.data) ? `Only ${leftOf(g.data)} left.` : "None left.");
    await createRecord("gear_used", { id: on, gear_id: g.data.id, visit_id: v.data.id, user_id: ctx.user.id, name: g.data.name, n, cost_cents: g.data.cost_cents || 0, date: localDate(now()) }, W(ctx));
  }
  return answer(ctx, await updateRecord("gear", g.data.id, (x) => {
    if (n > leftOf(x)) throw new ConflictError(leftOf(x) ? `Only ${leftOf(x)} left.` : "None left.");
    if (x.kind === "supply") return { ...x, have: x.have - n };
    const mine = (x.out || []).find((o) => o.uid === ctx.user.id);
    const rest = (x.out || []).filter((o) => o.uid !== ctx.user.id);
    return { ...x, out: [...rest, { uid: ctx.user.id, n: n + (mine ? mine.n : 0), at: nowIso(), ...(b.note || (mine && mine.note) ? { note: b.note || mine.note } : {}) }] };
  }, W(ctx)));
};
const giveBack = async (ctx) => {
  const b = ctx.body || {};
  const n = count(b.n);
  const uid = b.uid === undefined || b.uid === null ? ctx.user.id : b.uid;
  if (!isId(uid, "user")) throw new InputError("Pick who had it.", "uid");
  if (uid !== ctx.user.id && !isManager(ctx)) throw new ForbiddenError("You can return what you took.");
  const g = await live("gear", ctx.params.id, GONE);
  return answer(ctx, await updateRecord("gear", g.data.id, (x) => {
    const had = (x.out || []).find((o) => o.uid === uid);
    if (!had) throw new ConflictError("Nothing is out to them.");
    if (n > had.n) throw new ConflictError(`Only ${had.n} out.`);
    return { ...x, out: (x.out || []).flatMap((o) => (o.uid !== uid ? [o] : o.n > n ? [{ ...o, n: o.n - n }] : [])) };
  }, W(ctx)));
};
const serviced = async (ctx) => {
  const next = (ctx.body || {}).next_on || null;
  const today = localDate(now());
  if (next && !(dateOf(next, { field: "next_on" }) > today)) throw new InputError("Pick a day after today.", "next_on");
  const g = await live("gear", ctx.params.id, GONE);
  return answer(ctx, await updateRecord("gear", g.data.id, (x) => merge({ ...x, serviced_on: today }, { service_on: next }), W(ctx)));
};

export const gear = {
  types: [gearType, usedType],
  routes: [
    R("GET", "/gear", "crew:use", "none", list),
    R("POST", "/gear", "crew:manage", "none", add),
    R("GET", "/gear-used", "crew:manage", "none", used),
    R("GET", "/gear/:id", "crew:use", "required", one),
    R("PATCH", "/gear/:id", "crew:manage", "required", edit),
    R("DELETE", "/gear/:id", "crew:manage", "required", remove),
    R("POST", "/gear/:id/take", "crew:use", "required", take),
    R("POST", "/gear/:id/return", "crew:use", "required", giveBack),
    R("POST", "/gear/:id/serviced", "crew:manage", "required", serviced),
  ],
  exportTypes: ["gear", "gear_used"],
};
