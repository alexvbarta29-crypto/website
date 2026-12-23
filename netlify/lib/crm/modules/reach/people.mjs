// Reach module: the other people on a customer (a spouse, a property
// manager, who to call about the gate), and referral partners (a realtor, a
// painter) with who they sent and what they're owed. The office only.
// Nobody here is texted or paid by the CRM: it keeps the list.
//
//   GET /people/of/:id · POST /people/of/:id · PATCH /people/:id · DELETE /people/:id
//   GET /partners · POST /partners · GET /partners/:id · PATCH /partners/:id · DELETE /partners/:id
//   POST /partners/:id/referrals { client_id, contact_id, owed_cents }
//   PATCH /partners/:id/referrals/:ref { owed_cents?, paid }

import { defineType } from "../../core/registry.mjs";
import { getRecord, getRecords, createRecord, updateRecord, readIndex, softDelete, listRel } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, localDate } from "../../core/clock.mjs";
import { InputError } from "../../core/errors.mjs";
import { shape, str, int, email, phoneE164, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { W, view, R, clientId, live } from "../crew/common.mjs";

const NO_PERSON = "That person isn't there.", NO_PARTNER = "That partner isn't there.";
const sortOf = (r) => String(r.created_at || "").replace(/\D/g, "").slice(0, 17).padEnd(17, "0");
const card = {
  name: (v, f) => str(v, { field: f, max: 120, required: true }),
  phone: (v, f) => phoneE164(v, { field: f }) || undefined,
  email: (v, f) => email(v, { field: f }) || undefined,
  note: (v, f) => str(v, { field: f, max: 500 }) || undefined,
};
export const personType = defineType({
  type: "contact_person", prefix: "pe", v: 1, rotorFields: [], techFields: ["id"], readPerm: "contacts:read_all",
  validate: (d) => shape(d, { contact_id: (v, f) => idOf(v, "contact", { field: f, required: true }), ...card, role: (v, f) => str(v, { field: f, max: 60 }) || undefined }),
  rels: [{ rel: "contact-people", parent: (r) => (r.deleted_at ? null : r.contact_id), sort: sortOf }],
  summary: (r) => ({ id: r.id }),
  example: () => ({ contact_id: "ct_0000000000000000000a", name: "Sam Example", role: "Property manager" }),
});
export const partnerType = defineType({
  type: "partner", prefix: "pt", v: 1, rotorFields: [], techFields: ["id"], readPerm: "contacts:read_all",
  validate: (d) => shape(d, { ...card, company: (v, f) => str(v, { field: f, max: 120 }) || undefined, usual_cents: (v, f) => int(v, { field: f, min: 0, max: 10000000 }) }),
  indexes: [{ name: "partners", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, co: r.company || "", uc: r.usual_cents || 0 }) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "Pat Partner", company: "Example Realty", usual_cents: 5000 }),
});
export const referralType = defineType({
  type: "partner_referral", prefix: "pf", v: 1, rotorFields: [], techFields: ["id"], readPerm: "contacts:read_all",
  validate: (d) => shape(d, {
    partner_id: (v, f) => idOf(v, "partner", { field: f, required: true }), contact_id: (v, f) => idOf(v, "contact", { field: f, required: true }),
    contact_name: (v, f) => str(v, { field: f, max: 160 }) || undefined, owed_cents: (v, f) => int(v, { field: f, min: 0, max: 10000000 }), paid_on: (v, f) => dateOf(v, { field: f }),
  }),
  indexes: [{ name: "partner-referrals", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ p: r.partner_id, c: r.contact_id, cn: r.contact_name || "", o: r.owed_cents || 0, d: r.paid_on || null, at: r.created_at }) }],
  summary: (r) => ({ id: r.id }),
  example: () => ({ partner_id: "pt_0000000000000000000a", contact_id: "ct_0000000000000000000a", owed_cents: 5000 }),
});
const pick = (b, keys) => Object.fromEntries(keys.filter((k) => b[k] !== undefined).map((k) => [k, b[k] === "" ? null : b[k]]));
const merge = (x, p) => { const n = { ...x }; for (const [k, v] of Object.entries(p)) { if (v === null) delete n[k]; else n[k] = v; } return n; };
const named = (b) => { if (!String(b.name || "").trim()) throw new InputError("Add their name.", "name"); };
const P = ["name", "role", "phone", "email", "note"], Q = ["name", "company", "phone", "email", "note", "usual_cents"];

const peopleOf = async (ctx) => {
  await live("contact", ctx.params.id, "That customer isn't there.");
  const rel = await listRel("contact-people", ctx.params.id, { limit: 30 });
  const ids = (rel.rows || rel.items || rel).map((x) => x.id || x).slice(0, 30);
  return { data: (await getRecords("contact_person", ids)).filter((g) => g && !g.data.deleted_at).map((g) => view(g.data)) };
};
const addPerson = async (ctx) => {
  await live("contact", ctx.params.id, "That customer isn't there.");
  named(ctx.body || {});
  const id = deriveId("contact_person", `c:${clientId(ctx.body)}`, "reach.people", 1), had = await getRecord("contact_person", id);
  if (had) return { data: { person: view(had.data) } };
  return { status: 201, data: { person: view((await createRecord("contact_person", merge({ id, contact_id: ctx.params.id }, pick(ctx.body, P)), W(ctx))).data) } };
};
const editPerson = async (ctx) => { const g = await live("contact_person", ctx.params.id, NO_PERSON); if ((ctx.body || {}).name !== undefined) named(ctx.body); return { data: { person: view((await updateRecord("contact_person", g.data.id, (x) => merge(x, pick(ctx.body || {}, P)), W(ctx))).data) } }; };
const dropPerson = async (ctx) => { const g = await live("contact_person", ctx.params.id, NO_PERSON); await softDelete("contact_person", g.data.id, W(ctx)); return { data: { deleted: true } }; };

const partners = async () => {
  const [a, b] = await Promise.all([readIndex("partners", ""), readIndex("partner-referrals", "")]);
  return { data: a.rows.map((p) => { const r = b.rows.filter((x) => x.p === p.id); return { key: p.id, name: p.n, company: p.co, sent: r.length, owed_cents: r.filter((x) => !x.d).reduce((s, x) => s + x.o, 0), paid_cents: r.filter((x) => x.d).reduce((s, x) => s + x.o, 0) }; }).sort((x, y) => y.owed_cents - x.owed_cents || y.sent - x.sent || x.name.localeCompare(y.name)) };
};
const onePartner = async (ctx) => {
  const g = await live("partner", ctx.params.id, NO_PARTNER);
  const rows = (await readIndex("partner-referrals", "")).rows.filter((x) => x.p === g.data.id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { data: { partner: view(g.data), referrals: rows.map((x) => ({ key: x.id, contact: x.c, name: x.cn, owed_cents: x.o, paid_on: x.d })) }, etag: g.etag };
};
const addPartner = async (ctx) => {
  named(ctx.body || {});
  const id = deriveId("partner", `c:${clientId(ctx.body)}`, "reach.partners", 1), had = await getRecord("partner", id);
  return { status: had ? 200 : 201, data: { partner: view((had || (await createRecord("partner", merge({ id }, pick(ctx.body, Q)), W(ctx)))).data) } };
};
const editPartner = async (ctx) => { const g = await live("partner", ctx.params.id, NO_PARTNER); if ((ctx.body || {}).name !== undefined) named(ctx.body); return { data: { partner: view((await updateRecord("partner", g.data.id, (x) => merge(x, pick(ctx.body || {}, Q)), W(ctx))).data) } }; };
const dropPartner = async (ctx) => { const g = await live("partner", ctx.params.id, NO_PARTNER); await softDelete("partner", g.data.id, W(ctx)); return { data: { deleted: true } }; };
const addReferral = async (ctx) => {
  const g = await live("partner", ctx.params.id, NO_PARTNER), b = ctx.body || {};
  const c = await live("contact", b.contact_id, "Pick who they sent.");
  // one referral per customer, whoever sent them first
  const other = (await readIndex("partner-referrals", "")).rows.find((x) => x.c === c.data.id);
  const id = deriveId("partner_referral", `c:${clientId(b)}`, "reach.partners", 1);
  if (other && other.id !== id) throw new InputError("That customer already has a partner.", "contact_id");
  const had = await getRecord("partner_referral", id);
  if (!had) await createRecord("partner_referral", { id, partner_id: g.data.id, contact_id: c.data.id, contact_name: c.data.display_name || [c.data.first_name, c.data.last_name].filter(Boolean).join(" "), owed_cents: b.owed_cents ?? g.data.usual_cents ?? 0 }, W(ctx));
  return onePartner(ctx);
};
const editReferral = async (ctx) => {
  const r = await live("partner_referral", ctx.params.ref, "That referral isn't there."), b = ctx.body || {};
  if (r.data.partner_id !== ctx.params.id) throw new InputError("That referral is another partner's.", "ref");
  await updateRecord("partner_referral", r.data.id, (x) => merge(x, { ...(b.owed_cents !== undefined ? { owed_cents: b.owed_cents } : {}), ...(b.paid !== undefined ? { paid_on: b.paid ? localDate(now()) : null } : {}) }), W(ctx));
  return onePartner(ctx);
};
export const people = {
  types: [personType, partnerType, referralType],
  routes: [
    R("GET", "/people/of/:id", "contacts:read_all", "required", peopleOf, { maxCalls: 40 }), R("POST", "/people/of/:id", "contacts:read_all", "required", addPerson),
    R("PATCH", "/people/:id", "contacts:read_all", "required", editPerson), R("DELETE", "/people/:id", "contacts:read_all", "required", dropPerson),
    R("GET", "/partners", "contacts:read_all", "none", partners), R("POST", "/partners", "contacts:read_all", "none", addPartner),
    R("GET", "/partners/:id", "contacts:read_all", "required", onePartner), R("PATCH", "/partners/:id", "contacts:read_all", "required", editPartner), R("DELETE", "/partners/:id", "contacts:read_all", "required", dropPartner),
    R("POST", "/partners/:id/referrals", "contacts:read_all", "required", addReferral), R("PATCH", "/partners/:id/referrals/:ref", "contacts:read_all", "required", editReferral),
  ],
  exportTypes: ["contact_person", "partner", "partner_referral"],
};
