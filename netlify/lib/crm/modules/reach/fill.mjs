// Reach module: Fill a Day. Who lives near the work already on a day, had
// us before, and isn't booked: the people worth a personal text when a day
// is light.
//
//   GET /fill-day?date=&miles=     schedule:write
//
// Left out: anyone with a visit from today on, texts paused or stopped, no
// phone, not a customer, or no map point. Nothing is sent from here: each
// person opens in their own conversation, one at a time.

import { readIndex, getRecords } from "../../../crm-store.mjs";
import { now, localDate, addLocalDays, isLocalDate } from "../../core/clock.mjs";
import { InputError } from "../../core/errors.mjs";
import { contactShard } from "../../core/stats.mjs";
import { metres } from "../map/geo.mjs";

const MILE = 1609.344, SHOWN = 25;
const DEAD = new Set(["cancelled", "completed", "no_access"]);
// Pure: the nearest people to any of the day's stops, each once.
// stops: [{ lat, lng, name }]; places: ix/places rows; contacts: ix/contacts rows by id.
export function near(stops, places, contacts, { miles = 3, skip = new Set() } = {}) {
  const best = new Map();
  for (const p of places) {
    const c = contacts.get(p.c);
    if (!c || skip.has(p.c) || c.lc !== "customer" || !(c.p || []).length || c.mu || c.nv) continue;
    for (const s of stops) {
      const d = metres([s.lng, s.lat], [p.ln, p.la]) / MILE;
      if (d <= miles && (!best.has(p.c) || best.get(p.c).d > d)) best.set(p.c, { d, at: p.a, by: s.name });
    }
  }
  return [...best].map(([id, x]) => ({ id, name: contacts.get(id).n, address: x.at, near: x.by, miles: Math.round(x.d * 10) / 10, last_on: contacts.get(id).ls || null }))
    .sort((a, b) => a.miles - b.miles || String(a.last_on || "").localeCompare(String(b.last_on || "")));
}

export async function fillDay(ctx) {
  const today = localDate(now());
  const date = ctx.query.get("date") || addLocalDays(today, 1);
  const miles = Number(ctx.query.get("miles") || 3);
  if (!isLocalDate(date) || date < today) throw new InputError("Pick today or a later day.", "date");
  if (!(miles > 0 && miles <= 25)) throw new InputError("Pick up to 25 miles.", "miles");
  const [visits, places, contacts] = await Promise.all([readIndex("visits", date.slice(0, 7)), readIndex("places", ""), readIndex("contacts", contactShard("ct_00000000000000000000"))]);
  const day = visits.rows.filter((v) => v.d === date && !DEAD.has(v.st));
  const at = new Map(places.rows.map((p) => [p.id, p]));
  const stops = day.map((v) => {
    const p = at.get(v.pr);
    const [lat, lng] = Array.isArray(v.geo) ? v.geo : p ? [p.la, p.ln] : [];   // a visit keeps [lat, lng]
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, name: v.cn } : null;
  }).filter(Boolean);
  const booked = new Set(visits.rows.filter((v) => v.d >= today && !DEAD.has(v.st)).map((v) => v.c));
  const found = near(stops, places.rows, new Map(contacts.rows.map((c) => [c.id, c])), { miles, skip: booked });
  // the index doesn't carry a STOP: the record does
  const top = found.slice(0, SHOWN);
  const recs = new Map((await getRecords("contact", top.map((x) => x.id))).filter(Boolean).map((g) => [g.data.id, g.data]));
  const ok = top.filter((x) => { const r = recs.get(x.id); return r && !r.deleted_at && ((r.consent || {}).sms_service || {}).state !== "revoked" && !(r.phones || []).every((p) => p.sms === false); });
  return { data: ok, meta: { date, miles, visits: day.length, mapped: stops.length, found: found.length, today } };
}
