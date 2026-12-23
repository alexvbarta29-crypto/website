// Reach module: the business's own rules, and yard signs.
//
//   GET/PUT /own-rules     your lead sources, the smallest job, blocked numbers   (read contacts:read_all, write settings:general)
//   GET /yard-signs · POST /yard-signs · POST /yard-signs/:id/collected · DELETE /yard-signs/:id     crew:use (delete: crew:manage)
//
// The smallest job: the office can't make a billable job under it from New
// job (a touch-up, a warranty visit, a plan's visit and a quote's job aren't touched).
// Blocked numbers: a text from one isn't kept and nobody is told, except a
// STOP, which always counts.

import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete, getSetting, putSetting } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, localDate, addLocalDays } from "../../core/clock.mjs";
import { InputError } from "../../core/errors.mjs";
import { shape, str, int, arr, phoneE164, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { SOURCES } from "../contacts/types.mjs";
import { W, view, R, clientId, live, team } from "../crew/common.mjs";

export function validateRules(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the rules.");
  const out = shape(v, {
    sources: (x, f) => [...new Set(arr(x, (y, ff) => str(y, { field: ff, max: 60, required: true }), { field: f, max: 40 }))].filter((s) => !SOURCES.includes(s)),
    hidden_sources: (x, f) => arr(x, (y, ff) => str(y, { field: ff, max: 60, required: true }), { field: f, max: 40 }).filter((s) => SOURCES.includes(s) && s !== "Other"),
    min_job_cents: (x, f) => int(x, { field: f, min: 0, max: 10000000 }) || 0,
    blocked: (x, f) => arr(x, (y, ff) => shape(y, { phone: (z, g) => phoneE164(z, { field: g, required: true }), note: (z, g) => str(z, { field: g, max: 80 }) || undefined }, { field: ff }), { field: f, max: 200 }),
  });
  return { sources: out.sources, hidden_sources: out.hidden_sources, min_job_cents: out.min_job_cents, blocked: out.blocked };
}
export const RULES = Object.freeze({ sources: [], hidden_sources: [], min_job_cents: 0, blocked: [] });
export const isBlocked = (rules, e164) => (rules.blocked || []).some((b) => b.phone === e164);
const load = async () => ({ ...RULES, ...(await getSetting("own_rules")) });
export const sourceList = (r) => [...SOURCES.filter((s) => s !== "Other" && !(r.hidden_sources || []).includes(s)), ...(r.sources || []), "Other"];
const answer = (r) => ({ data: { sources: r.sources, hidden_sources: r.hidden_sources, min_job_cents: r.min_job_cents, blocked: r.blocked, all_sources: sourceList(r), standard: SOURCES.filter((s) => s !== "Other") } });
const get = async () => answer(await load());
const put = async (ctx) => { const cur = await load(); return answer({ ...RULES, ...(await putSetting("own_rules", validateRules({ ...cur, ...(ctx.body || {}) }), { ...W(ctx), origin: "worker" })).data }); };

export const signType = defineType({
  type: "yard_sign", prefix: "ys", v: 1, rotorFields: [], readPerm: "crew:manage",
  techFields: ["id", "place", "lat", "lng", "placed_on", "placed_by", "collect_on", "collected_on", "note", "v", "wv", "created_by", "updated_by", "shadow"],
  validate: (d) => shape(d, {
    place: (v, f) => str(v, { field: f, max: 160, required: true }),
    lat: (v, f) => { if (v === undefined || v === null) return undefined; if (!Number.isFinite(v) || Math.abs(v) > 90) throw new InputError("That isn't a place.", f); return v; },
    lng: (v, f) => { if (v === undefined || v === null) return undefined; if (!Number.isFinite(v) || Math.abs(v) > 180) throw new InputError("That isn't a place.", f); return v; },
    placed_on: (v, f) => dateOf(v, { field: f, required: true }), placed_by: (v, f) => idOf(v, "user", { field: f }),
    collect_on: (v, f) => dateOf(v, { field: f }), collected_on: (v, f) => dateOf(v, { field: f }), note: (v, f) => str(v, { field: f, max: 300 }) || undefined,
  }),
  indexes: [{ name: "yard-signs", shard: (r) => (r.deleted_at || r.collected_on ? null : ""), row: (r) => ({ p: r.place, la: r.lat ?? null, ln: r.lng ?? null, on: r.placed_on, by: r.placed_by || null, c: r.collect_on || null, n: r.note || "" }) }],
  summary: (r) => ({ id: r.id }),
  example: () => ({ place: "100 Example Ave, Delano", placed_on: "2026-11-16", collect_on: "2026-12-16" }),
});
const signs = async () => {
  const [{ rows }, people] = await Promise.all([readIndex("yard-signs", ""), team()]);
  const who = new Map(people.map((p) => [p.uid, p.first])), today = localDate(now());
  return { data: rows.map((r) => ({ key: r.id, place: r.p, lat: r.la, lng: r.ln, placed_on: r.on, who: who.get(r.by) || "", collect_on: r.c, due: !!r.c && r.c <= today, note: r.n })).sort((a, b) => String(a.collect_on || "9999").localeCompare(String(b.collect_on || "9999"))), meta: { today } };
};
const addSign = async (ctx) => {
  const b = ctx.body || {}, id = deriveId("yard_sign", `${ctx.user.id}:${clientId(b)}`, "reach.signs", 1), had = await getRecord("yard_sign", id);
  if (had) return { data: { sign: view(had.data) } };
  if (!String(b.place || "").trim()) throw new InputError("Say where it is.", "place");
  const today = localDate(now()), days = Number(b.days ?? 30);
  if (!(Number.isInteger(days) && days >= 1 && days <= 365)) throw new InputError("Pick 1 to 365 days.", "days");
  const r = await createRecord("yard_sign", { id, place: b.place, note: b.note, ...(Number.isFinite(b.lat) && Number.isFinite(b.lng) ? { lat: b.lat, lng: b.lng } : {}), placed_on: today, placed_by: ctx.user.id, collect_on: addLocalDays(today, days) }, W(ctx));
  return { status: 201, data: { sign: view(r.data) } };
};
const collected = async (ctx) => { const g = await live("yard_sign", ctx.params.id, "That sign isn't there."); const r = await updateRecord("yard_sign", g.data.id, (x) => ({ ...x, collected_on: x.collected_on || localDate(now()) }), W(ctx)); return { data: { sign: view(r.data) } }; };
const dropSign = async (ctx) => { const g = await live("yard_sign", ctx.params.id, "That sign isn't there."); await softDelete("yard_sign", g.data.id, W(ctx)); return { data: { deleted: true } }; };
export const rules = {
  types: [signType],
  settings: { own_rules: { defaults: { ...RULES }, validate: validateRules, perm: "settings:general" } },
  routes: [
    R("GET", "/own-rules", "contacts:read_all", "none", get), R("PUT", "/own-rules", "settings:general", "none", put),
    R("GET", "/yard-signs", "crew:use", "none", signs), R("POST", "/yard-signs", "crew:use", "none", addSign),
    R("POST", "/yard-signs/:id/collected", "crew:use", "required", collected), R("DELETE", "/yard-signs/:id", "crew:manage", "required", dropSign),
  ],
  exportTypes: ["yard_sign"],
};
