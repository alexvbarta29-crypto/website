// Reach module: data feeds. When something happens in the CRM (a new lead,
// a job finished, an invoice paid), tell another app: a signed POST to an
// address the owner typed in (Zapier, Make, a spreadsheet script).
//
//   GET    /feeds              settings:owner   the feeds (never the secret), and whether they're sending yet
//   POST   /feeds              settings:owner   { client_id, name, url, events, people } → the secret, shown once
//   PATCH  /feeds/:id          settings:owner   { name, url, events, people, on }
//   POST   /feeds/:id/secret   settings:owner   a new secret (the old one stops working)
//   POST   /feeds/:id/test     settings:owner   one made-up event, now
//   DELETE /feeds/:id          settings:owner
//
// Nothing goes out while the CRM is in practice (Rotor still in charge, or
// not the live site), except a test the owner sends, which has no customer
// in it. A customer's name, phone and email go along only when the owner
// says so for that feed. A feed that fails 20 times in a row turns off.
// Each send: { id, event, at, data, customer? }, signed in X-Barta-Signature:
// t=<seconds>,v1=<hmac sha256 of "t.body" with the secret>.

import { createHmac, randomBytes } from "node:crypto";
import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, softDelete, getRaw, currentScope } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { nowIso, nowMs, now } from "../../core/clock.mjs";
import { InputError, ConflictError } from "../../core/errors.mjs";
import { shape, str, bool, int, arr, enumValue, isoTime } from "../../core/validate.mjs";
import { isDeploy } from "../../core/context.mjs";
import { enqueue } from "../../core/queue.mjs";
import { feedsLive, feedUrl } from "../../adapters/feeds.mjs";
import { W, view, R, clientId, live } from "../crew/common.mjs";

export const FEED_EVENTS = Object.freeze({
  "lead.created": "A new lead", "message.inbound": "A text or email comes in", "quote.sent": "A quote goes out", "quote.approved": "A quote is approved", "quote.declined": "A quote is declined",
  "plan.activated": "A plan starts", "plan.cancelled": "A plan is cancelled", "job.completed": "A job is finished", "job.cancelled": "A job is cancelled",
  "visit.scheduled": "A visit is booked", "visit.rescheduled": "A visit is moved", "visit.completed": "A visit is finished", "invoice.paid": "An invoice is paid", "payment.failed": "A payment fails",
});
const NAMES = Object.keys(FEED_EVENTS), GONE = "That feed isn't there.", MAX = 10, GIVE_UP = 20;
const secretNew = () => "bws_" + randomBytes(24).toString("hex");
export const feedType = defineType({
  type: "data_feed", prefix: "df", v: 1, rotorFields: [], techFields: ["id"], readPerm: "settings:owner", audit: false,
  validate: (d, { op } = {}) => shape(d, {
    name: (v, f) => str(v, { field: f, max: 60, required: true }),
    url: (v, f) => { const u = feedUrl(v); if (!u) throw new InputError("Use a public https address, like https://hooks.example.com/abc.", f); return u; },
    secret: (v, f) => str(v, { field: f, max: 80, required: true }),
    events: (v, f) => [...new Set(arr(v, (x, ff) => enumValue(x, NAMES, { field: ff, required: true, stored: op === "update" }), { field: f, max: 30 }))],
    people: (v, f) => bool(v, { field: f }) || false, on: (v, f) => bool(v, { field: f }) || false,
    fails: (v, f) => int(v, { field: f, min: 0 }) || 0, last_at: (v, f) => isoTime(v, { field: f }), last_code: (v, f) => str(v, { field: f, max: 20 }) || undefined, last_ok: (v, f) => bool(v, { field: f }),
  }),
  indexes: [{ name: "data-feeds", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, ev: r.events || [], on: !!r.on }) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "Sheet", url: "https://hooks.example.com/abc", secret: "bws_0", events: ["lead.created"], on: true }),
});
const shown = (r) => { const { secret, ...x } = view(r); return x; };
// Are feeds sending? Only on the live site, once the CRM is in charge.
export async function sending(env = process.env) {
  const d = (currentScope() || {}).deploy;
  if (!isDeploy(d) || !d.prod || env.CRM_FORCE_DRY_RUN === "1") return false;
  const m = (await getRaw("sys/mode")) || {};
  return !!m.data && m.data.system_of_record === "crm" && !m.data.paused;
}
export function signed(secret, body, seconds) { return { "X-Barta-Signature": `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}` }; }
let sender = feedsLive;
export function __setFeedSenderForTests(s) { sender = s || feedsLive; }
const post = (feed, payload) => { const body = JSON.stringify(payload); return sender.send({ url: feed.url, body, headers: signed(feed.secret, body, Math.floor(nowMs() / 1000)) }); };

// Called for each event by the automations' listener: one queue item per feed that wants it.
export async function feedEvent(event) {
  if (!NAMES.includes(event.name)) return 0;
  const want = (await readIndex("data-feeds", "")).rows.filter((r) => r.on && r.ev.includes(event.name)).slice(0, MAX);
  if (!want.length || !(await sending())) return 0;
  const { by, wv, ...payload } = event.payload;
  for (const r of want) await enqueue("reach.feed", { type: "data_feed", id: r.id }, {}, now(), { ns: "done", scope: "feed", key: `${r.id}--${event.event_id}` }, { data: { name: event.name, event_id: event.event_id, payload } });
  return want.length;
}
export async function sendOne(h) {
  const d = h.item.data || {}, g = await getRecord("data_feed", h.item.subject.id);
  if (!g || g.data.deleted_at || !g.data.on) return { result: "skipped:off" };
  if (!(await sending())) return { result: "skipped:practice" };
  let customer = null;
  if (g.data.people && d.payload.contact_id) {
    const c = await getRecord("contact", d.payload.contact_id);
    if (c && !c.data.deleted_at) customer = { name: c.data.display_name || [c.data.first_name, c.data.last_name].filter(Boolean).join(" "), phone: ((c.data.phones || [])[0] || {}).e164 || null, email: ((c.data.emails || [])[0] || {}).address || null };
  }
  const r = await post(g.data, { id: d.event_id, event: d.name, at: d.payload.at, data: d.payload, ...(customer ? { customer } : {}) });
  const ok = r.status === "sent";
  await updateRecord("data_feed", g.data.id, (x) => { const fails = ok ? 0 : (x.fails || 0) + 1; return { ...x, fails, last_at: nowIso(), last_code: r.code, last_ok: ok, ...(fails >= GIVE_UP ? { on: false } : {}) }; }, h.ctx);
  return ok ? { result: "sent" } : { retry: true, code: `feed_${r.code}` };
}
const KEYS = ["name", "url", "events", "people", "on"];
const pick = (b) => Object.fromEntries(KEYS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
const check = (b) => { if (b.name !== undefined && !String(b.name).trim()) throw new InputError("Name the feed.", "name"); if (b.events !== undefined && !(Array.isArray(b.events) && b.events.length)) throw new InputError("Pick at least one thing to send.", "events"); };
const list = async () => {
  const { rows } = await readIndex("data-feeds", "");
  const got = await Promise.all(rows.slice(0, MAX).map((r) => getRecord("data_feed", r.id)));
  return { data: { feeds: got.filter(Boolean).map((g) => shown(g.data)), events: Object.entries(FEED_EVENTS).map(([key, label]) => ({ key, label })), sending: await sending() } };
};
const add = async (ctx) => {
  const b = ctx.body || {}, id = deriveId("data_feed", `c:${clientId(b)}`, "reach.feeds", 1), had = await getRecord("data_feed", id);
  if (had) return { data: { feed: shown(had.data), secret: had.data.secret } };
  if ((await readIndex("data-feeds", "")).rows.length >= MAX) throw new ConflictError(`${MAX} feeds is the most.`);
  check({ name: "", events: [], ...b });
  const r = await createRecord("data_feed", { id, ...pick(b), on: true, secret: secretNew() }, W(ctx));
  return { status: 201, data: { feed: shown(r.data), secret: r.data.secret } };
};
const edit = async (ctx) => { const g = await live("data_feed", ctx.params.id, GONE), b = ctx.body || {}; check(b); return { data: { feed: shown((await updateRecord("data_feed", g.data.id, (x) => ({ ...x, ...pick(b), ...(b.on === true ? { fails: 0 } : {}) }), W(ctx))).data) } }; };
const rotate = async (ctx) => { const g = await live("data_feed", ctx.params.id, GONE), secret = secretNew(); const r = await updateRecord("data_feed", g.data.id, (x) => ({ ...x, secret }), W(ctx)); return { data: { feed: shown(r.data), secret } }; };
const test = async (ctx) => {
  const g = await live("data_feed", ctx.params.id, GONE), d = (currentScope() || {}).deploy;
  if (!isDeploy(d) || !d.prod || process.env.CRM_FORCE_DRY_RUN === "1") return { data: { ok: false, practice: true, code: "practice" } };
  const r = await post(g.data, { id: "test", event: "test", at: nowIso(), data: { note: "A test from the Barta CRM" } });
  return { data: { ok: r.status === "sent", code: r.code } };
};
const drop = async (ctx) => { const g = await live("data_feed", ctx.params.id, GONE); await softDelete("data_feed", g.data.id, W(ctx)); return { data: { deleted: true } }; };
export const feeds = {
  types: [feedType],
  queue: { "reach.feed": { handler: sendOne, mutates: true } },
  services: { "reach.feedEvent": (event) => feedEvent(event) },
  routes: [
    R("GET", "/feeds", "settings:owner", "none", list), R("POST", "/feeds", "settings:owner", "none", add), R("PATCH", "/feeds/:id", "settings:owner", "required", edit),
    R("POST", "/feeds/:id/secret", "settings:owner", "required", rotate), R("POST", "/feeds/:id/test", "settings:owner", "required", test), R("DELETE", "/feeds/:id", "settings:owner", "required", drop),
  ],
  exportTypes: [],
};
