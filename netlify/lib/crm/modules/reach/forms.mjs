// Reach module: web forms. The office makes a form (its words, what it
// asks, where the lead came from); each has its own page, /p/form/:slug, to
// link from an ad, a QR code or a text. Someone who fills it in becomes a
// lead (contacts.intake, the website form's own path, so a person already
// here isn't added twice) and a request in Service → Requests.
//
//   GET   /forms            forms:manage
//   POST  /forms            forms:manage   { client_id, name, ... }
//   GET   /forms/:id        forms:manage
//   PATCH /forms/:id        forms:manage   (If-Match)
//   DELETE /forms/:id       forms:manage
//   GET   /p/form/:slug               anyone
//   POST  /api/portal/form/:slug      anyone
//
// "Let them ask for a day" offers the days that still have room: a working
// day (hours, holidays, time off), at least `notice_days` out, with fewer
// than `per_day` visits booked. It is an ask: the office books it. Nothing
// goes on the schedule and no price is promised from a form.

import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete, getSetting, readPointer, withStoreScope, withBudget, currentScope } from "../../../crm-store.mjs";
import { deriveId, isId } from "../../core/ids.mjs";
import { now, localDate, addLocalDays, DEFAULT_HOURS, DEFAULT_CALENDAR } from "../../core/clock.mjs";
import { InputError, NotFoundError, ExistsError, ConflictError } from "../../core/errors.mjs";
import { shape, str, bool, int, arr } from "../../core/validate.mjs";
import { call } from "../../core/services.mjs";
import { createRequest } from "../service/requests.mjs";
import { capacityOf, crewOf } from "../work/office-schedule.mjs";
import { W, view, R, clientId, live } from "../crew/common.mjs";

const GONE = "That form isn't there.";
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
export const DAYS_AHEAD = 30, DAYS_SHOWN = 12;
export const slugOf = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

export const formType = defineType({
  type: "lead_form", prefix: "lf", v: 1, rotorFields: [], techFields: ["id"], readPerm: "forms:manage",
  validate: (d) => shape(d, {
    name: (v, f) => str(v, { field: f, max: 60, required: true }),
    slug: (v, f) => { const s = str(v, { field: f, max: 40, required: true }); if (!SLUG.test(s)) throw new InputError("Use letters, numbers and dashes, like spring-windows.", f); return s; },
    heading: (v, f) => str(v, { field: f, max: 90, required: true }),
    intro: (v, f) => str(v, { field: f, max: 400 }) || undefined,
    thanks: (v, f) => str(v, { field: f, max: 300 }) || undefined,
    source: (v, f) => str(v, { field: f, max: 60 }) || undefined,
    services: (v, f) => arr(v, (x, ff) => str(x, { field: ff, max: 60, required: true }), { field: f, max: 12 }),
    ask_address: (v, f) => bool(v, { field: f }) || undefined,
    ask_email: (v, f) => bool(v, { field: f }) || undefined,
    ask_day: (v, f) => bool(v, { field: f }) || undefined,
    notice_days: (v, f) => int(v, { field: f, min: 1, max: 30 }),
    per_day: (v, f) => int(v, { field: f, min: 1, max: 50 }),
    live: (v, f) => bool(v, { field: f }) || undefined,
    leads: (v, f) => int(v, { field: f, min: 0 }),
  }),
  indexes: [{ name: "lead-forms", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, s: r.slug, on: r.live ? 1 : 0, l: r.leads || 0 }) }],
  pointers: [{ kind: "form-slug", key: (r) => (r.deleted_at ? null : r.slug) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "Spring windows", slug: "spring-windows", heading: "Get a window cleaning price", services: ["Exterior windows"] }),
});

const FIELDS = ["name", "slug", "heading", "intro", "thanks", "source", "services", "ask_address", "ask_email", "ask_day", "notice_days", "per_day", "live"];
const input = (b) => { const o = {}; for (const k of FIELDS) if (b[k] !== undefined) o[k] = b[k] === "" ? null : b[k]; if (o.slug !== undefined) o.slug = slugOf(o.slug || b.name); return o; };
const clean = (x) => { const n = { ...x }; for (const k of Object.keys(n)) if (n[k] === null || n[k] === undefined) delete n[k]; return n; };
const taken = (e) => { if (e instanceof ExistsError) throw new InputError("Another form already uses that link. Change it a little.", "slug"); throw e; };

const list = async () => ({ data: (await readIndex("lead-forms", "")).rows.map((r) => ({ key: r.id, name: r.n, slug: r.s, live: !!r.on, leads: r.l })).sort((a, b) => Number(b.live) - Number(a.live) || a.name.localeCompare(b.name)) });
const add = async (ctx) => {
  const id = deriveId("lead_form", `c:${clientId(ctx.body)}`, "reach.forms", 1);
  const had = await getRecord("lead_form", id);
  if (had) return { data: { form: view(had.data) }, etag: had.etag };
  const f = input({ slug: ctx.body.name, ...ctx.body });
  const r = await createRecord("lead_form", clean({ id, ...f, leads: 0 }), W(ctx)).catch(taken);
  return { status: 201, data: { form: view(r.data) }, etag: r.etag };
};
const one = async (ctx) => { const g = await live("lead_form", ctx.params.id, GONE); return { data: { form: view(g.data) }, etag: g.etag }; };
const edit = async (ctx) => {
  if (!ctx.ifMatch) throw new InputError("This change needs the version you edited (If-Match).", "if-match");
  const g = await live("lead_form", ctx.params.id, GONE);
  const r = await updateRecord("lead_form", g.data.id, (x) => clean({ ...x, ...input(ctx.body || {}) }), { ...W(ctx), ifMatch: ctx.ifMatch }).catch(taken);
  return { data: { form: view(r.data) }, etag: r.etag };
};
const remove = async (ctx) => { const g = await live("lead_form", ctx.params.id, GONE); await softDelete("lead_form", g.data.id, W(ctx)); return { data: { deleted: true } }; };

// ------------------------------------------------------------ the public page

async function liveForm(slug) {
  if (!SLUG.test(String(slug || ""))) return null;
  const ptr = await readPointer("form-slug", slug);
  const id = ptr && (ptr.id || (ptr.data && ptr.data.id));
  const g = isId(id, "lead_form") ? await getRecord("lead_form", id) : null;
  return g && !g.data.deleted_at && g.data.live ? g.data : null;
}
// The next days with room (pure over what it is given).
export function openDays({ today, form, booked, capacity }) {
  const out = [], room = form.per_day || 5, first = addLocalDays(today, form.notice_days || 3);
  for (let d = first, i = 0; i < DAYS_AHEAD && out.length < DAYS_SHOWN; d = addLocalDays(d, 1), i++) {
    const cap = Math.min(room, capacity[d] || 0);
    if (cap > 0 && (booked.get(d) || 0) < cap) out.push(d);
  }
  return out;
}
async function daysFor(form) {
  const today = localDate(now()), to = addLocalDays(today, DAYS_AHEAD + (form.notice_days || 3));
  const months = [...new Set([today, addLocalDays(today, 28), to].map((d) => d.slice(0, 7)))];
  const [vis, off, users, hours, calendar] = await Promise.all([Promise.all(months.map((m) => readIndex("visits", m))), readIndex("time-off", ""), readIndex("users", ""),
    getSetting("hours").catch(() => DEFAULT_HOURS), getSetting("calendar").catch(() => DEFAULT_CALENDAR)]);
  const booked = new Map();
  for (const v of vis.flatMap((x) => x.rows)) if (v.st !== "cancelled") booked.set(v.d, (booked.get(v.d) || 0) + 1);
  const cap = capacityOf(today, to, { perDay: form.per_day || 5, crew: crewOf(users.rows), timeOff: off.rows, hours, calendar });
  return openDays({ today, form, booked, capacity: cap.days });
}
const dayWords = (d) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(d + "T12:00:00Z"));

const STYLE = `<style>
[data-lead-form] .fld{display:flex;flex-direction:column;gap:6px;margin:14px 0;border:0;padding:0;min-width:0}
[data-lead-form] .fld>span,[data-lead-form] legend{font-weight:600;font-size:14px;padding:0}
[data-lead-form] :is(input:not([type=checkbox]),select,textarea){width:100%;min-height:48px;padding:11px 13px;font:inherit;font-size:16px;color:inherit;background:#fff;border:1px solid #cfd6de;border-radius:12px}
[data-lead-form] :is(input,select,textarea):focus-visible{outline:2px solid #fb4d3d;outline-offset:1px}
[data-lead-form] .chk{display:flex;align-items:flex-start;gap:12px;min-height:44px;margin:4px 0;padding:8px 0;font-size:15px;cursor:pointer}
[data-lead-form] .chk input{flex:none;width:22px;height:22px;margin:0;accent-color:#fb4d3d}
[data-lead-form] .btn{width:100%;margin-top:12px}
@media(min-width:560px){[data-lead-form] .pair{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}}
</style>`;
export function formHtml(f, days, esc) {
  const field = (label, name, attrs = "", type = "text") => `<label class="fld"><span>${label}</span><input type="${type}" name="${name}" ${attrs}></label>`;
  return `${STYLE}<section class="card"><h1>${esc(f.heading)}</h1>${f.intro ? `<p>${esc(f.intro)}</p>` : ""}
    <form data-lead-form data-slug="${esc(f.slug)}" novalidate><p class="err" data-err role="alert" hidden></p>
    <div class="pair">${field("First name", "first_name", 'autocomplete="given-name" maxlength="80" required')}${field("Last name", "last_name", 'autocomplete="family-name" maxlength="80"')}</div>
    ${field("Phone", "phone", 'autocomplete="tel" inputmode="tel" maxlength="30" required', "tel")}
    ${f.ask_email ? field("Email", "email", 'autocomplete="email" inputmode="email" maxlength="120"', "email") : ""}
    ${f.ask_address ? field("Street address", "street1", 'autocomplete="address-line1" maxlength="120"') + `<div class="pair">${field("City", "city", 'autocomplete="address-level2" maxlength="60"')}${field("ZIP", "zip", 'autocomplete="postal-code" inputmode="numeric" maxlength="10"')}</div>` : ""}
    ${(f.services || []).length ? `<fieldset class="fld"><legend>What do you need?</legend>${f.services.map((s) => `<label class="chk"><input type="checkbox" name="services" value="${esc(s)}"> <span>${esc(s)}</span></label>`).join("")}</fieldset>` : ""}
    ${f.ask_day && days.length ? `<label class="fld"><span>A day that works for you</span><select name="day"><option value="">Any day</option>${days.map((d) => `<option value="${d}">${esc(dayWords(d))}</option>`).join("")}</select></label><p class="small">We'll confirm the day with you before it's booked.</p>` : ""}
    <label class="fld"><span>Anything we should know?</span><textarea name="note" rows="3" maxlength="1500"></textarea></label>
    <label class="hp" aria-hidden="true" style="position:absolute;left:-9999px">Leave this empty<input name="company_site" tabindex="-1" autocomplete="off"></label>
    <label class="chk"><input type="checkbox" name="sms_ok"> <span>Yes, text me about my request. Message and data rates may apply. Reply STOP any time to stop.</span></label>
    <button type="submit" class="btn">Send it</button></form></section>`;
}
const page = async (p) => {
  const f = await liveForm(p.params.slug);
  if (!f) return p.message("This form isn't open", "Call or text us and we'll help.", { status: 404, company: p.company });
  const days = f.ask_day ? await daysFor(f).catch(() => []) : [];
  return p.portalPage(p.layout({ title: f.heading, body: formHtml(f, days, p.esc), script: "lead-form.js", company: p.company, page: "form" }));
};
// A lead, its follow-up and its request are more storage calls than a portal page gets (30): the website form's own path has the same need.
const SEND_CALLS = 110;
const send = (p) => withStoreScope({ ...(currentScope() || {}), budget: withBudget(8000, SEND_CALLS) }, () => sendForm(p));
const sendForm = async (p) => {
  try {
    const f = await liveForm(p.params.slug);
    if (!f) return p.fail("not_found", "This form isn't open. Call or text us and we'll help.", 404);
    const b = p.body || {};
    const done = () => p.json({ ok: true, data: { message: f.thanks || "Thanks! We got it and we'll be in touch soon." } });
    if (String(b.company_site || "").trim()) return done();        // a bot filled the hidden box
    const cid = clientId(b);
    const t = (v, n) => String(v ?? "").trim().slice(0, n);
    if (!t(b.first_name, 80)) throw new InputError("Add your first name.", "first_name");
    if (t(b.phone, 30).replace(/\D/g, "").length < 10) throw new InputError("Add a phone number with the area code.", "phone");
    const services = (Array.isArray(b.services) ? b.services : b.services ? [b.services] : []).map(String).filter((s) => (f.services || []).includes(s));
    const day = f.ask_day && /^\d{4}-\d{2}-\d{2}$/.test(b.day || "") && (await daysFor(f)).includes(b.day) ? b.day : null;
    const note = [day ? `Asked for ${dayWords(day)}.` : "", t(b.note, 1500)].filter(Boolean).join("\n");
    const lead = await call("contacts.intake", {
      first_name: t(b.first_name, 80), last_name: t(b.last_name, 80), phone: t(b.phone, 30), ...(f.ask_email ? { email: t(b.email, 120) } : {}),
      ...(f.ask_address ? { address: { street1: t(b.street1, 120), city: t(b.city, 60), state: "MN", zip: t(b.zip, 10) } } : {}),
      services, note, source: { source: f.source || "Website", form: f.name }, consent: { sms_service: b.sms_ok === true || b.sms_ok === "on" },
    }, { origin: "lead-form" }, p.write());
    if (!lead || !lead.contact_id) throw new ConflictError("The lead wasn't saved.");
    const r = await createRequest({ client_id: cid, contact_id: lead.contact_id, services, timing: day ? `Asked for ${day}` : "", notes: note || `From the form "${f.name}"`, source: "website" }, p.write());
    if (!r.existed) await updateRecord("lead_form", f.id, (x) => ({ ...x, leads: (x.leads || 0) + 1 }), p.write()).catch(() => {});
    return done();
  } catch (e) {
    if (e instanceof InputError) return p.json({ ok: false, error: { code: "invalid", message: e.message, field: e.field } }, 400);
    if (e instanceof NotFoundError) return p.fail("not_found", "This form isn't open.", 404);
    throw e;
  }
};

export const forms = {
  types: [formType],
  routes: [
    R("GET", "/forms", "forms:manage", "none", list),
    R("POST", "/forms", "forms:manage", "none", add),
    R("GET", "/forms/:id", "forms:manage", "required", one),
    R("PATCH", "/forms/:id", "forms:manage", "required", edit),
    R("DELETE", "/forms/:id", "forms:manage", "required", remove),
  ],
  portalRoutes: [
    { method: "GET", path: "/p/form/:slug", scope: "public", handler: page },
    { method: "POST", path: "/api/portal/form/:slug", scope: "public", maxBody: 16 * 1024, handler: send },
  ],
  exportTypes: ["lead_form"],
};
